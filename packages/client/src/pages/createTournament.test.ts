import { describe, it, expect } from 'vitest';
import { ApiError } from '../api/client';
import { createTournamentErrorMessage, roundPlan, scheduledAtIso } from './createTournament';

// Suggested Swiss rounds and top cut from the expected player count.
// Source: MTR (27 February 2026) Appendix E, "Recommended Number of Rounds in
// Swiss Tournaments" — the table in packages/shared/src/constants/mtg.ts,
// whose own tests (mtg.test.ts) check it row by row. These tests pin how the
// create form turns that recommendation into its two fields.
describe('roundPlan', () => {
  it.each([
    // [players, Swiss rounds, top cut] — MTR Appendix E rows
    [9, 5, 4],
    [16, 5, 4],
    [17, 5, 8],
    [32, 5, 8],
    [33, 6, 8],
    [64, 6, 8],
    [65, 7, 8],
    [128, 7, 8],
    [129, 8, 8],
    [226, 8, 8],
    [227, 9, 8],
    [409, 9, 8],
    [410, 10, 8],
    [512, 10, 8],
  ])('%i players: %i Swiss rounds, Top %i', (players, rounds, cut) => {
    expect(roundPlan(players)).toMatchObject({ totalRounds: rounds, topCut: cut, followsMtr: true });
  });

  it('9–16 players with a booster-draft Top 8: 4 Swiss rounds, Top 8 (MTR Appendix E)', () => {
    expect(roundPlan(12, { boosterDraftTop8: true })).toMatchObject({ totalRounds: 4, topCut: 8, followsMtr: true });
  });

  it('a booster-draft Top 8 changes nothing outside 9–16 players', () => {
    expect(roundPlan(24, { boosterDraftTop8: true })).toMatchObject({ totalRounds: 5, topCut: 8 });
  });

  // MTR Appendix E recommends 3 rounds of single elimination for 5–8
  // players. DuelTrack only runs Swiss (minimum 3 rounds, 8 players to
  // start), so this is a product decision, not the MTR: 3 Swiss rounds, no
  // cut, and the form says so.
  it.each([5, 8])('%i players: 3 Swiss rounds, no cut, flagged as not the MTR recommendation', (players) => {
    const plan = roundPlan(players);
    expect(plan).toMatchObject({ totalRounds: 3, topCut: 0, followsMtr: false });
    expect(plan?.note).toMatch(/single elimination/i);
  });

  it.each([Number.NaN, 0, 4, 513, 12.5])('suggests nothing for %s players', (players) => {
    expect(roundPlan(players)).toBeNull();
  });

  it('describes the recommendation in words', () => {
    expect(roundPlan(24)?.note).toBe('MTR recommendation for 17–32 players: 5 Swiss rounds, then a Top 8.');
    expect(roundPlan(12)?.note).toBe('MTR recommendation for 9–16 players: 5 Swiss rounds, then a Top 4.');
    expect(roundPlan(12, { boosterDraftTop8: true })?.note).toBe(
      'MTR recommendation for 9–16 players with a booster-draft Top 8: 4 Swiss rounds, then a Top 8.',
    );
  });
});

describe('scheduledAtIso', () => {
  it('turns the date-time field (local time) into an ISO time with an offset', () => {
    const iso = scheduledAtIso('2026-12-18T18:30');
    expect(iso).toBe(new Date(2026, 11, 18, 18, 30).toISOString());
  });

  // On a UTC machine the test above can't tell local time from UTC, so pin
  // a zone: 18:30 in New York in December (EST, UTC-5) is 23:30 UTC.
  it('reads the field in the device time zone', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      expect(scheduledAtIso('2026-12-18T18:30')).toBe('2026-12-18T23:30:00.000Z');
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  it('leaves an empty field out', () => {
    expect(scheduledAtIso('')).toBeUndefined();
  });
});

describe('createTournamentErrorMessage', () => {
  const validation = (fieldErrors: Record<string, string[]>) =>
    new ApiError(400, 'VALIDATION_ERROR', { formErrors: [], fieldErrors });

  it.each([
    ['name', 'Enter a tournament name (up to 200 characters).'],
    ['venue', 'Venue can be up to 200 characters.'],
    ['scheduled_at', 'Enter a valid date and time, or leave it empty.'],
    ['total_rounds', 'Swiss rounds must be a whole number from 3 to 10.'],
    ['top_cut', 'Choose a top cut: none, Top 2, Top 4 or Top 8.'],
    ['format', 'Choose a format.'],
    ['rel_level', 'Choose a REL.'],
  ])('names the %s field', (field, message) => {
    expect(createTournamentErrorMessage(validation({ [field]: ['x'] }))).toBe(message);
  });

  it('lists several fields in form order', () => {
    expect(createTournamentErrorMessage(validation({ total_rounds: ['x'], name: ['x'] }))).toBe(
      'Enter a tournament name (up to 200 characters). Swiss rounds must be a whole number from 3 to 10.',
    );
  });

  it('explains a rate limit', () => {
    expect(createTournamentErrorMessage(new ApiError(429, 'RATE_LIMITED'))).toBe(
      'Too many tournaments created just now. Wait a minute, then try again.',
    );
  });

  it('explains a network failure', () => {
    expect(createTournamentErrorMessage(new TypeError('Failed to fetch'))).toBe(
      'Could not reach DuelTrack. Check your connection and try again.',
    );
  });

  it('falls back to the error code', () => {
    expect(createTournamentErrorMessage(new ApiError(500, 'INTERNAL_ERROR'))).toBe(
      'Could not create the tournament (INTERNAL_ERROR). Please try again.',
    );
  });
});
