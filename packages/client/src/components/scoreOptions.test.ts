import { describe, expect, it } from 'vitest';
import { isPossibleScore } from '@dueltrack/shared';
import { buildScoreOptions, correctedMessage, correctionErrorMessage, scoreOptionFor, conflictMessage } from './scoreOptions';

const options = buildScoreOptions('Ann', 'Ben');

describe('scoreOptionFor', () => {
  it('finds the option matching a stored result, naming the winner', () => {
    expect(scoreOptionFor(options, { outcome: 'player2_win', player1_game_wins: 1, player2_game_wins: 2, games_drawn: 0 })?.label).toBe('Ben wins 2–1');
    expect(scoreOptionFor(options, { outcome: 'double_loss', player1_game_wins: 0, player2_game_wins: 0, games_drawn: 0 })?.label).toBe('Double loss');
  });

  it('gives every option back for its own input', () => {
    for (const o of options) expect(scoreOptionFor(options, o.input)).toBe(o);
  });

  it('is undefined without a result', () => {
    expect(scoreOptionFor(options, null)).toBeUndefined();
  });
});

// MTR 2.1: whoever won the most games at the end of the round wins; equal is
// a draw. MTR 2.4: an unfinished game is drawn, and no new one is started.
describe('scores with a drawn game, or when time ran out', () => {
  const labels = (phase?: string) => buildScoreOptions('Ann', 'Ben', phase).filter((o) => o.lessCommon).map((o) => o.label);
  it('are offered apart from the usual ones', () => {
    expect(labels()).toEqual([
      'Ann wins 1–0', 'Ann wins 1–0–1', 'Ann wins 2–0–1', 'Ann wins 2–1–1',
      'Ben wins 1–0', 'Ben wins 1–0–1', 'Ben wins 2–0–1', 'Ben wins 2–1–1',
      'Draw 1–1 (no third game)', 'Draw 0–0–1',
    ]);
    expect(labels('elimination').some((l) => l.startsWith('Draw'))).toBe(false);
  });
  it('are, with the usual ones, exactly the scores the server accepts', () => {
    const accepted: string[] = [];
    for (const outcome of ['player1_win', 'player2_win', 'draw', 'intentional_draw', 'double_loss'] as const)
      for (const player1_game_wins of [0, 1, 2, 3]) for (const player2_game_wins of [0, 1, 2, 3]) for (const games_drawn of [0, 1, 2]) {
        const score = { outcome, player1_game_wins, player2_game_wins, games_drawn };
        if (isPossibleScore(score)) accepted.push(JSON.stringify(score));
      }
    expect(options.map((o) => JSON.stringify(o.input)).sort()).toEqual(accepted.sort());
  });
  it('are told apart by the drawn game', () => {
    const won = { outcome: 'player1_win' as const, player1_game_wins: 1, player2_game_wins: 0 };
    expect(scoreOptionFor(options, { ...won, games_drawn: 0 })?.label).toBe('Ann wins 1–0');
    expect(scoreOptionFor(options, { ...won, games_drawn: 1 })?.label).toBe('Ann wins 1–0–1');
  });
});

describe('correctedMessage', () => {
  const result = {} as never;
  it('names the rounds whose standings changed', () => {
    expect(correctedMessage({ result, corrected: true, recalculated_rounds: [] })).toBe('Result corrected.');
    expect(correctedMessage({ result, corrected: true, recalculated_rounds: [2] })).toBe('Result corrected. Standings recalculated for round 2.');
    expect(correctedMessage({ result, corrected: true, recalculated_rounds: [1, 2, 3] })).toBe('Result corrected. Standings recalculated for rounds 1 to 3.');
  });
  it('asks for a reload after a failed refresh only when standings changed', () => {
    const closed = { result, corrected: true, recalculated_rounds: [1] };
    expect(correctedMessage(closed, false)).toBe('Result corrected. Standings recalculated for round 1. Reload the page to see the latest standings.');
    expect(correctedMessage({ ...closed, recalculated_rounds: [] }, false)).toBe('Result corrected.');
  });
  it('says so when nothing changed', () => {
    expect(correctedMessage({ result, corrected: false, recalculated_rounds: [] })).toBe('No change — that is the recorded result.');
  });
});

describe('correctionErrorMessage', () => {
  it.each([
    ['RESULT_CHANGED', 'Someone else changed this result'],
    ['RESULT_LOCKED', 'top cut has started'],
    ['WINNER_DROPPED', 'has dropped'],
    ['FORBIDDEN', 'only the organizer'],
    ['FORBIDDEN', 'no longer a judge'],
    ['REASON_REQUIRED', 'closed'],
  ])('explains %s', (code, text) => {
    expect(correctionErrorMessage(code, 409)).toContain(text);
  });
  it('falls back to the wording used for entering results', () => {
    expect(correctionErrorMessage('X', 429)).toContain('Too many submissions');
  });
});

describe('conflictMessage', () => {
  const options = buildScoreOptions('Ann', 'Ben');
  const score = (key: string) => options.find((o) => o.key === key)!.input;

  it('names both scores when they differ, and who can fix it', () => {
    expect(conflictMessage(options, score('p1-2-0'), score('p2-2-1'), true)).toBe(
      'The recorded result is Ann wins 2–0. You entered Ben wins 2–1. Check with the players, and correct it if it is wrong.',
    );
    expect(conflictMessage(options, score('p1-2-0'), score('p1-2-1'), false)).toContain('tell the organizer');
  });

  it('says nothing for the same score, or when nothing was entered here', () => {
    expect(conflictMessage(options, score('draw'), score('draw'), true)).toBeNull();
    expect(conflictMessage(options, score('draw'), undefined, true)).toBeNull();
  });
});
