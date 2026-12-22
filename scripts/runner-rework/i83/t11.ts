/**
 * I83 bar 1 (brief rev 1, red team finding 1): top-down trace of report-83 T11 start (move 200), where the pick is
 * "run HQ" with HQ's run value below R&D's. Prints the ranking (rankMainActions, the agent's own view), the planner's
 * pick, and the pick with the planner off.
 *   AT=200 npx vite-node scripts/runner-rework/i83/t11.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { HeuristicRunnerAI } from '../../../src/ai/runnerAI';
import { serverValue } from '../../../src/ai/breachWorth';
import { withDiagnostics } from '../../../src/ai/diagnostics';

const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-83.json', 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
const at = Number(process.env.AT ?? 200);
(report.moves as GameAction[]).slice(0, at).forEach(m => (s = executeAction(s, m)));
const show = (a: GameAction) => JSON.stringify(a).replace(/"player":"runner",?/, '');
console.log(`T${s.turnNumber} clicks ${s.runner.clicks} credits ${s.runner.credits} HQ ${s.corp.hq.length} played ${show(report.moves[at])}`);
for (const id of ['hq', 'rd', 'archives', ...Object.keys(s.corp.servers).filter(k => k.startsWith('remote'))]) console.log(`serverValue ${id}: ${serverValue(s, id).toFixed(3)}`);
const agent = createAgent('runner', 'normal') as HeuristicRunnerAI;
const ranked = agent.rankMainActions(s);
for (const r of ranked.slice(0, 8)) console.log(`rank ${r.score.toFixed(3)} ${show(r.action)}`);
withDiagnostics(d => {
  d.onCandidates = (side, values, actions) => {
    if (side === 'runner') actions.forEach((a, i) => console.log(`  planner ${values[i].toFixed(3)} ${show(a)}`));
  };
  let n = 0;
  d.onReplySamples = values => console.log(`  reply samples ${++n}: ${values.map(v => v.toFixed(2)).join(' ')}`);
  const a = createAgent('runner', 'normal');
  console.log(`pick (planner on): ${show(a.chooseAction(s))}`);
  const line = (a as unknown as { planMemory: { line: { action: GameAction }[] } }).planMemory.line;
  console.log(`  its line after: ${line.map(l => show(l.action)).join(' ; ')}`);
});
console.log(`pick (planner off): ${show(new HeuristicRunnerAI({ planner: false }).chooseAction(s))}`);
if (process.env.VIEW) {
  const { runnerDecisionView } = await import('../../../src/ai/turnPlanner');
  const { cardDef } = await import('../../../src/core');
  const v = runnerDecisionView(s, new Map());
  console.log('real HQ:', s.corp.hq.map(c => cardDef(c).title).join(', '));
  console.log('view HQ:', v.corp.hq.map(c => cardDef(c).title).join(', '));
  console.log('list:', (s.corp.knownToRunner ?? []).map(e => `${e.code}:${JSON.stringify(e.lost ?? {})}`).join(' '));
}
if (process.env.RIG) {
  const { cardDef } = await import('../../../src/core');
  for (const c of [s.runner.identity, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, ...s.runner.grip]) console.log(`${cardDef(c).title}: ${cardDef(c).stripped_text}`);
}
if (process.env.PLAY) {
  // The rest of the Runner's turn as the agent plays it (the Corp's few answers in it by the Corp AI, standing in for Jeff)
  const { GameRunner } = await import('../../../src/ai/playout');
  const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const turn = s.turnNumber;
  for (let i = 0; i < 200 && g.state.turnNumber === turn && g.state.activePlayer === 'runner'; i++) {
    const before = g.state;
    if (!g.step()) break;
    const a = g.last as GameAction & { player?: string };
    if (a?.player === 'runner' && a.type !== 'PASS') console.log(`  T${turn} ${before.runner.clicks}c ${before.runner.credits}cr: ${show(a)}`);
  }
}
if (process.env.OUTCOME) {
  // The planner prices a run by runOutcome (runner/read.ts), not by serverValue: its worth's parts, per server, on the
  // deciding Runner's own view (the planner's root)
  const { runOutcome } = await import('../../../src/ai/runner/read');
  const { runLine } = await import('../../../src/ai/runner/runLine');
  const { runnerDecisionView } = await import('../../../src/ai/turnPlanner');
  const { inDecision } = await import('../../../src/ai/handValues');
  inDecision(s, 'runner', () => {
    const v = runnerDecisionView(s, new Map());
    for (const id of ['hq', 'archives', 'rd']) {
      const a = runLine(v, id, { wary: true });
      const o = runOutcome(v, id, { wary: true });
      console.log(`runOutcome ${id}: ${o ? o.worth.toFixed(3) : 'null'}; line worth ${Number(a.worth).toFixed(3)} refused ${a.refused} parts ${JSON.stringify(a.parts)}`);
    }
  });
}
