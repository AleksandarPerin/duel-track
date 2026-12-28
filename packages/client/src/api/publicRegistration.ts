import type { PublicTournamentInfo, TournamentRegistrationView } from '@dueltrack/shared';
import { ApiError, apiRequest } from './client';
import { renewSession } from './renewSession';
import { getSessionUserId } from './sessionUser';

export function getPublicTournamentInfo(token: string): Promise<PublicTournamentInfo> {
  return apiRequest(`/public/register/${token}`);
}

export async function submitRegistration(
  token: string,
  input: { guestName: string; guestEmail: string; idempotencyKey: string },
): Promise<TournamentRegistrationView> {
  // Omit empty fields entirely rather than sending '' — the server schema
  // validates guest_name with .min(1) when present, so an empty string would
  // 400 as a validation error instead of the clean GUEST_NAME_REQUIRED the
  // server returns for a logged-in caller who left the name blank on
  // purpose (they don't need it; the server registers them as themselves).
  // idempotency_key: see RegisterPage — ignored by the server for someone
  // registering themselves, who is deduplicated by account instead.
  const body: { guest_name?: string; guest_email?: string; idempotency_key: string } = {
    idempotency_key: input.idempotencyKey,
  };
  if (input.guestName.trim()) body.guest_name = input.guestName.trim();
  if (input.guestEmail.trim()) body.guest_email = input.guestEmail.trim();

  const signedIn = getSessionUserId() !== null;
  // With a name the server takes an expired session for an anonymous visitor.
  // Renewed first, so it still knows who is asking (a judge may not sign up).
  // If that fails, the submission below goes ahead or fails by itself.
  if (signedIn && body.guest_name) await renewSession().catch(() => false);
  const send = () => apiRequest<TournamentRegistrationView>(`/public/register/${token}`, { method: 'POST', body });
  try {
    return await send();
  } catch (err) {
    // This route serves anonymous visitors too, so an expired access token
    // is not a 401: the server just sees nobody signed in, and no name.
    if (!(err instanceof ApiError) || err.code !== 'GUEST_NAME_REQUIRED' || !signedIn) throw err;
    if (await renewSession()) return send();
    throw new ApiError(401, 'SESSION_ENDED');
  }
}
