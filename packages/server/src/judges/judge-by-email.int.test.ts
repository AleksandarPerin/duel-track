import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, createTournament, expectStatus, resetDb, selfRegister, signUp } from '../../test/harness';

// As a TO, I can make someone a judge by the email address of their account.
let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

async function setup() {
  const organizer = await signUp(app, 'Organizer');
  const judge = await signUp(app, 'Judge Judy');
  const { id } = await createTournament(organizer, { guests: 2 });
  const url = `/api/tournaments/${id}/judges`;
  return { organizer, judge, id, url, judges: async () => (await organizer.get(url)).json<{ display_name: string }[]>().map((j) => j.display_name) };
}
const outcome = (res: { statusCode: number; json: () => { error?: string } }) => [res.statusCode, res.json().error];

describe('adding a judge by email', () => {
  it('works however the address is capitalised, and is in the activity log', async () => {
    const { organizer, judge, id, url, judges } = await setup();
    const res = await organizer.post(url, { email: ` ${judge.user!.email.toUpperCase()} ` });
    expectStatus(res, 201, 'add');
    expect(res.json()).toMatchObject({ user_id: judge.user!.id, display_name: 'Judge Judy', email: judge.user!.email });
    expect(await judges()).toEqual(['Judge Judy']);
    expect((await organizer.get(`/api/tournaments/${id}/audit`)).body).toContain('judge.assigned');
    expect(outcome(await organizer.post(url, { email: judge.user!.email }))).toEqual([409, 'JUDGE_ALREADY_ASSIGNED']);

    expectStatus(await organizer.delete(`${url}/${judge.user!.id}`), 204, 'remove');
    expect(await judges()).toEqual([]);
  });

  it('is refused for judges, strangers and anonymous visitors', async () => {
    const { organizer, judge, url, judges } = await setup();
    const stranger = await signUp(app, 'Stranger');
    expectStatus(await organizer.post(url, { email: judge.user!.email }), 201, 'add');
    for (const s of [judge, stranger]) {
      expect(outcome(await s.post(url, { email: stranger.user!.email }))).toEqual([403, 'FORBIDDEN']);
      expect((await s.delete(`${url}/${judge.user!.id}`)).statusCode).toBe(403);
      expect((await s.get(url)).statusCode).toBe(403);
    }
    const anonymous = new Session(app);
    expect((await anonymous.post(url, { email: judge.user!.email })).statusCode).toBe(401);
    expect((await anonymous.get(url)).statusCode).toBe(401);
    expect((await anonymous.delete(`${url}/${judge.user!.id}`)).statusCode).toBe(401);
    expect(await judges()).toEqual(['Judge Judy']);
  });

  it('needs an account with a confirmed address, and says the same for any other', async () => {
    const { organizer, judge, url } = await setup();
    await pool.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [judge.user!.id]);
    const unconfirmed = await organizer.post(url, { email: judge.user!.email });
    const unknown = await organizer.post(url, { email: 'nobody@example.test' });
    expect(outcome(unconfirmed)).toEqual([404, 'USER_NOT_FOUND']);
    expect(unconfirmed.body).toBe(unknown.body);
    expect((await organizer.post(url, { user_id: judge.user!.id })).body).toBe(unknown.body);
    for (const body of [{}, { email: 'x' }, { email: judge.user!.email, user_id: judge.user!.id }]) {
      expect(outcome(await organizer.post(url, body))).toEqual([400, 'VALIDATION_ERROR']);
    }
  });

  it('is refused for the organizer, a player, and someone waiting for approval', async () => {
    const { organizer, judge, id, url } = await setup();
    expect(outcome(await organizer.post(url, { email: organizer.user!.email }))).toEqual([422, 'INVALID_JUDGE']);
    const { id: registration } = await selfRegister(organizer, id, judge);
    expect(outcome(await organizer.post(url, { email: judge.user!.email }))).toEqual([409, 'JUDGE_HAS_PENDING_REGISTRATION']);
    expectStatus(await organizer.post(`/api/tournaments/${id}/registrations/${registration}/decision`, { decision: 'approved' }), 200, 'approve');
    expect(outcome(await organizer.post(url, { email: judge.user!.email }))).toEqual([422, 'INVALID_JUDGE']);
  });

  // The judge/player rule binds accounts, so the organizer decides (product
  // decision 2026-10-27, as for sign-ups).
  it('warns when a player without an account was entered with the same email', async () => {
    const { organizer, judge, id, url } = await setup();
    const guest = await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Judy', guest_email: judge.user!.email });
    expectStatus(guest, 201, 'guest');
    const matches = async () => (await organizer.get(url)).json<{ email_matches_player: boolean }[]>().map((j) => j.email_matches_player);
    const res = await organizer.post(url, { email: judge.user!.email });
    expect([res.statusCode, res.json()]).toMatchObject([201, { email_matches_player: true }]);
    expect(await matches()).toEqual([true]);
    expect((await organizer.delete(`/api/tournaments/${id}/players/${guest.json<{ id: string }>().id}`)).statusCode).toBeLessThan(300);
    expect(await matches()).toEqual([false]);
  });

  it('warns about a signed-out sign-up with the same email while it waits', async () => {
    const { organizer, judge, id, url } = await setup();
    await pool.query(
      `INSERT INTO tournament_registrations (tournament_id, guest_name, guest_email, status) VALUES ($1, 'Judy', $2, 'pending')`,
      [id, judge.user!.email.toUpperCase()],
    );
    const res = await organizer.post(url, { email: judge.user!.email });
    expect([res.statusCode, res.json()]).toMatchObject([201, { email_matches_player: true }]);
    await pool.query(`UPDATE tournament_registrations SET status = 'rejected' WHERE tournament_id = $1`, [id]);
    expect((await organizer.get(url)).json()).toMatchObject([{ email_matches_player: false }]);
  });

  // Otherwise anyone with an account could collect the names behind addresses.
  it('allows ten tries an hour per person, whichever tournament they are for', async () => {
    const { organizer, judge, url } = await setup();
    const other = await createTournament(organizer);
    for (let i = 1; i <= 10; i++) {
      const target = i % 2 ? url : `/api/tournaments/${other.id}/judges`;
      expect((await organizer.post(target, { email: `nobody${i}@example.test` })).statusCode).toBe(404);
    }
    const res = await organizer.post(url, { email: judge.user!.email });
    expect(outcome(res)).toEqual([429, 'TOO_MANY_JUDGE_LOOKUPS']);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

    const { id } = await createTournament(judge);
    expectStatus(await judge.post(`/api/tournaments/${id}/judges`, { email: organizer.user!.email }), 201, 'someone else');
  });
});
