/**
 * Learned round 1 part 1, the time bar (part1-brief.md section 4: proof 2's training-mode time against play): one pool
 * deal per process played twice on the same runner, once in play mode and once in training mode with four round-0
 * tables (nullTables: the null arm's setting), the order alternating by deal so neither mode always runs warm. Between
 * the two games the training harness's clears run. Rows give each game's seconds and turn records (which must agree).
 *
 *   all.ts pieces 118-245 (deal (k - 118) * 5 of the pool: 128 deals over every pairing's stride)
 *   Output: one JSON row a deal, summed by sum.mjs time.
 */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { playLogged } from '../../lossLog';
import { valueLoops } from '../../../src/ai/valueModel';
import { setTables } from '../../../src/ai/pricing';
import { aiCacheClears } from '../../cache-clears';
import { nullTables, out, poolDeals, shardOf } from './common';

const [shard, shards] = shardOf();
const pool = poolDeals();
for (let j = 0; j < 128; j++) {
  if (j % shards !== shard) continue;
  const deal = pool[(j * 5) % pool.length];
  const modes = j % 2 ? (['training', 'play'] as const) : (['play', 'training'] as const);
  const row: Record<string, unknown> = { kind: 'time', j, seed: deal.seed, first: modes[0] };
  for (const mode of modes) {
    for (const clear of Object.values(aiCacheClears)) clear();
    valueLoops.clear();
    setTables(mode === 'training' ? nullTables() : null);
    const t0 = performance.now();
    const g = playLogged(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') }, { corp: deal.corp.name, runner: deal.runner.name });
    row[mode] = { secs: Math.round(performance.now() - t0) / 1000, key: JSON.stringify([g.winner, g.money.creditsAtTurnStart, g.money.scoreAtTurnStart]) };
    setTables(null);
  }
  out(row);
}
