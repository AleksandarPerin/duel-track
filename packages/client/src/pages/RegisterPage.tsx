import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PublicTournamentInfo } from '@dueltrack/shared';
import { getPublicTournamentInfo, submitRegistration } from '../api/publicRegistration';
import { ApiError } from '../api/client';
import { PrivacyLink } from '../components/PrivacyLink';
import { ThemeButton } from '../components/ThemeButton';
import { commonErrorMessage } from '../api/errorMessages';
import { getSessionUserId, getSessionUserName } from '../api/sessionUser';

const TOKEN_RE = /^[0-9a-f]{64}$/i;

const ERROR_MESSAGES: Record<string, string> = {
  LINK_NOT_FOUND: 'This registration link is invalid.',
  REGISTRATION_CLOSED: 'Registration for this tournament is closed.',
  ALREADY_PLAYER: "You're already registered for this tournament.",
  ALREADY_REGISTERED: 'You already have a pending or approved registration for this tournament.',
  GUEST_NAME_REQUIRED: 'Enter your name to register as a guest.',
  INVALID_REGISTRATION: "The organizer and judges of this tournament can't register through this link. The organizer can add players on the Players page.",
  SESSION_ENDED: 'Your session has ended. Sign in again to register yourself, or enter a name to register as a guest.',
  IDEMPOTENCY_KEY_REUSED: 'Something went wrong with this form — reload the page and register again.',
};

function errorMessageFor(err: unknown): string {
  if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') return 'Check the name and email address, then try again.';
  return (err instanceof ApiError && ERROR_MESSAGES[err.code]) || commonErrorMessage(err);
}

export function RegisterPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<PublicTournamentInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // One key per distinct submission, reused when the same name/email is
  // retried (a lost or timed-out response) so the server records it once;
  // a changed name/email is a different submission and gets a fresh key.
  const submission = useRef<{ key: string; name: string; email: string } | null>(null);

  const [sessionEnded, setSessionEnded] = useState(false);
  const signedIn = !sessionEnded && getSessionUserId() !== null;
  const accountName = getSessionUserName();

  useEffect(() => {
    if (!token || !TOKEN_RE.test(token)) {
      setLoadError(ERROR_MESSAGES.LINK_NOT_FOUND);
      return;
    }
    let cancelled = false;
    getPublicTournamentInfo(token)
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessageFor(err));
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const name = guestName.trim();
      const email = guestEmail.trim();
      if (!submission.current || submission.current.name !== name || submission.current.email !== email) {
        submission.current = { key: crypto.randomUUID(), name, email };
      }
      await submitRegistration(token, { guestName, guestEmail, idempotencyKey: submission.current.key });
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SESSION_ENDED') setSessionEnded(true);
      setSubmitError(errorMessageFor(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <main className="page page--centered">
        <ThemeButton corner />
        <div className="auth-card">
          <h1 className="auth-card__brand">DuelTrack</h1>
          <p role="alert">{loadError}</p>
        </div>
      </main>
    );
  }

  if (!info) {
    return (
      <main className="page page--centered">
        <ThemeButton corner />
        <div className="auth-card">
          <h1 className="auth-card__brand">DuelTrack</h1>
          <p>Loading tournament…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="page page--centered">
      <ThemeButton corner />
      <div className="auth-card">
        <h1>{info.name}</h1>
        <p className="auth-card__subtitle">
          {info.format} · {info.rel_level}
          {info.venue ? ` · ${info.venue}` : ''}
        </p>

        {info.status !== 'registration' ? (
          <p role="alert">Registration for this tournament is closed.</p>
        ) : submitted ? (
          <>
            <p role="status">
              Registration submitted — the organizer will review it and add you to the tournament.
            </p>
            {/* Submitting only succeeds while the tournament is still in
                'registration' status, which is exactly the status
                fetchTournamentExport (this page's data source) excludes —
                so pairings/standings can't exist yet. Framed as "once it
                starts" rather than an immediate "View tournament" action,
                since clicking it right now would only ever show "hasn't
                started yet," contradicting the success message above it. */}
            <p className="auth-card__footnote">
              Once the tournament starts, pairings and standings will be posted at{' '}
              <Link to={`/t/${info.id}`}>this page</Link> — worth bookmarking.
            </p>
          </>
        ) : (
          <>
            {signedIn && (
              <p role="status">
                You’re signed in{accountName ? ` as ${accountName}` : ''}. Leave the name blank to register yourself, or
                enter a name to register someone else.
              </p>
            )}
            <form onSubmit={handleSubmit}>
              <label htmlFor="guestName">Name</label>
              <input
                id="guestName"
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder={signedIn ? 'Blank to register yourself' : 'Your name'}
              />
              <label htmlFor="guestEmail">Email (optional)</label>
              <input
                id="guestEmail"
                type="email"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
              />
              {submitError && <p role="alert">{submitError}</p>}
              <button type="submit" className="button button--primary" disabled={submitting}>
                {submitting ? 'Submitting…' : 'Register'}
              </button>
            </form>
            {!signedIn && (
              <p className="auth-card__footnote">
                Already have an account?{' '}
                <Link to={`/login?redirect=${encodeURIComponent(`/register/${token}?signedIn=1`)}`}>Sign in</Link>{' '}
                to register under your account instead of as a guest.
              </p>
            )}
            <PrivacyLink />
          </>
        )}
      </div>
    </main>
  );
}
