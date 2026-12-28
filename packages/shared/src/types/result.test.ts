import { describe, expect, it } from 'vitest';
import { isPossibleScore, type ResultOutcome } from './result';

const possible = (outcome: ResultOutcome, player1_game_wins: number, player2_game_wins: number, games_drawn: number) =>
  isPossibleScore({ outcome, player1_game_wins, player2_game_wins, games_drawn });

// MTR 2.1 (blogs.magicjudges.org/rules/mtr2-1/, read 2026-12-28): "If the
// round ends before a player has won the required number of games, the winner
// of the match is the player who has won the most games at that point. If both
// players have equal game wins, the match is a draw." MTR 2.4: an unfinished
// game "is considered a draw".
describe('isPossibleScore', () => {
  it.each([[2, 0, 0], [2, 1, 0], [2, 0, 1], [2, 1, 1], [1, 0, 0], [1, 0, 1]])('%i-%i-%i is a win for the player with more games', (won, lost, drawn) => {
    expect(possible('player1_win', won, lost, drawn)).toBe(true);
    expect(possible('player2_win', lost, won, drawn)).toBe(true);
    expect(possible('player2_win', won, lost, drawn)).toBe(false);
    expect(possible('player1_win', lost, won, drawn)).toBe(false);
    expect(possible('draw', won, lost, drawn)).toBe(false);
  });

  it('is a draw with equal wins, if a game was played', () => {
    for (const [won, drawn] of [[1, 1], [1, 0], [0, 1]] as const) expect(possible('draw', won, won, drawn)).toBe(true);
    expect(possible('draw', 0, 0, 0)).toBe(false);
    expect(possible('draw', 2, 2, 0)).toBe(false); // over after two wins
    expect(possible('player1_win', 1, 1, 1)).toBe(false);
  });

  it('has no games in an intentional draw or a double loss', () => {
    for (const outcome of ['intentional_draw', 'double_loss'] as const) {
      expect(possible(outcome, 0, 0, 0)).toBe(true);
      expect(possible(outcome, 1, 0, 0)).toBe(false);
      expect(possible(outcome, 0, 1, 0)).toBe(false);
      expect(possible(outcome, 0, 0, 1)).toBe(false);
    }
  });

  it('counts whole games: two wins each at most, and one drawn game (product decision)', () => {
    for (const [p1, p2, drawn] of [[3, 0, 0], [2, 0, 2], [2, -1, 0], [1.5, 0, 0], [2, 0, 0.5]] as const) {
      expect(possible('player1_win', p1, p2, drawn)).toBe(false);
    }
  });
});
