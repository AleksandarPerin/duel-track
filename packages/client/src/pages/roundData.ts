import type { Standing, TournamentPlayerView } from '@dueltrack/shared';
import { getPlayers } from '../api/tournaments';
import { getStandings } from '../api/standings';
import { ApiError } from '../api/client';
import { getCachedPlayers, getCachedStandings, setCachedPlayers, setCachedStandings } from '../offline/standingsCache';

export interface CacheFallback<T> {
  data: T;
  fromCache: boolean;
  fetchedAt?: number;
  failed?: true; // neither the network nor the cache had it
}

// Always tries the network first; falls back to the IndexedDB cache only on a
// genuine failure (thrown error, or we already know we're offline) — never
// blends live and cached data silently, so RoundPage can show a banner
// whenever fromCache is true.
export async function loadPlayersWithFallback(tournamentId: string): Promise<CacheFallback<TournamentPlayerView[]>> {
  // What to report without a cached copy: the server's own refusal if there
  // was one, so that "no access" isn't taken for "no connection".
  let failure = new ApiError(0, 'PLAYERS_UNAVAILABLE');
  if (navigator.onLine) {
    try {
      const data = await getPlayers(tournamentId);
      await setCachedPlayers(tournamentId, data);
      return { data, fromCache: false };
    } catch (err) {
      if (err instanceof ApiError) failure = err;
      // fall through to cache below
    }
  }
  const cached = await getCachedPlayers(tournamentId);
  if (cached) return { data: cached.data, fromCache: true, fetchedAt: cached.fetchedAt };
  throw failure;
}

export async function loadStandingsWithFallback(
  tournamentId: string,
  roundNum: number,
): Promise<CacheFallback<Standing[]>> {
  if (navigator.onLine) {
    try {
      const data = await getStandings(tournamentId, roundNum);
      await setCachedStandings(tournamentId, roundNum, data);
      return { data, fromCache: false };
    } catch (err) {
      // STANDINGS_NOT_FOUND is the normal state for a round that hasn't
      // closed yet — a real empty state, not a failure to fall back from.
      if (err instanceof ApiError && err.status === 404) return { data: [], fromCache: false };
      // any other failure (network error, 5xx) falls through to cache below
    }
  }
  const cached = await getCachedStandings(tournamentId, roundNum);
  if (cached) return { data: cached.data, fromCache: true, fetchedAt: cached.fetchedAt };
  return { data: [], fromCache: false, failed: true };
}

function formatRelativeTime(fetchedAt: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - fetchedAt) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes === 1) return '1 minute ago';
  return `${minutes} minutes ago`;
}

// The banner naming what on the page came from the cache; null when all live.
export function cacheBannerText(
  players: CacheFallback<unknown> | null,
  standings: CacheFallback<unknown>,
): string | null {
  const part = (name: string, loaded: CacheFallback<unknown> | null) =>
    loaded?.fromCache && loaded.fetchedAt != null ? `${name} (${formatRelativeTime(loaded.fetchedAt)})` : null;
  const parts = [part('players', players), part('standings', standings)].filter((v): v is string => v !== null);
  return parts.length > 0 ? `Showing cached ${parts.join(' and ')} — offline` : null;
}
