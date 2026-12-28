import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { Session, confirmEmail, createTestApp, resetDb, expectStatus } from '../../test/harness';

// As a TO, I can create an account (anyone may, signed in or not), then sign
// in with it once the address is confirmed (email-verification.int.test.ts).
describe('POST /api/auth/register', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  const password = 'correct-horse-battery-9';

  it('creates an account an anonymous visitor can then sign in with', async () => {
    const visitor = new Session(app);
    const res = await visitor.post('/api/auth/register', {
      email: 'New.TO@Example.test', display_name: '  Ana TO  ', password,
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<Record<string, unknown>>();
    expect(Object.keys(body).sort()).toEqual(['display_name', 'email', 'email_sent', 'id', 'role']);
    expect(body).toMatchObject({ email: 'new.to@example.test', display_name: 'Ana TO' });
    // No session yet: the address has to be confirmed first.
    expect(res.cookies.map((c) => c.name)).not.toContain('access_token');

    const { rows } = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE email = $1', ['new.to@example.test'],
    );
    expect(rows[0]!.password_hash).not.toContain(password);

    await confirmEmail(app, 'new.to@example.test');
    const login = await visitor.post('/api/auth/login', { email: 'new.to@example.test', password });
    expect(login.statusCode).toBe(200);
  });

  it('lets a signed-in user create another account', async () => {
    const s = new Session(app);
    expectStatus(await s.post('/api/auth/register', { email: 'first@example.test', display_name: 'First', password }), 201, 'register');
    await confirmEmail(app, 'first@example.test');
    expectStatus(await s.post('/api/auth/login', { email: 'first@example.test', password }), 200, 'login');
    const res = await s.post('/api/auth/register', { email: 'second@example.test', display_name: 'Second', password });
    expect(res.statusCode).toBe(201);
  });

  it('refuses an email that is already registered, whatever its case', async () => {
    const s = new Session(app);
    expectStatus(await s.post('/api/auth/register', { email: 'taken@example.test', display_name: 'A', password }), 201, 'register');
    const res = await s.post('/api/auth/register', { email: 'TAKEN@example.test', display_name: 'B', password });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'EMAIL_TAKEN' });
  });

  it.each([
    ['a password under 8 characters', { password: 'short1!' }, 'password'],
    ['a very common password', { password: 'password' }, 'password'],
    ['a blank display name', { display_name: '   ' }, 'display_name'],
    ['an invalid email', { email: 'not-an-email' }, 'email'],
  ])('refuses %s with the field named', async (_what, override, field) => {
    const res = await new Session(app).post('/api/auth/register', {
      email: 'valid@example.test', display_name: 'Valid', password, ...override,
    });
    expect(res.statusCode).toBe(400);
    const body = res.json<{ error: string; details: { fieldErrors: Record<string, string[]> } }>();
    expect(body.error).toBe('VALIDATION_ERROR');
    expect(Object.keys(body.details.fieldErrors)).toEqual([field]);
  });
});
