/**
 * R-D 2e build probe: on a dumped board, the Runner's line on SERVER (worth, end, stop, parts), the playout's runOutcome
 * and the line on the after-board (the rerun), in the deciding Runner's frame.
 *   BOARD=f-leo-125-T5.json SERVER=remote-4 npx vite-node scripts/runner-rework/rd2e/probe-bait.ts
 */
import { readFileSync } from 'node:fs';
import type { GameState } from '../../../src/core';
import { migrateState } from '../../../src/core/migrateState';
import '../../../src/ai';
import { inDecision } from '../../../src/ai/handValues';
import { runLine } from '../../../src/ai/runner/runLine';
import { runOutcome } from '../../../src/ai/runner/read';
import { asSide } from '../../../src/ai/pricing';

const raw = JSON.parse(readFileSync(process.env.BOARD!, 'utf8'));
const s: GameState = migrateState(raw.state ?? raw);
const SERVER = process.env.SERVER ?? 'remote-1';
const f = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : String(x));
inDecision(s, 'runner', () =>
  asSide('runner', () => {
    const a = runLine(s, SERVER);
    console.log(`line: worth ${f(a.worth)} reaches ${a.reaches} end ${a.end?.kind} stop ${a.end?.stop} stoppers ${JSON.stringify(a.stoppers)}`);
    console.log(`  steps ${a.line.map(x => JSON.stringify(x)).join(' ')}`);
    console.log(`  parts ${JSON.stringify(a.parts)}`);
    const o = runOutcome(s, SERVER);
    if (!o) return console.log('no outcome');
    console.log(`outcome worth ${f(o.worth)} stopped ${o.stopped} clicks after ${o.after.runner.clicks} flags ${JSON.stringify(o.after.turnFlags)}`);
    const b = runLine(o.after, SERVER);
    console.log(`rerun: worth ${f(b.worth)} reaches ${b.reaches} end ${b.end?.kind} parts ${JSON.stringify(b.parts)}`);
    const o2 = runOutcome(o.after, SERVER);
    console.log(`rerun outcome worth ${o2 ? f(o2.worth) : 'null'}`);
  }),
);
