import { describe, it, expect } from 'vitest';
import { isSafeRedirect, redirectQuery } from './safeRedirect';

// ?redirect= on /login and /signup may only lead back into the app's own
// pages a signed-out visitor is sent from, never to another origin.
const TOKEN = 'a'.repeat(64);

describe('isSafeRedirect', () => {
  it.each([
    '/dashboard',
    '/account',
    '/tournaments/new',
    '/t/0b6c3d7e-1111-4222-8333-944455556666/players',
    '/t/0b6c3d7e-1111-4222-8333-944455556666/judges',
    '/t/0b6c3d7e-1111-4222-8333-944455556666/r/3',
    '/t/0b6c3d7e-1111-4222-8333-944455556666/audit',
    `/register/${TOKEN}`,
    `/register/${TOKEN}?signedIn=1`,
    `/register/${TOKEN.toUpperCase()}?signedIn=1`,
  ])('allows %s', (path) => {
    expect(isSafeRedirect(path)).toBe(true);
  });

  it.each([
    'https://evil.example/phish',
    '//evil.example/phish',
    '/\\evil.example',
    'javascript:alert(1)',
    '/dashboard/../../evil',
    '/dashboard?next=//evil.example',
    `/register/${TOKEN}x`,
    `/register/${'a'.repeat(63)}`,
    '/t/x/r/1/extra',
    '/login',
    '/tournaments/new/extra',
    '/t/x/players/extra',
    '',
  ])('refuses %s', (path) => {
    expect(isSafeRedirect(path)).toBe(false);
  });

  it('refuses a missing value', () => {
    expect(isSafeRedirect(null)).toBe(false);
  });
});

describe('redirectQuery', () => {
  it('carries a safe redirect on, encoded', () => {
    expect(redirectQuery(`/register/${TOKEN}?signedIn=1`)).toBe(
      `?redirect=${encodeURIComponent(`/register/${TOKEN}?signedIn=1`)}`,
    );
  });

  it('drops an unsafe or missing one', () => {
    expect(redirectQuery('//evil.example')).toBe('');
    expect(redirectQuery(null)).toBe('');
  });
});
