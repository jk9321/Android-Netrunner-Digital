/**
 * R-D 2e due diligence (brief runner-rework/briefs/rd-2e-stoppers.md): plays a dumped board ({state, memory} or a bare
 * state) on this tree's AI (both sides Normal) for TURNS turns, logging each Runner action with its clicks and credits,
 * the walk's worth of SERVER (serverValue) at each Runner main decision, and every log line of a run's end.
 *   BOARD=f-leo-125-T5.json SERVER=remote-4 TURNS=2 npx vite-node scripts/runner-rework/rd2e/replay-stoppers.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { activePrompt, type GameState } from '../../../src/core';
import { migrateState } from '../../../src/core/migrateState';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { serverValue } from '../../../src/ai/breachWorth';
import { inDecision } from '../../../src/ai/handValues';

const raw = JSON.parse(readFileSync(process.env.BOARD!, 'utf8'));
const board: GameState = migrateState(raw.state ?? raw);
const SERVER = process.env.SERVER ?? 'remote-1';
const TURNS = Number(process.env.TURNS ?? 1);
const agents: any = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
if (raw.memory) agents.runner.memory = new Map(raw.memory);
const g = new GameRunner(board, agents);
const last = board.turnNumber + TURNS - 1;
const f = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : String(x));
let seen = board.log.length;
for (let k = 0; k < 4000 && g.state.turnNumber <= last && !g.state.winner; k++) {
  const s = g.state;
  if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.runner.clicks > 0 && (s.priority?.holder ?? 'runner') === 'runner') {
    const v = inDecision(s, 'runner', () => serverValue(s, SERVER, 0, agents.runner.memory));
    console.log(`T${s.turnNumber} runner main: clicks ${s.runner.clicks} credits ${s.runner.credits}; walk worth of ${SERVER} ${f(v)}`);
  }
  g.step();
  for (const l of g.state.log.slice(seen)) {
    const m = l.message;
    if (/run|LEO|trash|end|Anoetic|Void|stole|Accessing|click/i.test(m) && g.state.turnNumber <= last) console.log(`  T${g.state.turnNumber} ${m}`);
  }
  seen = g.state.log.length;
}
