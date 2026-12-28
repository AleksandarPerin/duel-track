import { DELETED_PLAYER, type PlayerStatus } from '@dueltrack/shared';

export interface PlayerRowContext {
  // The TO may remove players (before the start, organizer).
  editable: boolean;
  // The TO may drop players (started, organizer).
  dropAllowed: boolean;
  // The TO may delete names of players without an account who are done
  // playing: dropped, or the event is over.
  organizer: boolean;
  over: boolean;
  // Whose drop panel is open, if anyone's.
  dropping: string | null;
}

export interface PlayerRow {
  droppedLabel: boolean;
  drop: 'hidden' | 'enabled' | 'disabled';
  remove: boolean;
  panel: boolean;
  deleteName: boolean;
}

// What one row of the player list offers. The open drop panel replaces that
// player's Drop button; the other Drop buttons wait until it closes.
export function playerRow(player: { id: string; status: PlayerStatus; user_id?: string | null; display_name: string }, ctx: PlayerRowContext): PlayerRow {
  const active = player.status === 'active';
  const panel = ctx.dropping === player.id;
  let drop: PlayerRow['drop'] = 'hidden';
  if (ctx.dropAllowed && active && !panel) drop = ctx.dropping === null ? 'enabled' : 'disabled';
  const deleteName = ctx.organizer && (ctx.over || !active) && !player.user_id && player.display_name !== DELETED_PLAYER;
  return { droppedLabel: !active, drop, remove: ctx.editable, panel, deleteName };
}
