import { pricing } from '../pricing';

/**
 * R-C1 W2 commit 0 (brief rc1-w2-readers-move.md, C1 and Rev 1 S5; plan Part P3a): the caller kind. Which Runner is
 * deciding rides in the decision's pricing frame (pricing.ts `caller`), set by the agent (runnerAI.ts HeuristicRunnerAI,
 * from its constructor's `caller`): scoped, never a global.
 *   deciding  the Runner playing the game (index.ts createAgent; the Hard Runner's base, search.ts SearchAI)
 *   rollout   the deciding Runner's planner rollouts (runnerAI.ts plan); the Hard Runner's search playouts (search.ts heuristicFor)
 *   reply     the Runner inside the Corp's look-ahead (runnerReply.ts runnerReply's samples; the oracle playout); the Hard
 *             Corp's search playouts (search.ts heuristicFor, a Corp searching)
 * A rollout inherits its parent's kind when the parent is a reply (a rollout under a reply is a reply: the oracle
 * playout's planner).
 *
 * Untangle U1c (brief u1c-reply-reads-walk.md): commit 1 emptied the reply row of the caller table (every Runner reads the
 * walk at every step: one Runner in the reply), and commit 2 deleted the table, its dispatch (walkReads), the reply's
 * ranking index (`first`, the agent's `rankings`) and the fenced path (tracker R-140). The kind stays for commit 3 (the
 * reply's held line, reply-only); if commit 3 is reverted, the kind goes in the same revert (rev 1 item 6).
 */
export type CallerKind = 'deciding' | 'rollout' | 'reply';

export interface Caller {
  readonly kind: CallerKind;
}

/** One frozen object per kind, so a decision of the same kind makes no new pricing frame (pricing.ts framed). */
const CALLERS: Record<CallerKind, Caller> = {
  deciding: Object.freeze({ kind: 'deciding' }),
  rollout: Object.freeze({ kind: 'rollout' }),
  reply: Object.freeze({ kind: 'reply' }),
};

/**
 * The caller a Runner agent of `kind` decides as (runnerAI.ts asCaller puts it in the frame): its own kind, or, for a
 * rollout or deciding agent inside a reply's frame, the reply's caller unchanged (it inherits).
 */
export function callerFor(kind: CallerKind): Caller {
  const outer = pricing().caller;
  return kind !== 'reply' && outer?.kind === 'reply' ? outer : CALLERS[kind];
}
