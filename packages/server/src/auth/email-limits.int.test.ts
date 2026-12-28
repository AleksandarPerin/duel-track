import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Session, createTestApp, resetDb } from '../../test/harness';

// One person must not be able to use up the day's emails (Brevo's free plan
// sends 300), or to flood someone's inbox through DuelTrack.
vi.hoisted(() => {
  process.env.EMAIL_IP_HOUR_MAX = '8';
  process.env.EMAIL_IP_DAY_MAX = '1000';
});

describe('limits on emails', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  let seq = 0;
  const fresh = () => `limit${++seq}@example.test`;
  const visitor = () => new Session(app);
  const resend = (email: string) => visitor().post('/api/auth/confirm-email/resend', { email });
  const forgot = (email: string) => visitor().post('/api/auth/forgot-password', { email });
  const register = (email: string) =>
    visitor().post('/api/auth/register', { email, display_name: 'Ana', password: 'correct-horse-battery-9' });

  it('one address gets at most 3 in 10 minutes, of all kinds together, known or not', async () => {
    const known = fresh();
    expect([
      (await register(known)).statusCode, (await resend(known)).statusCode, (await forgot(known)).statusCode,
    ]).toEqual([201, 202, 202]);
    const res = await forgot(known);
    expect([res.statusCode, res.json<{ error: string }>().error]).toEqual([429, 'TOO_MANY_EMAILS']);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(60);

    const unknown = fresh();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await resend(unknown)).statusCode);
    expect(codes).toEqual([202, 202, 202, 429]);
  });

  it('one network can only cause so many an hour, and creates no account beyond that', async () => {
    for (let i = 0; i < 4; i++) expect((await register(fresh())).statusCode).toBe(201);
    for (let i = 0; i < 4; i++) expect((await forgot(fresh())).statusCode).toBe(202);
    const email = fresh();
    expect((await register(email)).statusCode).toBe(429);
    expect((await visitor().post('/api/auth/login', { email, password: 'correct-horse-battery-9' })).statusCode).toBe(401);
  });
});
