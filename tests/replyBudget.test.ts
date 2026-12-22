import { afterEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { THINK } from '../src/ai/oracle';
import { REPLY, type ReplyBudget, type ReplyLine, type ReplyRange, closeLines, decisionBudget, replyBudget, topBudget, topLines } from '../src/ai/runnerReply';
import { tuning } from '../src/ai/synergy';
import { type PlannerAI, replyRounds } from '../src/ai/turnPlanner';

/**
 * Untangle U1d (brief netrunner-ai/untangle/briefs/u1d-reply-budget.md rev 1, items 2 and 4, bar 3): the reply budget is
 * the one owner of the samples the Corp planner's lines get. The uniform budget: one round, every line from sample 0, the
 * per-line count read when the decision builds it (REPLY.samples, set at run time by the batch switch REPLY_SAMPLES;
 * THINK.samples under plan.oracle.think). Play's budget since 12-11 is top 3 + 3 (REPLY.top, level-up 4a).
 */

const saved = { samples: REPLY.samples, top: REPLY.top, think: THINK.samples, oracle: structuredClone(tuning.plan.oracle) };
afterEach(() => {
  REPLY.samples = saved.samples;
  REPLY.top = saved.top;
  THINK.samples = saved.think;
  tuning.plan.oracle = structuredClone(saved.oracle);
});

const line = () => ({ sum: 0, n: 0, values: [] as number[], work: 0, bonus: 0 });

describe('the reply budget (untangle U1d)', () => {
  it("the uniform budget, sample-major (U1w): sample 0 of each line as it comes, then sample 1 of every line, then done", () => {
    const b = replyBudget(2);
    const lines = [line(), line(), line()];
    // Asked as each line is played: the new line's sample 0 only, nothing more while lines may come
    expect(b.next(lines, 0, true, 0)).toEqual([0, 1, 2].map(i => ({ line: i, from: 0, count: 1 })));
    for (const l of lines) l.n = 1;
    expect(b.next(lines, 3, true, 0)).toBeNull();
    expect(b.next([...lines, line()], 3, true, 0)).toEqual([{ line: 3, from: 0, count: 1 }]);
    // All in: sample 1 of every line, then done
    expect(b.next(lines, 3, false, 0)).toEqual([0, 1, 2].map(i => ({ line: i, from: 1, count: 1 })));
    for (const l of lines) l.n = 2;
    expect(b.next(lines, 6, false, 0)).toBeNull();
    // The cap (PLANNER.workCap) is the policy's `over`
    expect(replyBudget(2, 100).over!(99)).toBe(false);
    expect(replyBudget(2, 100).over!(100)).toBe(true);
  });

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
    expect(got[0]).toEqual({ sum: 2, n: 2, values: [1, 1], work: 3, bonus: 0 });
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

/** A line with its samples so far: `first` is its sample 0's value, then `more` (bonus `bonus`). */
const got = (first: number, bonus = 0, ...more: number[]): ReplyLine => {
  const values = [first, ...more];
  return { sum: values.reduce((a, b) => a + b, 0), n: values.length, values, work: 0, bonus };
};

describe('the top(k, extra) budget (level-up 4a)', () => {
  it('1 sample on every line as it comes, then extras on the 3 best by sample 0 + bonus, sample-major, ties by line order', () => {
    const b = topBudget(3, 2);
    // As the lines come: each new line's sample 0, nothing more while lines may come
    expect(b.next([line(), line()], 0, true, 0)).toEqual([0, 1].map(i => ({ line: i, from: 0, count: 1 })));
    // Values 5, 9, 9, 2, 7 with bonuses 0, 0, -1, 0, 3: firsts 5, 9, 8, 2, 10 -> top 4, 1, 2
    const lines = [got(5), got(9), got(9, -1), got(2), got(7, 3)];
    expect(b.next(lines, 5, true, 0)).toBeNull();
    expect(topLines(lines, 3)).toEqual([4, 1, 2]);
    expect(b.next(lines, 5, false, 0)).toEqual([4, 1, 2].map(i => ({ line: i, from: 1, count: 1 })));
    // Sample-major: sample 2 only once every top line has sample 1, and never to a line outside the top
    lines[4] = got(7, 3, 0);
    expect(b.next(lines, 6, false, 0)).toEqual([1, 2].map(i => ({ line: i, from: 1, count: 1 })));
    lines[1] = got(9, 0, 0);
    lines[2] = got(9, -1, 0);
    expect(b.next(lines, 8, false, 0)).toEqual([4, 1, 2].map(i => ({ line: i, from: 2, count: 1 })));
    // The top is read off sample 0 only, so later samples never reshuffle who gets extras
    lines[4] = got(7, 3, -50, -50);
    lines[1] = got(9, 0, 0, 0);
    lines[2] = got(9, -1, 0, 0);
    expect(b.next(lines, 11, false, 0)).toBeNull();
    expect(b.pickable!(lines)).toEqual([4, 1, 2]);
    // Ties by line order
    expect(topLines([got(1), got(3), got(3), got(3)], 2)).toEqual([1, 2]);
  });

  it('with k or fewer lines it is uniform 1 + extra and every line is pickable', () => {
    const b = topBudget(3, 1);
    const lines = [got(1), got(4)];
    // In rank order (the best line first, so a cap mid-round cuts the weakest)
    expect(b.next(lines, 2, false, 0)).toEqual([1, 0].map(i => ({ line: i, from: 1, count: 1 })));
    const done = [got(1, 0, 0), got(4, 0, 0)];
    expect(b.next(done, 4, false, 0)).toBeNull();
    expect(b.pickable!(done)).toBeNull();
    // Not decided while a line has no sample (a cap in the first pass): every line
    expect(b.pickable!([got(1), got(2), got(3), line()])).toBeNull();
  });

  it('under the work cap the extras stop sample-major: every top line gets sample 1 before any gets sample 2', () => {
    const ranges: { at: number; from: number }[] = [];
    const states = [1, 2, 3, 4, 5].map(turnNumber => ({ turnNumber }) as GameState);
    let calls = 0;
    const ai: PlannerAI = {
      rank: () => [],
      answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
      reply: (st, _leaf, call) => {
        calls++;
        ranges.push({ at: st.turnNumber, from: call!.range!.from });
        return { mean: 0, values: [10 - st.turnNumber], work: 1 };
      },
    };
    // 5 first samples, then the cap is over after 2 more calls (meter = calls)
    const b: ReplyBudget = { ...topBudget(3, 3), over: meter => meter >= 7 };
    const r = replyRounds(ai, b, () => calls);
    for (const s of states) r.add(s, () => 0);
    const acc = r.close();
    expect(r.capped).toBe(true);
    expect(ranges.slice(5)).toEqual([{ at: 1, from: 1 }, { at: 2, from: 1 }]);
    expect(acc.map(l => l.n)).toEqual([2, 2, 1, 1, 1]);
  });
});

describe('more samples on the lines too close to call (closeLines, REPLY.top close)', () => {
  // Paired differences of the first two: 1, -1, 1, 1 (mean 0.5, standard error 0.5); the third is far behind both
  const near = () => [got(10, 0, 10, 10, 10), got(9, 0, 11, 9, 9), got(1, 0, 1, 1, 1)];

  it('close: behind the leader by no more than one standard error of the paired difference, bonus included', () => {
    expect(closeLines(near(), [0, 1, 2], 4)).toEqual([0, 1]);
    // A bonus counts in the lead: it can put a line outside, or make it the leader
    const [a, b, c] = near();
    expect(closeLines([{ ...a, bonus: 0.1 }, b, c], [0, 1, 2], 4)).toEqual([]);
    expect(closeLines([a, b, { ...c, bonus: 20 }], [0, 1, 2], 4)).toEqual([]);
    // The same swings on both lines are no spread between them: a steady lead of 1 stands
    expect(closeLines([got(10, 0, -50, 30, 4), got(9, 0, -51, 29, 3)], [0, 1], 4)).toEqual([]);
    // Not decided on fewer samples than asked for (a cap)
    expect(closeLines([got(10, 0, 10), got(9, 0, 11)], [0, 1], 4)).toEqual([]);
  });

  it('only the close lines play on, sample-major, to `close` more, and the pick is among them', () => {
    const b = topBudget(3, 3, undefined, undefined, 2);
    const lines = near();
    expect(b.next(lines, 12, false, 0)).toEqual([0, 1].map(i => ({ line: i, from: 4, count: 1 })));
    // Later samples never change who is close: the first 1 + extra decide it
    lines[0] = got(10, 0, 10, 10, 10, -90);
    expect(b.next(lines, 13, false, 0)).toEqual([{ line: 1, from: 4, count: 1 }]);
    lines[0] = got(10, 0, 10, 10, 10, -90, -90);
    lines[1] = got(9, 0, 11, 9, 9, 0, 0);
    expect(b.next(lines, 16, false, 0)).toBeNull();
    expect(b.pickable!(lines)).toEqual([0, 1]);
  });

  it('a leader that stands alone gets no more, and the pick is as without `close`', () => {
    const b = topBudget(3, 3, undefined, undefined, 2);
    const clear = [got(10, 0, 10, 10, 10), got(1, 0, 1, 1, 1)];
    expect(b.next(clear, 8, false, 0)).toBeNull();
    expect(b.pickable!(clear)).toBeNull();
  });

  it("a cap before the lines' first 1 + extra samples leaves the pick as without `close`", () => {
    expect(topBudget(3, 3, undefined, undefined, 2).pickable!([got(10, 0, 10), got(9)])).toBeNull();
  });

  it("play's budget: 4 samples a line, then 8 more on the close ones", () => {
    const b = decisionBudget();
    const lines = near();
    let played = 12;
    for (let asks = b.next(lines, played, false, 0); asks; asks = b.next(lines, played, false, 0))
      for (const { line: i, count } of asks) {
        lines[i] = got(lines[i].values[0], 0, ...lines[i].values.slice(1), ...Array<number>(count).fill(5));
        played += count;
      }
    expect(lines.map(l => l.n)).toEqual([12, 12, 4]);
  });
});
