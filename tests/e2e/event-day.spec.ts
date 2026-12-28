import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// Running an event from phones, start to finish: staying signed in, entering
// results, getting around, and what players see.

const FULL_NAMES = [
  'Aleksandra Petrovic', 'Benjamin Oduya-Clarke', 'Charlotte van der Berg', 'Dominik Wojciechowski',
  'Evangelina Papadopoulos', 'Francisco Hernandez', 'Gwendolyn Fitzgerald', 'Hristo Konstantinov',
];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function headers(request: APIRequestContext) {
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json() as { csrfToken: string };
  return { 'x-csrf-token': csrfToken };
}

async function round1(request: APIRequestContext, id: string) {
  const body = await (await request.get(`/api/tournaments/${id}/rounds/1/pairings`)).json() as { pairings: { id: string; table_number: number }[] };
  return body.pairings;
}

const P1_WINS = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };

async function finishRound1(request: APIRequestContext, id: string) {
  const h = await headers(request);
  for (const p of await round1(request, id)) {
    expect((await request.post(`/api/tournaments/${id}/pairings/${p.id}/result`, { headers: h, data: P1_WINS })).status()).toBe(201);
  }
  expect((await request.post(`/api/tournaments/${id}/advance`, { headers: h, data: { round_number: 1 } })).status()).toBe(201);
}

const pairingRow = (page: Page, table: number) =>
  page.getByRole('table').first().getByRole('row').filter({ has: page.getByRole('cell', { name: String(table), exact: true }) });

test('a judge stays signed in past the 15-minute access token, and can enter a result', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, 1);
  await expect(row.getByRole('button', { name: 'Submit result' })).toBeVisible();

  await context.clearCookies({ name: 'access_token' }); // the browser drops it after 15 minutes
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row.getByRole('button', { name: /^Correct result/ })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/r/1$`));

  await context.clearCookies({ name: 'access_token' });
  await page.goto('/dashboard');
  await expect(page.getByText(t.name)).toBeVisible();
});

test('once the whole session has ended, the judge signs in again and is back on the round', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  await context.clearCookies();
  await page.goto(`/t/${t.id}/r/1`);
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await page.getByLabel('Email').fill(judge.email);
  await page.getByLabel('Password').fill(judge.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/r/1$`));
});

test('a result entered offline that conflicts with a recorded one shows both scores, also after a reload', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, 1);
  await row.getByRole('combobox').selectOption({ index: 2 }); // player 2 wins 2–0
  await context.setOffline(true);
  await row.getByRole('button', { name: 'Submit result' }).click();
  await expect(row).toContainText('Queued');
  const [p] = (await round1(request, t.id)).filter((x) => x.table_number === 1);
  await request.post(`/api/tournaments/${t.id}/pairings/${p!.id}/result`, { headers: await headers(request), data: P1_WINS });
  await context.setOffline(false);

  await expect(row.getByRole('alert')).toContainText(/The recorded result is .* wins 2–0\. You entered .* wins 2–0/);
  await page.reload();
  await expect(row.getByRole('alert')).toContainText('The recorded result is');

  // Settled with a third score: nothing is left to warn about.
  await row.getByRole('button', { name: /^Correct result/ }).click();
  await row.getByRole('combobox').selectOption({ index: 3 });
  await row.getByRole('button', { name: 'Save correction' }).click();
  await expect(row.getByRole('status').filter({ hasText: 'Result corrected.' })).toBeVisible();
  await expect(row.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(row.getByRole('button', { name: /^Correct result/ })).toBeVisible();
  await expect(row.getByRole('alert')).toHaveCount(0);
});

test('entering a different score than one already recorded shows both, instead of "Recorded"', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  const pairings = await round1(request, t.id);
  const h = await headers(request);
  const enterElsewhere = (p: { id: string }) =>
    request.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, { headers: h, data: P1_WINS });
  const conflicting = pairingRow(page, pairings[0]!.table_number);
  const select = conflicting.getByRole('combobox');
  await expect(select).toBeVisible(); // loaded before the other score exists
  await enterElsewhere(pairings[0]!);

  const [recorded, , mine] = await select.getByRole('option').allTextContents();
  await select.selectOption({ index: 2 }); // player 2 wins 2–0
  await conflicting.getByRole('button', { name: 'Submit result' }).click();
  await expect(conflicting.getByRole('alert')).toContainText(`The recorded result is ${recorded}`);
  await expect(conflicting.getByRole('alert')).toContainText(`You entered ${mine}`);
  await expect(conflicting.getByRole('button', { name: /^Correct result/ })).toBeVisible();
  await conflicting.getByRole('button', { name: 'Got it' }).click(); // the recorded score was right
  await expect(conflicting.getByRole('alert')).toHaveCount(0);
  await expect(conflicting.getByRole('button', { name: /^Correct result/ })).toBeFocused();

  // The same score from both is no conflict.
  await enterElsewhere(pairings[1]!);
  const same = pairingRow(page, pairings[1]!.table_number);
  await same.getByRole('button', { name: 'Submit result' }).click();
  await expect(same.getByRole('button', { name: /^Correct result/ })).toBeVisible();
  await expect(same.getByRole('alert')).toHaveCount(0);
});

test('every table’s players, score and Submit fit on a 375px screen without scrolling sideways', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, start: true });
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/1`);
  for (const { table_number } of await round1(request, t.id)) {
    const row = pairingRow(page, table_number);
    await expect(row.getByRole('cell')).toHaveCount(4); // all() doesn't wait
    const parts = [...await row.getByRole('cell').all(), row.getByRole('combobox'), row.getByRole('button', { name: 'Submit result' })];
    for (const part of parts) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
    }
  }
  await expect(page.getByRole('columnheader', { name: 'Player 1' })).toBeAttached();
});

test('mid-event the TO can reach the players and earlier rounds by links alone', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, start: true });
  await finishRound1(request, t.id);
  await signIn(page, organizer);
  await page.getByRole('listitem').filter({ hasText: t.name }).getByRole('link', { name: /Round 2/ }).click();
  const nav = page.getByRole('navigation', { name: 'Tournament' });
  await expect(nav.getByRole('link', { name: 'Round 2' })).toHaveAttribute('aria-current', 'page');

  await nav.getByRole('link', { name: 'Round 1' }).click();
  await expect(page.getByRole('heading', { name: /^Round 1/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Correct result/ }).first()).toBeVisible();

  await nav.getByRole('link', { name: 'Players' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/players$`));
  await page.goto('/dashboard');
  await page.getByRole('listitem').filter({ hasText: t.name }).getByRole('link', { name: 'Players' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/players$`));
});

test('a judge gets links to the rounds but not to managing players', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  const card = page.getByRole('listitem').filter({ hasText: t.name });
  await expect(card.getByRole('link', { name: 'Players' })).toHaveCount(0);
  await card.getByRole('link', { name: /Round 1/ }).click();
  const nav = page.getByRole('navigation', { name: 'Tournament' });
  await expect(nav.getByRole('link', { name: 'Round 1' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Players' })).toHaveCount(0);
});

test('a player’s open public page moves on to the next round by itself', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, start: true });
  await page.clock.install();
  await page.goto(`/t/${t.id}`);
  await expect(page.getByRole('heading', { name: /^Round 1/ })).toBeVisible();
  await finishRound1(request, t.id);
  await page.clock.runFor(30_000);
  await expect(page.getByRole('heading', { name: /^Round 2/ })).toBeVisible();

  // Including what happens after the round is closed.
  expect((await request.post(`/api/tournaments/${t.id}/rounds/1/publish`, { headers: await headers(request), data: {} })).ok()).toBe(true);
  // A round the player picked stays put.
  await page.getByLabel('Round').selectOption('1');
  await page.clock.runFor(30_000);
  await expect(page.getByRole('columnheader', { name: 'OMW%' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Round 1/ })).toBeVisible();
});

test('signed in, I can register a friend by name, and myself by leaving the name blank', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const player = await newAccount(request, 'Paula Player');
  const t = await tournamentOwnedBy(request, organizer, { openRegistration: true });
  const { token } = await (await request.get(`/api/tournaments/${t.id}/registration-link`)).json() as { token: string };
  await signIn(page, player);

  await page.goto(`/register/${token}`);
  await expect(page.getByText('You’re signed in as Paula Player')).toBeVisible();
  await page.getByLabel('Name').fill('My Friend Bob');
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText('Registration submitted')).toBeVisible();

  await page.goto(`/register/${token}`);
  await context.clearCookies({ name: 'access_token' }); // still signed in, 15 minutes later
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText('Registration submitted')).toBeVisible();

  const list = await (await request.get(`/api/tournaments/${t.id}/registrations`)).json() as { display_name: string; user_id: string | null }[];
  expect(list.map((r) => [r.display_name, r.user_id]).sort()).toEqual([['My Friend Bob', null], ['Paula Player', player.id]]);
});

test('a judge whose result was saved is not told to undo the TO’s later correction', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES, judges: [judge.id], start: true });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  const row = pairingRow(page, 1);
  await expect(row.getByRole('button', { name: 'Submit result' })).toBeVisible();
  await context.setOffline(true);
  await row.getByRole('button', { name: 'Submit result' }).click(); // player 1 wins 2–0
  await expect(row).toContainText('Queued');
  // The server has this result already, as when only its reply was lost.
  const [p] = (await round1(request, t.id)).filter((x) => x.table_number === 1);
  const h = await headers(request);
  const url = `/api/tournaments/${t.id}/pairings/${p!.id}/result`;
  await request.post(url, { headers: h, data: P1_WINS });
  await context.setOffline(false);
  await expect(row.getByRole('button', { name: /^Correct result/ })).toBeVisible();

  const corrected = { outcome: 'player2_win', player1_game_wins: 0, player2_game_wins: 2, games_drawn: 0 };
  expect((await request.patch(url, { headers: h, data: { ...corrected, expected: P1_WINS } })).status()).toBe(200);
  await page.reload();
  await expect(row).toContainText('wins 2–0');
  await expect(row.getByRole('button', { name: /^Correct result/ })).toBeVisible();
  await expect(row.getByRole('alert')).toHaveCount(0);
});

test('a judge cannot sign up under a typed name, even after the access token ran out', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { judges: [judge.id], openRegistration: true });
  const { token } = await (await request.get(`/api/tournaments/${t.id}/registration-link`)).json() as { token: string };
  await signIn(page, judge);
  await page.goto(`/register/${token}`);
  await context.clearCookies({ name: 'access_token' });
  await page.getByLabel('Name').fill('E2E Judge');
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('alert')).toContainText('judges of this tournament can\'t register');
});

test('a player waiting on the public page before round 1 sees the pairings appear', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: FULL_NAMES });
  await page.clock.install();
  await page.goto(`/t/${t.id}`);
  await expect(page.getByRole('alert')).toContainText('hasn\'t started yet');
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers: await headers(request), data: {} })).status()).toBe(201);
  await page.clock.runFor(30_000);
  await expect(page.getByRole('heading', { name: /^Round 1/ })).toBeVisible();
});

test('on the sign-up page an ended session leads to signing in, not a dead end', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const player = await newAccount(request, 'Paula Player');
  const t = await tournamentOwnedBy(request, organizer, { openRegistration: true });
  const { token } = await (await request.get(`/api/tournaments/${t.id}/registration-link`)).json() as { token: string };
  await signIn(page, player);
  await context.clearCookies();
  await page.goto(`/register/${token}`);
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('alert')).toContainText('Your session has ended');
  await expect(page.getByText('You’re signed in as')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', new RegExp(`redirect=.*${token}`));
});
