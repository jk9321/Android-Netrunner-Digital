/**
 * Odds re-count, self-play: plays the Standard pool (src/data/testDecks/standardPool.ts) at play's settings and counts the real
 * rates behind the AI's counted odds (PACE, src/ai/effectValues.ts) with scripts/odds-recount/observe.ts, for the pool and by
 * Runner list. The open lists; held=1 plays the deals with a held-back list on a side instead, one total and no list named
 * (STANDARD_HELD_BACK).
 *   ARGS="from=50200000 per=7 [held=1] [max=2]" SHARD=i/n OUT_DIR=out bun scripts/odds-recount.ts
 *   node scripts/odds-recount/sum.mjs <dir with *.json>      every cell, the pool
 *   node scripts/odds-recount/pace.mjs <dir with *.json>     PACE's rows: now in the code, the pool, each Runner list
 * On GitHub Actions: AI script, script odds-recount, split 256.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { PACE } from '../src/ai/effectValues';
import { Observer, merge, newCounts, type Counts } from './odds-recount/observe';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const from = Number(arg('from', '50200000')), per = Number(arg('per', '7')), max = Number(arg('max', '1000000')), held = arg('held', '') === '1';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const MAX_SECONDS = Number(process.env.MAX_SECONDS ?? 0);
const started = Date.now();

const byRunner: Record<string, Counts> = {};
/** Written after every game, so a piece stopped at the job deadline keeps its finished games. */
function save() {
  const out = process.env.OUT_DIR;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `odds-${shard}.json`), JSON.stringify({ pace: PACE, byRunner }));
}
const back = (id: string) => STANDARD_HELD_BACK.includes(id);
const side = (s: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === s);
const deals = side('corp').flatMap(c => side('runner').map(r => ({ c, r }))).filter(({ c, r }) => (back(c.id) || back(r.id)) === held).flatMap(d => Array.from({ length: per }, () => d));
// Neighbouring deals share a Corp: a stride with no factor in common with their number spreads each list over the pieces
const stride = [101, 103, 107].find(p => deals.length % p !== 0)!;
for (let i = shard, played = 0; i < deals.length && played < max; i += shards, played++) {
  if (MAX_SECONDS && (Date.now() - started) / 1000 > MAX_SECONDS) break;
  const at = (i * stride) % deals.length;
  const { c, r } = deals[at];
  const counts = newCounts();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(from + at, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const obs = new Observer(counts);
  try {
    for (let steps = 0; steps < 6000 && gr.state.turnNumber <= 80; steps++) {
      const before = gr.state;
      if (!gr.step()) break;
      obs.step(before, gr.last, gr.state);
    }
    obs.finish(gr.state);
    merge((byRunner[held ? 'held-back' : r.id] ??= newCounts()), counts);
  } catch (err) {
    (byRunner[held ? 'held-back' : r.id] ??= newCounts()).crashed++;
    console.error(`deal ${from + at}: ${err}`);
  }
  save();
}
console.log(JSON.stringify({ shard, games: Object.values(byRunner).reduce((n, x) => n + x.games, 0), crashed: Object.values(byRunner).reduce((n, x) => n + x.crashed, 0), seconds: Math.round((Date.now() - started) / 1000) }));
