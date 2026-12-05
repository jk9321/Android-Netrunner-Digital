/**
 * Part 2 step 0 side check: one step-0 deal played by this checkout's src alone (no count hooks), printing each step's
 * wall time over SLOW ms and every 50th step, to tell a slow beta game from a slow count (extra:9006).
 *   ARGS="POOL=extra SEED=9006 SLOW=5000" npx vite-node scripts/learn-part2/replay-deal.ts
 */
import { createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { stopDeals } from './decks';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const d = stopDeals().find(x => x.pool === (process.env.POOL ?? 'extra') && String(x.seed) === process.env.SEED);
if (!d) throw new Error('no such deal');
console.log(`${d.pool}:${d.seed} ${d.corp.id} v ${d.runner.id}`);
const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const slow = Number(process.env.SLOW ?? 5000);
const t0 = performance.now();
for (let n = 0; n < Number(process.env.MAX_STEPS ?? 4000); n++) {
  const s = g.state;
  const a = performance.now();
  if (!g.step()) break;
  const ms = performance.now() - a;
  if (ms > slow || n % 50 === 0) console.log(`step ${n} T${s.turnNumber} ${s.activePlayer}${s.activeRun ? ` run ${s.activeRun.server} ${s.activeRun.phase}` : ''} ${Math.round(ms)} ms (total ${Math.round((performance.now() - t0) / 1000)} s)`);
}
console.log(`done: winner ${g.state.winner} at ${Math.round((performance.now() - t0) / 1000)} s`);
process.exit(0);
