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
 * Empty in commit 0 (play identical). W2 commit 2 to untangle U1c: the reply row was Jeff's B in its B+ reading (its later
 * rankings and runs on the fenced path, tracker R-140). Untangle U1c commit 1 (brief u1c-reply-reads-walk.md, arm C): every
 * row is empty, so every Runner reads the walk at every step (one Runner in the reply); U1c commit 2 deletes the dispatch
 * and the fenced path.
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
  reply: [],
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
