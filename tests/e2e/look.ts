import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// What the tests of the look share: is it readable, what is on the screen,
// and the steps to get there.

// What is hard to read (under 4.5:1, or 3:1 for large text, WCAG 2.2 AA) or
// to tap (under 44px high), as "problem: text". Links inside a sentence (with
// text next to them) are exempt from the size, as in WCAG.
export const problems = (page: Page) => page.evaluate(() => {
  type Rgba = [number, number, number, number];
  const parse = (c: string): Rgba => { const [r, g, b, a = 1] = c.match(/[\d.]+/g)!.map(Number); return [r, g, b, a]; };
  const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
  const luminance = (c: Rgba) => [0, 1, 2].map((i) => c[i] / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el: Element): Rgba => {
    const layers: Rgba[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255, 1]);
  };
  const found: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || el.closest('.visually-hidden, option, :disabled, [aria-disabled=true]')) continue;
    // On a phone the headings of the pairings are only there for screen readers.
    if ((el.closest('thead')?.getBoundingClientRect().height ?? 99) < 2) continue;
    const style = getComputedStyle(el);
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(' ').trim();
    if (text || el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
      const bg = behind(el);
      const [hi, lo] = [luminance(over(parse(style.color), bg)), luminance(bg)].sort((a, b) => b - a);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < (large ? 3 : 4.5)) found.push(`contrast ${ratio.toFixed(1)}: ${text || el.id}`);
    }
    const inSentence = [...el.parentElement!.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    if ((el.matches('button, select, input:not([type=checkbox], [type=radio]), a.button, summary') || (el.matches('a') && !inSentence)) && box.height < 43.5) {
      found.push(`${Math.round(box.height)}px high: ${text || el.id}`);
    }
  }
  const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (sideways > 0) found.push(`${sideways}px wider than the screen`);
  return found;
});

export type Box = { x: number; y: number; width: number; height: number };
type Rgb = [number, number, number];

// What is really painted in this part of the screen, as rows of colours, one
// per CSS pixel.
export async function pixels(page: Page, clip: Box): Promise<Rgb[][]> {
  const png = await page.screenshot({ clip, scale: 'css' });
  return page.evaluate(async (src) => {
    const image = new Image();
    await new Promise((done, failed) => { image.onload = done; image.onerror = failed; image.src = src; });
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return Array.from({ length: image.height }, (_, y) => Array.from({ length: image.width }, (_, x) => {
      const i = (y * image.width + x) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!] as [number, number, number];
    }));
  }, `data:image/png;base64,${png.toString('base64')}`);
}

export const luminance = (c: Rgb) => c
  .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);

export const contrast = (a: Rgb, b: Rgb) => {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (hi! + 0.05) / (lo! + 0.05);
};

// How high the moon is on the screen: the longest warm, bright stretch down
// the middle of the upper half. 0 without a moon.
export async function moonHeight(page: Page): Promise<number> {
  const { width, height } = page.viewportSize()!;
  const column = await pixels(page, { x: Math.floor(width / 2), y: 0, width: 1, height: Math.floor(height / 2) });
  let [run, longest] = [0, 0];
  for (const [[r, , b]] of column as [Rgb][]) {
    run = r > 235 && r - b > 20 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

// Whether the page itself (its left edge, below any header or sky) is dark or light now.
export async function pageLook(page: Page): Promise<'dark' | 'light'> {
  const [[edge]] = await pixels(page, { x: 4, y: page.viewportSize()!.height - 7, width: 1, height: 1 }) as [[Rgb]];
  return luminance(edge) > 0.5 ? 'light' : 'dark';
}

// Dark marks on the bright moon above the clock: the hourglass.
export async function marksAboveClock(page: Page, timer: Locator): Promise<number> {
  await timer.scrollIntoViewIfNeeded();
  const moon = (await timer.locator('.round-timer__moon').boundingBox())!;
  const clock = (await timer.locator('.round-timer__clock').boundingBox())!;
  const rows = await pixels(page, { x: moon.x + moon.width / 2 - 15, y: moon.y + 12, width: 30, height: clock.y - moon.y - 13 });
  return rows.flat().filter((c) => Math.max(...c) < 140).length;
}

export async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function csrf(request: APIRequestContext) {
  const { csrfToken } = await (await request.get('/api/auth/csrf')).json() as { csrfToken: string };
  return { 'x-csrf-token': csrfToken };
}

export const PLAYER_1_WINS = { outcome: 'player1_win', player1_game_wins: 2, player2_game_wins: 0, games_drawn: 0 };

export async function pairingsOf(request: APIRequestContext, id: string, round: number) {
  const body = await (await request.get(`/api/tournaments/${id}/rounds/${round}/pairings`)).json() as {
    pairings: { id: string; table_number: number; is_bye: boolean }[];
  };
  return body.pairings;
}

// Player 1 wins every match of the round, then the round is closed.
export async function playRound(request: APIRequestContext, id: string, round: number) {
  const headers = await csrf(request);
  for (const p of (await pairingsOf(request, id, round)).filter((x) => !x.is_bye)) {
    expect((await request.post(`/api/tournaments/${id}/pairings/${p.id}/result`, { headers, data: PLAYER_1_WINS })).status()).toBe(201);
  }
  expect((await request.post(`/api/tournaments/${id}/advance`, { headers, data: { round_number: round } })).ok()).toBe(true);
}

export const pairingRow = (page: Page, table: number) =>
  page.getByRole('table').first().getByRole('row').filter({ has: page.getByRole('cell', { name: String(table), exact: true }) });
