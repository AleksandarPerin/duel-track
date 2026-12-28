import { describe, expect, it } from 'vitest';
import { cacheBannerText } from './roundData';

const live = { data: [], fromCache: false };
const cached = (minutes: number) => ({ data: [], fromCache: true, fetchedAt: Date.now() - minutes * 60_000 });

describe('cacheBannerText', () => {
  it('names only what came from the cache, and how old it is', () => {
    expect(cacheBannerText(live, live)).toBeNull();
    expect(cacheBannerText(null, live)).toBeNull();
    expect(cacheBannerText(live, cached(0))).toBe('Showing cached standings (just now) — offline');
    expect(cacheBannerText(cached(1), cached(5))).toBe('Showing cached players (1 minute ago) and standings (5 minutes ago) — offline');
  });
});
