import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { normalizeIP } from '@fastify/rate-limit';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// Every email DuelTrack sends counts here, whatever it is for. The limits
// protect people's inboxes and the day's allowance (Brevo's free plan sends
// 300 a day), and leave room for a venue whose phones share one address.
const LIMITS = [
  { name: 'address-10min', per: 'email', max: 3, timeWindow: 10 * MINUTE },
  { name: 'address-day', per: 'email', max: 6, timeWindow: 24 * HOUR },
  { name: 'ip-hour', per: 'ip', max: Number(process.env.EMAIL_IP_HOUR_MAX ?? 40), timeWindow: HOUR },
  { name: 'ip-day', per: 'ip', max: Number(process.env.EMAIL_IP_DAY_MAX ?? 100), timeWindow: 24 * HOUR },
] as const;

// Returns the seconds to wait, or null when an email may go to this address.
// Counts whether or not the address has an account, so that being limited
// doesn't tell.
export function createEmailLimit(fastify: FastifyInstance) {
  const emails = new WeakMap<FastifyRequest, string>();
  const limiters = LIMITS.map(({ name, per, max, timeWindow }) => fastify.createRateLimit({
    max,
    timeWindow,
    keyGenerator: (request) => `email:${name}:${
      per === 'ip' ? normalizeIP(request.ip) : createHash('sha256').update(emails.get(request)!).digest('hex')}`,
  }));
  return async function emailLimit(request: FastifyRequest, email: string): Promise<number | null> {
    emails.set(request, email);
    for (const limiter of limiters) {
      const limit = await limiter(request);
      if (!limit.isAllowed && limit.isExceeded) return limit.ttlInSeconds;
    }
    return null;
  };
}

export function sendTooManyEmails(reply: FastifyReply, retryAfterSeconds: number) {
  return reply.code(429).header('retry-after', retryAfterSeconds).send({ error: 'TOO_MANY_EMAILS' });
}
