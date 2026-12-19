import { FormEvent, useEffect, useRef, useState } from 'react';
import type { Tournament } from '@dueltrack/shared';
import { ApiError } from '../api/client';
import { updateRounds } from '../api/tournaments';
import { ROUNDS_MAX, ROUNDS_MIN, TOP_CUT_LABELS, TOP_CUTS, type TopCut } from './createTournament';
import { ROUNDS_NOT_SAVED_MESSAGE, roundsErrorMessage, roundsSuggestion, roundsSummary } from './manageRounds';

interface Props {
  tournament: Tournament;
  // The organizer, before the start (playerListAccess).
  editable: boolean;
  playerCount: number;
  onSaved: (tournament: Tournament) => void;
  // The page's one live status line.
  onStatus: (message: string) => void;
  // The tournament started elsewhere: the page reloads (this section then
  // shows why nothing was saved). Resolves false if the reload failed.
  onLocked: () => Promise<boolean>;
}

// As a TO, when more or fewer players came than I expected, I change the
// Swiss rounds and top cut before the start, guided by the MTR suggestion
// for the players actually entered. Everyone else sees them read-only.
export function RoundsSection({ tournament, editable, playerCount, onSaved, onStatus, onLocked }: Props) {
  const savedRounds = Number(tournament.total_rounds);
  const savedCut = Number(tournament.top_cut);
  const [rounds, setRounds] = useState(String(savedRounds));
  const [topCut, setTopCut] = useState<TopCut>(savedCut as TopCut);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  // Shown next to the button: the page's status line is below the fold on a
  // phone. The same text is announced through onStatus.
  const [saved, setSaved] = useState('');
  // A save refused because the tournament started meanwhile; takes focus,
  // since the form that had it is gone. Never cleared: it only shows while
  // not editable, and a started tournament never becomes editable again.
  const [lockedNote, setLockedNote] = useState('');
  const lockedRef = useRef<HTMLParagraphElement>(null);

  // Saved here or elsewhere: show what is stored now.
  useEffect(() => {
    setRounds(String(savedRounds));
    setTopCut(savedCut as TopCut);
  }, [savedRounds, savedCut]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (lockedNote) lockedRef.current?.focus();
  }, [lockedNote]);

  // Compared with what is saved, not with the fields: the button stays put
  // (keeping focus) until the suggestion has been saved.
  const suggestion = roundsSuggestion(playerCount, { totalRounds: savedRounds, topCut: savedCut });

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved('');
    onStatus('');
    setSaving(true);
    try {
      const result = await updateRounds(tournament.id, { total_rounds: Number(rounds), top_cut: topCut });
      onSaved(result);
      const message = `Saved: ${roundsSummary(Number(result.total_rounds), Number(result.top_cut))}.`;
      setSaved(message);
      onStatus(message);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOURNAMENT_NOT_EDITABLE' && (await onLocked())) {
        setLockedNote(ROUNDS_NOT_SAVED_MESSAGE);
        return;
      }
      setError(roundsErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounds-section" aria-labelledby="rounds-heading">
      <h2 id="rounds-heading">Rounds</h2>
      <p className="rounds-section__current">{roundsSummary(savedRounds, savedCut)}</p>
      {lockedNote && !editable && (
        <p className="rounds-section__locked" ref={lockedRef} tabIndex={-1}>
          {lockedNote}
        </p>
      )}
      {editable && (
        <details className="rounds-section__change">
          <summary>Change rounds</summary>
          {suggestion && (
            <p id="rounds-suggestion" className="field-hint">
              {suggestion.note}
            </p>
          )}
          {suggestion && !suggestion.matches && (
            <button
              type="button"
              className="button"
              disabled={saving}
              onClick={() => {
                setRounds(String(suggestion.totalRounds));
                setTopCut(suggestion.topCut);
                setSaved('');
                // Focus stays here, so say what changed.
                onStatus(`Filled in ${roundsSummary(suggestion.totalRounds, suggestion.topCut)}. Save rounds to keep them.`);
              }}
            >
              Use the suggestion
            </button>
          )}
          <form onSubmit={handleSave} className="form-card rounds-section__form">
            {/* Disabled while saving: the reply resets the fields, which
                would overwrite anything typed meanwhile. */}
            <fieldset className="rounds-section__fields" disabled={saving}>
              <label htmlFor="r-rounds">Swiss rounds</label>
              <input
                id="r-rounds"
                type="number"
                inputMode="numeric"
                min={ROUNDS_MIN}
                max={ROUNDS_MAX}
                step={1}
                aria-describedby={suggestion ? 'rounds-suggestion' : undefined}
                value={rounds}
                onChange={(e) => {
                  setRounds(e.target.value);
                  setSaved(''); // no longer describes the fields
                }}
                required
              />
              <label htmlFor="r-cut">Top cut</label>
              <select
                id="r-cut"
                aria-describedby={suggestion ? 'rounds-suggestion' : undefined}
                value={topCut}
                onChange={(e) => {
                  setTopCut(Number(e.target.value) as TopCut);
                  setSaved('');
                }}
              >
                {TOP_CUTS.map((cut) => (
                  <option key={cut} value={cut}>
                    {TOP_CUT_LABELS[cut]}
                  </option>
                ))}
              </select>
            </fieldset>
            {error && (
              <p role="alert" ref={errorRef} tabIndex={-1}>
                {error}
              </p>
            )}
            <button type="submit" className="button button--primary" disabled={saving}>
              Save rounds
            </button>
            {saved && <p className="rounds-section__saved">{saved}</p>}
          </form>
        </details>
      )}
    </section>
  );
}
