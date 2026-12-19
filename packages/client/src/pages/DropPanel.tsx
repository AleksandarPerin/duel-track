import { FormEvent, useEffect, useRef, useState } from 'react';
import type { TournamentPlayerView } from '@dueltrack/shared';
import { getPairings } from '../api/pairings';
import { dropPlayer, getTournament, type DropPlayerResponse } from '../api/tournaments';
import { openMatchFor } from './dropPlayer';

interface Props {
  tournamentId: string;
  player: TournamentPlayerView;
  players: TournamentPlayerView[];
  onCancel: () => void;
  onDropped: (result: DropPlayerResponse) => void;
  onError: (err: unknown) => void;
}

// checking: looking up the round; none: no unfinished match; open: ask;
// unknown: the lookup failed — ask anyway (optional), the server decides.
type Check =
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'open'; opponentName: string; round: number }
  | { kind: 'unknown' };

// Confirms a drop. If the player's match this round is unfinished, asks
// whether they had won a game in it: MTR 2.5 — "If the conceding player won
// a game in the match, the match must be reported as 2-1"; otherwise 2-0.
export function DropPanel({ tournamentId, player, players, onCancel, onDropped, onError }: Props) {
  const [check, setCheck] = useState<Check>({ kind: 'checking' });
  const [wonGame, setWonGame] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  // The Drop button that had focus is gone: focus goes to the "checking"
  // line, then to the question (or the confirm button when there is none).
  const firstRef = useRef<HTMLElement | null>(null);
  const name = player.display_name;

  useEffect(() => {
    let cancelled = false;
    // The round as the server has it now: the page's copy may be a round
    // behind (paired on another device), which would hide the question.
    getTournament(tournamentId)
      .then(async (t) => {
        if (cancelled) return;
        const round = Number(t.current_round);
        const data = await getPairings(tournamentId, round);
        if (cancelled) return;
        const open = openMatchFor(data, player.id);
        const opponent = open ? players.find((p) => p.id === open.opponentId) : undefined;
        setCheck(open ? { kind: 'open', opponentName: opponent?.display_name ?? 'their opponent', round } : { kind: 'none' });
      })
      .catch(() => {
        if (!cancelled) setCheck({ kind: 'unknown' });
      });
    return () => {
      cancelled = true;
    };
    // Checked once, when the panel opens (the props don't change while it is open).
  }, []);

  useEffect(() => {
    firstRef.current?.focus();
  }, [check.kind]);

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const answer = check.kind === 'open' ? wonGame === true : check.kind === 'unknown' && wonGame !== null ? wonGame : undefined;
    try {
      onDropped(await dropPlayer(tournamentId, player.id, answer));
    } catch (err) {
      setBusy(false);
      onError(err);
    }
  }

  const focusFirst = (el: HTMLElement | null) => {
    firstRef.current = el;
  };

  if (check.kind === 'checking') {
    return (
      <p className="drop-panel" tabIndex={-1} ref={focusFirst}>
        Checking {name}’s match…
      </p>
    );
  }

  const asking = check.kind === 'open' || check.kind === 'unknown';
  const opponent = check.kind === 'open' ? check.opponentName : 'their opponent';
  const legend =
    check.kind === 'open'
      ? `${name}’s round ${check.round} match against ${check.opponentName} isn’t finished. Had ${name} won a game in it?`
      : `Couldn’t check ${name}’s match. If it isn’t finished, had ${name} won a game in it?`;
  // Optional when unknown, but answering saves a refused drop if the match is open.

  return (
    <form className="drop-panel" onSubmit={handleConfirm}>
      {asking ? (
        <fieldset className="drop-panel__question">
          <legend>{legend}</legend>
          <label>
            <input
              type="radio"
              name={`won-${player.id}`}
              required={check.kind === 'open'}
              ref={focusFirst}
              checked={wonGame === false}
              onChange={() => setWonGame(false)}
            />{' '}
            No — {opponent} wins 2–0
          </label>
          <label>
            <input
              type="radio"
              name={`won-${player.id}`}
              required={check.kind === 'open'}
              checked={wonGame === true}
              onChange={() => setWonGame(true)}
            />{' '}
            Yes — {opponent} wins 2–1
          </label>
          {check.kind === 'unknown' && <p className="field-hint">Answer if you know; if their match is finished, leave it.</p>}
        </fieldset>
      ) : (
        <p>{name} won’t be paired again. Their results so far still count.</p>
      )}
      <div className="drop-panel__actions">
        <button
          type="submit"
          className="button button--primary"
          disabled={busy}
          ref={(el) => {
            if (!asking) firstRef.current = el;
          }}
        >
          Confirm drop of {name}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
