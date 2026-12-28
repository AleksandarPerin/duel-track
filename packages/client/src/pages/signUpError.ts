import { ApiError } from '../api/client';
import { TOO_MANY_EMAILS, commonErrorMessage } from '../api/errorMessages';

// Field rules mirror the server's RegisterSchema (auth.schemas.ts), so the
// browser catches the obvious cases before a round trip.
export const NAME_MAX = 100;
export const EMAIL_MAX = 255;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

function fieldMessages(details: unknown): string[] {
  const fieldErrors = (details as { fieldErrors?: Record<string, string[] | undefined> } | undefined)?.fieldErrors ?? {};
  const out: string[] = [];
  if (fieldErrors.display_name?.length) out.push(`Enter your name (up to ${NAME_MAX} characters).`);
  if (fieldErrors.email?.length) out.push('Enter a valid email address.');
  if (fieldErrors.password?.length) {
    out.push(
      fieldErrors.password.some((m) => /common/i.test(m))
        ? 'That password is too common. Choose a different one.'
        : `Password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`,
    );
  }
  return out;
}

// Error shapes are the server's: auth.routes.ts (EMAIL_TAKEN 409,
// VALIDATION_ERROR 400 with z.flattenError() details) and app.ts's error
// handler, which passes @fastify/rate-limit's 429 through.
export function signUpErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Could not reach DuelTrack. Check your connection and try again.';
  if (err.code === 'EMAIL_TAKEN') {
    return 'An account with this email already exists. Sign in instead, or use a different email.';
  }
  if (err.code === 'TOO_MANY_EMAILS') return TOO_MANY_EMAILS;
  if (err.status === 429) return 'Too many attempts. Wait a minute, then try again.';
  if (err.code === 'VALIDATION_ERROR') {
    const messages = fieldMessages(err.details);
    if (messages.length) return messages.join(' ');
  }
  return commonErrorMessage(err, 'Sign-up failed. Please try again.');
}

export function newPasswordErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'LINK_INVALID') return 'This link has expired or was already used.';
  if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') return fieldMessages(err.details).join(' ');
  return commonErrorMessage(err);
}
