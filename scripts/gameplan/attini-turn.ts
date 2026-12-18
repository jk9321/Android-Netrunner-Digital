/**
 * report-107 move 12 (f279 T2 #12): the Corp installs Send a Message on remote-1 behind the unrezzed Attini, the rest of its
 * turn played by the Normal Corp, then the Normal Runner's next turn: every Runner action, and whether it ran remote-1.
 *   [REZ=1] npx vite-node scripts/gameplan/attini-turn.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';

const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-107.json', 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
for (let i = 0; i < 12; i++) s = executeAction(s, report.moves[i]);
s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-21', targetServerId: 'remote-1' } as GameAction);
// The rest of the Corp's turn as the Normal Corp played it (a draw, the end), so both twins start the same Runner turn
s = executeAction(s, { type: 'DRAW_CARD', player: 'corp' } as GameAction);
s = executeAction(s, { type: 'END_TURN', player: 'corp' } as GameAction);
// REZ=1: the twin with Attini rezzed (and known to the Runner), the Corp's credits as they were
if (process.env.REZ) {
  s = structuredClone(s);
  for (const ice of s.corp.servers['remote-1'].ice) Object.assign(ice, { isRezzed: true, runnerKnows: true });
}
const gr = new GameRunner({ ...s, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const turn = s.turnNumber;
for (let n = 0; n < 3000 && !gr.state.winner; n++) {
  const before = gr.state;
  if (before.activePlayer === 'runner' && before.turnNumber > turn + 1) break;
  if (!gr.step()) break;
  const a = gr.last as GameAction & { cardInstanceId?: string; targetServerId?: string };
  if (before.activePlayer === 'corp' && before.turnNumber === turn) console.log(`  corp: ${a.type}${a.targetServerId ? ' ' + a.targetServerId : ''}`);
  if (before.activePlayer === 'runner' && !before.activeRun && gr.state.activeRun) console.log(`  run on ${gr.state.activeRun.server}`);
  if (before.activePlayer === 'corp' && gr.state.activePlayer === 'runner') {
    const r1 = gr.state.corp.servers['remote-1'];
    console.log(`  Runner turn starts: remote-1 ice ${r1?.ice.map(i => cardDef(i).title + (i.isRezzed ? '' : '(u)')).join(' > ')}, root ${r1?.root.map(c => cardDef(c).title).join(', ')}; Corp $${gr.state.corp.credits}`);
  }
  if (before.activePlayer === 'runner' || (a.player === 'runner')) {
    const card = a.cardInstanceId ? [...before.runner.grip, ...before.runner.rig.programs, ...before.runner.rig.hardware, ...before.runner.rig.resources].find(c => c.instanceId === a.cardInstanceId) : undefined;
    console.log(`T${before.turnNumber} ${before.activePlayer} c${before.runner.clicks} $${before.runner.credits} grip ${before.runner.grip.length}: ${a.type}${card ? ' ' + cardDef(card).title : ''}${a.targetServerId ? ' ' + a.targetServerId : ''}`);
  }
}
const sam = gr.state.runner.scoreArea.some(c => c.instanceId === 'inst-21');
console.log(`end T${gr.state.turnNumber}: Send a Message stolen ${sam}; Runner score area ${gr.state.runner.scoreArea.map(c => cardDef(c).title).join(", ") || "-"}`);
