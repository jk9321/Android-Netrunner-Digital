/**
 * R-C1 CP2 R-146 bar 1 (brief rc1-cp2-r146-card-credits.md, ruling 15:10Z): the pins' boards, played from the counts'
 * deals by the Normal agents (as r146-trace.ts) and written as test fixtures (tests/fixtures/r146/). Each board is the
 * state before the step named, the Runner to act in the run.
 *
 *   aircheck-1101    NRDB 1101 T11 HQ: Aircheck's run, Aircheck 4 (a Stealth event: its credits go back as the run ends)
 *                    and Touchstone 2 (kept); the step before the first break paid from Aircheck
 *   touchstone-1101  NRDB 1101 T12 HQ: Touchstone 2, the step before the first break paid from Touchstone
 *   trickshot-<seed> a Trick Shot second run (its credits carried into "you may run a remote server"), its first decision
 *                    with no prompt, the first found in the NRDB pool (none of the pool's pays from Trick Shot)
 *
 *   npx vite-node scripts/runner-rework/cp2/r146-boards.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { activePrompt, createInitialGameState, findCardAnywhere } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const deals: Deal[] = JSON.parse(readFileSync('scripts/runner-rework/b4/deals-45800011213.json', 'utf8'));
const OUT = 'tests/fixtures/r146';
mkdirSync(OUT, { recursive: true });

function game(seed: number) {
  const d = deals.find(x => x.seed === seed)!;
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  return new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { runner: createAgent('runner', 'normal'), corp: createAgent('corp', 'normal') });
}

/** Plays `seed` and writes the state before the first step `hit` names (it reads the state before and after). */
function save(seed: number, name: string, hit: (s: any, after: any, logs: string[]) => boolean): boolean {
  const g = game(seed);
  for (let i = 0; i < 6000 && !g.state.winner; i++) {
    const s = g.state;
    const before = structuredClone(s);
    if (!g.step()) break;
    const logs = g.state.log.slice(s.log.length).map((x: any) => x.message);
    if (hit(s, g.state, logs)) {
      writeFileSync(`${OUT}/${name}.json`, JSON.stringify(before));
      console.log(`${name}: seed ${seed} T${s.turnNumber} ${s.activeRun?.server}: ${logs.slice(0, 2).join(' | ')}`);
      return true;
    }
  }
  return false;
}

save(1101, 'aircheck-1101', (s, _a, logs) => s.turnNumber === 11 && s.activeRun?.server === 'hq' && logs.some(m => /paid from Aircheck/.test(m)) && logs.some(m => /to break/.test(m)));
save(1101, 'touchstone-1101', (s, _a, logs) => s.turnNumber === 12 && s.activeRun?.server === 'hq' && logs.some(m => /paid from Touchstone/.test(m)) && logs.some(m => /to break/.test(m)));
// A Trick Shot second run: a run on a remote server whose credit host is Trick Shot (trickShotFlow.remote)
const second = (s: any) => {
  const run = s.activeRun;
  if (!run || !run.server.startsWith('remote') || !(run.creditHosts ?? []).length || activePrompt(s) || s.activePlayer !== 'runner') return false;
  const host = findCardAnywhere(s, run.creditHosts[0]);
  return host?.cardCode === '34087' && (host.tokens.credit ?? 0) > 0;
};
let found = false;
for (const d of deals) {
  if (found) break;
  if (!/trick shot/i.test(d.runnerDeck) && !DECK_POOL.find(x => x.name === d.runnerDeck && JSON.stringify(x).includes('Trick Shot'))) continue;
  // (No second run in the pool pays from Trick Shot: the first decision of one is the board.)
  found = save(d.seed, `trickshot-${d.seed}`, s => second(s));
}
if (!found) console.log('trickshot: no second run with credits found in the NRDB pool');
