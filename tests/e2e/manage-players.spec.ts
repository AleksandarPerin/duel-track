import { test, expect, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// As a TO, I can add walk-in players to my tournament on my phone, one after
// another, remove one who leaves before it starts, and start once there are
// enough (8).

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function addPlayer(page: Page, name: string) {
  await page.getByLabel('Player name').fill(name);
  await page.getByLabel('Player name').press('Enter');
  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Added ${name}.`);
}

test('the TO adds walk-ins one after another from the dashboard', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);

  await page.getByRole('listitem').filter({ hasText: t.name }).getByRole('link', { name: 'Players' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/players$`));
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
  await expect(page.getByText(t.name)).toBeVisible();
  await expect(page.getByText('No players yet. 8 are needed to start.')).toBeVisible();

  await addPlayer(page, 'Ann');
  // Ready for the next name straight away.
  await expect(page.getByLabel('Player name')).toHaveValue('');
  await expect(page.getByLabel('Player name')).toBeFocused();
  await page.getByLabel('Player name').fill('Ben');
  await page.getByLabel('Email (optional)').fill('ben@example.test');
  await page.getByRole('button', { name: 'Add player' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Added Ben.');
  await expect(page.getByLabel('Email (optional)')).toHaveValue('');

  const list = page.getByRole('list', { name: 'Players in seed order' });
  await expect(list.getByRole('listitem')).toHaveText([/1\s*Ann/, /2\s*Ben/]);
  await expect(page.getByText('2 players. 6 more needed to start.')).toBeVisible();

  const noSideways = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );
  expect(noSideways).toBe(true);

  // Still there after a reload: it was saved, not just shown.
  await page.reload();
  await expect(list.getByRole('listitem')).toHaveText([/Ann/, /Ben/]);
});

test('the TO removes a player who leaves before the start', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: ['Ann', 'Ben', 'Cal'] });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);

  await page.getByRole('button', { name: 'Remove Ben' }).click();

  await expect(page.getByRole('main').getByRole('status')).toHaveText('Removed Ben.');
  const list = page.getByRole('list', { name: 'Players in seed order' });
  // Seeds are not renumbered: Cal keeps seed 3.
  await expect(list.getByRole('listitem')).toHaveText([/1\s*Ann/, /3\s*Cal/]);
  await expect(page.getByText('2 players. 6 more needed to start.')).toBeVisible();
  await expect(page.getByLabel('Player name')).toBeFocused();
});

test('with 8 players the TO starts the tournament and gets round 1', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  for (const name of EIGHT) await addPlayer(page, name);
  await expect(page.getByText('8 players. Ready to start.')).toBeVisible();

  await page.getByRole('link', { name: 'Start it from your dashboard' }).click();
  const card = page.getByRole('listitem').filter({ hasText: t.name });
  await card.getByRole('button', { name: 'Start Tournament' }).click();
  await card.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/r/1$`));
  // Round 1 really exists: 8 players make 4 pairings, each naming players.
  await expect(page.getByText('Ann').first()).toBeVisible();
  await expect(page.getByText('Hal').first()).toBeVisible();
});

test('a blank name is refused with a message, keeping the email', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await page.getByLabel('Player name').fill('   ');
  await page.getByLabel('Email (optional)').fill('walk.in@example.test');
  await page.getByRole('button', { name: 'Add player' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter the player’s name (up to 100 characters).');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByLabel('Email (optional)')).toHaveValue('walk.in@example.test');
});

test('once started, the list is shown but can no longer be changed here', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('list', { name: 'Players in seed order' }).getByRole('listitem')).toHaveCount(8);
  await expect(page.getByText('The tournament has started, so players can no longer be added or removed here.')).toBeVisible();
  await expect(page.getByLabel('Player name')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
});

test('a signed-out visitor is sent to sign in, then comes back to the list', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: ['Ann'] });
  await page.goto(`/t/${t.id}/players`);
  await expect(page).toHaveURL(new RegExp(`/login\\?redirect=%2Ft%2F${t.id}%2Fplayers$`));
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/players$`));
  await expect(page.getByRole('list', { name: 'Players in seed order' })).toContainText('Ann');
});

test('the add form gives phones the right keyboards and limits', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByLabel('Player name')).toHaveAttribute('maxlength', '100');
  await expect(page.getByLabel('Player name')).toHaveAttribute('autocomplete', 'off');
  await expect(page.getByLabel('Email (optional)')).toHaveAttribute('type', 'email');
});

test('typing the next name while the last one is still saving is kept', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  // Slow venue wifi: hold the first add for a moment.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/tournaments/${t.id}/players`, async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  }, { times: 1 });

  await page.getByLabel('Player name').fill('Ann');
  await page.getByLabel('Player name').press('Enter');
  await page.getByLabel('Player name').fill('Ben');
  release();

  await expect(page.getByRole('main').getByRole('status')).toHaveText('Added Ann.');
  await expect(page.getByLabel('Player name')).toHaveValue('Ben');
});

test('a judge sees the list read-only, without add or remove controls', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: ['Ann'], judges: [judge.id] });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByRole('list', { name: 'Players in seed order' })).toContainText('Ann');
  await expect(page.getByText('Only the tournament organizer can change the player list.')).toBeVisible();
  await expect(page.getByLabel('Player name')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
});

test('if the tournament starts while the page is open, adding says so and locks the list', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByLabel('Player name')).toBeVisible();

  // Started from another device (the API session tournamentOwnedBy signed in).
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers: { 'x-csrf-token': csrfToken }, data: {} })).status()).toBe(201);

  await page.getByLabel('Player name').fill('Late Larry');
  await page.getByRole('button', { name: 'Add player' }).click();

  const note = page.getByText('The tournament has started, so players can no longer be added or removed here.');
  await expect(note).toBeVisible();
  // The form that had focus is gone: focus moves to the reason.
  await expect(note).toBeFocused();
  await expect(page.getByLabel('Player name')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Players in seed order' }).getByRole('listitem')).toHaveCount(8);
});
