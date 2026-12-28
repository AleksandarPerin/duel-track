import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, resetDb, signUp, createTournament, expectStatus } from '../../test/harness';

// As a TO, I can drop a player during the top cut, and the bracket carries on.
//
// A player whose match in the active elimination round is unfinished
// concedes it (MTR 2.5, effective 27 February 2026: "If a player refuses to
// play, it is assumed that they have conceded the match.") and the opponent
// advances. A player already through this round (a bye, or a recorded win)
// is simply not advanced: MTR 2.10 (effective 27 February 2026), "If a
// player drops from a tournament after a cut has been made, no other player
// is advanced as a replacement. If the remaining part of the tournament is
// single elimination, the highest ranked remaining player receives a bye
// for the next round instead." DuelTrack then pairs the remaining
// players by final Swiss standing.
//
// Our reading: "ranked" means the final Swiss standing.
//
// Product decision (the MTR is silent; PRD decision log): the only player
// left who can advance (e.g. the winner of the final) can't be dropped,
// since that would leave the event without a winner.
describe('dropping a player during the top cut', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type P = { id: string; is_bye: boolean; player1_id: string; player2_id?: string | null };
  type T = { id: string; pairings: P[] };
  const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };

  // 8 players, 3 Swiss rounds, Top 8; one player dropped in round 1, so 7
  // qualify for a bracket of 8 and the top seed gets a bye. Returns the
  // first elimination round's pairings.
  async function inTopCut(organizer: Session): Promise<T> {
    const t = await createTournament(organizer, { guests: 8 });
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { top_cut: 8 }), 200, 'set Top 8');
    const start = await organizer.post(`/api/tournaments/${t.id}/start`);
    expectStatus(start, 201, 'start');
    let pairings = start.json<{ pairings: P[] }>().pairings;
    const early = pairings.find((p) => !p.is_bye)!;
    expectStatus(
      await organizer.patch(`/api/tournaments/${t.id}/players/${early.player1_id}/drop`, { dropper_won_game: false }),
      200, 'drop in Swiss',
    );
    for (let round = 1; round <= 3; round++) {
      for (const p of pairings.filter((x) => !x.is_bye && x.id !== early.id)) {
        expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
      }
      const next = await organizer.post(`/api/tournaments/${t.id}/advance`, { round_number: round });
      expectStatus(next, 201, `close round ${round}`);
      pairings = next.json<{ pairings: P[] }>().pairings;
    }
    expect(await statusOf(organizer, t.id)).toBe('top_cut');
    return { id: t.id, pairings };
  }

  async function statusOf(organizer: Session, id: string): Promise<string> {
    return (await organizer.get(`/api/tournaments/${id}`)).json<{ status: string }>().status;
  }

  // Records a player-1 win in every unfinished match of the round, then
  // closes it.
  async function finishRound(organizer: Session, t: T): Promise<LightMyRequestResponse> {
    const { rows: done } = await pool.query<{ pairing_id: string }>(
      'SELECT pairing_id FROM results WHERE pairing_id = ANY($1::uuid[])', [t.pairings.map((p) => p.id)],
    );
    const finished = new Set(done.map((r) => r.pairing_id));
    for (const p of t.pairings.filter((x) => !x.is_bye && !finished.has(x.id))) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    return organizer.post(`/api/tournaments/${t.id}/advance`, {});
  }

  async function nextRound(organizer: Session, t: T): Promise<T> {
    const res = await finishRound(organizer, t);
    expectStatus(res, 201, 'next elimination round');
    return { id: t.id, pairings: res.json<{ pairings: P[] }>().pairings };
  }

  // Final Swiss rank (round 3) of each player.
  async function swissRank(id: string): Promise<Map<string, number>> {
    const { rows } = await pool.query<{ player_id: string; rank: number }>(
      'SELECT player_id, rank FROM standings WHERE tournament_id = $1 AND round_number = 3', [id],
    );
    return new Map(rows.map((r) => [r.player_id, r.rank]));
  }

  const playersIn = (pairings: P[]) => pairings.flatMap((p) => [p.player1_id, p.player2_id]).filter(Boolean) as string[];

  // `next` holds exactly the quarter-final winners (player 1 of every
  // quarter-final pairing: each bye holder, and every match goes to player 1
  // here) other than the dropped one. Of those three, the best-ranked has
  // the bye and the other two play each other.
  async function expectByeForBestRemaining(t: T, quarters: T, dropped: string) {
    const expected = quarters.pairings.map((p) => p.player1_id).filter((id) => id !== dropped);
    expect(new Set(playersIn(t.pairings))).toEqual(new Set(expected));
    expect(t.pairings).toHaveLength(2);
    const bye = t.pairings.find((p) => p.is_bye)!;
    const match = t.pairings.find((p) => !p.is_bye)!;
    const rank = await swissRank(t.id);
    expect(rank.get(bye.player1_id)!).toBeLessThan(rank.get(match.player1_id)!);
    expect(rank.get(bye.player1_id)!).toBeLessThan(rank.get(match.player2_id!)!);
  }

  it('a player with a bye is dropped; they are not advanced and the best-ranked remaining player gets the next bye', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const bye = t.pairings.find((p) => p.is_bye)!;

    const res = await organizer.patch(`/api/tournaments/${t.id}/players/${bye.player1_id}/drop`, {});
    expectStatus(res, 200, 'drop bye holder');
    expect(res.json()).toMatchObject({ auto_result: null });

    await expectByeForBestRemaining(await nextRound(organizer, t), t, bye.player1_id);
  });

  it('a player who has already won this round is dropped; nobody replaces them', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const match = t.pairings.find((p) => !p.is_bye)!;
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, win), 201, 'result');

    expectStatus(await organizer.patch(`/api/tournaments/${t.id}/players/${match.player1_id}/drop`, {}), 200, 'drop the winner');

    const next = await nextRound(organizer, t);
    expect(playersIn(next.pairings)).not.toContain(match.player2_id);
    await expectByeForBestRemaining(next, t, match.player1_id);
  });

  it('a player who lost this round can still be dropped', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const match = t.pairings.find((p) => !p.is_bye)!;
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, win), 201, 'result');
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}/players/${match.player2_id}/drop`, {}), 200, 'drop the loser');
    expect((await nextRound(organizer, t)).pairings).toHaveLength(2);
  });

  it('a player with an unfinished elimination match concedes it, and the opponent advances', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const first = t.pairings.find((p) => !p.is_bye)!;
    const res = await organizer.patch(`/api/tournaments/${t.id}/players/${first.player1_id}/drop`, { dropper_won_game: true });
    expectStatus(res, 200, 'drop with open match');
    expect(res.json()).toMatchObject({ auto_result: { outcome: 'player2_win', player1_game_wins: 1, player2_game_wins: 2 } });

    const paired = playersIn((await nextRound(organizer, t)).pairings);
    expect(paired).toContain(first.player2_id);
    expect(paired).not.toContain(first.player1_id);
  });

  it('with a bye holder the last player left, dropping them is refused and the event ends with them', async () => {
    const organizer = await signUp(app, 'Organizer');
    const quarters = await inTopCut(organizer);
    const qBye = quarters.pairings.find((p) => p.is_bye)!;
    expectStatus(await organizer.patch(`/api/tournaments/${quarters.id}/players/${qBye.player1_id}/drop`, {}), 200, 'drop the quarter-final bye');
    const semis = await nextRound(organizer, quarters);
    const bye = semis.pairings.find((p) => p.is_bye)!;
    const match = semis.pairings.find((p) => !p.is_bye)!;

    // One semi-finalist leaves mid-match (the other wins it), then the
    // winner leaves too: the bye holder is the only one left.
    expectStatus(await organizer.patch(`/api/tournaments/${semis.id}/players/${match.player1_id}/drop`, { dropper_won_game: false }), 200, 'drop mid-match');
    expectStatus(await organizer.patch(`/api/tournaments/${semis.id}/players/${match.player2_id}/drop`, {}), 200, 'drop the match winner');
    const res = await organizer.patch(`/api/tournaments/${semis.id}/players/${bye.player1_id}/drop`, {});
    expectStatus(res, 409, 'drop the last player left');
    expect(res.json()).toMatchObject({ error: 'NO_PLAYER_LEFT_TO_ADVANCE' });

    const end = await finishRound(organizer, semis);
    expectStatus(end, 200, 'close the semis');
    expect(end.json()).toMatchObject({ completed: true });
  });

  it('when only one player is left to advance, the event ends', async () => {
    const organizer = await signUp(app, 'Organizer');
    const quarters = await inTopCut(organizer);
    const semis = await nextRound(organizer, quarters);
    expect(semis.pairings.filter((p) => !p.is_bye)).toHaveLength(2);
    const a = semis.pairings[0];
    expectStatus(await organizer.post(`/api/tournaments/${semis.id}/pairings/${a!.id}/result`, win), 201, 'semi result');
    expectStatus(await organizer.patch(`/api/tournaments/${semis.id}/players/${a!.player1_id}/drop`, {}), 200, 'drop a finalist');

    const res = await finishRound(organizer, semis);
    expectStatus(res, 200, 'close the semis');
    expect(res.json()).toMatchObject({ completed: true });
    expect(await statusOf(organizer, semis.id)).toBe('completed');
  });

  it('the player who has already won the final is refused, and the event can still finish', async () => {
    const organizer = await signUp(app, 'Organizer');
    const final = await nextRound(organizer, await nextRound(organizer, await inTopCut(organizer)));
    expect(final.pairings).toHaveLength(1);
    const match = final.pairings[0]!;
    expectStatus(await organizer.post(`/api/tournaments/${final.id}/pairings/${match.id}/result`, win), 201, 'final result');

    const res = await organizer.patch(`/api/tournaments/${final.id}/players/${match.player1_id}/drop`, {});
    expectStatus(res, 409, 'drop the winner of the final');
    expect(res.json()).toMatchObject({ error: 'NO_PLAYER_LEFT_TO_ADVANCE' });
    const { rows: [player] } = await pool.query('SELECT status FROM tournament_players WHERE id = $1', [match.player1_id]);
    expect(player).toEqual({ status: 'active' });

    const end = await finishRound(organizer, final);
    expectStatus(end, 200, 'close the final');
    expect(end.json()).toMatchObject({ completed: true });
  });

  it('a winning result entered while the drop waits is kept, and the dropped winner is not advanced', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const match = t.pairings.find((p) => !p.is_bye)!;
    const { rows: [u] } = await pool.query<{ id: string }>('SELECT id FROM users LIMIT 1');

    // A judge's result entry (result.service locks the pairing FOR UPDATE)
    // records a win for the player being dropped, while the drop arrives.
    const judgeTx = await pool.connect();
    let res: LightMyRequestResponse;
    try {
      await judgeTx.query('BEGIN');
      await judgeTx.query('SELECT id FROM pairings WHERE id = $1 FOR UPDATE', [match.id]);
      await judgeTx.query(
        `INSERT INTO results (pairing_id, player1_game_wins, player2_game_wins, games_drawn, outcome, entered_by)
         VALUES ($1, 2, 0, 0, 'player1_win', $2)`,
        [match.id, u!.id],
      );
      const pid = (await judgeTx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      const pending = organizer.patch(`/api/tournaments/${t.id}/players/${match.player1_id}/drop`, { dropper_won_game: false });
      const deadline = Date.now() + 5000;
      for (;;) {
        const { rows } = await pool.query<{ n: string }>(
          'SELECT count(*) AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid],
        );
        if (Number(rows[0]!.n) > 0) break;
        if (Date.now() > deadline) throw new Error('the drop never waited on the pairing lock');
        await new Promise((r) => setTimeout(r, 20));
      }
      await judgeTx.query('COMMIT');
      res = await pending;
    } catch (err) {
      await judgeTx.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      judgeTx.release();
    }

    expectStatus(res, 200, 'drop after a late win');
    expect(res.json()).toMatchObject({ auto_result: null });
    const { rows: [result] } = await pool.query('SELECT outcome FROM results WHERE pairing_id = $1', [match.id]);
    expect(result).toEqual({ outcome: 'player1_win' });

    await expectByeForBestRemaining(await nextRound(organizer, t), t, match.player1_id);
  });
});
