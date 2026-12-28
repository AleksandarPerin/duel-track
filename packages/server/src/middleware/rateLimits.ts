import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { normalizeIP } from '@fastify/rate-limit';
import {
  AccessTokenPayloadSchema,
  RefreshTokenPayloadSchema,
  JWT_ISSUER,
  JWT_AUDIENCE,
} from '../auth/auth.types';

// Everyone on a venue's Wi-Fi usually shares one IP address, so a limit per
// address is a limit on the whole event. Limits therefore count per person
// wherever the request shows who is asking, and per address only where it
// does not, with room for a full venue.

interface Limit {
  max: number;
  timeWindow: number;
}

// Requests to a signed-in route without a valid session: they only get a 401,
// but many phones' sessions can run out at the same moment.
const NO_SESSION_MAX = 300;

// All requests from one address together, so that creating many accounts does
// not multiply what one address can do. Far above what a full venue needs.
export const IP_RATE_LIMIT: Limit = {
  max: Number(process.env.IP_RATE_LIMIT_MAX ?? 3000),
  timeWindow: 60_000,
};

// Failed sign-ins from one address, whichever accounts they are for.
export const FAILED_SIGN_IN_RATE_LIMIT: Limit = {
  max: Number(process.env.AUTH_FAILED_RATE_LIMIT_MAX ?? 30),
  timeWindow: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 60_000),
};

// Creating an account, signing in and registering through a sign-up link,
// each. A sign-up link is an unguessable token, so junk registrations can
// only come from someone who was given it; the TO rejects them.
export const AUTH_IP_RATE_LIMIT: Limit = {
  max: Number(process.env.AUTH_IP_RATE_LIMIT_MAX ?? 60),
  timeWindow: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 60_000),
};

// Read-only pages anyone can open: a venue of phones reloading them.
export const PUBLIC_RATE_LIMIT: Limit = {
  max: Number(process.env.PUBLIC_RATE_LIMIT_MAX ?? 600),
  timeWindow: Number(process.env.PUBLIC_RATE_LIMIT_WINDOW_MS ?? 60_000),
};

const USER_KEY = 'user:'; // no IP address starts with this

// The user a session cookie was issued to, or null. Only the signature is
// checked (no database): enough to count by, never to authorize. A forged
// cookie yields null, so it cannot be used to get a fresh allowance.
function cookieUser(request: FastifyRequest, session: 'access' | 'refresh'): string | null {
  const token = request.cookies?.[`${session}_token`];
  if (!token) return null;
  const secret = session === 'access' ? process.env.JWT_SECRET! : process.env.JWT_REFRESH_SECRET!;
  const schema = session === 'access' ? AccessTokenPayloadSchema : RefreshTokenPayloadSchema;
  try {
    return schema.parse(jwt.verify(token, secret, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE })).sub;
  } catch {
    return null;
  }
}

// Route config: `limit` applies to each signed-in user.
export function perUser(limit: Limit, session: 'access' | 'refresh' = 'access') {
  return {
    timeWindow: limit.timeWindow,
    keyGenerator: (request: FastifyRequest) => {
      const userId = cookieUser(request, session);
      return userId ? `${USER_KEY}${userId}` : normalizeIP(request.ip);
    },
    max: (_request: FastifyRequest, key: string) => (key.startsWith(USER_KEY) ? limit.max : NO_SESSION_MAX),
  };
}

// Keys for createRateLimit(), whose limiters all share one Redis prefix.
export const allRequestsKey = (request: FastifyRequest) => `all:${normalizeIP(request.ip)}`;
export const failedSignInKey = (request: FastifyRequest) => `failed-sign-in:${normalizeIP(request.ip)}`;

// Key for sign-in attempts on one account from one address. Including the
// address stops a stranger elsewhere from locking someone out; hashing keeps
// emails out of Redis and the key short.
export function signInKey(ip: string, email: string): string {
  return `sign-in:${normalizeIP(ip)}:${createHash('sha256').update(email).digest('hex')}`;
}

export function sendRateLimited(reply: FastifyReply, retryAfterSeconds: number) {
  return reply
    .code(429)
    .header('retry-after', retryAfterSeconds)
    .send({ error: 'RATE_LIMITED', message: 'Too many requests, try again in a minute' });
}
