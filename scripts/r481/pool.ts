/**
 * R-481, R-483, R-484: this tree's two players on fresh pool deals, one JSON line a deal with its moves. Run once a tree on
 * the same deals and paired by seed. Measurement only.
 *   ARGS="from=48260000 n=2250" SHARD=0/256 bun scripts/r481/pool.ts
 */
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const [from, n] = [Number(arg('from', '48260000')), Number(arg('n', '2250'))];
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');

// Lists held back from all reading: their games count in the totals only, with no deck name, no moves and no end
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', 'std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool']);
const missing = [...HELD].filter(id => ![...corps, ...runners].some(d => d.id === id));
if (missing.length) throw new Error(`not in the pool: ${missing.join()}`);

// The deals in an order shuffled by a fixed seed, so no deck falls on a share of the machines only
const order = Array.from({ length: n }, (_, i) => i);
let x = from >>> 0;
for (let i = n - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}
for (const i of order.filter((_, k) => k % shards === shard)) {
  const corp = corps[i % corps.length], runner = runners[Math.floor(i / corps.length) % runners.length];
  const t0 = performance.now();
  const s0 = { ...createInitialGameState(deckGameSetup(from + i, corp, runner)), stops: { corp: 'ai' as const, runner: 'ai' as const } };
  const g = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const moves: unknown[] = [];
  for (let k = 0; k < 20000 && !g.state.winner && g.step(); k++) moves.push(g.last);
  const s = g.state;
  const total = { seed: from + i, win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, ms: Math.round(performance.now() - t0) };
  const held = HELD.has(corp.id) || HELD.has(runner.id);
  console.log(JSON.stringify(held ? { ...total, held } : { ...total, corp: corp.id, runner: runner.id, why: s.winReason, turns: s.turnNumber, rp: s.runner.score, cp: s.corp.score, moves }));
}
