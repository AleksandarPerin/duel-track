import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { getPlayers } from '../api/tournaments';
import { cacheBannerText, loadPlayersWithFallback } from './roundData';

vi.mock('../api/tournaments', () => ({ getPlayers: vi.fn() }));
vi.mock('../offline/standingsCache', () => ({ getCachedPlayers: async () => undefined, setCachedPlayers: async () => {} }));

describe('loadPlayersWithFallback without a cached copy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [new ApiError(403, 'FORBIDDEN'), 403],
    [new ApiError(500, 'INTERNAL_ERROR'), 500],
    [new TypeError('Failed to fetch'), 0], // no answer at all
  ])('reports %s with status %i', async (err, status) => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.mocked(getPlayers).mockRejectedValueOnce(err);
    await expect(loadPlayersWithFallback('t1')).rejects.toMatchObject({ status });
  });
});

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
