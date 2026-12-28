// ?redirect= on /login and /signup: only ever back to a page a signed-out
// visitor is sent from — the dashboard, their account, the create-tournament form, a round page, an activity log, a player list,
// the judges or a tournament's sign-up link — never an arbitrary path, so a crafted link
// can't use sign-in or sign-up as an open redirect.

const ROUND_PATH_RE = /^\/t\/[^/]+\/r\/\d+$/;
const AUDIT_PATH_RE = /^\/t\/[^/]+\/audit$/;
const PLAYERS_PATH_RE = /^\/t\/[^/]+\/(players|judges)$/;
// Registration links carry a ?signedIn=1 query string back from sign-in —
// anchoring the path to exactly /register/<64-hex-token> before the '?' means
// that suffix can't be abused for an open redirect (a query string can't
// change the origin a relative path resolves against).
const NEW_TOURNAMENT_PATH = '/tournaments/new';
const REGISTER_PATH_RE = /^\/register\/[0-9a-f]{64}(\?.*)?$/i;

export function isSafeRedirect(path: string | null): path is string {
  if (!path) return false;
  return path === '/dashboard' || path === '/account' || path === NEW_TOURNAMENT_PATH || ROUND_PATH_RE.test(path) || AUDIT_PATH_RE.test(path) || PLAYERS_PATH_RE.test(path) || REGISTER_PATH_RE.test(path);
}

// "?redirect=…" to append to a /login or /signup link, keeping the way back.
export function redirectQuery(path: string | null): string {
  return isSafeRedirect(path) ? `?redirect=${encodeURIComponent(path)}` : '';
}
