import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// public/theme.js sets the look before the app has loaded, and theme.ts takes
// over from it. They must agree, or the page would change colour on loading.
const firstScript = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');

function phone({ light, stored, blocked = false }: { light: boolean; stored?: string; blocked?: boolean }) {
  const root = { dataset: {} as Record<string, string> };
  const saved = new Map(stored === undefined ? [] : [['dueltrack-theme', stored]]);
  const query = { matches: light, addEventListener: vi.fn() };
  const windowEvents = new Map<string, (e: { key: string | null; persisted?: boolean }) => void>();
  const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const window = {
    matchMedia: () => query,
    addEventListener: (type: string, listener: (e: { key: string | null; persisted?: boolean }) => void) => void windowEvents.set(type, listener),
    get localStorage() {
      if (blocked) throw new Error('blocked');
      return storage;
    },
  };
  vi.stubGlobal('window', window);
  const meta = { content: 'dark light' };
  vi.stubGlobal('document', { documentElement: root, querySelector: () => meta });
  return {
    root, saved, meta,
    backTo(value: string) { // the page returns from the browser's memory, having missed other tabs' events
      saved.set('dueltrack-theme', value);
      windowEvents.get('pageshow')?.({ key: null, persisted: true });
    },
    setTo(nowLight: boolean) {
      query.matches = nowLight;
      query.addEventListener.mock.calls.forEach(([, listener]) => listener());
    },
    otherTab(value: string | null) {
      if (value === null) saved.clear();
      else saved.set('dueltrack-theme', value);
      windowEvents.get('storage')!({ key: value === null ? null : 'dueltrack-theme' });
    },
  };
}

beforeEach(() => vi.resetModules());

describe('dark or light', () => {
  it.each([
    [{ light: true }, 'light'],
    [{ light: false }, 'dark'],
    [{ light: true, stored: 'dark' }, 'dark'],
    [{ light: false, stored: 'light' }, 'light'],
    [{ light: true, stored: 'purple' }, 'light'],
    [{ light: true, blocked: true }, 'light'],
  ])('%o starts %s, in the first script and in the app', async (setup, expected) => {
    const before = phone(setup);
    new Function('window', 'document', firstScript)(window, document);
    expect(before.root.dataset.theme).toBe(expected);
    // The empty page has this colour until the styles arrive.
    expect(before.meta.content).toBe(expected);

    const { root } = phone(setup);
    const theme = await import('./theme');
    theme.startTheme();
    expect(root.dataset.theme).toBe(expected);
    expect(theme.currentTheme()).toBe(expected);
  });

  it('follows the phone until a choice is made, and tells the button', async () => {
    const p = phone({ light: false });
    const { startTheme, chooseTheme, currentTheme, onThemeChange } = await import('./theme');
    startTheme();
    const changed = vi.fn();
    const stop = onThemeChange(changed);
    p.setTo(true);
    expect(currentTheme()).toBe('light');
    chooseTheme('dark');
    expect(p.saved.get('dueltrack-theme')).toBe('dark');
    expect(changed).toHaveBeenCalledTimes(2);
    p.setTo(false);
    p.setTo(true);
    expect(currentTheme()).toBe('dark');
    stop();
    changed.mockClear();
    chooseTheme('light');
    expect(changed).not.toHaveBeenCalled();
  });

  it('takes over a choice made or cleared in another tab', async () => {
    const p = phone({ light: true });
    const { startTheme, currentTheme } = await import('./theme');
    startTheme();
    p.otherTab('dark');
    expect(currentTheme()).toBe('dark');
    p.otherTab(null);
    expect(currentTheme()).toBe('light');
  });

  it('shows the latest choice when the Back button brings the page back', async () => {
    const p = phone({ light: true });
    const { startTheme, currentTheme } = await import('./theme');
    startTheme();
    p.backTo('dark');
    expect(currentTheme()).toBe('dark');
  });

  it('keeps the choice for the visit when storage is blocked', async () => {
    const p = phone({ light: true, blocked: true });
    const { startTheme, chooseTheme, currentTheme } = await import('./theme');
    startTheme();
    chooseTheme('dark');
    p.setTo(false);
    p.setTo(true);
    p.backTo('light'); // unreadable
    expect(currentTheme()).toBe('dark');
  });
});
