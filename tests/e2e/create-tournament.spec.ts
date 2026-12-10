import { test, expect, type Page } from '@playwright/test';
import { newAccount } from './api';

// As a TO, I can create a tournament on my phone: name, format, REL, venue
// and date, with the Swiss rounds and top cut suggested from the number of
// players I expect (MTR Appendix E) and mine to change. It is on my
// dashboard straight away.

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('a new TO creates their first tournament from the empty dashboard', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.getByRole('link', { name: 'Create a tournament' }).click();
  await expect(page).toHaveURL(/\/tournaments\/new$/);
  await expect(page.getByRole('heading', { name: 'Create a tournament' })).toBeVisible();

  await page.getByLabel('Tournament name').fill('Friday Night Modern');
  await page.getByLabel('Format', { exact: true }).selectOption('modern');
  await page.getByLabel('Expected players').fill('24');
  // MTR Appendix E: 17–32 players → 5 Swiss rounds, then a Top 8.
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('5');
  await expect(page.getByLabel('Top cut')).toHaveValue('8');
  await expect(page.getByText('MTR recommendation for 17–32 players: 5 Swiss rounds, then a Top 8.')).toBeVisible();
  await page.getByLabel('Venue (optional)').fill('The Game Shop');
  await page.getByLabel('Date and start time (optional)').fill('2026-12-18T18:30');
  // Checked with the longest content showing (the MTR note).
  const noSideways = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );
  expect(noSideways).toBe(true);

  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const card = page.getByRole('listitem').filter({ hasText: 'Friday Night Modern' });
  await expect(card.getByText('Organizer')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Start Tournament' })).toBeVisible();
});

test('the TO can change the suggested rounds and top cut, and the choice is saved', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.goto('/tournaments/new');
  await page.getByLabel('Tournament name').fill('Draft Night');
  await page.getByLabel('Format', { exact: true }).selectOption('draft');
  await page.getByLabel('Expected players').fill('12');
  // MTR Appendix E: 9–16 players → 5 rounds and a Top 4, or 4 rounds and a
  // Top 8 when the Top 8 is a booster draft.
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('5');
  await expect(page.getByLabel('Top cut')).toHaveValue('4');
  await page.getByLabel('The Top 8 is a booster draft').check();
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('4');
  await expect(page.getByLabel('Top cut')).toHaveValue('8');

  await page.getByLabel('Swiss rounds').fill('3');
  await page.getByLabel('Top cut').selectOption('0');
  await page.getByLabel('REL', { exact: true }).selectOption('competitive');
  // Another Limited format changes nothing the suggestion depends on, so
  // the TO's own choice stays.
  await page.getByLabel('Format', { exact: true }).selectOption('sealed');
  await page.getByLabel('Format', { exact: true }).selectOption('draft');
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('3');
  await expect(page.getByLabel('Top cut')).toHaveValue('0');
  const created = page.waitForResponse((r) => r.url().endsWith('/api/tournaments') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  const res = await created;
  expect(res.status()).toBe(201);
  expect(await res.json()).toMatchObject({
    name: 'Draft Night', format: 'draft', rel_level: 'competitive', total_rounds: 3, top_cut: 0, venue: null, scheduled_at: null,
  });
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('for 8 or fewer players the form explains that the MTR suggests single elimination', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.goto('/tournaments/new');
  await page.getByLabel('Expected players').fill('8');
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('3');
  await expect(page.getByLabel('Top cut')).toHaveValue('0');
  await expect(page.getByText(/single elimination/i)).toBeVisible();

  // Fewer than 5 players: no MTR suggestion, but the TO can still go ahead.
  await page.getByLabel('Expected players').fill('4');
  await expect(page.getByText('No MTR suggestion for 4 players; set the rounds and top cut yourself.')).toBeVisible();
  await page.getByLabel('Tournament name').fill('Tiny Cup');
  await page.getByLabel('Format', { exact: true }).selectOption('modern');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('a name of only spaces is refused with a message, keeping what was typed', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.goto('/tournaments/new');
  await page.getByLabel('Tournament name').fill('   ');
  await page.getByLabel('Format', { exact: true }).selectOption('pioneer');
  await page.getByLabel('Expected players').fill('20');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a tournament name (up to 200 characters).');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByLabel('Expected players')).toHaveValue('20');
  await expect(page).toHaveURL(/\/tournaments\/new$/);
});

test('a signed-out visitor is sent to sign in before typing anything, then comes back', async ({ page, request }) => {
  const account = await newAccount(request);
  await page.goto('/tournaments/new');
  await expect(page).toHaveURL(/\/login\?redirect=%2Ftournaments%2Fnew$/);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/tournaments\/new$/);
  await expect(page.getByLabel('Tournament name')).toBeVisible();
});

test('the form gives phones the right keyboards and limits', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.goto('/tournaments/new');
  await expect(page.getByLabel('Tournament name')).toHaveAttribute('maxlength', '200');
  await expect(page.getByLabel('Expected players')).toHaveAttribute('inputmode', 'numeric');
  await expect(page.getByLabel('Swiss rounds')).toHaveAttribute('min', '3');
  await expect(page.getByLabel('Swiss rounds')).toHaveAttribute('max', '10');
  await expect(page.getByLabel('Date and start time (optional)')).toHaveAttribute('type', 'datetime-local');
});

test('a booster-draft Top 8 stops counting once the format is not Limited', async ({ page, request }) => {
  await signIn(page, await newAccount(request));
  await page.goto('/tournaments/new');
  await page.getByLabel('Format', { exact: true }).selectOption('sealed');
  await page.getByLabel('Expected players').fill('12');
  await page.getByLabel('The Top 8 is a booster draft').check();
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('4');

  await page.getByLabel('Format', { exact: true }).selectOption('modern');
  await expect(page.getByLabel('The Top 8 is a booster draft')).toHaveCount(0);
  await expect(page.getByLabel('Swiss rounds')).toHaveValue('5');
  await expect(page.getByLabel('Top cut')).toHaveValue('4');
  await expect(page.getByText('MTR recommendation for 9–16 players: 5 Swiss rounds, then a Top 4.')).toBeVisible();
});
