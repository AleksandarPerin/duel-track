import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { isPossibleScore, type ResultInput } from '@dueltrack/shared';
import { pool } from '../db/pool';
import { createTestApp, createTournament, expectStatus, resetDb, signUp, startedTournament } from '../../test/harness';

// One drawn game at most is a product decision (PRD decision log): MTR 2.1 has
// no such limit, so 2-0-2 is refused although it could happen.
//
// As a TO or judge, I can record the score of a match that time cut short.
//
// Sources (MTR, blogs.magicjudges.org/rules/, read 2026-12-28):
// - 2.1: "Drawn games do not count toward this goal. If the round ends
//   before a player has won the required number of games, the winner of the
//   match is the player who has won the most games at that point. If both
//   players have equal game wins, the match is a draw."
// - 2.4: "If the game is incomplete at the end of additional turns, the game
//   is considered a draw." and "Once time is called, no new games should
//   begin." So the last game is drawn (1-0-1) or never started (1-0).
let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

const score = (outcome: string, player1_game_wins: number, player2_game_wins: number, games_drawn: number) =>
  ({ outcome, player1_game_wins, player2_game_wins, games_drawn });

const ACCEPTED = [
  score('player1_win', 1, 0, 0), score('player1_win', 1, 0, 1), score('player1_win', 2, 0, 1), score('player1_win', 2, 1, 1),
  score('player2_win', 0, 1, 0), score('player2_win', 0, 1, 1), score('player2_win', 0, 2, 1), score('player2_win', 1, 2, 1),
  score('draw', 1, 1, 0), score('draw', 0, 0, 1),
];
const REFUSED = [
  score('player1_win', 0, 0, 1), score('player1_win', 1, 1, 0), score('player1_win', 0, 1, 0), score('player2_win', 1, 0, 1),
  score('draw', 1, 0, 1), score('draw', 0, 0, 0), score('draw', 2, 2, 0), score('player1_win', 2, 0, 2),
  score('intentional_draw', 0, 0, 1), score('double_loss', 1, 0, 0),
];

describe('scores of matches that time cut short', () => {
  it('are accepted and stored, entered or as a correction; others are refused', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await startedTournament(organizer);
    const url = `/api/tournaments/${t.id}/pairings/${t.pairings.find((p) => !p.is_bye)!.id}/result`;
    for (const s of REFUSED) expect([s, (await organizer.post(url, s)).statusCode]).toEqual([s, 400]);
    const [first, ...others] = ACCEPTED;
    expectStatus(await organizer.post(url, first), 201, 'enter');
    for (const s of [...others, first!]) {
      expectStatus(await organizer.request('PATCH', url, s), 200, JSON.stringify(s));
      const { rows } = await pool.query('SELECT outcome, player1_game_wins, player2_game_wins, games_drawn FROM results');
      expect(rows).toEqual([s]);
    }
    for (const s of REFUSED) expect([s, (await organizer.request('PATCH', url, s)).statusCode]).toEqual([s, 400]);
  });

  // Every combination, one row at a time: the database and the server agree.
  it('are also checked by the database, by the same rule', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await startedTournament(organizer);
    const disagree: unknown[] = [];
    for (const outcome of ['player1_win', 'player2_win', 'draw', 'intentional_draw', 'double_loss'])
      for (const p1 of [0, 1, 2, 3]) for (const p2 of [0, 1, 2, 3]) for (const drawn of [0, 1, 2]) {
        const s = score(outcome, p1, p2, drawn);
        const stored = await pool.query(
          `INSERT INTO results (pairing_id, outcome, player1_game_wins, player2_game_wins, games_drawn, entered_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [t.pairings[0]!.id, outcome, p1, p2, drawn, organizer.user!.id],
        ).then(() => true, (err: { code?: string }) => { if (err.code !== '23514') throw err; return false; });
        if (stored) await pool.query('DELETE FROM results');
        if (stored !== isPossibleScore(s as ResultInput)) disagree.push(s);
      }
    expect(disagree).toEqual([]);
  });

  // MTR 2.4: "In single-elimination rounds, matches may not end in a draw."
  it('let a top-cut match end 1-0, but not in a draw', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 8 });
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { top_cut: 2 }), 200, 'top cut');
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/start`), 201, 'start');
    const enter = async (round: number, s: object) => {
      const { pairings } = (await organizer.get(`/api/tournaments/${t.id}/rounds/${round}/pairings`)).json<{ pairings: { id: string }[] }>();
      return Promise.all(pairings.map((p) => organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, s)));
    };
    for (const round of [1, 2, 3]) {
      for (const res of await enter(round, score('player1_win', 1, 0, 0))) expectStatus(res, 201, 'result');
      expect((await organizer.post(`/api/tournaments/${t.id}/advance`, { round_number: round })).statusCode).toBeLessThan(300);
    }
    const [draw] = await enter(4, score('draw', 0, 0, 1));
    expect(draw!.json()).toMatchObject({ error: 'INVALID_ELIMINATION_RESULT' });
    expectStatus((await enter(4, score('player1_win', 1, 0, 0)))[0]!, 201, 'final');
  });
});
