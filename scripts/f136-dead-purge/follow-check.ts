/**
 * F136 phase B bar (ruling rev 2 item 5): every step the FOLLOW lockstep (scripts/runner-rework/core-lockstep.ts, FOLLOW=1
 * CORP=1, branch against base) lists as changed must be a Corp decision where a dead purge was in the planner's intake.
 * The lockstep's trees are separate module graphs, so it cannot read the branch's tallies; this replays each deal that
 * has a change on this checkout's tree (the branch) the lockstep's way: the same deal record, the same cache clears per
 * deal (facts-trees.ts clear), one GameRunner step per lockstep step, and at a changed step with different picks the
 * branch's board takes base's pick after its own decision (as FOLLOW does). At every changed step it reads the branch
 * Corp's own tally planner.passIn (raised only when plannerIntake replaced a dead purge in its intake: corpAI.ts passFor).
 * A changed step without it is `carried` when an earlier step of the same Corp turn was on a dead-purge intake (the
 * agent's memory from that decision, its plan line, plays the turn's later clicks; FOLLOW puts base's board back but not
 * the agent's memory),
 * and fails the bar otherwise. Self-check: at each changed step with picks, the replay's own pick must be
 * the branch pick the lockstep printed (else the replay is not the lockstep's game, and the line says so).
 *
 *   npx vite-node scripts/f136-dead-purge/follow-check.ts -- <dir holding the lockstep shard outputs (*.txt, any depth)>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState, executeAction } from '../../src/core';
import type { GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import * as hv from '../../src/ai/handValues';
import * as ev from '../../src/ai/effectValues';
import * as vm from '../../src/ai/valueModel';
import * as iv from '../../src/ai/iceValues';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';

const dir = process.argv.slice(2).filter(a => a !== '--')[0];
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const deals: any[] = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const x = JSON.parse(line);
      if (x.kind === 'deal') deals.push(x);
    } catch {
      /* a cut line */
    }
  }
const records = (name: string, file: string) => JSON.parse(readFileSync(process.env[name] ?? file, 'utf8')) as any[];
const pools: Record<string, any[]> = { batch: records('RECORDS_BATCH', 'scripts/runner-rework/facts-deals-45444888753.json'), nrdb: records('RECORDS_NRDB', 'scripts/runner-rework/facts-deals-45458221138.json') };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const key = (a: unknown) => (a === undefined ? 'undefined' : JSON.stringify(a));
const clear = () => {
  hv.clearHandCaches();
  (ev as any).clearDamageThreats?.();
  (vm as any).clearBuildTargets?.();
  (iv as any).clearDeckShares?.();
  (vm as any).valueLoops?.clear();
};

const d = installDiagnostics();
let changedSteps = 0;
let withPass = 0;
let mismatched = 0;
let carried = 0;
const bad: string[] = [];
const withChanges = deals.filter(x => x.changed?.length);
console.log(`lockstep deals ${deals.length}, with a change ${withChanges.length}, first differences (diff) ${deals.filter(x => x.diff).length}`);
for (const x of deals.filter(x => x.diff)) console.log(`  diff ${x.pool}:${x.seed} step ${x.diff.step} T${x.diff.T} ${x.diff.side} ${x.diff.kind} branch ${key(x.diff.branchCols)} control ${key(x.diff.controlCols)}`);
for (const x of withChanges) {
  const rec = pools[x.pool]?.find(r => r.seed === x.seed);
  if (!rec) {
    console.log(`  ${x.pool}:${x.seed}: no deal record`);
    continue;
  }
  const at = new Map<number, any>(x.changed.map((c: any) => [c.step, c]));
  const last = Math.max(...at.keys());
  const corp = DECK_POOL.find(z => z.side === 'corp' && z.name === rec.corpDeck)!;
  const runner = DECK_POOL.find(z => z.side === 'runner' && z.name === rec.runnerDeck)!;
  clear();
  let passTurn = -1;
  const g: any = new GameRunner(createInitialGameState(deckGameSetup(rec.seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let i = 0; i <= last; i++) {
    const prev: GameState = g.state;
    const passIn = d.planner.passIn;
    if (!g.step()) break;
    const c = at.get(i);
    if (!c) continue;
    changedSteps++;
    const pass = d.planner.passIn > passIn;
    if (pass) withPass++;
    if (pass) passTurn = prev.turnNumber;
    const carry = !pass && c.side === 'corp' && passTurn === prev.turnNumber;
    if (carry) carried++;
    let note = '';
    if (c.picks) {
      if (key(g.last).slice(0, 160) !== c.picks.branch) {
        mismatched++;
        note = ` REPLAY MISMATCH (replay ${key(g.last).slice(0, 80)})`;
      }
      let base: any = null;
      try {
        base = JSON.parse(c.picks.base);
      } catch {
        note += ' (base pick cut at 160 characters: replay stops here)';
      }
      if (!base) {
        bad.push(`${x.pool}:${x.seed} step ${i}${note}`);
        break;
      }
      g.state = executeAction(prev, base);
      g.last = base;
    }
    const line = `${x.pool}:${x.seed} step ${i} T${c.T} ${c.side} ${c.kind} cols ${c.cols.join(',')}${c.picks ? ` base ${c.picks.base.slice(0, 60)} branch ${c.picks.branch.slice(0, 60)}` : ''}${note}`;
    if ((!pass && !carry) || note) bad.push(line);
    else console.log(`  ${pass ? 'ok   ' : 'carry'} ${line}`);
  }
}
console.log(`\nchanged steps ${changedSteps}: on a dead-purge intake ${withPass}, later in the same Corp turn (carried) ${carried}, elsewhere ${changedSteps - withPass - carried}; replay mismatches ${mismatched}`);
for (const b of bad) console.log(`  FAIL ${b}`);
