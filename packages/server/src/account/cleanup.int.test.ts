import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { cleanUp, eraseOldGuestNames, purgeUnconfirmedAccounts } from './cleanup';
import { Session, createTestApp, createTournament, expectStatus, resetDb, signUp } from '../../test/harness';
import { everythingStored } from '../../test/everythingStored';

const PASSWORD = 'correct-horse-battery-9';

let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

async function addUser(organizer: Session, tid: string, user: Session): Promise<string> {
  const res = await organizer.post(`/api/tournaments/${tid}/players`, { type: 'user', user_id: user.user!.id });
  expectStatus(res, 201, 'add registered player');
  return res.json<{ id: string }>().id;
}

const start = async (organizer: Session, tid: string) =>
  expectStatus(await organizer.post(`/api/tournaments/${tid}/start`), 201, 'start');

// Someone may have typed a stranger's address: it isn't kept for long.
describe('accounts that were never confirmed', () => {
  it('are deleted after 7 days', async () => {
    const register = (email: string) =>
      new Session(app).post('/api/auth/register', { email, display_name: 'Someone', password: PASSWORD });
    await register('old@example.test');
    await register('new@example.test');
    const confirmed = await signUp(app, 'Confirmed');
    await pool.query(`UPDATE users SET created_at = NOW() - INTERVAL '8 days' WHERE email <> 'new@example.test'`);

    expect(await purgeUnconfirmedAccounts()).toBe(1);
    expect(await purgeUnconfirmedAccounts()).toBe(0);

    const stored = await everythingStored();
    expect(stored).not.toContain('old@example.test');
    expect(stored).toContain('new@example.test');
    expect(stored).toContain(confirmed.user!.email);
  });
});

describe('the daily clean-up', () => {
  it('goes on when one account cannot be deleted yet', async () => {
    const organizer = await signUp(app, 'Organizer');
    const stuck = await signUp(app, 'Stuck');
    const { id } = await createTournament(organizer, { guests: 7 });
    await addUser(organizer, id, stuck);
    await start(organizer, id);
    await pool.query(`UPDATE users SET email_verified_at = NULL, created_at = '2020-01-01' WHERE id = $1`, [stuck.user!.id]);
    await new Session(app).post('/api/auth/register', { email: 'late@example.test', display_name: 'Late', password: PASSWORD });
    await pool.query(`UPDATE users SET created_at = '2020-01-02' WHERE email = 'late@example.test'`);
    const errors: unknown[] = [];
    await cleanUp({ error: (err: unknown) => { errors.push(err); } });
    expect(errors).toMatchObject([{ code: 'UNFINISHED_MATCH' }]);
    expect(await everythingStored()).not.toContain('late@example.test');
  });
});

// The privacy page promises this.
describe('names of players without an account', () => {
  const age = (id: string, days: number, status = 'completed') => pool.query(
    `WITH r AS (UPDATE rounds SET started_at = started_at - $2 * INTERVAL '1 day', ended_at = ended_at - $2 * INTERVAL '1 day'
                WHERE tournament_id = $1),
          a AS (UPDATE audit_log SET created_at = created_at - $2 * INTERVAL '1 day' WHERE tournament_id = $1),
          s AS (UPDATE tournament_registrations SET created_at = created_at - $2 * INTERVAL '1 day' WHERE tournament_id = $1)
     UPDATE tournaments SET created_at = created_at - $2 * INTERVAL '1 day', status = $3 WHERE id = $1`,
    [id, days, status],
  );

  it('are removed 3 months after the event, sign-ups and activity log included', async () => {
    const organizer = await signUp(app, 'Organizer');
    const make = async (name: string) => {
      const { id } = await createTournament(organizer, { guests: 1 });
      expectStatus(await organizer.post(`/api/tournaments/${id}/players`, {
        type: 'guest', guest_name: name, guest_email: `${name.toLowerCase()}@example.test`,
      }), 201, 'add guest');
      await pool.query(
        `INSERT INTO tournament_registrations (tournament_id, guest_name, guest_email) VALUES ($1, $2, $3)`,
        [id, `${name} Friend`, `friend-${name.toLowerCase()}@example.test`],
      );
      return id;
    };
    const old = await make('Oldrich');
    await age(old, 100);
    await pool.query(
      `INSERT INTO audit_log (tournament_id, actor_id, action, detail) VALUES ($1, $2, 'result.corrected', $3)`,
      [old, organizer.user!.id, { reason: 'Oldrich swapped the slips' }],
    );
    await pool.query(
      `INSERT INTO audit_log (tournament_id, actor_id, action, detail) VALUES ($1, $2, 'registration.rejected', $3)`,
      [old, organizer.user!.id, { reason: 'PLAYER_ALREADY_REGISTERED' }],
    );
    await age(old, 0);
    const abandoned = await make('Abbondio');
    await age(abandoned, 100, 'draft');
    const planned = await make('Planner');
    await age(planned, 100, 'registration');
    await pool.query(`UPDATE tournaments SET scheduled_at = NOW() + INTERVAL '7 days' WHERE id = $1`, [planned]);
    await make('Recent');

    await eraseOldGuestNames();
    await eraseOldGuestNames();

    const stored = await everythingStored();
    expect(stored).not.toMatch(/oldrich|abbondio/i);
    expect(stored).toContain('PLAYER_ALREADY_REGISTERED'); // a code, not something typed
    expect(stored).toMatch(/Planner Friend/);
    expect(stored).toMatch(/recent@example/);
    const players = (await organizer.get(`/api/tournaments/${old}/players`)).json<{ display_name: string }[]>();
    expect(players.map((p) => p.display_name)).toEqual(['Deleted player', 'Deleted player']);
  });

  it('stay during and after an undated event that was created long before it was played', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 8 });
    await age(t.id, 100, 'draft');
    await start(organizer, t.id);
    const before = (await organizer.get(`/api/tournaments/${t.id}/players`)).body;

    await eraseOldGuestNames();
    expect((await organizer.get(`/api/tournaments/${t.id}/players`)).body).toBe(before);

    await pool.query(`UPDATE rounds SET status = 'completed', ended_at = NOW()`);
    await pool.query(`UPDATE tournaments SET status = 'completed'`);
    await eraseOldGuestNames();
    expect((await organizer.get(`/api/tournaments/${t.id}/players`)).body).toBe(before);
  });

  it('stay while people are still signing up for an undated event', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { id } = await createTournament(organizer);
    await age(id, 100, 'registration');
    await pool.query(`INSERT INTO tournament_registrations (tournament_id, guest_name) VALUES ($1, 'Newcomer')`, [id]);
    await eraseOldGuestNames();
    expect(await everythingStored()).toContain('Newcomer');
  });

  it('go from the activity log even if the player was removed before the start', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { id } = await createTournament(organizer);
    const added = await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Removed Ann' });
    expectStatus(await organizer.delete(`/api/tournaments/${id}/players/${added.json<{ id: string }>().id}`), 204, 'remove');
    await age(id, 100);
    await eraseOldGuestNames();
    expect(await everythingStored()).not.toContain('Removed Ann');
  });
});
