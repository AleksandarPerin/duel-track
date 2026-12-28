import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, resetDb } from '../../test/harness';

// In production one server gives out both the web app and the API, so that a
// phone needs a single address and the session cookies are first-party.
describe('serving the web app (CLIENT_DIST)', () => {
  let app: FastifyInstance;
  const dir = mkdtempSync(path.join(tmpdir(), 'dueltrack-web-'));
  const HTML = { accept: 'text/html,application/xhtml+xml' };

  beforeAll(async () => {
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'index.html'), '<title>DuelTrack</title>');
    writeFileSync(path.join(dir, 'sw.js'), '// worker');
    writeFileSync(path.join(dir, 'assets/index-abc123.js'), 'export {}');
    writeFileSync(path.join(dir, '.secret'), 'no');
    process.env.CLIENT_DIST = dir;
    app = await createTestApp();
  });
  afterAll(async () => {
    delete process.env.CLIENT_DIST;
    await app.close();
    rmSync(dir, { recursive: true });
  });
  beforeEach(resetDb);

  it.each(['/', '/login', '/t/0b0e/r/1', '/register/abc?signedIn=1'])('opens the app at %s', async (url) => {
    const res = await app.inject({ url, headers: HTML });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.body).toContain('DuelTrack');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('answers requests for a page without asking for HTML, as link previews and uptime checks send', async () => {
    for (const method of ['HEAD', 'GET'] as const) {
      expect((await app.inject({ method, url: '/login', headers: { accept: '*/*' } })).statusCode).toBe(200);
    }
  });

  it('lets browsers keep hashed files, but check the service worker for updates', async () => {
    const asset = await app.inject({ url: '/assets/index-abc123.js' });
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect((await app.inject({ url: '/sw.js' })).headers['cache-control']).toBe('no-cache');
  });

  it.each([
    ['GET', '/api/nope', HTML],
    ['GET', '/api', HTML],
    ['POST', '/login', HTML],
    ['GET', '/assets/index-old.js', { accept: '*/*' }],
    ['GET', '/.secret', { accept: '*/*' }],
    ['GET', '/..%2f..%2fetc%2fpasswd', { accept: '*/*' }],
  ] as const)('answers %s %s with a 404, not the app', async (method, url, headers) => {
    const res = await app.inject({ method, url, headers });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(res.body).not.toContain('<title>');
  });

  it('protects every page with security headers', async () => {
    for (const url of ['/', '/api/nope', '/health']) {
      const { headers } = await app.inject({ url, headers: HTML });
      expect(headers['content-security-policy']).toContain("script-src 'self'");
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['strict-transport-security']).toMatch(/max-age=\d{8}/);
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('same-origin');
    }
  });
});
