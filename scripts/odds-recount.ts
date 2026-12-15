/**
 * Odds re-count, self-play (Jeff 12-13): plays the Standard pool (src/data/testDecks/standardPool.ts) at play's settings
 * and counts the real rates behind the AI's counted odds with scripts/odds-recount/observe.ts. Seeds as head-to-head.ts
 * (a deal's seed is its pairing and game, never its shard).
 *   SHARD=i/n OUT_DIR=out npx vite-node scripts/odds-recount.ts -- [games per pairing] [game from]
 *   node scripts/odds-recount/sum.mjs <dir with *.json>
 * On GitHub Actions: AI script, script odds-recount, split 256.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { applyPlanOff } from '../src/ai/synergy';
import { Observer, newCounts } from './odds-recount/observe';

applyPlanOff(process.env.PLAN_OFF ?? '');
const [gamesArg, fromArg] = (process.env.ARGS ?? process.argv.slice(2).filter(a => a !== '--').join(' ')).split(/\s+/).filter(Boolean);
const games = Number(gamesArg ?? 1);
const from = Number(fromArg ?? 0);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const MAX_SECONDS = Number(process.env.MAX_SECONDS ?? 0);
const started = Date.now();

const counts = newCounts();
/** Written after every game, so a piece stopped at the job deadline keeps its finished games. */
function save() {
  const out = process.env.OUT_DIR;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `odds-${shard}.json`), JSON.stringify(counts));
}
const stride = Math.max(10, games);
let pairing = 0;
let deal = 0;
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
outer: for (const c of corps) for (const r of runners) {
  pairing++;
  for (let g = from; g < games; g++) {
    const seed = 1000 + (pairing - 1) * stride + g + 1;
    if (deal++ % shards !== shard) continue;
    if (MAX_SECONDS && (Date.now() - started) / 1000 > MAX_SECONDS) break outer;
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const obs = new Observer(counts);
    try {
      for (let steps = 0; steps < 6000 && gr.state.turnNumber <= 80; steps++) {
        const before = gr.state;
        if (!gr.step()) break;
        obs.step(before, gr.last, gr.state);
      }
      obs.finish(gr.state);
      save();
    } catch (err) {
      counts.crashed++;
      console.error(`deal ${seed} (${c.id} v ${r.id}): ${err}`);
    }
  }
}
save();
console.log(JSON.stringify(counts));
