import type { ResultCorrection, ResultCorrectionInput, ResultInput, Result } from '@dueltrack/shared';
import { apiRequest } from './client';

export function submitResult(
  tournamentId: string,
  pairingId: string,
  body: ResultInput,
): Promise<Result> {
  // skipAuthRedirect: the form parks the result in the offline queue on a
  // 401 before redirecting, rather than losing what the judge just entered.
  return apiRequest<Result>(`/tournaments/${tournamentId}/pairings/${pairingId}/result`, {
    method: 'POST',
    body,
    skipAuthRedirect: true,
  });
}

// Online only, unlike submitResult: a correction replaces what the caller
// sees now, so sending it later from the offline queue could undo a newer one.
export function correctResult(
  tournamentId: string,
  pairingId: string,
  body: ResultCorrectionInput,
): Promise<ResultCorrection> {
  return apiRequest<ResultCorrection>(`/tournaments/${tournamentId}/pairings/${pairingId}/result`, {
    method: 'PATCH',
    body,
  });
}
