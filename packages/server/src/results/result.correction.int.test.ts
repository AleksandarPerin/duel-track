import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pool } from '../db/pool';
import {
  Session, createTestApp, resetDb, signUp, startedTournament, assignJudge, expectStatus,
} from '../../test/harness';

// As a TO, I can correct a wrong result: anyone who may enter results can fix
// one while its round is open (PRD RES-08); once the round is closed only I
// can, with a reason (RES-02), and the standings are recalculated. Rounds
// already paired are never re-paired (product decision, 2026-12-28).
//
// Expected standings are worked out by hand from MTR Appendix C (27 February
// 2026): a match win is 3 points, a loss 0; game-win and match-win
// percentages are points earned over points possible, floored at 0.33.
type P = { id: string; is_bye: boolean; player1_id: string; player2_id: string; has_result?: boolean };
type S = { player_id: string; match_points: number; match_wins: number; match_losses: number; rank: number; gw_percent: string; omw_percent: string; is_published: boolean };

const P1_WINS = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
const P2_WINS = { outcome: 'player2_win', player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0 };
const P2_WINS_21 = { outcome: 'player2_win', player1_game_wins: 1, player2_game_wins: 2, games_drawn: 0 };

let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

const url = (t: string, p: string) => `/api/tournaments/${t}/pairings/${p}/result`;

async function pairingsOf(s: Session, t: string, round: number) {
  const res = await s.get(`/api/tournaments/${t}/rounds/${round}/pairings`);
  expectStatus(res, 200, `round ${round} pairings`);
  return res.json<{ pairings: P[]; results_correctable: boolean; closing_starts_top_cut: boolean; current_round: number }>();
}

async function standingsOf(s: Session, t: string, round: number) {
  const res = await s.get(`/api/tournaments/${t}/rounds/${round}/standings`);
  expectStatus(res, 200, `round ${round} standings`);
  const rows = res.json<S[]>();
  return (id: string) => rows.find((r) => r.player_id === id)!;
}

// Player 1 wins every unfinished match 2-0, then the round is closed.
async function playRound(s: Session, t: string, round: number) {
  const { pairings } = await pairingsOf(s, t, round);
  for (const p of pairings.filter((x) => !x.is_bye && !x.has_result)) {
    expectStatus(await s.post(url(t, p.id), P1_WINS), 201, 'enter result');
  }
  const res = await s.post(`/api/tournaments/${t}/advance`, { round_number: round });
  if (res.statusCode !== 200) expectStatus(res, 201, `close round ${round}`);
  return pairings;
}

async function setup() {
  const organizer = await signUp(app, 'Organizer');
  const t = await startedTournament(organizer);
  return { organizer, id: t.id, matches: t.pairings as P[] };
}

async function auditEntries(t: string) {
  const { rows } = await pool.query(
    `SELECT actor_id, detail FROM audit_log WHERE tournament_id = $1 AND action = 'result.corrected'`, [t],
  );
  return rows as { actor_id: string; detail: Record<string, unknown> }[];
}

async function stored(pairingId: string) {
  const { rows } = await pool.query(
    'SELECT outcome, player1_game_wins, player2_game_wins, games_drawn FROM results WHERE pairing_id = $1', [pairingId],
  );
  return rows[0];
}

describe('PATCH …/result — while the round is open', () => {
  it.each(['organizer', 'judge'])('lets the %s correct a result, and audits old and new values', async (who) => {
    const { organizer, id, matches } = await setup();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    const actor = who === 'judge' ? judge : organizer;
    expectStatus(await organizer.post(url(id, matches[0]!.id), P1_WINS), 201, 'enter');

    const res = await actor.patch(url(id, matches[0]!.id), P2_WINS_21);

    expectStatus(res, 200, 'correct');
    expect(res.json()).toMatchObject({ corrected: true, recalculated_rounds: [], result: P2_WINS_21 });
    expect(await stored(matches[0]!.id)).toEqual(P2_WINS_21);
    expect(await auditEntries(id)).toEqual([{
      actor_id: actor.user!.id,
      detail: { pairing_id: matches[0]!.id, round_closed: false, reason: null, previous: P1_WINS, corrected: P2_WINS_21 },
    }]);
  });

  it('refuses a stranger, a judge of another event and a signed-out visitor, changing nothing', async () => {
    const { organizer, id, matches } = await setup();
    expectStatus(await organizer.post(url(id, matches[0]!.id), P1_WINS), 201, 'enter');
    const otherOrganizer = await signUp(app, 'Other');
    const other = await startedTournament(otherOrganizer);
    const otherJudge = await signUp(app, 'Other Judge');
    await assignJudge(otherOrganizer, other.id, otherJudge);

    expect((await (await signUp(app, 'Stranger')).patch(url(id, matches[0]!.id), P2_WINS)).statusCode).toBe(403);
    expect((await otherJudge.patch(url(id, matches[0]!.id), P2_WINS)).statusCode).toBe(403);
    expect((await new Session(app).patch(url(id, matches[0]!.id), P2_WINS)).statusCode).toBe(401);
    // Naming your own tournament does not reach another one's match.
    expect((await otherOrganizer.patch(url(other.id, matches[0]!.id), P2_WINS)).statusCode).toBe(404);
    expect(await stored(matches[0]!.id)).toEqual(P1_WINS);
    expect(await auditEntries(id)).toEqual([]);
  });

  it.each(['player1_id', 'player2_id'])('refuses a judge correcting a match they play in (seat %s)', async (seat) => {
    const { organizer, id, matches } = await setup();
    const judge = await signUp(app, 'Judge Player');
    await assignJudge(organizer, id, judge);
    expectStatus(await organizer.post(url(id, matches[0]!.id), P1_WINS), 201, 'enter');
    await pool.query(
      `UPDATE tournament_players SET user_id = $1 WHERE id = (SELECT ${seat} FROM pairings WHERE id = $2)`,
      [judge.user!.id, matches[0]!.id],
    );
    expect((await judge.patch(url(id, matches[0]!.id), P2_WINS)).statusCode).toBe(403);
    expect(await stored(matches[0]!.id)).toEqual(P1_WINS);
  });

  it('refuses a correction when nothing was entered, an impossible score, and unknown fields', async () => {
    const { organizer, id, matches } = await setup();
    const none = await organizer.patch(url(id, matches[0]!.id), P2_WINS);
    expectStatus(none, 404, 'nothing entered');
    expect(none.json()).toMatchObject({ error: 'RESULT_NOT_FOUND' });
    expectStatus(await organizer.post(url(id, matches[0]!.id), P1_WINS), 201, 'enter');
    for (const body of [{ ...P2_WINS, player2_game_wins: 1 }, { ...P2_WINS, resaon: 'typo' }, { ...P2_WINS, expected: { ...P1_WINS, extra: 1 } }, {}]) {
      expectStatus(await organizer.patch(url(id, matches[0]!.id), body), 400, JSON.stringify(body));
    }
    expect(await stored(matches[0]!.id)).toEqual(P1_WINS);
  });

  it('refuses to overwrite a result someone else changed meanwhile', async () => {
    const { organizer, id, matches } = await setup();
    const u = url(id, matches[0]!.id);
    expectStatus(await organizer.post(u, P1_WINS), 201, 'enter');
    expectStatus(await organizer.patch(u, { ...P2_WINS, expected: P1_WINS }), 200, 'first correction');

    const stale = await organizer.patch(u, { ...P2_WINS_21, expected: P1_WINS });

    expectStatus(stale, 409, 'stale correction');
    expect(stale.json()).toMatchObject({ error: 'RESULT_CHANGED' });
    expect(await stored(matches[0]!.id)).toEqual(P2_WINS);
  });

  it('treats a repeated correction as done, without a second audit entry', async () => {
    const { organizer, id, matches } = await setup();
    const u = url(id, matches[0]!.id);
    expectStatus(await organizer.post(u, P1_WINS), 201, 'enter');
    const body = { ...P2_WINS, expected: P1_WINS };
    expectStatus(await organizer.patch(u, body), 200, 'correct');
    const again = await organizer.patch(u, body);
    expectStatus(again, 200, 'retry');
    expect(again.json()).toMatchObject({ corrected: false });
    expect(await auditEntries(id)).toHaveLength(1);
  });
});

describe('PATCH …/result — after the round is closed', () => {
  it('recalculates that round and later ones, keeps pairings and publication, and audits the reason', async () => {
    const { organizer, id } = await setup();
    const r1 = await playRound(organizer, id, 1);
    expectStatus(await organizer.post(`/api/tournaments/${id}/rounds/1/publish`), 200, 'publish');
    await playRound(organizer, id, 2);
    const paired = [await pairingsOf(organizer, id, 2), await pairingsOf(organizer, id, 3)];
    const { player1_id: a, player2_id: b, id: match } = r1[0]!;
    const before2 = await standingsOf(organizer, id, 2);
    const [a2, b2] = [before2(a).match_points, before2(b).match_points];

    const res = await organizer.patch(url(id, match), { ...P2_WINS, reason: '  Slip was read upside down ' });

    expectStatus(res, 200, 'correct');
    expect(res.json()).toMatchObject({ corrected: true, recalculated_rounds: [1, 2] });
    const s1 = await standingsOf(organizer, id, 1);
    // 0-2 and 2-0 after one round: 0 and 3 points; GW% floor and 6/6; each
    // is the other's only opponent, so OMW% is the other's match-win %.
    expect(s1(a)).toMatchObject({ match_points: 0, match_wins: 0, match_losses: 1, gw_percent: '0.3300', omw_percent: '1.0000' });
    expect(s1(b)).toMatchObject({ match_points: 3, match_wins: 1, match_losses: 0, gw_percent: '1.0000', omw_percent: '0.3300' });
    expect(s1(b).rank).toBeLessThan(s1(a).rank);
    expect(s1(a).is_published).toBe(true);
    const s2 = await standingsOf(organizer, id, 2);
    expect([s2(a).match_points, s2(b).match_points]).toEqual([a2 - 3, b2 + 3]);
    expect(s2(a).is_published).toBe(false);

    expect([await pairingsOf(organizer, id, 2), await pairingsOf(organizer, id, 3)]).toEqual(paired);
    expect(await auditEntries(id)).toEqual([{
      actor_id: organizer.user!.id,
      detail: { pairing_id: match, round_closed: true, reason: 'Slip was read upside down', previous: P1_WINS, corrected: P2_WINS },
    }]);
  });

  // Publishing and recalculating write the same standings rows. Unless both
  // take the tournament row first they can deadlock, and one would fail.
  it('publishing waits for a correction in progress', async () => {
    const { organizer, id } = await setup();
    await playRound(organizer, id, 1);
    const corrector = await pool.connect();
    let pending: Promise<LightMyRequestResponse>;
    try {
      await corrector.query('BEGIN');
      await corrector.query('SELECT 1 FROM tournaments WHERE id = $1 FOR UPDATE', [id]);
      const { rows: [me] } = await corrector.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      pending = organizer.post(`/api/tournaments/${id}/rounds/1/publish`);
      await expect.poll(async () => (await pool.query(
        'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [me!.pid],
      )).rowCount, { timeout: 3000 }).toBeGreaterThan(0);
      // Waiting before it writes, not merely at its audit entry afterwards.
      const { rowCount: published } = await corrector.query('SELECT 1 FROM standings WHERE tournament_id = $1 AND is_published', [id]);
      expect(published).toBe(0);
      await corrector.query('COMMIT');
    } finally {
      corrector.release(true);
    }
    expectStatus(await pending, 200, 'publish');
    expect((await organizer.get(`/api/tournaments/${id}/rounds/1/standings`)).json<S[]>().every((s) => s.is_published)).toBe(true);
  });

  it('keeps a player who dropped later at the rank they held in the earlier round', async () => {
    const { organizer, id } = await setup();
    const r1 = await playRound(organizer, id, 1);
    const dropper = r1[1]!.player1_id; // won round 1
    expectStatus(
      await organizer.patch(`/api/tournaments/${id}/players/${dropper}/drop`, { dropper_won_game: false }), 200, 'drop',
    );
    await playRound(organizer, id, 2);

    expectStatus(await organizer.patch(url(id, r1[0]!.id), { ...P2_WINS, reason: 'Wrong slip' }), 200, 'correct');

    // Still among the four round-1 winners in round 1; behind everyone still
    // playing in round 2, the round they left.
    expect((await standingsOf(organizer, id, 1))(dropper).rank).toBeLessThanOrEqual(4);
    expect((await standingsOf(organizer, id, 2))(dropper).rank).toBe(8);
  });

  it.each([undefined, '', '   ', 'x'.repeat(501), 5])('needs a reason (%j refused)', async (reason) => {
    const { organizer, id } = await setup();
    const [match] = await playRound(organizer, id, 1);
    expectStatus(await organizer.patch(url(id, match!.id), { ...P2_WINS, reason }), 400, 'no reason');
    expect(await stored(match!.id)).toEqual(P1_WINS);
  });

  it.each(['nul \u0000', 'lone surrogate \ud800'])('refuses a reason the audit log cannot store (%j)', async (reason) => {
    const { organizer, id } = await setup();
    const [match] = await playRound(organizer, id, 1);
    expectStatus(await organizer.patch(url(id, match!.id), { ...P2_WINS, reason }), 400, 'unstorable reason');
    expectStatus(await organizer.patch(url(id, match!.id), { ...P2_WINS, reason: 'Wrong slip 🃏' }), 200, 'emoji is fine');
  });

  it('refuses the judge, a stranger and a signed-out visitor', async () => {
    const { organizer, id } = await setup();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    const [match] = await playRound(organizer, id, 1);
    const body = { ...P2_WINS, reason: 'Please' };
    expect((await judge.patch(url(id, match!.id), body)).statusCode).toBe(403);
    expect((await (await signUp(app, 'Stranger')).patch(url(id, match!.id), body)).statusCode).toBe(403);
    expect((await new Session(app).patch(url(id, match!.id), body)).statusCode).toBe(401);
    expect(await stored(match!.id)).toEqual(P1_WINS);
  });

  it('refuses a judge whose correction was waiting while the round closed', async () => {
    const { organizer, id, matches } = await setup();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    expectStatus(await organizer.post(url(id, matches[0]!.id), P1_WINS), 201, 'enter');
    const closer = await pool.connect();
    let pending: Promise<LightMyRequestResponse>;
    try {
      await closer.query('BEGIN');
      await closer.query('SELECT 1 FROM tournaments WHERE id = $1 FOR UPDATE', [id]);
      const { rows: [me] } = await closer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      pending = judge.patch(url(id, matches[0]!.id), P2_WINS);
      await expect.poll(async () => (await pool.query(
        'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [me!.pid],
      )).rowCount, { timeout: 5000 }).toBeGreaterThan(0);
      await closer.query(`UPDATE rounds SET status = 'completed' WHERE tournament_id = $1`, [id]);
      await closer.query('COMMIT');
    } finally {
      closer.release(true);
    }
    expect((await pending).statusCode).toBe(403);
    expect(await stored(matches[0]!.id)).toEqual(P1_WINS);
  });

  it('can correct the last round of a finished event without a top cut', async () => {
    const { organizer, id } = await setup();
    await playRound(organizer, id, 1);
    await playRound(organizer, id, 2);
    const [match] = await playRound(organizer, id, 3);
    const before = (await standingsOf(organizer, id, 3))(match!.player2_id).match_points;
    const res = await organizer.patch(url(id, match!.id), { ...P2_WINS, reason: 'Wrong winner' });
    expectStatus(res, 200, 'correct');
    expect(res.json()).toMatchObject({ recalculated_rounds: [3] });
    expect((await standingsOf(organizer, id, 3))(match!.player2_id).match_points).toBe(before + 3);
  });
});

describe('PATCH …/result — top cut', () => {
  async function topCut(cut = 4) {
    const organizer = await signUp(app, 'Organizer');
    const res = await organizer.post('/api/tournaments', { name: 'Cut Cup', format: 'modern', total_rounds: 3, top_cut: cut });
    expectStatus(res, 201, 'create');
    const { id } = res.json<{ id: string }>();
    for (let i = 1; i <= 8; i++) {
      expectStatus(await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: `Guest ${i}` }), 201, 'add');
    }
    expectStatus(await organizer.post(`/api/tournaments/${id}/start`), 201, 'start');
    await playRound(organizer, id, 1);
    await playRound(organizer, id, 2);
    expect((await pairingsOf(organizer, id, 2)).closing_starts_top_cut).toBe(false);
    expect((await pairingsOf(organizer, id, 2)).current_round).toBe(3); // an earlier round links on to the latest
    expect((await pairingsOf(organizer, id, 3)).closing_starts_top_cut).toBe(true);
    const swiss = await playRound(organizer, id, 3);
    return { organizer, id, swiss };
  }

  it('locks Swiss results once the top cut has started, since it was seeded from them', async () => {
    const { organizer, id, swiss } = await topCut();
    const res = await organizer.patch(url(id, swiss[0]!.id), { ...P2_WINS, reason: 'Too late' });
    expectStatus(res, 409, 'locked');
    expect(res.json()).toMatchObject({ error: 'RESULT_LOCKED' });
    expect((await pairingsOf(organizer, id, 3)).results_correctable).toBe(false);
    expect((await pairingsOf(organizer, id, 4)).closing_starts_top_cut).toBe(false);
  });

  it('corrects the open bracket round, but not to a draw, and not once it is closed', async () => {
    const { organizer, id } = await topCut();
    const [semi] = (await pairingsOf(organizer, id, 4)).pairings;
    expectStatus(await organizer.post(url(id, semi!.id), P1_WINS), 201, 'enter');
    const draw = { outcome: 'intentional_draw', player1_game_wins: 0, player2_game_wins: 0, games_drawn: 0 };
    expectStatus(await organizer.patch(url(id, semi!.id), draw), 422, 'draw');
    expectStatus(await organizer.patch(url(id, semi!.id), P2_WINS), 200, 'correct');
    await playRound(organizer, id, 4);
    const finalists = (await pairingsOf(organizer, id, 5)).pairings.flatMap((p) => [p.player1_id, p.player2_id]);
    expect(finalists).toContain(semi!.player2_id);
    expect(finalists).not.toContain(semi!.player1_id);
    expectStatus(await organizer.patch(url(id, semi!.id), { ...P1_WINS, reason: 'Late' }), 409, 'closed bracket round');
  });

  it('refuses to make a dropped player the winner of a bracket match', async () => {
    const { organizer, id } = await topCut(2);
    const [final] = (await pairingsOf(organizer, id, 4)).pairings;
    expectStatus(
      await organizer.patch(`/api/tournaments/${id}/players/${final!.player2_id}/drop`, { dropper_won_game: false }), 200, 'drop',
    );
    const res = await organizer.patch(url(id, final!.id), P2_WINS);
    expectStatus(res, 409, 'dropped winner');
    expect(res.json()).toMatchObject({ error: 'WINNER_DROPPED' });
    expectStatus(await organizer.post(`/api/tournaments/${id}/advance`, { round_number: 4 }), 200, 'finish');
  });
});

describe('GET …/pairings — what the round page needs to offer a correction', () => {
  it('shows each result, and says who may correct it', async () => {
    const { organizer, id } = await setup();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    const open = await pairingsOf(judge, id, 1);
    expect(open.results_correctable).toBe(true);
    expect(open.pairings[0]).toMatchObject({ has_result: false, result: null });
    await playRound(organizer, id, 1);
    const closed = await pairingsOf(organizer, id, 1);
    expect(closed.results_correctable).toBe(true);
    expect(closed.pairings[0]).toMatchObject({ has_result: true, result: P1_WINS });
    expect((await pairingsOf(judge, id, 1)).results_correctable).toBe(false);
  });
});
