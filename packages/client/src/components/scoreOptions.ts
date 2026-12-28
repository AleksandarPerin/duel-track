import type { ResultCorrection, ResultInput } from '@dueltrack/shared';
import { resultErrorMessage } from '../api/resultErrors';

// Every legal final score for a Bo3 match, exactly matching the DB's
// valid_game_total CHECK constraint (results.ts migration) — one option per
// row, so a judge picks the literal score they saw at the table instead of
// an abstract outcome plus a separate "loser's games" count (the two-step
// version read as confusing: a bare "0 games" / "1 game" dropdown never
// stated the winner's own score, or which player it was counting). Labels
// use the actual player names rather than "Player 1"/"Player 2" — a judge
// glancing at a generic label after tapping through a form has no easy way
// to tell which physical player "1" refers to.
export interface ScoreOption {
  key: string;
  label: string;
  input: ResultInput;
}

// A top-cut match needs a winner, so `phase` 'elimination' leaves only wins.
export function buildScoreOptions(player1Name: string, player2Name: string, phase?: string): ScoreOption[] {
  const options: ScoreOption[] = [
    { key: 'p1-2-0', label: `${player1Name} wins 2–0`, input: { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 } },
    { key: 'p1-2-1', label: `${player1Name} wins 2–1`, input: { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 1, games_drawn: 0 } },
    { key: 'p2-2-0', label: `${player2Name} wins 2–0`, input: { outcome: 'player2_win', player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0 } },
    { key: 'p2-2-1', label: `${player2Name} wins 2–1`, input: { outcome: 'player2_win', player1_game_wins: 1, player2_game_wins: 2, games_drawn: 0 } },
    { key: 'draw', label: 'Draw (1–1)', input: { outcome: 'draw', player1_game_wins: 1, player2_game_wins: 1, games_drawn: 1 } },
    { key: 'intentional_draw', label: 'Intentional draw', input: { outcome: 'intentional_draw', player1_game_wins: 0, player2_game_wins: 0, games_drawn: 0 } },
    { key: 'double_loss', label: 'Double loss', input: { outcome: 'double_loss', player1_game_wins: 0, player2_game_wins: 0, games_drawn: 0 } },
  ];
  return phase === 'elimination' ? options.filter((o) => o.input.outcome.endsWith('_win')) : options;
}

export function sameScore(a: ResultInput, b: ResultInput): boolean {
  return (
    a.outcome === b.outcome && a.player1_game_wins === b.player1_game_wins && a.player2_game_wins === b.player2_game_wins
  );
}

export function scoreOptionFor(options: ScoreOption[], result: ResultInput | null | undefined): ScoreOption | undefined {
  if (!result) return undefined;
  return options.find(({ input }) => sameScore(input, result));
}

// The warning when a different score than `entered` is recorded, or null when
// both are the same. Says only what is known: the recorded one may be someone
// else's entry or the organizer's correction of this one.
export function conflictMessage(
  options: ScoreOption[],
  recorded: ResultInput,
  entered: ResultInput | undefined,
  canCorrect: boolean,
): string | null {
  const [theirs, mine] = [scoreOptionFor(options, recorded), scoreOptionFor(options, entered)];
  if (!theirs || !mine || theirs.key === mine.key) return null;
  const next = canCorrect ? 'Check with the players, and correct it if it is wrong.' : 'Check with the players and tell the organizer if it is wrong.';
  return `The recorded result is ${theirs.label}. You entered ${mine.label}. ${next}`;
}

// refreshed: whether the page could re-read the round afterwards.
export function correctedMessage(
  { corrected, recalculated_rounds: rounds }: ResultCorrection,
  refreshed = true,
): string {
  if (!corrected) return 'No change — that is the recorded result.';
  if (rounds.length === 0) return 'Result corrected.';
  const which = rounds.length === 1 ? `round ${rounds[0]}` : `rounds ${rounds[0]} to ${rounds[rounds.length - 1]}`;
  const reload = refreshed ? '' : ' Reload the page to see the latest standings.';
  return `Result corrected. Standings recalculated for ${which}.${reload}`;
}

export function correctionErrorMessage(code: string | undefined, status?: number): string {
  switch (code) {
    case 'RESULT_CHANGED':
      return 'Someone else changed this result in the meantime. Check it before correcting it again.';
    case 'RESULT_LOCKED':
      return 'This result is final: the top cut has started.';
    case 'WINNER_DROPPED':
      return 'That player has dropped, so they can’t win a top-cut match.';
    case 'REASON_REQUIRED':
      return 'The round has been closed, so a reason is needed. Refresh the page and try again.';
    case 'FORBIDDEN':
      return 'You can’t correct this result: once a round is closed only the organizer can, and a judge can’t correct their own match.';
    default:
      return resultErrorMessage(code, status);
  }
}
