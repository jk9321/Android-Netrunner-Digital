import { pricing } from '../pricing';

/**
 * R-C1 W2 commit 0 (brief rc1-w2-readers-move.md, C1 and Rev 1 S5; plan Part P3a): the caller-kind table and its one
 * dispatch. Which Runner is deciding rides in the decision's pricing frame (pricing.ts `caller`), set by the agent
 * (runnerAI.ts HeuristicRunnerAI, from its constructor's `caller`): scoped, never a global.
 *   deciding  the Runner playing the game (index.ts createAgent; the Hard Runner's base, search.ts SearchAI)
 *   rollout   the deciding Runner's planner rollouts (runnerAI.ts plan); the Hard Runner's search playouts (search.ts heuristicFor)
 *   reply     the Runner inside the Corp's look-ahead (runnerReply.ts runnerReply's samples; the oracle playout); the Hard
 *             Corp's search playouts (search.ts heuristicFor, a Corp searching)
 * A rollout inherits its parent's kind when the parent is a reply (a rollout under a reply is a reply: the oracle
 * playout's planner), and with it the parent's position in the sample.
 *
 * `first`: the reply's ranking index (Rev 1 M6: rankMainActions calls made from runner/core.ts runnerDecide, counted per
 * sample by the sample's own agent): true at the sample's first ranking and in the run that ranking starts (its in-run
 * decisions and prompts, a run event's server prompt), false from the second ranking on. Read only for a reply.
 *
 * The table: per caller kind, the steps at which it does NOT read the walk (it takes the fenced path, tracker R-140).
 * Empty in commit 0 (play identical). From W2 commit 2 the reply row is Jeff's B in its B+ reading (ruling 11-29 13:11Z,
 * the brief's C2): a reply sample's first ranking and the run it starts read the walk; its later rankings and runs take
 * the fenced path (tracker R-140). Bar 7's arms (A, B, C) are made by a measurement script patching the reply row's
 * text; no switch in src (the brief, bar 7).
 */
export type CallerKind = 'deciding' | 'rollout' | 'reply';

/** The steps a caller row names: a ranking's run decisions, and a run's in-run decisions, at the sample's first or later. */
export type CallerStep = 'firstRanking' | 'firstRun' | 'laterRanking' | 'laterRun';

export interface Caller {
  readonly kind: CallerKind;
  readonly first: boolean;
}

export const callerRows: Readonly<Record<CallerKind, readonly CallerStep[]>> = Object.freeze({
  deciding: [],
  rollout: [],
  reply: ['laterRanking', 'laterRun'],
});

/** One frozen object per (kind, first), so a decision of the same kind makes no new pricing frame (pricing.ts framed). */
const CALLERS: Record<CallerKind, [Caller, Caller]> = {
  deciding: [Object.freeze({ kind: 'deciding', first: false }), Object.freeze({ kind: 'deciding', first: true })],
  rollout: [Object.freeze({ kind: 'rollout', first: false }), Object.freeze({ kind: 'rollout', first: true })],
  reply: [Object.freeze({ kind: 'reply', first: false }), Object.freeze({ kind: 'reply', first: true })],
};
const callerOf = (kind: CallerKind, first: boolean): Caller => CALLERS[kind][first ? 1 : 0];

/**
 * The caller a Runner agent of `kind` decides as (runnerAI.ts asCaller puts it in the frame): its own kind and position,
 * or, for a rollout or deciding agent inside a reply's frame, the reply's caller unchanged (it inherits).
 */
export function callerFor(kind: CallerKind, first: boolean): Caller {
  const outer = pricing().caller;
  return kind !== 'reply' && outer?.kind === 'reply' ? outer : callerOf(kind, first);
}

/**
 * R-C1 W2 (Rev 1 S6): per caller kind, how many of the ranking's best the server-order bound keeps exact (runner/read.ts
 * rankRuns): the deciding Runner's look-ahead reads its first PLANNER.candidates (turnPlanner.ts planTurn) and the Hard
 * Runner's search its first 4 (search.ts DEFAULTS), so 4; a rollout and a reply play their ranking's first, so 1. A run
 * pruned below the k-th gets a finite mark (its ceiling), so planTurn's plan-follow check still finds it rated. Goes, or
 * is switched off, when a learned value replaces the hand-built ceiling (Rev 1 M12).
 */
export const boundRows: Readonly<Record<CallerKind, number>> = Object.freeze({ deciding: 4, rollout: 1, reply: 1 });

/** The bound's k for the decision in force (outside any Runner agent's frame: the deciding one's). */
export function boundK(): number {
  return boundRows[pricing().caller?.kind ?? 'deciding'];
}

/**
 * The dispatch (with callerFor, the one reader of the frame's `caller`, tests/codeHealth.test.ts): whether the decision in force reads the
 * walk at `at` (a ranking's run decisions, or a run's in-run decisions). Outside any Runner agent's frame (a test or a
 * script asking a reader directly) the Runner is the deciding one.
 */
export function walkReads(at: 'ranking' | 'run'): boolean {
  const c = pricing().caller;
  if (!c) return true;
  const step: CallerStep = `${c.first ? 'first' : 'later'}${at === 'ranking' ? 'Ranking' : 'Run'}`;
  return !callerRows[c.kind].includes(step);
}
