import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb, signUp, createTournament, assignJudge, expectStatus } from '../../test/harness';

// As a TO or judge, I can see a closed round's standings before they are
// published; nobody else can (PRD RES-05).
describe('GET /api/tournaments/:id/rounds/:n/standings', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  it('shows unpublished standings to the organizer and judges only, and published ones to any signed-in user', async () => {
    const organizer = await signUp(app, 'Organizer');
    const judge = await signUp(app, 'Judge');
    const stranger = await signUp(app, 'Stranger');
    const { id } = await createTournament(organizer, { guests: 8 });
    await assignJudge(organizer, id, judge);
    // A judge of another tournament is a stranger here.
    await assignJudge(stranger, (await createTournament(stranger)).id, await signUp(app, 'Other Judge'));
    expectStatus(await organizer.post(`/api/tournaments/${id}/start`), 201, 'start');
    const { pairings } = (await organizer.get(`/api/tournaments/${id}/rounds/1/pairings`)).json<{ pairings: { id: string }[] }>();
    for (const p of pairings) {
      const result = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
      expectStatus(await organizer.post(`/api/tournaments/${id}/pairings/${p.id}/result`, result), 201, 'result');
    }
    expectStatus(await organizer.post(`/api/tournaments/${id}/advance`, { round_number: 1 }), 201, 'close');

    const url = `/api/tournaments/${id}/rounds/1/standings`;
    const codes = async () => Promise.all([organizer, judge, stranger, new Session(app)].map(async (s) => (await s.get(url)).statusCode));
    expect(await codes()).toEqual([200, 200, 404, 401]);
    expect((await judge.get(url)).json()).toHaveLength(8);
    expect((await judge.post(`/api/tournaments/${id}/rounds/1/publish`)).statusCode).toBe(403);

    expectStatus(await organizer.post(`/api/tournaments/${id}/rounds/1/publish`), 200, 'publish');
    expect(await codes()).toEqual([200, 200, 200, 401]);
  });
});
