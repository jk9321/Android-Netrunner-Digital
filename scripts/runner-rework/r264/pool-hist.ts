// R-264 rev 1 step 0: memo entries per Runner walk question (one Traversal under the Runner reading, its memo's size as
// its walk ends) over the lockstep's batch and nrdb deals, for the item B budget (the p99.9, rounded up). Measurement
// only: patches Traversal's prototype in this process.
//   ARGS="SHARD=0/4 EVERY=1" npx vite-node scripts/runner-rework/r264/pool-hist.ts > out.jsonl
import { createInitialGameState } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { deckGameSetup } from '../../../src/data/decks';
import { Traversal, walkWork } from '../../../src/ai/walk/traversal';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const every = Number(process.env.EVERY ?? 1);
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = Traversal.prototype as any;

let sizes: number[] = [];
let ends: number[] = [];
for (const entry of ['fromIce', 'fromRunStart', 'fromServer', 'fromRedirect', 'fromMovement']) {
  const f = P[entry];
  P[entry] = function (...args: unknown[]) {

    const w0 = walkWork.w;
    try {
      return f.apply(this, args);
    } finally {

      // the Runner reading's walks only (it jacks out; the Corp's hold walk does not)
      if (this.r.jackOut) {
        sizes.push(this.memo.size);
        ends.push(walkWork.w - w0);
      }
    }
  };
}
const deals = dealsOf(['batch', 'nrdb'], []).filter((_, i) => i % every === 0).filter((_, i) => i % shards === shard);
for (const { pool, d } of deals) {
  const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) continue;
  sizes = [];
  ends = [];
  const t = Date.now();
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let steps = 0;
  let error: string | null = null;
  try {
    while (steps < 4000 && g.step()) steps++;
  } catch (e) {
    error = String(e).slice(0, 200);
  }
  // counts by value (the histogram), so the shards sum exactly
  const hist: Record<number, number> = {};
  for (const n of sizes) hist[n] = (hist[n] ?? 0) + 1;
  const endHist: Record<number, number> = {};
  for (const n of ends) endHist[n] = (endHist[n] ?? 0) + 1;
  console.log(JSON.stringify({ pool, seed: d.seed, corp: d.corpDeck, runner: d.runnerDeck, steps, ms: Date.now() - t, error, questions: sizes.length, max: Math.max(0, ...sizes), hist, endHist }));
}
