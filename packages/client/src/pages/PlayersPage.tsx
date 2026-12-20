import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MIN_PLAYERS, type Tournament, type TournamentPlayerView } from '@dueltrack/shared';
import { AppHeader } from '../components/AppHeader';
import { ApiError } from '../api/client';
import { addGuestPlayer, getPlayers, getTournament, openRegistration, removePlayer } from '../api/tournaments';
import { getSessionUserId } from '../api/sessionUser';
import { RoundsSection } from './RoundsSection';
import { DropPanel } from './DropPanel';
import { canDropPlayers, dropErrorMessage, dropOutcomeLine, droppedLabel, startedCountLine } from './dropPlayer';
import type { DropPlayerResponse } from '../api/tournaments';
import { PLAYER_NAME_MAX, playerCountLine, playerListAccess, playersErrorMessage } from './managePlayers';
import '../styles/layout.css';
import './PlayersPage.css';

// As a TO, I add walk-in players one after another (name, optional email)
// and remove one who leaves before the start. Judges see the list read-only
// (the server would refuse their changes anyway); after the start it is
// read-only for everyone (dropping mid-event is a separate action).
export function PlayersPage() {
  const { tournamentId = '' } = useParams();
  const navigate = useNavigate();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [players, setPlayers] = useState<TournamentPlayerView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  // Set when an add or remove found the list locked (started elsewhere):
  // the control that had focus is gone, so the reason takes focus instead.
  const noteRef = useRef<HTMLParagraphElement>(null);
  const [focusReplacement, setFocusReplacement] = useState(false);
  // Drop: whose panel is open, and where focus goes when it closes.
  const [dropping, setDropping] = useState<string | null>(null);
  const [focusAfterDrop, setFocusAfterDrop] = useState<{ id: string; to: 'button' | 'label' } | null>(null);
  const dropButtons = useRef(new Map<string, HTMLButtonElement>());
  const droppedLabels = useRef(new Map<string, HTMLSpanElement>());

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const refresh = useCallback(async () => {
    const [t, list] = await Promise.all([getTournament(tournamentId), getPlayers(tournamentId)]);
    setTournament(t);
    setPlayers(list);
  }, [tournamentId]);

  useEffect(() => {
    let cancelled = false;
    // A 401 is handled by apiRequest (sign in, then back here).
    Promise.all([getTournament(tournamentId), getPlayers(tournamentId)])
      .then(([t, list]) => {
        if (cancelled) return;
        setTournament(t);
        setPlayers(list);
      })
      .catch((err) => {
        if (!cancelled && !(err instanceof ApiError && err.status === 401)) setLoadError(playersErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [tournamentId]);

  // The server may have moved on (started, player removed elsewhere):
  // reload so the page shows what is true now. A failed reload keeps the
  // current list; the error message already says what went wrong.
  async function afterError(err: unknown) {
    if (err instanceof ApiError && (err.code === 'TOURNAMENT_NOT_EDITABLE' || err.code === 'PLAYER_NOT_FOUND')) {
      const refreshed = await refresh().then(() => true, () => false);
      // Started meanwhile: the refreshed page says so in place of the form,
      // so an alert repeating it would only be noise.
      if (refreshed && err.code === 'TOURNAMENT_NOT_EDITABLE') {
        setFocusReplacement(true);
        return;
      }
    }
    setError(playersErrorMessage(err));
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus('');
    setBusy(true);
    // On slow wifi the TO may type the next name before this one is saved:
    // only clear the fields if they still hold what was sent.
    const sentName = name;
    const sentEmail = email;
    try {
      const added = await addGuestPlayer(tournamentId, sentName, sentEmail.trim() || undefined);
      setPlayers((list) => [...(list ?? []), added].sort((a, b) => a.sort_seed - b.sort_seed));
      setName((current) => (current === sentName ? '' : current));
      setEmail((current) => (current === sentEmail ? '' : current));
      setStatus(`Added ${added.display_name}.`);
      nameRef.current?.focus();
    } catch (err) {
      await afterError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(player: TournamentPlayerView) {
    setError(null);
    setStatus('');
    setBusy(true);
    try {
      await removePlayer(tournamentId, player.id);
      setPlayers((list) => (list ?? []).filter((p) => p.id !== player.id));
      setStatus(`Removed ${player.display_name}.`);
      // The Remove button that had focus is gone; carry on from the form.
      nameRef.current?.focus();
    } catch (err) {
      await afterError(err);
    } finally {
      setBusy(false);
    }
  }

  const access = tournament ? playerListAccess(tournament, getSessionUserId()) : { editable: false, note: null };
  const editable = access.editable;
  useEffect(() => {
    if (!focusReplacement) return;
    noteRef.current?.focus();
    setFocusReplacement(false);
  }, [focusReplacement, tournament]);

  const dropAllowed = tournament ? canDropPlayers(tournament, getSessionUserId()) : false;
  useEffect(() => {
    if (!focusAfterDrop) return;
    const el = (focusAfterDrop.to === 'button' ? dropButtons : droppedLabels).current.get(focusAfterDrop.id);
    el?.focus();
    setFocusAfterDrop(null);
  }, [focusAfterDrop, players]);

  function handleDropped(player: TournamentPlayerView, result: DropPlayerResponse) {
    const opponentId = result.auto_result?.opponent_id;
    const opponentName = opponentId ? (players ?? []).find((p) => p.id === opponentId)?.display_name ?? 'Their opponent' : null;
    setDropping(null);
    setPlayers((list) =>
      (list ?? []).map((p) => (p.id === player.id ? { ...p, status: 'dropped', drop_round: result.drop_round } : p)),
    );
    setStatus(dropOutcomeLine(player.display_name, result.drop_round, opponentName, result.auto_result));
    setFocusAfterDrop({ id: player.id, to: 'label' });
  }

  // The list may be stale (dropped elsewhere, tournament finished): reload
  // it, and say what happened in the page alert.
  async function handleDropError(err: unknown) {
    setDropping(null);
    setStatus('');
    if (err instanceof ApiError && ['PLAYER_NOT_ACTIVE', 'PLAYER_NOT_FOUND', 'TOURNAMENT_NOT_IN_PROGRESS', 'DROPPER_WON_GAME_REQUIRED', 'NO_PLAYER_LEFT_TO_ADVANCE'].includes(err.code)) {
      await refresh().catch(() => {});
    }
    setError(dropErrorMessage(err));
  }

  // The rounds form found the tournament started elsewhere; it says so
  // itself once the page shows the started state.
  function roundsLocked(): Promise<boolean> {
    return refresh().then(() => true, () => false);
  }

  async function handleOpenSignups() {
    setError(null);
    setStatus('');
    setBusy(true);
    try {
      await openRegistration(tournamentId);
      navigate(`/t/${tournamentId}/registrations`);
    } catch (err) {
      // Already opened on another device: the TO's goal is met, so go on
      // to the link rather than report an error.
      if (err instanceof ApiError && err.code === 'TOURNAMENT_NOT_EDITABLE') {
        const now = await getTournament(tournamentId).catch(() => null);
        if (now?.status === 'registration') {
          navigate(`/t/${tournamentId}/registrations`);
          return;
        }
      }
      await afterError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <AppHeader />
      <main className="page">
        <p>
          <Link to="/dashboard">← Your tournaments</Link>
        </p>
        <h1>Players</h1>
        {loadError && <p role="alert">{loadError}</p>}
        {!loadError && (!tournament || !players) && <p>Loading players…</p>}
        {tournament && players && (
          <>
            <p className="players-page__tournament">{tournament.name}</p>
            <p>
              {tournament.status === 'draft' || tournament.status === 'registration'
                ? playerCountLine(players.length)
                : startedCountLine(players, tournament.status)}
              {editable && players.length >= MIN_PLAYERS && (
                <>
                  {' '}
                  <Link to="/dashboard">Start it from your dashboard</Link>
                </>
              )}
            </p>

            <RoundsSection
              tournament={tournament}
              editable={editable}
              playerCount={players.length}
              onSaved={setTournament}
              // Not setError: an add/remove error stays until the next
              // add/remove; the rounds form shows its own errors.
              onStatus={setStatus}
              onLocked={roundsLocked}
            />

            {editable && tournament.status === 'draft' && (
              <section className="players-page__signups" aria-labelledby="signups-heading">
                <h2 id="signups-heading">Sign-ups</h2>
                <p>
                  Let players sign up themselves with a link you share; you approve each one. Sign-ups stay open
                  until you start the tournament.
                </p>
                <button type="button" className="button" disabled={busy} onClick={handleOpenSignups}>
                  Open sign-ups
                </button>
              </section>
            )}
            {editable && tournament.status === 'registration' && (
              <p>
                <Link to={`/t/${tournamentId}/registrations`}>
                  Sign-up link and requests
                </Link>
              </p>
            )}

            {editable ? (
              <form onSubmit={handleAdd} className="form-card players-page__add">
                <label htmlFor="p-name">Player name</label>
                <input
                  id="p-name"
                  ref={nameRef}
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={PLAYER_NAME_MAX}
                  required
                />
                <label htmlFor="p-email">Email (optional)</label>
                <input
                  id="p-email"
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={255}
                />
                <button type="submit" className="button button--primary" disabled={busy}>
                  Add player
                </button>
              </form>
            ) : (
              <p className="players-page__locked" ref={noteRef} tabIndex={-1}>
                {access.note}
              </p>
            )}
            {dropAllowed && <p>A player who leaves can be dropped with Drop next to their name.</p>}

            {error && (
              <p role="alert" ref={errorRef} tabIndex={-1}>
                {error}
              </p>
            )}
            <p role="status" className={status ? 'players-page__status' : 'visually-hidden'}>
              {status}
            </p>

            {players.length > 0 && (
              <ol className="player-list" aria-label="Players in seed order">
                {players.map((p) => (
                  <li key={p.id} className="player-list__item">
                    <span className="player-list__seed">{p.sort_seed}</span>
                    <span className="player-list__name">{p.display_name}</span>
                    {p.status !== 'active' && (
                      <span
                        className="player-list__dropped"
                        tabIndex={-1}
                        ref={(el) => {
                          if (el) droppedLabels.current.set(p.id, el);
                          else droppedLabels.current.delete(p.id);
                        }}
                      >
                        <span className="visually-hidden">{p.display_name}: </span>
                        {droppedLabel(p.drop_round)}
                      </span>
                    )}
                    {dropAllowed && p.status === 'active' && dropping !== p.id && (
                      <button
                        type="button"
                        className="player-list__action"
                        disabled={dropping !== null}
                        aria-label={`Drop ${p.display_name}`}
                        ref={(el) => {
                          if (el) dropButtons.current.set(p.id, el);
                          else dropButtons.current.delete(p.id);
                        }}
                        onClick={() => {
                          setError(null);
                          setStatus('');
                          setDropping(p.id);
                        }}
                      >
                        Drop
                      </button>
                    )}
                    {dropping === p.id && (
                      <DropPanel
                        tournamentId={tournamentId}
                        player={p}
                        players={players}
                        onCancel={() => {
                          setDropping(null);
                          setFocusAfterDrop({ id: p.id, to: 'button' });
                        }}
                        onDropped={(result) => handleDropped(p, result)}
                        onError={handleDropError}
                      />
                    )}
                    {editable && (
                      <button
                        type="button"
                        className="player-list__action"
                        disabled={busy}
                        aria-label={`Remove ${p.display_name}`}
                        onClick={() => handleRemove(p)}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </main>
    </>
  );
}
