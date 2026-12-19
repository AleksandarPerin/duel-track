import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, resetDb, signUp, createTournament, expectStatus } from '../../test/harness';

// As a TO, dropping a player during the top cut never leaves the event stuck.
//
// A player whose match in the active elimination round is unfinished
// concedes it (MTR 2.5, effective 27 February 2026: "If a player refuses to
// play, it is assumed that they have conceded the match.") and the opponent
// advances. A player already through this round (a bye, or a recorded win)
// can't be dropped here: advancing would need MTR 2.10's top-cut rule ("no
// other player is advanced as a replacement. If the remaining part of the
// tournament is single elimination, the highest ranked remaining player
// receives a bye for the next round instead."), which DuelTrack does not
// implement yet, and the elimination engine refuses to advance a dropped
// winner (WINNER_NO_LONGER_ACTIVE) with no way to undo the drop.
describe('dropping a player during the top cut', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type P = { id: string; is_bye: boolean; player1_id: string; player2_id?: string };
  const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };

  // 8 players, 3 Swiss rounds, Top 8; one player dropped in round 1, so 7
  // qualify for a bracket of 8 and the top seed gets a bye. Returns the
  // first elimination round's pairings.
  async function inTopCut(organizer: Session) {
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
    const status = (await organizer.get(`/api/tournaments/${t.id}`)).json<{ status: string }>().status;
    expect(status).toBe('top_cut');
    return { id: t.id, pairings };
  }

  it('a player with a bye in the elimination round is refused, and the bracket still advances', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const bye = t.pairings.find((p) => p.is_bye)!;

    const res = await organizer.patch(`/api/tournaments/${t.id}/players/${bye.player1_id}/drop`, {});
    expectStatus(res, 409, 'drop bye holder');
    expect(res.json()).toMatchObject({ error: 'PLAYER_ADVANCING' });

    for (const p of t.pairings.filter((x) => !x.is_bye)) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/advance`, {}), 201, 'next elimination round');
  });

  it('a player who has already won this round is refused', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const match = t.pairings.find((p) => !p.is_bye)!;
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, win), 201, 'result');

    const res = await organizer.patch(`/api/tournaments/${t.id}/players/${match.player1_id}/drop`, {});
    expectStatus(res, 409, 'drop the winner');
    expect(res.json()).toMatchObject({ error: 'PLAYER_ADVANCING' });
  });

  it('a player who lost this round can still be dropped', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const match = t.pairings.find((p) => !p.is_bye)!;
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, win), 201, 'result');
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}/players/${match.player2_id}/drop`, {}), 200, 'drop the loser');
  });

  it('a player with an unfinished elimination match concedes it, and the opponent advances', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await inTopCut(organizer);
    const [first, ...rest] = t.pairings.filter((p) => !p.is_bye);
    const res = await organizer.patch(`/api/tournaments/${t.id}/players/${first!.player1_id}/drop`, { dropper_won_game: true });
    expectStatus(res, 200, 'drop with open match');
    expect(res.json()).toMatchObject({ auto_result: { outcome: 'player2_win', player1_game_wins: 1, player2_game_wins: 2 } });

    for (const p of rest) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    const next = await organizer.post(`/api/tournaments/${t.id}/advance`, {});
    expectStatus(next, 201, 'next elimination round');
    const paired = next.json<{ pairings: P[] }>().pairings.flatMap((p) => [p.player1_id, p.player2_id]);
    expect(paired).toContain(first!.player2_id);
    expect(paired).not.toContain(first!.player1_id);
  });

  it('a winning result entered while the drop waits makes the drop refused, not stuck', async () => {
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

    expectStatus(res, 409, 'drop after a late win');
    expect(res.json()).toMatchObject({ error: 'PLAYER_ADVANCING' });
    const { rows: [player] } = await pool.query('SELECT status FROM tournament_players WHERE id = $1', [match.player1_id]);
    expect(player).toEqual({ status: 'active' });

    for (const p of t.pairings.filter((x) => !x.is_bye && x.id !== match.id)) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/advance`, {}), 201, 'bracket still advances');
  });
});
