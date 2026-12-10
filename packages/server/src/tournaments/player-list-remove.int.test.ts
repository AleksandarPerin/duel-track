import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import {
  Session, createTestApp, resetDb, signUp, createTournament, assignJudge, startedTournament, expectStatus,
} from '../../test/harness';

// As a TO, I can see the players in my tournament in seed order and remove
// one before it starts. My judges can see the list but not change it; other
// users and signed-out visitors can do neither.
describe('listing and removing players', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type Player = { id: string; display_name: string; sort_seed: number; status: string };

  async function tournamentWithGuests(organizer: Session, names: string[]) {
    const { id } = await createTournament(organizer);
    for (const guest_name of names) {
      expectStatus(await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name }), 201, 'add guest');
    }
    return id;
  }

  async function callerFor(who: string, organizer: Session, tournamentId: string): Promise<Session> {
    if (who === 'judge') {
      const judge = await signUp(app, 'Judge');
      await assignJudge(organizer, tournamentId, judge);
      return judge;
    }
    if (who === 'stranger') return signUp(app, 'Stranger');
    return new Session(app);
  }

  describe('GET /api/tournaments/:id/players', () => {
    it('gives the organizer every player in seed order, without guest emails', async () => {
      const organizer = await signUp(app, 'Organizer');
      const id = await createTournament(organizer).then((t) => t.id);
      for (const [guest_name, guest_email] of [['Ann', 'ann@example.test'], ['Ben', undefined], ['Cal', undefined]] as const) {
        await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name, ...(guest_email ? { guest_email } : {}) });
      }

      const res = await organizer.get(`/api/tournaments/${id}/players`);

      expect(res.statusCode).toBe(200);
      const players = res.json<Player[]>();
      expect(players.map((p) => [p.display_name, p.sort_seed, p.status])).toEqual([
        ['Ann', 1, 'active'], ['Ben', 2, 'active'], ['Cal', 3, 'active'],
      ]);
      expect(res.body).not.toContain('ann@example.test');
    });

    it('answers 404 for a tournament that does not exist', async () => {
      const organizer = await signUp(app, 'Organizer');
      const res = await organizer.get('/api/tournaments/00000000-0000-4000-8000-000000000000/players');
      expect([res.statusCode, res.json<{ error: string }>().error]).toEqual([404, 'TOURNAMENT_NOT_FOUND']);
    });

    it.each([
      ['judge', 200],
      ['stranger', 403],
      ['signed-out visitor', 401],
    ])('answers a %s with %i', async (who, status) => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann']);
      const caller = await callerFor(who, organizer, id);
      expect((await caller.get(`/api/tournaments/${id}/players`)).statusCode).toBe(status);
    });
  });

  describe('DELETE /api/tournaments/:id/players/:playerId', () => {
    it('lets the organizer remove a player before the start', async () => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann', 'Ben']);
      const [ann] = (await organizer.get(`/api/tournaments/${id}/players`)).json<Player[]>();

      expect((await organizer.delete(`/api/tournaments/${id}/players/${ann!.id}`)).statusCode).toBe(204);

      const left = (await organizer.get(`/api/tournaments/${id}/players`)).json<Player[]>();
      expect(left.map((p) => p.display_name)).toEqual(['Ben']);
    });

    it.each([
      ['judge', 403],
      ['stranger', 403],
      ['signed-out visitor', 401],
    ])('refuses a %s with %i, removing nothing', async (who, status) => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann']);
      const [ann] = (await organizer.get(`/api/tournaments/${id}/players`)).json<Player[]>();
      const caller = await callerFor(who, organizer, id);

      expect((await caller.delete(`/api/tournaments/${id}/players/${ann!.id}`)).statusCode).toBe(status);
      const { rows } = await pool.query('SELECT 1 FROM tournament_players WHERE id = $1', [ann!.id]);
      expect(rows).toHaveLength(1);
    });

    it('refuses once the tournament has started (drop the player instead)', async () => {
      const organizer = await signUp(app, 'Organizer');
      const { id: tournamentId } = await startedTournament(organizer);
      const [first] = (await organizer.get(`/api/tournaments/${tournamentId}/players`)).json<Player[]>();

      const res = await organizer.delete(`/api/tournaments/${tournamentId}/players/${first!.id}`);

      expect(res.statusCode).toBe(409);
      expect(res.json<{ error: string }>().error).toBe('TOURNAMENT_NOT_EDITABLE');
    });

    it('does not renumber seeds: after removing seed 2 of 3, the next player gets seed 4', async () => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann', 'Ben', 'Cal']);
      const [, ben] = (await organizer.get(`/api/tournaments/${id}/players`)).json<Player[]>();
      expectStatus(await organizer.delete(`/api/tournaments/${id}/players/${ben!.id}`), 204, 'remove');

      const dee = await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: 'Dee' });

      expect(dee.json<Player>().sort_seed).toBe(4);
      const list = (await organizer.get(`/api/tournaments/${id}/players`)).json<Player[]>();
      expect(list.map((p) => [p.display_name, p.sort_seed])).toEqual([['Ann', 1], ['Cal', 3], ['Dee', 4]]);
    });

    it('answers 404 for an unknown player and 400 for a malformed id', async () => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann']);
      const unknown = await organizer.delete(`/api/tournaments/${id}/players/00000000-0000-4000-8000-000000000000`);
      expect([unknown.statusCode, unknown.json<{ error: string }>().error]).toEqual([404, 'PLAYER_NOT_FOUND']);
      const malformed = await organizer.delete(`/api/tournaments/${id}/players/not-a-uuid`);
      expect([malformed.statusCode, malformed.json<{ error: string }>().error]).toEqual([400, 'INVALID_ID']);
    });

    it('does not remove a player who belongs to another tournament', async () => {
      const organizer = await signUp(app, 'Organizer');
      const mine = await tournamentWithGuests(organizer, ['Ann']);
      const other = await tournamentWithGuests(organizer, ['Zed']);
      const [zed] = (await organizer.get(`/api/tournaments/${other}/players`)).json<Player[]>();

      const res = await organizer.delete(`/api/tournaments/${mine}/players/${zed!.id}`);

      expect(res.statusCode).toBe(404);
      expect(res.json<{ error: string }>().error).toBe('PLAYER_NOT_FOUND');
    });
  });

  describe('POST /api/tournaments/:id/players (walk-in guest)', () => {
    it('trims the name and gives the next seed', async () => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, ['Ann']);
      const res = await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', guest_name: '  Ben  ' });
      expect(res.statusCode).toBe(201);
      expect(res.json<Player>()).toMatchObject({ display_name: 'Ben', sort_seed: 2, status: 'active' });
    });

    it.each([
      ['a blank name', { guest_name: '   ' }, 'guest_name'],
      ['a 101-character name', { guest_name: 'x'.repeat(101) }, 'guest_name'],
      ['a bad email', { guest_name: 'Ann', guest_email: 'not-an-email' }, 'guest_email'],
    ])('refuses %s, naming the field', async (_what, body, field) => {
      const organizer = await signUp(app, 'Organizer');
      const id = await tournamentWithGuests(organizer, []);
      const res = await organizer.post(`/api/tournaments/${id}/players`, { type: 'guest', ...body });
      expect(res.statusCode).toBe(400);
      expect(Object.keys(res.json<{ details: { fieldErrors: object } }>().details.fieldErrors)).toEqual([field]);
    });

    it('refuses once the tournament has started', async () => {
      const organizer = await signUp(app, 'Organizer');
      const { id: tournamentId } = await startedTournament(organizer);
      const res = await organizer.post(`/api/tournaments/${tournamentId}/players`, { type: 'guest', guest_name: 'Late' });
      expect(res.statusCode).toBe(409);
      expect(res.json<{ error: string }>().error).toBe('TOURNAMENT_NOT_EDITABLE');
    });
  });
});
