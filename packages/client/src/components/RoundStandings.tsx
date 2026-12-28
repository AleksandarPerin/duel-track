import type { Standing } from '@dueltrack/shared';
import { formatPercent } from '../format';
import { PublishStandings } from './PublishStandings';

// The standings section of a round's page.
export function RoundStandings({
  tournamentId,
  roundNumber,
  phase,
  standings,
  fromCache,
  isOrganizer,
  isOnline,
  nameFor,
  onPublished,
}: {
  tournamentId: string;
  roundNumber: number;
  phase: string;
  standings: Standing[];
  fromCache: boolean;
  isOrganizer: boolean;
  isOnline: boolean;
  nameFor: (playerId: string) => string;
  onPublished: (roundNumber: number) => void;
}) {
  return (
    <section>
      <h2>Standings</h2>
      {standings.length === 0 && (
        <p>
          {phase === 'elimination'
            ? 'Elimination rounds have no standings — the bracket decides who advances.'
            : 'Standings not yet available for this round.'}
        </p>
      )}
      {standings.length > 0 && !fromCache && isOrganizer && (
        <PublishStandings
          tournamentId={tournamentId}
          roundNumber={roundNumber}
          isPublished={standings[0].is_published}
          isOnline={isOnline}
          onPublished={onPublished}
        />
      )}
      {standings.length > 0 && !isOrganizer && !standings[0].is_published && (
        <p>Not published yet: only the organizer and judges can see these.</p>
      )}
      <div className="table-scroll">
        <table className="standings-table">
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
  );
}
