import { expect, test, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

// As a TO, I can add a judge by email and remove them again in the browser.
test('the TO adds a judge, who can then enter results; removed, they no longer can', async ({ page, browser, request }) => {
  const judge = await newAccount(request, 'Judge Judy');
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });

  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/1`);
  await page.getByRole('link', { name: 'Judges' }).click();
  await expect(page.getByRole('heading', { name: 'Judges', level: 1 })).toBeVisible();
  await expect(page.getByText(t.name)).toBeVisible();
  await expect(page.getByText('No judges. You can run the event without one.')).toBeVisible();

  const status = page.getByRole('main').getByRole('status');
  await page.getByLabel('Judge’s email').fill('nobody@example.test');
  await page.getByRole('button', { name: 'Add judge' }).click();
  await expect(page.getByRole('alert')).toContainText('No confirmed account uses this email');
  await page.getByLabel('Judge’s email').fill(judge.email);
  await page.getByRole('button', { name: 'Add judge' }).click();
  await expect(status).toHaveText('Judge Judy is now a judge.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Judge’s email')).toHaveValue('');
  await expect(page.getByRole('listitem').filter({ hasText: judge.email })).toContainText('Judge Judy');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const phone = await (await browser.newContext()).newPage();
  await signIn(phone, judge);
  await phone.goto(`/t/${t.id}/r/1`);
  await expect(phone.getByRole('button', { name: 'Submit result' }).first()).toBeVisible();
  await expect(phone.getByRole('link', { name: 'Judges' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove Judge Judy' }).click();
  await expect(status).toHaveText('Judge Judy is no longer a judge.');
  await expect(page.getByText('No judges. You can run the event without one.')).toBeVisible();
  await phone.reload();
  await expect(phone.getByRole('alert')).toContainText('you don’t have access to it');
  await phone.context().close();
});

test('the players page leads to the judges before the event starts', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: ['Ann'] });
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/players`);
  await page.getByRole('link', { name: 'Judges' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/judges$`));
});

test('a judge whose confirmation got lost on the way is in the list after trying again', async ({ page, request }) => {
  const judge = await newAccount(request, 'Judge Judy');
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: ['Ann'] });
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/judges`);
  await expect(page.getByText('No judges. You can run the event without one.')).toBeVisible();

  let lost = false;
  await page.route(`**/api/tournaments/${t.id}/judges`, async (route) => {
    if (route.request().method() !== 'POST' || lost) return route.continue();
    await route.fetch(); // the server saves it, the phone never hears
    lost = true;
    await route.abort();
  });
  await page.getByLabel('Judge’s email').fill(judge.email);
  await page.getByRole('button', { name: 'Add judge' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not reach DuelTrack');
  await page.getByRole('button', { name: 'Add judge' }).click();
  await expect(page.getByRole('alert')).toContainText('already a judge');
  await expect(page.getByRole('listitem').filter({ hasText: judge.email })).toBeVisible();

  // Removed on another device meanwhile: that is what was asked for.
  const { csrfToken } = await (await page.request.get('/api/auth/csrf')).json() as { csrfToken: string };
  expect((await page.request.delete(`/api/tournaments/${t.id}/judges/${judge.id}`, { headers: { 'x-csrf-token': csrfToken } })).status()).toBe(204);
  await page.getByRole('button', { name: 'Remove Judge Judy' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Judge Judy is no longer a judge.');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the TO is warned about a judge who is also on the player list, and signing in leads back here', async ({ page, request }) => {
  const judge = await newAccount(request, 'Judge Judy');
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { judges: [judge.id] });
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json() as { csrfToken: string };
  const guest = { type: 'guest', guest_name: 'Judy', guest_email: judge.email };
  expect((await request.post(`/api/tournaments/${t.id}/players`, { headers: { 'x-csrf-token': csrfToken }, data: guest })).status()).toBe(201);

  await page.goto(`/t/${t.id}/judges`);
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email').fill(organizer.email);
  await page.getByLabel('Password').fill(organizer.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/judges$`));
  await expect(page.getByRole('listitem')).toContainText('A player or sign-up was entered with this email');
});

test('an address typed while the last one is being saved is kept', async ({ page, request }) => {
  const judge = await newAccount(request, 'Judge Judy');
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer);
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/judges`);
  let save = () => {};
  const saved = new Promise<void>((resolve) => { save = resolve; });
  await page.route(`**/api/tournaments/${t.id}/judges`, async (route) => {
    if (route.request().method() === 'POST') await saved;
    await route.continue();
  });
  const email = page.getByLabel('Judge’s email');
  await email.fill(judge.email);
  await page.getByRole('button', { name: 'Add judge' }).click();
  await expect(page.getByRole('button', { name: 'Add judge' })).toBeDisabled();
  await email.fill('next@example.test');
  save();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Judge Judy is now a judge.');
  await expect(email).toHaveValue('next@example.test');
});

test('opened offline, the page loads by itself once the connection is back', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer);
  await signIn(page, organizer);
  await page.route('**/api/tournaments/**', (route) => route.abort());
  await page.goto(`/t/${t.id}/judges`);
  await expect(page.getByRole('alert')).toContainText('Could not reach DuelTrack');
  await page.unroute('**/api/tournaments/**');
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); });
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await expect(page.getByLabel('Judge’s email')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('opened without an answer, the page tries again every 15 seconds and lets a slow answer finish', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer);
  await signIn(page, organizer);
  await page.clock.install();
  let down = true;
  let tries = 0;
  let answer = () => {};
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(`**/api/tournaments/${t.id}/judges`, async (route) => {
    if (down) return route.abort();
    tries += 1;
    await answered;
    await route.continue();
  });
  await page.goto(`/t/${t.id}/judges`);
  await expect(page.getByRole('alert')).toContainText('Could not reach DuelTrack');
  down = false;
  await page.clock.runFor(15_000);
  await expect.poll(() => tries).toBe(1);
  await page.clock.runFor(15_500); // that try is still under way: no other
  answer();
  await expect(page.getByLabel('Judge’s email')).toBeVisible();
  expect(tries).toBe(1);
});

test('a finished tournament offers no new judges, but one can still be removed', async ({ page, request }) => {
  const judge = await newAccount(request, 'Judge Judy');
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { judges: [judge.id] });
  await signIn(page, organizer);
  await page.route(`**/api/tournaments/${t.id}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), status: 'completed' } });
  });
  await page.goto(`/t/${t.id}/judges`);
  await expect(page.getByText('This tournament is over')).toBeVisible();
  await expect(page.getByLabel('Judge’s email')).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove Judge Judy' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Judge Judy is no longer a judge.');
});
