import { generatePairings } from '../src/pairing/engine';
import type { PriorMatch } from '../src/pairing/types';

// Pairs nine rounds of a 512-player event and prints the computing time of
// each, in ms. Run as its own process (engine.fairness.test.ts), so that
// neither coverage measurement nor other tests count towards it.
const players = Array.from({ length: 512 }, (_, i) => ({
  id: `p${i}`, match_points: 0, sort_seed: (i * 7919) % 100_003, byes_received: 0, omw_pct: 0.5, gw_pct: 0.5,
}));
const byId = new Map(players.map((p) => [p.id, p]));
const prior: PriorMatch[] = [];
const times: number[] = [];
for (let round = 1; round <= 9; round++) {
  const start = process.cpuUsage();
  const { matches } = generatePairings(players, prior);
  const { user, system } = process.cpuUsage(start);
  times.push(Math.round((user + system) / 1_000));
  for (const m of matches) byId.get(m.player1_id)!.match_points += 3;
  prior.push(...matches);
}
const rematches = prior.length - new Set(prior.map((m) => [m.player1_id, m.player2_id].sort().join())).size;
console.log(JSON.stringify({ times, matches: prior.length, rematches }));
