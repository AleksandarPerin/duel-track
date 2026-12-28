import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Pairing, Result, ResultInput } from '@dueltrack/shared';
import { correctResult } from '../api/results';
import { ApiError } from '../api/client';
import { buildScoreOptions, correctedMessage, correctionErrorMessage, scoreOptionFor } from './scoreOptions';

// An entered result, with a way to correct it for whoever may: anyone
// entering results while the round is open, the organizer (with a reason)
// once it is closed. The server decides; `allowed` only hides the button.
export function CorrectResult({
  tournamentId,
  pairing,
  result,
  player1Name,
  player2Name,
  allowed,
  phase,
  closed,
  isOnline,
  onCorrected,
}: {
  tournamentId: string;
  pairing: Pairing;
  result: ResultInput;
  player1Name: string;
  player2Name: string;
  allowed: boolean;
  phase: string;
  closed: boolean;
  isOnline: boolean;
  // Shows the stored result and re-reads the round; false if that failed.
  onCorrected: (corrected?: Result) => Promise<boolean>;
}) {
  const options = useMemo(() => buildScoreOptions(player1Name, player2Name), [player1Name, player2Name]);
  const choices =
    phase === 'elimination' ? options.filter((o) => o.input.outcome.endsWith('_win')) : options;
  // The result being replaced, as it was when the form opened: a refresh
  // underneath must not make a correction look like it was based on newer data.
  const [replacing, setReplacing] = useState<ResultInput | null>(null);
  const [scoreKey, setScoreKey] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const selectRef = useRef<HTMLSelectElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = replacing !== null;

  // Focus follows the form: into it when it opens, back to its button after.
  useEffect(() => {
    if (open) selectRef.current?.focus();
    else if (wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  function openForm() {
    setReplacing(result);
    setScoreKey(scoreOptionFor(choices, result)?.key ?? choices[0]!.key);
    setReason('');
    setDone('');
    setError('');
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const correction = await correctResult(tournamentId, pairing.id, {
        ...options.find((o) => o.key === scoreKey)!.input,
        ...(closed ? { reason: reason.trim() } : {}),
        expected: replacing!,
      });
      const refreshed = await onCorrected(correction.result);
      setDone(correctedMessage(correction) + (refreshed ? '' : ' Reload the page to see the latest standings.'));
      setReplacing(null);
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setError('No connection — the correction was not confirmed. Try again.');
      } else {
        setError(correctionErrorMessage(err.code, err.status));
        if (err.code === 'RESULT_CHANGED') {
          if (await onCorrected()) setReplacing(null);
        }
      }
    } finally {
      setSaving(false);
    }
  }

  const id = `correct-${pairing.id}`;
  return (
    <div className="correct-result">
      <span>{scoreOptionFor(options, result)?.label ?? 'Recorded'}</span>
      {allowed && !open && (
        <button
          ref={buttonRef}
          type="button"
          className="button button--ghost"
          aria-label={`Correct result for table ${pairing.table_number}`}
          disabled={!isOnline}
          onClick={openForm}
        >
          Correct
        </button>
      )}
      {open && (
        <form onSubmit={save}>
          <label htmlFor={`${id}-score`}>Correct result, table {pairing.table_number}</label>
          <select id={`${id}-score`} ref={selectRef} value={scoreKey} onChange={(e) => setScoreKey(e.target.value)}>
            {choices.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          {closed && (
            <>
              <label htmlFor={`${id}-reason`}>Reason, table {pairing.table_number}</label>
              <input
                id={`${id}-reason`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                pattern=".*\S.*"
                title="Say why the result is being corrected"
                maxLength={500}
                aria-describedby={`${id}-hint`}
              />
              <p id={`${id}-hint`} className="field-hint">
                Standings are recalculated from this round on, including published ones. Rounds already paired stay as
                they are.
              </p>
            </>
          )}
          <button type="submit" className="button button--primary" disabled={saving || !isOnline}>
            {saving ? 'Saving…' : 'Save correction'}
          </button>
          <button type="button" className="button button--ghost" disabled={saving} onClick={() => setReplacing(null)}>
            Cancel
          </button>
        </form>
      )}
      <span role="status">{done}</span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
