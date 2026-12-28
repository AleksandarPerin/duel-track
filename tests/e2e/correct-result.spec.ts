import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// As a TO, I can correct a wrong result from my phone: while the round is
// open, or after it is closed by giving a reason. The standings change;
// rounds already paired do not (PRD RES-02, RES-08).

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function csrf(request: APIRequestContext) {
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json() as { csrfToken: string };
  return { 'x-csrf-token': csrfToken };
}

async function pairings(request: APIRequestContext, id: string, round: number) {
  const players = await (await request.get(`/api/tournaments/${id}/players`)).json() as { id: string; display_name: string }[];
  const name = (pid: string) => players.find((p) => p.id === pid)!.display_name;
  const body = await (await request.get(`/api/tournaments/${id}/rounds/${round}/pairings`)).json() as {
    pairings: { id: string; table_number: number; player1_id: string; player2_id: string }[];
  };
  return body.pairings.map((p) => ({ id: p.id, table: p.table_number, p1: name(p.player1_id), p2: name(p.player2_id) }));
}

// Player 1 wins every table 2-0; closes the round when asked.
async function enterAll(request: APIRequestContext, id: string, { close = false } = {}) {
  const headers = await csrf(request);
  for (const p of await pairings(request, id, 1)) {
    const data = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
    expect((await request.post(`/api/tournaments/${id}/pairings/${p.id}/result`, { headers, data })).status()).toBe(201);
  }
  if (close) expect((await request.post(`/api/tournaments/${id}/advance`, { headers, data: { round_number: 1 } })).status()).toBe(201);
}

const pairingRow = (page: Page, table: number) =>
  page.getByRole('table').first().getByRole('row').filter({ has: page.getByRole('cell', { name: String(table), exact: true }) });

// Text contrast against the nearest painted background (WCAG 2.x formula).
// toBeVisible() passes for white text on white.
const contrast = (button: Locator) => button.evaluate((el) => {
  const rgba = (css: string) => css.match(/[\d.]+/g)!.map(Number);
  const luminance = (css: string) => {
    const [r, g, b] = rgba(css).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  let painted: Element = el;
  while (painted.parentElement && rgba(getComputedStyle(painted).backgroundColor)[3] === 0) painted = painted.parentElement;
  const [hi, lo] = [getComputedStyle(el).color, getComputedStyle(painted).backgroundColor].map(luminance).sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
});

test('while the round is open, a mistyped result can be corrected straight after entering it', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await expect(row.getByRole('button', { name: 'Submit result' })).toBeVisible(); // its first load is done
  let reads = 0;
  page.on('request', (r) => { if (r.url().endsWith('/rounds/1/pairings')) reads++; });
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row.getByRole('button', { name: `Correct result for table ${match.table}` })).toBeVisible();
  await expect(row).toContainText(`${match.p1} wins 2–0`);
  expect(reads).toBe(0); // each read counts towards the pairings rate limit

  const correct = row.getByRole('button', { name: `Correct result for table ${match.table}` });
  expect(await contrast(correct)).toBeGreaterThanOrEqual(4.5);
  await correct.click();
  await expect(row.getByLabel(`Correct result, table ${match.table}`)).toBeFocused();
  await expect(row.getByLabel(`Reason, table ${match.table}`)).toHaveCount(0);
  expect(await contrast(row.getByRole('button', { name: 'Cancel' }))).toBeGreaterThanOrEqual(4.5);
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–1` });
  await row.getByRole('button', { name: 'Save correction' }).click();

  await expect(row.getByRole('status')).toHaveText('Result corrected.');
  await expect(row).toContainText(`${match.p2} wins 2–1`);
  await expect(row.getByRole('button', { name: `Correct result for table ${match.table}` })).toBeFocused();
  await page.reload();
  await expect(pairingRow(page, match.table)).toContainText(`${match.p2} wins 2–1`);
});

test('after the round is closed, a correction needs a reason, updates the standings and is in the audit log', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await enterAll(request, t.id, { close: true });
  const round2 = await pairings(request, t.id, 2);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  const standing = (name: string) => page.getByRole('table').nth(1).getByRole('row').filter({ hasText: name });
  await expect(standing(match.p2)).toContainText('0-1-0');

  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await expect(row).toContainText('Rounds already paired stay as they are.');
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–0` });
  await row.getByRole('button', { name: 'Save correction' }).click();
  await expect(row.getByLabel(`Reason, table ${match.table}`)).toBeFocused(); // required: nothing sent
  await expect(standing(match.p2)).toContainText('0-1-0');

  await row.getByLabel(`Reason, table ${match.table}`).fill('Slip was read upside down');
  await row.getByRole('button', { name: 'Save correction' }).click();
  await expect(row.getByRole('status')).toHaveText('Result corrected. Standings recalculated for round 1.');
  await expect(standing(match.p2)).toContainText('1-0-0');
  await expect(standing(match.p1)).toContainText('0-1-0');
  expect(await pairings(request, t.id, 2)).toEqual(round2);

  const noSideways = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noSideways).toBe(true);

  await page.goto(`/t/${t.id}/audit`);
  await expect(page.getByText(
    `Corrected result for Round 1, Table ${match.table}: ${match.p1} vs ${match.p2} — was ${match.p1} won 2–0, now ${match.p2} won 2–0 — reason: "Slip was read upside down"`,
  )).toBeVisible();
});

test('a result entered offline shows its score once synced, and can then be corrected', async ({ page, context, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await expect(row.getByRole('button', { name: 'Submit result' })).toBeVisible();
  await context.setOffline(true);
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row).toContainText('Queued — will sync');
  await context.setOffline(false);

  await expect(row).toContainText(`${match.p1} wins 2–0`);
  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–0` });
  await row.getByRole('button', { name: 'Save correction' }).click();
  await expect(row.getByRole('status')).toHaveText('Result corrected.');
});

test('a judge gets the score of a synced result even when the first re-read fails', async ({ page, context, request }) => {
  const judge = await newAccount(request, 'E2E Judge'); // unlike an organizer's, a judge's page does not poll
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, judges: [judge.id], start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await page.clock.install();
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await expect(row.getByRole('button', { name: 'Submit result' })).toBeVisible();
  let failed = 0;
  await page.route('**/rounds/1/pairings', (route) => (failed++ === 0
    ? route.fulfill({ status: 429, json: { error: 'RATE' } })
    : route.continue()));
  await context.setOffline(true);
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row).toContainText('Queued — will sync');
  await context.setOffline(false);
  await expect.poll(() => failed).toBe(1);
  await expect(row).toContainText('Recorded');

  await page.clock.runFor(20_000);
  await expect(row).toContainText(`${match.p1} wins 2–0`);
  await expect(row.getByRole('button', { name: `Correct result for table ${match.table}` })).toBeVisible();
});

test('a correction that finishes after moving to another round does not replace that round', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  await enterAll(request, t.id, { close: true });
  const match = (await pairings(request, t.id, 2))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  // In-app navigation, so the page component stays mounted.
  const goTo = (round: number) => page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, `/t/${t.id}/r/${round}`);
  await goTo(2);
  const row = pairingRow(page, match.table);
  await row.getByRole('button', { name: 'Submit result' }).click();
  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–0` });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/result', async (route) => { await held; await route.continue(); });
  await row.getByRole('button', { name: 'Save correction' }).click();
  await goTo(1);
  await expect(page.getByRole('heading', { name: /^Round 1 / })).toBeVisible();
  const patched = page.waitForResponse((r) => r.request().method() === 'PATCH');
  release();
  expect((await patched).status()).toBe(200);
  await page.waitForTimeout(500); // long enough for a wrong re-read to land
  await expect(page.getByRole('heading', { name: /^Round 1 / })).toBeVisible();
});

test('a saved correction is still confirmed when the page cannot refresh afterwards', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await enterAll(request, t.id, { close: true });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–0` });
  await row.getByLabel(`Reason, table ${match.table}`).fill('Wrong slip');
  await page.route('**/api/tournaments/*/rounds/1/*', (route) => route.fulfill({ status: 429, json: { error: 'RATE' } }));
  await row.getByRole('button', { name: 'Save correction' }).click();

  await expect(row.getByRole('status')).toHaveText(
    'Result corrected. Standings recalculated for round 1. Reload the page to see the latest standings.',
  );
  await expect(row).toContainText(`${match.p2} wins 2–0`);
});

test('a correction made on another device meanwhile is not overwritten', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await enterAll(request, t.id);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p2} wins 2–0` });

  const data = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 1, games_drawn: 0 };
  expect((await request.patch(`/api/tournaments/${t.id}/pairings/${match.id}/result`, { headers: await csrf(request), data })).status()).toBe(200);
  await row.getByRole('button', { name: 'Save correction' }).click();

  await expect(row.getByRole('alert')).toContainText('Someone else changed this result');
  await expect(row).toContainText(`${match.p1} wins 2–1`);
});

test('a judge can correct an open round but not a closed one', async ({ page, request }) => {
  const judge = await newAccount(request, 'E2E Judge');
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, judges: [judge.id], start: true });
  await enterAll(request, t.id);
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  await expect(page.getByRole('button', { name: /^Correct result for table/ })).toHaveCount(4);
  expect((await request.post(`/api/tournaments/${t.id}/advance`, { headers: await csrf(request), data: { round_number: 1 } })).status()).toBe(201);
  await page.reload();
  await expect(page.getByRole('heading', { name: /Round 1 .*completed/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Correct result for table/ })).toHaveCount(0);
});

// As a TO or judge, I can enter a match that time cut short (MTR 2.1, 2.4).
test('a 1–0 when time ran out can be entered, and corrected to 1–0–1', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await pairings(request, t.id, 1))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, match.table);
  await row.getByLabel(`Result for table ${match.table}`).selectOption({ label: `${match.p1} wins 1–0` });
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row).toContainText(`${match.p1} wins 1–0`);
  await row.getByRole('button', { name: `Correct result for table ${match.table}` }).click();
  await row.getByLabel(`Correct result, table ${match.table}`).selectOption({ label: `${match.p1} wins 1–0–1` });
  await row.getByRole('button', { name: 'Save correction' }).click();
  await expect(row.getByRole('status')).toHaveText('Result corrected.');
  await page.reload();
  await expect(pairingRow(page, match.table)).toContainText(`${match.p1} wins 1–0–1`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
