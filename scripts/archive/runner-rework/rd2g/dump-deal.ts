/**
 * R-D 2g pins (brief runner-rework/briefs/rd-2g-uninstalled-trash.md, section 8): plays one deal on this tree's AI (Normal
 * v Normal) to the first Runner access_trash prompt on turn TURN on the card CODE and writes that board (the prompt open)
 * to OUT, for tests/fixtures/rd2g/. Run on the base tree (the pins' boards are the base's play).
 *   SEED=1171 CORP='Discretion Advised' RUNNER='Bowel Movements' TURN=1 CODE=30045 OUT=tests/fixtures/rd2g/x.json npx vite-node scripts/archive/runner-rework/rd2g/dump-deal.ts
 */
import { writeFileSync } from 'node:fs';
import { activePrompt, createInitialGameState, findCardAnywhere } from '../../../../src/core';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';

const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(d => d.name === process.env.CORP)!;
const r = decks.find(d => d.name === process.env.RUNNER)!;
const g = new GameRunner(createInitialGameState(deckGameSetup(Number(process.env.SEED), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const turn = Number(process.env.TURN);
for (let k = 0; k < 20000 && !g.state.winner && g.state.turnNumber <= turn; k++) {
  const p = activePrompt(g.state);
  if (g.state.turnNumber === turn && p?.side === 'runner' && p.kind === 'access_trash' && findCardAnywhere(g.state, p.cardInstanceId)?.cardCode === process.env.CODE) {
    writeFileSync(process.env.OUT!, JSON.stringify(g.state));
    console.log(`wrote ${process.env.OUT} at T${g.state.turnNumber}: ${p.message} (credits ${g.state.runner.credits}, clicks ${g.state.runner.clicks})`);
    process.exit(0);
  }
  g.step();
}
console.log('no such prompt');
process.exit(1);
