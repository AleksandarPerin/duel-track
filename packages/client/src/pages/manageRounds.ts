import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';
import { ROUNDS_MAX, ROUNDS_MIN, roundPlan, type TopCut } from './createTournament';

// "5 Swiss rounds, then a Top 8" / "3 Swiss rounds, no top cut".
export function roundsSummary(totalRounds: number, topCut: number): string {
  return `${totalRounds} Swiss rounds, ${topCut === 0 ? 'no top cut' : `then a Top ${topCut}`}`;
}

export interface RoundsSuggestion {
  totalRounds: number;
  topCut: TopCut;
  // The tournament is already set up this way.
  matches: boolean;
  note: string;
}

// The MTR Appendix E suggestion (via roundPlan) for the players actually
// entered, compared with the tournament's current settings. null below 5
// players, where Appendix E has no row.
export function roundsSuggestion(
  playerCount: number,
  current: { totalRounds: number; topCut: number },
): RoundsSuggestion | null {
  const plan = roundPlan(playerCount);
  if (!plan) return null;
  return {
    totalRounds: plan.totalRounds,
    topCut: plan.topCut,
    matches: plan.totalRounds === current.totalRounds && plan.topCut === current.topCut,
    note: plan.note,
  };
}

export const ROUNDS_LOCKED_MESSAGE = 'The tournament has started, so its rounds and top cut can no longer change.';
// A save refused because the tournament started meanwhile.
export const ROUNDS_NOT_SAVED_MESSAGE = 'Not saved: the tournament has started, so its rounds and top cut can no longer change.';

// Error shapes: tournament.routes.ts handleServiceError, UpdateTournamentSchema.
export function roundsErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Could not reach DuelTrack. Check your connection and try again.';
  if (err.status === 429) return 'Too many changes at once. Wait a minute, then try again.';
  switch (err.code) {
    case 'VALIDATION_ERROR': {
      const fieldErrors = (err.details as { fieldErrors?: Record<string, unknown[] | undefined> } | undefined)?.fieldErrors ?? {};
      const messages: string[] = [];
      if (fieldErrors.total_rounds?.length) messages.push(`Swiss rounds must be a whole number from ${ROUNDS_MIN} to ${ROUNDS_MAX}.`);
      if (fieldErrors.top_cut?.length) messages.push('Choose a top cut: none, Top 2, Top 4 or Top 8.');
      if (messages.length) return messages.join(' ');
      break;
    }
    case 'TOURNAMENT_NOT_EDITABLE':
      return ROUNDS_LOCKED_MESSAGE;
    case 'FORBIDDEN':
      return 'Only the tournament organizer can change the rounds and top cut.';
    case 'TOURNAMENT_NOT_FOUND':
      return 'This tournament no longer exists.';
  }
  return commonErrorMessage(err, 'Could not save the rounds. Please try again.');
}
