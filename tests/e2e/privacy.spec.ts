import { test, expect, type Page } from '@playwright/test';
import { newAccount, tournamentOpenForRegistration, tournamentOwnedBy } from './api';

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
}
async function expectNoSideways(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page scrolls sideways at 375px').toBeLessThanOrEqual(0);
}

// As a player, I can read what is stored about me before I give my name.
test('the privacy page is linked wherever a name is asked for', async ({ page, request }) => {
  const { token } = await tournamentOpenForRegistration(request);
  for (const path of ['/login', '/signup', `/register/${token}`]) {
    await page.goto(path);
    await page.getByRole('link', { name: 'Privacy' }).click();
    await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'dueltrack1337@gmail.com' }).first()).toBeVisible();
  await expectNoSideways(page);
});

// As someone with an account, I can delete it on my phone.
test('an account can be deleted with its password, and is gone', async ({ page, request }) => {
  const account = await newAccount(request, 'Ana Leaving');
  await signIn(page, account);
  await page.getByRole('link', { name: 'Ana Leaving' }).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByText(account.email)).toBeVisible();
  await expectNoSideways(page);

  // Names this phone keeps for when the Wi-Fi drops.
  const savedNames = (add: boolean) => page.evaluate((put) => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('dueltrack');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('cachedPlayers', 'readwrite').objectStore('cachedPlayers');
      if (put) store.put({ tournamentId: 't', data: [], fetchedAt: Date.now() }, 't');
      const count = store.count();
      count.onsuccess = () => { open.result.close(); resolve(count.result); };
    };
  }), add);
  expect(await savedNames(true)).toBe(1);

  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByLabel('Your password').fill('not-my-password-1');
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('alert')).toHaveText('That isn’t your password. Your account was not deleted.');
  await page.getByLabel('Your password').fill(account.password);
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('heading', { name: 'Your account was deleted' })).toBeFocused();
  expect(await savedNames(false)).toBe(0);

  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('don’t match');
});

test('an organizer is asked to finish their running tournament first', async ({ page, request }) => {
  const account = await newAccount(request);
  await tournamentOwnedBy(request, account, { players: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'], start: true });
  await signIn(page, account);
  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByLabel('Your password').fill(account.password);
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('alert')).toHaveText('You run a tournament that is still going. Finish it first, then delete your account.');
});

// As a TO, I can delete the name of a player without an account who asks me to.
test('the TO deletes the name of a player who left', async ({ page, request }) => {
  const account = await newAccount(request);
  const { id } = await tournamentOwnedBy(request, account, {
    players: ['Zebulon', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'], start: true,
  });
  await signIn(page, account);
  await page.goto(`/t/${id}/players`);
  await expect(page.getByText('Zebulon')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Delete name/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Drop Zebulon' }).click();
  await page.getByRole('radio', { name: /^No/ }).check();
  await page.getByRole('button', { name: 'Confirm drop of Zebulon' }).click();
  const deleteName = page.getByRole('button', { name: 'Delete name of Zebulon' });
  await expect(deleteName).toBeVisible();
  await expectNoSideways(page);

  page.once('dialog', (d) => void d.dismiss());
  await deleteName.click();
  await expect(deleteName).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await deleteName.click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Name deleted. The results stay, under “Deleted player”.');
  await expect(page.getByRole('list', { name: 'Players in seed order' })).not.toContainText('Zebulon');
  await page.goto(`/t/${id}/audit`);
  await expect(page.getByText('Deleted a player’s name')).toBeVisible();
});

// As a judge, my phone moves to a new version by itself, but never while I'm typing.
test('a new version takes over at once, or on the next page after typing', async ({ page }) => {
  const reloaded = () => page.evaluate(() => !(window as unknown as { old?: boolean }).old).catch(() => false); // mid-reload
  const release = () => page.evaluate(() => {
    (window as unknown as { old?: boolean }).old = true;
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  });
  await page.goto('/login');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'DuelTrack' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await page.getByLabel('Email').fill('typing@example.test');
  await release();
  await page.waitForTimeout(500);
  expect(await reloaded()).toBe(false);
  await expect(page.getByLabel('Email')).toHaveValue('typing@example.test');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect.poll(reloaded).toBe(true);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();

  await release().catch(() => {}); // the page may go before it can answer
  await expect.poll(reloaded).toBe(true);
});

test('a new version waits for a result that is still being sent', async ({ page, request }) => {
  const account = await newAccount(request);
  const { id } = await tournamentOwnedBy(request, account, {
    players: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'], start: true,
  });
  await signIn(page, account);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.goto('/dashboard');
  await page.getByRole('link', { name: /round 1/i }).first().click();
  // The venue's Wi-Fi stalls, then drops.
  let drop = () => {};
  let back = false;
  const stalled = new Promise<void>((resolve) => { drop = resolve; });
  await page.route(`**/api/tournaments/${id}/pairings/*/result`, async (route) => {
    if (back) return route.continue();
    await stalled;
    back = true;
    await route.abort();
  });
  await page.getByRole('button', { name: 'Submit result' }).first().click();
  await expect(page.getByRole('button', { name: 'Submitting…' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { old?: boolean }).old = true;
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  });
  await page.getByRole('link', { name: 'DuelTrack' }).click();
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { old?: boolean }).old)).toBe(true);
  drop();
  // Now it switches, and the result is sent from the queue.
  await expect.poll(() => page.evaluate(() => !(window as unknown as { old?: boolean }).old).catch(() => false)).toBe(true);
  await expect.poll(async () => (await request.get(`/api/tournaments/${id}/rounds/1/pairings`)).text()).toContain('player1_win');
});
