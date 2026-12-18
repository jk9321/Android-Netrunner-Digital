/**
 * One tagLossBp board (a recorded game's every-6th-move board with a rig) priced by this tree and by the tree at OLD:
 * runnerRigValue, each rig card's share (the rig value less the value without it), runSuccess per server and the ice
 * there. For explaining a moved rig value (R-D co-read on the steal-odds fix).
 *   OLD=/tmp/headwt REPORT=report-36 BOARD=5 npx vite-node scripts/gameplan/rig-board.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import * as evalNow from '../../src/ai/evaluate';
import * as evNow from '../../src/ai/effectValues';
import * as hvNow from '../../src/ai/handValues';
import '../../src/ai';

type Mods = { evaluate: typeof evalNow; effect: typeof evNow; hand: typeof hvNow };
const OLD = process.env.OLD as string;
const oldMods: Mods = {
  evaluate: await import(`${OLD}/src/ai/evaluate.ts`),
  effect: await import(`${OLD}/src/ai/effectValues.ts`),
  hand: await import(`${OLD}/src/ai/handValues.ts`),
};
await import(`${OLD}/src/ai/index.ts`);
const nowMods: Mods = { evaluate: evalNow, effect: evNow, hand: hvNow };

const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${process.env.REPORT ?? 'report-36'}.json`, 'utf8'));
const want = Number(process.env.BOARD ?? 5);
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
const first: number = report.firstMove ?? 0;
let k = 0;
let board: GameState | undefined;
for (const [i, move] of (report.moves as GameAction[]).entries()) {
  const rig = s.runner.rig;
  if ((first + i) % 6 === 0 && rig.programs.length + rig.hardware.length + rig.resources.length > 0) {
    if (k === want) { board = s; console.log(`move ${first + i}, turn ${s.turnNumber}, active ${s.activePlayer}`); break; }
    k++;
  }
  s = executeAction(s, move);
}
if (!board) throw new Error('no such board');
const b = board;
if (process.env.DUMP) (await import('node:fs')).writeFileSync(process.env.DUMP, JSON.stringify(b));
const name = (c: { cardCode: string }) => cardDef(c as never).title;
console.log(`Runner $${b.runner.credits} grip ${b.runner.grip.length} tags ${b.runner.tags}; Corp $${b.corp.credits}`);
console.log('rig: ' + [...b.runner.rig.programs, ...b.runner.rig.hardware, ...b.runner.rig.resources].map(name).join(', '));
for (const [id, sv] of Object.entries(b.corp.servers)) {
  console.log(`${id}: ice ${sv.ice.map(i => `${name(i)}${i.isRezzed ? '' : '(u)'}`).join(' > ') || '-'}; root ${sv.root?.length ?? 0}`);
}
for (const [label, m] of [['old', oldMods], ['now', nowMods]] as const) {
  m.hand.clearHandCaches();
  const total = m.evaluate.runnerRigValue(b);
  const succ = Object.keys(b.corp.servers).map(id => `${id} ${m.effect.runSuccess(b, id).toFixed(3)}`).join(', ');
  console.log(`\n[${label}] rig value ${total.toFixed(3)}; runSuccess ${succ}`);
  for (const zone of ['programs', 'hardware', 'resources'] as const) {
    for (const card of b.runner.rig[zone]) {
      const without = structuredClone(b);
      without.runner.rig[zone] = without.runner.rig[zone].filter(c => c.instanceId !== card.instanceId);
      m.hand.clearHandCaches();
      console.log(`  ${name(card)}: share ${(total - m.evaluate.runnerRigValue(without)).toFixed(3)}`);
    }
  }
}
