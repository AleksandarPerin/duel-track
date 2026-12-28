import type { FastifyInstance, FastifyRequest } from 'fastify';

// Adding a judge by email shows the name on the account behind an address
// (that there is an account, sign-up already tells), so tries are limited per
// person. Counts found addresses too: only counting misses
// would let someone go on for as long as they keep finding accounts.
export function createJudgeLookupLimit(fastify: FastifyInstance) {
  const limiter = fastify.createRateLimit({
    max: Number(process.env.JUDGE_LOOKUP_LIMIT_MAX ?? 10),
    timeWindow: 60 * 60_000,
    keyGenerator: (request) => `judge-lookup:${request.user!.id}`,
  });
  // The seconds to wait, or null when this try is allowed.
  return async (request: FastifyRequest): Promise<number | null> => {
    const limit = await limiter(request);
    return !limit.isAllowed && limit.isExceeded ? limit.ttlInSeconds : null;
  };
}
