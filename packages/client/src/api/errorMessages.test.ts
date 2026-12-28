import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { commonErrorMessage, emailErrorMessage, isEmailUnconfirmed, isUnreachable, loadErrorMessage, signInErrorMessage } from './errorMessages';

const UNREACHABLE = 'Could not reach DuelTrack. Check your connection and try again.';

describe('error messages', () => {
  it.each([
    [new TypeError('Failed to fetch'), UNREACHABLE],
    [new ApiError(0, 'PLAYERS_UNAVAILABLE'), UNREACHABLE],
    [new ApiError(429, 'RATE_LIMITED'), 'Too many requests at once. Wait a minute, then try again.'],
    [new ApiError(503, 'SERVER_BUSY'), 'DuelTrack is busy right now. Wait a few seconds, then try again.'],
    [new ApiError(403, 'FST_CSRF_INVALID_TOKEN'), 'This page has been open too long. Reload it, then try again.'],
    [new ApiError(500, 'INTERNAL_ERROR'), 'Something went wrong. Please try again.'],
  ])('explains %s', (err, message) => {
    expect(commonErrorMessage(err)).toBe(message);
  });

  it.each([
    [new ApiError(404, 'ROUND_NOT_FOUND'), 'This round doesn’t exist, or you don’t have access to it.'],
    [new ApiError(403, 'FORBIDDEN'), 'This round doesn’t exist, or you don’t have access to it.'],
    [new ApiError(500, 'INTERNAL_ERROR'), 'Something went wrong while loading. Reload the page to try again.'],
    [new TypeError('Failed to fetch'), UNREACHABLE],
  ])('explains a page that failed to load with %s', (err, message) => {
    expect(loadErrorMessage(err, 'This round')).toBe(message);
  });

  it.each([
    [new ApiError(401, 'INVALID_CREDENTIALS'), 'That email and password don’t match. Check both and try again.'],
    [new ApiError(429, 'RATE_LIMITED'), 'Too many attempts. Wait a minute, then try again.'],
    [new ApiError(503, 'SERVER_BUSY'), 'DuelTrack is busy right now. Wait a few seconds, then try again.'],
    [new TypeError('Failed to fetch'), UNREACHABLE],
  ])('explains a sign-in that failed with %s', (err, message) => {
    expect(signInErrorMessage(err)).toBe(message);
  });

  it('only calls it unreachable when no answer came', () => {
    expect(isUnreachable(new ApiError(500, 'INTERNAL_ERROR'))).toBe(false);
  });
});

describe('messages about emails', () => {
  it('explains the limits on emails, which last longer than the others', () => {
    expect(emailErrorMessage(new ApiError(429, 'TOO_MANY_EMAILS'))).toBe(
      'Too many emails were sent to this address or from this network. Try again later.',
    );
  });

  it('asks for a valid address', () => {
    expect(emailErrorMessage(new ApiError(400, 'VALIDATION_ERROR'))).toBe('Enter a valid email address.');
  });

  it('tells an unconfirmed address apart from a wrong password', () => {
    const unconfirmed = new ApiError(403, 'EMAIL_NOT_CONFIRMED');
    expect(isEmailUnconfirmed(unconfirmed)).toBe(true);
    expect(isEmailUnconfirmed(new ApiError(401, 'INVALID_CREDENTIALS'))).toBe(false);
    expect(signInErrorMessage(unconfirmed)).toBe('Confirm your email address first: open the link we emailed you.');
  });
});
