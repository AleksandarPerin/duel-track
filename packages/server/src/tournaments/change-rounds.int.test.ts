import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  Session, createTestApp, resetDb, signUp, createTournament, startedTournament, assignJudge, expectStatus, duringStart,
} from '../../test/harness';

// As a TO, when more or fewer players turn up than I expected, I can change
// the Swiss rounds and the top cut before the start (PRD TRN-02: the MTR
// recommendation is a default the TO can override; TRN-10: the TO configures
// Swiss rounds and the cut). Once the tournament has started they are fixed.
describe('PATCH /api/tournaments/:id — Swiss rounds and top cut', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  type T = { total_rounds: number; top_cut: number; status: string };
  type AuditPage = { entries: { action: string; detail: Record<string, unknown> }[] };

  async function stored(organizer: Session, id: string): Promise<T> {
    const res = await organizer.get(`/api/tournaments/${id}`);
    expectStatus(res, 200, 'get tournament');
    return res.json<T>();
  }

  async function updates(organizer: Session, id: string) {
    const res = await organizer.get(`/api/tournaments/${id}/audit`);
    expectStatus(res, 200, 'audit log');
    return res.json<AuditPage>().entries.filter((e) => e.action === 'tournament.updated');
  }

  // createTournament makes 3 Swiss rounds, no cut.
  it('the organizer changes rounds and cut on a draft tournament, and the audit log records it', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);

    const res = await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 5, top_cut: 4 });
    expectStatus(res, 200, 'change rounds');
    expect(res.json<T>()).toMatchObject({ total_rounds: 5, top_cut: 4, status: 'draft' });

    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 5, top_cut: 4 });
    expect((await updates(organizer, t.id)).map((e) => e.detail)).toEqual([{ total_rounds: 5, top_cut: 4 }]);
  });

  it('works while sign-ups are open, and either value can be changed on its own', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/registration/open`), 200, 'open registration');

    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { top_cut: 8 }), 200, 'change cut');
    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3, top_cut: 8, status: 'registration' });
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 6 }), 200, 'change rounds');
    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 6, top_cut: 8 });
  });

  it('a resubmitted unchanged value is not logged as a change', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 3, top_cut: 0 }), 200, 'same values');
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 4, top_cut: 0 }), 200, 'rounds only');
    expect((await updates(organizer, t.id)).map((e) => e.detail)).toEqual([{ total_rounds: 4 }]);
  });

  // Same limits as creating a tournament (CreateTournamentSchema).
  it.each([
    [{ total_rounds: 2 }, 'total_rounds'],
    [{ total_rounds: 11 }, 'total_rounds'],
    [{ total_rounds: 4.5 }, 'total_rounds'],
    [{ total_rounds: '5' }, 'total_rounds'],
    [{ total_rounds: null }, 'total_rounds'],
    [{ top_cut: 3 }, 'top_cut'],
    [{ top_cut: 16 }, 'top_cut'],
    [{ top_cut: null }, 'top_cut'],
  ])('refuses %j and changes nothing', async (body, field) => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    const res = await organizer.patch(`/api/tournaments/${t.id}`, body);
    expectStatus(res, 400, 'invalid value');
    expect(res.json<{ details: { fieldErrors: Record<string, unknown> } }>().details.fieldErrors).toHaveProperty(field);
    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3, top_cut: 0 });
  });

  // The point of the feature: what was saved before the start is what the
  // event runs. Pairing reads total_rounds/top_cut at every round close.
  it('the running tournament plays the changed number of Swiss rounds, then the changed cut', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer, { guests: 8 }); // 3 rounds, no cut
    expectStatus(await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 4, top_cut: 2 }), 200, 'change');

    const start = await organizer.post(`/api/tournaments/${t.id}/start`);
    expectStatus(start, 201, 'start');
    let pairings = start.json<{ pairings: { id: string; is_bye: boolean }[] }>().pairings;
    const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };

    for (let round = 1; round <= 4; round++) {
      expect(await stored(organizer, t.id)).toMatchObject({ status: 'in_progress' });
      for (const p of pairings.filter((x) => !x.is_bye)) {
        expectStatus(await organizer.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, win), 201, `round ${round} result`);
      }
      const next = await organizer.post(`/api/tournaments/${t.id}/advance`, { round_number: round });
      expectStatus(next, 201, `close round ${round}`);
      pairings = next.json<{ pairings: { id: string; is_bye: boolean }[] }>().pairings;
    }

    // After Swiss round 4 (not 3), a Top 2: one final between the top two.
    expect(await stored(organizer, t.id)).toMatchObject({ status: 'top_cut' });
    expect(pairings.filter((p) => !p.is_bye)).toHaveLength(1);
  });

  it('is refused once the tournament has started', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await startedTournament(organizer);
    const res = await organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 5, top_cut: 8 });
    expectStatus(res, 409, 'change after start');
    expect(res.json()).toMatchObject({ error: 'TOURNAMENT_NOT_EDITABLE' });
    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3, top_cut: 0, status: 'in_progress' });
  });

  it('a change that races the start is refused, not applied to the running tournament', async () => {
    const organizer = await signUp(app, 'Organizer');
    const t = await createTournament(organizer);
    const res = await duringStart(t.id, () => organizer.patch(`/api/tournaments/${t.id}`, { total_rounds: 7 }));
    expectStatus(res, 409, 'change during start');
    expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3, status: 'in_progress' });
  });

  describe('only the organizer may change them', () => {
    it('a judge of the tournament is refused', async () => {
      const organizer = await signUp(app, 'Organizer');
      const judge = await signUp(app, 'Judge');
      const t = await createTournament(organizer);
      await assignJudge(organizer, t.id, judge);
      expectStatus(await judge.patch(`/api/tournaments/${t.id}`, { total_rounds: 5 }), 403, 'judge');
      expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3 });
    });

    it('a stranger is refused', async () => {
      const organizer = await signUp(app, 'Organizer');
      const stranger = await signUp(app, 'Stranger');
      const t = await createTournament(organizer);
      expectStatus(await stranger.patch(`/api/tournaments/${t.id}`, { top_cut: 8 }), 403, 'stranger');
      expect(await stored(organizer, t.id)).toMatchObject({ top_cut: 0 });
    });

    it('a signed-out visitor is refused', async () => {
      const organizer = await signUp(app, 'Organizer');
      const t = await createTournament(organizer);
      const anonymous = new Session(app);
      expectStatus(await anonymous.patch(`/api/tournaments/${t.id}`, { total_rounds: 5 }), 401, 'anonymous');
      expect(await stored(organizer, t.id)).toMatchObject({ total_rounds: 3 });
    });
  });
});
