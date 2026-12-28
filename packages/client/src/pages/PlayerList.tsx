import { useEffect, useRef, useState } from 'react';
import type { TournamentPlayerView } from '@dueltrack/shared';
import type { DropPlayerResponse } from '../api/tournaments';
import { DropPanel } from './DropPanel';
import { droppedLabel } from './dropPlayer';
import { playerRow } from './playerRow';

// dropAllowed and editable: see PlayerRowContext.
interface PlayerListProps {
  tournamentId: string;
  players: TournamentPlayerView[];
  dropAllowed: boolean;
  editable: boolean;
  organizer: boolean;
  over: boolean;
  onDeleteName: (player: TournamentPlayerView) => void;
  // An add or remove is in flight: Remove buttons wait.
  busy: boolean;
  onRemove: (player: TournamentPlayerView) => void;
  // A Drop button was pressed: the page clears its old messages.
  onDropStart: () => void;
  onDropped: (player: TournamentPlayerView, result: DropPlayerResponse) => void;
  onDropError: (err: unknown) => void;
}

// The players in seed order, with Remove (before the start) or Drop (after
// it) next to each name. Owns the drop flow: whose panel is open, and where
// focus goes when it closes (back to Drop on cancel, to the "Dropped" label
// after a drop).
export function PlayerList({
  tournamentId,
  players,
  dropAllowed,
  editable,
  organizer,
  over,
  onDeleteName,
  busy,
  onRemove,
  onDropStart,
  onDropped,
  onDropError,
}: PlayerListProps) {
  const [dropping, setDropping] = useState<string | null>(null);
  const [focusAfterDrop, setFocusAfterDrop] = useState<{ id: string; to: 'button' | 'label' } | null>(null);
  const dropButtons = useRef(new Map<string, HTMLButtonElement>());
  const droppedLabels = useRef(new Map<string, HTMLSpanElement>());
  const closePanel = () => setDropping(null);

  // Runs once the list shows the change (the label exists only after the
  // page has marked the player dropped).
  useEffect(() => {
    if (!focusAfterDrop) return;
    const el = (focusAfterDrop.to === 'button' ? dropButtons : droppedLabels).current.get(focusAfterDrop.id);
    el?.focus();
    setFocusAfterDrop(null);
  }, [focusAfterDrop, players]);

  if (players.length === 0) return null;

  return (
    <ol className="player-list" aria-label="Players in seed order">
      {players.map((p) => {
        const row = playerRow(p, { editable, dropAllowed, dropping, organizer, over });
        return (
          <li key={p.id} className="player-list__item">
            <span className="player-list__seed">{p.sort_seed}</span>
            <span className="player-list__name">{p.display_name}</span>
            {row.droppedLabel && (
              <span
                className="player-list__dropped"
                tabIndex={-1}
                ref={(el) => {
                  if (el) droppedLabels.current.set(p.id, el);
                  else droppedLabels.current.delete(p.id);
                }}
              >
                <span className="visually-hidden">{p.display_name}: </span>
                {droppedLabel(p.drop_round)}
              </span>
            )}
            {row.drop !== 'hidden' && (
              <button
                type="button"
                className="player-list__action"
                disabled={row.drop === 'disabled'}
                aria-label={`Drop ${p.display_name}`}
                ref={(el) => {
                  if (el) dropButtons.current.set(p.id, el);
                  else dropButtons.current.delete(p.id);
                }}
                onClick={() => {
                  onDropStart();
                  setDropping(p.id);
                }}
              >
                Drop
              </button>
            )}
            {row.panel && (
              <DropPanel
                tournamentId={tournamentId}
                player={p}
                players={players}
                onCancel={() => {
                  closePanel();
                  setFocusAfterDrop({ id: p.id, to: 'button' });
                }}
                onDropped={(result) => {
                  closePanel();
                  onDropped(p, result);
                  setFocusAfterDrop({ id: p.id, to: 'label' });
                }}
                onError={(err) => {
                  closePanel();
                  onDropError(err);
                }}
              />
            )}
            {row.remove && (
              <button
                type="button"
                className="player-list__action"
                disabled={busy}
                aria-label={`Remove ${p.display_name}`}
                onClick={() => onRemove(p)}
              >
                Remove
              </button>
            )}
            {row.deleteName && (
              <button
                type="button"
                className="player-list__action"
                disabled={busy}
                aria-label={`Delete name of ${p.display_name}`}
                onClick={() => onDeleteName(p)}
              >
                Delete name
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
