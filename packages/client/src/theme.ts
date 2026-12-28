// Dark or light: the phone's setting until someone taps the button, then
// their choice, on this device. <html data-theme> holds what is shown;
// styles/theme.css has the colours, public/theme.js sets it at first.

export type Theme = 'dark' | 'light';

const KEY = 'dueltrack-theme';
const listeners = new Set<() => void>();
// Also kept here, for a visit where storage is blocked.
let chosen: Theme | null = null;

function readChoice(): Theme | null {
  try {
    const stored = window.localStorage.getItem(KEY);
    return stored === 'dark' || stored === 'light' ? stored : null;
  } catch {
    return null;
  }
}

const phoneSetting = () => window.matchMedia('(prefers-color-scheme: light)');

function show(): void {
  document.documentElement.dataset.theme = chosen ?? (phoneSetting().matches ? 'light' : 'dark');
  listeners.forEach((listener) => listener());
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function chooseTheme(theme: Theme): void {
  chosen = theme;
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Not remembered, but it works until the page is closed.
  }
  show();
}

export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Once, before the app is rendered.
export function startTheme(): void {
  chosen = readChoice();
  phoneSetting().addEventListener('change', show);
  // Chosen in another tab; a null key means that everything was cleared.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    chosen = readChoice();
    show();
  });
  // Back can bring a page out of the browser's memory, which has missed other
  // tabs' choices. With storage blocked, this visit's choice stays.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    chosen = readChoice() ?? chosen;
    show();
  });
  show();
}
