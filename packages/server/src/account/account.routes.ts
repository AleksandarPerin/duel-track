import { z } from 'zod';
import type { FastifyPluginAsync } from 'fastify';
import { createPasswordCheck } from '../auth/passwordCheck';
import { AppError } from '../errors/AppError';
import { authenticate } from '../middleware/authenticate';
import { perUser, sendRateLimited } from '../middleware/rateLimits';
import { deleteAccount, deleteGuestName, getAccount } from './account.service';

const RATE_LIMIT = perUser({ max: 30, timeWindow: 60_000 });

const accountRoutes: FastifyPluginAsync = async (fastify) => {
  const checkPassword = createPasswordCheck(fastify);

  fastify.get('/', {
    config: { rateLimit: RATE_LIMIT },
    preHandler: authenticate,
    handler: async (request, reply) => reply.send(await getAccount(request.user!.id)),
  });

  // The password again: at a venue phones are borrowed, and this can't be undone.
  fastify.delete('/', {
    config: { rateLimit: RATE_LIMIT },
    preHandler: [authenticate, fastify.csrfProtection],
    handler: async (request, reply) => {
      const parsed = z.object({ password: z.string().max(128) }).safeParse(request.body);
      // 403, not 401: the session itself is fine.
      if (!parsed.success) return reply.code(403).send({ error: 'WRONG_PASSWORD' });
      const userId = request.user!.id;
      try {
        const { email } = await getAccount(userId);
        const { retryAfter } = await checkPassword(request, email, parsed.data.password);
        if (retryAfter !== undefined) return sendRateLimited(reply, retryAfter);
        await deleteAccount(userId);
      } catch (err) {
        const code = err instanceof AppError ? err.code : null;
        if (code === 'INVALID_CREDENTIALS') return reply.code(403).send({ error: 'WRONG_PASSWORD' });
        if (code === 'RUNNING_TOURNAMENT' || code === 'UNFINISHED_MATCH') return reply.code(409).send({ error: code });
        if (code === 'SERVER_BUSY') return reply.code(503).header('retry-after', 5).send({ error: code });
        throw err;
      }
      return reply
        .clearCookie('access_token', { path: '/' })
        .clearCookie('refresh_token', { path: '/api/auth' })
        .code(204)
        .send();
    },
  });
};

const GUEST_ERRORS: Record<string, number> = {
  TOURNAMENT_NOT_FOUND: 404, PLAYER_NOT_FOUND: 404, FORBIDDEN: 403, NOT_A_GUEST: 409, PLAYER_STILL_PLAYING: 409,
};
const Params = z.object({ id: z.uuid(), playerId: z.uuid() });

export const guestNameRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.delete('/:id/players/:playerId/guest', {
    config: { rateLimit: RATE_LIMIT },
    preHandler: [authenticate, fastify.csrfProtection],
    handler: async (request, reply) => {
      const params = Params.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: 'INVALID_ID' });
      try {
        await deleteGuestName(params.data.id, params.data.playerId, request.user!.id);
      } catch (err) {
        const status = err instanceof AppError ? GUEST_ERRORS[err.code] : undefined;
        if (!status) throw err;
        return reply.code(status).send({ error: (err as AppError).code, message: (err as AppError).message });
      }
      return reply.code(204).send();
    },
  });
};

export default accountRoutes;
