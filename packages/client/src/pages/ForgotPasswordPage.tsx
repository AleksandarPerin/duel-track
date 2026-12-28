import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rememberRedirect } from '../afterConfirming';
import { requestPasswordReset } from '../api/emailLinks';
import { emailErrorMessage } from '../api/errorMessages';
import { AuthCard } from '../components/AuthCard';
import { redirectQuery } from '../safeRedirect';
import { EMAIL_MAX } from './signUpError';

export function ForgotPasswordPage() {
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      // Without one, an earlier sign-up's way back stays.
      if (redirect) rememberRedirect(redirect);
      setSent(true);
    } catch (err) {
      setError(emailErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const backToSignIn = (
    <p className="auth-card__footnote auth-card__switch">
      <Link className="tap-link" to={`/login${redirectQuery(redirect)}`}>Back to sign in</Link>
    </p>
  );

  if (sent) {
    return (
      <AuthCard key="sent" title="Check your email" announce>
        <p>
          If <strong>{email}</strong> has a DuelTrack account, a link to choose a new password is on its way. It works
          for 1 hour. Check your spam folder too.
        </p>
        {backToSignIn}
      </AuthCard>
    );
  }
  return (
    <AuthCard key="form" title="Forgot your password?">
      <p className="auth-card__subtitle">We’ll email you a link to choose a new one.</p>
      <form onSubmit={handleSubmit}>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          maxLength={EMAIL_MAX}
          required
        />
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="button button--primary" disabled={submitting}>
          {submitting ? 'Sending…' : 'Email me a link'}
        </button>
      </form>
      {backToSignIn}
    </AuthCard>
  );
}
