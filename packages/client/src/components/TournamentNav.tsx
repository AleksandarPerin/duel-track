import { Link } from 'react-router-dom';

// The way around a running event: every round so far and, for the
// organizer, the players (where someone is dropped) and the judges.
export function TournamentNav({
  tournamentId,
  roundNumber,
  currentRound,
  isOrganizer,
}: {
  tournamentId: string;
  roundNumber: number;
  currentRound: number;
  isOrganizer: boolean;
}) {
  const rounds = Array.from({ length: Math.max(currentRound, roundNumber) }, (_, i) => i + 1);
  return (
    <nav className="tournament-nav" aria-label="Tournament">
      {rounds.map((n) => (
        <Link key={n} className="button" to={`/t/${tournamentId}/r/${n}`} aria-current={n === roundNumber ? 'page' : undefined}>
          Round {n}
        </Link>
      ))}
      {isOrganizer && (
        <>
          <Link className="button" to={`/t/${tournamentId}/players`}>
            Players
          </Link>
          <Link className="button" to={`/t/${tournamentId}/judges`}>
            Judges
          </Link>
        </>
      )}
    </nav>
  );
}
