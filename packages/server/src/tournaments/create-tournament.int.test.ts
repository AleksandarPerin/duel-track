import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb, signUp, expectStatus, confirmEmail } from '../../test/harness';

// As a TO, I can create a tournament (name, format, REL, venue, date, Swiss
// rounds, top cut) and it is on my dashboard straight away (PRD TRN-01).
// Any signed-in account may create one and becomes its organizer; nobody else
// sees it on their dashboard.
describe('POST /api/tournaments', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  const valid = {
    name: '  Friday Night Modern  ',
    format: 'modern',
    rel_level: 'competitive',
    venue: 'The Game Shop',
    scheduled_at: '2026-12-18T18:30:00.000Z',
    total_rounds: 5,
    top_cut: 8,
  };

  type Assignment = { tournament_id: string; tournament_name: string; tournament_status: string; is_organizer: boolean };

  it('creates a draft tournament owned by the caller, on their dashboard at once', async () => {
    const organizer = await signUp(app, 'Organizer');
    const res = await organizer.post('/api/tournaments', valid);
    expectStatus(res, 201, 'create');
    const t = res.json<Record<string, unknown>>();
    expect(t).toMatchObject({
      name: 'Friday Night Modern',
      format: 'modern',
      rel_level: 'competitive',
      venue: 'The Game Shop',
      status: 'draft',
      total_rounds: 5,
      top_cut: 8,
      current_round: 0,
      organizer_id: organizer.user!.id,
    });
    expect(new Date(t.scheduled_at as string).toISOString()).toBe(valid.scheduled_at);

    const mine = (await organizer.get('/api/profile/assignments')).json<Assignment[]>();
    expect(mine).toEqual([
      expect.objectContaining({ tournament_id: t.id, tournament_name: 'Friday Night Modern', tournament_status: 'draft', is_organizer: true }),
    ]);
  });

  it('does not appear on anyone else’s dashboard', async () => {
    const organizer = await signUp(app, 'Organizer');
    const stranger = await signUp(app, 'Stranger');
    expectStatus(await organizer.post('/api/tournaments', valid), 201, 'create');
    expect((await stranger.get('/api/profile/assignments')).json<Assignment[]>()).toEqual([]);
  });

  it('stores a blank venue and a missing date as empty, and defaults REL to regular', async () => {
    const organizer = await signUp(app, 'Organizer');
    const res = await organizer.post('/api/tournaments', {
      name: 'Casual Pioneer', format: 'pioneer', venue: '   ', total_rounds: 3, top_cut: 0,
    });
    expectStatus(res, 201, 'create');
    expect(res.json()).toMatchObject({ venue: null, scheduled_at: null, rel_level: 'regular', top_cut: 0 });
  });

  it('refuses an anonymous caller', async () => {
    const res = await new Session(app).post('/api/tournaments', valid);
    expect(res.statusCode).toBe(401);
  });

  it('refuses a request without the CSRF token', async () => {
    // Signed in (session cookies only), but never fetched a CSRF token.
    const credentials = { email: `no.csrf.${Date.now()}@example.test`, password: 'correct-horse-battery-9' };
    await new Session(app).post('/api/auth/register', { ...credentials, display_name: 'No Token' });
    await confirmEmail(app, credentials.email);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials });
    expectStatus(login, 200, 'login');
    const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

    const res = await app.inject({ method: 'POST', url: '/api/tournaments', payload: valid, headers: { cookie } });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: string }>().error).toMatch(/^FST_CSRF_/);
    // Proves the 403 is the missing token, not the session: with it, 201.
    const withToken = await app.inject({ method: 'GET', url: '/api/auth/csrf', headers: { cookie } });
    const csrfCookie = withToken.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const ok = await app.inject({
      method: 'POST', url: '/api/tournaments', payload: valid,
      headers: { cookie: `${cookie}; ${csrfCookie}`, 'x-csrf-token': withToken.json<{ csrfToken: string }>().csrfToken },
    });
    expect(ok.statusCode).toBe(201);
  });

  it.each([
    ['a blank name', { name: '   ' }, 'name'],
    ['an unknown format', { format: 'commander' }, 'format'],
    ['2 Swiss rounds', { total_rounds: 2 }, 'total_rounds'],
    ['11 Swiss rounds', { total_rounds: 11 }, 'total_rounds'],
    ['a Top 6', { top_cut: 6 }, 'top_cut'],
    ['a date without a time zone', { scheduled_at: '2026-12-18T18:30' }, 'scheduled_at'],
  ])('refuses %s, naming the field', async (_what, change, field) => {
    const organizer = await signUp(app, 'Organizer');
    const res = await organizer.post('/api/tournaments', { ...valid, ...change });
    expect(res.statusCode).toBe(400);
    const body = res.json<{ error: string; details: { fieldErrors: Record<string, string[]> } }>();
    expect(body.error).toBe('VALIDATION_ERROR');
    expect(Object.keys(body.details.fieldErrors)).toEqual([field]);
  });

  // The create form asks for the expected player count only to suggest the
  // round count; it must not be sent, because the schema is strict.
  it('refuses fields it does not know, such as an expected player count', async () => {
    const organizer = await signUp(app, 'Organizer');
    const res = await organizer.post('/api/tournaments', { ...valid, expected_players: 24 });
    expect(res.statusCode).toBe(400);
    const body = res.json<{ error: string; details: { formErrors: string[] } }>();
    expect(body.error).toBe('VALIDATION_ERROR');
    expect(body.details.formErrors.join(' ')).toContain('expected_players');
  });
});
