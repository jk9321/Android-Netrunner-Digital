import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { REPLY, STAGE0, type ReplyBudget, decisionBudget, stage0Budget, topBudget } from '../src/ai/runnerReply';
import { type PlannerAI, replyRounds } from '../src/ai/turnPlanner';
import { applyReplyEnv } from '../scripts/reply-env';

/**
 * Tree search stage 0, commit 1 (netrunner-ai/tree-search/stage0-brief.md, item 1): the work-target budget. Phase 1 is
 * today's budget unchanged, its meter reading W0; phase 2 levels the lines one sample at a time up to mult x W0; the cap
 * scales with mult; at mult 1 the decision's budget is today's. Branch ai-tree-stage0 only (never merges).
 */

const saved = { ...STAGE0, top: REPLY.top, samples: REPLY.samples };
afterEach(() => {
  Object.assign(STAGE0, { mult: saved.mult, arm: saved.arm });
  REPLY.top = saved.top;
  REPLY.samples = saved.samples;
});

/** Plays a decision of `n` lines through replyRounds with `budget`; the meter is the samples played (1 unit each) plus `fixed`. */
function decide(budget: ReplyBudget, n: number, fixed = 0) {
  let played = 0;
  const order = new Map<GameState, number>();
  const ai: PlannerAI = {
    rank: () => [],
    answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
    // Sample 0's value rises with the line's order, so the last 3 lines are today's top 3
    reply: (st, _leaf, call) => {
      const i = order.get(st)!;
      const { from, count } = call!.range!;
      played += count;
      return { mean: 0, values: Array.from({ length: count }, (_, k) => (from + k === 0 ? i : 0)), work: count };
    },
  };
  const r = replyRounds(ai, budget, () => fixed + played);
  for (let i = 0; i < n; i++) {
    const st = { turnNumber: i } as GameState;
    order.set(st, i);
    r.add(st, () => 0);
  }
  const lines = r.close();
  return { lines, played, capped: r.capped, pickable: budget.pickable?.(lines) ?? null };
}

describe('stage 0 work-target budget', () => {
  it('mult 1: the decision budget is today\'s (top 3 + 3), the same object kind and the same samples', () => {
    expect(STAGE0.mult).toBe(1);
    const today = decide(topBudget(3, 3), 6);
    const built = decide(decisionBudget(), 6);
    expect(built.lines.map(l => l.n)).toEqual(today.lines.map(l => l.n));
    expect(built.lines.map(l => l.n)).toEqual([1, 1, 1, 4, 4, 4]);
    expect(built.pickable).toEqual([5, 4, 3]);
  });

  it('phase 1 is today\'s schedule; phase 2 levels the lowest lines first up to mult x W0, and every levelled line is pickable', () => {
    // 6 lines, top 3 + 3: phase 1 plays 6 + 9 = 15 samples; with 5 units of line playouts W0 = 20, target at 2x = 40
    const r = decide(stage0Budget(topBudget(3, 3), 2), 6, 5);
    expect(r.played).toBe(35);
    // 20 more samples: 9 bring the three low lines to 4, then 11 sample-major: 1 more round of 6 and 5 of the next
    expect(r.lines.map(l => l.n)).toEqual([6, 6, 6, 6, 6, 5]);
    expect(r.capped).toBe(false);
    // Every line reached phase 1's top level (4)
    expect(r.pickable).toEqual([0, 1, 2, 3, 4, 5]);
    // Sample-major from each line's next deal: the values are line order at sample 0, 0 after
    expect(r.lines.every(l => l.values.length === l.n)).toBe(true);
  });

  it('a target reached before the low lines are levelled keeps today\'s pickable top (lines below phase 1\'s level are out)', () => {
    // W0 = 15 (no fixed work), 1.2x = 18: 3 phase 2 samples, on lines 0, 1, 2 (each to 2)
    const r = decide(stage0Budget(topBudget(3, 3), 1.2), 6);
    expect(r.lines.map(l => l.n)).toEqual([2, 2, 2, 4, 4, 4]);
    expect(r.pickable).toEqual([3, 4, 5]);
  });

  it('the cap is today\'s scaled by mult; a phase 1 the cap stops keeps today\'s pickable rule', () => {
    const b = stage0Budget(topBudget(3, 3), 4, 100);
    expect(b.over!(399)).toBe(false);
    expect(b.over!(400)).toBe(true);
    // Capped at 3 units in phase 1 (a cap of 1 x 3): the decision is capped and today's rule (a line with no sample: all) holds
    const r = decide(stage0Budget(topBudget(3, 3), 3, 1), 6);
    expect(r.capped).toBe(true);
    expect(r.pickable).toBeNull();
  });

  it('the batch switches set STAGE0 (scripts/reply-env.ts) and refuse what this tree has not built', () => {
    expect(applyReplyEnv({ STAGE0_MULT: '16' })).toBe('mult=16 arm=S');
    expect(STAGE0).toEqual({ mult: 16, arm: 'S' });
    expect(() => applyReplyEnv({ STAGE0_MULT: '16', STAGE0_ARM: 'Q' })).toThrow(/STAGE0_ARM/);
    expect(() => applyReplyEnv({ STAGE0_MULT: '1.5' })).toThrow(/STAGE0_MULT/);
    expect(() => applyReplyEnv({ STAGE0_MULT: '4', REPLY_SAMPLES: '3' })).toThrow(/phase 1/);
    // Under mult > 1 the decision's budget is the stage 0 budget
    const r = decide(decisionBudget(), 4);
    expect(r.lines.every(l => l.n > 4)).toBe(true);
  });
});
