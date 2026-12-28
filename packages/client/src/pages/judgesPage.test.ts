import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { judgeErrorMessage } from './judgeErrors';

describe('judgeErrorMessage', () => {
  it.each([
    [404, 'USER_NOT_FOUND', 'No confirmed account'],
    [409, 'JUDGE_ALREADY_ASSIGNED', 'already a judge'],
    [409, 'JUDGE_HAS_PENDING_REGISTRATION', 'waiting for your approval'],
    [422, 'INVALID_JUDGE', 'can’t also be a judge'],
    [429, 'TOO_MANY_JUDGE_LOOKUPS', 'in an hour'],
    [400, 'VALIDATION_ERROR', 'valid email'],
    [404, 'JUDGE_NOT_FOUND', 'no longer a judge'],
    [403, 'FORBIDDEN', 'Only the tournament organizer'],
    [429, 'RATE_LIMITED', 'Wait a minute'],
  ])('%i %s is explained in words', (status, code, text) => {
    const message = judgeErrorMessage(new ApiError(status, code));
    expect(message).toContain(text);
    expect(message).not.toContain(code);
  });
});
