import { describe, expect, it } from 'vitest';
import { closeRoundQuestion } from './closeRoundQuestion';

describe('closeRoundQuestion', () => {
  it('says a Swiss result can still be corrected, unless the top cut starts', () => {
    expect(closeRoundQuestion(2, 'swiss', false)).toContain('You can still correct a result later');
    expect(closeRoundQuestion(3, 'swiss', true)).toContain('All Swiss results become final');
    expect(closeRoundQuestion(3, 'swiss', true)).not.toContain('correct a result later');
  });
  it('promises no standings in the bracket', () => {
    expect(closeRoundQuestion(4, 'elimination', false)).toMatch(/results become final/);
    expect(closeRoundQuestion(4, 'elimination', false)).not.toMatch(/standings/i);
  });
});
