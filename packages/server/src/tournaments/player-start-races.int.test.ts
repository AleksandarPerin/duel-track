import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, resetDb, signUp, createTournament } from '../../test/harness';

// As a TO, changing the player list on one device while the tournament is
// being started on another never leaves a player out of round 1 or breaks a
// round-1 match: the change either lands before the start or is refused.
//
// Each change below checked the status before taking the tournament row lock
// (or took no lock at all), so it could act on a tournament that a start had
// already moved to in_progress.
describe('player-list changes racing a tournament start', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  // Players straight into the table: adding them through the API in a loop
  // would hit its rate limit. Everything under test goes through the API.
  async function withGuests(organizer: Session, n: number): Promise<{ id: string; playerIds: string[] }> {
    const t = await createTournament(organizer);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO tournament_players (tournament_id, guest_name, sort_seed)
       SELECT $1, 'Guest ' || n, n FROM generate_series(1, $2::int) AS n
       RETURNING id`,
      [t.id, n],
    );
    return { id: t.id, playerIds: rows.map((r) => r.id) };
  }

  // Deterministic interleaving: hold the tournament row the way
  // startTournament does (SELECT ... FOR UPDATE), let the change pass its
  // early status check and reach the lock (or finish, if it takes none),
  // then commit the start and let the change continue.
  async function duringStart(
    tournamentId: string,
    change: () => Promise<LightMyRequestResponse>,
  ): Promise<LightMyRequestResponse> {
    const starter = await pool.connect();
    let failed = false;
    try {
      await starter.query('BEGIN');
      await starter.query('SELECT id FROM tournaments WHERE id = $1 FOR UPDATE', [tournamentId]);
      const starterPid = (await starter.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      let settled = false;
      const pending = change().finally(() => { settled = true; });
      pending.catch(() => {}); // awaited below; don't let an early throw leave it unhandled
      const deadline = Date.now() + 5000;
      for (;;) {
        if (settled) break;
        const { rows } = await pool.query<{ n: string }>(
          'SELECT count(*) AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [starterPid],
        );
        if (Number(rows[0]!.n) > 0) break; // the change is waiting for the start
        if (Date.now() > deadline) throw new Error('the change neither finished nor waited on a lock');
        await new Promise((r) => setTimeout(r, 20));
      }
      await starter.query(`UPDATE tournaments SET status = 'in_progress', current_round = 1 WHERE id = $1`, [tournamentId]);
      await starter.query('COMMIT');
      return await pending;
    } catch (err) {
      // Never hand a connection back to the pool mid-transaction holding the
      // row lock, or one failure turns into hangs in the tests after it.
      failed = true;
      await starter.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      starter.release(failed); // a failed starter is destroyed, not pooled
    }
  }

  async function playerIds(tournamentId: string): Promise<string[]> {
    const { rows } = await pool.query<{ id: string }>(
      'SELECT id FROM tournament_players WHERE tournament_id = $1 ORDER BY sort_seed',
      [tournamentId],
    );
    return rows.map((r) => r.id);
  }

  function refused(res: LightMyRequestResponse) {
    return [res.statusCode, res.body ? res.json<{ error?: string }>().error : '(no body)'];
  }

  describe('a change that arrives while the start holds the tournament', () => {
    it('adding a walk-in is refused, not slipped in after round 1 is paired', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await withGuests(organizer, 8);

      const res = await duringStart(t.id, () =>
        organizer.post(`/api/tournaments/${t.id}/players`, { type: 'guest', guest_name: 'Late Larry' }));

      expect(refused(res)).toEqual([409, 'TOURNAMENT_NOT_EDITABLE']);
      expect(await playerIds(t.id)).toEqual(t.playerIds);
    });

    it('adding a registered user is refused', async () => {
      const organizer = await signUp(app, 'Organizer');
      const player = await signUp(app, 'Registered Rita');
      const t = await withGuests(organizer, 8);

      const res = await duringStart(t.id, () =>
        organizer.post(`/api/tournaments/${t.id}/players`, { type: 'user', user_id: player.user!.id }));

      expect(refused(res)).toEqual([409, 'TOURNAMENT_NOT_EDITABLE']);
      expect(await playerIds(t.id)).toEqual(t.playerIds);
    });

    it('removing a player is refused, so a round-1 pairing never loses its player', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await withGuests(organizer, 8);

      const res = await duringStart(t.id, () =>
        organizer.delete(`/api/tournaments/${t.id}/players/${t.playerIds[0]}`));

      expect(refused(res)).toEqual([409, 'TOURNAMENT_NOT_EDITABLE']);
      expect(await playerIds(t.id)).toEqual(t.playerIds);
    });

    it('reordering seeds is refused, leaving the seeds the start used', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await withGuests(organizer, 8);
      const reversed = [...t.playerIds].reverse().map((player_id, i) => ({ player_id, sort_seed: i + 1 }));

      const res = await duringStart(t.id, () =>
        organizer.patch(`/api/tournaments/${t.id}/players/seeds`, { seeds: reversed }));

      expect(refused(res)).toEqual([409, 'TOURNAMENT_NOT_EDITABLE']);
      expect(await playerIds(t.id)).toEqual(t.playerIds);
    });

    it('importing players from CSV is refused', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await withGuests(organizer, 8);

      const res = await duringStart(t.id, () =>
        organizer.post(`/api/tournaments/${t.id}/players/import`, 'display_name\nLate Larry\nLate Lucy\n'));

      expect(refused(res)).toEqual([409, 'TOURNAMENT_NOT_EDITABLE']);
      expect(await playerIds(t.id)).toEqual(t.playerIds);
    });

    it('a change that takes the lock first still lands, and the start then includes it', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await withGuests(organizer, 7);

      expect((await organizer.post(`/api/tournaments/${t.id}/players`, { type: 'guest', guest_name: 'Eighth Eve' })).statusCode).toBe(201);
      expect((await organizer.post(`/api/tournaments/${t.id}/start`)).statusCode).toBe(201);

      expect(await playerIds(t.id)).toHaveLength(8);
    });
  });

  // The same races through the real start endpoint. Whichever wins, every
  // player in a started tournament is in a round-1 pairing, and no request
  // fails with anything but a clean 409.
  describe('real concurrent requests', () => {
    // Compares identities, not counts: the players in the tournament must be
    // exactly the players in round 1's pairings (byes included).
    async function roundOneConsistent(tournamentId: string): Promise<string | null> {
      const { rows: t } = await pool.query<{ status: string }>('SELECT status FROM tournaments WHERE id = $1', [tournamentId]);
      if (t[0]!.status !== 'in_progress') return `status ${t[0]!.status}`;
      const { rows: missing } = await pool.query<{ id: string; side: string }>(
        `(SELECT tp.id, 'not paired' AS side FROM tournament_players tp WHERE tp.tournament_id = $1
          EXCEPT
          SELECT unnest(ARRAY[p.player1_id, p.player2_id]), 'not paired' FROM pairings p
            JOIN rounds r ON r.id = p.round_id WHERE r.tournament_id = $1 AND r.round_number = 1)
         UNION ALL
         (SELECT unnest(ARRAY[p.player1_id, p.player2_id]), 'paired but gone' FROM pairings p
            JOIN rounds r ON r.id = p.round_id WHERE r.tournament_id = $1 AND r.round_number = 1
          EXCEPT
          SELECT tp.id, 'paired but gone' FROM tournament_players tp WHERE tp.tournament_id = $1)`,
        [tournamentId],
      );
      const real = missing.filter((m) => m.id !== null);
      return real.length ? real.map((m) => `${m.id} ${m.side}`).join(', ') : null;
    }

    it('add vs start', async () => {
      const organizer = await signUp(app, 'Organizer');
      const broken: string[] = [];
      const outcomes: number[] = []; // which side won each race, shown on failure
      for (let i = 0; i < 10; i++) {
        const t = await withGuests(organizer, 8);
        const [start, add] = await Promise.all([
          organizer.post(`/api/tournaments/${t.id}/start`),
          organizer.post(`/api/tournaments/${t.id}/players`, { type: 'guest', guest_name: 'Late Larry' }),
        ]);
        expect(start.statusCode, `start: ${start.body}`).toBe(201);
        expect([201, 409], `add: ${add.body}`).toContain(add.statusCode);
        outcomes.push(add.statusCode);
        const problem = await roundOneConsistent(t.id);
        if (problem) broken.push(`add ${add.statusCode}: ${problem}`);
      }
      expect(broken, `add outcomes: ${outcomes.join(' ')}`).toEqual([]);
    });

    it('remove vs start', async () => {
      const organizer = await signUp(app, 'Organizer');
      const broken: string[] = [];
      const outcomes: number[] = []; // which side won each race, shown on failure
      for (let i = 0; i < 10; i++) {
        const t = await withGuests(organizer, 9);
        const [start, remove] = await Promise.all([
          organizer.post(`/api/tournaments/${t.id}/start`),
          organizer.delete(`/api/tournaments/${t.id}/players/${t.playerIds[4]}`),
        ]);
        expect(start.statusCode, `start: ${start.body}`).toBe(201);
        expect([204, 409], `remove: ${remove.body}`).toContain(remove.statusCode);
        outcomes.push(remove.statusCode);
        const problem = await roundOneConsistent(t.id);
        if (problem) broken.push(`remove ${remove.statusCode}: ${problem}`);
      }
      expect(broken, `remove outcomes: ${outcomes.join(' ')}`).toEqual([]);
    });
  });
});
