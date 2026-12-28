import { describe, it, expect } from 'vitest';
import { ApiError } from '../api/client';
import { deleteAccountErrorMessage, unsentMessage } from './deleteAccountError';

describe('deleting an account', () => {
  it('says what to do first, or that nothing happened', () => {
    expect(deleteAccountErrorMessage(new ApiError(409, 'UNFINISHED_MATCH'))).toContain('still in a match');
    expect(deleteAccountErrorMessage(new ApiError(403, 'WRONG_PASSWORD'))).toContain('not deleted');
    expect(deleteAccountErrorMessage(new ApiError(429, 'RATE_LIMITED'))).toContain('Wait a minute');
    expect(unsentMessage(1)).toContain('1 result to');
    expect(unsentMessage(2)).toContain('2 results to');
  });
});
