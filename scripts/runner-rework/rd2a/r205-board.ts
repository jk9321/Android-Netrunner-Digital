/**
 * R-D 2a due diligence, R-205 (known HQ / R&D agenda priced with no steal tax). A built board: Magistrate Revontulet
 * rezzed (every steal costs 3 credits more, its stealCost), Offworld Office alone in HQ (or on top of R&D, ZONE=rd), the
 * Runner on 2 credits and no rig. The Runner runs once by hand, accesses the agenda, cannot pay, leaves it (rule
 * 1.16.10a: an additional cost it can't pay means no steal); then the AI is asked its next action and serverValue.
 *   ZONE=hq npx vite-node scripts/runner-rework/rd2a/r205-board.ts
 */
import { GameState, actingSide, activePrompt, createCardInstance, executeAction, getLegalActions } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { serverValue } from '../../../src/ai/breachWorth';
import { newGame, startRunnerTurn, installCorpForTest } from '../../../tests/helpers';

const ZONE = process.env.ZONE ?? 'hq';
const CREDITS = Number(process.env.CREDITS ?? 2);
const OFFWORLD = '30067';
const MAGISTRATE = '36048';
let s: GameState = newGame(5);
s.stops = { corp: 'ai', runner: 'ai' };
startRunnerTurn(s);
s.turnNumber = 7;
s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
s.runner.credits = CREDITS;
s.runner.clicks = 4;
installCorpForTest(s, MAGISTRATE, 'remote-1', true);
const agenda = createCardInstance(s, OFFWORLD);
if (ZONE === 'hq') {
  s.corp.rd.push(...s.corp.hq);
  s.corp.hq = [agenda];
} else s.corp.rd.unshift(agenda);
const runner = createAgent('runner', 'normal');
const mem = () => (runner as unknown as { memory: Map<string, unknown> }).memory;
const say = (what: string) => console.log(`${what}: cr ${s.runner.credits} cl ${s.runner.clicks} serverValue(${ZONE}) ${serverValue(s, ZONE, 0, mem() as never).toFixed(3)}`);
say('before the run (agenda unseen)');
console.log(`  AI pick: ${JSON.stringify(runner.chooseAction(structuredClone(s)))}`);
s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: ZONE });
for (let i = 0; i < 60 && s.activeRun; i++) {
  const p = activePrompt(s);
  const side = actingSide(s)!;
  const legal = getLegalActions(s, side);
  const a = p ? legal.find(x => x.type === 'RESOLVE_PROMPT')! : legal.find(x => (x.type === 'PASS' && !(x as { restOfRun?: boolean }).restOfRun) || x.type === 'CONTINUE_RUN')!;
  if (p) console.log(`  prompt ${p.kind} ${'message' in p ? (p as { message?: string }).message : ''} -> ${JSON.stringify((a as { choice?: unknown }).choice)}`);
  s = executeAction(s, a);
}
runner.chooseAction(structuredClone(s)); // the agent's remember() runs at its decision
const where = ZONE === 'hq' ? s.corp.hq : s.corp.rd.slice(0, 1);
console.log(`  after: agenda still in ${ZONE}: ${where.some(c => c.instanceId === agenda.instanceId)}, runnerKnows ${JSON.stringify(where.find(c => c.instanceId === agenda.instanceId))}, Runner score ${s.runner.score}`);
say('after the run (agenda known, 3 credits short)');
for (let k = 0; k < 3; k++) {
  const a = runner.chooseAction(structuredClone(s));
  console.log(`  AI pick ${k + 1}: ${JSON.stringify(a)}`);
  if (a.type !== 'INITIATE_RUN') break;
  s = executeAction(s, a);
  for (let i = 0; i < 60 && s.activeRun; i++) {
    const p = activePrompt(s);
    const side = actingSide(s)!;
    const act = side === 'runner' && p ? runner.chooseAction(structuredClone(s)) : getLegalActions(s, side).find(x => (x.type === 'PASS' && !(x as { restOfRun?: boolean }).restOfRun) || x.type === 'CONTINUE_RUN' || x.type === 'RESOLVE_PROMPT')!;
    s = executeAction(s, act);
  }
  say(`  after run ${k + 2}`);
}
if (process.env.DEBUG) {
  const { rdOddsMarks } = await import('../../../src/core/engine/rdKnowledge');
  console.log(`  rdOddsMarks ${JSON.stringify(rdOddsMarks(s))}`);
  const ranked = (runner as unknown as { rankMainActions(s: GameState): { action: unknown; score: number }[] }).rankMainActions(structuredClone(s));
  for (const r of ranked.slice(0, 8)) console.log(`  rank ${r.score.toFixed(3)} ${JSON.stringify(r.action)}`);
}
