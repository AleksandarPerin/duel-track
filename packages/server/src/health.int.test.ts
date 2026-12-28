import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../test/harness';
import { pool } from './db/pool';
import { redis } from './db/redis';

// The host restarts a server whose /health keeps failing. That helps when the
// server can't work, not when Redis is restarting.
describe('GET /health', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  afterEach(() => vi.restoreAllMocks());

  const health = async () => {
    const res = await app.inject('/health');
    return [res.statusCode, res.json<{ status: string }>().status];
  };

  it('is ok when everything answers', async () => {
    expect(await health()).toEqual([200, 'ok']);
  });

  it('stays up, degraded, while only Redis is down', async () => {
    vi.spyOn(redis, 'ping').mockRejectedValue(new Error('down'));
    expect(await health()).toEqual([200, 'degraded']);
  });

  it('fails when the database is down', async () => {
    vi.spyOn(pool, 'query').mockRejectedValue(new Error('down') as never);
    expect(await health()).toEqual([503, 'unavailable']);
  });
});
