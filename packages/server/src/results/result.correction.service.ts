import type { PoolClient } from 'pg';
import type { Result, ResultCorrection, ResultCorrectionInput, ResultInput } from '@dueltrack/shared';
import { pool } from '../db/pool';
import { AppError } from '../errors/AppError';
import { writeAuditLog } from '../audit/audit.service';
import { saveRoundStandings } from '../standings/standings.service';

const RESULT_COLUMNS =
  'id, pairing_id, player1_game_wins, player2_game_wins, games_drawn, outcome, entered_by, entered_at';

const CORRECTABLE_STATUSES = ['in_progress', 'top_cut', 'completed'];

const HAS_BRACKET = `EXISTS (SELECT 1 FROM rounds WHERE tournament_id = $1 AND phase = 'elimination')`;

function score(r: ResultInput): ResultInput {
  return {
    outcome: r.outcome,
    player1_game_wins: r.player1_game_wins,
    player2_game_wins: r.player2_game_wins,
    games_drawn: r.games_drawn,
  };
}

function sameScore(a: ResultInput, b: ResultInput): boolean {
  return a.outcome === b.outcome
    && a.player1_game_wins === b.player1_game_wins
    && a.player2_game_wins === b.player2_game_wins
    && a.games_drawn === b.games_drawn;
}

// Closed rounds can be corrected until the top cut starts: the bracket is
// seeded from the final Swiss standings, and each bracket round from the
// winners of the one before, so a later change would contradict matches
// already being played (product decision, PRD decision log).
export async function closedResultsCorrectable(tournamentId: string): Promise<boolean> {
  const { rows } = await pool.query<{ ok: boolean }>(
    `SELECT status = ANY($2) AND NOT ${HAS_BRACKET} AS ok FROM tournaments WHERE id = $1`,
    [tournamentId, CORRECTABLE_STATUSES],
  );
  return rows[0]?.ok ?? false;
}

interface PairingRow {
  round_number: number;
  round_status: string;
  round_phase: string;
  has_bracket: boolean;
  is_judge: boolean;
  player1_user_id: string | null;
  player2_user_id: string | null;
  player1_active: boolean;
  player2_active: boolean;
}

async function loadPairing(
  client: PoolClient, tournamentId: string, pairingId: string, actorId: string,
): Promise<PairingRow | undefined> {
  const { rows } = await client.query<PairingRow>(
    `SELECT r.round_number, r.status AS round_status, r.phase AS round_phase,
            ${HAS_BRACKET} AS has_bracket,
            EXISTS (SELECT 1 FROM tournament_judges WHERE tournament_id = $1 AND user_id = $3) AS is_judge,
            tp1.user_id AS player1_user_id, tp2.user_id AS player2_user_id,
            tp1.status = 'active' AS player1_active,
            COALESCE(tp2.status = 'active', FALSE) AS player2_active
     FROM pairings p
     JOIN rounds r ON r.id = p.round_id
     JOIN tournament_players tp1 ON tp1.id = p.player1_id
     LEFT JOIN tournament_players tp2 ON tp2.id = p.player2_id
     WHERE p.id = $2 AND r.tournament_id = $1`,
    [tournamentId, pairingId, actorId],
  );
  return rows[0];
}

function assertBracketWinner(data: ResultInput, pairing: PairingRow): void {
  if (data.outcome !== 'player1_win' && data.outcome !== 'player2_win') {
    throw new AppError(
      'INVALID_ELIMINATION_RESULT',
      'Only player1_win or player2_win are valid outcomes in elimination rounds',
    );
  }
  // A dropped player is not advanced (MTR 2.10), so making one the winner
  // would eliminate both players, and in the final leave no champion.
  const winnerActive = data.outcome === 'player1_win' ? pairing.player1_active : pairing.player2_active;
  if (!winnerActive) {
    throw new AppError('WINNER_DROPPED', 'A player who has dropped cannot win a top-cut match');
  }
}

export async function correctResult(
  tournamentId: string,
  pairingId: string,
  data: ResultCorrectionInput,
  actorId: string,
): Promise<ResultCorrection> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Same first lock as closing a round and dropping a player, so the round
    // status and players read below can't change before the commit.
    const { rows: tRows } = await client.query<{ organizer_id: string; status: string }>(
      'SELECT organizer_id, status FROM tournaments WHERE id = $1 FOR UPDATE',
      [tournamentId],
    );
    const pairing = tRows[0] && await loadPairing(client, tournamentId, pairingId, actorId);
    if (!pairing) throw new AppError('PAIRING_NOT_FOUND', 'Pairing not found');
    const { organizer_id, status } = tRows[0]!;

    const isOrganizer = organizer_id === actorId;
    if (!isOrganizer && !pairing.is_judge) {
      throw new AppError('FORBIDDEN', 'Only the tournament organizer or an assigned judge can correct results');
    }
    // As when entering a result: a judge never decides their own match.
    if (!isOrganizer && (actorId === pairing.player1_user_id || actorId === pairing.player2_user_id)) {
      throw new AppError('FORBIDDEN', 'A judge cannot correct the result of their own match');
    }
    if (!CORRECTABLE_STATUSES.includes(status)) {
      throw new AppError('TOURNAMENT_NOT_IN_PROGRESS', 'Results of this tournament can no longer be corrected');
    }

    const closed = pairing.round_status !== 'active';
    const reason = data.reason || null;
    if (closed) {
      if (!isOrganizer) {
        throw new AppError('FORBIDDEN', 'Only the organizer can correct a result once its round is closed');
      }
      if (pairing.has_bracket) {
        throw new AppError('RESULT_LOCKED', 'Results of closed rounds are final once the top cut has started');
      }
      if (!reason) throw new AppError('REASON_REQUIRED', 'A reason is required to correct a closed round');
    }

    const { rows: rRows } = await client.query<Result>(
      `SELECT ${RESULT_COLUMNS} FROM results WHERE pairing_id = $1 FOR UPDATE`,
      [pairingId],
    );
    const current = rRows[0];
    if (!current) throw new AppError('RESULT_NOT_FOUND', 'No result has been entered for this pairing');
    // Before the stale check: a retry after a lost response is not a conflict.
    if (sameScore(current, data)) {
      await client.query('ROLLBACK');
      return { result: current, corrected: false, recalculated_rounds: [] };
    }
    if (data.expected && !sameScore(current, data.expected)) {
      throw new AppError('RESULT_CHANGED', 'The result was changed by someone else');
    }
    if (pairing.round_phase === 'elimination') assertBracketWinner(data, pairing);

    // entered_by/entered_at stay as first entered; the audit entry below
    // records who corrected it and when.
    const { rows: updated } = await client.query<Result>(
      `UPDATE results
       SET outcome = $2, player1_game_wins = $3, player2_game_wins = $4, games_drawn = $5
       WHERE pairing_id = $1
       RETURNING ${RESULT_COLUMNS}`,
      [pairingId, data.outcome, data.player1_game_wins, data.player2_game_wins, data.games_drawn],
    );

    const recalculated: number[] = [];
    if (closed) {
      const { rows: rounds } = await client.query<{ round_number: number }>(
        `SELECT round_number FROM rounds
         WHERE tournament_id = $1 AND status = 'completed' AND round_number >= $2
         ORDER BY round_number`,
        [tournamentId, pairing.round_number],
      );
      for (const { round_number } of rounds) {
        await saveRoundStandings(tournamentId, round_number, client);
        recalculated.push(round_number);
      }
    }

    // In this transaction: a correction must never exist without its record.
    await writeAuditLog({
      tournamentId,
      actorId,
      action: 'result.corrected',
      entityType: 'result',
      entityId: current.id,
      detail: {
        pairing_id: pairingId, round_closed: closed, reason,
        previous: score(current), corrected: score(data),
      },
    }, client);

    await client.query('COMMIT');
    return { result: updated[0]!, corrected: true, recalculated_rounds: recalculated };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (e) {
      console.error('ROLLBACK failed in correctResult', e);
    }
    throw err;
  } finally {
    client.release();
  }
}
