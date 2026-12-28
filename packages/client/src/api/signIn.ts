import { clearPendingLogout, completePendingLogout, login, type LoginResponse } from './auth';
import { setSessionUserId } from './sessionUser';
import { resumeAuthRequired } from '../offline/syncQueue';

// Every way into a session goes through here (LoginPage, ConfirmEmailPage), so the
// offline result queue and a half-finished sign-out are handled the same way.
// The caller stores the returned user in AuthContext and navigates.
export async function signIn(email: string, password: string): Promise<LoginResponse> {
  // Nobody counts as signed in while this runs: B's cookies land as soon
  // as the login response arrives, before setSessionUserId(B) below, and
  // a flush still sending as the previous user (another tab) must not
  // send in that gap. A failed sign-in just leaves nobody signed in.
  setSessionUserId(null);
  // The previous user's sign-out may not have reached the server (see
  // logoutDuringNavigation) — revoke their refresh token before this
  // sign-in replaces their cookie.
  await completePendingLogout();
  const user = await login(email, password);
  clearPendingLogout();
  setSessionUserId(user.id, user.display_name);
  // This user's results parked while signed out (a 401 mid-entry or
  // mid-sync) can go now — not awaited, so sign-in isn't held up by the
  // sync. Any future sign-in path (e.g. Google OAuth landing back in the
  // client) needs these same calls.
  void resumeAuthRequired(user.id);
  return user;
}
