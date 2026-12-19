import { describe, expect, it } from 'vitest';
import { formatPercent } from './format';

describe('formatPercent', () => {
  it('shows a stored fraction (pg NUMERIC arrives as a string) as a percentage', () => {
    expect(formatPercent('0.3300')).toBe('33.00%');
    expect(formatPercent(0.6667)).toBe('66.67%');
    expect(formatPercent(1)).toBe('100.00%');
  });

  it('shows a dash when there is no value', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined)).toBe('—');
  });
});
