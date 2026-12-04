/**
 * Learned round 1 part 1, proof 4 (part1-brief.md section 3): the order test. Deal d with tables B after deal d with
 * tables A in one process must equal B alone in a fresh process, and A after B must equal A alone; A and B differ in all
 * four roles (fourTables with two seeds). 5 deals, both orders: 20 processes. Between the two games of a process the
 * training harness's own clears run (scripts/corp-losses.ts: aiCacheClears, valueLoops), as in training.
 *
 *   ai-script: script learn/proofs/order, split 64 (pieces 0-19 play; the rest print nothing)
 *   piece k: deal k % 5 (pool deals 0, 145, 290, 435, 580: spread over decks), mode floor(k / 5): AB, BA, A, B
 *   Output: one JSON row a process (the last game's turn records), summed by scripts/learn/proofs/sum.mjs order.
 */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { playLogged } from '../../lossLog';
import { valueLoops } from '../../../src/ai/valueModel';
import { setTables } from '../../../src/ai/pricing';
import { aiCacheClears } from '../../cache-clears';
import { fourTables, out, poolDeals, shardOf, type TableSet } from './common';

const [shard, shards] = shardOf();
const MODES = ['AB', 'BA', 'A', 'B'] as const;
const pool = poolDeals();
for (let k = 0; k < 20; k++) {
  if (k % shards !== shard) continue;
  const deal = pool[((k % 5) * 145) % pool.length];
  const mode = MODES[Math.floor(k / 5)];
  const tables: Record<'A' | 'B', TableSet> = { A: fourTables(7001), B: fourTables(9001) };
  let last: Record<string, unknown> = {};
  for (const which of mode.split('') as ('A' | 'B')[]) {
    for (const clear of Object.values(aiCacheClears)) clear();
    valueLoops.clear();
    setTables(tables[which]);
    const g = playLogged(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') }, { corp: deal.corp.name, runner: deal.runner.name });
    last = { table: which, winner: g.winner, turns: g.turns, cr: g.money.creditsAtTurnStart, sc: g.money.scoreAtTurnStart };
    setTables(null);
  }
  out({ kind: 'order', k, seed: deal.seed, mode, ...last });
}
