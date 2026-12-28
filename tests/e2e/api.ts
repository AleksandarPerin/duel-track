import type { APIRequestContext } from '@playwright/test';
import { emailedLink } from './outbox';

// Arranges data through the real API (the same /api proxy the browser uses),
// for screens that do not exist yet. Each call signs up a fresh organizer.

let seq = 0;
export function uniqueEmail(prefix = 'to'): string {
  return `${prefix}.${Date.now()}.${process.pid}.${++seq}@example.test`;
}
export const PASSWORD = 'correct-horse-battery-9';

async function ok<T>(res: Awaited<ReturnType<APIRequestContext['get']>>, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what}: HTTP ${res.status()} ${await res.text()}`);
  return res.json() as Promise<T>;
}

// Registers and confirms the email address, as its owner would.
async function register(request: APIRequestContext, email: string, name: string): Promise<{ id: string }> {
  const account = await ok<{ id: string }>(
    await request.post('/api/auth/register', { data: { email, display_name: name, password: PASSWORD } }),
    'register',
  );
  const token = (await emailedLink(email, 'confirm-email')).split('#')[1];
  await ok(await request.post('/api/auth/confirm-email', { data: { token, password: PASSWORD } }), 'confirm email');
  return account;
}

// A fresh account (created through the API); sign in with it in the browser.
export async function newAccount(
  request: APIRequestContext,
  name = 'E2E Organizer',
): Promise<{ id: string; email: string; password: string; name: string }> {
  const email = uniqueEmail('account');
  const { id } = await register(request, email, name);
  return { id, email, password: PASSWORD, name };
}

// A tournament in 'registration' status; returns its public sign-up token.
export async function tournamentOpenForRegistration(request: APIRequestContext): Promise<{ token: string; name: string }> {
  const email = uniqueEmail('organizer');
  await register(request, email, 'E2E Organizer');
  await ok(await request.post('/api/auth/login', { data: { email, password: PASSWORD } }), 'login');
  const { csrfToken } = await ok<{ csrfToken: string }>(await request.get('/api/auth/csrf'), 'csrf');
  const headers = { 'x-csrf-token': csrfToken };

  const name = `E2E Cup ${seq}`;
  const t = await ok<{ id: string }>(
    await request.post('/api/tournaments', { headers, data: { name, format: 'modern', total_rounds: 3, top_cut: 0 } }),
    'create tournament',
  );
  await ok(await request.post(`/api/tournaments/${t.id}/registration/open`, { headers, data: {} }), 'open registration');
  const { token } = await ok<{ token: string }>(await request.get(`/api/tournaments/${t.id}/registration-link`), 'registration link');
  return { token, name };
}

// A draft tournament owned by `account` (signed in on `request`), with the
// given walk-in players; started when asked. Returns its id and name.
export async function tournamentOwnedBy(
  request: APIRequestContext,
  account: { email: string; password: string },
  { players = [] as string[], start = false, judges = [] as string[], openRegistration = false } = {},
): Promise<{ id: string; name: string }> {
  await ok(await request.post('/api/auth/login', { data: { email: account.email, password: account.password } }), 'login');
  const { csrfToken } = await ok<{ csrfToken: string }>(await request.get('/api/auth/csrf'), 'csrf');
  const headers = { 'x-csrf-token': csrfToken };
  const name = `E2E Players Cup ${++seq}`;
  const t = await ok<{ id: string }>(
    await request.post('/api/tournaments', { headers, data: { name, format: 'modern', total_rounds: 3, top_cut: 0 } }),
    'create tournament',
  );
  for (const guest_name of players) {
    await ok(await request.post(`/api/tournaments/${t.id}/players`, { headers, data: { type: 'guest', guest_name } }), 'add player');
  }
  for (const user_id of judges) {
    await ok(await request.post(`/api/tournaments/${t.id}/judges`, { headers, data: { user_id } }), 'assign judge');
  }
  if (openRegistration) {
    await ok(await request.post(`/api/tournaments/${t.id}/registration/open`, { headers, data: {} }), 'open registration');
  }
  if (start) await ok(await request.post(`/api/tournaments/${t.id}/start`, { headers, data: {} }), 'start');
  return { id: t.id, name };
}
