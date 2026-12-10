/**
 * Plays one deal on this tree for a CPU profile of the Corp's sampled Runner reply:
 *   POOL=std SEED=1011 node --cpu-prof --cpu-prof-dir=<dir> node_modules/.bin/vite-node scripts/levelup-m1/reply/one-deal.ts
 * POOL: batch (ALL_DECKS) or std (STANDARD_POOL_DECKS); SEED in profile.ts's scheme (SEED_BASE 1000, pairings 10 apart).
 */
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';

const seed = Number(process.env.SEED ?? 1011);
const pool = process.env.POOL === 'std' ? STANDARD_POOL_DECKS : ALL_DECKS;
const corps = pool.filter(d => d.side === 'corp');
const runners = pool.filter(d => d.side === 'runner');
const p = Math.floor((seed - 1001) / 10);
const c = corps[Math.floor(p / runners.length)];
const r = runners[p % runners.length];
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const t0 = performance.now();
let n = 0;
while (n < 6000 && g.step()) n++;
console.log(JSON.stringify({ seed, corp: c.id, runner: r.id, steps: n, T: g.state.turnNumber, winner: g.state.winner, ms: Math.round(performance.now() - t0) }));
