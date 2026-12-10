import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { register } from '../api/auth';
import { signIn } from '../api/signIn';
import { useAuth } from '../hooks/useAuth';
import { isSafeRedirect, redirectQuery } from '../safeRedirect';
import { EMAIL_MAX, NAME_MAX, PASSWORD_MAX, PASSWORD_MIN, signUpErrorMessage } from './signUpError';

export function SignUpPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  // A player sent here from a tournament's sign-up link (via /login) goes
  // back to it afterwards; anyone else lands on the dashboard.
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The account exists but signing in failed (network blip, rate limit):
  // creating it again would only say EMAIL_TAKEN, so send them to sign in.
  const [created, setCreated] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Submitting disables the focused button, which drops focus to <body>;
  // put it on what changed instead, so keyboard and screen-reader users
  // carry on from there.
  const errorRef = useRef<HTMLParagraphElement>(null);
  const createdRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  useEffect(() => {
    if (created) createdRef.current?.focus();
  }, [created]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register(email, name, password);
    } catch (err) {
      setError(signUpErrorMessage(err));
      setSubmitting(false);
      return;
    }
    try {
      const user = await signIn(email, password);
      setUser(user);
      navigate(isSafeRedirect(redirect) ? redirect : '/dashboard', { replace: true });
    } catch {
      setCreated(true);
      setSubmitting(false);
    }
  }

  const signInLink = `/login${redirectQuery(redirect)}`;

  if (created) {
    return (
      <main className="page page--centered">
        <div className="auth-card">
          <h1 ref={createdRef} tabIndex={-1}>
            Account created
          </h1>
          <p role="alert">Your account was created, but signing in did not work just now.</p>
          <Link to={signInLink} className="button button--primary">
            Sign in
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page page--centered">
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
      </div>
    </main>
  );
}
