import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decideRegistration, getRegistrationLink, listRegistrations } from './registrations';
import { getPublicTournamentInfo, submitRegistration } from './publicRegistration';

// Sign-ups: the organizer's side (link, list, decide) and the player's side
// (the public form). The server's schemas are strict, so what is left out
// matters as much as what is sent.

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/csrf') return new Response('{"csrfToken":"tok"}', { status: 200 });
    return new Response('{"id":"r1"}', { status: init?.method === 'POST' ? 201 : 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

function call(path: string) {
  const found = fetchMock.mock.calls.find(([url]) => url === path);
  if (!found) throw new Error(`no request to ${path}`);
  const init = found[1] as RequestInit;
  return { method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body as string) : undefined };
}

const T = '0b6c3d7e-1111-4222-8333-944455556666';
const TOKEN = 'a'.repeat(64);

describe('the public sign-up form', () => {
  it('sends a trimmed name and email with the idempotency key', async () => {
    await submitRegistration(TOKEN, { guestName: '  Wendy  ', guestEmail: ' w@example.test ', idempotencyKey: 'k1' });
    expect(call(`/api/public/register/${TOKEN}`)).toEqual({
      method: 'POST',
      body: { guest_name: 'Wendy', guest_email: 'w@example.test', idempotency_key: 'k1' },
    });
  });

  it('leaves out blank fields instead of sending "" (a signed-in player registers as themselves)', async () => {
    await submitRegistration(TOKEN, { guestName: '   ', guestEmail: '', idempotencyKey: 'k2' });
    expect(call(`/api/public/register/${TOKEN}`).body).toEqual({ idempotency_key: 'k2' });
  });

  it('reads the tournament behind a link with GET', async () => {
    await getPublicTournamentInfo(TOKEN);
    expect(call(`/api/public/register/${TOKEN}`).method).toBe('GET');
  });
});

describe('the organizer’s sign-up requests', () => {
  it('reads the link and the requests with GET', async () => {
    await getRegistrationLink(T);
    await listRegistrations(T);
    expect(call(`/api/tournaments/${T}/registration-link`).method).toBe('GET');
    expect(call(`/api/tournaments/${T}/registrations`).method).toBe('GET');
  });

  it.each(['approved', 'rejected'] as const)('sends the decision "%s"', async (decision) => {
    await decideRegistration(T, 'r1', decision);
    expect(call(`/api/tournaments/${T}/registrations/r1/decision`)).toEqual({ method: 'POST', body: { decision } });
  });
});
