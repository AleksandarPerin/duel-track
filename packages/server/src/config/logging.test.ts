import { describe, expect, it } from 'vitest';
import { logError, logUrl } from './logging';

describe('logUrl', () => {
  it.each([
    ['/register/abc123', '/register/[token]'],
    ['/api/public/register/abc123?x=1', '/api/public/register/[token]'],
    ['/api/auth/oauth/google/callback?code=secret&state=s', '/api/auth/oauth/google/callback'],
    ['/api/auth/register', '/api/auth/register'],
    ['/t/0b0e/r/1', '/t/0b0e/r/1'],
  ])('%s → %s', (url, logged) => {
    expect(logUrl(url)).toBe(logged);
  });
});

describe('logError', () => {
  it('leaves out what Postgres quotes from the row, such as an email address', () => {
    const err = Object.assign(new Error('duplicate key'), {
      code: '23505', constraint: 'users_email_key', detail: 'Key (email)=(ann@example.test) already exists.',
    });
    const logged = logError(err);
    expect(logged).toMatchObject({ type: 'Error', message: 'duplicate key', code: '23505', constraint: 'users_email_key' });
    expect(JSON.stringify(logged)).not.toContain('ann@example.test');
  });
});
