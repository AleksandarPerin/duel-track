import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, resetDb } from '../../test/harness';

// As a TO, I need the sign-in brute-force limit to hold by default: with no
// TRUST_PROXY configured, a client cannot get around the limit by sending a
// different forged X-Forwarded-For on each attempt.
// (The trusted-proxy case is in trust-proxy.int.test.ts.)

vi.hoisted(() => {
  process.env.AUTH_RATE_LIMIT_MAX = '2';
  delete process.env.TRUST_PROXY;
});

describe('client IP for rate limiting, TRUST_PROXY unset (the default)', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  function login(forwardedFor: string) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '198.51.100.7',
      headers: { 'x-forwarded-for': forwardedFor },
      payload: { email: 'nobody@example.com', password: 'wrong-password-123' },
    });
  }

  it('ignores X-Forwarded-For, so forged addresses share one limit', async () => {
    expect((await login('203.0.113.1')).statusCode).toBe(401);
    expect((await login('203.0.113.2')).statusCode).toBe(401);
    expect((await login('203.0.113.3')).statusCode).toBe(429);
  });
});
