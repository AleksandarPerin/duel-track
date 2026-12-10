import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, resetDb, signUp, createTournament, assignJudge, expectStatus } from '../../test/harness';

// As a TO, I can open sign-ups for my draft tournament so players can
// register through its link; only I can, only once, and never after it
// has started.
describe('POST /api/tournaments/:id/registration/open', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  async function status(id: string): Promise<string> {
    return (await pool.query<{ status: string }>('SELECT status FROM tournaments WHERE id = $1', [id])).rows[0]!.status;
  }

  it('moves a draft tournament to registration, and its sign-up link then works', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);

    const res = await organizer.post(`/api/tournaments/${t.id}/registration/open`);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: t.id, status: 'registration' });
    const link = (await organizer.get(`/api/tournaments/${t.id}/registration-link`)).json<{ token: string; path: string }>();
    expect(link.path).toBe(`/register/${link.token}`);
    const info = await new Session(app).get(`/api/public/register/${link.token}`);
    expect(info.statusCode).toBe(200);
    expect(info.json()).toMatchObject({ status: 'registration' });
  });

  it.each([
    ['a judge assigned to the tournament', 403],
    ['a signed-in stranger', 403],
    ['a signed-out visitor', 401],
  ])('refuses %s, leaving it in draft', async (who, code) => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    let caller: Session;
    if (who.startsWith('a judge')) {
      caller = await signUp(app, 'Judge');
      await assignJudge(organizer, t.id, caller);
    } else if (who.startsWith('a signed-in')) {
      caller = await signUp(app, 'Stranger');
    } else {
      caller = new Session(app);
    }

    expect((await caller.post(`/api/tournaments/${t.id}/registration/open`)).statusCode).toBe(code);
    expect(await status(t.id)).toBe('draft');
  });

  it('refuses a second open with 409', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/registration/open`), 200, 'first open');

    const again = await organizer.post(`/api/tournaments/${t.id}/registration/open`);

    expect(again.statusCode).toBe(409);
    expect(again.json<{ error: string }>().error).toBe('TOURNAMENT_NOT_EDITABLE');
  });

  it('refuses once the tournament has started, leaving it in progress', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 8 });
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/start`), 201, 'start');

    const res = await organizer.post(`/api/tournaments/${t.id}/registration/open`);

    expect(res.statusCode).toBe(409);
    expect(await status(t.id)).toBe('in_progress');
  });

  it('answers 404 for a tournament that does not exist and 400 for a malformed id', async () => {
    const organizer = await signUp(app, 'Organizer');
    const missing = await organizer.post('/api/tournaments/00000000-0000-4000-8000-000000000000/registration/open');
    expect([missing.statusCode, missing.json<{ error: string }>().error]).toEqual([404, 'TOURNAMENT_NOT_FOUND']);
    const malformed = await organizer.post('/api/tournaments/not-a-uuid/registration/open');
    expect([malformed.statusCode, malformed.json<{ error: string }>().error]).toEqual([400, 'INVALID_ID']);
  });

  // Opening sign-ups and starting from two devices at once: whichever wins,
  // a started tournament must never be flipped back to 'registration'.
  it('never reopens a tournament that a concurrent start has already started', async () => {
    const organizer = await signUp(app, 'Organizer');
    const broken: string[] = [];
    for (let i = 0; i < 12; i++) {
      const t = await createTournament(organizer);
      // Players straight into the table: adding 8 x 12 through the API
      // would hit its rate limit. Start and open below go through the API.
      await pool.query(
        `INSERT INTO tournament_players (tournament_id, guest_name, sort_seed)
         SELECT $1, 'Guest ' || n, n FROM generate_series(1, 8) AS n`,
        [t.id],
      );
      const [start, open] = await Promise.all([
        organizer.post(`/api/tournaments/${t.id}/start`),
        organizer.post(`/api/tournaments/${t.id}/registration/open`),
      ]);
      // Start succeeds in either order (draft and registration both start),
      // so every iteration really tests the race; open either won or lost.
      expect(start.statusCode, `start: ${start.body}`).toBe(201);
      expect([200, 409], `open: ${open.body}`).toContain(open.statusCode);
      const { rows } = await pool.query<{ status: string; rounds: string }>(
        `SELECT t.status, (SELECT count(*) FROM rounds r WHERE r.tournament_id = t.id) AS rounds
         FROM tournaments t WHERE t.id = $1`,
        [t.id],
      );
      expect(Number(rows[0]!.rounds)).toBe(1);
      if (rows[0]!.status !== 'in_progress') broken.push(`${t.id}: ${rows[0]!.status} (open ${open.statusCode})`);
    }
    expect(broken).toEqual([]);
  });
});
