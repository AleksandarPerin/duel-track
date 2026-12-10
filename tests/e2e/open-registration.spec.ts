import { test, expect, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// As a TO, I can open sign-ups for a tournament I created in the app, share
// its link, and approve the players who register through it.

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('the TO opens sign-ups, a player registers by the link, and the TO approves them', async ({ page, browser, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: ['Ann'] });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText('Sign-ups stay open until you start the tournament.')).toBeVisible();

  await page.getByRole('button', { name: 'Open sign-ups' }).click();

  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/registrations$`));
  const link = await page.getByLabel('Shareable signup link').inputValue();
  expect(link).toMatch(/\/register\/[0-9a-f]{64}$/);

  // A player on their own phone, not signed in.
  const playerPhone = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const player = await playerPhone.newPage();
  await player.goto(link);
  await expect(player.getByRole('heading', { name: t.name })).toBeVisible();
  await player.getByLabel('Name').fill('Walk-up Wendy');
  await player.getByRole('button', { name: 'Register' }).click();
  await expect(player.getByText('Registration submitted')).toBeVisible();
  await playerPhone.close();

  await page.reload();
  const request_ = page.getByRole('listitem').filter({ hasText: 'Walk-up Wendy' });
  await request_.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('heading', { name: /Pending \(0\)/ })).toBeVisible();

  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('list', { name: 'Players in seed order' }).getByRole('listitem')).toHaveText([/Ann/, /Walk-up Wendy/]);
});

test('once sign-ups are open, the players page links to the sign-up link and requests', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { openRegistration: true });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('button', { name: 'Open sign-ups' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Sign-up link and requests' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/registrations$`));
});

test('a judge cannot open sign-ups', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { judges: [judge.id] });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText('Only the tournament organizer can change the player list.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open sign-ups' })).toHaveCount(0);
});

test('after the start there is no way to open sign-ups', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], start: true });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText('The tournament has started', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open sign-ups' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign-up link and requests' })).toHaveCount(0);
});

test('if sign-ups were already opened on another device, the button still takes the TO to the link', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('button', { name: 'Open sign-ups' })).toBeVisible();

  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  expect((await request.post(`/api/tournaments/${t.id}/registration/open`, { headers: { 'x-csrf-token': csrfToken }, data: {} })).status()).toBe(200);

  await page.getByRole('button', { name: 'Open sign-ups' }).click();
  // The goal is met either way: on to the link and requests, no error.
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/registrations$`));
  await expect(page.getByLabel('Shareable signup link')).toHaveValue(/\/register\/[0-9a-f]{64}$/);
});
