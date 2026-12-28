import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { UserRow } from '@dueltrack/shared';
import { AppError } from '../errors/AppError';
import { FAILED_SIGN_IN_RATE_LIMIT, failedSignInKey, signInKey } from '../middleware/rateLimits';
import { verifyCredentials } from './auth.service';
import { queuePasswordWork } from './passwordQueue';

// Per account: password attempts from one address, session renewals, sign-outs.
export const AUTH_RATE_LIMIT = {
  max: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10),
  timeWindow: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 60_000),
};

type Checked =
  | { user: Omit<UserRow, 'password_hash'>; retryAfter?: undefined }
  | { user?: undefined; retryAfter: number };

// Checks a password within the limits on guessing, which every route that
// accepts one shares. Throws INVALID_CREDENTIALS or SERVER_BUSY; returns
// retryAfter (seconds) when there were too many attempts.
export function createPasswordCheck(fastify: FastifyInstance) {
  const emails = new WeakMap<FastifyRequest, string>();
  const limitSignIn = fastify.createRateLimit({
    ...AUTH_RATE_LIMIT,
    keyGenerator: (request) => signInKey(request.ip, emails.get(request)!),
  });
  const limitFailures = fastify.createRateLimit({ ...FAILED_SIGN_IN_RATE_LIMIT, keyGenerator: failedSignInKey });

  return async function checkPassword(request: FastifyRequest, email: string, password: string): Promise<Checked> {
    emails.set(request, email);
    const attempts = await limitSignIn(request);
    if (!attempts.isAllowed && attempts.isExceeded) return { retryAfter: attempts.ttlInSeconds };

    return queuePasswordWork(async () => {
      // Counted before the check, and given back unless the password was wrong. The queue
      // runs one at a time, so people signing in at once don't use it up.
      const failures = await limitFailures(request);
      if (!failures.isAllowed && failures.isExceeded) return { retryAfter: failures.ttlInSeconds };
      try {
        const user = await verifyCredentials(email, password);
        await limitFailures(request, { refund: true });
        return { user };
      } catch (err) {
        const wrongPassword = err instanceof AppError && err.code === 'INVALID_CREDENTIALS';
        if (!wrongPassword) await limitFailures(request, { refund: true });
        throw err;
      }
    });
  };
}
