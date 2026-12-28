import { FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { LeftBehindNotice } from '../components/AppHeader';
import { PrivacyLink } from '../components/PrivacyLink';
import { ThemeButton } from '../components/ThemeButton';
import { ResendConfirmation } from '../components/ResendConfirmation';
import { isEmailUnconfirmed, signInErrorMessage } from '../api/errorMessages';
import { signIn } from '../api/signIn';
import { useAuth } from '../hooks/useAuth';
import { isSafeRedirect, redirectQuery } from '../safeRedirect';

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Set by AppHeader when the previous user signed out with results still
  // queued on this device — whoever picks the phone up next should know.
  // Read once, then dropped from history: router state survives reloads,
  // and a reload later on (after those results synced) would show a stale
  // notice.
  const location = useLocation();
  const [leftBehind] = useState(() => (location.state as { leftBehind?: LeftBehindNotice } | null)?.leftBehind);
  useEffect(() => {
    if (location.state) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location, navigate]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The address to confirm, when that is why signing in failed.
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setUnconfirmed(null);
    setSubmitting(true);
    try {
      const user = await signIn(email, password);
      setUser(user);
      const redirect = searchParams.get('redirect');
      navigate(isSafeRedirect(redirect) ? redirect : '/dashboard', { replace: true });
    } catch (err) {
      setError(signInErrorMessage(err));
      if (isEmailUnconfirmed(err)) setUnconfirmed(email);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="page page--centered">
      <ThemeButton corner />
      <div className="auth-card">
        <h1 className="auth-card__brand">DuelTrack</h1>
        <p className="auth-card__subtitle">Judge &amp; organizer sign in</p>
        {leftBehind && (
          <p role="status">
            {leftBehind.count === 1 ? '1 result' : `${leftBehind.count} results`}
            {leftBehind.name ? ` from ${leftBehind.name}` : ''} {leftBehind.count === 1 ? 'is' : 'are'} still on this
            phone. {leftBehind.count === 1 ? 'It' : 'They'}’ll sync when {leftBehind.name ?? 'the judge who entered them'}{' '}
            signs in here.
          </p>
        )}
        <form onSubmit={handleSubmit}>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="button button--primary" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        {unconfirmed && <ResendConfirmation email={unconfirmed} />}
        <p className="auth-card__footnote auth-card__switch">
          <Link className="tap-link" to={`/forgot-password${redirectQuery(searchParams.get('redirect'))}`}>Forgot your password?</Link>
        </p>
        <p className="auth-card__footnote auth-card__switch">
          No account yet? <Link to={`/signup${redirectQuery(searchParams.get('redirect'))}`}>Create an account</Link>
        </p>
        <PrivacyLink />
      </div>
    </main>
  );
}
