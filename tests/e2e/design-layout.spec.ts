import { expect, test } from '@playwright/test';
import { newAccount, tournamentOpenForRegistration, tournamentOwnedBy } from './api';
import { luminance, moonHeight, pageLook, pairingRow, pairingsOf, pixels, signIn } from './look';

// The moonlit look as a person sees it: the moon scene, the pairings on a
// phone and on a computer, without a connection, and after dark.

const LONG_NAMES = [
  'Aleksandra Petrovic-Hadzibegovic', 'Benjamin Oduya-Clarke', 'Charlotte van der Berg', 'Dominik Wojciechowski',
  'Evangelina Papadopoulos', 'Francisco Hernandez', 'Gwendolyn Fitzgerald', 'Hristo Konstantinov',
];

test('the moon stands above every account page, and the email field needs no scrolling', async ({ page, request }) => {
  const { token } = await tournamentOpenForRegistration(request);
  for (const [path, ready] of [
    ['/signup', 'Create your account'],
    ['/forgot-password', 'Forgot your password?'],
    ['/reset-password', 'Choose a new password'],
    ['/confirm-email', 'Confirm your email'],
    [`/register/${token}`, 'E2E Cup'],
    ['/register/no-such-link', 'DuelTrack'],
    ['/t/00000000-0000-4000-8000-000000000000', 'DuelTrack'],
    ['/login', 'DuelTrack'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(ready);
    expect(await moonHeight(page), path).toBeGreaterThan(80);
  }
  await expect(page.getByLabel('Email')).toBeInViewport({ ratio: 1 });
});

test('pairings are cards with a ringed table number on a phone, and a table on a computer', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: LONG_NAMES, start: true });
  const tables = (await pairingsOf(request, t.id, 1)).map((p) => p.table_number);
  await signIn(page, organizer);
  for (const path of [`/t/${t.id}/r/1`, `/t/${t.id}`]) {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(path);
    let above = -1;
    for (const table of tables) {
      const row = pairingRow(page, table);
      await expect(row.getByRole('cell')).toHaveCount(4);
      const [number, one, two] = await Promise.all([0, 1, 2].map(async (i) => (await row.getByRole('cell').nth(i).boundingBox())!));
      const ring = await row.getByRole('cell').first().evaluate((el) => {
        const s = getComputedStyle(el);
        return { line: parseFloat(s.borderTopWidth), round: s.borderTopLeftRadius };
      });
      expect(ring.line, path).toBeGreaterThan(0);
      expect(ring.round, path).toBe('50%');
      expect(Math.abs(number!.width - number!.height), path).toBeLessThan(1);
      for (const player of [one!, two!]) {
        expect(player.x, path).toBeGreaterThanOrEqual(number!.x + number!.width);
        expect(player.x + player.width, path).toBeLessThanOrEqual(375);
      }
      expect(two!.y, path).toBeGreaterThanOrEqual(one!.y + one!.height);
      const card = (await row.boundingBox())!;
      expect(card.y, `${path}: a gap between the cards`).toBeGreaterThan(above);
      above = card.y + card.height;
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    const headings = page.getByRole('table').first().getByRole('columnheader');
    for (const table of tables) {
      const cells = pairingRow(page, table).getByRole('cell');
      const top = (await cells.first().boundingBox())!.y;
      for (const i of [0, 1, 2, 3]) {
        const [cell, heading] = [(await cells.nth(i).boundingBox())!, (await headings.nth(i).boundingBox())!];
        expect(cell.y, `${path}: one line per match`).toBeCloseTo(top, 0);
        expect(heading.x, `${path}: under its heading`).toBeCloseTo(cell.x, 0);
        expect(heading.height, path).toBeGreaterThan(10);
      }
    }
  }
});

// Two ways to have little room: a 320px phone, and a 375px one set to text twice as large.
for (const [what, width, textSize] of [['a 320px phone', 320, 16], ['a phone with text at 200%', 375, 32]] as const) test(`nothing is wider than ${what}, long names included`, async ({ page, context, request }) => {
  test.setTimeout(60_000); // many pages, and accounts are slow to make when all tests start at once
  const unbroken = 'Hadzibegovickonstantinopolitanskaoduyaclarke'; // nowhere to wrap
  const players = [unbroken, ...LONG_NAMES.slice(1)];
  const judge = await newAccount(request, 'Judge Konstantinopolska');
  const organizer = await newAccount(request, 'Organizer Papadopoulos');
  const t = await tournamentOwnedBy(request, organizer, { players, start: true, judges: [judge.id] });
  const draft = await tournamentOwnedBy(request, organizer, { players: ['Ann'], openRegistration: true });
  await page.setViewportSize({ width, height: 667 });
  await (await context.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: textSize } });
  const fits = async (path: string, ready: string) => {
    await page.goto(path);
    await expect(page.getByText(ready).first()).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, path).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(textSize);
  };
  await fits('/login', 'Forgot your password?');
  await fits('/signup', 'Already have an account?');
  await fits('/privacy', 'Who can see it');
  await fits(`/t/${t.id}`, 'Time remaining');
  await signIn(page, organizer);
  await fits('/dashboard', t.name);
  // The name gives way, not the button: it stays whole and on one line.
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut).toBeInViewport({ ratio: 1 });
  const lines = await signOut.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return new Set([...text.getClientRects()].map((r) => Math.round(r.y))).size;
  });
  expect(lines, 'lines of the sign-out button').toBe(1);
  await fits(`/t/${t.id}/r/1`, 'Submit result');
  await fits(`/t/${t.id}/players`, unbroken);
  await fits(`/t/${t.id}/judges`, 'Judge Konstantinopolska');
  await fits(`/t/${t.id}/audit`, 'Judge Konstantinopolska');
  await fits(`/t/${draft.id}/registrations`, 'Shareable signup link');
  await fits('/tournaments/new', 'Expected players');
  await fits('/account', 'Delete my account');
});

test('after one visit the lettering, the moon and the sky are there without a connection', async ({ page, context }) => {
  await page.goto('/login');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller); // the app is saved on the phone
  // The browser's own cache may lose a file at any time; only the saved app counts.
  const browser = await context.newCDPSession(page);
  await browser.send('Network.clearBrowserCache');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect.poll(() => moonHeight(page)).toBeGreaterThan(80);
  const missing = await page.evaluate(async () => {
    const gone: string[] = [];
    // Đ is in the extended Latin files, which the sign-in page itself doesn't use.
    for (const font of ['Cinzel Variable', 'Figtree Variable']) for (const letter of ['D', 'Đ']) {
      const faces = await document.fonts.load(`700 16px "${font}"`, letter).catch(() => []);
      if (faces.length === 0) gone.push(`${font}: ${letter}`);
    }
    // Drawings of other pages too, such as the sky round the timer.
    const sheet = document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')!.href;
    const css = await (await fetch(sheet)).text();
    for (const [, quoted, bare] of css.matchAll(/url\((?:"([^"]*)"|([^")]+))\)/g)) {
      const url = quoted ?? bare;
      if (!url!.startsWith('data:') && !(await fetch(new URL(url!, sheet)).then((r) => r.ok, () => false))) gone.push(url!);
    }
    return gone;
  });
  expect(missing).toEqual([]);
});

test('switching the phone between dark and light changes the open page at once', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await page.getByLabel('Email').fill('typed@example.test');
  const sky = async () => luminance((await pixels(page, { x: 4, y: 4, width: 1, height: 1 }))[0]![0]!);
  for (const colorScheme of ['dark', 'light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(() => pageLook(page)).toBe(colorScheme);
    expect(await sky()).toBeLessThan(0.1); // night in both
  }
  await expect(page.getByLabel('Email')).toHaveValue('typed@example.test'); // no reload
});
