import { expect, test, type Page } from '@playwright/test';
import { newAccount, tournamentOwnedBy } from './api';
import { contrast, csrf, pageLook, pairingRow, pairingsOf, pixels, PLAYER_1_WINS, playRound, problems, signIn } from './look';

// The look in the moments that matter at an event: the clock, a correction, a conflict, no connection, the winner, and a keyboard.

const EIGHT = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'];

async function readableInBothThemes(page: Page, what: string) {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(() => pageLook(page)).toBe(colorScheme);
    expect(await problems(page), `${what}, ${colorScheme}`).toEqual([]);
  }
}

test('the clock stays still as the seconds pass, and is read out as one time', async ({ page, request }) => {
  const t = await tournamentOwnedBy(request, await newAccount(request), { players: EIGHT, start: true });
  await page.clock.install();
  await page.goto(`/t/${t.id}`);
  const timer = page.getByRole('timer');
  await expect(timer).toBeVisible();
  await page.clock.pauseAt(Date.now() + 60_000);
  // Where the colon is, among the characters that are shown.
  const colon = () => timer.evaluate((el) => {
    const texts = document.createTreeWalker(el.querySelector('.round-timer__clock')!, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const at = node.textContent!.indexOf(':');
      if (at < 0 || node.parentElement!.closest('.visually-hidden')) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      return range.getBoundingClientRect().x;
    }
    throw new Error('no clock');
  });
  const start = await colon();
  const seen = new Set<string>();
  for (let second = 0; second < 12; second++) { // every digit, narrow and wide
    await page.clock.runFor(1_000);
    expect(Math.abs(await colon() - start)).toBeLessThan(0.1);
    const spoken = await timer.ariaSnapshot();
    expect(spoken).toMatch(/^- timer: "?\d\d:\d\d Time remaining"?$/);
    seen.add(spoken);
  }
  expect(seen.size).toBeGreaterThan(10); // the clock did run
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`with a keyboard, you always see where you are, ${colorScheme}`, async ({ page, request }) => {
    test.setTimeout(120_000); // some 80 screenshots
    const organizer = await newAccount(request);
    const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
    await page.emulateMedia({ colorScheme });
    // Goes through the page with Tab or Shift+Tab. Around each stop, compares the screen with and
    // without focus: a line about 2px thick has to change by 3:1 (WCAG 2.4.13).
    const visitAll = async (key = 'Tab') => {
      const kinds = new Set<string>();
      const hardToSee: string[] = [];
      for (;;) {
        await page.keyboard.press(key);
        const stop = await page.evaluate((visited) => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body || el.dataset.visited === visited) return null;
          el.dataset.visited = visited;
          document.querySelector('[data-now]')?.removeAttribute('data-now');
          el.dataset.now = '';
          const { x, y, width, height } = el.getBoundingClientRect();
          return { kind: el.tagName, name: el.getAttribute('aria-label') ?? (el.id || el.textContent!.trim()), corners: getComputedStyle(el).borderRadius, x, y, width, height };
        }, key);
        if (!stop) return { kinds, hardToSee };
        kinds.add(stop.kind);
        const x = Math.max(0, Math.floor(stop.x) - 6);
        const y = Math.max(0, Math.floor(stop.y) - 6);
        const { width, height } = page.viewportSize()!;
        const around = { x, y, width: Math.min(width - x, Math.ceil(stop.width) + 12), height: Math.min(height - y, Math.ceil(stop.height) + 12) };
        const focused = await pixels(page, around);
        await page.evaluate(() => (document.activeElement as HTMLElement).blur()); // Tab goes on from here
        const plain = (await pixels(page, around)).flat();
        // A field or button keeps its shape: only the ring is added.
        const corners = await page.evaluate(() => getComputedStyle(document.querySelector('[data-now]')!).borderRadius);
        if (stop.kind !== 'A' && corners !== stop.corners) hardToSee.push(`${stop.kind} ${stop.name}: corners ${corners} become ${stop.corners}`);
        const changed = focused.flat().filter((c, i) => contrast(c, plain[i]!) >= 3).length;
        if (changed < 1.8 * 2 * (stop.width + stop.height)) hardToSee.push(`${stop.kind} ${stop.name}: ${changed}px`);
      }
    };
    await page.goto('/login');
    await expect(page.getByLabel('Email')).toBeVisible();
    const login = await visitAll();
    expect(login.hardToSee).toEqual([]);
    expect([...login.kinds].sort()).toEqual(['A', 'BUTTON', 'INPUT']);

    await signIn(page, organizer);
    await page.goto(`/t/${t.id}/r/1`);
    await expect(page.getByRole('button', { name: 'Submit result' })).toHaveCount(4);
    const round = await visitAll();
    expect(round.hardToSee).toEqual([]);
    expect([...round.kinds]).toEqual(expect.arrayContaining(['A', 'BUTTON', 'SELECT']));
    // Going back up, nothing may hide under the header.
    const back = await visitAll('Shift+Tab');
    expect(back.hardToSee).toEqual([]);
    expect([...back.kinds]).toEqual(expect.arrayContaining(['A', 'BUTTON', 'SELECT']));
  });
}

test('a correction, a conflict and a lost connection are readable, dark and light', async ({ page, context, request }) => {
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT, start: true });
  const [first, second] = await pairingsOf(request, t.id, 1);
  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/1`);

  const conflicting = pairingRow(page, first!.table_number);
  await expect(conflicting.getByRole('combobox')).toBeVisible(); // loaded before the other score exists
  const recorded = await request.post(`/api/tournaments/${t.id}/pairings/${first!.id}/result`, { headers: await csrf(request), data: PLAYER_1_WINS });
  expect(recorded.status()).toBe(201);
  await conflicting.getByRole('combobox').selectOption({ index: 2 });
  await conflicting.getByRole('button', { name: 'Submit result' }).click();
  await expect(conflicting.getByRole('alert')).toContainText('The recorded result is');
  await readableInBothThemes(page, 'a conflict');

  await context.setOffline(true);
  await expect(page.getByText('Offline — results will be queued')).toBeVisible();
  const queued = pairingRow(page, second!.table_number);
  await queued.getByRole('button', { name: 'Submit result' }).click();
  await expect(queued).toContainText('Queued — will sync');
  await readableInBothThemes(page, 'offline');
  await context.setOffline(false);
  await expect(queued.getByRole('button', { name: /^Correct result/ })).toBeVisible();

  await queued.getByRole('button', { name: /^Correct result/ }).click();
  await expect(queued.getByRole('button', { name: 'Save correction' })).toBeVisible();
  await readableInBothThemes(page, 'the correction form');
  await queued.getByRole('combobox').selectOption({ index: 2 });
  await queued.getByRole('button', { name: 'Save correction' }).click();
  await expect(queued.getByRole('status')).toHaveText('Result corrected.');
  await readableInBothThemes(page, 'a saved correction');
});

test('the champion, published standings and a correction with a reason are readable, dark and light', async ({ page, request }) => {
  test.setTimeout(60_000);
  const organizer = await newAccount(request);
  const t = await tournamentOwnedBy(request, organizer, { players: EIGHT });
  const headers = await csrf(request);
  expect((await request.patch(`/api/tournaments/${t.id}`, { headers, data: { top_cut: 2 } })).ok()).toBe(true);
  expect((await request.post(`/api/tournaments/${t.id}/start`, { headers, data: {} })).status()).toBe(201);
  await playRound(request, t.id, 1);

  await signIn(page, organizer);
  await page.goto(`/t/${t.id}/r/1`);
  await page.getByRole('button', { name: /^Correct result/ }).first().click();
  await expect(page.getByLabel(/^Reason/)).toBeVisible();
  await readableInBothThemes(page, 'a correction with a reason');

  for (const round of [2, 3, 4]) await playRound(request, t.id, round);
  expect((await request.post(`/api/tournaments/${t.id}/rounds/3/publish`, { headers, data: {} })).ok()).toBe(true);

  await page.goto(`/t/${t.id}?round=3`);
  await expect(page.getByText(/^Champion: /)).toBeVisible();
  await expect(page.getByRole('table').nth(1).getByRole('row')).toHaveCount(9); // the heading and eight players
  await readableInBothThemes(page, 'the public page');

  await page.goto(`/t/${t.id}/r/3`);
  await expect(page.getByText('Published — visible on the')).toBeVisible();
  await readableInBothThemes(page, 'the finished round');
});
