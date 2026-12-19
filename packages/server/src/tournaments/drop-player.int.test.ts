import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pool } from '../db/pool';
import {
  Session, createTestApp, resetDb, signUp, createTournament, startedTournament, assignJudge, expectStatus,
} from '../../test/harness';

// As a TO, I can drop a player who leaves mid-event (PRD TRN-06). They are
// not paired again, and if their match this round is unfinished it is
// recorded as a loss for them.
//
// Sources (MTR effective 27 February 2026, blogs.magicjudges.org/rules/):
// - MTR 2.10: "Players may drop from a tournament at any time." A player
//   who drops before the next round's pairings is not paired in it.
// - MTR 2.5: "If a player refuses to play, it is assumed that they have
//   conceded the match." and "If the conceding player won a game in the
//   match, the match must be reported as 2-1." Otherwise the concession is
//   2-0. The TO says which (decision recorded 2026-12-19: the PRD's
//   "always 2-0" contradicted MTR 2.5).
describe('PATCH /api/tournaments/:id/players/:playerId/drop', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type P = { id: string; is_bye: boolean; player1_id: string; player2_id?: string };

  async function started(organizer: Session) {
    const t = await startedTournament(organizer);
    const pairings = t.pairings as unknown as P[];
    const match = pairings.find((p) => !p.is_bye)!;
    return { t, match };
  }

  const drop = (s: Session, tid: string, pid: string, body?: Record<string, unknown>) =>
    s.patch(`/api/tournaments/${tid}/players/${pid}/drop`, body ?? {});

  async function storedResult(pairingId: string) {
    const { rows } = await pool.query(
      `SELECT player1_game_wins, player2_game_wins, games_drawn, outcome FROM results WHERE pairing_id = $1`,
      [pairingId],
    );
    return rows[0] ?? null;
  }

  async function playerRow(pid: string) {
    const { rows } = await pool.query(`SELECT status, drop_round FROM tournament_players WHERE id = $1`, [pid]);
    return rows[0];
  }

  it('drops a player whose match is unfinished: recorded 2-0 to the opponent when the dropper had won no game', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);

    const res = await drop(organizer, t.id, match.player1_id, { dropper_won_game: false });
    expectStatus(res, 200, 'drop');
    expect(res.json()).toMatchObject({
      player_id: match.player1_id,
      drop_round: 1,
      auto_result: { pairing_id: match.id, outcome: 'player2_win', opponent_id: match.player2_id },
    });
    expect(await storedResult(match.id)).toEqual({
      player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0, outcome: 'player2_win',
    });
    expect(await playerRow(match.player1_id)).toEqual({ status: 'dropped', drop_round: 1 });
  });

  it('records 2-1 to the opponent when the dropper had won a game in the match (MTR 2.5)', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);

    // Player 2 drops this time, so the opponent is player 1.
    expectStatus(await drop(organizer, t.id, match.player2_id!, { dropper_won_game: true }), 200, 'drop');
    expect(await storedResult(match.id)).toEqual({
      player1_game_wins: 2, player2_game_wins: 1, games_drawn: 0, outcome: 'player1_win',
    });
  });

  it('with an unfinished match, refuses a drop that does not say whether the dropper won a game, changing nothing', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);

    const res = await drop(organizer, t.id, match.player1_id);
    expectStatus(res, 400, 'drop without the game answer');
    expect(res.json()).toMatchObject({ error: 'DROPPER_WON_GAME_REQUIRED' });
    expect(await storedResult(match.id)).toBeNull();
    expect(await playerRow(match.player1_id)).toMatchObject({ status: 'active' });
  });

  it('refuses a malformed answer', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);
    for (const body of [{ dropper_won_game: 'yes' }, { dropper_won_game: 1 }, { surprise: true }]) {
      expectStatus(await drop(organizer, t.id, match.player1_id, body), 400, `drop ${JSON.stringify(body)}`);
    }
    expect(await playerRow(match.player1_id)).toMatchObject({ status: 'active' });
  });

  it('keeps an already entered result and needs no answer', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);
    const entered = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 1, games_drawn: 0 };
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, entered), 201, 'result');

    const res = await drop(organizer, t.id, match.player1_id);
    expectStatus(res, 200, 'drop after result');
    expect(res.json()).toMatchObject({ auto_result: null, drop_round: 1 });
    expect(await storedResult(match.id)).toEqual({ ...entered, games_drawn: 0 });
  });

  it('is not paired in the next round (MTR 2.10)', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);
    expectStatus(await drop(organizer, t.id, match.player1_id, { dropper_won_game: false }), 200, 'drop');

    const round1 = (await organizer.get(`/api/tournaments/${t.id}/rounds/1/pairings`)).json<{ pairings: (P & { has_result: boolean })[] }>();
    const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
    for (const p of round1.pairings.filter((x) => !x.is_bye && !x.has_result)) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    const next = await organizer.post(`/api/tournaments/${t.id}/advance`, { round_number: 1 });
    expectStatus(next, 201, 'pair round 2');
    const round2 = next.json<{ pairings: P[] }>().pairings;
    const paired = round2.flatMap((p) => [p.player1_id, p.player2_id]).filter(Boolean);
    expect(paired).toHaveLength(7); // 8 players, one dropped: 3 matches and a bye
    expect(paired).not.toContain(match.player1_id);
  });

  it('a result entered while the drop waits is kept, and no auto-result is claimed', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);
    const { rows: [u] } = await pool.query<{ id: string }>(`SELECT id FROM users LIMIT 1`);

    // A judge's result entry holding the pairing (result.service locks it
    // FOR UPDATE) while the drop arrives.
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
      const pending = drop(organizer, t.id, match.player1_id, { dropper_won_game: false });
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

    expectStatus(res, 200, 'drop');
    expect(res.json()).toMatchObject({ auto_result: null });
    expect(await storedResult(match.id)).toMatchObject({ player1_game_wins: 2, player2_game_wins: 0, outcome: 'player1_win' });
    const audit = (await organizer.get(`/api/tournaments/${t.id}/audit`)).json<{ entries: { action: string; detail: Record<string, unknown> }[] }>();
    expect(audit.entries.find((e) => e.action === 'player.dropped')!.detail).toMatchObject({ auto_result: null });
  });

  it('a player with the bye this round is dropped with no answer needed, keeps the bye, and is not paired again', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 9 });
    const start = await organizer.post(`/api/tournaments/${t.id}/start`);
    expectStatus(start, 201, 'start');
    const pairings = start.json<{ pairings: P[] }>().pairings;
    const bye = pairings.find((p) => p.is_bye)!;

    const res = await drop(organizer, t.id, bye.player1_id);
    expectStatus(res, 200, 'drop the bye holder');
    expect(res.json()).toMatchObject({ auto_result: null, drop_round: 1 });
    const { rows } = await pool.query('SELECT id FROM pairings WHERE id = $1 AND is_bye', [bye.id]);
    expect(rows).toHaveLength(1);

    const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
    for (const p of pairings.filter((x) => !x.is_bye)) {
      expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, 'result');
    }
    const next = await organizer.post(`/api/tournaments/${t.id}/advance`, { round_number: 1 });
    expectStatus(next, 201, 'pair round 2');
    const paired = next.json<{ pairings: P[] }>().pairings.flatMap((p) => [p.player1_id, p.player2_id]).filter(Boolean);
    expect(paired).toHaveLength(8);
    expect(paired).not.toContain(bye.player1_id);
  });

  it('a player already dropped cannot be dropped again', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { t, match } = await started(organizer);
    expectStatus(await drop(organizer, t.id, match.player1_id, { dropper_won_game: false }), 200, 'drop');
    const again = await drop(organizer, t.id, match.player1_id, { dropper_won_game: false });
    expectStatus(again, 409, 'drop again');
    expect(again.json()).toMatchObject({ error: 'PLAYER_NOT_ACTIVE' });
  });

  it('before the start there is nothing to drop from (players are removed instead)', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 1 });
    const res = await drop(organizer, t.id, t.playerIds[0]!, { dropper_won_game: false });
    expectStatus(res, 409, 'drop before start');
    expect(res.json()).toMatchObject({ error: 'TOURNAMENT_NOT_IN_PROGRESS' });
  });

  describe('only the organizer may drop a player', () => {
    it('a judge, a stranger and a signed-out visitor are refused, and the player stays active', async () => {
      const organizer = await signUp(app, 'Organizer');
      const judge = await signUp(app, 'Judge');
      const stranger = await signUp(app, 'Stranger');
      const { t, match } = await started(organizer);
      await assignJudge(organizer, t.id, judge);

      expectStatus(await drop(judge, t.id, match.player1_id, { dropper_won_game: false }), 403, 'judge');
      expectStatus(await drop(stranger, t.id, match.player1_id, { dropper_won_game: false }), 403, 'stranger');
      expectStatus(await drop(new Session(app), t.id, match.player1_id, { dropper_won_game: false }), 401, 'anonymous');
      expect(await playerRow(match.player1_id)).toMatchObject({ status: 'active' });
      expect(await storedResult(match.id)).toBeNull();
    });
  });
});
