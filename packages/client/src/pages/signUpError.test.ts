import { describe, it, expect } from 'vitest';
import { ApiError } from '../api/client';
import { newPasswordErrorMessage, signUpErrorMessage } from './signUpError';

// Error shapes are the server's: auth.routes.ts (EMAIL_TAKEN 409,
// VALIDATION_ERROR 400 with zod's flatten() details), app.ts's error handler
// for the 429 from @fastify/rate-limit; register.int.test.ts pins them.
function validation(fieldErrors: Record<string, string[]>) {
  return new ApiError(400, 'VALIDATION_ERROR', { formErrors: [], fieldErrors });
}

describe('signUpErrorMessage', () => {
  it('points someone who already has an account to sign in', () => {
    expect(signUpErrorMessage(new ApiError(409, 'EMAIL_TAKEN'))).toBe(
      'An account with this email already exists. Sign in instead, or use a different email.',
    );
  });

  it('asks for a less common password', () => {
    expect(signUpErrorMessage(validation({ password: ['Password is too common'] }))).toBe(
      'That password is too common. Choose a different one.',
    );
  });

  it('states the password length rule for any other password problem', () => {
    expect(signUpErrorMessage(validation({ password: ['Too small: expected string to have >=8 characters'] }))).toBe(
      'Password must be 8 to 128 characters.',
    );
  });

  it('names the email and name fields', () => {
    expect(signUpErrorMessage(validation({ email: ['Invalid email address'] }))).toBe('Enter a valid email address.');
    expect(signUpErrorMessage(validation({ display_name: ['Invalid input: expected string, received undefined'] }))).toBe(
      'Enter your name (up to 100 characters).',
    );
  });

  it('lists every field that is wrong', () => {
    expect(signUpErrorMessage(validation({ email: ['Invalid email address'], password: ['Password is too common'] }))).toBe(
      'Enter a valid email address. That password is too common. Choose a different one.',
    );
  });

  it('asks to wait when rate limited', () => {
    expect(signUpErrorMessage(new ApiError(429, 'FST_ERR_RATE_LIMIT'))).toBe(
      'Too many attempts. Wait a minute, then try again.',
    );
  });

  it('blames the connection when the server could not be reached', () => {
    expect(signUpErrorMessage(new TypeError('Failed to fetch'))).toBe(
      'Could not reach DuelTrack. Check your connection and try again.',
    );
  });

  it('falls back to a general message', () => {
    expect(signUpErrorMessage(new ApiError(500, 'INTERNAL_ERROR'))).toBe(
      'Sign-up failed. Please try again.',
    );
  });
});

describe('newPasswordErrorMessage', () => {
  it.each([
    [new ApiError(400, 'LINK_INVALID'), 'This link has expired or was already used.'],
    [validation({ password: ['Password is too common'] }), 'That password is too common. Choose a different one.'],
    [new ApiError(503, 'SERVER_BUSY'), 'DuelTrack is busy right now. Wait a few seconds, then try again.'],
  ])('%s', (err, message) => {
    expect(newPasswordErrorMessage(err)).toBe(message);
  });
});
