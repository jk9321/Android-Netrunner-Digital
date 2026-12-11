import { afterEach, expect } from 'vitest';
import { askedFreeze } from '../src/ai/valueModel';
import { frameChecks } from '../src/ai/pricing';
import { chainStats, installChainAudit, runTermStats, swallowed } from '../src/ai/stepCounts';
import { dealTripwire, handUpkeepCheck } from '../src/core/engine/helpers';
import { keptCounts } from '../src/core/engine/gameEngine';
import { appendFileSync } from 'node:fs';

/**
 * Lets the worker read messages between tests. The AI tests run for minutes
 * without awaiting anything, so vitest's progress messages sit unanswered
 * and its 60 s RPC timeout fires ("Timeout calling onTaskUpdate") on slow CI
 * runners, failing the run though every test passed. setImmediate runs after
 * pending I/O; it is captured here because some tests fake timers.
 */
const realSetImmediate = globalThis.setImmediate;
afterEach(() => new Promise<void>(resolve => realSetImmediate(() => resolve())));

/**
 * Quiet mode (scripts/quiet.mjs test) lists the passed tests that made no expect() call, so a
 * check that silently stopped checking shows up. Off unless QUIET_NO_ASSERT_FILE is set.
 */
const noAssertFile = process.env.QUIET_NO_ASSERT_FILE;
if (noAssertFile) {
  afterEach(ctx => {
    if (ctx.task.result?.state === 'fail' || expect.getState().assertionCalls > 0) return;
    appendFileSync(noAssertFile, `${ctx.task.file?.name ?? '?'} > ${ctx.task.name}\n`);
  });
}

/** F3 (brief-build rev 1): an asked state is read only; every state with a by-position value entry is frozen in the tests. */
askedFreeze.on = true;

/** B1b (brief rev 1 item 3): a pricing frame is never written; in the tests a write to a frame, its known record, leaves, anchor or a Set it holds throws. R-109: the Runner's deal keeps its tripwire too (a slot with no code throws, no fallback). */
frameChecks.on = true;

/** Speed pass lever A: the chain and run term counts are diagnostics, off in play; the tests read them, so they count here. */
chainStats.on = true;
runTermStats.on = true;
/** Lever G red team ruling 1: no AI catch may swallow a throw other than the engine's IllegalActionError (asserted below). */
swallowed.on = true;

/** The install chain settle's gate: every run term ask whose settle stood an install chain is answered with the full settle too; they must agree (asserted below). */
installChainAudit.on = true;

/** R-105 (brief rev 1 rulings 1, 2 and 4): every upkeep skip is checked against the walk in the tests; a difference is recorded and throws. */
handUpkeepCheck.on = true;

/**
 * B4c part 4: no deal of the Runner's guess may find a slot with no code (dealTripwire). The safety-net tests that make
 * one on purpose clear the list (tests/rdDrawnMark.test.ts, "R-109's safety net").
 */
afterEach(() => {
  const failures = dealTripwire.failures.splice(0);
  expect(failures).toEqual([]);
  expect(swallowed.failures.splice(0), 'a throw an AI catch swallowed (src/ai/stepCounts.ts swallowed)').toEqual([]);
  expect(installChainAudit.diffs.splice(0), 'a run term ask the install chain settle answered otherwise than the full settle (src/ai/stepCounts.ts installChainAudit)').toEqual([]);
});

/** L-37: a legality check's board handed to the move is checked against a fresh build (gameEngine.ts keptCounts). */
keptCounts.audit = process.env.KEPT_AUDIT !== '0';
