import type { AuditLogView } from '@dueltrack/shared';

// detail is free-form JSONB written per action (see each route's safeAudit
// call on the server) — read fields defensively, since older rows or a
// future payload change must still render as *something* readable.
function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function withWarning(text: string, detail: Record<string, unknown>): string {
  const warning = str(detail.warning);
  return warning ? `${text} (warning: ${warning})` : text;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// Column names as an organizer would say them; anything unrecognised is
// shown as-is rather than dropped.
const SETTING_LABELS: Record<string, string> = {
  name: 'name',
  venue: 'venue',
  scheduled_at: 'start time',
  total_rounds: 'Swiss rounds',
  top_cut: 'top cut',
};

function describeOutcome(result: Record<string, unknown>, p1: string, p2: string): string {
  const p1Wins = num(result.player1_game_wins) ?? 0;
  const p2Wins = num(result.player2_game_wins) ?? 0;
  const drawn = num(result.games_drawn) ?? 0;
  // Winner's games first; a drawn game is a third number (2–1–1), as written
  // on a match slip — without it a 1–1–1 draw would read as 1–1.
  const score = (a: number, b: number) => (drawn > 0 ? `${a}–${b}–${drawn}` : `${a}–${b}`);

  switch (result.outcome) {
    case 'player1_win':
      return `${p1} won ${score(p1Wins, p2Wins)}`;
    case 'player2_win':
      return `${p2} won ${score(p2Wins, p1Wins)}`;
    case 'draw':
      return `draw ${score(p1Wins, p2Wins)}`;
    case 'intentional_draw':
      return 'intentional draw';
    case 'double_loss':
      return 'double loss';
    default:
      return str(result.outcome) ?? 'unknown outcome';
  }
}

function describeResult({ action, detail, context }: AuditLogView): string {
  const p1 = context.player1_name ?? 'Player 1';
  const p2 = context.player2_name ?? 'Player 2';
  const where =
    context.round_number != null && context.table_number != null
      ? ` for Round ${context.round_number}, Table ${context.table_number}`
      : '';
  const match = `${where}: ${p1} vs ${p2}`;
  if (action !== 'result.corrected') return `Entered result${match} — ${describeOutcome(detail, p1, p2)}`;

  const outcomeOf = (v: unknown) =>
    describeOutcome(v && typeof v === 'object' ? (v as Record<string, unknown>) : {}, p1, p2);
  const reason = str(detail.reason);
  return `Corrected result${match} — was ${outcomeOf(detail.previous)}, now ${outcomeOf(detail.corrected)}${
    reason ? ` — reason: "${reason}"` : ''
  }`;
}

// detail.forced_results is a count; forced_breakdown (written since it was
// added) says how they were settled. Older entries only have the count.
function describeForcedResults(detail: Record<string, unknown>): string | null {
  const forced = num(detail.forced_results) ?? 0;
  if (forced === 0) return null;
  const matches = plural(forced, 'unfinished match', 'unfinished matches');

  const breakdown = detail.forced_breakdown;
  if (!breakdown || typeof breakdown !== 'object') return `${matches} given forced results`;
  const { double_losses, losses_for } = breakdown as Record<string, unknown>;
  const doubleLosses = num(double_losses) ?? 0;
  const lossNames = Array.isArray(losses_for) ? losses_for.filter((n): n is string => typeof n === 'string') : [];
  const parts = [
    doubleLosses > 0 ? plural(doubleLosses, 'double loss', 'double losses') : null,
    lossNames.length > 0 ? `${lossNames.length === 1 ? 'a loss' : 'losses'} for ${lossNames.join(', ')}` : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? `${matches} settled as ${parts.join(' and ')}` : `${matches} given forced results`;
}

export function describeAuditEntry(entry: AuditLogView): string {
  const { detail, context } = entry;
  const player = context.player_name;
  const user = context.user_name;

  switch (entry.action) {
    case 'tournament.created': {
      const name = str(detail.name);
      return name ? `Created the tournament "${name}"` : 'Created the tournament';
    }
    case 'tournament.updated': {
      const fields = Object.keys(detail).map((k) => {
        const label = SETTING_LABELS[k] ?? k;
        // Rounds and cut are small numbers worth showing; the rest are only named.
        const value = num(detail[k]);
        if (value === null) return label;
        if (k === 'total_rounds') return `${label} (now ${value})`;
        if (k === 'top_cut') return `${label} (now ${value === 0 ? 'none' : `Top ${value}`})`;
        return label;
      });
      return fields.length > 0 ? `Updated tournament settings: ${fields.join(', ')}` : 'Updated tournament settings';
    }
    case 'tournament.registration_opened':
      return 'Opened registration';
    case 'tournament.started':
      return withWarning(`Started the tournament and paired Round ${num(detail.round_number) ?? 1}`, detail);
    case 'round.completed':
      if (detail.tournament_completed === true) {
        return `Closed the final round (Round ${num(detail.final_round) ?? '?'}) — tournament completed`;
      }
      return withWarning(`Closed the previous round and paired Round ${num(detail.round_number) ?? '?'}`, detail);
    case 'round.force_advanced': {
      const reason = str(detail.reason);
      const base =
        detail.tournament_completed === true
          ? `Force-closed the final round (Round ${num(detail.final_round) ?? '?'})`
          : `Force-advanced to Round ${num(detail.round_number) ?? '?'}`;
      const parts = [
        base,
        describeForcedResults(detail),
        reason ? `reason: "${reason}"` : null,
      ].filter((p): p is string => p !== null);
      return withWarning(parts.join(' — '), detail);
    }
    case 'standings.published':
      return `Published Round ${num(detail.round_number) ?? '?'} standings`;
    case 'result.entered':
    case 'result.corrected':
      return describeResult(entry);
    case 'player.added':
      return `Added player ${str(detail.display_name) ?? player ?? '(unknown)'}`;
    case 'player.removed': {
      // display_name is stored at removal time (the row is deleted with it);
      // entries written before that have neither and stay anonymous.
      const name = str(detail.display_name) ?? player;
      return name ? `Removed player ${name}` : 'Removed a player';
    }
    case 'player.name_deleted':
      return 'Deleted a player’s name';
    case 'players.imported': {
      const errors = num(detail.errors) ?? 0;
      return `Imported players from CSV: ${num(detail.imported) ?? 0} added, ${num(detail.skipped) ?? 0} skipped${
        errors > 0 ? `, ${errors} with errors` : ''
      }`;
    }
    case 'player.seeds_reordered':
      return `Reordered seeding for ${num(detail.count) ?? '?'} players`;
    case 'player.dropped': {
      const round = num(detail.drop_round);
      const text = `Dropped ${player ?? 'a player'}${round != null ? ` in Round ${round}` : ''}`;
      const auto = detail.auto_result as Record<string, unknown> | null | undefined;
      if (!auto) return text;
      const p1 = num(auto.player1_game_wins);
      const p2 = num(auto.player2_game_wins);
      // Entries from before scores were stored name only the loss.
      if (p1 === null || p2 === null) return `${text} — their open match was recorded as a loss`;
      const [mine, theirs] = auto.outcome === 'player1_win' ? [p2, p1] : [p1, p2];
      return `${text} — their open match was recorded as a ${mine}–${theirs} loss`;
    }
    case 'judge.assigned':
      return user ? `Assigned ${user} as a judge` : 'Assigned a judge';
    case 'judge.removed':
      return user ? `Removed ${user} as a judge` : 'Removed a judge';
    case 'registration.submitted':
      return 'Submitted a registration';
    case 'registration.approved':
      return `Approved the registration of ${str(detail.guest_name) ?? user ?? 'a player'}`;
    case 'registration.rejected':
      if (detail.auto_rejected === true) return 'Auto-rejected a duplicate registration (player already registered)';
      return `Rejected the registration of ${str(detail.guest_name) ?? user ?? 'a player'}`;
    case 'player.claimed':
      return `Claimed the guest record "${str(detail.guest_name) ?? player ?? '?'}"`;
    case 'player.linked_by_organizer':
      return `Linked the guest record "${str(detail.guest_name) ?? player ?? '?'}" to ${user ?? 'a user account'}`;
    default:
      return entry.action;
  }
}
