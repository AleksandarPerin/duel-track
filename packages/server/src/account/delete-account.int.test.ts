import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import {
  Session, assignJudge, createTestApp, createTournament, emailsTo, expectStatus, resetDb, selfRegister, signUp, startedTournament,
} from '../../test/harness';
import { everythingStored } from '../../test/everythingStored';

const PASSWORD = 'correct-horse-battery-9';

let app: FastifyInstance;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(resetDb);

const deleteAccount = (s: Session, password = PASSWORD) => s.request('DELETE', '/api/account', { password });
const deleteGuest = (s: Session, tid: string, pid: string) => s.delete(`/api/tournaments/${tid}/players/${pid}/guest`);

async function addUser(organizer: Session, tid: string, user: Session): Promise<string> {
  const res = await organizer.post(`/api/tournaments/${tid}/players`, { type: 'user', user_id: user.user!.id });
  expectStatus(res, 201, 'add registered player');
  return res.json<{ id: string }>().id;
}

const start = async (organizer: Session, tid: string) =>
  expectStatus(await organizer.post(`/api/tournaments/${tid}/start`), 201, 'start');

async function matchOf(playerId: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM pairings WHERE (player1_id = $1 OR player2_id = $1) AND NOT is_bye', [playerId],
  );
  return rows[0]?.id ?? null;
}

const enterResult = async (s: Session, tid: string, pairing: string) => expectStatus(
  await s.post(`/api/tournaments/${tid}/pairings/${pairing}/result`, {
    outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0,
  }), 201, 'enter result',
);

// As someone with an account, I can delete it myself (GDPR Art. 17; PRD B.2).
describe('DELETE /api/account', () => {
  it('needs a session, and the right password: phones get borrowed', async () => {
    expect((await deleteAccount(new Session(app))).statusCode).toBe(401);
    const ana = await signUp(app, 'Ana');
    const res = await deleteAccount(ana, 'wrong-password-1');
    expect([res.statusCode, res.json()]).toEqual([403, { error: 'WRONG_PASSWORD' }]);
    expectStatus(await ana.get('/api/account'), 200, 'still there');
  });

  it('shows whose account it is', async () => {
    const ana = await signUp(app, 'Ana');
    expect((await ana.get('/api/account')).json()).toEqual({ display_name: 'Ana', email: ana.user!.email });
    expect((await new Session(app).get('/api/account')).statusCode).toBe(401);
  });

  it('ends every session, frees the email address and leaves no trace of name or email', async () => {
    const ana = await signUp(app, 'Anastazija');
    const { email } = ana.user!;
    const otherPhone = new Session(app);
    expectStatus(await otherPhone.post('/api/auth/login', { email, password: PASSWORD }), 200, 'login');
    expectStatus(await ana.post('/api/api-tokens', { label: 'Bot' }), 201, 'API token');

    const res = await deleteAccount(ana);

    expect(res.statusCode).toBe(204);
    expect((await otherPhone.get('/api/profile/assignments')).statusCode).toBe(401);
    expect((await otherPhone.post('/api/auth/refresh')).statusCode).toBe(401);
    expect((await new Session(app).post('/api/auth/login', { email, password: PASSWORD })).statusCode).toBe(401);
    const stored = await everythingStored();
    expect(stored).not.toContain('Anastazija');
    expect(stored).not.toContain(email);
    const { rows } = await pool.query('SELECT 1 FROM api_tokens WHERE revoked_at IS NULL');
    expect(rows).toHaveLength(0);
    expectStatus(
      await new Session(app).post('/api/auth/register', { email, display_name: 'Again', password: PASSWORD }), 201, 'sign up again',
    );
    const { rows: [gone] } = await pool.query<{ email: string }>('SELECT email FROM users WHERE deleted_at IS NOT NULL');
    await new Session(app).post('/api/auth/forgot-password', { email: gone!.email });
    await new Promise((r) => setTimeout(r, 200));
    expect(emailsTo(gone!.email)).toHaveLength(0);
  });

  it('keeps past results, under "Deleted player", also in the activity log', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Anastazija');
    const { id } = await createTournament(organizer, { guests: 7 });
    const player = await addUser(organizer, id, ana);
    await start(organizer, id);
    await enterResult(organizer, id, (await matchOf(player))!);

    expect((await deleteAccount(ana)).statusCode).toBe(204);

    const players = (await organizer.get(`/api/tournaments/${id}/players`)).json<{ id: string; display_name: string; status: string }[]>();
    expect(players.find((p) => p.id === player)).toMatchObject({ display_name: 'Deleted player', status: 'dropped' });
    const { rows } = await pool.query('SELECT 1 FROM results');
    expect(rows).toHaveLength(1);
    expect((await organizer.get(`/api/tournaments/${id}/audit`)).body).toContain('player.dropped');
    expect(await everythingStored()).not.toContain('Anastazija');
  });

  it('asks a player to finish their match first, and then changes nothing', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const first = await createTournament(organizer, { guests: 8 });
    const running = await createTournament(organizer, { guests: 7 });
    await addUser(organizer, first.id, ana);
    await addUser(organizer, running.id, ana);
    await start(organizer, running.id);

    const res = await deleteAccount(ana);

    expect([res.statusCode, res.json()]).toEqual([409, { error: 'UNFINISHED_MATCH' }]);
    const { rows } = await pool.query('SELECT status FROM tournament_players WHERE user_id = $1', [ana.user!.id]);
    expect(rows).toEqual([{ status: 'active' }, { status: 'active' }]);
  });

  it('takes a player out of a tournament that has not started, whatever was logged', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Anastazija');
    const { id } = await createTournament(organizer, { guests: 2 });
    const once = await addUser(organizer, id, ana);
    await organizer.delete(`/api/tournaments/${id}/players/${once}`);
    await addUser(organizer, id, ana);

    expect((await deleteAccount(ana)).statusCode).toBe(204);

    expect((await organizer.get(`/api/tournaments/${id}/players`)).json()).toHaveLength(2);
    expect(await everythingStored()).not.toContain('Anastazija');
  });

  it('refuses while a tournament they run is under way; removes the ones that never started', async () => {
    const organizer = await signUp(app, 'Organizer');
    const running = await startedTournament(organizer);
    const draft = await createTournament(organizer, { guests: 2 });

    const res = await deleteAccount(organizer);
    expect([res.statusCode, res.json()]).toEqual([409, { error: 'RUNNING_TOURNAMENT' }]);

    await pool.query(`UPDATE tournaments SET status = 'completed' WHERE id = $1`, [running.id]);
    expect((await deleteAccount(organizer)).statusCode).toBe(204);
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM tournaments');
    expect(rows).toEqual([{ id: running.id }]);
    expect(rows).not.toContainEqual({ id: draft.id });
  });

  it('also removes the name they played under without the account, given with the same address', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const email = ana.user!.email;
    const { id } = await createTournament(organizer);
    await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Anastazija G', guest_email: email });
    await pool.query(
      `INSERT INTO tournament_registrations (tournament_id, guest_name, guest_email, status) VALUES ($1, 'Anastazija G', $2, 'approved')`,
      [id, email],
    );
    await pool.query(`UPDATE tournaments SET status = 'completed'`);

    expect((await deleteAccount(ana)).statusCode).toBe(204);

    expect(await everythingStored()).not.toMatch(/Anastazija/);
    expect((await organizer.get(`/api/tournaments/${id}/players`)).json()).toHaveLength(1);
  });

  it('also removes the sign-up of a guest record they claimed', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer);
    await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Anastazija C' });
    await pool.query(
      `INSERT INTO tournament_registrations (tournament_id, guest_name, status) VALUES ($1, 'Anastazija C', 'approved')`, [id],
    );
    await pool.query('UPDATE tournament_players SET user_id = $1', [ana.user!.id]);
    await pool.query(`UPDATE tournaments SET status = 'completed'`);
    expect((await deleteAccount(ana)).statusCode).toBe(204);
    expect(await everythingStored()).not.toContain('Anastazija');
  });

  it('leaves the waiting sign-up of someone else with the same name', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer);
    await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Ana Same' });
    await pool.query('UPDATE tournament_players SET user_id = $1', [ana.user!.id]);
    await pool.query(`INSERT INTO tournament_registrations (tournament_id, guest_name) VALUES ($1, 'Ana Same')`, [id]);
    await deleteAccount(ana);
    expect((await pool.query('SELECT guest_name FROM tournament_registrations')).rows).toEqual([{ guest_name: 'Ana Same' }]);
  });

  it('does not deadlock with, or leave a player behind after, an approval at the same moment', async () => {
    const organizer = await signUp(app, 'Organizer');
    for (let i = 0; i < 6; i++) {
      const ana = await signUp(app, `Ana ${i}`);
      const t = await createTournament(organizer);
      const { id: registration } = await selfRegister(organizer, t.id, ana);
      const [gone, approved] = await Promise.all([
        deleteAccount(ana),
        organizer.post(`/api/tournaments/${t.id}/registrations/${registration}/decision`, { decision: 'approved' }),
      ]);
      expect([204, 503]).toContain(gone.statusCode);
      expect([200, 404]).toContain(approved.statusCode);
      if (gone.statusCode === 503) expect((await deleteAccount(ana)).statusCode).toBe(204);
      expect((await organizer.get(`/api/tournaments/${t.id}/players`)).json()).toHaveLength(0);
    }
  });

  it('drops a player who already won their top-cut match', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer, { guests: 7 });
    const player = await addUser(organizer, id, ana);
    await start(organizer, id);
    await pool.query(`UPDATE tournaments SET status = 'top_cut' WHERE id = $1`, [id]);
    await pool.query(`UPDATE rounds SET phase = 'elimination' WHERE tournament_id = $1`, [id]);
    expect((await deleteAccount(ana)).json()).toEqual({ error: 'UNFINISHED_MATCH' });
    await enterResult(organizer, id, (await matchOf(player))!);
    expect((await deleteAccount(ana)).statusCode).toBe(204);
    expect((await pool.query('SELECT status FROM tournament_players WHERE id = $1', [player])).rows).toEqual([{ status: 'dropped' }]);
  });

  it('keeps the name of someone else who was removed and has the same name', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana Twin');
    const { id } = await createTournament(organizer);
    for (const p of [
      await addUser(organizer, id, ana),
      (await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Ana Twin' })).json<{ id: string }>().id,
    ]) expectStatus(await organizer.delete(`/api/tournaments/${id}/players/${p}`), 204, 'remove');
    await deleteAccount(ana);
    const log = (await organizer.get(`/api/tournaments/${id}/audit`)).body;
    expect(log.match(/Ana Twin/g)).toHaveLength(2); // the other one's "added" and "removed"
  });

  it('cannot be added to anything afterwards', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer);
    await deleteAccount(ana);
    const user_id = ana.user!.id;
    expect((await organizer.post(`/api/tournaments/${id}/players`, { type: 'user', user_id })).statusCode).toBe(404);
    expect((await organizer.post(`/api/tournaments/${id}/judges`, { user_id })).statusCode).toBe(404);
  });

  it.each(['player', 'judge', 'link'])('cannot be added as a %s while the deletion is finishing', async (kind) => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id, playerIds } = await createTournament(organizer, { guests: 1 });
    const user_id = ana.user!.id;
    const deleting = await pool.connect();
    try {
      await deleting.query('BEGIN');
      await deleting.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user_id]);
      await deleting.query('UPDATE users SET deleted_at = NOW() WHERE id = $1', [user_id]);
      const adding = kind === 'player' ? organizer.post(`/api/tournaments/${id}/players`, { type: 'user', user_id })
        : kind === 'judge' ? organizer.post(`/api/tournaments/${id}/judges`, { user_id })
          : organizer.post(`/api/tournaments/${id}/players/${playerIds[0]}/link`, { user_id });
      await new Promise((resolve) => setTimeout(resolve, 300));
      await deleting.query('COMMIT');
      const res = await adding;
      expect([res.statusCode, res.json<{ error: string }>().error]).toEqual([404, 'USER_NOT_FOUND']);
    } finally {
      deleting.release();
    }
  });

  it('starts over when they are added to an event at that moment', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer);
    const adding = await pool.connect();
    try {
      await adding.query('BEGIN');
      await adding.query('INSERT INTO tournament_players (tournament_id, user_id, sort_seed) VALUES ($1, $2, 1)', [id, ana.user!.id]);
      const deleting = deleteAccount(ana);
      await new Promise((resolve) => setTimeout(resolve, 600)); // the password check comes first
      await adding.query('COMMIT');
      expect((await deleting).statusCode).toBe(204);
    } finally {
      adding.release();
    }
    expect((await organizer.get(`/api/tournaments/${id}/players`)).json()).toHaveLength(0);
  });

  it('withdraws a sign-up they sent without the account and that nobody answered yet', async () => {
    const organizer = await signUp(app, 'Organizer');
    const ana = await signUp(app, 'Ana');
    const { id } = await createTournament(organizer);
    await pool.query(
      `INSERT INTO tournament_registrations (tournament_id, guest_name, guest_email) VALUES ($1, 'Ana G', $2)`,
      [id, ana.user!.email],
    );
    await deleteAccount(ana);
    expect((await pool.query('SELECT 1 FROM tournament_registrations')).rows).toHaveLength(0);
  });

  it('refuses both kinds of deletion without the CSRF token', async () => {
    const organizer = await signUp(app, 'Organizer');
    const { id, playerIds } = await createTournament(organizer, { guests: 1 });
    const signIn = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: organizer.user!.email, password: PASSWORD },
    });
    const cookies = { access_token: signIn.cookies.find((c) => c.name === 'access_token')!.value };
    for (const url of ['/api/account', `/api/tournaments/${id}/players/${playerIds[0]}/guest`]) {
      const res = await app.inject({ method: 'DELETE', url, cookies, payload: { password: PASSWORD } });
      expect([res.statusCode, res.json<{ error: string }>().error]).toEqual([403, expect.stringMatching(/^FST_CSRF/)]);
    }
  });

  it('lets a judge go; the results they entered stay', async () => {
    const organizer = await signUp(app, 'Organizer');
    const judge = await signUp(app, 'Judith');
    const t = await startedTournament(organizer);
    await assignJudge(organizer, t.id, judge);
    const { rows: [p] } = await pool.query<{ id: string }>('SELECT id FROM pairings WHERE NOT is_bye LIMIT 1');
    await enterResult(judge, t.id, p!.id);

    expect((await deleteAccount(judge)).statusCode).toBe(204);

    expect((await pool.query('SELECT 1 FROM tournament_judges')).rows).toHaveLength(0);
    expect((await pool.query('SELECT 1 FROM results')).rows).toHaveLength(1);
    expect(await everythingStored()).not.toContain('Judith');
  });
});

// As a TO, I can remove the name of a player without an account who asks me to.
describe('DELETE /api/tournaments/:id/players/:playerId/guest', () => {
  async function running() {
    const organizer = await signUp(app, 'Organizer');
    const { id } = await createTournament(organizer, { guests: 7 });
    const res = await organizer.post(`/api/tournaments/${id}/players`, {
      type: 'guest', guest_name: 'Zebulon', guest_email: 'zeb@example.test',
    });
    const player = res.json<{ id: string }>().id;
    await start(organizer, id);
    return { organizer, id, player };
  }
  const finish = (id: string) => pool.query(`UPDATE tournaments SET status = 'completed' WHERE id = $1`, [id]);

  it('replaces name and email everywhere once the player is done', async () => {
    const { organizer, id, player } = await running();
    const early = await deleteGuest(organizer, id, player);
    expect([early.statusCode, early.json<{ error: string }>().error]).toEqual([409, 'PLAYER_STILL_PLAYING']);
    await finish(id);

    expect((await deleteGuest(organizer, id, player)).statusCode).toBe(204);

    const stored = await everythingStored();
    expect(stored).not.toMatch(/Zebulon|zeb@example/);
    expect(stored).toContain('player.name_deleted');
    const players = (await organizer.get(`/api/tournaments/${id}/players`)).json<{ id: string; display_name: string }[]>();
    expect(players.find((p) => p.id === player)!.display_name).toBe('Deleted player');
  });

  it('works for a dropped player while the event goes on', async () => {
    const { organizer, id, player } = await running();
    await organizer.patch(`/api/tournaments/${id}/players/${player}/drop`, { dropper_won_game: false });
    expect((await deleteGuest(organizer, id, player)).statusCode).toBe(204);
  });

  it('also clears the sign-up the player came from', async () => {
    const { organizer, id, player } = await running();
    await pool.query(
      `INSERT INTO tournament_registrations (tournament_id, guest_name, guest_email, status)
       VALUES ($1, 'Zebulon', 'zeb@example.test', 'approved')`, [id],
    );
    await finish(id);
    await deleteGuest(organizer, id, player);
    expect(await everythingStored()).not.toMatch(/Zebulon|zeb@example/);
  });

  it('is for the organizer only, and only for players without an account', async () => {
    const { organizer, id, player } = await running();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    await finish(id);
    expect((await deleteGuest(judge, id, player)).statusCode).toBe(403);
    expect((await deleteGuest(await signUp(app), id, player)).statusCode).toBe(403);
    expect((await deleteGuest(new Session(app), id, player)).statusCode).toBe(401);
    await pool.query('UPDATE tournament_players SET user_id = $1 WHERE id = $2', [judge.user!.id, player]);
    expect((await deleteGuest(organizer, id, player)).json<{ error: string }>().error).toBe('NOT_A_GUEST');
    const other = await createTournament(organizer, { guests: 1 });
    expect((await deleteGuest(organizer, id, other.playerIds[0]!)).statusCode).toBe(404);
  });
});
