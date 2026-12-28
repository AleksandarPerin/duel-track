import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';

// Error codes: judge.routes.ts.
export function judgeErrorMessage(err: unknown): string {
  switch (err instanceof ApiError ? err.code : null) {
    case 'USER_NOT_FOUND':
      return 'No confirmed account uses this email. Ask the judge to create a DuelTrack account and open the link we email them, then add them here.';
    case 'JUDGE_ALREADY_ASSIGNED':
      return 'This person is already a judge here.';
    case 'JUDGE_HAS_PENDING_REGISTRATION':
      return 'This person signed up to play and is waiting for your approval. Approve or reject that first.';
    case 'INVALID_JUDGE':
      return 'The organizer and the players can’t also be a judge of the same tournament.';
    case 'TOO_MANY_JUDGE_LOOKUPS':
      return 'You’ve tried many addresses. Try again in an hour.';
    case 'VALIDATION_ERROR':
      return 'Enter a valid email address.';
    case 'JUDGE_NOT_FOUND':
      return 'That person is no longer a judge here.';
    case 'FORBIDDEN':
      return 'Only the tournament organizer can change the judges.';
    default:
      return commonErrorMessage(err);
  }
}
