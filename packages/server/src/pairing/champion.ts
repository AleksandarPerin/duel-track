import { pool } from '../db/pool';

// Who won a finished top cut; null before that, and for Swiss-only events
// (their winner is first in the final standings). The same rule that ends the
// bracket (advanceEliminationRound): the one player left who won, or had a
// bye in, the last round and has not dropped. So not always the winner of a
// final: when a semi-final winner drops, the other one wins the event.
export async function getChampion(tournamentId: string): Promise<string | null> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT COALESCE(u.display_name, tp.guest_name) AS name
     FROM tournaments t
     JOIN rounds r ON r.tournament_id = t.id AND r.round_number = t.current_round AND r.phase = 'elimination'
     JOIN pairings p ON p.round_id = r.id
     LEFT JOIN results res ON res.pairing_id = p.id
     JOIN tournament_players tp ON tp.status = 'active' AND tp.id =
       CASE WHEN p.is_bye OR res.outcome = 'player1_win' THEN p.player1_id
            WHEN res.outcome = 'player2_win' THEN p.player2_id END
     LEFT JOIN users u ON u.id = tp.user_id
     WHERE t.id = $1 AND t.status IN ('completed', 'archived')`,
    [tournamentId],
  );
  return rows.length === 1 ? rows[0]!.name : null;
}
