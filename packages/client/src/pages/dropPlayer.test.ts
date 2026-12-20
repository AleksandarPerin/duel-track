import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { canDropPlayers, dropErrorMessage, dropOutcomeLine, droppedLabel, openMatchFor, startedCountLine } from './dropPlayer';

// As a TO, I drop a player who leaves mid-event. If their match this round
// is unfinished I say whether they had won a game in it: MTR 2.5 (effective
// 27 February 2026) — "If the conceding player won a game in the match, the
// match must be reported as 2-1"; otherwise it is 2-0.

const round = (status: 'active' | 'completed') => ({ status });
const pairing = (over: Partial<{ id: string; player1_id: string; player2_id: string; is_bye: boolean; has_result: boolean }>) => ({
  id: 'm1', player1_id: 'a', player2_id: 'b', is_bye: false, has_result: false, ...over,
});

describe('openMatchFor', () => {
  it('finds the player’s unfinished match in the active round, from either seat', () => {
    const data = { round: round('active'), pairings: [pairing({ id: 'm1' }), pairing({ id: 'm2', player1_id: 'c', player2_id: 'd' })] };
    expect(openMatchFor(data, 'a')).toEqual({ pairingId: 'm1', opponentId: 'b' });
    expect(openMatchFor(data, 'd')).toEqual({ pairingId: 'm2', opponentId: 'c' });
  });

  it('is null when the result is in, for a bye, for an unpaired player, or when the round is closed', () => {
    expect(openMatchFor({ round: round('active'), pairings: [pairing({ has_result: true })] }, 'a')).toBeNull();
    expect(openMatchFor({ round: round('active'), pairings: [pairing({ is_bye: true, player2_id: undefined })] }, 'a')).toBeNull();
    expect(openMatchFor({ round: round('active'), pairings: [pairing({})] }, 'z')).toBeNull();
    expect(openMatchFor({ round: round('completed'), pairings: [pairing({})] }, 'a')).toBeNull();
  });
});

describe('canDropPlayers', () => {
  it('is the organizer (or an unknown device user) while the tournament runs', () => {
    expect(canDropPlayers({ status: 'in_progress', organizer_id: 'o' }, 'o')).toBe(true);
    expect(canDropPlayers({ status: 'top_cut', organizer_id: 'o' }, null)).toBe(true);
    expect(canDropPlayers({ status: 'in_progress', organizer_id: 'o' }, 'judge')).toBe(false);
    for (const status of ['draft', 'registration', 'completed', 'archived']) {
      expect(canDropPlayers({ status, organizer_id: 'o' }, 'o')).toBe(false);
    }
  });
});

describe('wording', () => {
  it('labels a dropped player with the round they dropped in', () => {
    expect(droppedLabel(2)).toBe('Dropped in round 2');
    expect(droppedLabel(undefined)).toBe('Dropped');
  });

  it('counts who is still in once started', () => {
    expect(startedCountLine([{ status: 'active' }, { status: 'dropped' }, { status: 'active' }], 'in_progress')).toBe('2 players still in, 1 dropped.');
    expect(startedCountLine([{ status: 'active' }, { status: 'active' }], 'in_progress')).toBe('2 players still in.');
    // In the top cut most "active" players are already knocked out.
    expect(startedCountLine([{ status: 'active' }, { status: 'dropped' }, { status: 'active' }], 'top_cut')).toBe(
      '3 players entered, 1 dropped.',
    );
    expect(startedCountLine([{ status: 'active' }], 'top_cut')).toBe('1 player entered.');
  });

  it('says what the drop recorded', () => {
    expect(dropOutcomeLine('Ann', 1, null, null)).toBe('Dropped Ann.');
    expect(dropOutcomeLine('Ann', 2, 'Ben', { player1_game_wins: 0, player2_game_wins: 2, outcome: 'player2_win' })).toBe(
      'Dropped Ann. Ben wins their round 2 match 2–0.',
    );
    expect(dropOutcomeLine('Ann', 1, 'Ben', { player1_game_wins: 2, player2_game_wins: 1, outcome: 'player1_win' })).toBe(
      'Dropped Ann. Ben wins their round 1 match 2–1.',
    );
  });
});

describe('dropErrorMessage', () => {
  it('explains each refusal', () => {
    expect(dropErrorMessage(new ApiError(409, 'PLAYER_NOT_ACTIVE'))).toBe('That player has already been dropped. The list has been refreshed.');
    expect(dropErrorMessage(new ApiError(409, 'TOURNAMENT_NOT_IN_PROGRESS'))).toBe('The tournament is no longer running, so players can’t be dropped.');
    expect(dropErrorMessage(new ApiError(400, 'DROPPER_WON_GAME_REQUIRED'))).toBe(
      'Their match this round isn’t finished yet. Tap Drop again to say whether they had won a game in it.',
    );
    expect(dropErrorMessage(new ApiError(409, 'NO_PLAYER_LEFT_TO_ADVANCE'))).toBe(
      'That player is the only one left who can advance, so dropping them would leave the event without a winner. Close the round to finish the event.',
    );
    expect(dropErrorMessage(new ApiError(403, 'FORBIDDEN'))).toBe('Only the tournament organizer can drop players.');
    expect(dropErrorMessage(new ApiError(404, 'PLAYER_NOT_FOUND'))).toBe('That player is no longer in the tournament. The list has been refreshed.');
    expect(dropErrorMessage(new ApiError(429, 'RATE_LIMITED'))).toBe('Too many changes at once. Wait a minute, then try again.');
    expect(dropErrorMessage(new ApiError(500, 'BOOM'))).toBe('Could not drop the player (BOOM). Please try again.');
    expect(dropErrorMessage(new TypeError('Failed to fetch'))).toBe('Could not reach DuelTrack. Check your connection and try again.');
  });
});
