/** Plays one batch-pool deal on this tree (for a CPU profile): SEED=1011. */
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import * as engine from '../../src/core/engine/gameEngine';
const seed = Number(process.env.SEED ?? 1011);
const corps = ALL_DECKS.filter(d => d.side === 'corp');
const runners = ALL_DECKS.filter(d => d.side === 'runner');
const p = Math.floor((seed - 1001) / 10);
const c = corps[Math.floor(p / runners.length)];
const r = runners[p % runners.length];
// The kept legality boards' counts where the tree has them (ai-speed-legality)
const keptCounts = (engine as { keptCounts?: { on: boolean } }).keptCounts;
if (keptCounts) keptCounts.on = true;
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const t0 = performance.now();
let n = 0;
while (n < 6000 && g.step()) n++;
console.log(JSON.stringify({ seed, corp: c.id, runner: r.id, steps: n, ms: Math.round(performance.now() - t0), kept: keptCounts }));
