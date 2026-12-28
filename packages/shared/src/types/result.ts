export type ResultOutcome =
  | 'player1_win'
  | 'player2_win'
  | 'draw'
  | 'intentional_draw'
  | 'double_loss';

export interface Result {
  id: string;
  pairing_id: string;
  player1_game_wins: number;
  player2_game_wins: number;
  games_drawn: number;
  outcome: ResultOutcome;
  entered_by: string;
  entered_at: string;
}

export interface ResultInput {
  player1_game_wins: number;
  player2_game_wins: number;
  games_drawn: number;
  outcome: ResultOutcome;
}

export interface ResultCorrectionInput extends ResultInput {
  // Required once the round is closed (PRD RES-02).
  reason?: string;
  // The result the caller saw; if it has changed since, the correction is refused.
  expected?: ResultInput;
}

export interface ResultCorrection {
  result: Result;
  corrected: boolean; // false: the stored result was already this one
  recalculated_rounds: number[]; // Swiss rounds whose standings were rewritten
}

// The final scores of a best-of-three match, by MTR 2.1 and 2.4: whoever won
// more games wins the match, equal wins are a draw, and an unfinished game is
// a drawn one. At most one drawn game is supported (product decision, PRD
// decision log). The database checks the same rule (valid_game_total).
export function isPossibleScore({ outcome, player1_game_wins: p1, player2_game_wins: p2, games_drawn }: ResultInput): boolean {
  const wholeUpTo = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  if (!wholeUpTo(p1, 2) || !wholeUpTo(p2, 2) || !wholeUpTo(games_drawn, 1)) return false;
  if (outcome === 'player1_win') return p1 > p2;
  if (outcome === 'player2_win') return p2 > p1;
  if (outcome === 'draw') return p1 === p2 && p1 < 2 && p1 + games_drawn > 0;
  return p1 === 0 && p2 === 0 && games_drawn === 0; // intentional draw, double loss
}
