import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';

// The player's unfinished match in the active round, if any: the drop must
// then say whether they had won a game in it (MTR 2.5: 2-1, else 2-0).
export function openMatchFor(
  data: {
    round: { status: string };
    pairings: { id: string; player1_id: string; player2_id?: string; is_bye: boolean; has_result?: boolean }[];
  },
  playerId: string,
): { pairingId: string; opponentId: string } | null {
  if (data.round.status !== 'active') return null;
  const p = data.pairings.find(
    (x) => !x.is_bye && !x.has_result && (x.player1_id === playerId || x.player2_id === playerId),
  );
  if (!p || !p.player2_id) return null;
  return { pairingId: p.id, opponentId: p.player1_id === playerId ? p.player2_id : p.player1_id };
}

// The organizer, while the tournament runs (dropPlayer refuses otherwise).
// A device with no known user id gets the control and the server decides.
export function canDropPlayers(tournament: { status: string; organizer_id: string }, sessionUserId: string | null): boolean {
  if (tournament.status !== 'in_progress' && tournament.status !== 'top_cut') return false;
  return sessionUserId === null || sessionUserId === tournament.organizer_id;
}

export function droppedLabel(dropRound: number | undefined | null): string {
  return dropRound ? `Dropped in round ${dropRound}` : 'Dropped';
}

// In the top cut most players still marked active are knocked out, so it
// counts entries rather than claiming they are "still in".
export function startedCountLine(players: { status: string }[], status: string): string {
  const out = players.filter((p) => p.status !== 'active').length;
  const count = status === 'top_cut' ? players.length : players.length - out;
  const lead = `${count === 1 ? '1 player' : `${count} players`} ${status === 'top_cut' ? 'entered' : 'still in'}`;
  return out > 0 ? `${lead}, ${out} dropped.` : `${lead}.`;
}

export function dropOutcomeLine(
  name: string,
  round: number,
  opponentName: string | null,
  auto: { player1_game_wins: number; player2_game_wins: number; outcome: string } | null,
): string {
  if (!auto || !opponentName) return `Dropped ${name}.`;
  const opponentGames = auto.outcome === 'player1_win' ? auto.player1_game_wins : auto.player2_game_wins;
  const dropperGames = auto.outcome === 'player1_win' ? auto.player2_game_wins : auto.player1_game_wins;
  return `Dropped ${name}. ${opponentName} wins their round ${round} match ${opponentGames}–${dropperGames}.`;
}

// Error shapes: tournament.routes.ts handleServiceError, DropPlayerSchema.
export function dropErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Could not reach DuelTrack. Check your connection and try again.';
  if (err.status === 429) return 'Too many changes at once. Wait a minute, then try again.';
  switch (err.code) {
    case 'PLAYER_NOT_ACTIVE':
      return 'That player has already been dropped. The list has been refreshed.';
    case 'PLAYER_NOT_FOUND':
      return 'That player is no longer in the tournament. The list has been refreshed.';
    case 'TOURNAMENT_NOT_IN_PROGRESS':
      return 'The tournament is no longer running, so players can’t be dropped.';
    case 'DROPPER_WON_GAME_REQUIRED':
      return 'Their match this round isn’t finished yet. Tap Drop again to say whether they had won a game in it.';
    case 'NO_PLAYER_LEFT_TO_ADVANCE':
      return 'That player is the only one left who can advance, so dropping them would leave the event without a winner. Close the round to finish the event.';
    case 'FORBIDDEN':
      return 'Only the tournament organizer can drop players.';
  }
  return commonErrorMessage(err, 'Could not drop the player. Please try again.');
}
