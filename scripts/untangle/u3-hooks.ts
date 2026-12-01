/**
 * Untangle U3-del (brief u3-quiet-overrides-deleted.md rev 1 item 5, bar 1): the deciding Corp's soft overrides, each
 * reported where it changed the click (`globalThis.__lkFire(counted, kind, played, replaced)`; unset: a no-op, no value
 * changed). Applied by scripts/runner-rework/core-lockstep.ts with FIRES=1, after its own hooks, to every tree. Each patch
 * has two exclusive forms (core-hooks.ts applyPatches: exactly one matches): the tree with the override, and the tree
 * after its deletion commit (nothing to record there).
 *   money  moneyPick's answer against the pick it replaced (the look-ahead's, else the order's first)
 *   tag    plan.tagFirst's trash against the pick it replaced
 *   veto   the post-pick veto's credit against the pick lineAsk was handed (no held-line step, not an asset line)
 * And the Corp planner's path at a decision (`globalThis.__lkPlan(kind, candidates)`: memHit, few, or ran with the
 * intake it played out), so a changed step says whether the base's pick was weighed by the branch's look-ahead (rev 1
 * item 4's causes: plan memory, too few candidates, the intake).
 */
import type { Patch } from '../runner-rework/core-hooks';

const F = '(globalThis as any).__lkFire';
const P = '(globalThis as any).__lkPlan';
const AFTER_TAG = `: legal.find(a => a.type === 'END_TURN') ?? legal[0]);\n    return chosen;`;

export const U3_HOOKS: Patch[] = [
  [
    'ai/corp/core.ts',
    // the third and fourth forms: after commit 2 (tagFirst deleted) the pick is no longer reassigned; the fourth is the tip,
    // commit 1 reverted (moneyPick kept as an L-48 debt)
    [
      '    let chosen = lineFirst ?? money ?? planned ??',
      '    let chosen = lineFirst ?? planned ??',
      '    const chosen = lineFirst ?? planned ??',
      '    const chosen = lineFirst ?? money ?? planned ??',
    ],
    [
      `    ${F}?.(ctx.counted, 'money', money, planned ?? ranked[0]?.action);\n    let chosen = lineFirst ?? money ?? planned ??`,
      '    let chosen = lineFirst ?? planned ??',
      '    const chosen = lineFirst ?? planned ??',
      `    ${F}?.(ctx.counted, 'money', money, planned ?? ranked[0]?.action);\n    const chosen = lineFirst ?? money ?? planned ??`,
    ],
  ],
  [
    'ai/corp/core.ts',
    ['ranked[0].tagFirst) chosen = ranked[0].action;', AFTER_TAG],
    [`ranked[0].tagFirst) chosen = (${F}?.(ctx.counted, 'tag', ranked[0].action, chosen), ranked[0].action);`, AFTER_TAG],
  ],
  [
    'ai/corp/core.ts',
    '  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));',
    `  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));\n  ${F}?.(ctx.counted, 'veto', !two.later && !two.lineFirst && two.held?.line.kind !== 'asset' ? two.action : null, two.chosen);`,
  ],
  ['ai/turnPlanner.ts', '    memory.line.shift();', `    if (side === 'corp') ${P}?.('memHit', []);\n    memory.line.shift();`],
  [
    'ai/turnPlanner.ts',
    '  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;',
    `  if (side === 'corp') ${P}?.(candidates.length <= 1 || clicksOf(state, side) <= 0 ? 'few' : 'ran', candidates.map(c => c.action));\n  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;`,
  ],
];
