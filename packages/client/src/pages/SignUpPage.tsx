import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { register } from '../api/auth';
import { rememberRedirect } from '../afterConfirming';
import { AuthCard } from '../components/AuthCard';
import { PrivacyLink } from '../components/PrivacyLink';
import { ThemeButton } from '../components/ThemeButton';
import { ResendConfirmation } from '../components/ResendConfirmation';
import { redirectQuery } from '../safeRedirect';
import { EMAIL_MAX, NAME_MAX, PASSWORD_MAX, PASSWORD_MIN, signUpErrorMessage } from './signUpError';

export function SignUpPage() {
  // A player sent here from a tournament's sign-up link (via /login) goes
  // back to it afterwards; anyone else lands on the dashboard.
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Set once the account exists; it needs its email confirmed first.
  const [created, setCreated] = useState<{ emailSent: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Submitting disables the focused button, which drops focus to <body>;
  // put it on what changed instead, so keyboard and screen-reader users
  // carry on from there.
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { email_sent } = await register(email, name, password);
      rememberRedirect(redirect);
      setCreated({ emailSent: email_sent });
    } catch (err) {
      setError(signUpErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const signInLink = `/login${redirectQuery(redirect)}`;

  if (created) {
    return (
      <AuthCard key="created" title="Check your email" announce>
        {created.emailSent ? (
          <p>
            We sent a link to <strong>{email}</strong>. Open it and enter your password to
            finish. It can take a minute to arrive; check your spam folder too.
          </p>
        ) : (
          <p role="alert">Your account was created, but the email could not be sent.</p>
        )}
        <ResendConfirmation email={email} />
        <p className="auth-card__footnote auth-card__switch">
          Confirmed it? <Link to={signInLink}>Sign in</Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <main className="page page--centered">
      <ThemeButton corner />
      <div className="auth-card">
        <h1>Create your account</h1>
        <p className="auth-card__subtitle">Run tournaments, judge them, or sign up to play.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="name">Your name</label>
          <input
            id="name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={NAME_MAX}
            required
          />
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={EMAIL_MAX}
            required
          />
          <label htmlFor="password">Password</label>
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
          {error && (
            <p role="alert" ref={errorRef} tabIndex={-1}>
              {error}
            </p>
          )}
          <button type="submit" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>
        <p className="auth-card__footnote auth-card__switch">
          Already have an account? <Link to={signInLink}>Sign in</Link>
        </p>
        <PrivacyLink />
      </div>
    </main>
  );
}
