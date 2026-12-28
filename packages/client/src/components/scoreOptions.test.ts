import { describe, expect, it } from 'vitest';
import { buildScoreOptions, correctedMessage, correctionErrorMessage, scoreOptionFor } from './scoreOptions';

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
    ['REASON_REQUIRED', 'closed'],
  ])('explains %s', (code, text) => {
    expect(correctionErrorMessage(code, 409)).toContain(text);
  });
  it('falls back to the wording used for entering results', () => {
    expect(correctionErrorMessage('X', 429)).toContain('Too many submissions');
  });
});
