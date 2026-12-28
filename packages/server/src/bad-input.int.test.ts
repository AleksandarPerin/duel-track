import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb, signUp, createTournament, expectStatus } from '../test/harness';

// Input that Postgres cannot store is the sender's mistake (400), not a
// server fault (500), and a name has to show something on screen.
describe('input the database cannot store', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  const NAMES: [string, string][] = [
    ['a NUL character', 'An\0n'],
    ['only a zero-width space', '\u200b'],
    ['only a right-to-left mark', '\u200f'],
    ['an unpaired surrogate', 'An\ud800n'],
    ['only a Hangul filler', '\u3164'],
  ];

  it.each(NAMES)('refuses a name with %s for players, sign-ups, tournaments and accounts', async (_what, name) => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer);
    const answers = [
      await organizer.post(`/api/tournaments/${t.id}/players`, { type: 'guest', guest_name: name }),
      await organizer.post('/api/tournaments', { name, format: 'modern', total_rounds: 3, top_cut: 0 }),
      await organizer.patch(`/api/tournaments/${t.id}`, { name }),
      await new Session(app).post('/api/auth/register', { email: 'x@example.test', display_name: name, password: 'correct-horse-battery-9' }),
    ];
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/registration/open`), 200, 'open');
    const { token } = (await organizer.get(`/api/tournaments/${t.id}/registration-link`)).json<{ token: string }>();
    answers.push(await new Session(app).post(`/api/public/register/${token}`, { guest_name: name }));
    expect(answers.map((r) => [r.statusCode, r.json<{ error: string }>().error])).toEqual(Array(5).fill([400, 'VALIDATION_ERROR']));
  });

  it('keeps names in any script, with joiners and emoji', async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer);
    for (const name of ['محمد', '山田太郎', 'क्षत्रिय', '👩‍👩‍👧', 'Zoë O’Neil-Smith']) {
      const res = await organizer.post(`/api/tournaments/${t.id}/players`, { type: 'guest', guest_name: name });
      expect(res.statusCode).toBe(201);
    }
  });

  it('reports unusable names in a CSV import, and imports the rest', async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer);
    const res = await organizer.post(`/api/tournaments/${t.id}/players/import`, 'display_name\nAnn\nBe\0n\n\u200b\n');
    expect(res.statusCode).toBeLessThan(300);
    expect(res.json<{ imported: number; errors: { row: number }[] }>()).toMatchObject({ imported: 1, errors: [{ row: 3 }, { row: 4 }] });
  });

  it('refuses a seed beyond any database number and a search with a NUL character', async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer, { guests: 1 });
    const [p] = (await organizer.get(`/api/tournaments/${t.id}/players`)).json<{ id: string }[]>();
    const seeds = await organizer.request('PATCH', `/api/tournaments/${t.id}/players/seeds`, { seeds: [{ player_id: p!.id, sort_seed: 99_999_999_999 }] });
    expect(seeds.statusCode).toBe(400);
    expect((await organizer.get('/api/public/tournaments/archive?q=%00')).statusCode).toBe(400);
  });

  it('refuses a venue with a NUL character', async () => {
    const organizer = await signUp(app);
    const res = await organizer.post('/api/tournaments', { name: 'Cup', venue: 'A\0B', format: 'modern', total_rounds: 3, top_cut: 0 });
    expect(res.statusCode).toBe(400);
  });

  it('answers a round number beyond any round with 4xx on every endpoint', async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer, { guests: 8 });
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/start`), 201, 'start');
    const round = `/rounds/99999999999`;
    const codes = [
      await organizer.get(`/api/tournaments/${t.id}/rounds/1abc/pairings`),
      await organizer.get(`/api/tournaments/${t.id}${round}/pairings`),
      await organizer.get(`/api/tournaments/${t.id}${round}/standings`),
      await organizer.post(`/api/tournaments/${t.id}${round}/publish`),
      await organizer.get(`/api/public/tournaments/${t.id}${round}/pairings`),
      await organizer.get(`/api/public/tournaments/${t.id}${round}/standings`),
    ].map((r) => r.statusCode);
    expect(codes.filter((c) => c < 400 || c >= 500)).toEqual([]);
  });

  it('refuses a force-advance reason that the audit log cannot store, and leaves the round open', async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer, { guests: 8 });
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/start`), 201, 'start');
    for (const reason of ['a\0b', 'a\ud800b']) {
      expect((await organizer.post(`/api/tournaments/${t.id}/force-advance`, { reason, round_number: 1 })).statusCode).toBe(400);
    }
    const round = (await organizer.get(`/api/tournaments/${t.id}/rounds/1/pairings`)).json<{ round: { status: string } }>();
    expect(round.round.status).toBe('active');
  });
});
