import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { mailer } from '../email/mailer';
import { Session, createTestApp, emailedToken, emailsTo, expectStatus, resetDb, signUp } from '../../test/harness';

const PASSWORD = 'correct-horse-battery-9';
const NEW_PASSWORD = 'another-horse-battery-9';
const EMAIL = 'ana@example.test';

let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const visitor = () => new Session(app);
const register = (email = EMAIL) => visitor().post('/api/auth/register', { email, display_name: 'Ana', password: PASSWORD });
const login = (password = PASSWORD, s = visitor()) => s.post('/api/auth/login', { email: EMAIL, password });
const confirm = (token: string, password = PASSWORD) => visitor().post('/api/auth/confirm-email', { token, password });
const expire = () => pool.query(`UPDATE email_tokens SET expires_at = NOW() - INTERVAL '1 second'`);

// As a TO, I know that every account belongs to someone who can read its email.
describe('confirming an email address', () => {
  it('lets nobody sign in until the emailed link was used', async () => {
    const res = await register();
    expectStatus(res, 201, 'register');
    expect(res.json()).toMatchObject({ email: EMAIL, email_sent: true });

    const refused = await login();
    expect([refused.statusCode, refused.json()]).toEqual([403, { error: 'EMAIL_NOT_CONFIRMED' }]);
    expect(refused.cookies.map((c) => c.name)).not.toContain('access_token');

    expectStatus(await confirm(await emailedToken(EMAIL, 'confirm-email')), 200, 'confirm');
    expectStatus(await login(), 200, 'login');
  });

  it('does not tell someone with a wrong password that the address is unconfirmed', async () => {
    await register();
    const res = await login('wrong-password-1');
    expect([res.statusCode, res.json()]).toEqual([401, { error: 'INVALID_CREDENTIALS' }]);
  });

  it('accepts a link once, and not after it expired', async () => {
    await register();
    const token = await emailedToken(EMAIL, 'confirm-email');
    await expire();
    expect((await confirm(token)).json()).toEqual({ error: 'LINK_INVALID' });
    expect((await login()).statusCode).toBe(403);

    expectStatus(await visitor().post('/api/auth/confirm-email/resend', { email: EMAIL }), 202, 'resend');
    const fresh = await emailedToken(EMAIL, 'confirm-email', 2);
    expectStatus(await confirm(fresh), 200, 'confirm');
    const again = await confirm(fresh);
    expect([again.statusCode, again.json()]).toEqual([400, { error: 'LINK_INVALID' }]);
  });

  it.each([['unknown', 'ab'.repeat(32)], ['malformed', 'x'], ['missing', undefined]])('refuses an %s token', async (_what, token) => {
    const res = await visitor().post('/api/auth/confirm-email', { token, password: PASSWORD });
    expect([res.statusCode, res.json()]).toEqual([400, { error: 'LINK_INVALID' }]);
  });

  it('needs the account’s password, so nobody activates an account a stranger made with their address', async () => {
    await register();
    const token = await emailedToken(EMAIL, 'confirm-email');
    for (const password of ['wrong-password-1', '']) {
      const res = await confirm(token, password);
      expect([res.statusCode, res.json()]).toEqual([401, { error: 'INVALID_CREDENTIALS' }]);
    }
    expect((await login()).statusCode).toBe(403);
    const ok = await confirm(token); // the link still works
    expect([ok.statusCode, ok.json()]).toEqual([200, { email: EMAIL }]);
  });

  it('counts wrong passwords there as failed sign-ins', async () => {
    await register();
    const token = await emailedToken(EMAIL, 'confirm-email');
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await confirm(token, 'wrong-password-1')).statusCode);
    expect(codes).toEqual([...Array(10).fill(401), 429]);
  });

  it('lets only one of two simultaneous requests use a link', async () => {
    await register();
    const token = await emailedToken(EMAIL, 'confirm-email');
    const both = await Promise.all([confirm(token), confirm(token)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it('refuses a link meant for a new password', async () => {
    await register();
    await visitor().post('/api/auth/forgot-password', { email: EMAIL });
    expect((await confirm(await emailedToken(EMAIL, 'reset-password'))).json()).toEqual({ error: 'LINK_INVALID' });
  });

  it('stores only a hash of the token', async () => {
    await register();
    const token = await emailedToken(EMAIL, 'confirm-email');
    const { rows } = await pool.query('SELECT * FROM email_tokens');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('keeps the account when the email could not be sent, and says so', async () => {
    vi.spyOn(mailer, 'send').mockRejectedValueOnce(new Error('down'));
    const res = await register();
    expect([res.statusCode, res.json<{ email_sent: boolean }>().email_sent]).toEqual([201, false]);
    expectStatus(await visitor().post('/api/auth/confirm-email/resend', { email: EMAIL }), 202, 'resend');
    expectStatus(await confirm(await emailedToken(EMAIL, 'confirm-email')), 200, 'confirm');
  });

  it('sends nothing for an unknown or already confirmed address, with the same answer', async () => {
    await signUp(app, 'Bob').then((s) => expect(emailsTo(s.user!.email)).toHaveLength(1));
    const { rows: [bob] } = await pool.query<{ email: string }>('SELECT email FROM users');
    for (const email of [bob!.email, 'nobody@example.test']) {
      const before = emailsTo(email).length;
      const res = await visitor().post('/api/auth/confirm-email/resend', { email });
      expect([res.statusCode, res.json()]).toEqual([202, { ok: true }]);
      await new Promise((r) => setTimeout(r, 200));
      expect(emailsTo(email)).toHaveLength(before);
    }
  });

});

// As someone with an account, I can choose a new password when I forgot mine.
describe('forgotten password', () => {
  const forgot = (email = EMAIL) => visitor().post('/api/auth/forgot-password', { email });
  const reset = (token: string, password = NEW_PASSWORD) => visitor().post('/api/auth/reset-password', { token, password });
  const confirmed = async () => {
    await register();
    await confirm(await emailedToken(EMAIL, 'confirm-email'));
  };

  it('sets a new password through the emailed link and ends every session', async () => {
    await confirmed();
    const oldPhone = visitor();
    expectStatus(await login(PASSWORD, oldPhone), 200, 'login');

    expectStatus(await forgot(), 202, 'forgot');
    expectStatus(await reset(await emailedToken(EMAIL, 'reset-password')), 200, 'reset');

    expect((await login(PASSWORD)).statusCode).toBe(401);
    expect((await login(NEW_PASSWORD)).statusCode).toBe(200);
    expect((await oldPhone.get('/api/profile/assignments')).statusCode).toBe(401);
    expect((await oldPhone.post('/api/auth/refresh')).statusCode).toBe(401);
  });

  it('also confirms the address: only its owner can have the link', async () => {
    await register();
    await forgot();
    await reset(await emailedToken(EMAIL, 'reset-password'));
    expect((await login(NEW_PASSWORD)).statusCode).toBe(200);
  });

  it('accepts a link once, and makes older links useless', async () => {
    await confirmed();
    await forgot();
    const first = await emailedToken(EMAIL, 'reset-password');
    await forgot();
    const second = await emailedToken(EMAIL, 'reset-password', 2);
    expectStatus(await reset(second), 200, 'reset');
    for (const token of [first, second]) {
      const res = await reset(token, 'third-horse-battery-9');
      expect([res.statusCode, res.json()]).toEqual([400, { error: 'LINK_INVALID' }]);
    }
  });

  it('refuses an expired link, and one meant for confirming an address', async () => {
    await register();
    const confirmation = await emailedToken(EMAIL, 'confirm-email');
    expect((await reset(confirmation)).json()).toEqual({ error: 'LINK_INVALID' });
    await forgot();
    const token = await emailedToken(EMAIL, 'reset-password');
    await expire();
    expect((await reset(token)).json()).toEqual({ error: 'LINK_INVALID' });
  });

  it('refuses a weak password and leaves the link usable', async () => {
    await confirmed();
    await forgot();
    const token = await emailedToken(EMAIL, 'reset-password');
    const res = await reset(token, 'password');
    expect([res.statusCode, res.json<{ error: string }>().error]).toEqual([400, 'VALIDATION_ERROR']);
    expectStatus(await reset(token), 200, 'reset');
  });

  it('answers the same for an address without an account, and sends nothing', async () => {
    const res = await forgot('nobody@example.test');
    expect([res.statusCode, res.json()]).toEqual([202, { ok: true }]);
    await new Promise((r) => setTimeout(r, 200));
    expect(emailsTo('nobody@example.test')).toHaveLength(0);
  });

  it('lets only one of two simultaneous requests use a link', async () => {
    await confirmed();
    await forgot();
    const token = await emailedToken(EMAIL, 'reset-password');
    const both = await Promise.all([reset(token), reset(token)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it('answers before the email is sent, so the time says nothing about the account', async () => {
    await confirmed();
    vi.spyOn(mailer, 'send').mockImplementation(() => new Promise((done) => { setTimeout(done, 1_500); }));
    const started = Date.now();
    expectStatus(await forgot(), 202, 'forgot');
    expect(Date.now() - started).toBeLessThan(1_000);
    await expect.poll(() => vi.mocked(mailer.send).mock.calls.length).toBe(1);
  });

  it('ends API tokens too', async () => {
    await confirmed();
    const organizer = visitor();
    await login(PASSWORD, organizer);
    expectStatus(await organizer.post('/api/api-tokens', { label: 'Bot' }), 201, 'create API token');
    await forgot();
    await reset(await emailedToken(EMAIL, 'reset-password'));
    const { rows } = await pool.query<{ revoked: boolean }>('SELECT revoked_at IS NOT NULL AS revoked FROM api_tokens');
    expect(rows).toEqual([{ revoked: true }]);
  });
});
