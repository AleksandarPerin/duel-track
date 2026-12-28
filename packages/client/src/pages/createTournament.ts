import { MAX_PLAYERS, recommendedRounds } from '@dueltrack/shared';
import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';

// Limits mirror the server's CreateTournamentSchema (tournament.schemas.ts).
export const NAME_MAX = 200;
export const VENUE_MAX = 200;
export const ROUNDS_MIN = 3;
export const ROUNDS_MAX = 10;
export const TOP_CUTS = [0, 2, 4, 8] as const;
export type TopCut = (typeof TOP_CUTS)[number];
export const TOP_CUT_LABELS: Record<TopCut, string> = { 0: 'No cut', 2: 'Top 2', 4: 'Top 4', 8: 'Top 8' };

export interface RoundPlan {
  totalRounds: number;
  topCut: TopCut;
  // false: the MTR recommends something DuelTrack can't run (single
  // elimination for 5–8 players), so this is DuelTrack's nearest choice.
  followsMtr: boolean;
  note: string;
}

// Suggested Swiss rounds and top cut for the expected number of players,
// from MTR Appendix E (recommendedRounds). null when there is nothing to
// suggest (blank, fractional or out-of-range player count).
export function roundPlan(players: number, { boosterDraftTop8 = false }: { boosterDraftTop8?: boolean } = {}): RoundPlan | null {
  if (!Number.isInteger(players) || players < 5 || players > MAX_PLAYERS) return null;
  const rec = recommendedRounds(players, { boosterDraftTop8 });
  if (rec.swissRounds === 0) {
    return {
      totalRounds: ROUNDS_MIN,
      topCut: 0,
      followsMtr: false,
      note:
        'For 5–8 players the MTR recommends 3 rounds of single elimination. DuelTrack runs Swiss, ' +
        'so this suggests 3 Swiss rounds and no cut; a tournament needs 8 players to start.',
    };
  }
  const topCut: TopCut = rec.playoff === 'top-4' ? 4 : 8;
  const band = players <= 16 ? (boosterDraftTop8 ? '9–16 players with a booster-draft Top 8' : '9–16 players') : `${bandFor(players)} players`;
  return {
    totalRounds: rec.swissRounds,
    topCut,
    followsMtr: true,
    note: `MTR recommendation for ${band}: ${rec.swissRounds} Swiss rounds, then a Top ${topCut}.`,
  };
}

// Player-count bands of MTR Appendix E above 16 players.
const BANDS: Array<[number, number | null]> = [[17, 32], [33, 64], [65, 128], [129, 226], [227, 409], [410, null]];
function bandFor(players: number): string {
  const [min, max] = BANDS.find(([lo, hi]) => players >= lo && (hi === null || players <= hi))!;
  return max === null ? `${min}+` : `${min}–${max}`;
}

// The datetime-local field holds local wall-clock time with no zone; the
// API wants an ISO time with an offset.
export function scheduledAtIso(local: string): string | undefined {
  if (!local) return undefined;
  const when = new Date(local);
  return Number.isNaN(when.getTime()) ? undefined : when.toISOString();
}

// In form order, so several problems read top to bottom.
const FIELD_MESSAGES: Array<[string, string]> = [
  ['name', `Enter a tournament name (up to ${NAME_MAX} characters).`],
  ['format', 'Choose a format.'],
  ['rel_level', 'Choose a REL.'],
  ['venue', `Venue can be up to ${VENUE_MAX} characters.`],
  ['scheduled_at', 'Enter a valid date and time, or leave it empty.'],
  ['total_rounds', `Swiss rounds must be a whole number from ${ROUNDS_MIN} to ${ROUNDS_MAX}.`],
  ['top_cut', 'Choose a top cut: none, Top 2, Top 4 or Top 8.'],
];

export function createTournamentErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Could not reach DuelTrack. Check your connection and try again.';
  if (err.status === 429) return 'Too many tournaments created just now. Wait a minute, then try again.';
  if (err.code === 'VALIDATION_ERROR') {
    const fieldErrors = (err.details as { fieldErrors?: Record<string, unknown[] | undefined> } | undefined)?.fieldErrors ?? {};
    const messages = FIELD_MESSAGES.filter(([field]) => fieldErrors[field]?.length).map(([, message]) => message);
    if (messages.length) return messages.join(' ');
  }
  return commonErrorMessage(err, 'Could not create the tournament. Please try again.');
}
