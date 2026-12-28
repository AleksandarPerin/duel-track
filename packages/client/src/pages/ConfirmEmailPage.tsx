import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { takeRedirect } from '../afterConfirming';
import { ApiError } from '../api/client';
import { confirmEmail, linkToken } from '../api/emailLinks';
import { signInErrorMessage } from '../api/errorMessages';
import { signIn } from '../api/signIn';
import { AuthCard } from '../components/AuthCard';
import { useAuth } from '../hooks/useAuth';
import { isSafeRedirect, redirectQuery } from '../safeRedirect';

function confirmErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'LINK_INVALID') {
    return 'This link has expired or was already used. Try signing in: if your email still needs confirming, you can get a new link there.';
  }
  if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') {
    return 'That isn’t this account’s password. Try again, or choose a new password: that confirms your email too.';
  }
  return signInErrorMessage(err);
}

// Opened from the email. The password shows that whoever created the account
// and whoever reads its email are the same person.
export function ConfirmEmailPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  // Set when the email is confirmed, but signing in failed.
  const [signInLink, setSignInLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    let email: string;
    try {
      ({ email } = await confirmEmail(linkToken(), password));
    } catch (err) {
      setError(confirmErrorMessage(err));
      setSubmitting(false);
      return;
    }
    const redirect = takeRedirect();
    try {
      setUser(await signIn(email, password));
      navigate(isSafeRedirect(redirect) ? redirect : '/dashboard', { replace: true });
    } catch {
      setSignInLink(`/login${redirectQuery(redirect)}`);
    }
  }

  if (signInLink) {
    return (
      <AuthCard key="done" title="Email confirmed" announce>
        <p>Your account is ready, but signing in did not work just now.</p>
        <Link to={signInLink} className="button button--primary">
          Sign in
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard key="confirm" title="Confirm your email">
      <p className="auth-card__subtitle">Enter the password you chose when you created your account.</p>
      <form onSubmit={handleSubmit}>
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
          {submitting ? 'Confirming…' : 'Confirm and sign in'}
        </button>
      </form>
      <p className="auth-card__footnote auth-card__switch">
        <Link className="tap-link" to="/login">Sign in</Link> ·{' '}
        <Link className="tap-link" to="/forgot-password">Forgot your password?</Link>
      </p>
    </AuthCard>
  );
}
