import { describe, it, expect } from 'vitest';
import { ApiError } from '../api/client';
import { lockedMessage, playerCountLine, playerListAccess, playersErrorMessage } from './managePlayers';

// Error shapes are the server's (tournament.routes.ts handleServiceError and
// AddPlayerSchema); player-list-remove.int.test.ts pins them.
describe('playersErrorMessage', () => {
  const validation = (fieldErrors: Record<string, string[]>) =>
    new ApiError(400, 'VALIDATION_ERROR', { formErrors: [], fieldErrors });

  it.each([
    [validation({ guest_name: ['x'] }), 'Enter the player’s name (up to 100 characters).'],
    [validation({ guest_email: ['x'] }), 'Enter a valid email address, or leave it empty.'],
    [validation({ guest_name: ['x'], guest_email: ['x'] }), 'Enter the player’s name (up to 100 characters). Enter a valid email address, or leave it empty.'],
    [new ApiError(409, 'TOURNAMENT_NOT_EDITABLE'), 'The tournament has started, so players can no longer be added or removed here.'],
    [new ApiError(403, 'FORBIDDEN'), 'Only the tournament organizer can change the player list.'],
    [new ApiError(404, 'PLAYER_NOT_FOUND'), 'That player is no longer in the tournament. The list has been refreshed.'],
    [new ApiError(404, 'TOURNAMENT_NOT_FOUND'), 'This tournament no longer exists.'],
    [new ApiError(429, 'RATE_LIMITED'), 'Too many changes at once. Wait a minute, then try again.'],
    [new TypeError('Failed to fetch'), 'Could not reach DuelTrack. Check your connection and try again.'],
    [new ApiError(500, 'INTERNAL_ERROR'), 'Something went wrong (INTERNAL_ERROR). Please try again.'],
  ])('%#: explains the error', (err, message) => {
    expect(playersErrorMessage(err)).toBe(message);
  });
});

// A tournament needs 8 active players to start (MIN_PLAYERS, enforced by
// the server's start endpoint: INSUFFICIENT_PLAYERS).
describe('playerCountLine', () => {
  it.each([
    [0, 'No players yet. 8 are needed to start.'],
    [1, '1 player. 7 more needed to start.'],
    [7, '7 players. 1 more needed to start.'],
    [8, '8 players. Ready to start.'],
    [30, '30 players. Ready to start.'],
  ])('%i players', (count, line) => {
    expect(playerCountLine(count)).toBe(line);
  });
});

describe('lockedMessage', () => {
  it.each([
    ['in_progress', 'The tournament has started, so players can no longer be added or removed here.'],
    ['top_cut', 'The tournament has started, so players can no longer be added or removed here.'],
    ['completed', 'The tournament has finished, so the player list can no longer change.'],
    ['archived', 'The tournament has finished, so the player list can no longer change.'],
  ] as const)('%s', (status, message) => {
    expect(lockedMessage(status)).toBe(message);
  });
});

describe('playerListAccess', () => {
  const t = (status: string) => ({ status, organizer_id: 'org' });

  it.each(['draft', 'registration'])('lets the organizer edit a %s tournament', (status) => {
    expect(playerListAccess(t(status), 'org')).toEqual({ editable: true, note: null });
  });

  it('shows a judge (or anyone else) the list read-only', () => {
    expect(playerListAccess(t('registration'), 'judge')).toEqual({
      editable: false,
      note: 'Only the tournament organizer can change the player list.',
    });
  });

  it('leaves it to the server when the device does not know who is signed in', () => {
    expect(playerListAccess(t('draft'), null)).toEqual({ editable: true, note: null });
  });

  it('locks the list for everyone once started, with the reason', () => {
    expect(playerListAccess(t('in_progress'), 'org')).toEqual({
      editable: false,
      note: 'The tournament has started, so players can no longer be added or removed here.',
    });
    expect(playerListAccess(t('completed'), null).note).toBe('The tournament has finished, so the player list can no longer change.');
  });
});
