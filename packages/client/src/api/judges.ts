import type { TournamentJudgeView } from '@dueltrack/shared';
import { apiRequest } from './client';

export function listJudges(tournamentId: string): Promise<TournamentJudgeView[]> {
  return apiRequest(`/tournaments/${tournamentId}/judges`);
}

export function addJudge(tournamentId: string, email: string): Promise<TournamentJudgeView> {
  return apiRequest(`/tournaments/${tournamentId}/judges`, { method: 'POST', body: { email } });
}

export function removeJudge(tournamentId: string, userId: string): Promise<void> {
  return apiRequest(`/tournaments/${tournamentId}/judges/${userId}`, { method: 'DELETE' });
}
