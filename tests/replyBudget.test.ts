import { afterEach, describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { THINK } from '../src/ai/oracle';
import { REPLY, type ReplyBudget, type ReplyCall, type ReplyLine, type ReplyRange, replyBudget, topBudget, topLines } from '../src/ai/runnerReply';
import { withDiagnostics } from '../src/ai/diagnostics';
import type { GameAction } from '../src/core';
import { tuning } from '../src/ai/synergy';
import { type PlannerAI, planTurn, replyRounds } from '../src/ai/turnPlanner';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';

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

/**
 * Untangle U1w (sample-major): the samples each line got, read off one decision's reply calls (each 1 sample). Lines
 * are told apart by the order sample 0 came in; sample k of every line comes in that same order.
 */
function perLine(ranges: ReplyRange[]): number[] {
  expect(ranges.every(r => r.count === 1)).toBe(true);
  const lines = ranges.filter(r => r.from === 0).length;
  const got = Array(lines).fill(0);
  const seen: number[] = [];
  for (const r of ranges) {
    const i = seen.filter(k => k === r.from).length;
    seen.push(r.from);
    expect(r.from).toBe(got[i]);
    got[i]++;
  }
  return got;
}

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
    inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
    return [...ranges];
  };
  return { plan };
}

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

  it('bar 3: with the uniform budget (REPLY.top null), a REPLY.samples changed after import changes the samples every planner line plays (think off)', () => {
    REPLY.top = null;
    const { plan } = corpDecision();
    const two = perLine(plan());
    expect(two.length).toBeGreaterThan(1);
    expect(two.every(n => n === 2)).toBe(true);
    REPLY.samples = 3;
    const three = perLine(plan());
    expect(three.length).toBe(two.length);
    expect(three.every(n => n === 3)).toBe(true);
  }, 60000);

  it('bar 3: under plan.oracle.think the lines play THINK.samples, and a THINK.samples changed after import changes them', () => {
    tuning.plan.oracle = { ...tuning.plan.oracle, think: true };
    const { plan } = corpDecision();
    const four = perLine(plan());
    expect(four.length).toBeGreaterThan(1);
    expect(four.every(n => n === THINK.samples)).toBe(true);
    THINK.samples = 5;
    REPLY.samples = 7; // not read under think
    expect(perLine(plan()).every(n => n === 5)).toBe(true);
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
    expect(got[0]).toMatchObject({ sum: 2, n: 2, values: [1, 1], work: 3, bonus: 0 });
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

  it("play's default (REPLY.top, top 3 + 3): the 3 lines best by sample 0 play 4 samples, every other line 1", () => {
    expect(REPLY.top).toEqual({ k: 3, extra: 3 });
    // newGame(4): its lines reach 4 or more distinct end boards (newGame(1)'s reach 3, which F275 counts as 3 lines;
    // newGame(5)'s also 3 since the corp gameplan order)
    const s: GameState = structuredClone(newGame(4));
    s.corp.clicks = 3;
    const rollout = new HeuristicCorpAI({ planner: false });
    const order = new Map<GameState, number>();
    const n: number[] = [];
    const ai: PlannerAI = {
      rank: x => rollout.rankMainActions(x),
      answer: x => rollout.chooseAction(x),
      // Sample 0 rises by line order, so the last 3 lines are the top
      reply: (st, _leaf, call?: ReplyCall) => {
        if (!order.has(st)) order.set(st, order.size);
        const i = order.get(st)!;
        const { from, count } = call!.range!;
        n[i] = (n[i] ?? 0) + count;
        const values = Array.from({ length: count }, (_, k) => (from + k === 0 ? i : 0));
        return { mean: 0, values, work: 0 };
      },
    };
    const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
    inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
    expect(n.length).toBeGreaterThan(3);
    expect(n).toEqual(n.map((_, i) => (i >= n.length - 3 ? 4 : 1)));
  }, 60000);

  it('planner pin: a 1-sample line outside the top 3 is never the pick, though its mean is the highest', () => {
    // newGame(4): 4 or more distinct end boards (F275: lines that reach one board are one line; newGame(5) 3 since the
    // corp gameplan order)
    const s: GameState = structuredClone(newGame(4));
    s.corp.clicks = 3;
    const rollout = new HeuristicCorpAI({ planner: false });
    const order = new Map<GameState, number>();
    const ai: PlannerAI = {
      rank: x => rollout.rankMainActions(x),
      answer: x => rollout.chooseAction(x),
      // Sample 0 falls by line order (10, 9, 8, 7, ...); every later sample is -20, so the top 3's means drop below line 3's lone sample
      reply: (st, _leaf, call?: ReplyCall) => {
        if (!order.has(st)) order.set(st, order.size);
        const { from, count } = call!.range!;
        const values = Array.from({ length: count }, (_, k) => (from + k === 0 ? 10 - order.get(st)! : -20));
        return { mean: values.reduce((a, b) => a + b, 0) / count, values, work: 0 };
      },
    };
    const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
    const decide = () => {
      order.clear();
      let seen: { values: number[]; actions: GameAction[] } = { values: [], actions: [] };
      const pick = withDiagnostics(d => {
        d.onCandidates = (side, values, actions) => {
          if (side === 'corp') seen = { values, actions };
        };
        return inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
      });
      return { pick, ...seen };
    };
    REPLY.top = { k: 3, extra: 1 };
    const top = decide();
    expect(order.size).toBeGreaterThan(3);
    const best = Math.max(...top.values);
    const picked = top.values[top.actions.indexOf(top.pick as GameAction)];
    // The highest value is a lone sample-0 line outside the top 3; the pick is the best of the top 3 (line 0: (10 - 20) / 2)
    expect(best).toBeGreaterThan(picked);
    expect(picked).toBeLessThan(0);
    // The uniform budget on the same stub picks over every line
    REPLY.top = null;
    const today = decide();
    expect(today.values[today.actions.indexOf(today.pick as GameAction)]).toBe(Math.max(...today.values));
  }, 60000);
});
