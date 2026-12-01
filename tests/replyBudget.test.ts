import { afterEach, describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { THINK } from '../src/ai/oracle';
import { REPLY, type ReplyBudget, type ReplyCall, type ReplyRange, replyBudget } from '../src/ai/runnerReply';
import { tuning } from '../src/ai/synergy';
import { type PlannerAI, planTurn, replyRounds } from '../src/ai/turnPlanner';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Untangle U1d (brief netrunner-ai/untangle/briefs/u1d-reply-budget.md rev 1, items 2 and 4, bar 3): the reply budget is
 * the one owner of the samples the Corp planner's lines get. Today's policy: one round, every line from sample 0, the
 * per-line count read when the decision builds it (REPLY.samples, set at run time by head-to-head's REPLY_SAMPLES;
 * THINK.samples under plan.oracle.think).
 */

const saved = { samples: REPLY.samples, think: THINK.samples, oracle: structuredClone(tuning.plan.oracle) };
afterEach(() => {
  REPLY.samples = saved.samples;
  THINK.samples = saved.think;
  tuning.plan.oracle = structuredClone(saved.oracle);
});

const line = () => ({ sum: 0, n: 0, values: [], work: 0 });

/** A Corp turn start with clicks (newGame(1)), and the Corp's planner hooks with a stub reply that records each call's range. */
function corpDecision() {
  const s: GameState = structuredClone(newGame(1));
  s.corp.clicks = 3;
  const rollout = new HeuristicCorpAI({ planner: false });
  const ranges: ReplyRange[] = [];
  const ai: PlannerAI = {
    rank: x => rollout.rankMainActions(x),
    answer: x => rollout.chooseAction(x),
    reply: (_st, _leaf, call?: ReplyCall) => {
      const range = call?.range ?? { from: -1, count: -1 };
      ranges.push(range);
      const values = Array.from({ length: range.count }, (_, k) => range.from + k);
      return { mean: values.reduce((a, b) => a + b, 0) / range.count, values, work: 0 };
    },
  };
  const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
  const plan = () => {
    ranges.length = 0;
    inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }, true));
    return [...ranges];
  };
  return { plan };
}

describe('the reply budget (untangle U1d)', () => {
  it("today's policy: one round, every line from sample 0, then done", () => {
    const b = replyBudget(2);
    const lines = [line(), line(), line()];
    expect(b.next(lines, 0, false)).toEqual([0, 1, 2].map(i => ({ line: i, from: 0, count: 2 })));
    for (const l of lines) l.n = 2;
    expect(b.next(lines, 6, false)).toBeNull();
    // Asked as each line is played: the new line's samples only
    expect(b.next([...lines, line()], 6, true)).toEqual([{ line: 3, from: 0, count: 2 }]);
  });

  it('bar 3: a REPLY.samples changed after import changes the samples every planner line plays (think off)', () => {
    const { plan } = corpDecision();
    const two = plan();
    expect(two.length).toBeGreaterThan(1);
    expect(two.every(r => r.from === 0 && r.count === 2)).toBe(true);
    REPLY.samples = 3;
    const three = plan();
    expect(three.length).toBe(two.length);
    expect(three.every(r => r.from === 0 && r.count === 3)).toBe(true);
  }, 60000);

  it('bar 3: under plan.oracle.think the lines play THINK.samples, and a THINK.samples changed after import changes them', () => {
    tuning.plan.oracle = { ...tuning.plan.oracle, think: true };
    const { plan } = corpDecision();
    const four = plan();
    expect(four.length).toBeGreaterThan(1);
    expect(four.every(r => r.from === 0 && r.count === THINK.samples)).toBe(true);
    THINK.samples = 5;
    REPLY.samples = 7; // not read under think
    expect(plan().every(r => r.from === 0 && r.count === 5)).toBe(true);
  }, 60000);

  it('M6: a line the budget gives 0 samples is never replied; a round that plays nothing ends the budget', () => {
    const calls: number[] = [];
    const ai: PlannerAI = {
      rank: () => [],
      answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
      reply: (st, _leaf, call) => {
        calls.push(st.turnNumber);
        return { mean: 1, values: Array(call!.range!.count).fill(1), work: 3 };
      },
    };
    const a = { turnNumber: 1 } as GameState;
    const b = { turnNumber: 2 } as GameState;
    const leaf = () => 0;
    let asked = 0;
    const skipSecond: ReplyBudget = { next: () => (asked++ ? null : [{ line: 0, from: 0, count: 2 }, { line: 1, from: 0, count: 0 }]) };
    const r = replyRounds(ai, skipSecond);
    r.add(a, leaf);
    r.add(b, leaf);
    const got = r.close();
    expect(calls).toEqual([1]);
    expect(got[0]).toEqual({ sum: 2, n: 2, values: [1, 1], work: 3 });
    expect(got[1].n).toBe(0);
    // A policy that never stops but asks for nothing does not loop
    const nothing: ReplyBudget = { next: () => [{ line: 0, from: 0, count: 0 }] };
    const r2 = replyRounds(ai, nothing);
    r2.add(a, leaf);
    expect(r2.close()[0].n).toBe(0);
  });

  it('a second round adds to the line from its n, the bonus left out (the shape a level-up builds on)', () => {
    const ranges: ReplyRange[] = [];
    const ai: PlannerAI = {
      rank: () => [],
      answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
      reply: (_st, _leaf, call) => {
        ranges.push(call!.range!);
        const values = Array.from({ length: call!.range!.count }, (_, k) => call!.range!.from + k);
        return { mean: 0, values, work: 0 };
      },
    };
    // Round 1 as the lines come; once all are in, the second line (the leader) gets 2 more from its n
    const leader: ReplyBudget = {
      next: (lines, _spent, open) => {
        const first = lines.flatMap((l, line) => (l.n ? [] : [{ line, from: 0, count: 2 }]));
        if (first.length) return first;
        return !open && lines[1].n === 2 ? [{ line: 1, from: 2, count: 2 }] : null;
      },
    };
    const leaf = () => 0;
    const s = {} as GameState;
    const r = replyRounds(ai, leader);
    r.add(s, leaf);
    expect(ranges).toEqual([{ from: 0, count: 2 }]);
    r.add(s, leaf);
    const got = r.close();
    expect(ranges).toEqual([{ from: 0, count: 2 }, { from: 0, count: 2 }, { from: 2, count: 2 }]);
    expect(got[1]).toMatchObject({ n: 4, values: [0, 1, 2, 3], sum: 6 });
    expect(got[0]).toMatchObject({ n: 2, sum: 1 });
  });
});
