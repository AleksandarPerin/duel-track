import { fetchWithTimeout } from './client';
import { getSessionUserId } from './sessionUser';

// Set while a sign-out still has to reach the server (see auth.ts).
export const PENDING_LOGOUT_KEY = 'dueltrack:pendingLogout';

export const RENEW_TIMEOUT_MS = 10_000;

let inFlight: Promise<boolean> | null = null;

async function renew(): Promise<boolean> {
  // Signed out, or part-way through signing in as someone else: a refresh
  // cookie still in the browser is the previous person's.
  if (getSessionUserId() === null) return false;
  // The last person signed out here, but the server hasn't heard yet: their
  // session must not come back to life for whoever holds the phone now.
  try {
    if (localStorage.getItem(PENDING_LOGOUT_KEY) !== null) return false;
  } catch {
    // Storage blocked: nothing was remembered either.
  }
  const res = await fetchWithTimeout('/api/auth/refresh', { method: 'POST', credentials: 'include' }, RENEW_TIMEOUT_MS);
  if (res.ok) return true;
  if (res.status === 401) return false;
  // The server is busy or failing; that says nothing about the session.
  throw new Error(`Could not renew the session (HTTP ${res.status})`);
}

// The access cookie lasts 15 minutes, the refresh cookie 7 days. Called on a
// 401: true when there is a fresh access cookie and the request is worth
// repeating, false when the person has to sign in again. Throws when it
// can't tell (offline, server error), which callers treat like any other
// failed connection. Requests that fail together share one renewal.
export function renewSession(): Promise<boolean> {
  inFlight ??= renew().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
