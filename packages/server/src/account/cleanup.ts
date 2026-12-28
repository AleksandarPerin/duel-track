import type { FastifyBaseLogger } from 'fastify';
import { DELETED_PLAYER } from '@dueltrack/shared';
import { pool } from '../db/pool';
import { inTransaction } from '../db/transaction';
import { deleteAccount, eraseNamesInLog } from './account.service';

// What the privacy page promises about how long things are kept.

// Someone may have signed up with a stranger's address. Returns how many went.
export async function purgeUnconfirmedAccounts(log?: Pick<FastifyBaseLogger, 'error'>): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE email_verified_at IS NULL AND deleted_at IS NULL AND created_at < NOW() - INTERVAL '7 days'`,
  );
  let deleted = 0;
  for (const { id } of rows) {
    try {
      await deleteAccount(id, { onlyUnconfirmed: true });
      deleted += 1;
    } catch (err) {
      // E.g. added to an event and still in a match: tried again tomorrow.
      log?.error(err);
    }
  }
  return deleted;
}

// Elsewhere a reason is a code, not something a person typed.
const TYPED_REASON = `action IN ('result.corrected', 'round.force_advanced')`;

// Log entries about people without an account, and what organizers typed,
// which may name anyone. (Entries about account holders carry their user_id.)
const STILL_NAMED = `(
  (detail ? 'guest_name' AND detail->>'guest_name' <> $1)
  OR (detail ? 'display_name' AND NOT detail ? 'user_id' AND detail->>'display_name' <> $1)
  OR (${TYPED_REASON} AND detail->>'reason' <> $1))`;

// 3 months after the event ended. One that never finished counts from the
// last thing that happened in it: it may have been created long before.
export async function eraseOldGuestNames(): Promise<void> {
  await inTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM tournaments t
       WHERE GREATEST(created_at, scheduled_at,
               (SELECT MAX(GREATEST(started_at, ended_at)) FROM rounds r WHERE r.tournament_id = t.id),
               CASE WHEN status NOT IN ('completed', 'archived')
                 THEN GREATEST((SELECT MAX(a.created_at) FROM audit_log a WHERE a.tournament_id = t.id),
                   (SELECT MAX(s.created_at) FROM tournament_registrations s WHERE s.tournament_id = t.id)) END
             ) < NOW() - INTERVAL '3 months'
         AND (EXISTS (SELECT 1 FROM tournament_players p WHERE p.tournament_id = t.id
                      AND (p.guest_email IS NOT NULL OR p.guest_name <> $1))
           OR EXISTS (SELECT 1 FROM tournament_registrations r WHERE r.tournament_id = t.id
                      AND (r.guest_email IS NOT NULL OR r.guest_name <> $1))
           OR EXISTS (SELECT 1 FROM audit_log a WHERE a.tournament_id = t.id AND ${STILL_NAMED}))
       ORDER BY id FOR UPDATE`,
      [DELETED_PLAYER],
    );
    const ids = rows.map((t) => t.id);
    for (const table of ['tournament_players', 'tournament_registrations']) {
      await client.query(
        `UPDATE ${table} SET guest_email = NULL, guest_name = CASE WHEN guest_name IS NOT NULL THEN $2 END
         WHERE tournament_id = ANY($1)`,
        [ids, DELETED_PLAYER],
      );
    }
    await eraseNamesInLog(client, `tournament_id = ANY($3) AND ${STILL_NAMED}`, [ids]);
    await eraseNamesInLog(client, `tournament_id = ANY($3) AND ${TYPED_REASON}`, [ids], ['reason']);
  });
}

export async function cleanUp(log: Pick<FastifyBaseLogger, 'error'>): Promise<void> {
  await purgeUnconfirmedAccounts(log).catch((err: unknown) => log.error(err));
  await eraseOldGuestNames().catch((err: unknown) => log.error(err));
}
