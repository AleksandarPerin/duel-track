import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../../test/harness';

// Decided 2026-12-28: during the private trial nobody can list events
// without a link. Turned on again for the public release.
describe('GET /api/public/tournaments/archive', () => {
  afterEach(() => vi.unstubAllEnvs());
  // Closed only at the end: closing an app ends the shared database pool.
  const apps: FastifyInstance[] = [];
  afterAll(() => Promise.all(apps.map((app) => app.close())));
  const list = async (query = '') => {
    const app = await createTestApp();
    apps.push(app);
    return (await app.inject(`/api/public/tournaments/archive${query}`)).statusCode;
  };

  it('does not exist unless it is turned on', async () => {
    vi.stubEnv('PUBLIC_TOURNAMENT_LIST', undefined);
    expect(await list()).toBe(404);
    vi.stubEnv('PUBLIC_TOURNAMENT_LIST', 'on');
    expect(await list()).toBe(200);
    expect(await list('?q=%00')).toBe(400);
  });
});
