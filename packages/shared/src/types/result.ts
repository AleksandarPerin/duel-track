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
