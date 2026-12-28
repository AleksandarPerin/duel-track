import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';

const MESSAGES: Record<string, string> = {
  WRONG_PASSWORD: 'That isn’t your password. Your account was not deleted.',
  RUNNING_TOURNAMENT: 'You run a tournament that is still going. Finish it first, then delete your account.',
  UNFINISHED_MATCH:
    'You are still in a match. Once its result is entered, or the organizer has dropped you, you can delete your account.',
};

export function deleteAccountErrorMessage(err: unknown): string {
  return (err instanceof ApiError && MESSAGES[err.code]) || commonErrorMessage(err);
}

export const unsentMessage = (count: number) =>
  `This phone still has ${count === 1 ? '1 result' : `${count} results`} to send. Connect to the internet and wait a moment, then try again.`;
