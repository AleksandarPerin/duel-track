import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { takeRedirect } from '../afterConfirming';
import { ApiError } from '../api/client';
import { linkToken, resetPassword } from '../api/emailLinks';
import { AuthCard } from '../components/AuthCard';
import { redirectQuery } from '../safeRedirect';
import { PASSWORD_MAX, PASSWORD_MIN, newPasswordErrorMessage } from './signUpError';

// Opened from the email sent by ForgotPasswordPage.
export function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [signInLink, setSignInLink] = useState<string | null>(null); // set: done
  const [error, setError] = useState<string | null>(null);
  const [linkInvalid, setLinkInvalid] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLinkInvalid(false);
    setSubmitting(true);
    try {
      await resetPassword(linkToken(), password);
      setSignInLink(`/login${redirectQuery(takeRedirect())}`);
    } catch (err) {
      setLinkInvalid(err instanceof ApiError && err.code === 'LINK_INVALID');
      setError(newPasswordErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (signInLink) {
    return (
      <AuthCard key="done" title="Password changed" announce>
        <p>You were signed out everywhere. Sign in with your new password.</p>
        <Link to={signInLink} className="button button--primary">
          Sign in
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard key="form" title="Choose a new password">
      <form onSubmit={handleSubmit}>
        <label htmlFor="password">New password</label>
        <p id="password-hint" className="field-hint">
          At least {PASSWORD_MIN} characters; avoid common passwords.
        </p>
        <input
          id="password"
          type="password"
          autoComplete="new-password"
          aria-describedby="password-hint"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={PASSWORD_MIN}
          maxLength={PASSWORD_MAX}
          required
        />
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="button button--primary" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save new password'}
        </button>
      </form>
      {linkInvalid && (
        <p className="auth-card__footnote auth-card__switch">
          <Link className="tap-link" to="/forgot-password">Get a new link</Link>
        </p>
      )}
    </AuthCard>
  );
}
