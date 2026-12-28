import { ApiError } from './client';

// What a failed request means to the person looking at the screen. Callers
// handle the codes they know first. The code itself is never shown: it says
// nothing to a judge or player, and the server logs the details.
export function commonErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  // Status 0: neither the network nor the offline cache had the data.
  if (isUnreachable(err)) return 'Could not reach DuelTrack. Check your connection and try again.';
  const { status, code } = err as ApiError;
  if (status === 429) return 'Too many requests at once. Wait a minute, then try again.';
  if (code === 'SERVER_BUSY') return 'DuelTrack is busy right now. Wait a few seconds, then try again.';
  if (code.startsWith('FST_CSRF')) return 'This page has been open too long. Reload it, then try again.';
  return fallback;
}

export function isUnreachable(err: unknown): boolean {
  return !(err instanceof ApiError) || err.status === 0;
}

// For a page or list that could not be loaded. `what`: "This round".
export function loadErrorMessage(err: unknown, what: string): string {
  if (err instanceof ApiError && [400, 403, 404].includes(err.status)) {
    return `${what} doesn’t exist, or you don’t have access to it.`;
  }
  return commonErrorMessage(err, 'Something went wrong while loading. Reload the page to try again.');
}

// For the forms that send an email: the server limits those per address and
// per network, for minutes or hours (emailLimits.ts).
export const TOO_MANY_EMAILS = 'Too many emails were sent to this address or from this network. Try again later.';

export function emailErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'TOO_MANY_EMAILS') return TOO_MANY_EMAILS;
  if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') return 'Enter a valid email address.';
  return commonErrorMessage(err);
}

export const isEmailUnconfirmed = (err: unknown) => err instanceof ApiError && err.code === 'EMAIL_NOT_CONFIRMED';

export function signInErrorMessage(err: unknown): string {
  if (isEmailUnconfirmed(err)) return 'Confirm your email address first: open the link we emailed you.';
  // 400: not an email address the server accepts, so no account has it.
  if (err instanceof ApiError && (err.status === 401 || err.code === 'VALIDATION_ERROR')) {
    return 'That email and password don’t match. Check both and try again.';
  }
  if (err instanceof ApiError && err.status === 429) return 'Too many attempts. Wait a minute, then try again.';
  return commonErrorMessage(err);
}
