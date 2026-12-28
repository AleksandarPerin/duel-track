import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance, InjectOptions } from 'fastify';
import jwt from 'jsonwebtoken';
import { JWT_AUDIENCE, JWT_ISSUER } from '../auth/auth.types';
import { Session, createTestApp, resetDb, signUp, createTournament, assignJudge, expectStatus } from '../../test/harness';

// As a TO, everyone at my venue can sign up, sign in and use the app at once,
// although the venue's Wi-Fi gives us all one IP address (app.inject() sends
// every request from 127.0.0.1), while guessing passwords stays limited.

// The defaults are under test, not the raised limits the other tests run with.
vi.hoisted(() => {
  delete process.env.AUTH_IP_RATE_LIMIT_MAX;
});

const PEOPLE = 12; // more than the 10 a minute one address used to get
const GUESTS = 20;
const PASSWORD = 'correct-horse-battery-9';

describe('rate limits at a venue sharing one IP address', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(resetDb);

  function login(email: string, password: string) {
    return app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  }

  async function times(n: number, call: () => Promise<{ statusCode: number }>): Promise<number[]> {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) codes.push((await call()).statusCode);
    return codes;
  }

  it(`lets ${PEOPLE} people create accounts, sign in and renew their sessions within a minute`, async () => {
    const people: Session[] = [];
    for (let i = 0; i < PEOPLE; i++) people.push(await signUp(app)); // throws on a 429
    const renewed = await Promise.all(people.map((p) => p.post('/api/auth/refresh')));
    expect(renewed.map((r) => r.statusCode)).toEqual(Array(PEOPLE).fill(200));
  });

  it(`lets ${GUESTS} guests register through the sign-up link within a minute`, async () => {
    const organizer = await signUp(app);
    const t = await createTournament(organizer);
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/registration/open`), 200, 'open');
    const { token } = (await organizer.get(`/api/tournaments/${t.id}/registration-link`)).json<{ token: string }>();
    const guest = new Session(app);
    let n = 0;
    const codes = await times(GUESTS, () => guest.post(`/api/public/register/${token}`, { guest_name: `Guest ${++n}` }));
    expect(codes).toEqual(Array(GUESTS).fill(201));
  });

  it('counts pairings requests per person: one who hits the limit does not block a judge', async () => {
    const organizer = await signUp(app);
    const judge = await signUp(app);
    const t = await createTournament(organizer, { guests: 8 });
    await assignJudge(organizer, t.id, judge);
    expectStatus(await organizer.post(`/api/tournaments/${t.id}/start`), 201, 'start');
    const url = `/api/tournaments/${t.id}/rounds/1/pairings`;

    const codes = await times(31, () => organizer.get(url));

    expect(codes).toEqual([...Array(30).fill(200), 429]);
    expect((await judge.get(url)).statusCode).toBe(200);
  });

  it('limits session renewals per person', async () => {
    const [ann, ben] = [await signUp(app), await signUp(app)];
    expect(await times(11, () => ann.post('/api/auth/refresh'))).toEqual([...Array(10).fill(200), 429]);
    expect((await ben.post('/api/auth/refresh')).statusCode).toBe(200);
  });

  it('allows 10 sign-in attempts a minute on one account, however its email is typed, without blocking others', async () => {
    const target = (await signUp(app)).user!.email;
    const other = (await signUp(app)).user!.email;
    // Signing up used one attempt.
    expect(await times(9, () => login(target, 'wrong-password'))).toEqual(Array(9).fill(401));

    const blocked = await login(target.toUpperCase(), PASSWORD);

    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login(other, PASSWORD)).statusCode).toBe(200);
  });

  it('still limits one address trying many accounts', async () => {
    // A malformed body counts too, and skips the slow password check.
    const codes = await times(61, () => login('not-an-email', 'x'));
    expect(codes).toEqual([...Array(60).fill(400), 429]);
  });

  it('counts requests without a valid session by address, even with forged session cookies', async () => {
    let n = 0;
    const codes = await times(301, () => app.inject({
      method: 'GET', url: '/api/profile/assignments', cookies: { access_token: `forged.${++n}` },
    }));
    expect(codes).toEqual([...Array(300).fill(401), 429]);
  });

  // Each token is only good for its own purpose.
  it.each([
    ['access_token', 'refresh', process.env.JWT_REFRESH_SECRET!, '/api/profile/assignments', 'GET'],
    ['refresh_token', 'access', process.env.JWT_SECRET!, '/api/auth/refresh', 'POST'],
  ] as const)('does not count by a %s cookie holding a %s token', async (cookie, type, secret, url, method) => {
    const sub = '00000000-0000-4000-8000-000000000001';
    const token = jwt.sign({ sub, role: 'organizer', tokenVersion: 0, type }, secret, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
    const res = await app.inject({ method, url, cookies: { [cookie]: token } });
    expect(res.statusCode).toBe(401);
    expect(Number(res.headers['x-ratelimit-limit'])).toBe(300);
  });

  const ID = '00000000-0000-4000-8000-000000000000';
  const T = `/api/tournaments/${ID}`;
  it.each<[InjectOptions['method'] & string, string]>([
    ['POST', '/api/tournaments'], ['GET', T], ['PATCH', T], ['POST', `${T}/registration/open`],
    ['GET', `${T}/players`], ['POST', `${T}/players`], ['DELETE', `${T}/players/${ID}`],
    ['PATCH', `${T}/players/${ID}/drop`], ['PATCH', `${T}/players/seeds`], ['POST', `${T}/players/import`],
    ['GET', `${T}/registration-link`], ['GET', `${T}/registrations`], ['POST', `${T}/registrations/${ID}/decision`],
    ['POST', `${T}/start`], ['POST', `${T}/advance`], ['POST', `${T}/force-advance`], ['GET', `${T}/rounds/1/pairings`],
    ['POST', `${T}/pairings/${ID}/result`], ['PATCH', `${T}/pairings/${ID}/result`],
    ['GET', `${T}/rounds/1/standings`], ['POST', `${T}/rounds/1/publish`],
    ['GET', `${T}/judges`], ['POST', `${T}/judges`], ['DELETE', `${T}/judges/${ID}`],
    ['GET', '/api/tournaments/analytics/attendance'], ['GET', '/api/tournaments/analytics/format-popularity'],
    ['GET', `${T}/audit`], ['POST', `${T}/players/${ID}/link`],
    ['GET', '/api/profile/claimable-players'], ['GET', '/api/profile/assignments'], ['GET', '/api/profile/head-to-head'],
    ['POST', `/api/profile/claimable-players/${ID}/claim`],
    ['POST', '/api/api-tokens'], ['GET', '/api/api-tokens'], ['DELETE', `/api/api-tokens/${ID}`],
    ['POST', '/api/auth/refresh'], ['POST', '/api/auth/logout'],
  ])('%s %s counts each person separately', async (method, url) => {
    const type = url.startsWith('/api/auth/') ? 'refresh' : 'access';
    const secret = type === 'access' ? process.env.JWT_SECRET! : process.env.JWT_REFRESH_SECRET!;
    const remaining = async (n: number) => {
      const sub = `00000000-0000-4000-8000-00000000000${n}`;
      const token = jwt.sign({ sub, role: 'organizer', tokenVersion: 0, type }, secret, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60 });
      const res = await app.inject({ method, url, cookies: { [`${type}_token`]: token } });
      return [Number(res.headers['x-ratelimit-limit']), Number(res.headers['x-ratelimit-remaining'])];
    };
    const [limit, left] = await remaining(1);
    expect(left).toBe(limit! - 1);
    expect(await remaining(1)).toEqual([limit, limit! - 2]);
    expect(await remaining(2)).toEqual([limit, limit! - 1]);
  });

  it('serves a busy public page: 300 views a minute from one address', async () => {
    const url = '/api/public/tournaments/00000000-0000-4000-8000-000000000000/rounds/1/standings';
    expect(await times(300, () => app.inject({ method: 'GET', url })))
      .toEqual(Array(300).fill(404)); // no such tournament; still counted
  });
});
