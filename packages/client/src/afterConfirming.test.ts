import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberRedirect, takeRedirect } from './afterConfirming';

const LINK = `/register/${'ab'.repeat(32)}?signedIn=1`;

describe('where to go after confirming an email address', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  it('is given out once', () => {
    rememberRedirect(LINK);
    expect(takeRedirect()).toBe(LINK);
    expect(takeRedirect()).toBeNull();
  });

  it('forgets an earlier sign-up’s when there is none, or an unsafe one', () => {
    for (const next of [null, 'https://evil.example']) {
      rememberRedirect(LINK);
      rememberRedirect(next);
      expect(takeRedirect()).toBeNull();
    }
  });
});
