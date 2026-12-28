import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../styles/layout.css';
import type { TournamentAssignmentView } from '@dueltrack/shared';
import { getMyAssignments } from '../api/profile';
import { startTournament } from '../api/pairings';
import { ApiError } from '../api/client';
import { commonErrorMessage } from '../api/errorMessages';
import { listRegistrations } from '../api/registrations';
import { AppHeader } from '../components/AppHeader';

const TOURNAMENT_STATUS_LABELS: Record<TournamentAssignmentView['tournament_status'], string> = {
  draft: 'Draft',
  registration: 'Registration open',
  in_progress: 'In progress',
  top_cut: 'Top cut',
  completed: 'Completed',
  archived: 'Archived',
};

const ROUND_STATUS_LABELS: Record<NonNullable<TournamentAssignmentView['current_round_status']>, string> = {
  pending: 'not started',
  active: 'in progress',
  completed: 'completed',
};

function startTournamentErrorMessage(err: unknown): string {
  switch (err instanceof ApiError ? err.code : null) {
    case 'FORBIDDEN':
      return 'Only the tournament organizer can start it.';
    case 'TOURNAMENT_NOT_STARTABLE':
      return "This tournament can't be started right now — it may have already been started elsewhere. Refresh and try again.";
    case 'INSUFFICIENT_PLAYERS':
      return 'At least 8 active players are required to start the tournament.';
    case 'TOURNAMENT_NOT_FOUND':
      return 'This tournament no longer exists.';
    default:
      return commonErrorMessage(err, 'Failed to start the tournament. Please try again.');
  }
}

function AssignmentRow({ assignment }: { assignment: TournamentAssignmentView }) {
  const { tournament_id, tournament_name, tournament_status, is_organizer, current_round_number, current_round_status } =
    assignment;
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // Sign-ups that starting now would leave out; undefined while checking.
  const [waiting, setWaiting] = useState<number | null | undefined>(null);
  const latestCheck = useRef(0);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterToggle = useRef(false);

  // Toggling `confirming` unmounts one button and mounts another — the DOM
  // silently drops focus to <body> when that happens (no auto-carry-over),
  // stranding a keyboard user. Move focus explicitly, but only after a
  // toggle the user made: a "skip the first render" guard is defeated by
  // StrictMode's dev double-mount and then steals focus on page load.
  function toggleConfirm(next: boolean) {
    focusAfterToggle.current = true;
    setConfirming(next);
  }

  useEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    (confirming ? confirmButtonRef : startButtonRef).current?.focus();
  }, [confirming]);

  // Asked when the button is pressed, not when the page loaded: people sign up
  // until the last minute. A failed or slow check doesn't hold up the start.
  async function askToStart() {
    toggleConfirm(true);
    setWaiting(undefined);
    const id = ++latestCheck.current;
    const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5_000));
    const check = listRegistrations(tournament_id).then(
      (all) => all.filter((r) => r.status === 'pending').length,
      () => null,
    );
    const result = await Promise.race([check, timeout]);
    // Cancelled and reopened meanwhile: the newer check decides.
    if (id === latestCheck.current) setWaiting(result);
  }

  async function handleStart() {
    if (waiting === undefined) return; // still checking
    setStarting(true);
    setStartError(null);
    try {
      const result = await startTournament(tournament_id);
      navigate(`/t/${tournament_id}/r/${result.round.round_number}`);
    } catch (err) {
      // Not reset in a finally: on success we navigate away, so staying
      // "Starting…" until unmount avoids a flash of re-enabled UI.
      setStartError(startTournamentErrorMessage(err));
      setStarting(false);
    }
  }

  return (
    <li className="assignment-card">
      <div className="assignment-card__main">
        <span className="assignment-card__name">{tournament_name}</span>
        <span className={`badge ${is_organizer ? 'badge--organizer' : 'badge--judge'}`}>
          {is_organizer ? 'Organizer' : 'Judge'}
        </span>
        {is_organizer && (
          <Link className="assignment-card__log-link tap-link" to={`/t/${tournament_id}/audit`}>
            Activity log
          </Link>
        )}
      </div>
      <div className="assignment-card__meta">
        <span>{TOURNAMENT_STATUS_LABELS[tournament_status]}</span>
        {current_round_number != null && current_round_status != null ? (
          <div className="assignment-card__actions">
            <Link className="button" to={`/t/${tournament_id}/r/${current_round_number}`}>
              Round {current_round_number} ({ROUND_STATUS_LABELS[current_round_status]}) →
            </Link>
            {is_organizer && (
              <Link className="button" to={`/t/${tournament_id}/players`}>
                Players
              </Link>
            )}
          </div>
        ) : is_organizer && (tournament_status === 'draft' || tournament_status === 'registration') ? (
          <div className="assignment-card__actions">
            {confirming ? (
              <>
                <span>Start Round 1 now? This locks in pairings and can't be undone.</span>
                <button
                  ref={confirmButtonRef}
                  type="button"
                  className="button button--primary"
                  disabled={starting}
                  // Not `disabled` while checking: that would drop the focus.
                  aria-disabled={waiting === undefined}
                  onClick={handleStart}
                >
                  {starting ? 'Starting…' : 'Confirm'}
                </button>
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => {
                    toggleConfirm(false);
                    setStartError(null);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <Link className="button" to={`/t/${tournament_id}/players`}>
                  Players
                </Link>
                <button
                  ref={startButtonRef}
                  type="button"
                  className="button button--primary"
                  onClick={() => void askToStart()}
                >
                  Start Tournament
                </button>
                {tournament_status === 'registration' && (
                  <Link className="button" to={`/t/${tournament_id}/registrations`}>
                    Manage signups →
                  </Link>
                )}
              </>
            )}
          </div>
        ) : (
          <span className="assignment-card__no-round">No rounds started yet</span>
        )}
      </div>
      {confirming && !!waiting && (
        <p role="alert">
          {waiting === 1
            ? '1 sign-up is still waiting for your approval. They won’t be in the tournament if you start now.'
            : `${waiting} sign-ups are still waiting for your approval. They won’t be in the tournament if you start now.`}
        </p>
      )}
      {confirming && waiting === null && (
        <p role="status">Couldn’t check whether sign-ups are still waiting for your approval.</p>
      )}
      {startError && <p role="alert">{startError}</p>}
    </li>
  );
}

export function DashboardPage() {
  const [assignments, setAssignments] = useState<TournamentAssignmentView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMyAssignments()
      .then((data) => {
        if (!cancelled) setAssignments(data);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(commonErrorMessage(err, 'Something went wrong while loading. Reload the page to try again.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <AppHeader />
      <main className="page">
        <div className="page-title-row">
          <h1>Your Tournaments</h1>
          <Link className="button button--primary" to="/tournaments/new">
            Create a tournament
          </Link>
        </div>
        {error && <p role="alert">{error}</p>}
        {!error && !assignments && <p>Loading your tournaments…</p>}
        {assignments && assignments.length === 0 && (
          <p>You're not an organizer or judge for any tournament yet.</p>
        )}
        {assignments && assignments.length > 0 && (
          <ul className="assignment-list">
            {assignments.map((a) => (
              <AssignmentRow key={a.tournament_id} assignment={a} />
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
