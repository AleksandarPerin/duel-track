import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { openDb } from './db';
import { clearCachedNames, getCachedPlayers, getCachedStandings, setCachedPlayers, setCachedStandings } from './standingsCache';

const DAY = 24 * 60 * 60_000;

it('removes names saved on the phone: old ones, or all of them', async () => {
  await setCachedPlayers('new', []);
  await setCachedStandings('new', 1, []);
  await (await openDb()).put('cachedPlayers', { tournamentId: 'old', data: [], fetchedAt: Date.now() - 91 * DAY }, 'old');
  await clearCachedNames(90 * DAY);
  expect(await getCachedPlayers('old')).toBeNull();
  expect(await getCachedPlayers('new')).not.toBeNull();
  await clearCachedNames();
  expect(await getCachedPlayers('new')).toBeNull();
  expect(await getCachedStandings('new', 1)).toBeNull();
});
