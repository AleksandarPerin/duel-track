import { test, expect, type Page } from '@playwright/test';
import { PASSWORD, newAccount, tournamentOpenForRegistration, uniqueEmail } from './api';
import { emailedLink } from './outbox';

async function signUp(page: Page, email: string) {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Ana Organizer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
}
async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
async function expectNoSideways(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page scrolls sideways at 375px').toBeLessThanOrEqual(0);
}

// As a TO, I confirm my email address on my phone before I can use my account.
test('a new account works once the emailed link was opened', async ({ page }) => {
  const email = uniqueEmail();
  await signUp(page, email);
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeFocused();
  await expect(page.getByText(email)).toBeVisible();
  await expectNoSideways(page);

  // Signing in too early says why, and can send the link again.
  await page.getByRole('link', { name: 'Sign in' }).click();
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole('alert')).toHaveText('Confirm your email address first: open the link we emailed you.');
  await page.getByRole('button', { name: 'Send the email again' }).click();
  await expect(page.getByRole('status')).toContainText('Sent.');

  await page.goto(await emailedLink(email, 'confirm-email', 2));
  await expectNoSideways(page);
  await page.getByLabel('Password').fill('not-my-password-1');
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'That isn’t this account’s password. Try again, or choose a new password: that confirms your email too.',
  );
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
});

test('a confirmation link that no longer works says what to do', async ({ page }) => {
  await page.goto(`/confirm-email#${'ab'.repeat(32)}`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'This link has expired or was already used. Try signing in: if your email still needs confirming, you can get a new link there.',
  );
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
});

test('if the email could not be sent, the page says so and can try again', async ({ page }) => {
  await page.route('**/api/auth/register', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), email_sent: false } });
  });
  const email = uniqueEmail();
  await signUp(page, email);
  await expect(page.getByRole('alert')).toHaveText('Your account was created, but the email could not be sent.');
  await page.getByRole('button', { name: 'Send the email again' }).click();
  await expect(page.getByRole('status')).toContainText('Sent.');
  await emailedLink(email, 'confirm-email', 2);
});

// As a TO, I can choose a new password on my phone when I forgot mine.
test('a forgotten password can be replaced through an emailed link', async ({ page, request }) => {
  const account = await newAccount(request);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  // The sign-in page has an Email field too, and stays up for a moment.
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await expectNoSideways(page);
  await page.getByLabel('Email').fill(account.email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeFocused();

  await page.goto(await emailedLink(account.email, 'reset-password'));
  await expectNoSideways(page);
  await page.getByLabel('New password').fill('password');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('alert')).toHaveText('That password is too common. Choose a different one.');
  await page.getByLabel('New password').fill('brand-new-horse-7');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeFocused();

  await page.getByRole('link', { name: 'Sign in' }).click();
  await signIn(page, account.email, 'brand-new-horse-7');
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
});

test('a password link that no longer works offers a new one', async ({ page }) => {
  await page.goto(`/reset-password#${'ab'.repeat(32)}`);
  await page.getByLabel('New password').fill('brand-new-horse-7');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('alert')).toHaveText('This link has expired or was already used.');
  await page.getByRole('link', { name: 'Get a new link' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

test('if signing in fails right after confirming, the page says the email is confirmed', async ({ page }) => {
  const email = uniqueEmail();
  await signUp(page, email);
  await page.goto(await emailedLink(email, 'confirm-email'));
  await page.route('**/api/auth/login', (route) => route.fulfill({ status: 503, body: '{"error":"UNAVAILABLE"}' }));
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
});

// As a player with an account, I still get to the tournament when I had
// forgotten my password.
test('choosing a new password keeps the way back to the tournament', async ({ page, request }) => {
  const { token, name } = await tournamentOpenForRegistration(request);
  const account = await newAccount(request, 'Eve Player');
  await page.goto(`/register/${token}`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  // The sign-in page has an Email field too, and stays up for a moment.
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await page.getByLabel('Email').fill(account.email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  // Asking once more, from a page that doesn't know the tournament, keeps it.
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(account.email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await emailedLink(account.email, 'reset-password', 2));
  await page.getByLabel('New password').fill('brand-new-horse-7');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.getByRole('link', { name: 'Sign in' }).click();
  await signIn(page, account.email, 'brand-new-horse-7');
  await expect(page.getByRole('heading', { name })).toBeVisible();
});
