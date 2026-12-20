import { pool } from '../db/pool';
import { AppError } from '../errors/AppError';

export interface DropPlayerResult {
  player_id: string;
  drop_round: number;
  auto_result: {
    pairing_id: string;
    outcome: string;
    opponent_id: string;
    player1_game_wins: number;
    player2_game_wins: number;
  } | null;
}

export async function dropPlayer(
  tournamentId: string,
  playerId: string,
  organizerId: string,
  // Whether the dropper had won a game in their unfinished match; required
  // only when there is one (MTR 2.5: then reported 2-1, otherwise 2-0).
  dropperWonGame?: boolean,
): Promise<DropPlayerResult> {
  const client = await pool.connect();
  let originalError: unknown;
  try {
    await client.query('BEGIN');

    const { rows: tRows } = await client.query<{
      organizer_id: string;
      status: string;
      current_round: string;
    }>(
      `SELECT organizer_id, status, current_round
       FROM tournaments WHERE id = $1 FOR UPDATE`,
      [tournamentId],
    );
    const t = tRows[0];
    if (!t) throw new AppError('TOURNAMENT_NOT_FOUND', 'Tournament not found');
    if (t.organizer_id !== organizerId) throw new AppError('FORBIDDEN', 'Only the organizer can drop players');
    if (t.status !== 'in_progress' && t.status !== 'top_cut') {
      throw new AppError('TOURNAMENT_NOT_IN_PROGRESS', 'Tournament is not in progress');
    }

    const { rows: pRows } = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM tournament_players
       WHERE id = $1 AND tournament_id = $2 FOR UPDATE`,
      [playerId, tournamentId],
    );
    const player = pRows[0];
    if (!player) throw new AppError('PLAYER_NOT_FOUND', 'Player not found in this tournament');
    if (player.status !== 'active') throw new AppError('PLAYER_NOT_ACTIVE', 'Player is already dropped or disqualified');

    const currentRound = Number(t.current_round);

    // Top cut: lock the player's own pairing in the active round (bye or
    // not, finished or not) before reading it, so a judge's result for it
    // can't commit between the reads below (READ COMMITTED); a result
    // entered after the lock waits and then finds the drop's own
    // auto-result. Results on other tables need no lock: they can't bring
    // the "anyone left to advance" count below to zero (an open match
    // counts both players, a finished one its winner).
    if (t.status === 'top_cut') {
      await client.query(
        `SELECT p.id FROM pairings p
         JOIN rounds r ON r.id = p.round_id
         WHERE r.tournament_id = $1 AND r.round_number = $2 AND r.status = 'active'
           AND (p.player1_id = $3 OR p.player2_id = $3)
         FOR UPDATE OF p`,
        [tournamentId, currentRound, playerId],
      );
    }

    // Find open (no result) non-bye pairing for this player in the active round
    const { rows: openPairings } = await client.query<{
      id: string;
      player1_id: string;
      player2_id: string;
    }>(
      `SELECT p.id, p.player1_id, p.player2_id
       FROM pairings p
       JOIN rounds r ON r.id = p.round_id
       LEFT JOIN results res ON res.pairing_id = p.id
       WHERE r.tournament_id = $1 AND r.round_number = $2 AND r.status = 'active'
         AND p.is_bye = FALSE AND res.id IS NULL
         AND (p.player1_id = $3 OR p.player2_id = $3)
       FOR UPDATE OF p`,
      [tournamentId, currentRound, playerId],
    );

    let autoResult: DropPlayerResult['auto_result'] = null;

    if (openPairings.length > 0) {
      const pairing = openPairings[0]!;
      // (Sent when there is no open match, dropper_won_game is ignored.)
      if (dropperWonGame === undefined) {
        throw new AppError(
          'DROPPER_WON_GAME_REQUIRED',
          'The player has an unfinished match: say whether they had won a game in it',
        );
      }
      const droppedIsP1 = pairing.player1_id === playerId;
      const outcome = droppedIsP1 ? 'player2_win' : 'player1_win';
      const opponentId = droppedIsP1 ? pairing.player2_id : pairing.player1_id;
      // The dropper concedes (MTR 2.5): opponent 2 games, dropper 1 if they won one.
      const dropperGames = dropperWonGame ? 1 : 0;
      const p1Games = droppedIsP1 ? dropperGames : 2;
      const p2Games = droppedIsP1 ? 2 : dropperGames;

      // A result entered while this waited for the pairing lock is not
      // visible to the SELECT above (READ COMMITTED re-checks only the
      // locked pairing row), so the insert can find one: keep it and claim
      // no auto-result.
      const inserted = await client.query(
        `INSERT INTO results
           (pairing_id, player1_game_wins, player2_game_wins, games_drawn, outcome, entered_by)
         VALUES ($1, $2, $3, 0, $4, $5)
         ON CONFLICT (pairing_id) DO NOTHING`,
        [pairing.id, p1Games, p2Games, outcome, organizerId],
      );

      if (inserted.rowCount === 1) {
        autoResult = {
          pairing_id: pairing.id, outcome, opponent_id: opponentId,
          player1_game_wins: p1Games, player2_game_wins: p2Games,
        };
      }
    }

    // Top cut: a player already through this round (a bye or a win) is
    // simply not advanced, and nobody replaces them (MTR 2.10); the
    // elimination engine skips them. Refuse only the drop that would leave
    // nobody to advance (e.g. the winner of the final): the MTR is silent
    // there, and the event would end without a winner (product decision,
    // PRD decision log).
    if (t.status === 'top_cut') {
      const { rows: left } = await client.query(
        `SELECT 1
         FROM tournament_players tp
         JOIN pairings p ON p.player1_id = tp.id OR p.player2_id = tp.id
         JOIN rounds r ON r.id = p.round_id
         LEFT JOIN results res ON res.pairing_id = p.id
         WHERE tp.tournament_id = $1 AND tp.status = 'active' AND tp.id <> $3
           AND r.tournament_id = $1 AND r.round_number = $2 AND r.status = 'active'
           AND (p.is_bye OR res.id IS NULL
             OR (res.outcome = 'player1_win' AND p.player1_id = tp.id)
             OR (res.outcome = 'player2_win' AND p.player2_id = tp.id))
         LIMIT 1`,
        [tournamentId, currentRound, playerId],
      );
      if (left.length === 0) {
        throw new AppError(
          'NO_PLAYER_LEFT_TO_ADVANCE',
          'The player is the only one left who can advance. Close the round to finish the event.',
        );
      }
    }

    await client.query(
      `UPDATE tournament_players SET status = 'dropped', drop_round = $2
       WHERE id = $1`,
      [playerId, currentRound],
    );

    await client.query('COMMIT');
    return { player_id: playerId, drop_round: currentRound, auto_result: autoResult };
  } catch (err) {
    originalError = err;
    try { await client.query('ROLLBACK'); } catch (e) { console.error('ROLLBACK failed in dropPlayer', e); }
    throw originalError;
  } finally {
    client.release();
  }
}
