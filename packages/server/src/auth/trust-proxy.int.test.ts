import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, resetDb } from '../../test/harness';

// As a TO, I need the sign-in brute-force limit to hold even when an attacker
// sends forged X-Forwarded-For headers, while players behind the venue's own
// reverse proxy still get a limit each.
//
// The app used to set trustProxy to a hop count; fastify's docs for the
// version now installed (5.12.8, docs/Reference/Server.md `trustProxy`) say
// hop-count-only trust "lets direct clients spoof X-Forwarded-* values", and
// fastify now ignores it. Trusted proxies are named in TRUST_PROXY instead.

// Read at import time by auth.routes.ts and at buildApp() by app.ts, so set
// them before any import runs. Each test file runs in its own worker.
vi.hoisted(() => {
  process.env.AUTH_RATE_LIMIT_MAX = '2';
  process.env.TRUST_PROXY = '10.0.0.1';
});

const PROXY = '10.0.0.1';
const ATTACKER = '198.51.100.7';

describe('client IP for rate limiting (TRUST_PROXY)', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  function login(remoteAddress: string, forwardedFor?: string) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress,
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
      payload: { email: 'nobody@example.com', password: 'wrong-password-123' },
    });
  }

  it('ignores X-Forwarded-For from a peer that is not a trusted proxy', async () => {
    expect((await login(ATTACKER, '203.0.113.1')).statusCode).toBe(401);
    expect((await login(ATTACKER, '203.0.113.2')).statusCode).toBe(401);
    // A third attempt with yet another forged address is still the same client.
    expect((await login(ATTACKER, '203.0.113.3')).statusCode).toBe(429);
  });

  it('uses X-Forwarded-For from the trusted proxy, so each player behind it has their own limit', async () => {
    expect((await login(PROXY, '203.0.113.10')).statusCode).toBe(401);
    expect((await login(PROXY, '203.0.113.10')).statusCode).toBe(401);
    expect((await login(PROXY, '203.0.113.10')).statusCode).toBe(429);
    // A different player behind the same proxy is not locked out.
    expect((await login(PROXY, '203.0.113.11')).statusCode).toBe(401);
  });
});
