import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addGuestPlayer, createTournament, getPlayers, getTournament, openRegistration, removePlayer, updateRounds, dropPlayer,
} from './tournaments';

// The requests these send must match the server's routes and strict schemas
// (tournament.routes.ts, AddPlayerSchema, CreateTournamentSchema); the
// int tests pin the server side.

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/csrf') return new Response('{"csrfToken":"tok"}', { status: 200 });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response('{"id":"x"}', { status: init?.method === 'POST' ? 201 : 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

function call(path: string) {
  const found = fetchMock.mock.calls.find(([url]) => url === path);
  if (!found) throw new Error(`no request to ${path}`);
  const init = found[1] as RequestInit;
  return { method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body as string) : undefined, headers: init.headers };
}

const T = '0b6c3d7e-1111-4222-8333-944455556666';

describe('tournament API calls', () => {
  it('adds a walk-in as a guest, leaving out a blank email (the server refuses "")', async () => {
    await addGuestPlayer(T, 'Ann');
    expect(call(`/api/tournaments/${T}/players`)).toMatchObject({ method: 'POST', body: { type: 'guest', guest_name: 'Ann' } });
    expect(call(`/api/tournaments/${T}/players`).body).not.toHaveProperty('guest_email');
  });

  it('sends a given email', async () => {
    await addGuestPlayer(T, 'Ben', 'ben@example.test');
    expect(call(`/api/tournaments/${T}/players`).body).toEqual({ type: 'guest', guest_name: 'Ben', guest_email: 'ben@example.test' });
  });

  it('removes a player with DELETE and the CSRF token', async () => {
    await removePlayer(T, 'p1');
    const req = call(`/api/tournaments/${T}/players/p1`);
    expect(req.method).toBe('DELETE');
    expect(req.headers).toMatchObject({ 'x-csrf-token': 'tok' });
  });

  it('creates a tournament with exactly the fields given', async () => {
    await createTournament({ name: 'Cup', format: 'modern', rel_level: 'regular', total_rounds: 5, top_cut: 8 });
    expect(call('/api/tournaments')).toMatchObject({
      method: 'POST',
      body: { name: 'Cup', format: 'modern', rel_level: 'regular', total_rounds: 5, top_cut: 8 },
    });
  });

  it('opens sign-ups with a POST and the CSRF token', async () => {
    await openRegistration(T);
    const req = call(`/api/tournaments/${T}/registration/open`);
    expect(req.method).toBe('POST');
    expect(req.headers).toMatchObject({ 'x-csrf-token': 'tok' });
  });

  it('changes the rounds and cut with a PATCH carrying only those two fields', async () => {
    await updateRounds(T, { total_rounds: 5, top_cut: 4 });
    const req = call(`/api/tournaments/${T}`);
    expect(req).toMatchObject({ method: 'PATCH', body: { total_rounds: 5, top_cut: 4 } });
    expect(Object.keys(req.body)).toEqual(['total_rounds', 'top_cut']);
    expect(req.headers).toMatchObject({ 'x-csrf-token': 'tok' });
  });

  it('drops a player with a PATCH, sending the game answer only when given', async () => {
    await dropPlayer(T, 'p1', true);
    expect(call(`/api/tournaments/${T}/players/p1/drop`)).toMatchObject({ method: 'PATCH', body: { dropper_won_game: true } });
    fetchMock.mockClear();
    await dropPlayer(T, 'p2');
    expect(call(`/api/tournaments/${T}/players/p2/drop`)).toMatchObject({ method: 'PATCH', body: {} });
  });

  it('reads a tournament and its players with GET', async () => {
    await getTournament(T);
    await getPlayers(T);
    expect(call(`/api/tournaments/${T}`).method).toBe('GET');
    expect(call(`/api/tournaments/${T}/players`).method).toBe('GET');
  });
});
