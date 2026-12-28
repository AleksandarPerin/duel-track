import { useSyncExternalStore } from 'react';
import { chooseTheme, currentTheme, onThemeChange } from '../theme';

// Switches to the other look; the picture shows which. In the header, or with
// `corner` at the top right of a page without one.
export function ThemeButton({ corner = false }: { corner?: boolean }) {
  const other = useSyncExternalStore(onThemeChange, currentTheme) === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={corner ? 'theme-button theme-button--corner' : 'theme-button'}
      aria-label={`Switch to ${other} mode`}
      onClick={() => chooseTheme(other)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {other === 'light' ? (
          <>
            <circle cx="12" cy="12" r="4.5" fill="currentColor" />
            <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" />
          </>
        ) : (
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor" />
        )}
      </svg>
    </button>
  );
}
