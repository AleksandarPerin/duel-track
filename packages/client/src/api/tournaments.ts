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

export function addGuestPlayer(tournamentId: string, name: string, email?: string): Promise<TournamentPlayerView> {
  return apiRequest<TournamentPlayerView>(`/tournaments/${tournamentId}/players`, {
    method: 'POST',
    body: { type: 'guest', guest_name: name, ...(email ? { guest_email: email } : {}) },
  });
}

export function removePlayer(tournamentId: string, playerId: string): Promise<void> {
  return apiRequest<void>(`/tournaments/${tournamentId}/players/${playerId}`, { method: 'DELETE' });
}

// For a player without an account who asks for it; the results stay.
export function deleteGuestName(tournamentId: string, playerId: string): Promise<void> {
  return apiRequest<void>(`/tournaments/${tournamentId}/players/${playerId}/guest`, { method: 'DELETE' });
}

export function openRegistration(tournamentId: string): Promise<Tournament> {
  return apiRequest<Tournament>(`/tournaments/${tournamentId}/registration/open`, { method: 'POST' });
}

// Before the start only (the server answers 409 TOURNAMENT_NOT_EDITABLE after).
export function updateRounds(
  tournamentId: string,
  input: { total_rounds: number; top_cut: 0 | 2 | 4 | 8 },
): Promise<Tournament> {
  return apiRequest<Tournament>(`/tournaments/${tournamentId}`, {
    method: 'PATCH',
    body: { total_rounds: input.total_rounds, top_cut: input.top_cut },
  });
}

export interface DropPlayerResponse {
  player_id: string;
  drop_round: number;
  auto_result: {
    pairing_id: string;
    outcome: string;
    opponent_id: string;
    player1_game_wins: number;
    player2_game_wins: number;
  } | null;
}

// dropperWonGame: required by the server when the player's match this round
// is unfinished (MTR 2.5: recorded 2-1 if they had won a game, else 2-0).
export function dropPlayer(tournamentId: string, playerId: string, dropperWonGame?: boolean): Promise<DropPlayerResponse> {
  return apiRequest<DropPlayerResponse>(`/tournaments/${tournamentId}/players/${playerId}/drop`, {
    method: 'PATCH',
    body: dropperWonGame === undefined ? {} : { dropper_won_game: dropperWonGame },
  });
}
