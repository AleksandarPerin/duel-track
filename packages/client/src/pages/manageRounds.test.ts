import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { roundsErrorMessage, roundsSuggestion, roundsSummary } from './manageRounds';

// As a TO, when the real player count differs from what I expected, I can
// see the MTR suggestion for the players actually entered and change the
// Swiss rounds and top cut before the start.

describe('roundsSummary', () => {
  it('says how many Swiss rounds and which cut', () => {
    expect(roundsSummary(5, 8)).toBe('5 Swiss rounds, then a Top 8');
    expect(roundsSummary(4, 2)).toBe('4 Swiss rounds, then a Top 2');
    expect(roundsSummary(3, 0)).toBe('3 Swiss rounds, no top cut');
  });
});

// Expected rounds and cuts are MTR Appendix E (27 February 2026), "Recommended
// Number of Rounds in Swiss Tournaments": 9–16 players → 5 rounds + Top 4
// (no booster-draft playoff), 17–32 → 5 + Top 8, 33–64 → 6 + Top 8.
describe('roundsSuggestion', () => {
  it('has nothing to suggest below 5 players (Appendix E starts at 5)', () => {
    expect(roundsSuggestion(0, { totalRounds: 3, topCut: 0 })).toBeNull();
    expect(roundsSuggestion(4, { totalRounds: 3, topCut: 0 })).toBeNull();
  });

  it('suggests from the players actually entered, and says when the settings differ', () => {
    expect(roundsSuggestion(12, { totalRounds: 3, topCut: 0 })).toEqual({
      totalRounds: 5,
      topCut: 4,
      matches: false,
      note: 'MTR recommendation for 9–16 players: 5 Swiss rounds, then a Top 4.',
    });
    expect(roundsSuggestion(40, { totalRounds: 6, topCut: 8 })).toMatchObject({ totalRounds: 6, topCut: 8, matches: true });
    expect(roundsSuggestion(20, { totalRounds: 5, topCut: 4 })).toMatchObject({ totalRounds: 5, topCut: 8, matches: false });
  });

  it('for 5–8 players gives DuelTrack’s nearest Swiss plan and explains why', () => {
    const s = roundsSuggestion(8, { totalRounds: 3, topCut: 0 });
    expect(s).toMatchObject({ totalRounds: 3, topCut: 0, matches: true });
    expect(s!.note).toMatch(/single elimination/);
  });
});

describe('roundsErrorMessage', () => {
  const api = (status: number, code: string, details?: unknown) => new ApiError(status, code, details);

  it('names the field the server refused', () => {
    expect(roundsErrorMessage(api(400, 'VALIDATION_ERROR', { fieldErrors: { total_rounds: ['x'] } }))).toBe(
      'Swiss rounds must be a whole number from 3 to 10.',
    );
    expect(roundsErrorMessage(api(400, 'VALIDATION_ERROR', { fieldErrors: { top_cut: ['x'] } }))).toBe(
      'Choose a top cut: none, Top 2, Top 4 or Top 8.',
    );
  });

  it('explains a started tournament, a non-organizer, a missing tournament and the rate limit', () => {
    expect(roundsErrorMessage(api(409, 'TOURNAMENT_NOT_EDITABLE'))).toBe(
      'The tournament has started, so its rounds and top cut can no longer change.',
    );
    expect(roundsErrorMessage(api(403, 'FORBIDDEN'))).toBe('Only the tournament organizer can change the rounds and top cut.');
    expect(roundsErrorMessage(api(404, 'TOURNAMENT_NOT_FOUND'))).toBe('This tournament no longer exists.');
    expect(roundsErrorMessage(api(429, 'RATE_LIMITED'))).toBe('Too many changes at once. Wait a minute, then try again.');
  });

  it('falls back to the code, or to a connection message for a network failure', () => {
    expect(roundsErrorMessage(api(500, 'INTERNAL'))).toBe('Could not save the rounds (INTERNAL). Please try again.');
    expect(roundsErrorMessage(api(400, 'VALIDATION_ERROR', { fieldErrors: {} }))).toBe(
      'Could not save the rounds (VALIDATION_ERROR). Please try again.',
    );
    expect(roundsErrorMessage(new TypeError('Failed to fetch'))).toBe(
      'Could not reach DuelTrack. Check your connection and try again.',
    );
  });
});
