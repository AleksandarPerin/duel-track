import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, createTournament, expectStatus, resetDb, signUp } from '../../test/harness';

// As a TO, I get a top cut played as a fixed bracket, with as many players
// as I announced.
let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

type P = { id: string; table_number: number; is_bye: boolean; player1_id: string; player2_id: string | null };
type Event = { s: Session; id: string; pairings: P[] };

async function start(guests: number, top_cut: number): Promise<Event> {
  const s = await signUp(app, 'Organizer');
  const { id } = await createTournament(s, { guests });
  expectStatus(await s.patch(`/api/tournaments/${id}`, { top_cut, total_rounds: 3 }), 200, 'settings');
  const res = await s.post(`/api/tournaments/${id}/start`);
  expectStatus(res, 201, 'start');
  return { s, id, pairings: res.json<{ pairings: P[] }>().pairings };
}

// Player 1 wins, except at the given tables.
async function enter({ s, id, pairings }: Event, upsets: number[] = []) {
  for (const p of pairings.filter((x) => !x.is_bye)) {
    const result = upsets.includes(p.table_number)
      ? { outcome: 'player2_win', player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0 }
      : { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
    expectStatus(await s.post(`/api/tournaments/${id}/pairings/${p.id}/result`, result), 201, 'result');
  }
}

async function close(e: Event): Promise<Event> {
  const res = await e.s.post(`/api/tournaments/${e.id}/advance`, {});
  expectStatus(res, 201, 'close');
  return { ...e, pairings: res.json<{ pairings: P[] }>().pairings };
}

// The players still in, best final Swiss standing first.
async function seeds(id: string): Promise<string[]> {
  const { rows } = await pool.query<{ player_id: string }>(
    `SELECT s.player_id FROM standings s JOIN tournament_players p ON p.id = s.player_id
     WHERE s.tournament_id = $1 AND s.round_number = 3 AND p.status = 'active' ORDER BY s.rank`, [id],
  );
  return rows.map((r) => r.player_id);
}

// The better Swiss standing is listed first: that player chooses who plays
// first (MTR 2.2).
const inOrder = (pairings: P[]) => pairings.map((p) => [p.player1_id, p.player2_id]);
const matches = (pairings: P[]) => pairings.map((p) => [p.player1_id, p.player2_id].sort());
const expected = (pairs: [string, string][]) => pairs.map((p) => [...p].sort());

// MTR 10.4 (blogs.magicjudges.org/rules/mtr10-4/, read 2026-12-28): "For an
// 8-player playoff, the 1st place player plays the 8th place player, the 2nd
// place player plays the 7th place player, the 3rd place player plays the 6th
// place player, and the 4th place player plays the 5th place player. The
// winners of the 1st/8th place and 4th/5th place matches play each other in
// the next round of the playoff. The winners of the 2nd/7th place and 3rd/6th
// place matches play each other in the next round of the playoff."
describe('a Top 8', () => {
  it('keeps its bracket after upsets: 1/8 meets 4/5, and 2/7 meets 3/6', async () => {
    let e = await start(8, 8);
    for (let round = 1; round <= 3; round++) { await enter(e); e = await close(e); }
    const s = await seeds(e.id);
    const [s1, s2, s3, s4, s5, s6, s7, s8] = s as [string, string, string, string, string, string, string, string];
    expect(matches(e.pairings)).toEqual(expected([[s1, s8], [s2, s7], [s3, s6], [s4, s5]]));

    // Seeds 8, 2, 3 and 4 win. Re-seeding would pair 2 with 8 and 3 with 4.
    await enter(e, [1]);
    e = await close(e);
    expect(inOrder(e.pairings)).toEqual([[s4, s8], [s2, s3]]);

    await enter(e);
    e = await close(e);
    expect(inOrder(e.pairings)).toEqual([[s2, s4]]);
  });

  // MTR 2.10: "the highest ranked remaining player receives a bye".
  it('gives the bye to the best Swiss standing left after a drop, not to the top of the bracket', async () => {
    let e = await start(8, 8);
    for (let round = 1; round <= 3; round++) { await enter(e); e = await close(e); }
    const [, s2, s3, s4, , , , s8] = await seeds(e.id);
    await enter(e, [1]); // 8 beats 1; then the winner of 4/5 drops
    expectStatus(await e.s.patch(`/api/tournaments/${e.id}/players/${s4}/drop`, {}), 200, 'drop');
    e = await close(e);
    expect(inOrder(e.pairings)).toEqual([[s2, null], [s3, s8]]);
  });

  it('with seven players keeps its bracket after an upset too', async () => {
    let e = await start(8, 8);
    for (let round = 1; round <= 3; round++) {
      await enter(e);
      if (round === 3) {
        expectStatus(await e.s.patch(`/api/tournaments/${e.id}/players/${e.pairings[0]!.player2_id}/drop`, {}), 200, 'drop');
      }
      e = await close(e);
    }
    const [s1, s2, s3, s4, s5, s6, s7] = await seeds(e.id);
    expect(inOrder(e.pairings)).toEqual([[s1, null], [s2, s7], [s3, s6], [s4, s5]]);
    await enter(e, [3]); // 6 beats 3
    e = await close(e);
    expect(inOrder(e.pairings)).toEqual([[s1, s4], [s2, s6]]);
  });
});

// Product decision: the MTR forbids a replacement after the cut (2.10) and
// says nothing about a player who drops before it.
describe('a player who drops before the cut', () => {
  it.each([[10, 8], [8, 4], [8, 2]])('of %i players is replaced in a Top %i by the next in the standings', async (guests, cut) => {
    let e = await start(guests, cut);
    for (let round = 1; round <= 2; round++) { await enter(e); e = await close(e); }
    await enter(e);
    const leader = e.pairings.find((p) => p.table_number === 1)!.player1_id;
    expectStatus(await e.s.patch(`/api/tournaments/${e.id}/players/${leader}/drop`, {}), 200, 'drop');
    e = await close(e);

    // Three wins: they had a place to lose. Dropped players are ranked last.
    const { rows } = await pool.query<{ match_points: number; rank: number }>(
      'SELECT match_points, rank FROM standings WHERE tournament_id = $1 AND round_number = 3 AND player_id = $2', [e.id, leader],
    );
    expect(rows).toEqual([{ match_points: 9, rank: guests }]);
    const s = await seeds(e.id);
    expect(e.pairings.map((p) => p.is_bye)).toEqual(Array(cut / 2).fill(false));
    expect(matches(e.pairings)).toEqual(expected(Array.from({ length: cut / 2 }, (_, i) => [s[i]!, s[cut - 1 - i]!])));
  });
});
