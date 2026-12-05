/**
 * Learned round 1 part 1, proof 6 (part1-brief.md section 3, red team S3): cold replay. 50 decisions sampled from two
 * four-table training games (fourTables, pool deals 0 and 365: 25 each, every 8th of the first 200 asks), each
 * re-decided in a fresh module graph (a copy of src imported from its own path, as scripts/head-to-head.ts does) with
 * the same tables (by value), the same board and the agent's fields as it was asked. A module map the census missed (a
 * value kept across decisions under no key) shows as a pick that differs. The game's own module graph plays warm,
 * with the training harness's clears between games.
 *
 *   ai-script: script learn/proofs/cold, split 64 (pieces 0-49, one decision each; the rest print nothing)
 *   Output: one JSON row a piece, summed by scripts/learn/proofs/sum.mjs cold.
 */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent, GameRunner } from '../../../src/ai';
import { setTables } from '../../../src/ai/pricing';
import { tableValues } from '../../../src/ai/params';
import { valueLoops } from '../../../src/ai/valueModel';
import { aiCacheClears } from '../../cache-clears';
import { copyFields, fourTables, out, pickKey, poolDeals, recordAsks, shardOf, type Asked } from './common';

const [shard, shards] = shardOf();
const pool = poolDeals();

async function piece(k: number) {
  const deal = pool[k < 25 ? 0 : 365];
  const target = (k % 25) * 8 + 3;
  const tables = fourTables(deal.seed + 17);
  for (const clear of Object.values(aiCacheClears)) clear();
  valueLoops.clear();
  setTables(tables);
  const asked: Asked[] = [];
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  recordAsks(agents, asked);
  const g = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), agents);
  for (let step = 0; step < 6000 && !g.state.winner && asked.length <= target; step++) if (!g.step()) break;
  setTables(null);
  const b = asked[target];
  if (!b) return out({ kind: 'cold', k, seed: deal.seed, target, none: true, asks: asked.length });

  const dir = resolve('node_modules/.cache/learn-cold', `${process.pid}-${k}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  // The graph's entry first, one import at a time (a circular graph imported concurrently does not settle)
  const ai = (await import(/* @vite-ignore */ join(dir, 'src/ai/index.ts'))) as typeof import('../../../src/ai');
  const pricing = (await import(/* @vite-ignore */ join(dir, 'src/ai/pricing.ts'))) as typeof import('../../../src/ai/pricing');
  const params = (await import(/* @vite-ignore */ join(dir, 'src/ai/params.ts'))) as typeof import('../../../src/ai/params');
  const again = (t: typeof tables.active.corp) => params.makeTable(tableValues(t));
  pricing.setTables({ active: { corp: again(tables.active.corp), runner: again(tables.active.runner) }, published: { corp: again(tables.published.corp), runner: again(tables.published.runner) } });
  const t0 = Date.now();
  const agent = copyFields(b.fields, ai.createAgent(b.side, 'normal'));
  const pick = pickKey(agent.chooseAction(structuredClone(b.state)));
  out({ kind: 'cold', k, seed: deal.seed, target, T: b.state.turnNumber, side: b.side, same: pick === b.pick, ms: Date.now() - t0, game: b.pick.slice(0, 160), cold: pick.slice(0, 160) });
  rmSync(dir, { recursive: true, force: true });
}

for (let k = 0; k < 50; k++) if (k % shards === shard) await piece(k);
process.exit(0);
