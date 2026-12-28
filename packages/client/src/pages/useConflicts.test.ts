import { describe, expect, it } from 'vitest';
import { without } from './useConflicts';

describe('without', () => {
  it('removes an entry in a copy', () => {
    const before = new Map([['a', 1], ['b', 2]]);
    expect([...without(before, 'a')]).toEqual([['b', 2]]);
    expect(before.size).toBe(2);
  });

  // React skips the render for an unchanged state. A new map each time made
  // the effect that settles queued conflicts trigger itself without end.
  it('returns the same map when there is nothing to remove', () => {
    const before = new Map([['b', 2]]);
    expect(without(before, 'a')).toBe(before);
  });
});
