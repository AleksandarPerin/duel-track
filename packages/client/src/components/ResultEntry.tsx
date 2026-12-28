import { whileSaving } from '../savingWork';
import { FormEvent, useMemo, useState } from 'react';
import type { Pairing, Result, ResultInput } from '@dueltrack/shared';
import { submitResult } from '../api/results';
import { ApiError, redirectToLogin } from '../api/client';
import { RESULT_ALREADY_RECORDED_MESSAGE, resultErrorMessage } from '../api/resultErrors';
import { CorrectResult } from './CorrectResult';
import { buildScoreOptions, conflictMessage } from './scoreOptions';
import {
  discardQueuedForPairing,
  enqueueResult,
  flushQueue,
  notifyQueueUpdated,
  parkPendingForSignIn,
  QueuedStatusEntry,
} from '../offline/syncQueue';

function ResultForm({
  tournamentId,
  pairing,
  player1Name,
  player2Name,
  phase,
  onSubmitted,
}: {
  tournamentId: string;
  pairing: Pairing;
  player1Name: string;
  player2Name: string;
  phase: string;
  // The stored result, or none when one turned out to be recorded already;
  // `entered` is what was picked here.
  onSubmitted: (result: Result | undefined, entered: ResultInput) => void;
}) {
  const scoreOptions = useMemo(() => buildScoreOptions(player1Name, player2Name, phase), [player1Name, player2Name, phase]);
  const [scoreKey, setScoreKey] = useState(scoreOptions[0].key);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // As a whole: if sending fails, the result still has to reach the queue.
    void whileSaving(send);
  }

  async function send() {
    setSubmitting(true);
    setFeedback(null);
    const body = scoreOptions.find((o) => o.key === scoreKey)!.input;

    // Offline entirely: skip the network attempt and queue immediately —
    // trying first would just cost a timeout for a result that's going in
    // the queue either way.
    if (!navigator.onLine) {
      await enqueueResult(tournamentId, pairing.id, body);
      setFeedback({ kind: 'ok', message: "Offline — result queued, will sync when you're back online." });
      setSubmitting(false);
      return;
    }

    // Clears a stale 'failed'/'conflict' queue entry (see
    // discardQueuedForPairing) when a pairing turns out to already be
    // recorded server-side, so a leftover queue record doesn't linger.
    async function markRecorded(result?: Result) {
      if (result) setFeedback({ kind: 'ok', message: 'Result recorded.' });
      await discardQueuedForPairing(tournamentId, pairing.id);
      notifyQueueUpdated();
      onSubmitted(result, body);
    }

    try {
      await markRecorded(await submitResult(tournamentId, pairing.id, body));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Session expired mid-entry: park the result rather than lose it to
        // the login redirect; resumeAuthRequired() sends it after sign-in.
        // The rest of this judge's queue would 401 the same way — park it
        // too, so the login page isn't reloaded under them by a flush.
        await enqueueResult(tournamentId, pairing.id, body, 'auth-required');
        await parkPendingForSignIn();
        redirectToLogin();
        return;
      }
      if (err instanceof ApiError) {
        if (err.code === 'RESULT_ALREADY_ENTERED') {
          // Already recorded, by this same judge in an earlier session or by
          // someone else. The round page loads the recorded score and warns
          // if it isn't the one entered here.
          await markRecorded();
        } else {
          setFeedback({ kind: 'error', message: resultErrorMessage(err.code, err.status) });
        }
      } else {
        // navigator.onLine said we were online but the request still threw —
        // e.g. connection dropped mid-request. Queue rather than lose the
        // result the judge just entered.
        // With request timeouts this also covers a stalled-but-"online"
        // connection, where no 'online' event will ever fire — so kick off
        // a sync shortly (main.tsx also retries every 30s).
        await enqueueResult(tournamentId, pairing.id, body);
        setFeedback({ kind: 'ok', message: 'Connection problem — result queued, will sync automatically.' });
        window.setTimeout(() => void flushQueue(), 5_000);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <select
        aria-label={`Result for table ${pairing.table_number}`}
        value={scoreKey}
        onChange={(e) => setScoreKey(e.target.value)}
      >
        {scoreOptions.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
      <button type="submit" disabled={submitting}>
        {submitting ? 'Submitting…' : 'Submit result'}
      </button>
      {feedback && <span role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</span>}
    </form>
  );
}

export function renderResultCell({
  tournamentId,
  pairing,
  player1Name,
  player2Name,
  entered,
  attempted,
  queuedStatus,
  onSubmitted,
  onConflictSettled,
  correction,
}: {
  tournamentId: string;
  pairing: Pairing;
  player1Name: string;
  player2Name: string;
  entered: boolean;
  // Entered on this page for a match that already had a result.
  attempted: ResultInput | undefined;
  queuedStatus: QueuedStatusEntry | undefined;
  // The stored result, or none when one turned out to be recorded already;
  // `entered` is what was picked here.
  onSubmitted: (result: Result | undefined, entered: ResultInput) => void;
  onConflictSettled: () => void;
  correction: { allowed: boolean; phase: string; closed: boolean; isOnline: boolean; onCorrected: (corrected?: Result) => Promise<boolean> };
}) {
  // The score is known once the page has re-read the round.
  if (entered && pairing.result) {
    const options = buildScoreOptions(player1Name, player2Name);
    const conflict = conflictMessage(options, pairing.result, attempted, correction.allowed);
    return (
      <>
        {conflict && (
          <div role="alert">
            <p>{conflict}</p>
            <button type="button" className="button" onClick={(e) => {
                // This button goes away; keep keyboard focus in the row.
                const cell = e.currentTarget.closest('td');
                onConflictSettled();
                const next = cell?.querySelector<HTMLElement>('.correct-result button:enabled') ?? cell;
                if (next === cell) cell?.setAttribute('tabindex', '-1');
                next?.focus();
              }}
            >
              Got it
            </button>
          </div>
        )}
        <CorrectResult
          tournamentId={tournamentId}
          pairing={pairing}
          result={pairing.result}
          player1Name={player1Name}
          player2Name={player2Name}
          {...correction}
        />
      </>
    );
  }
  if (entered) return attempted ? 'Already recorded, checking the score…' : 'Recorded';

  const form = (
    <ResultForm
      tournamentId={tournamentId}
      pairing={pairing}
      player1Name={player1Name}
      player2Name={player2Name}
      phase={correction.phase}
      onSubmitted={onSubmitted}
    />
  );

  // Entered by someone else on this device: it's only ever sent under their
  // session, so it waits for them. Offer the form too — re-entering it here
  // replaces their queued copy (enqueueResult/markRecorded discard it).
  if (queuedStatus?.otherUser && (queuedStatus.status === 'pending' || queuedStatus.status === 'auth-required')) {
    return (
      <>
        <p role="status">Queued by another account on this device — it syncs when they sign in here.</p>
        {form}
      </>
    );
  }

  if (queuedStatus) {
    switch (queuedStatus.status) {
      case 'pending':
        return 'Queued — will sync';
      case 'syncing':
        return 'Syncing…';
      case 'auth-required':
        return 'Queued — sign in to sync';
      case 'conflict':
        // A result is already on the server (often this judge's own earlier
        // submission whose response was lost) — re-entering would just 409
        // again, so no form. Constant text: older records stored wording
        // that blamed "someone else".
        return <p role="status">{RESULT_ALREADY_RECORDED_MESSAGE}</p>;
      case 'failed':
        // Any other rejection (e.g. a validation error) is not terminal:
        // showing the form below the reason lets the judge correct and
        // re-enter it.
        return (
          <>
            <p role="alert">{queuedStatus.failureReason ?? 'Sync failed.'}</p>
            {form}
          </>
        );
    }
  }

  return form;
}
