import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb, signUp, createTournament, assignJudge, expectStatus } from '../../test/harness';

// As a signed-in player, I can register a friend through the sign-up link by
// entering their name; leaving it blank registers me.
describe('POST /api/public/register/:token when signed in', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  async function open() {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/registration/open`), 200, 'open');
    const { token } = (await organizer.get(`/api/tournaments/${t.id}/registration-link`)).json<{ token: string }>();
    return { organizer, id: t.id, url: `/api/public/register/${token}` };
  }

  it('registers the named friend as a guest, and the player themselves without a name', async () => {
    const { organizer, id, url } = await open();
    const player = await signUp(app, 'Paula');

    const friend = await player.post(url, { guest_name: 'Bob' });
    const self = await player.post(url);

    expect([friend.statusCode, self.statusCode]).toEqual([201, 201]);
    expect(friend.json()).toMatchObject({ user_id: null, display_name: 'Bob' });
    expect(self.json()).toMatchObject({ user_id: player.user!.id, display_name: 'Paula' });
    expect((await organizer.get(`/api/tournaments/${id}/registrations`)).json()).toHaveLength(2);
    const audit = (await organizer.get(`/api/tournaments/${id}/audit`)).body;
    expect(audit).toContain(friend.json<{ id: string }>().id);
  });

  it('refuses the organizer and a judge, also under a typed name (it could be their own)', async () => {
    const { organizer, id, url } = await open();
    const judge = await signUp(app, 'Judge');
    await assignJudge(organizer, id, judge);
    for (const who of [organizer, judge]) {
      for (const body of [{}, { guest_name: 'Bob' }]) {
        const res = await who.post(url, body);
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        expect(res.json()).toMatchObject({ error: 'INVALID_REGISTRATION' });
      }
    }
  });

  it('asks a signed-out visitor for a name', async () => {
    const { url } = await open();
    const res = await new Session(app).post(url);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'GUEST_NAME_REQUIRED' });
  });
});
