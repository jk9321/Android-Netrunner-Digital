/**
 * Learned round 1 part 1, proof 7 (part1-brief.md section 3, red team S5): liveness. Part 0's count read literals in the
 * source; the entries' values now live in tables (round-0.json), so the count is taken where they are read: training
 * games on the pool (common.ts, g1) with four tables holding round-0's values (play is unchanged: proof 2), each table's
 * values a proxy that counts reads by entry. A read of active[side] is a read by `side` in its own decision: part 0's
 * (side, side) cell, the one a side's training vector is ruled on (red team M8). published[side] reads are the other
 * side modelling it. Every entry in a side's vector needs reads in its active cell, else it leaves the vector (ruled in
 * the hand-off).
 *
 * Run 47442838004 was taken before the composite tables (part 1 review R2): frames now read a composite copied from the
 * roles when the tables are set, so a proxy on a role table counts only that copy. To run it again, count on the
 * composites as pins.ts countComposites does.
 *
 *   ai-script: script learn/proofs/live, split 256. Output: one JSON row a process, summed by sum.mjs live.
 */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { playLogged } from '../../lossLog';
import { valueLoops } from '../../../src/ai/valueModel';
import { setTables } from '../../../src/ai/pricing';
import { ENTRIES, makeTable, type Table } from '../../../src/ai/params';
import { aiCacheClears } from '../../cache-clears';
import { argsOf, out, poolDeals, shardOf } from './common';

const [shard, shards] = shardOf();
const max = Number(argsOf().find(a => /^\d+$/.test(a)) ?? Infinity);
const ROLES = ['activeCorp', 'activeRunner', 'publishedCorp', 'publishedRunner'] as const;
const counts = Object.fromEntries(ROLES.map(r => [r, new Array<number>(ENTRIES.length).fill(0)])) as Record<(typeof ROLES)[number], number[]>;
const counting = (role: (typeof ROLES)[number]): Table => {
  const t = makeTable();
  const values = new Proxy(t.values as number[], {
    get(target, key, recv) {
      if (typeof key === 'string' && /^\d+$/.test(key)) counts[role][Number(key)]++;
      return Reflect.get(target, key, recv);
    },
  });
  return { id: t.id, values };
};
setTables({ active: { corp: counting('activeCorp'), runner: counting('activeRunner') }, published: { corp: counting('publishedCorp'), runner: counting('publishedRunner') } });
let games = 0;
let crashed = 0;
const t0 = Date.now();
for (const deal of poolDeals()) {
  if (deal.index % shards !== shard || games >= max) continue;
  for (const clear of Object.values(aiCacheClears)) clear();
  valueLoops.clear();
  try {
    playLogged(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') }, { corp: deal.corp.name, runner: deal.runner.name });
  } catch (e) {
    crashed++;
    console.error(`deal ${deal.seed}: ${String(e).slice(0, 300)}`);
  }
  games++;
}
out({ kind: 'live', shard, games, crashed, secs: Math.round((Date.now() - t0) / 1000), ids: ENTRIES.map(e => e.id), counts });
