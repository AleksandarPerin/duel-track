import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { authenticate } from '../middleware/authenticate';
import { AppError } from '../errors/AppError';
import { writeAuditLog } from '../audit/audit.service';
import { pool } from '../db/pool';
import { getRoundStandings, publishRoundStandings } from './standings.service';
import { publishTournamentEvent } from '../ws/broadcaster';
import { perUser } from '../middleware/rateLimits';
import { parseRoundNumber } from '../validation';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseUUID(v: string): string | null {
  return UUID_RE.test(v) ? v : null;
}

function handleError(err: unknown, reply: FastifyReply) {
  if (!(err instanceof AppError)) throw err;
  const map: Record<string, number> = {
    STANDINGS_NOT_FOUND: 404,
    FORBIDDEN: 403,
    TOURNAMENT_NOT_FOUND: 404,
  };
  return reply.code(map[err.code] ?? 500).send({ error: err.code, message: err.message });
}

async function safeAudit(
  log: import('fastify').FastifyBaseLogger,
  params: Parameters<typeof writeAuditLog>[0],
): Promise<void> {
  try {
    await writeAuditLog(params);
  } catch (err) {
    log.error({ err }, 'Failed to write audit log — mutation was committed');
  }
}

async function safePublish(
  log: import('fastify').FastifyBaseLogger,
  tournamentId: string,
  event: Record<string, unknown>,
): Promise<void> {
  try {
    await publishTournamentEvent(tournamentId, event);
  } catch (err) {
    log.error({ err }, 'Failed to publish tournament event — mutation was committed');
  }
}

const STANDINGS_RATE_LIMIT = perUser({
  max: Number(process.env.STANDINGS_RATE_LIMIT_MAX ?? 60),
  timeWindow: Number(process.env.STANDINGS_RATE_LIMIT_WINDOW_MS ?? 60_000),
});

const standingsRoutes: FastifyPluginAsync = async (fastify) => {
  // Get standings for a specific round (organizer and judges see all; others only published)
  fastify.get<{ Params: { id: string; roundNumber: string } }>(
    '/:id/rounds/:roundNumber/standings',
    {
      config: { rateLimit: STANDINGS_RATE_LIMIT },
      preHandler: authenticate,
      handler: async (request, reply) => {
        const id = parseUUID(request.params.id);
        const rn = parseRoundNumber(request.params.roundNumber);
        if (!id || rn === null) {
          return reply.code(400).send({ error: 'INVALID_PARAMS' });
        }
        try {
          const { rows: tRows } = await pool.query<{ sees_unpublished: boolean }>(
            `SELECT organizer_id = $2 OR EXISTS (
               SELECT 1 FROM tournament_judges WHERE tournament_id = $1 AND user_id = $2
             ) AS sees_unpublished
             FROM tournaments WHERE id = $1`,
            [id, request.user!.id],
          );
          if (!tRows[0]) return reply.code(404).send({ error: 'TOURNAMENT_NOT_FOUND' });

          const standings = await getRoundStandings(id, rn);
          if (standings.length === 0) {
            return reply.code(404).send({ error: 'STANDINGS_NOT_FOUND' });
          }
          // Until published, only the organizer and judges see them (RES-05).
          if (!tRows[0].sees_unpublished && !standings[0]!.is_published) {
            return reply.code(404).send({ error: 'STANDINGS_NOT_FOUND' });
          }
          return reply.send(standings);
        } catch (err) {
          return handleError(err, reply);
        }
      },
    },
  );

  // Publish standings for a specific round (TO only)
  fastify.post<{ Params: { id: string; roundNumber: string } }>(
    '/:id/rounds/:roundNumber/publish',
    {
      config: { rateLimit: STANDINGS_RATE_LIMIT },
      preHandler: [authenticate, fastify.csrfProtection],
      handler: async (request, reply) => {
        const id = parseUUID(request.params.id);
        const rn = parseRoundNumber(request.params.roundNumber);
        if (!id || rn === null) {
          return reply.code(400).send({ error: 'INVALID_PARAMS' });
        }
        const user = request.user!;
        try {
          // Verify caller is the tournament organizer
          const { rows: tRows } = await pool.query<{ organizer_id: string }>(
            'SELECT organizer_id FROM tournaments WHERE id = $1',
            [id],
          );
          if (!tRows[0]) {
            throw new AppError('TOURNAMENT_NOT_FOUND', 'Tournament not found');
          }
          if (tRows[0].organizer_id !== user.id) {
            throw new AppError('FORBIDDEN', 'Only the organizer can publish standings');
          }

          // publishRoundStandings throws STANDINGS_NOT_FOUND if no rows exist,
          // and returns false if the round was already published.
          const changed = await publishRoundStandings(id, rn);
          if (!changed) return reply.code(200).send({ published: true });

          await safeAudit(request.log, {
            tournamentId: id,
            actorId: user.id,
            action: 'standings.published',
            entityType: 'standings',
            entityId: id,
            detail: { round_number: rn },
          });
          await safePublish(request.log, id, { type: 'standings.published', round_number: rn });

          return reply.code(200).send({ published: true });
        } catch (err) {
          return handleError(err, reply);
        }
      },
    },
  );
};

export default standingsRoutes;
