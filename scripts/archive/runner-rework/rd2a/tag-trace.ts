/**
 * R-D 2a (coordinator 12-03): trace one deal's Runner tags. Plays SEED (CORP vs RUNNER deck names) on this tree, both
 * sides Normal, and prints each Runner tag change with its turn, credits and the log lines since the last step.
 * FULL=n also prints turns n and n+1's whole log.
 *   SEED=1053 CORP='Reflections on the Past' RUNNER='[STARTUP] Seb' npx vite-node scripts/archive/runner-rework/rd2a/tag-trace.ts
 */
import { createInitialGameState } from '../../../../src/core';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';

const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(d => d.name === process.env.CORP)!;
const r = decks.find(d => d.name === process.env.RUNNER)!;
const seed = Number(process.env.SEED);
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
let tags = 0;
let seen = 0;
for (let k = 0; k < 20000 && !g.state.winner; k++) {
  g.step();
  const s = g.state;
  if (s.runner.tags !== tags) {
    const lines = s.log.slice(Math.max(seen, s.log.length - 8)).map(l => (l as { message?: string; text?: string }).message ?? (l as { text?: string }).text ?? JSON.stringify(l));
    console.log(`T${s.turnNumber} ${s.activeSide} tags ${tags}->${s.runner.tags} (runner ${s.runner.credits}cr, corp ${s.corp.credits}cr)\n  ${lines.join('\n  ')}`);
    tags = s.runner.tags;
  }
  seen = s.log.length;
}
const full = Number(process.env.FULL ?? 0);
if (full) for (const l of g.state.log.filter(l => l.turnNumber >= full && l.turnNumber <= full + Number(process.env.SPAN ?? 1))) console.log(`  [T${l.turnNumber} ${l.player}] ${l.message}`);
console.log(`end T${g.state.turnNumber} winner ${g.state.winner}`);
