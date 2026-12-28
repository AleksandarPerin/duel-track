import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteAccount, getAccount } from '../api/account';
import { loadErrorMessage } from '../api/errorMessages';
import { getSessionUserId, setSessionUserId } from '../api/sessionUser';
import { AppHeader } from '../components/AppHeader';
import { AuthCard } from '../components/AuthCard';
import { PrivacyLink } from '../components/PrivacyLink';
import { useAuth } from '../hooks/useAuth';
import { clearCachedNames } from '../offline/standingsCache';
import { countUnsentForUser, flushQueue } from '../offline/syncQueue';
import { deleteAccountErrorMessage, unsentMessage } from './deleteAccountError';
import { PASSWORD_MAX } from './signUpError';
import '../styles/layout.css';

// As someone with an account, I can see what is stored about me and delete it.
export function AccountPage() {
  const { setUser } = useAuth();
  const [account, setAccount] = useState<{ display_name: string; email: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getAccount().then(setAccount, (err) => setLoadError(loadErrorMessage(err, 'This page')));
  }, []);
  useEffect(() => {
    if (asking) passwordRef.current?.focus();
  }, [asking]);

  async function handleDelete(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      // Results entered offline can't be sent once the account is gone.
      const userId = getSessionUserId();
      await flushQueue().catch(() => {});
      const unsent = userId ? await countUnsentForUser(userId).catch(() => 0) : 0;
      if (unsent > 0) {
        setError(unsentMessage(unsent));
        return;
      }
      await deleteAccount(password);
      await clearCachedNames().catch(() => {});
      setUser(null);
      setSessionUserId(null);
      setDeleted(true);
    } catch (err) {
      setError(deleteAccountErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (deleted) {
    return (
      <AuthCard title="Your account was deleted" announce>
        <p>Your name and email address are gone. Past results stay, under “Deleted player”.</p>
        <p>
          Still playing somewhere under a name you gave without the account? That name stays until 3 months after the
          event, or until you ask the organizer to delete it.
        </p>
        <p className="auth-card__footnote auth-card__switch">
          <Link className="tap-link" to="/signup">Create a new account</Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <>
      <AppHeader />
      <main className="page">
        <p>
          <Link className="tap-link" to="/dashboard">← Your tournaments</Link>
        </p>
        <h1>Your account</h1>
        {loadError && <p role="alert">{loadError}</p>}
        {!loadError && !account && <p>Loading…</p>}
        {account && (
          <>
            <p className="account-page__who">
              {account.display_name}
              <br />
              {account.email}
            </p>
            <h2>Delete my account</h2>
            <p>
              This removes your name, email address and password, and can’t be undone. Results of events you played in
              stay, under “Deleted player”. If you are in an event that is still going, you are dropped from it.
              Tournaments you created but never started are deleted.
            </p>
            {asking ? (
              <form onSubmit={handleDelete} className="form-card">
                <label htmlFor="delete-password">Your password</label>
                <input
                  id="delete-password"
                  ref={passwordRef}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={PASSWORD_MAX}
                  required
                />
                {error && <p role="alert">{error}</p>}
                <button type="submit" className="button button--primary" disabled={busy}>
                  {busy ? 'Deleting…' : 'Delete for good'}
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => {
                    setAsking(false);
                    setPassword('');
                    setError(null);
                  }}
                >
                  Keep my account
                </button>
              </form>
            ) : (
              <button type="button" className="button" onClick={() => setAsking(true)}>
                Delete my account
              </button>
            )}
            <PrivacyLink />
          </>
        )}
      </main>
    </>
  );
}
