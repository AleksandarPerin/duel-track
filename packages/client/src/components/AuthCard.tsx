import { useEffect, useRef, type ReactNode } from 'react';
import { ThemeButton } from './ThemeButton';

// The centered card of the account pages. With `announce`, a card that replaces a form takes focus,
// so keyboard and screen-reader users carry on from its heading.
export function AuthCard({ title, announce = false, children }: { title: string; announce?: boolean; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (announce) heading.current?.focus();
  }, [announce, title]);
  return (
    <main className="page page--centered">
      <ThemeButton corner />
      <div className="auth-card">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}
