import { expect, test } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';
import { marksAboveClock, pageLook, problems } from './look';

// As a player or judge, I can read and tap everything on my phone, whether it
// is set to dark or to light.
const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

for (const [look, phone] of [['dark', 'dark'], ['light', 'light'], ['light', 'dark'], ['dark', 'light']] as const) {
  test(`every main screen is readable and easy to tap, ${look} on a phone set to ${phone}`, async ({ page, request }) => {
    test.setTimeout(60_000);
    const judge = await newAccount(request, 'Judge Judy');
    const organizer = await newAccount(request);
    const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true, judges: [judge.id] });
    const draft = await tournamentOwnedBy(request, organizer, { players: ['Ann'], openRegistration: true });
    await page.emulateMedia({ colorScheme: phone });
    if (look !== phone) {
      await page.goto('/login');
      await page.getByRole('button', { name: `Switch to ${look} mode` }).click();
    }
    const check = async (path: string, ready: string) => {
      await page.goto(path);
      await expect(page.getByText(ready).first()).toBeVisible();
      expect(await pageLook(page), path).toBe(look);
      expect(await problems(page), path).toEqual([]);
    };

    await check('/login', 'Forgot your password?');
    await check('/signup', 'Already have an account?');
    await check('/forgot-password', 'Email me a link');
    await check('/privacy', 'Who can see it');
    await check(`/t/${t.id}`, 'Not yet reported');

    await page.goto('/login');
    await page.getByLabel('Email').fill(organizer.email);
    await page.getByLabel('Password').fill('wrong password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    expect(await problems(page), 'an error').toEqual([]);
    await page.getByLabel('Password').fill(organizer.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await check('/dashboard', t.name);
    await check(`/t/${t.id}/r/1`, 'Submit result');
    await check(`/t/${t.id}/players`, 'Ann');
    await check(`/t/${t.id}/judges`, 'Judge Judy');
    await check(`/t/${t.id}/audit`, 'Judge Judy');
    await check(`/t/${draft.id}/players`, 'Ann');
    await check(`/t/${draft.id}/registrations`, 'Signups');
    await check('/tournaments/new', 'Create tournament');
    await check('/account', 'Delete my account');
  });
}

test('the round timer sits in the moon, and says when time is short or over', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  await page.clock.install();
  await page.goto(`/t/${t.id}`);
  const timer = page.getByRole('timer');
  await expect(timer).toContainText('Time remaining');
  const moon = await timer.locator('.round-timer__moon').boundingBox();
  expect(moon!.width).toBe(moon!.height);
  expect(await marksAboveClock(page, timer)).toBe(0);
  for (const [minutes, text] of [[46, 'Time remaining'], [5, 'Time expired — overtime']] as const) {
    await page.clock.fastForward(minutes * 60_000);
    await expect(timer).toContainText(text);
    // Not by colour alone: short time shows an hourglass, no time left has its own words.
    if (minutes === 46) await expect.poll(() => marksAboveClock(page, timer)).toBeGreaterThan(20);
    expect(await problems(page), text).toEqual([]);
    const label = (await timer.locator('.round-timer__label').boundingBox())!;
    expect(label.y + label.height).toBeLessThanOrEqual(moon!.y + moon!.height);
  }
});

test('the lettering comes from the app itself, and the sign-in page says it is unofficial', async ({ page }) => {
  const elsewhere: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith('data:')) elsewhere.push(r.url()); });
  await page.goto('/login');
  await expect(page.getByText('unofficial fan project')).toBeVisible();
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replaceAll('"', ''));
  });
  expect(loaded).toEqual(expect.arrayContaining(['Cinzel Variable', 'Figtree Variable']));
  expect(elsewhere).toEqual([]);
});

test('phones a few years old get the phone layout too', async ({ page, request }) => {
  // Browsers before 2022-23 ignore a whole @media block written as (width<=40rem).
  await page.goto('/login');
  const href = await page.locator('link[rel=stylesheet]').getAttribute('href');
  const css = await (await request.get(href!)).text();
  expect(css).toContain('max-width:40rem');
  expect(css).not.toMatch(/@media[^{]*[<>]/);
});
