import type { APIRequestContext } from '@playwright/test';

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

// A fresh account (created through the API); sign in with it in the browser.
export async function newAccount(request: APIRequestContext, name = 'E2E Organizer'): Promise<{ email: string; password: string; name: string }> {
  const email = uniqueEmail('account');
  await ok(await request.post('/api/auth/register', { data: { email, display_name: name, password: PASSWORD } }), 'register');
  return { email, password: PASSWORD, name };
}

// A tournament in 'registration' status; returns its public sign-up token.
export async function tournamentOpenForRegistration(request: APIRequestContext): Promise<{ token: string; name: string }> {
  const email = uniqueEmail('organizer');
  await ok(await request.post('/api/auth/register', { data: { email, display_name: 'E2E Organizer', password: PASSWORD } }), 'register');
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
