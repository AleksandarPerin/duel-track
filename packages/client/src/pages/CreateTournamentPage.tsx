import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../styles/layout.css';
import './CreateTournamentPage.css';
import type { RELLevel, TournamentFormat } from '@dueltrack/shared';
import { AppHeader } from '../components/AppHeader';
import { createTournament } from '../api/tournaments';
import { getMyAssignments } from '../api/profile';
import { ApiError } from '../api/client';
import {
  NAME_MAX,
  ROUNDS_MAX,
  ROUNDS_MIN,
  TOP_CUTS,
  VENUE_MAX,
  createTournamentErrorMessage,
  roundPlan,
  scheduledAtIso,
  type TopCut,
} from './createTournament';

const FORMATS: Array<[TournamentFormat, string]> = [
  ['standard', 'Standard'],
  ['pioneer', 'Pioneer'],
  ['modern', 'Modern'],
  ['legacy', 'Legacy'],
  ['vintage', 'Vintage'],
  ['draft', 'Draft'],
  ['sealed', 'Sealed'],
];
const RELS: Array<[RELLevel, string]> = [
  ['regular', 'Regular'],
  ['competitive', 'Competitive'],
  ['professional', 'Professional'],
];
const TOP_CUT_LABELS: Record<TopCut, string> = { 0: 'No cut', 2: 'Top 2', 4: 'Top 4', 8: 'Top 8' };

function parsePlayers(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

// MTR Appendix E only distinguishes a booster-draft Top 8 for Limited events
// of 9–16 players.
function boosterDraftApplies(format: TournamentFormat | '', players: number): boolean {
  return (format === 'draft' || format === 'sealed') && players >= 9 && players <= 16;
}

export function CreateTournamentPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [format, setFormat] = useState<TournamentFormat | ''>('');
  const [rel, setRel] = useState<RELLevel>('regular');
  const [venue, setVenue] = useState('');
  const [when, setWhen] = useState('');
  // Only used to suggest rounds and top cut; never sent to the server.
  const [expected, setExpected] = useState('');
  const [boosterDraftTop8, setBoosterDraftTop8] = useState(false);
  const [rounds, setRounds] = useState('');
  const [topCut, setTopCut] = useState<TopCut>(0);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Signed-out (or expired) visitors are sent to sign in before they type
  // anything, not after: apiRequest's 401 handling redirects with
  // ?redirect=/tournaments/new. There is no /auth/me yet, so the cheapest
  // signed-in GET stands in for it. Offline or a server error: show the form.
  const [sessionChecked, setSessionChecked] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getMyAssignments()
      .then(() => !cancelled && setSessionChecked(true))
      .catch((err) => {
        if (!cancelled && !(err instanceof ApiError && err.status === 401)) setSessionChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const players = parsePlayers(expected);
  const offerBoosterDraft = boosterDraftApplies(format, players);
  // The box only counts while it is shown: ticked, then hidden by a format
  // or player-count change, it must not keep changing the suggestion.
  const plan = roundPlan(players, { boosterDraftTop8: offerBoosterDraft && boosterDraftTop8 });
  const planNote =
    plan?.note ??
    (Number.isNaN(players) ? '' : `No MTR suggestion for ${expected.trim()} players; set the rounds and top cut yourself.`);

  // A new suggestion fills both fields; the TO's own edits stick until the
  // player count or booster-draft box changes, or a format change turns the
  // booster-draft rule on or off.
  function applyPlan(next: { expected?: string; format?: TournamentFormat | ''; booster?: boolean }) {
    const n = parsePlayers(next.expected ?? expected);
    const booster = boosterDraftApplies(next.format ?? format, n) && (next.booster ?? boosterDraftTop8);
    const suggestion = roundPlan(n, { boosterDraftTop8: booster });
    if (suggestion) {
      setRounds(String(suggestion.totalRounds));
      setTopCut(suggestion.topCut);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!format) return; // the required <select> already stops this
    setError(null);
    setSubmitting(true);
    try {
      await createTournament({
        name,
        format,
        rel_level: rel,
        venue: venue.trim() === '' ? undefined : venue,
        scheduled_at: scheduledAtIso(when),
        total_rounds: Number(rounds),
        top_cut: topCut,
      });
      navigate('/dashboard');
    } catch (err) {
      setError(createTournamentErrorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <>
      <AppHeader />
      <main className="page">
        <p>
          <Link to="/dashboard">← Your tournaments</Link>
        </p>
        <h1>Create a tournament</h1>
        {!sessionChecked ? (
          <p>Checking your session…</p>
        ) : (
        <form onSubmit={handleSubmit} className="form-card">
          <label htmlFor="t-name">Tournament name</label>
          <input id="t-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} required />

          <label htmlFor="t-format">Format</label>
          <select id="t-format" value={format} onChange={(e) => {
              const next = e.target.value as TournamentFormat;
              setFormat(next);
              // Only a change that turns the booster-draft rule on or off
              // changes the suggestion; otherwise keep the TO's own values.
              if (boosterDraftApplies(next, players) !== offerBoosterDraft && boosterDraftTop8) {
                applyPlan({ format: next });
              }
            }} required>
            <option value="" disabled>
              Choose a format
            </option>
            {FORMATS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          <label htmlFor="t-rel">REL</label>
          <select id="t-rel" value={rel} onChange={(e) => setRel(e.target.value as RELLevel)}>
            {RELS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          <label htmlFor="t-venue">Venue (optional)</label>
          <input id="t-venue" value={venue} onChange={(e) => setVenue(e.target.value)} maxLength={VENUE_MAX} />

          <label htmlFor="t-when">Date and start time (optional)</label>
          <input id="t-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />

          <fieldset className="form-group">
            <legend>Rounds</legend>
            <label htmlFor="t-expected">Expected players</label>
            <p id="t-expected-hint" className="field-hint">
              Used to suggest the rounds and top cut below; you can change them.
            </p>
            <input
              id="t-expected"
              type="number"
              inputMode="numeric"
              aria-describedby="t-expected-hint"
              value={expected}
              onChange={(e) => {
                setExpected(e.target.value);
                applyPlan({ expected: e.target.value });
              }}
            />
            {offerBoosterDraft && (
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={boosterDraftTop8}
                  onChange={(e) => {
                    setBoosterDraftTop8(e.target.checked);
                    applyPlan({ booster: e.target.checked });
                  }}
                />
                The Top 8 is a booster draft
              </label>
            )}
            <p id="t-plan" className="field-hint" aria-live="polite">
              {planNote}
            </p>

            <label htmlFor="t-rounds">Swiss rounds</label>
            <input
              id="t-rounds"
              type="number"
              inputMode="numeric"
              min={ROUNDS_MIN}
              max={ROUNDS_MAX}
              step={1}
              aria-describedby={planNote ? 't-plan' : undefined}
              value={rounds}
              onChange={(e) => setRounds(e.target.value)}
              required
            />

            <label htmlFor="t-cut">Top cut</label>
            <select id="t-cut" aria-describedby={planNote ? 't-plan' : undefined} value={topCut} onChange={(e) => setTopCut(Number(e.target.value) as TopCut)}>
              {TOP_CUTS.map((cut) => (
                <option key={cut} value={cut}>
                  {TOP_CUT_LABELS[cut]}
                </option>
              ))}
            </select>
          </fieldset>

          {error && (
            <p role="alert" ref={errorRef} tabIndex={-1}>
              {error}
            </p>
          )}
          <button type="submit" className="button button--primary" disabled={submitting}>
            {submitting ? 'Creating tournament…' : 'Create tournament'}
          </button>
        </form>
        )}
      </main>
    </>
  );
}
