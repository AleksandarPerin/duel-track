import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { generatePairings } from './engine';
import type { PlayerRecord, PriorMatch } from './types';

// As a TO, I get pairings where nobody plays someone much weaker without need.
//
// The MTR only names "the Swiss pairing algorithm" (10.4). Judges describe
// it as: a group with an odd number of players gets someone from the next
// group (apps.magicjudges.org/forum/topic/8245/), so one group away, not
// two. Rematches are avoided first, as before (PRD 6.2).
const player = (id: string, match_points: number, sort_seed: number): PlayerRecord =>
  ({ id, match_points, sort_seed, byes_received: 0, omw_pct: 0.5, gw_pct: 0.5 }) as PlayerRecord;

describe('pairing across point groups', () => {
  it('never sends the leader down two groups when one is enough, whatever the seeds', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = (k: number) => (seed * 7919 + k * 104_729) % 100_003;
      const players = [player('leader', 9, s(1)), player('b', 6, s(2)), player('c', 6, s(3)), player('d', 3, s(4))];
      const { matches } = generatePairings(players, []);
      const leader = matches.find((m) => m.player1_id === 'leader' || m.player2_id === 'leader')!;
      expect([leader.player1_id, leader.player2_id], `seed ${seed}`).not.toContain('d');
    }
  });

  // Every way to pair the players, compared with what the engine picked.
  it('finds the fewest rematches, and then the smallest jumps, in random events', () => {
    let state = 42;
    const random = (n: number) => { state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0; return (state >>> 8) % n; };
    for (let event = 0; event < 150; event++) {
      const players = Array.from({ length: 8 }, (_, i) => player(`p${i}`, random(6) * 3, random(1_000_000)));
      const prior = Array.from({ length: random(16) }, () => ({ player1_id: `p${random(8)}`, player2_id: `p${random(8)}` }))
        .filter((m) => m.player1_id !== m.player2_id) as PriorMatch[];
      const groups = [...new Set(players.map((p) => p.match_points))].sort((a, b) => b - a);
      const group = (id: string) => groups.indexOf(players.find((p) => p.id === id)!.match_points);
      const played = (a: string, b: string) => prior.some((m) => [m.player1_id, m.player2_id].sort().join() === [a, b].sort().join());
      const cost = (pairs: [string, string][]) => pairs.reduce(
        (sum, [a, b]) => sum + (played(a, b) ? 1_000 : 0) + (group(a) - group(b)) ** 2, 0,
      );
      const all = (ids: string[]): [string, string][][] => ids.length === 0 ? [[]]
        : ids.slice(1).flatMap((b) => all(ids.filter((x) => x !== ids[0] && x !== b)).map((rest) => [[ids[0]!, b] as [string, string], ...rest]));
      const best = Math.min(...all(players.map((p) => p.id)).map(cost));
      const { matches } = generatePairings(players, prior);
      expect(cost(matches.map((m) => [m.player1_id, m.player2_id])), `event ${event}`).toBe(best);
    }
  });

  it('takes under 3 seconds in every round of a 512-player event, without rematches', async () => {
    const script = path.resolve(import.meta.dirname, '../../test/pairingSpeed.mts');
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', script]);
    const { times, matches, rematches } = JSON.parse(stdout) as { times: number[]; matches: number; rematches: number };
    expect([times.length, matches, rematches]).toEqual([9, 9 * 256, 0]);
    expect(Math.max(...times), `ms per round: ${times.join(', ')}`).toBeLessThan(3_000);
  }, 60_000);

  it('pairs everyone even when the points are far apart', () => {
    const players = Array.from({ length: 30 }, (_, i) => player(`p${i}`, i, i * 37 + 1));
    const { matches, warning } = generatePairings(players, []);
    expect(matches).toHaveLength(15);
    expect(warning).toBeUndefined();
  });
});
