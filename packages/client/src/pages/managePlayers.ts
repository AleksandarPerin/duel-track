import { MIN_PLAYERS } from '@dueltrack/shared';
import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';

// Mirrors the server's AddPlayerSchema guest_name limit.
export const PLAYER_NAME_MAX = 100;

// "N players. M more needed to start." — the server refuses to start with
// fewer than MIN_PLAYERS active players (INSUFFICIENT_PLAYERS).
export function playerCountLine(count: number): string {
  if (count === 0) return `No players yet. ${MIN_PLAYERS} are needed to start.`;
  const players = count === 1 ? '1 player' : `${count} players`;
  return count >= MIN_PLAYERS ? `${players}. Ready to start.` : `${players}. ${MIN_PLAYERS - count} more needed to start.`;
}

export const STARTED_MESSAGE = 'The tournament has started, so players can no longer be added or removed here.';
const FINISHED_MESSAGE = 'The tournament has finished, so the player list can no longer change.';

// Why the list can't be changed here, for a tournament past registration.
export function lockedMessage(status: 'in_progress' | 'top_cut' | 'completed' | 'archived'): string {
  return status === 'completed' || status === 'archived' ? FINISHED_MESSAGE : STARTED_MESSAGE;
}

// Error shapes: tournament.routes.ts handleServiceError, AddPlayerSchema.
export function playersErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Could not reach DuelTrack. Check your connection and try again.';
  if (err.status === 429) return 'Too many changes at once. Wait a minute, then try again.';
  switch (err.code) {
    case 'VALIDATION_ERROR': {
      const fieldErrors = (err.details as { fieldErrors?: Record<string, unknown[] | undefined> } | undefined)?.fieldErrors ?? {};
      const messages: string[] = [];
      if (fieldErrors.guest_name?.length) messages.push(`Enter the player’s name (up to ${PLAYER_NAME_MAX} characters).`);
      if (fieldErrors.guest_email?.length) messages.push('Enter a valid email address, or leave it empty.');
      if (messages.length) return messages.join(' ');
      break;
    }
    case 'TOURNAMENT_NOT_EDITABLE':
      return STARTED_MESSAGE;
    case 'FORBIDDEN':
      return 'Only the tournament organizer can change the player list.';
    case 'PLAYER_NOT_FOUND':
      return 'That player is no longer in the tournament. The list has been refreshed.';
    case 'TOURNAMENT_NOT_FOUND':
      return 'This tournament no longer exists.';
  }
  return commonErrorMessage(err, 'Something went wrong. Please try again.');
}

// Who may change the list, and what to say when they can't. A device with no
// known user id (storage cleared or blocked) gets the controls and the
// server decides.
export function playerListAccess(
  tournament: { status: string; organizer_id: string },
  sessionUserId: string | null,
): { editable: boolean; note: string | null } {
  if (tournament.status !== 'draft' && tournament.status !== 'registration') {
    return { editable: false, note: lockedMessage(tournament.status as Parameters<typeof lockedMessage>[0]) };
  }
  if (sessionUserId !== null && sessionUserId !== tournament.organizer_id) {
    return { editable: false, note: 'Only the tournament organizer can change the player list.' };
  }
  return { editable: true, note: null };
}
