import type { RELLevel, Tournament, TournamentFormat, TournamentPlayerView } from '@dueltrack/shared';
import { apiRequest } from './client';

export function getPlayers(tournamentId: string): Promise<TournamentPlayerView[]> {
  return apiRequest<TournamentPlayerView[]>(`/tournaments/${tournamentId}/players`);
}

export function getTournament(tournamentId: string): Promise<Tournament> {
  return apiRequest<Tournament>(`/tournaments/${tournamentId}`);
}

export interface CreateTournamentInput {
  name: string;
  format: TournamentFormat;
  rel_level: RELLevel;
  venue?: string;
  scheduled_at?: string;
  total_rounds: number;
  top_cut: 0 | 2 | 4 | 8;
}

export function createTournament(input: CreateTournamentInput): Promise<Tournament> {
  return apiRequest<Tournament>('/tournaments', { method: 'POST', body: input });
}
