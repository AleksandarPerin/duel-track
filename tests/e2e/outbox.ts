import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';

// The server under test writes its emails here instead of sending them
// (playwright.config.ts).
export const EMAIL_OUTBOX = path.join(tmpdir(), 'dueltrack-e2e-outbox.jsonl');

type EmailPage = 'confirm-email' | 'reset-password';

// The newest link to `page` emailed to this address, once there are `count`.
export async function emailedLink(email: string, page: EmailPage, count = 1): Promise<string> {
  const links = () => (existsSync(EMAIL_OUTBOX) ? readFileSync(EMAIL_OUTBOX, 'utf8') : '')
    .split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as { to: string; text: string })
    .filter((m) => m.to === email.toLowerCase())
    .flatMap((m) => m.text.match(new RegExp(`http\\S+/${page}#\\S+`)) ?? []);
  await expect.poll(() => links().length).toBeGreaterThanOrEqual(count);
  return links().at(-1)!;
}
