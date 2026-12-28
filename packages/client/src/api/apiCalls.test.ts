import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceRound, getPairings, startTournament } from './pairings';
import { getStandings, publishStandings } from './standings';
import { correctResult, submitResult } from './results';
import { getMyAssignments } from './profile';
import { getAuditLog } from './audit';
import { register, logout } from './auth';
import { deleteAccount, getAccount } from './account';
import { deleteGuestName } from './tournaments';

// The requests these send must match the server's routes
// (pairing.routes.ts, standings.routes.ts, result.routes.ts,
// profile.routes.ts, audit.routes.ts, auth.routes.ts); the int tests pin
// the server side.

let fetchMock: ReturnType<typeof vi.fn>;
let status = 200;

beforeEach(() => {
  status = 200;
  fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/auth/csrf') return new Response('{"csrfToken":"tok"}', { status: 200 });
    return new Response(status === 401 ? '{"error":"UNAUTHORIZED"}' : '{}', { status });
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

describe('deleting personal data', () => {
  it('reads the account, and deletes it with the password', async () => {
    await getAccount();
    expect(call('/api/account').method).toBe('GET');
    fetchMock.mockClear();
    await deleteAccount('secret-1');
    expect(call('/api/account')).toMatchObject({ method: 'DELETE', body: { password: 'secret-1' } });
  });

  it('deletes the name of a player without an account', async () => {
    await deleteGuestName(T, 'p1');
    expect(call(`/api/tournaments/${T}/players/p1/guest`).method).toBe('DELETE');
  });
});

describe('round API calls', () => {
  it('reads a round’s pairings and standings with GET', async () => {
    await getPairings(T, 2);
    await getStandings(T, 2);
    expect(call(`/api/tournaments/${T}/rounds/2/pairings`).method).toBe('GET');
    expect(call(`/api/tournaments/${T}/rounds/2/standings`).method).toBe('GET');
  });

  it('starts a tournament and publishes standings with POST and the CSRF token', async () => {
    await startTournament(T);
    await publishStandings(T, 3);
    for (const path of [`/api/tournaments/${T}/start`, `/api/tournaments/${T}/rounds/3/publish`]) {
      expect(call(path)).toMatchObject({ method: 'POST', headers: { 'x-csrf-token': 'tok' } });
    }
  });

  it('closes a round naming the round it means to close', async () => {
    await advanceRound(T, 4);
    expect(call(`/api/tournaments/${T}/advance`)).toMatchObject({ method: 'POST', body: { round_number: 4 } });
  });

  it('submits a result to the pairing', async () => {
    const result = { player1_game_wins: 2, player2_game_wins: 1, games_drawn: 0, outcome: 'player1_win' as const };
    await submitResult(T, 'p7', result as never);
    expect(call(`/api/tournaments/${T}/pairings/p7/result`)).toMatchObject({ method: 'POST', body: result });
  });

  it('a 401 on a result is reported to the form, not turned into a sign-in redirect', async () => {
    status = 401;
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign, pathname: '/t/x/r/1' } });
    await expect(submitResult(T, 'p7', {} as never)).rejects.toMatchObject({ status: 401 });
    expect(assign).not.toHaveBeenCalled();
  });

  it('reads the caller’s tournaments from their profile', async () => {
    await getMyAssignments();
    expect(call('/api/profile/assignments').method).toBe('GET');
  });
});

describe('result correction', () => {
  it('PATCHes the result with the reason and the result it replaces', async () => {
    const body = {
      outcome: 'player2_win' as const, player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0, reason: 'Wrong slip',
      expected: { outcome: 'player1_win' as const, player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 },
    };
    await correctResult(T, 'p7', body);
    expect(call(`/api/tournaments/${T}/pairings/p7/result`)).toMatchObject({ method: 'PATCH', body });
  });
});

describe('audit and account API calls', () => {
  it('reads the audit log, paging back with an encoded cursor', async () => {
    await getAuditLog(T);
    expect(call(`/api/tournaments/${T}/audit`).method).toBe('GET');
    await getAuditLog(T, 'a b&c');
    expect(call(`/api/tournaments/${T}/audit?before=a%20b%26c`).method).toBe('GET');
  });

  it('registers with the server’s field names, and a 401 there is the form’s to show (no sign-in redirect)', async () => {
    await register('ann@example.test', 'Ann', 'pw-123456789');
    expect(call('/api/auth/register')).toMatchObject({
      method: 'POST', body: { email: 'ann@example.test', display_name: 'Ann', password: 'pw-123456789' },
    });
    status = 401;
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign, pathname: '/register' } });
    await expect(register('x@example.test', 'X', 'pw-123456789')).rejects.toMatchObject({ status: 401 });
    expect(assign).not.toHaveBeenCalled();
  });

  it('signs out with a POST and the CSRF token', async () => {
    await logout();
    expect(call('/api/auth/logout')).toMatchObject({ method: 'POST', headers: { 'x-csrf-token': 'tok' } });
  });
});
