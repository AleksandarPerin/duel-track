import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Tournament, TournamentJudgeView } from '@dueltrack/shared';
import { addJudge, listJudges, removeJudge } from '../api/judges';
import { getTournament } from '../api/tournaments';
import { ApiError } from '../api/client';
import { isUnreachable, loadErrorMessage } from '../api/errorMessages';
import { AppHeader } from '../components/AppHeader';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { judgeErrorMessage } from './judgeErrors';

// Where the organizer says who may enter results next to them.
export function JudgesPage() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  // Another tournament: start over, so nothing of the last one is shown.
  return <Judges key={tournamentId} tournamentId={tournamentId!} />;
}

function Judges({ tournamentId }: { tournamentId: string }) {
  const [judges, setJudges] = useState<TournamentJudgeView[] | null>(null);
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [loadError, setLoadError] = useState<{ message: string; retry: boolean } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const isOnline = useOnlineStatus();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const loadingRef = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let cancelled = false;
    loadingRef.current = true;
    Promise.all([listJudges(tournamentId), getTournament(tournamentId)])
      .then(([list, loaded]) => {
        if (cancelled) return;
        setJudges(list);
        setTournament(loaded);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError({ message: loadErrorMessage(err, 'This tournament'), retry: isUnreachable(err) });
      })
      .finally(() => {
        if (!cancelled) loadingRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [tournamentId, reloadKey]);

  // Opened without a connection: load once it is back, or every 15 seconds
  // when the phone believes it never lost it. A try still under way is left to
  // finish: on slow Wi-Fi an answer can take longer than that.
  const retryLoad = !!loadError?.retry && isOnline;
  const wasOnline = useRef(isOnline);
  useEffect(() => {
    const cameBack = isOnline && !wasOnline.current;
    wasOnline.current = isOnline;
    if (!retryLoad) return;
    if (cameBack) setReloadKey((k) => k + 1);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !loadingRef.current) setReloadKey((k) => k + 1);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [retryLoad, isOnline]);

  async function change(action: () => Promise<void>, focusAfter: { current: HTMLElement | null }) {
    if (busyRef.current) return; // two taps before the button is disabled
    busyRef.current = true;
    setBusy(true);
    setStatus('');
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(judgeErrorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
      // The pressed button is gone or was disabled: keep the keyboard's place.
      focusAfter.current?.focus();
    }
  }

  function add(e: FormEvent) {
    e.preventDefault();
    // The next address may be typed before this one is saved: keep it.
    const sent = email;
    void change(async () => {
      let judge: TournamentJudgeView;
      try {
        judge = await addJudge(tournamentId, sent.trim());
      } catch (err) {
        // Added on another device, or the first answer got lost: show them.
        if (err instanceof ApiError && err.code === 'JUDGE_ALREADY_ASSIGNED') {
          await listJudges(tournamentId).then(setJudges, () => {});
        }
        throw err;
      }
      setJudges((list) => [...(list ?? []), judge]);
      setEmail((current) => (current === sent ? '' : current));
      setStatus(`${judge.display_name} is now a judge.`);
    }, emailRef);
  }

  function remove(judge: TournamentJudgeView) {
    void change(async () => {
      try {
        await removeJudge(tournamentId, judge.user_id);
      } catch (err) {
        // Already removed, on another device: that is what was asked for.
        if (!(err instanceof ApiError && err.code === 'JUDGE_NOT_FOUND')) throw err;
      }
      setJudges((list) => (list ?? []).filter((j) => j.user_id !== judge.user_id));
      setStatus(`${judge.display_name} is no longer a judge.`);
    }, statusRef); // not the input: that would open a phone's keyboard
  }

  const over = tournament?.status === 'completed' || tournament?.status === 'archived';

  return (
    <>
      <AppHeader />
      <main className="page">
        <p>
          <Link className="tap-link" to={`/t/${tournamentId}/players`}>← Players</Link>
        </p>
        <h1>Judges</h1>
        {tournament && <p className="players-page__tournament">{tournament.name}</p>}
        {loadError && <p role="alert">{loadError.message}</p>}
        {!loadError && !judges && <p>Loading judges…</p>}
        {judges && tournament && (
          <>
            {over ? (
              <p>This tournament is over, so it needs no more judges.</p>
            ) : (
              <>
                <p>
                  A judge can enter and correct results, but can’t close rounds or change players. They need their own
                  DuelTrack account and can’t play in this tournament.
                </p>
                <form onSubmit={add} className="form-card">
                  <label htmlFor="judge-email">Judge’s email</label>
                  <input
                    id="judge-email"
                    ref={emailRef}
                    type="email"
                    autoComplete="off"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    maxLength={255}
                    required
                  />
                  <button type="submit" className="button button--primary" disabled={busy}>
                    Add judge
                  </button>
                </form>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <p role="status" ref={statusRef} tabIndex={-1}>
              {status}
            </p>
            {judges.length === 0 ? (
              <p>No judges.{!over && ' You can run the event without one.'}</p>
            ) : (
              <ul className="registration-list" role="list">
                {judges.map((judge) => (
                  <li key={judge.user_id} className="registration-row">
                    <div className="registration-row__main">
                      <span className="registration-row__name">{judge.display_name}</span>
                      <span className="registration-row__email">{judge.email}</span>
                    </div>
                    <button
                      type="button"
                      className="button"
                      aria-label={`Remove ${judge.display_name}, ${judge.email}`}
                      disabled={busy}
                      onClick={() => remove(judge)}
                    >
                      Remove
                    </button>
                    {judge.email_matches_player && (
                      <p className="registration-row__warning">
                        A player or sign-up was entered with this email. If it’s the same person, remove them as a judge: they
                        could enter their own results.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </>
  );
}
