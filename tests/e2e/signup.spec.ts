import { test, expect, type Page } from '@playwright/test';
import { PASSWORD, tournamentOpenForRegistration, uniqueEmail } from './api';

// As a TO, I can create an account in the browser on my phone and land on my
// dashboard, ready to set up a tournament.

async function fillSignUp(page: Page, { name, email, password }: { name: string; email: string; password: string }) {
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
}

async function expectNoSideways(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page scrolls sideways at 375px').toBeLessThanOrEqual(0);
}

test('a new TO creates an account from the sign-in page and lands on an empty dashboard', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expectNoSideways(page);

  const email = uniqueEmail();
  await fillSignUp(page, { name: 'Ana Organizer', email, password: PASSWORD });
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
  await expect(page.getByText("You're not an organizer or judge for any tournament yet.")).toBeVisible();
  await expect(page.getByText('Ana Organizer')).toBeVisible();
  await expectNoSideways(page);
});

test('the new account works for signing in again later', async ({ page }) => {
  const email = uniqueEmail();
  await page.goto('/signup');
  await fillSignUp(page, { name: 'Ben Organizer', email, password: PASSWORD });
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your Tournaments' })).toBeVisible();
});

test('an email that already has an account is refused with a way to sign in', async ({ page }) => {
  const email = uniqueEmail();
  await page.goto('/signup');
  await fillSignUp(page, { name: 'First', email, password: PASSWORD });
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.goto('/signup');
  await fillSignUp(page, { name: 'Second', email: email.toUpperCase(), password: PASSWORD });
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('alert')).toHaveText(
    'An account with this email already exists. Sign in instead, or use a different email.',
  );
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('a common password is refused and the TO can fix it without retyping the rest', async ({ page }) => {
  await page.goto('/signup');
  const email = uniqueEmail();
  await fillSignUp(page, { name: 'Cara Organizer', email, password: 'password' });
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('alert')).toHaveText('That password is too common. Choose a different one.');
  // Keyboard and screen-reader users continue from the message, not the top.
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByLabel('Your name')).toHaveValue('Cara Organizer');
  await expect(page.getByLabel('Email')).toHaveValue(email);

  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('the phone keyboard and password managers get the right hints', async ({ page }) => {
  await page.goto('/signup');
  await expect(page.getByLabel('Email')).toHaveAttribute('type', 'email');
  await expect(page.getByLabel('Email')).toHaveAttribute('autocomplete', 'email');
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.getByLabel('Password')).toHaveAttribute('minlength', '8');
  await expect(page.getByLabel('Your name')).toHaveAttribute('autocomplete', 'name');
});

test('if the account is created but signing in fails, the TO is sent to sign in, not to retry', async ({ page }) => {
  await page.goto('/signup');
  await fillSignUp(page, { name: 'Dan Organizer', email: uniqueEmail(), password: PASSWORD });
  // Register goes through; the sign-in straight after hits an outage.
  await page.route('**/api/auth/login', (route) => route.fulfill({ status: 503, body: '{"error":"UNAVAILABLE"}' }));
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Account created' })).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText('Your account was created, but signing in did not work just now.');
  await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0);
  await page.unroute('**/api/auth/login');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

// As a player who followed an organizer's sign-up link, I can create an
// account on the way and come straight back to that tournament.
test('a player from a tournament sign-up link who creates an account returns to that tournament', async ({ page, request }) => {
  const { token, name } = await tournamentOpenForRegistration(request);
  await page.goto(`/register/${token}`);
  await expect(page.getByRole('heading', { name })).toBeVisible();

  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/signup\?redirect=/);
  await fillSignUp(page, { name: 'Eve Player', email: uniqueEmail('player'), password: PASSWORD });
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(new RegExp(`/register/${token}\\?signedIn=1$`));
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Signed in — leave the name field blank')).toBeVisible();
});

test('the sign-in link on the sign-up page keeps the way back to the tournament', async ({ page, request }) => {
  const { token } = await tournamentOpenForRegistration(request);
  const redirect = encodeURIComponent(`/register/${token}?signedIn=1`);
  await page.goto(`/signup?redirect=${redirect}`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`/login?redirect=${redirect}`);
});

for (const hostile of ['https://evil.example/phish', '//evil.example/phish', '/dashboard/../../evil', 'javascript:alert(1)']) {
  test(`sign-up ignores an unsafe redirect (${hostile}) and goes to the dashboard`, async ({ page }) => {
    await page.goto(`/signup?redirect=${encodeURIComponent(hostile)}`);
    await fillSignUp(page, { name: 'Fay Organizer', email: uniqueEmail(), password: PASSWORD });
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/^http:\/\/localhost:4173\/dashboard$/);
  });
}
