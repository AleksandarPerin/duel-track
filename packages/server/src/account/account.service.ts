import type { PoolClient } from 'pg';
import { DELETED_PLAYER } from '@dueltrack/shared';
import { writeAuditLog } from '../audit/audit.service';
import { pool } from '../db/pool';
import { inTransaction } from '../db/transaction';
import { AppError } from '../errors/AppError';
import { dropPlayerIn } from '../tournaments/player.drop.service';

// Erasing personal data (GDPR Art. 17, PRD Appendix B.2). Results, standings
// and the activity log stay, with DELETED_PLAYER in place of the name.

const UNFINISHED_MATCH = new Set(['DROPPER_WON_GAME_REQUIRED', 'NO_PLAYER_LEFT_TO_ADVANCE']);

export async function getAccount(userId: string): Promise<{ display_name: string; email: string }> {
  const { rows } = await pool.query<{ display_name: string; email: string }>(
    'SELECT display_name, email FROM users WHERE id = $1', [userId],
  );
  return rows[0]!;
}

// The log's details repeat names as they were. The only change ever made to
// it. `where` uses $3 and up; $1 is the replacement.
export async function eraseNamesInLog(
  client: PoolClient, where: string, params: unknown[], keys = ['display_name', 'guest_name'],
): Promise<void> {
  await client.query(
    `UPDATE audit_log SET detail = detail || (
       SELECT COALESCE(jsonb_object_agg(key, $1::text), '{}') FROM jsonb_each_text(detail) AS d(key, value)
       WHERE key = ANY($2) AND value IS NOT NULL)
     WHERE detail ?| $2 AND (${where})`,
    [DELETED_PLAYER, keys, ...params],
  );
}

class ChangedMeanwhile extends Error {}
const isDeadlock = (err: unknown) => (err as { code?: string } | null)?.code === '40P01';

// onlyUnconfirmed: leaves the account alone if its email was confirmed meanwhile.
export async function deleteAccount(userId: string, { onlyUnconfirmed = false } = {}): Promise<void> {
  // Approving a sign-up, say, at the same moment: start over with what is true now.
  for (let attempt = 1; ; attempt++) {
    try {
      return await inTransaction((client) => deleteAccountIn(client, userId, onlyUnconfirmed));
    } catch (err) {
      if (!(err instanceof ChangedMeanwhile) && !isDeadlock(err)) throw err;
      if (attempt === 5) throw new AppError('SERVER_BUSY', 'Too much is happening with this account; try again');
    }
  }
}

async function deleteAccountIn(client: PoolClient, userId: string, onlyUnconfirmed: boolean): Promise<void> {
  // Locks in the order others take them: sign-ups (approval), tournaments,
  // players (drop, claim), and last the user row, which every new row
  // about this user waits for.
  await client.query('SELECT 1 FROM tournament_registrations WHERE user_id = $1 ORDER BY id FOR UPDATE', [userId]);
  const TOURNAMENTS = `SELECT id, organizer_id, status FROM tournaments t
     WHERE organizer_id = $1 OR EXISTS (
       SELECT 1 FROM tournament_players tp WHERE tp.tournament_id = t.id AND tp.user_id = $1)
     ORDER BY id`;
  const { rows: tournaments } = await client.query<{ id: string; organizer_id: string; status: string }>(
    `${TOURNAMENTS} FOR UPDATE`, [userId],
  );
  await client.query(
    `SELECT 1 FROM tournament_players
     WHERE user_id = $1 OR guest_email = (SELECT email FROM users WHERE id = $1) ORDER BY id FOR UPDATE`,
    [userId],
  );
  const { rows: [user] } = await client.query<{ email: string; confirmed: boolean }>(
    `SELECT email, email_verified_at IS NOT NULL AS confirmed FROM users
     WHERE id = $1 AND deleted_at IS NULL AND NOT ($2 AND email_verified_at IS NOT NULL) FOR UPDATE`,
    [userId, onlyUnconfirmed],
  );
  if (!user) return; // deleted or confirmed meanwhile
  const { rows: now } = await client.query(TOURNAMENTS, [userId]);
  if (now.length !== tournaments.length) throw new ChangedMeanwhile();

  const underWay = tournaments.filter((t) => t.status === 'in_progress' || t.status === 'top_cut');
  if (underWay.some((t) => t.organizer_id === userId)) {
    throw new AppError('RUNNING_TOURNAMENT', 'Finish the tournaments you run first');
  }

  const { rows: players } = await client.query<{ id: string; tournament_id: string; status: string }>(
    'SELECT id, tournament_id, status FROM tournament_players WHERE user_id = $1', [userId],
  );
  for (const t of underWay) {
    const player = players.find((p) => p.tournament_id === t.id && p.status === 'active');
    if (!player) continue;
    // Without saying whether they had won a game: an unfinished match is
    // for the players and the organizer to settle, not for this to guess.
    const dropped = await dropPlayerIn(client, t.id, player.id, t.organizer_id).catch((err: unknown) => {
      if (err instanceof AppError && UNFINISHED_MATCH.has(err.code)) {
        throw new AppError('UNFINISHED_MATCH', 'Finish your match first');
      }
      throw err;
    });
    await writeAuditLog({
      tournamentId: t.id, actorId: userId, action: 'player.dropped',
      entityType: 'tournament_player', entityId: player.id,
      detail: { drop_round: dropped.drop_round, auto_result: null },
    }, client);
  }

  // What they gave without the account: under their address, if they proved
  // it is theirs, or in the sign-up of a guest record they claimed. Not in an
  // event they still play in as a guest: there the 3 months apply.
  const { rows: guestRows } = await client.query<{ id: string }>(
    `SELECT tp.id FROM tournament_players tp JOIN tournaments t ON t.id = tp.tournament_id
     WHERE tp.user_id IS NULL AND $1 AND tp.guest_email = $2
       AND (tp.status <> 'active' OR t.status IN ('completed', 'archived'))`,
    [user.confirmed, user.email],
  );
  const { rows: signUps } = await client.query<{ id: string }>(
    `SELECT r.id FROM tournament_registrations r
     WHERE r.user_id = $1 OR (r.user_id IS NULL AND (
       ($2 AND r.guest_email = $3)
       OR (r.status = 'approved' AND EXISTS (SELECT 1 FROM tournament_players tp WHERE tp.user_id = $1 AND tp.tournament_id = r.tournament_id
                  AND tp.guest_name = r.guest_name AND tp.guest_email IS NOT DISTINCT FROM r.guest_email))))`,
    [userId, user.confirmed, user.email],
  );
  const guestIds = guestRows.map((p) => p.id);
  const signUpIds = signUps.map((r) => r.id);

  // The log first: it is matched through rows that go next. The last part
  // finds the "added" entry of a player who was removed again.
  await eraseNamesInLog(client,
    `entity_id = ANY($3) OR detail->>'user_id' = $4 OR (entity_type = 'tournament_player'
       AND entity_id IN (SELECT entity_id FROM audit_log WHERE detail->>'user_id' = $4 AND entity_type = 'tournament_player'))`,
    [[...players.map((p) => p.id), ...guestIds, ...signUpIds], userId]);

  // Tournaments that never started: theirs go, and they leave the others.
  const unstarted = tournaments.filter((t) => t.status === 'draft' || t.status === 'registration');
  const own = unstarted.filter((t) => t.organizer_id === userId).map((t) => t.id);
  for (const table of ['tournament_registrations', 'tournament_players', 'tournament_judges', 'audit_log']) {
    await client.query(`DELETE FROM ${table} WHERE tournament_id = ANY($1)`, [own]);
  }
  await client.query('DELETE FROM tournaments WHERE id = ANY($1)', [own]);
  await client.query('DELETE FROM tournament_players WHERE user_id = $1 AND tournament_id = ANY($2)', [
    userId, unstarted.map((t) => t.id),
  ]);
  await client.query(`DELETE FROM tournament_registrations WHERE user_id = $1`, [userId]);
  await client.query('DELETE FROM tournament_judges WHERE user_id = $1', [userId]);

  // One nobody answered yet is withdrawn, not left for approval.
  await client.query(`DELETE FROM tournament_registrations WHERE id = ANY($1) AND status = 'pending'`, [signUpIds]);
  await client.query(
    `UPDATE tournament_registrations SET guest_name = $2, guest_email = NULL WHERE id = ANY($1)`,
    [signUpIds, DELETED_PLAYER],
  );
  await client.query(
    `UPDATE tournament_players SET guest_email = NULL,
       guest_name = CASE WHEN guest_name IS NULL THEN NULL WHEN user_id = $1 OR id = ANY($4) THEN $3 ELSE guest_name END
     WHERE user_id = $1 OR ($5 AND guest_email = $2)`,
    [userId, user.email, DELETED_PLAYER, guestIds, user.confirmed],
  );

  await client.query('DELETE FROM email_tokens WHERE user_id = $1', [userId]);
  await client.query(
    `UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, NOW()), label = '' WHERE organizer_id = $1`, [userId],
  );
  await client.query(
    `UPDATE users SET email = 'deleted-' || id || '@deleted.invalid', display_name = $2, password_hash = NULL,
       wpn_number = NULL, profile_public = FALSE, token_version = token_version + 1, deleted_at = NOW()
     WHERE id = $1`,
    [userId, DELETED_PLAYER],
  );
}

// For someone without an account, on their request to the organizer.
export async function deleteGuestName(tournamentId: string, playerId: string, actorId: string): Promise<void> {
  await inTransaction(async (client) => {
    const { rows: [t] } = await client.query<{ organizer_id: string; status: string }>(
      'SELECT organizer_id, status FROM tournaments WHERE id = $1 FOR UPDATE', [tournamentId],
    );
    if (!t) throw new AppError('TOURNAMENT_NOT_FOUND', 'Tournament not found');
    if (t.organizer_id !== actorId) throw new AppError('FORBIDDEN', 'Only the organizer can delete a player’s name');
    const { rows: [player] } = await client.query<{
      user_id: string | null; guest_name: string | null; guest_email: string | null; status: string;
    }>(
      `SELECT user_id, guest_name, guest_email, status FROM tournament_players
       WHERE id = $1 AND tournament_id = $2 FOR UPDATE`,
      [playerId, tournamentId],
    );
    if (!player) throw new AppError('PLAYER_NOT_FOUND', 'Player not found in this tournament');
    if (player.user_id) throw new AppError('NOT_A_GUEST', 'This player has an account and can delete it themselves');
    const over = t.status === 'completed' || t.status === 'archived';
    if (player.status === 'active' && !over) {
      throw new AppError('PLAYER_STILL_PLAYING', 'Remove or drop the player first');
    }

    // The sign-up this player came from isn't linked to them, so it is found
    // by what was typed in it. (Two sign-ups with the same name and no email
    // can't be told apart: both go.)
    const { rows: signUps } = await client.query<{ id: string }>(
      `UPDATE tournament_registrations SET guest_name = $4, guest_email = NULL
       WHERE tournament_id = $1 AND user_id IS NULL AND guest_name = $2 AND guest_email IS NOT DISTINCT FROM $3
       RETURNING id`,
      [tournamentId, player.guest_name, player.guest_email, DELETED_PLAYER],
    );
    await client.query('UPDATE tournament_players SET guest_name = $2, guest_email = NULL WHERE id = $1', [
      playerId, DELETED_PLAYER,
    ]);
    await eraseNamesInLog(client, 'tournament_id = $3 AND entity_id = ANY($4)', [
      tournamentId, [playerId, ...signUps.map((s) => s.id)],
    ]);
    await writeAuditLog({
      tournamentId, actorId, action: 'player.name_deleted',
      entityType: 'tournament_player', entityId: playerId, detail: {},
    }, client);
  });
}
