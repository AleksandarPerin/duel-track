import { isSafeRedirect } from './safeRedirect';

// Where someone was going when they created an account or asked for a new
// password (a tournament's sign-up link), kept for when they come back
// through the emailed link.
const KEY = 'dueltrack:after-confirming';

export function rememberRedirect(path: string | null): void {
  try {
    if (isSafeRedirect(path)) localStorage.setItem(KEY, path);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: they land on the dashboard instead.
  }
}

export function takeRedirect(): string | null {
  try {
    const path = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return path;
  } catch {
    return null;
  }
}
