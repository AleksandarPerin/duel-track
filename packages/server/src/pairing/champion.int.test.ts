import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb, signUp, createTournament, expectStatus } from '../../test/harness';

// As a TO or spectator, I can see who won the top cut.
describe('the champion of a top cut', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type P = { id: string; player1_id: string; player2_id: string | null };
  const pairings = async (s: Session, t: string, n: number) =>
    (await s.get(`/api/tournaments/${t}/rounds/${n}/pairings`)).json<{ pairings: P[]; champion: string | null }>();
  const champions = async (s: Session, t: string, n: number) => [
    (await pairings(s, t, n)).champion,
    (await new Session(app).get(`/api/public/tournaments/${t}/export/json`)).json<{ champion: string | null }>().champion,
  ];
  async function enter(s: Session, t: string, n: number) {
    const round = await pairings(s, t, n);
    for (const p of round.pairings.filter((x) => x.player2_id)) {
      const r = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
      expectStatus(await s.post(`/api/tournaments/${t}/pairings/${p.id}/result`, r), 201, 'result');
    }
    return round.pairings;
  }
  const close = async (s: Session, t: string, n: number) => {
    const res = await s.post(`/api/tournaments/${t}/advance`, { round_number: n });
    expect(res.statusCode).toBeLessThan(300);
  };
  async function untilTopCut(top_cut: number) {
    const s = await signUp(app);
    const { id } = await createTournament(s, { guests: 8 });
    expectStatus(await s.patch(`/api/tournaments/${id}`, { top_cut }), 200, 'top cut');
    expectStatus(await s.post(`/api/tournaments/${id}/start`), 201, 'start');
    for (const n of [1, 2, 3]) { await enter(s, id, n); await close(s, id, n); }
    const names = (await s.get(`/api/tournaments/${id}/players`)).json<{ id: string; display_name: string }[]>();
    return { s, id, nameOf: (pid: string) => names.find((p) => p.id === pid)!.display_name };
  }

  it('is the winner of the final, once that round is closed', async () => {
    const { s, id, nameOf } = await untilTopCut(2);
    const [final] = await enter(s, id, 4);
    expect(await champions(s, id, 4)).toEqual([null, null]);
    await close(s, id, 4);
    const name = nameOf(final!.player1_id);
    expect(await champions(s, id, 4)).toEqual([name, name]);
  });

  // MTR 2.10: nobody replaces a player who drops after the cut.
  it('is the other semi-final winner when one of them drops before the final', async () => {
    const { s, id, nameOf } = await untilTopCut(4);
    const [a, b] = await enter(s, id, 4);
    expectStatus(await s.patch(`/api/tournaments/${id}/players/${a!.player1_id}/drop`), 200, 'drop');
    await close(s, id, 4);
    const name = nameOf(b!.player1_id);
    expect(await champions(s, id, 4)).toEqual([name, name]);
  });

  // Two drops: a quarter-final winner, so three play on and the highest ranked
  // has a bye; then the winner of the semi-final, which leaves the bye player.
  it('is the player with the bye when the only other one left drops', async () => {
    const { s, id, nameOf } = await untilTopCut(8);
    const quarters = await enter(s, id, 4);
    expectStatus(await s.patch(`/api/tournaments/${id}/players/${quarters[3]!.player1_id}/drop`), 200, 'drop');
    await close(s, id, 4);
    const semis = (await pairings(s, id, 5)).pairings;
    const bye = semis.find((p) => !p.player2_id)!;
    await enter(s, id, 5);
    expectStatus(await s.patch(`/api/tournaments/${id}/players/${semis.find((p) => p.player2_id)!.player1_id}/drop`), 200, 'drop');
    await close(s, id, 5);
    expect(await champions(s, id, 5)).toEqual([nameOf(bye.player1_id), nameOf(bye.player1_id)]);
  });

  it('is nobody in a Swiss-only event', async () => {
    const { s, id } = await untilTopCut(0);
    expect(await champions(s, id, 3)).toEqual([null, null]);
  });
});
