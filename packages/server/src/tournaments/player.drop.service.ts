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

    // Top cut: a player who is already through this elimination round (a
    // bye, or a recorded win) can't be dropped here. advanceEliminationRound
    // would refuse to advance a dropped winner (WINNER_NO_LONGER_ACTIVE) and
    // nothing can undo it, leaving the event stuck. MTR 2.10 ("no other
    // player is advanced as a replacement"; in single elimination "the
    // highest ranked remaining player receives a bye") is not implemented.
    if (t.status === 'top_cut') {
      // Lock order: the player's pairing in the active round first (bye or
      // not, finished or not), then the check. A result committed before the
      // lock is seen by the check (a new statement under READ COMMITTED); a
      // result entered after it waits for this drop and then finds the
      // drop's own auto-result. Checking without the lock left a window in
      // which a judge's win could commit between the check and the
      // open-match query below.
      await client.query(
        `SELECT p.id FROM pairings p
         JOIN rounds r ON r.id = p.round_id
         WHERE r.tournament_id = $1 AND r.round_number = $2 AND r.status = 'active'
           AND (p.player1_id = $3 OR p.player2_id = $3)
         FOR UPDATE OF p`,
        [tournamentId, currentRound, playerId],
      );
      const { rows: through } = await client.query(
        `SELECT 1
         FROM pairings p
         JOIN rounds r ON r.id = p.round_id
         LEFT JOIN results res ON res.pairing_id = p.id
         WHERE r.tournament_id = $1 AND r.round_number = $2 AND r.status = 'active'
           AND ((p.is_bye AND p.player1_id = $3)
             OR (res.outcome = 'player1_win' AND p.player1_id = $3)
             OR (res.outcome = 'player2_win' AND p.player2_id = $3))`,
        [tournamentId, currentRound, playerId],
      );
      if (through.length > 0) {
        throw new AppError('PLAYER_ADVANCING', 'The player is already through to the next elimination round');
      }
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
      } else if (t.status === 'top_cut') {
        // Top cut: if that late result has the dropper winning, they are
        // through, and dropping them would leave the event stuck (see above).
        // A new statement sees the committed row.
        const { rows: late } = await client.query<{ outcome: string }>(
          'SELECT outcome FROM results WHERE pairing_id = $1',
          [pairing.id],
        );
        const dropperWon = late[0]?.outcome === (droppedIsP1 ? 'player1_win' : 'player2_win');
        if (dropperWon) {
          throw new AppError('PLAYER_ADVANCING', 'The player is already through to the next elimination round');
        }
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
