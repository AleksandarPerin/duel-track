import { beforeEach, describe, expect, it, vi } from 'vitest';

// The order matters (see signIn.ts): nobody counts as signed in while the
// new session's cookies arrive, a half-finished sign-out of the previous
// user is completed before their cookie is replaced, and only then does the
// new user own the offline result queue.

const calls: string[] = [];
const user = { id: 'u-b', email: 'b@example.test', display_name: 'B', role: 'player' };
const login = vi.fn();

vi.mock('./auth', () => ({
  completePendingLogout: vi.fn(async () => void calls.push('completePendingLogout')),
  login: (...args: unknown[]) => {
    calls.push('login');
    return login(...args);
  },
  clearPendingLogout: vi.fn(() => void calls.push('clearPendingLogout')),
}));
vi.mock('./sessionUser', () => ({
  setSessionUserId: vi.fn((id: string | null) => void calls.push(`setSessionUserId(${id})`)),
}));
vi.mock('../offline/syncQueue', () => ({
  resumeAuthRequired: vi.fn(async (id: string) => void calls.push(`resumeAuthRequired(${id})`)),
}));

const { signIn } = await import('./signIn');

beforeEach(() => {
  calls.length = 0;
  login.mockReset();
});

describe('signIn', () => {
  it('signs out locally, finishes a pending sign-out, signs in, then hands the queue to the new user', async () => {
    login.mockResolvedValue(user);

    await expect(signIn('b@example.test', 'pw')).resolves.toEqual(user);

    expect(login).toHaveBeenCalledWith('b@example.test', 'pw');
    expect(calls).toEqual([
      'setSessionUserId(null)',
      'completePendingLogout',
      'login',
      'clearPendingLogout',
      'setSessionUserId(u-b)',
      'resumeAuthRequired(u-b)',
    ]);
  });

  it('leaves nobody signed in and keeps the pending sign-out when the sign-in fails', async () => {
    login.mockRejectedValue(new Error('wrong password'));

    await expect(signIn('b@example.test', 'bad')).rejects.toThrow('wrong password');

    expect(calls).toEqual(['setSessionUserId(null)', 'completePendingLogout', 'login']);
  });
});
