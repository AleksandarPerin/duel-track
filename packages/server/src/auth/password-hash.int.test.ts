import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool';
import { Session, createTestApp, resetDb, expectStatus } from '../../test/harness';

// As a TO who signed up before a password-library upgrade, I can still sign in
// with my old password; new accounts get the library's current hash format.
describe('password hashes across bcryptjs versions', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  // Made with bcryptjs 2.4.3 (the version before 3.x), at our minimum cost of
  // 12: hashSync('legacy-pass-2a-9', 12). Every hash in an existing database
  // was made by 2.4.3, whose salts always start $2a$, so they all have this form.
  const LEGACY_PASSWORD = 'legacy-pass-2a-9';
  const LEGACY_HASH = '$2a$12$NvsJD0oOao9M.3dYhm3lrOq//qPLRUILPcdfkEWKHEHRA.AjAeiwe';

  async function insertLegacyUser(): Promise<void> {
    await pool.query(
      `INSERT INTO users (email, display_name, password_hash, role, email_verified_at)
       VALUES ('legacy@example.test', 'Legacy TO', $1, 'organizer', NOW())`,
      [LEGACY_HASH],
    );
  }

  it('signs in a user whose stored hash is in the old $2a$ form', async () => {
    await insertLegacyUser();
    const res = await new Session(app).post('/api/auth/login', {
      email: 'legacy@example.test', password: LEGACY_PASSWORD,
    });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.map((c) => c.name)).toContain('access_token');
  });

  it('refuses a wrong password for that $2a$ user', async () => {
    await insertLegacyUser();
    const res = await new Session(app).post('/api/auth/login', {
      email: 'legacy@example.test', password: 'legacy-pass-2a-8',
    });
    expect(res.statusCode).toBe(401);
  });

  it('stores a new account with a $2b$ hash at cost 12 or more', async () => {
    const password = 'correct-horse-battery-9';
    expectStatus(
      await new Session(app).post('/api/auth/register', {
        email: 'fresh@example.test', display_name: 'Fresh TO', password,
      }),
      201, 'register',
    );
    const { rows } = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE email = $1', ['fresh@example.test'],
    );
    const hash = rows[0]!.password_hash;
    expect(hash).toMatch(/^\$2b\$\d{2}\$[./A-Za-z0-9]{53}$/);
    expect(Number(hash.slice(4, 6))).toBeGreaterThanOrEqual(12);
  });

  it('refuses, without crashing, a password containing a lone surrogate', async () => {
    // JSON "\ud800" decodes to an unpaired UTF-16 surrogate. bcryptjs 2.4.3 spent
    // seconds and ~2 GB of memory on it, then threw, even for unknown emails
    // (the dummy-hash compare). The server must answer 401 like any wrong password.
    await insertLegacyUser();
    for (const password of ['\uD800', 'ab\uDC00cd', 'x\uD83D']) {
      const res = await new Session(app).post('/api/auth/login', { email: 'legacy@example.test', password });
      expect(res.statusCode, JSON.stringify(password)).toBe(401);
    }
    const unknown = await new Session(app).post('/api/auth/login', { email: 'nobody@example.test', password: '\uD800' });
    expect(unknown.statusCode).toBe(401);
  });

  it('refuses password sign-in for an account with no password (OAuth)', async () => {
    await pool.query(
      `INSERT INTO users (email, display_name, password_hash) VALUES ('oauth@example.test', 'OAuth User', NULL)`,
    );
    const res = await new Session(app).post('/api/auth/login', { email: 'oauth@example.test', password: 'anything-at-all-1' });
    expect(res.statusCode).toBe(401);
  });
});
