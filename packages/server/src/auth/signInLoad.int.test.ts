import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { createTestApp, resetDb, signUp } from '../../test/harness';

// As a TO, my event keeps running while someone floods the server with
// sign-ins or guesses passwords across many accounts.

// Small limits, read at import time, so that few slow password checks are needed.
vi.hoisted(() => {
  process.env.AUTH_FAILED_RATE_LIMIT_MAX = '3';
  process.env.PASSWORD_QUEUE_MAX = '2';
  process.env.IP_RATE_LIMIT_MAX = '40';
});

const PASSWORD = 'correct-horse-battery-9';

describe('sign-in load', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  const login = (email: string, password: string) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

  it('limits failed sign-ins across accounts from one address; successful ones do not count', async () => {
    const email = (await signUp(app)).user!.email;
    for (let i = 0; i < 4; i++) expect((await login(email, PASSWORD)).statusCode).toBe(200);
    for (let i = 0; i < 3; i++) expect((await login(`guess${i}@example.test`, 'wrong')).statusCode).toBe(401);

    const blocked = await login('guess3@example.test', 'wrong');

    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('checks one password at a time and turns requests away with 503 when too many wait', async () => {
    const email = (await signUp(app)).user!.email;
    const results = await Promise.all(Array.from({ length: 6 }, () => login(email, PASSWORD)));
    // One running and two waiting.
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 503, 503, 503]);
    expect(results.find((r) => r.statusCode === 503)!.headers['retry-after']).toBe('5');

    const signUps = await Promise.all(Array.from({ length: 5 }, (_, i) => app.inject({
      method: 'POST', url: '/api/auth/register', payload: { email: `new${i}@example.test`, display_name: 'New', password: PASSWORD },
    })));
    expect(signUps.map((r) => r.statusCode).sort()).toEqual([201, 201, 201, 503, 503]);
  });

  it('does not count a sign-in the server could not check', async () => {
    const query = vi.spyOn(pool, 'query');
    try {
      for (let i = 0; i < 3; i++) {
        query.mockImplementationOnce(() => Promise.reject(new Error('database down')) as never);
        expect((await login('someone@example.test', PASSWORD)).statusCode).toBe(500);
      }
    } finally {
      query.mockRestore();
    }
    expect((await login('someone@example.test', PASSWORD)).statusCode).toBe(401);
  });

  it('never limits the health check', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 41; i++) codes.push((await app.inject({ method: 'GET', url: '/health' })).statusCode);
    expect(codes).toEqual(Array(41).fill(200));
  });

  it('caps all requests from one address, whatever route or account they use', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 41; i++) codes.push((await app.inject({ method: 'GET', url: '/api/auth/csrf' })).statusCode);
    expect(codes).toEqual([...Array(40).fill(200), 429]);
  });
});
