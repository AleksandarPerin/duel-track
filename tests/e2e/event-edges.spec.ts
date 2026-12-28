import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// The smaller things that confuse people at an event: what an error says, who
// won, and who sees what.

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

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

// Player 1 wins every match of the round, then the round is closed.
async function playRound(request: APIRequestContext, id: string, round: number) {
  const h = await headers(request);
  const { pairings } = await (await request.get(`/api/tournaments/${id}/rounds/${round}/pairings`)).json() as { pairings: { id: string; is_bye: boolean }[] };
  const data = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
  for (const p of pairings.filter((x) => !x.is_bye)) {
    expect((await request.post(`/api/tournaments/${id}/pairings/${p.id}/result`, { headers: h, data })).status()).toBe(201);
  }
  expect((await request.post(`/api/tournaments/${id}/advance`, { headers: h, data: { round_number: round } })).ok()).toBe(true);
}

test('a wrong password is explained in words', async ({ page, request }) => {
  const account = await newAccount(request);
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('That email and password don’t match. Check both and try again.');
});

test('a round that does not exist is explained in words', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/7`);
  await expect(page.getByRole('alert')).toHaveText('This round doesn’t exist, or you don’t have access to it.');
});

test('someone without access is told so, not that the connection is bad', async ({ page, request }) => {
  const t = await tournamentOwnedBy(request, await newAccount(request), { players: EIGHT, start: true });
  await signIn(page, await newAccount(request, 'E2E Stranger'));
  // The player list answers first here, and then the pairings.
  await page.route('**/rounds/1/pairings', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.goto(`/t/${t.id}/r/1`);
  await expect(page.getByRole('alert')).toHaveText('This round doesn’t exist, or you don’t have access to it.');
});

test('the final offers only wins, and then the champion is named to the TO and the public', async ({ page, browser, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT });
  const h = await headers(request);
  expect((await request.patch(`/api/tournaments/${t.id}`, { headers: h, data: { top_cut: 2 } })).ok()).toBe(true);
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers: h, data: {} })).status()).toBe(201);
  for (const round of [1, 2, 3]) await playRound(request, t.id, round);

  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/4`);
  const options = page.getByRole('combobox').getByRole('option');
  await expect(options.first()).toHaveText(/ wins 2–0$/);
  for (const label of await options.allTextContents()) expect(label).toMatch(/ wins \d–\d/);
  const champion = (await options.first().textContent())!.replace(' wins 2–0', '');
  await playRound(request, t.id, 4);

  await page.reload();
  await expect(page.getByText(`Champion: ${champion}`)).toBeVisible();
  const visitor = await browser.newPage();
  await visitor.goto(`/t/${t.id}`);
  await expect(visitor.getByText(`Champion: ${champion}`)).toBeVisible();
  await expect(visitor.getByText('Elimination rounds have no standings')).toBeVisible();
  await visitor.close();
});

test('a judge sees a closed round’s standings before they are published, without a publish button', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, judges: [judge.id], start: true });
  await playRound(request, t.id, 1);
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/r/1`);
  await expect(page.getByText('Not published yet: only the organizer and judges can see these.')).toBeVisible();
  await expect(page.getByRole('table').nth(1).getByRole('row')).toHaveCount(9);
  await expect(page.getByRole('button', { name: /publish/i })).toHaveCount(0);
});

test('starting while sign-ups wait for approval warns the TO first', async ({ page, browser, baseURL, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, openRegistration: true });
  const { token } = await (await request.get(`/api/tournaments/${t.id}/registration-link`)).json() as { token: string };
  // As two anonymous guests: the TO is refused through the link.
  const guest = await browser.newContext({ baseURL });
  for (const guest_name of ['Late Lou', 'Late Mia']) {
    expect((await guest.request.post(`/api/public/register/${token}`, { headers: await headers(guest.request), data: { guest_name } })).status()).toBe(201);
  }
  await guest.close();

  await signIn(page, organizer);
  const card = page.getByRole('listitem').filter({ hasText: t.name });
  await card.getByRole('button', { name: 'Start Tournament' }).click();
  await expect(card.getByRole('alert')).toHaveText('2 sign-ups are still waiting for your approval. They won’t be in the tournament if you start now.');
  await expect(card.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  await expect(card.getByRole('button', { name: 'Confirm' })).toBeFocused();

  // Cancelled and reopened while the first check hangs: its 5-second timeout
  // must not replace what the second one found.
  await card.getByRole('button', { name: 'Cancel' }).click();
  let checks = 0;
  await page.route('**/registrations', async (route) => {
    if (++checks > 1) await route.continue(); // the first one never answers
  });
  await card.getByRole('button', { name: 'Start Tournament' }).click();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await card.getByRole('button', { name: 'Start Tournament' }).click();
  await expect(card.getByRole('alert')).toContainText('2 sign-ups');
  await page.waitForTimeout(5_500);
  await expect(card.getByRole('alert')).toContainText('2 sign-ups');
});

test('a round page opened offline loads by itself once the connection is back', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  await signIn(page, organizer);
  const round1 = page.getByRole('listitem').filter({ hasText: t.name }).getByRole('link', { name: /Round 1/ });
  await expect(round1).toBeVisible();
  await page.context().setOffline(true);
  await round1.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByRole('heading', { name: /^Round 1/ })).toBeVisible();
});

test('a 100-character name without spaces fits a phone screen everywhere', async ({ page, request }) => {
  const long = 'W'.repeat(100);
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: [long, ...EIGHT.slice(1)], openRegistration: true });
  const h = await headers(request);
  expect((await request.patch(`/api/tournaments/${t.id}`, { headers: h, data: { name: 'M'.repeat(100) } })).ok()).toBe(true);
  await signIn(page, organizer);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect(page.getByText('M'.repeat(100))).toBeVisible();
  expect(await overflow(), 'dashboard').toBeLessThanOrEqual(0);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText(long)).toBeVisible();
  expect(await overflow(), 'players').toBeLessThanOrEqual(0);
  await request.post(`/api/tournaments/${t.id}/start`, { headers: h, data: {} });
  await playRound(request, t.id, 1);
  for (const path of [`/t/${t.id}/r/1`, `/t/${t.id}?round=1`]) {
    await page.goto(path);
    await expect(page.getByText(long).first()).toBeVisible();
    expect(await overflow(), path).toBeLessThanOrEqual(0);
  }
});

// As a TO or player, I can follow a Top 8 as a fixed bracket (MTR 10.4).
test('in a Top 8 the winner of table 1 meets the winner of table 4, also after an upset', async ({ page, browser, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT });
  const h = await headers(request);
  expect((await request.patch(`/api/tournaments/${t.id}`, { headers: h, data: { top_cut: 8 } })).ok()).toBe(true);
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers: h, data: {} })).status()).toBe(201);
  for (const round of [1, 2, 3]) await playRound(request, t.id, round);

  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/4`);
  const winners: string[] = [];
  for (const table of [1, 2, 3, 4]) {
    const select = page.getByLabel(`Result for table ${table}`);
    // Table 1 is the upset: seed 8 (the second player) beats seed 1.
    const choice = select.getByRole('option', { name: / wins 2–0$/ }).nth(table === 1 ? 1 : 0);
    const label = (await choice.textContent())!;
    winners.push(label.replace(' wins 2–0', ''));
    await select.selectOption({ label });
    const row = page.getByRole('table').first().getByRole('row').filter({ has: page.getByRole('cell', { name: String(table), exact: true }) });
    await row.getByRole('button', { name: 'Submit result' }).click();
    await expect(row).toContainText(label);
  }
  await page.getByRole('button', { name: 'Close Round 4' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/r/5$`));

  const visitor = await browser.newPage();
  await visitor.goto(`/t/${t.id}`);
  for (const [viewer, name] of [[page, 'TO'], [visitor, 'public']] as const) {
    for (const [table, pair] of [[1, [0, 3]], [2, [1, 2]]] as const) {
      const row = viewer.getByRole('row').filter({ has: viewer.getByRole('cell', { name: String(table), exact: true }) }).first();
      for (const i of pair) await expect(row, `${name}, table ${table}`).toContainText(winners[i]!);
    }
  }
  await visitor.close();
});
