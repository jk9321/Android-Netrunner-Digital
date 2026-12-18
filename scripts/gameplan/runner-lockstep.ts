/**
 * Lockstep for a shared-owner change (SIDE=runner, the default, or corp) (ruling-steal-odds condition 2): plays g3 deals (DEALS, FROM/COUNT) with
 * this tree's agents and, at every decision of SIDE, asks a fresh Normal agent of that side from this tree and one from the tree at OLD
 * (an absolute path to a checkout of the code before the change) to choose on a copy of the same state. Prints one JSON
 * line a game: decisions, how many differ, and each difference (turn, the two actions). Play follows this tree's Runner.
 *   OLD=/tmp/headwt FROM=0 COUNT=10 npx vite-node scripts/gameplan/runner-lockstep.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const old = (await import(`${process.env.OLD}/src/ai/index.ts`)) as { createAgent: typeof createAgent };
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deals = JSON.parse(readFileSync(process.env.DEALS ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const count = Number(process.env.COUNT ?? 10);
const key = (a: GameAction) => JSON.stringify(a);
const side = (process.env.SIDE ?? 'runner') as 'corp' | 'runner';
for (const [seed, corp, runner] of deals.slice(from, from + count)) {
  const s0 = createInitialGameState(deckGameSetup(seed, DECKS.find(d => d.name === corp) as never, DECKS.find(d => d.name === runner) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let decisions = 0;
  const diffs: { t: number; now: string; was: string }[] = [];
  const t0 = Date.now();
  for (let n = 0; n < 20000 && !gr.state.winner; n++) {
    const s: GameState = gr.state;
    // SIDE decides: its own prompt, or its turn with no prompt pending (the other side's prompt is the other side's to answer)
    const prompt = activePrompt(s) as { player?: string } | null | undefined;
    const deciding = prompt ? prompt.player === side : s.activePlayer === side && getLegalActions(s, side).length > 0;
    if (deciding) {
      decisions++;
      const now = createAgent(side, 'normal').chooseAction(structuredClone(s));
      const was = old.createAgent(side, 'normal').chooseAction(structuredClone(s));
      if (key(now) !== key(was)) diffs.push({ t: s.turnNumber, now: key(now), was: key(was) });
    }
    if (!gr.step()) break;
  }
  console.log(JSON.stringify({ seed, corp, runner, decisions, differ: diffs.length, diffs: diffs.slice(0, 20), secs: Math.round((Date.now() - t0) / 1000) }));
}
