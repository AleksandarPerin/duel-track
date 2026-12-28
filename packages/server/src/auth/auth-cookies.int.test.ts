import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Session, createTestApp, resetDb, expectStatus, confirmEmail } from '../../test/harness';

// As a TO signing in on a shared venue device, my session cookies must not be
// readable by page scripts, sent over plain HTTP, or sent cross-site, and
// signing out must remove them.
//
// Pins the Set-Cookie attributes so a cookie-library upgrade (e.g. the
// cookie 0.7 -> 2.x jump inside @fastify/cookie 11.1) cannot change them
// unnoticed. Secure is on everywhere except NODE_ENV=development
// (auth.routes.ts); these tests run with NODE_ENV=test.

function setCookie(res: LightMyRequestResponse, name: string): string {
  const raw = res.headers['set-cookie'];
  const all = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = all.find((c) => c.startsWith(`${name}=`));
  if (!found) throw new Error(`no Set-Cookie for ${name}; got ${JSON.stringify(all)}`);
  return found;
}

function attributes(cookie: string): string[] {
  return cookie.split(';').slice(1).map((a) => a.trim().toLowerCase()).sort();
}

describe('auth cookies', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  async function signedUp() {
    const s = new Session(app);
    const email = `cookie.${Date.now()}@example.test`;
    const password = 'correct-horse-battery-9';
    expectStatus(await s.post('/api/auth/register', { email, display_name: 'Cookie TO', password }), 201, 'register');
    await confirmEmail(app, email);
    return { s, email, password };
  }

  it('sets HttpOnly, Secure, SameSite=Strict session cookies on sign-in', async () => {
    const { s, email, password } = await signedUp();
    const res = await s.post('/api/auth/login', { email, password });
    expectStatus(res, 200, 'login');

    expect(attributes(setCookie(res, 'access_token'))).toEqual(
      ['httponly', 'max-age=900', 'path=/', 'samesite=strict', 'secure'],
    );
    expect(attributes(setCookie(res, 'refresh_token'))).toEqual(
      ['httponly', 'max-age=604800', 'path=/api/auth', 'samesite=strict', 'secure'],
    );
  });

  it('expires both session cookies on sign-out', async () => {
    const { s, email, password } = await signedUp();
    expectStatus(await s.post('/api/auth/login', { email, password }), 200, 'login');
    const res = await s.post('/api/auth/logout');
    expect(res.statusCode).toBeLessThan(300);

    for (const [name, path] of [['access_token', '/'], ['refresh_token', '/api/auth']] as const) {
      const cookie = setCookie(res, name);
      expect(cookie.startsWith(`${name}=;`)).toBe(true);
      const attrs = attributes(cookie);
      expect(attrs).toContain(`path=${path}`);
      // Either attribute removes the cookie in a browser.
      expect(attrs.some((a) => a === 'max-age=0' || a.startsWith('expires=thu, 01 jan 1970'))).toBe(true);
    }
  });
});
