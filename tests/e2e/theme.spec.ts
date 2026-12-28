import { expect, test, type Page } from '@playwright/test';
import { newAccount, tournamentOpenForRegistration, tournamentOwnedBy } from './api';
import { pageLook, signIn } from './look';

// As a player, judge or TO, I can switch DuelTrack between dark and light with
// one tap, and my phone remembers it.

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];
const button = (page: Page, to: 'dark' | 'light') => page.getByRole('button', { name: `Switch to ${to} mode` });
const expectLook = (page: Page, look: 'dark' | 'light') => expect.poll(() => pageLook(page)).toBe(look);

test('a choice made while signed in stays: on other pages, after a reload and after signing out', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page, organizer);
  await expectLook(page, 'dark');
  await button(page, 'light').click();
  await expectLook(page, 'light');
  await expect(button(page, 'dark')).toBeVisible();
  // Menus and date pickers, which the phone draws itself, follow too.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light');

  await page.goto(`/t/${t.id}/r/1`);
  await expect(page.getByRole('timer')).toBeVisible();
  await expectLook(page, 'light');
  await page.reload();
  await expect(page.getByRole('timer')).toBeVisible();
  await expectLook(page, 'light');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expectLook(page, 'light');
  await button(page, 'dark').click(); // and back
  await expectLook(page, 'dark');
});

test('the public page follows the phone until someone chooses; then the choice wins, in every tab and offline', async ({ page, context, request }) => {
  const t = await tournamentOwnedBy(request, await newAccount(request), { players: EIGHT, start: true });
  const otherTab = await context.newPage();
  for (const tab of [page, otherTab]) {
    await tab.emulateMedia({ colorScheme: 'light' });
    await tab.goto(`/t/${t.id}`);
    await expect(tab.getByRole('timer')).toBeVisible();
    await expectLook(tab, 'light');
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectLook(page, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expectLook(page, 'light');

  await button(page, 'dark').click();
  await expectLook(page, 'dark');
  await expectLook(otherTab, 'dark');
  await expect(button(otherTab, 'light')).toBeVisible();
  // The phone changing its mind no longer matters.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(button(page, 'light')).toBeVisible();
  await expectLook(page, 'dark');

  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  await context.setOffline(true);
  await page.goto('/login');
  await expect(page.getByLabel('Password')).toBeVisible();
  await expectLook(page, 'dark');
});

test('the chosen look is there from the first moment, before the app has started', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await button(page, 'light').click();
  await page.evaluate(async () => { // so that the file below comes from the network
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  let start = () => {};
  const held = new Promise<void>((resolve) => { start = resolve; });
  await page.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/login', { waitUntil: 'commit' });
  await expect(page.locator('#root')).toBeAttached();
  await expectLook(page, 'light');
  await expect(page.locator('#root')).toBeEmpty(); // the app had not started
  start();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expectLook(page, 'light');
});

test('without storage on the phone the button still works for the visit', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await button(page, 'light').click();
  await expectLook(page, 'light');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expectLook(page, 'light');
  await button(page, 'dark').click();
  await expectLook(page, 'dark');
});

test('the button works from the keyboard and keeps the focus', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(button(page, 'light')).toBeFocused();
  await page.keyboard.press('Enter');
  await expectLook(page, 'light');
  await expect(button(page, 'dark')).toBeFocused();
  await page.keyboard.press('Space');
  await expectLook(page, 'dark');
});

test('the button is on every page, big enough to tap, and covers nothing', async ({ page, request }) => {
  test.setTimeout(60_000);
  const { token } = await tournamentOpenForRegistration(request);
  const organizer = await newAccount(request, 'Organizer Papadopoulos-Hadzibegovic');
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  const check = async (path: string, ready: string) => {
    await page.goto(path);
    await expect(page.getByText(ready).first()).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 667 });
      const toggle = page.getByRole('button', { name: /^Switch to (dark|light) mode$/ });
      await expect(toggle, path).toHaveCount(1);
      await expect(toggle, path).toBeInViewport({ ratio: 1 });
      const box = (await toggle.boundingBox())!;
      expect(Math.min(box.width, box.height), path).toBeGreaterThanOrEqual(43.9);
      expect(box.x + box.width / 2, `${path}: on the right`).toBeGreaterThan(width / 2);
      const covered = await toggle.evaluate((el) => {
        const mine = el.getBoundingClientRect();
        const overlaps = (r: DOMRect) => r.width > 1 && r.height > 1 && r.left < mine.right - 1 && r.right > mine.left + 1 && r.top < mine.bottom - 1 && r.bottom > mine.top + 1;
        const found = [...document.querySelectorAll('button, input, select, a.button')].filter((o) => o !== el && overlaps(o.getBoundingClientRect())).map((o) => o.outerHTML);
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          const parent = node.parentElement!;
          if (!node.textContent!.trim() || parent.closest('.visually-hidden, option')) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const shown = parent.getBoundingClientRect(); // a shortened name is cut off here
          if ([...range.getClientRects()].some(overlaps) && overlaps(shown)) found.push(node.textContent!);
        }
        return found;
      });
      expect(covered, `${path} at ${width}px`).toEqual([]);
    }
  };
  await check('/login', 'Forgot your password?');
  await check('/signup', 'Already have an account?');
  await check('/forgot-password', 'Email me a link');
  await check('/reset-password', 'Choose a new password');
  await check('/confirm-email', 'Confirm your email');
  await check(`/register/${token}`, 'Already have an account?');
  await check('/register/no-such-link', 'DuelTrack');
  await check('/privacy', 'Who can see it');
  await check(`/t/${t.id}`, 'Not yet reported');
  await signIn(page, organizer);
  await check('/dashboard', t.name);
  await check(`/t/${t.id}/r/1`, 'Submit result');
  await check(`/t/${t.id}/players`, 'Ann');
  const name = page.getByRole('banner').getByRole('link', { name: organizer.name });
  expect((await name.boundingBox())!.width, 'some of the name is left at 320px').toBeGreaterThan(40);
});

test('the privacy page says that the choice is kept on the device', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByText(/dark and light mode.*kept on your device/)).toBeVisible();
});
