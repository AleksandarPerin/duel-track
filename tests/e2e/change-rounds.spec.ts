import { test, expect, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// As a TO, when more players turn up than I expected, I can change the Swiss
// rounds and top cut on my phone before the start, guided by the MTR
// suggestion for the players actually entered. Afterwards they are fixed.
//
// tournamentOwnedBy creates 3 Swiss rounds, no top cut. The expected
// suggestion for 12 players (5 Swiss rounds, then a Top 4) is MTR Appendix E
// (27 February 2026), 9–16 players without a booster-draft playoff.

const TWELVE = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kai', 'Lea'];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('the TO changes rounds and cut to the MTR suggestion for the players who came', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: TWELVE });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);

  const rounds = page.getByRole('region', { name: 'Rounds' });
  await expect(rounds).toContainText('3 Swiss rounds, no top cut');
  await page.getByText('Change rounds').click();
  await expect(rounds).toContainText('MTR recommendation for 9–16 players: 5 Swiss rounds, then a Top 4.');

  await rounds.getByRole('button', { name: 'Use the suggestion' }).click();
  // Focus stays on the button, so the change is announced.
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Filled in 5 Swiss rounds, then a Top 4. Save rounds to keep them.',
  );
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('5');
  await expect(page.getByLabel('Top cut')).toHaveValue('4');
  await rounds.getByRole('button', { name: 'Save rounds' }).click();

  await expect(page.getByRole('main').getByRole('status')).toHaveText('Saved: 5 Swiss rounds, then a Top 4.');
  // Visible where the TO is looking, not only in the status line further down.
  await expect(rounds.getByText('Saved: 5 Swiss rounds, then a Top 4.')).toBeInViewport();
  await expect(rounds.getByRole('button', { name: 'Use the suggestion' })).toHaveCount(0);
  // Editing again: the confirmation no longer describes the fields.
  await page.getByLabel('Swiss rounds').fill('6');
  await expect(rounds.getByText('Saved: 5 Swiss rounds, then a Top 4.')).toHaveCount(0);
  await page.getByLabel('Swiss rounds').fill('5');

  const noSideways = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );
  expect(noSideways).toBe(true);

  // Saved, not just shown.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Rounds' })).toContainText('5 Swiss rounds, then a Top 4');
});

test('the TO can set their own numbers instead of the suggestion', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: ['Ann', 'Ben'] });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);

  // Fewer than 5 players: Appendix E has nothing to suggest.
  await page.getByText('Change rounds').click();
  const rounds = page.getByRole('region', { name: 'Rounds' });
  await expect(rounds.getByRole('button', { name: 'Use the suggestion' })).toHaveCount(0);

  await page.getByLabel('Swiss rounds').fill('4');
  await page.getByLabel('Top cut').selectOption({ label: 'Top 2' });
  await rounds.getByRole('button', { name: 'Save rounds' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Saved: 4 Swiss rounds, then a Top 2.');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Rounds' })).toContainText('4 Swiss rounds, then a Top 2');
});

test('if the tournament starts while the page is open, saving says so and locks the rounds', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: TWELVE.slice(0, 8) });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await page.getByText('Change rounds').click();
  await page.getByLabel('Swiss rounds').fill('6');

  // Started from another device (the API session tournamentOwnedBy signed in).
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers: { 'x-csrf-token': csrfToken }, data: {} })).status()).toBe(201);

  await page.getByRole('button', { name: 'Save rounds' }).click();

  const note = page.getByText('Not saved: the tournament has started, so its rounds and top cut can no longer change.');
  await expect(note).toBeVisible();
  await expect(note).toBeFocused();
  await expect(page.getByText('The tournament has started, so players can no longer be added or removed here.')).toBeVisible();
  await expect(page.getByLabel('Swiss rounds')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Rounds' })).toContainText('3 Swiss rounds, no top cut');
});

test('a judge sees the rounds but cannot change them', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: ['Ann'], judges: [judge.id] });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('region', { name: 'Rounds' })).toContainText('3 Swiss rounds, no top cut');
  await expect(page.getByText('Change rounds')).toHaveCount(0);
  await expect(page.getByLabel('Swiss rounds')).toHaveCount(0);
});

test('saving rounds leaves an unrelated add-player error in place', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await page.getByLabel('Player name').fill('   ');
  await page.getByRole('button', { name: 'Add player' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('Enter the player’s name (up to 100 characters).');

  await page.getByText('Change rounds').click();
  await page.getByLabel('Swiss rounds').fill('4');
  await page.getByRole('button', { name: 'Save rounds' }).click();
  await expect(page.getByRole('region', { name: 'Rounds' }).getByText('Saved: 4 Swiss rounds, no top cut.')).toBeVisible();
  await expect(alert).toHaveText('Enter the player’s name (up to 100 characters).');
});
