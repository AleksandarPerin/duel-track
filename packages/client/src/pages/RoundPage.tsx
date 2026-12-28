import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Result, ResultInput, Standing, TournamentPlayerView } from '@dueltrack/shared';
import { getPairings, PairingsResponse } from '../api/pairings';
import { useConflicts } from './useConflicts';
import { type CacheFallback, cacheBannerText, loadPlayersWithFallback, loadStandingsWithFallback } from './roundData';
import { ApiError } from '../api/client';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getQueuedStatusForTournament, QUEUE_UPDATED_EVENT, QueuedStatusEntry } from '../offline/syncQueue';
import { AppHeader } from '../components/AppHeader';
import { formatPercent } from '../format';
import { RoundTimer } from '../components/RoundTimer';
import { PublishStandings } from '../components/PublishStandings';
import { renderResultCell } from '../components/ResultEntry';
import { AdvanceRound } from '../components/AdvanceRound';
import { TournamentNav } from '../components/TournamentNav';
import type { AdvanceRoundResponse } from '../api/pairings';

export function RoundPage() {
  const { tournamentId, roundNumber } = useParams<{ tournamentId: string; roundNumber: string }>();
  const roundNum = Number(roundNumber);
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();
  // Set by a successful "Close round" on the previous round's page, so this
  // page can say so — and, for a Swiss round, point back to publish its
  // standings (elimination rounds never get standings).
  const navState = useLocation().state as { closedRound?: number; closedPhase?: string } | null;
  const closedRound = navState?.closedRound;
  const closedPhase = navState?.closedPhase;
  const [reloadKey, setReloadKey] = useState(0);
  // Closing the last round has no next page to go to: this page reloads in
  // place and shows the completion note for the round that was closed.
  const [completedNote, setCompletedNote] = useState<{ round: number; phase: string } | null>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  // Bumped by every full load (round change, reload) and every results
  // check; a check's response only applies if nothing newer started since.
  // Bumped in effects/handlers, never during render, so a render React
  // discards (concurrent navigation) can't move it.
  const generation = useRef(0);
  const loadingRef = useRef(true);
  const playersLoaded = useRef<CacheFallback<TournamentPlayerView[]> | null>(null);
  // The round this page shows now: a reply for one the user has left must
  // not replace it.
  const shownRound = useRef('');

  const [playersById, setPlayersById] = useState<Map<string, string>>(new Map());
  const [pairingsData, setPairingsData] = useState<PairingsResponse | null>(null);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [standingsFromCache, setStandingsFromCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enteredPairingIds, setEnteredPairingIds] = useState<Set<string>>(new Set());
  const [cacheBanner, setCacheBanner] = useState<string | null>(null);
  const [queuedStatus, setQueuedStatus] = useState<Map<string, QueuedStatusEntry>>(new Map());
  const queuedStatusRef = useRef<Map<string, QueuedStatusEntry>>(new Map());
  const conflicts = useConflicts(tournamentId, pairingsData?.pairings, queuedStatus);

  // Reflects results queued while offline (including ones queued on a prior
  // visit, before this page ever loaded) and keeps that view live as
  // flushQueue() drains the queue in the background.
  useEffect(() => {
    if (!tournamentId) return;
    let cancelled = false;
    const refresh = () => {
      getQueuedStatusForTournament(tournamentId).then((status) => {
        if (cancelled) return;
        // A pairing that was queued before this refresh but isn't anymore
        // was deleted by flushQueue() after a successful sync (the only path
        // that deletes rather than updating status) — reflect it as entered
        // rather than falling through to showing the entry form again.
        // One the server refused as already recorded has a result as well; the
        // record stays, so that its row can show both scores.
        const resolved = [
          ...[...queuedStatusRef.current.keys()].filter((id) => !status.has(id)),
          ...[...status].filter(([, q]) => q.status === 'conflict' && !q.otherUser).map(([id]) => id),
        ];
        if (resolved.length > 0) {
          setEnteredPairingIds((prev) => {
            const next = new Set(prev);
            resolved.forEach((id) => next.add(id));
            return next;
          });
        }
        queuedStatusRef.current = status;
        setQueuedStatus(status);
      });
    };
    refresh();
    window.addEventListener(QUEUE_UPDATED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(QUEUE_UPDATED_EVENT, refresh);
    };
  }, [tournamentId]);

  useEffect(() => {
    if (!tournamentId || !roundNum) return;
    let cancelled = false;
    generation.current++;
    shownRound.current = `${tournamentId}/${roundNum}`;
    setLoading(true);
    setLoadError(null);

    Promise.all([
      loadPlayersWithFallback(tournamentId),
      // Pairings has no offline cache in this step's scope — it's fetched
      // fresh every time, same as before.
      getPairings(tournamentId, roundNum),
      loadStandingsWithFallback(tournamentId, roundNum),
    ])
      .then(([playersResult, pairings, standingsResult]) => {
        if (cancelled) return;
        playersLoaded.current = playersResult;
        setPlayersById(new Map(playersResult.data.map((p) => [p.id, p.display_name])));
        setPairingsData(pairings);
        setStandings(standingsResult.data);
        setStandingsFromCache(standingsResult.fromCache);
        // Seeds from the server's view of "already has a result" — without
        // this, a reload (routine on mobile: OS backgrounding, PWA
        // relaunch, an autoUpdate reload) would forget every result already
        // recorded in a prior session and show the blank form again.
        setEnteredPairingIds(
          (prev) =>
            new Set([...prev, ...pairings.pairings.filter((p) => p.has_result).map((p) => p.id)]),
        );

        setCacheBanner(cacheBannerText(playersResult, standingsResult));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError ? err.code : 'Failed to load round data.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tournamentId, roundNum, reloadKey]);

  const nameFor = useMemo(
    () => (playerId: string | undefined) => (playerId ? playersById.get(playerId) ?? playerId : ''),
    [playersById],
  );

  // Results a queued submission found already recorded by someone else
  // ('conflict') are on the server — they don't block closing the round.
  const missingResults = pairingsData
    ? pairingsData.pairings.filter(
        (p) => !p.is_bye && !enteredPairingIds.has(p.id) && queuedStatus.get(p.id)?.status !== 'conflict',
      ).length
    : 0;

  // Judges enter results on their own devices and nothing pushes them here,
  // so re-read which pairings have results (pairings only — no full reload).
  // Also picks up the round having been closed from another tab.
  async function checkForResults() {
    // A full load is already fetching fresh data (e.g. the reload a check
    // just triggered) — another check now would only trigger a second one.
    if (!tournamentId || loadingRef.current || shownRound.current !== `${tournamentId}/${roundNum}`) return;
    const gen = ++generation.current;
    try {
      const fresh = await getPairings(tournamentId, roundNum);
      if (generation.current !== gen) return;
      // Closed elsewhere (another tab or device): reload fully, so its new
      // standings and the Publish control appear — not just the status.
      if (fresh.round.status !== 'active') {
        setReloadKey((k) => k + 1);
        return;
      }
      setPairingsData(fresh);
      setEnteredPairingIds(
        (prev) => new Set([...prev, ...fresh.pairings.filter((p) => p.has_result).map((p) => p.id)]),
      );
    } catch {
      // Best-effort background refresh — the next tick or a reload retries.
    }
  }

  function showResult(pairingId: string, stored: Result) {
    // Only the score, as the pairings endpoint gives it: a correction sends
    // this back as `expected`.
    const { outcome, player1_game_wins, player2_game_wins, games_drawn } = stored;
    const result = { outcome, player1_game_wins, player2_game_wins, games_drawn };
    setPairingsData(
      (prev) => prev && { ...prev, pairings: prev.pairings.map((p) => (p.id === pairingId ? { ...p, result } : p)) },
    );
  }

  function handleSubmitted(pairingId: string, result: Result | undefined, entered: ResultInput) {
    if (!result) conflicts.add(pairingId, entered);
    setEnteredPairingIds((prev) => new Set(prev).add(pairingId));
    // From the reply, not a re-read: someone entering a whole round's results
    // would use up their pairings rate limit.
    if (result) {
      generation.current++; // a check already under way predates this result
      showResult(pairingId, result);
    }
  }

  // Entered here (synced from the offline queue, or found already recorded)
  // but with no score to show yet: re-read the round after a pause, as
  // a queue of results arrives one at a time. Only while the round is open:
  // on a closed one checkForResults reloads the page under the user.
  const unscored =
    pairingsData?.round.status === 'active'
      ? pairingsData.pairings.filter((p) => enteredPairingIds.has(p.id) && !p.result).length
      : 0;
  useEffect(() => {
    if (unscored === 0) return;
    const first = window.setTimeout(() => void checkForResults(), 1_000);
    // Until one succeeds; slowly, to stay well within the pairings rate limit.
    const retry = window.setInterval(() => void checkForResults(), 15_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(retry);
    };
  }, [unscored, tournamentId, roundNum]);

  // Re-reads pairings and standings in place (no "Loading…"), so the row that
  // was corrected keeps its message and focus. Resolves to whether that
  // worked; the correction itself is shown either way.
  async function refreshAfterCorrection(pairingId: string, corrected?: Result): Promise<boolean> {
    if (shownRound.current !== `${tournamentId}/${roundNum}` || !tournamentId) return false;
    const gen = ++generation.current;
    if (corrected) {
      showResult(pairingId, corrected);
      conflicts.settle(pairingId);
    }
    try {
      const [fresh, freshStandings] = await Promise.all([
        getPairings(tournamentId, roundNum),
        loadStandingsWithFallback(tournamentId, roundNum),
      ]);
      if (generation.current !== gen) return false; // something newer took over
      setPairingsData(fresh);
      if (freshStandings.failed) return false; // keep the ones on screen
      setStandings(freshStandings.data);
      setStandingsFromCache(freshStandings.fromCache);
      setCacheBanner(cacheBannerText(playersLoaded.current, freshStandings));
      return !freshStandings.fromCache;
    } catch {
      return false;
    }
  }

  const pollForResults =
    !!pairingsData?.viewer_is_organizer && pairingsData.round.status === 'active' && missingResults > 0 && isOnline;
  useEffect(() => {
    if (!pollForResults) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkForResults();
    }, 15_000);
    // A tab coming back to the foreground checks right away rather than
    // waiting out the rest of the interval.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkForResults();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // checkForResults only closes over tournamentId/roundNum (deps here) plus
    // refs and state setters, so it needn't be re-created on every render.
  }, [pollForResults, tournamentId, roundNum]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Land focus on the "Round N closed" / "Tournament complete" note: the
  // Close button that had focus is gone, and a status line that mounts
  // already filled in is often not announced on its own.
  useEffect(() => {
    if (!loading) noteRef.current?.focus();
  }, [loading, closedRound, completedNote]);

  function handleAdvanced(result: AdvanceRoundResponse) {
    const phase = pairingsData?.round.phase ?? 'swiss';
    if (result.completed) {
      setCompletedNote({ round: roundNum, phase });
      setReloadKey((k) => k + 1);
      return;
    }
    navigate(`/t/${tournamentId}/r/${result.round.round_number}`, {
      state: { closedRound: roundNum, closedPhase: phase },
    });
  }

  if (!tournamentId || !roundNum) {
    return (
      <>
        <AppHeader />
        <main className="page">Invalid round URL.</main>
      </>
    );
  }
  if (loading) {
    return (
      <>
        <AppHeader />
        <main className="page">Loading round…</main>
      </>
    );
  }
  if (loadError) {
    return (
      <>
        <AppHeader />
        <main className="page" role="alert">
          {loadError}
        </main>
      </>
    );
  }
  if (!pairingsData) {
    return (
      <>
        <AppHeader />
        <main className="page">No data.</main>
      </>
    );
  }

  return (
    <>
      <AppHeader />
      <main className="page">
        <TournamentNav
          tournamentId={tournamentId}
          roundNumber={roundNum}
          currentRound={pairingsData.current_round}
          isOrganizer={pairingsData.viewer_is_organizer}
        />
        <h1>
          Round {pairingsData.round.round_number} — {pairingsData.round.phase} ({pairingsData.round.status})
        </h1>
        <RoundTimer
          status={pairingsData.round.status}
          startedAt={pairingsData.round.started_at}
          timerMinutes={pairingsData.round.timer_minutes}
        />
        {!isOnline && <p role="status">Offline — results will be queued and sent once you're back online.</p>}
        {cacheBanner && <p role="status">{cacheBanner}</p>}
        {completedNote?.round === roundNum ? (
          <p ref={noteRef} role="status" tabIndex={-1}>
            Tournament complete.{' '}
            {completedNote.phase === 'elimination'
              ? 'The top cut is over. Swiss standings are on each Swiss round’s page.'
              : 'Review and publish the final standings below.'}
          </p>
        ) : (
          closedRound != null &&
          closedRound !== roundNum && (
            <p ref={noteRef} role="status" tabIndex={-1}>
              Round {closedRound} closed.{' '}
              {closedPhase === 'elimination' ? (
                'Its winners still in the event have advanced to this round.'
              ) : (
                <>
                  <Link to={`/t/${tournamentId}/r/${closedRound}`}>Review and publish its standings</Link>.
                </>
              )}
            </p>
          )
        )}
        {pairingsData.viewer_is_organizer && pairingsData.round.status === 'active' && (
          <AdvanceRound
            tournamentId={tournamentId}
            roundNumber={pairingsData.round.round_number}
            phase={pairingsData.round.phase}
            startsTopCut={pairingsData.closing_starts_top_cut}
            missingResults={missingResults}
            isOnline={isOnline}
            onCheckResults={checkForResults}
            onAdvanced={handleAdvanced}
          />
        )}

        <section>
          <h2>Pairings</h2>
          <div className="table-scroll">
            <table className="pairings-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader">Table</th>
                  <th role="columnheader">Player 1</th>
                  <th role="columnheader">Player 2</th>
                  <th role="columnheader">Result</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {pairingsData.pairings.map((pairing) => (
                  <tr key={pairing.id} role="row">
                    <td role="cell">{pairing.table_number}</td>
                    <td role="cell">{nameFor(pairing.player1_id)}</td>
                    <td role="cell">{pairing.is_bye ? 'BYE' : nameFor(pairing.player2_id)}</td>
                    <td role="cell">
                      {pairing.is_bye
                        ? '—'
                        : renderResultCell({
                            tournamentId,
                            pairing,
                            player1Name: nameFor(pairing.player1_id),
                            player2Name: nameFor(pairing.player2_id),
                            entered: enteredPairingIds.has(pairing.id),
                            attempted: conflicts.entered(pairing.id),
                            queuedStatus: queuedStatus.get(pairing.id),
                            onConflictSettled: () => conflicts.settle(pairing.id),
                            onSubmitted: (result, entered) => handleSubmitted(pairing.id, result, entered),
                            correction: {
                              allowed: pairingsData.results_correctable,
                              phase: pairingsData.round.phase,
                              closed: pairingsData.round.status !== 'active',
                              isOnline,
                              onCorrected: (corrected) => refreshAfterCorrection(pairing.id, corrected),
                            },
                          })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2>Standings</h2>
          {standings.length === 0 && (
            <p>
              {pairingsData.round.phase === 'elimination'
                ? 'Elimination rounds have no standings — the bracket decides who advances.'
                : 'Standings not yet available for this round.'}
            </p>
          )}
          {standings.length > 0 && !standingsFromCache && (
            <PublishStandings
              tournamentId={tournamentId}
              roundNumber={roundNum}
              isPublished={standings[0].is_published}
              isOnline={isOnline}
              // Matched on the rows' own round_number: a publish that resolves
              // after the URL moved to another round must not mark that round.
              onPublished={(publishedRound) =>
                setStandings((prev) =>
                  prev.map((s) => (s.round_number === publishedRound ? { ...s, is_published: true } : s)),
                )
              }
            />
          )}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Player</th>
                  <th>Points</th>
                  <th>W-L-D</th>
                  <th>OMW%</th>
                  <th>GW%</th>
                  <th>OGW%</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => (
                  <tr key={s.id}>
                    <td>{s.rank ?? '—'}</td>
                    <td>{nameFor(s.player_id)}</td>
                    <td>{s.match_points}</td>
                    <td>
                      {s.match_wins}-{s.match_losses}-{s.match_draws}
                    </td>
                    <td>{formatPercent(s.omw_percent)}</td>
                    <td>{formatPercent(s.gw_percent)}</td>
                    <td>{formatPercent(s.ogw_percent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  );
}
