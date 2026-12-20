import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';

// As a TO, I can drop a player who leaves mid-event from my phone. If their
// match this round is unfinished I say whether they had won a game in it,
// and it is recorded as a loss for them: MTR 2.5 (effective 27 February
// 2026) — "If the conceding player won a game in the match, the match must
// be reported as 2-1"; otherwise 2-0. They are not paired again (MTR 2.10).

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

// Round 1 as the API sees it, with names: who plays whom.
async function round1(request: APIRequestContext, tournamentId: string) {
  const players = await (await request.get(`/api/tournaments/${tournamentId}/players`)).json() as { id: string; display_name: string }[];
  const name = (id?: string) => players.find((p) => p.id === id)?.display_name;
  const { pairings } = await (await request.get(`/api/tournaments/${tournamentId}/rounds/1/pairings`)).json() as {
    pairings: { id: string; player1_id: string; player2_id?: string; is_bye: boolean }[];
  };
  return pairings.filter((p) => !p.is_bye).map((p) => ({ id: p.id, p1: name(p.player1_id)!, p2: name(p.player2_id)! }));
}

const list = (page: Page) => page.getByRole('list', { name: 'Players in seed order' });

test('the TO drops a player mid-round who had won a game: their match goes 2–1 to the opponent', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await round1(request, t.id))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText('8 players still in.')).toBeVisible();

  await page.getByRole('button', { name: `Drop ${match.p1}` }).click();
  const question = page.getByRole('group', { name: `${match.p1}’s round 1 match against ${match.p2} isn’t finished. Had ${match.p1} won a game in it?` });
  await expect(question).toBeVisible();
  await question.getByLabel(`Yes — ${match.p2} wins 2–1`).check();
  await page.getByRole('button', { name: `Confirm drop of ${match.p1}` }).click();

  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Dropped ${match.p1}. ${match.p2} wins their round 1 match 2–1.`);
  const row = list(page).getByRole('listitem').filter({ hasText: match.p1 });
  await expect(row).toContainText('Dropped in round 1');
  await expect(row.getByText('Dropped in round 1')).toBeFocused();
  await expect(page.getByRole('button', { name: `Drop ${match.p1}` })).toHaveCount(0);
  await expect(page.getByText('7 players still in, 1 dropped.')).toBeVisible();

  const noSideways = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );
  expect(noSideways).toBe(true);

  // Saved: still dropped after a reload.
  await page.reload();
  await expect(list(page).getByRole('listitem').filter({ hasText: match.p1 })).toContainText('Dropped in round 1');
});

test('the answer is required, and "No" records 2–0', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await round1(request, t.id))[1]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);

  await page.getByRole('button', { name: `Drop ${match.p2}` }).click();
  // Confirming without an answer does nothing: the question stays and no drop is sent.
  let drops = 0;
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().endsWith('/drop')) drops++; });
  await page.getByRole('button', { name: `Confirm drop of ${match.p2}` }).click();
  await expect(page.getByRole('group')).toBeVisible();
  expect(drops).toBe(0);
  await expect(page.getByRole('main').getByRole('status')).toHaveText('');

  await page.getByLabel(`No — ${match.p1} wins 2–0`).check();
  await page.getByRole('button', { name: `Confirm drop of ${match.p2}` }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Dropped ${match.p2}. ${match.p1} wins their round 1 match 2–0.`);
});

test('a player whose result is already in is dropped without the question, and Cancel changes nothing', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await round1(request, t.id))[2]!;
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  expect((await request.post(`/api/tournaments/${t.id}/pairings/${match.id}/result`, {
    headers: { 'x-csrf-token': csrfToken },
    data: { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 },
  })).status()).toBe(201);
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);

  await page.getByRole('button', { name: `Drop ${match.p1}` }).click();
  await expect(page.getByText(`${match.p1} won’t be paired again. Their results so far still count.`)).toBeVisible();
  await expect(page.getByRole('group')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: `Drop ${match.p1}` })).toBeFocused();
  await expect(page.getByText('8 players still in.')).toBeVisible();

  await page.getByRole('button', { name: `Drop ${match.p1}` }).click();
  await page.getByRole('button', { name: `Confirm drop of ${match.p1}` }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Dropped ${match.p1}.`);
});

test('a judge sees who dropped but has no Drop buttons', async ({ page, request }) => {
  const organizer = await newAccount(request);
  const judge = await newAccount(request, 'E2E Judge');
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, judges: [judge.id], start: true });
  await signIn(page, judge);
  await page.goto(`/t/${t.id}/players`);
  await expect(list(page).getByRole('listitem')).toHaveCount(8);
  await expect(page.getByRole('button', { name: /^Drop / })).toHaveCount(0);
});

test('a page left open from the last round still asks about the match in the round now playing', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await expect(page.getByText('8 players still in.')).toBeVisible();

  // Round 1 finished and round 2 paired on another device.
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  const headers = { 'x-csrf-token': csrfToken };
  for (const m of await round1(request, t.id)) {
    expect((await request.post(`/api/tournaments/${t.id}/pairings/${m.id}/result`, {
      headers, data: { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 },
    })).status()).toBe(201);
  }
  expect((await request.post(`/api/tournaments/${t.id}/advance`, { headers, data: { round_number: 1 } })).status()).toBe(201);

  await page.getByRole('button', { name: 'Drop Ann' }).click();
  const question = page.getByRole('group', { name: /^Ann’s round 2 match against .+ isn’t finished\. Had Ann won a game in it\?$/ });
  await expect(question).toBeVisible();
  await question.getByRole('radio', { name: /^No — .+ wins 2–0$/ }).check();
  await page.getByRole('button', { name: 'Confirm drop of Ann' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(/^Dropped Ann\. .+ wins their round 2 match 2–0\.$/);
});

test('if the match can’t be checked, the TO can still answer and drop', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT, start: true });
  const match = (await round1(request, t.id))[0]!;
  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await page.route(`**/api/tournaments/${t.id}/rounds/*/pairings`, (route) => route.abort());

  await page.getByRole('button', { name: `Drop ${match.p1}` }).click();
  const question = page.getByRole('group', { name: `Couldn’t check ${match.p1}’s match. If it isn’t finished, had ${match.p1} won a game in it?` });
  await expect(question).toBeVisible();
  await expect(question.getByRole('radio').first()).toBeFocused();
  await question.getByRole('radio', { name: 'Yes — their opponent wins 2–1' }).check();
  await page.getByRole('button', { name: `Confirm drop of ${match.p1}` }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Dropped ${match.p1}. ${match.p2} wins their round 1 match 2–1.`);
  // The focused label says who it is about.
  await expect(page.getByText(`${match.p1}: Dropped in round 1`)).toBeFocused();
});

// As a TO, I can drop a player who has already won their top-cut match. MTR
// 2.10 (effective 27 February 2026): "If a player drops from a tournament
// after a cut has been made, no other player is advanced as a replacement.
// If the remaining part of the tournament is single elimination, the highest
// ranked remaining player receives a bye for the next round instead."
test('the TO drops a top-cut winner: nobody replaces them and the best-ranked remaining player gets the bye', async ({ page, request }) => {
  const account = await newAccount(request);
  const t = await tournamentOwnedBy(request, account, { players: EIGHT });
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json();
  const headers = { 'x-csrf-token': csrfToken };
  const win = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };
  expect((await request.patch(`/api/tournaments/${t.id}`, { headers, data: { top_cut: 8 } })).status()).toBe(200);
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers, data: {} })).status()).toBe(201);
  const players = await (await request.get(`/api/tournaments/${t.id}/players`)).json() as { id: string; display_name: string }[];
  const name = (id: string) => players.find((p) => p.id === id)!.display_name;
  const pairingsOf = async (round: number) => (await (await request.get(`/api/tournaments/${t.id}/rounds/${round}/pairings`)).json() as {
    pairings: { id: string; player1_id: string; player2_id: string | null }[];
  }).pairings;
  // Three Swiss rounds, player 1 winning every match.
  for (let round = 1; round <= 3; round++) {
    for (const p of await pairingsOf(round)) {
      expect((await request.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, { headers, data: win })).status()).toBe(201);
    }
    expect((await request.post(`/api/tournaments/${t.id}/advance`, { headers, data: { round_number: round } })).status()).toBe(201);
  }
  // Quarter-finals are seeded 1v8, 2v7, 3v6, 4v5, the better seed as player 1;
  // the pairings endpoint lists them in table order.
  const [q1, q2, ...rest] = await pairingsOf(4);
  const top = name(q1!.player1_id);
  const second = name(q2!.player1_id);
  for (const p of [q1!, q2!, ...rest]) {
    expect((await request.post(`/api/tournaments/${t.id}/pairings/${p.id}/result`, { headers, data: win })).status()).toBe(201);
  }

  await signIn(page, account);
  await page.goto(`/t/${t.id}/players`);
  await page.getByRole('button', { name: `Drop ${top}` }).click();
  await expect(page.getByText(`${top} won’t be paired again. Their results so far still count.`)).toBeVisible();
  await page.getByRole('button', { name: `Confirm drop of ${top}` }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(`Dropped ${top}.`);

  await page.goto(`/t/${t.id}/r/4`);
  await page.getByRole('button', { name: 'Close Round 4' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${t.id}/r/5$`));
  const pairings = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Player 1' }) });
  const rows = pairings.getByRole('rowgroup').nth(1).getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'BYE' })).toContainText(second);
  await expect(pairings).not.toContainText(top);
  const noSideways = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  );
  expect(noSideways).toBe(true);
});
