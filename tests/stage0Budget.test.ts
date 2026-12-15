import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { CORP_REPLY, CORP_REPLY_DEEP, REPLY, STAGE0, type ReplyBudget, type ReplyCall, decisionBudget, replySampled, stage0Budget, stage0Stats, topBudget } from '../src/ai/runnerReply';
import { cardDef } from '../src/core';
import { installCorpForTest } from './helpers';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { plannerIntake } from '../src/ai/corp/candidates';
import { withDiagnostics } from '../src/ai/diagnostics';
import type { GameAction } from '../src/core';
import { planTurn } from '../src/ai/turnPlanner';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
import { type PlannerAI, replyRounds } from '../src/ai/turnPlanner';
import { applyReplyEnv } from '../scripts/reply-env';

/**
 * Tree search stage 0, commit 1 (netrunner-ai/tree-search/stage0-brief.md, item 1): the work-target budget. Phase 1 is
 * today's budget unchanged, its meter reading W0; phase 2 levels the lines one sample at a time up to mult x W0; the cap
 * scales with mult; at mult 1 the decision's budget is today's. Branch ai-tree-stage0 only (never merges).
 */

const saved = { ...STAGE0, top: REPLY.top, samples: REPLY.samples };
afterEach(() => {
  Object.assign(STAGE0, { mult: saved.mult, arm: saved.arm, handHeld: saved.handHeld });
  REPLY.top = saved.top;
  REPLY.samples = saved.samples;
});

/** Plays a decision of `n` lines through replyRounds with `budget`; the meter is the samples played (1 unit each) plus `fixed`. */
function decide(budget: ReplyBudget, n: number, fixed = 0, later = 0) {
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
  const add = (i: number) => {
    const st = { turnNumber: i } as GameState;
    order.set(st, i);
    r.add(st, () => 0);
  };
  for (let i = 0; i < n; i++) add(i);
  // Arm W's order: phase 1 on the first n lines, held, then `later` lines added before close
  let afterPhase1 = -1;
  if (later) {
    (budget as ReturnType<typeof stage0Budget>).hold = true;
    r.settle();
    (budget as ReturnType<typeof stage0Budget>).hold = false;
    afterPhase1 = played;
    for (let i = n; i < n + later; i++) add(i);
  }
  const lines = r.close();
  return { lines, played, afterPhase1, capped: r.capped, pickable: budget.pickable?.(lines) ?? null };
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

  it('arm W: held, phase 1 ends as today\'s; lines added after it wait for close, then all are levelled', () => {
    // 6 lines, top 3 + 3: phase 1 = 15 samples (W0 = 20 with 5 fixed); 2 lines opened after it; 2x target = 40
    const r = decide(stage0Budget(topBudget(3, 3), 2), 6, 5, 2);
    expect(r.afterPhase1).toBe(15);
    expect(r.played).toBe(35);
    // 20 phase 2 samples, lowest first: the 2 new lines to 1 (2), the five lines at 1 to 4 (15), then lines 0 to 2 (3)
    expect(r.lines.map(l => l.n)).toEqual([5, 5, 5, 4, 4, 4, 4, 4]);
    expect(r.pickable).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // The opened lines' values start at their own sample 0 (each line's deals are its own)
    expect(r.lines[6].values[0]).toBe(6);
    expect(r.lines[7].values[0]).toBe(7);
  });

  it('arm W in planTurn: phase 1 plays today\'s lines as S does, then opens the wider intake\'s other lines (counted)', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    const rollout = new HeuristicCorpAI({ planner: false });
    const run = (arm: 'S' | 'W', mult: number) => {
      Object.assign(STAGE0, { mult, arm });
      const calls: { line: number; from: number }[] = [];
      const order = new Map<GameState, number>();
      let actions: GameAction[] = [];
      const ai: PlannerAI = {
        rank: x => rollout.rankMainActions(x),
        answer: x => rollout.chooseAction(x),
        intake: (open, k) => plannerIntake(open, k),
        // Each sample evaluates the line's end board once, so the decision's meter grows with the samples
        reply: (st, leaf, call?: ReplyCall) => {
          if (!order.has(st)) order.set(st, order.size);
          const { from, count } = call!.range!;
          calls.push({ line: order.get(st)!, from });
          const values = Array.from({ length: count }, (_, k) => leaf(st) - (from + k));
          return { mean: values.reduce((a, b) => a + b, 0) / count, values, work: count };
        },
      };
      const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
      const opened = stage0Stats.opened;
      withDiagnostics(d => {
        d.onCandidates = (side, _values, acts) => {
          if (side === 'corp') actions = acts;
        };
        return inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
      });
      return { calls, actions: actions.map(a => JSON.stringify(a)), opened: stage0Stats.opened - opened };
    };
    const today = run('S', 1);
    const S = run('S', 2);
    const W = run('W', 2);
    // Today's lines first, in today's order; S keeps them, W adds lines after them
    expect(S.actions).toEqual(today.actions);
    expect(W.actions.slice(0, today.actions.length)).toEqual(today.actions);
    expect(W.actions.length).toBeGreaterThan(today.actions.length);
    expect(W.opened).toBe(W.actions.length - today.actions.length);
    expect(S.opened).toBe(0);
    // Phase 1 is today's look-ahead in both arms: their first reply calls are today's, call for call
    expect(S.calls.slice(0, today.calls.length)).toEqual(today.calls);
    expect(W.calls.slice(0, today.calls.length)).toEqual(today.calls);
    // The opened lines got samples: W asks more distinct lines than phase 1 (a line that reaches an earlier line's end
    // board is that line, F275 replyRounds key, so candidate i is not reply line i and the count is of distinct lines)
    const distinct = (calls: { line: number }[]) => new Set(calls.map(c => c.line)).size;
    expect(distinct(W.calls)).toBeGreaterThan(distinct(today.calls));
    expect(distinct(W.calls)).toBeLessThanOrEqual(W.actions.length);
  }, 120000);

  it('arm T in planTurn: each first move gets one variant line (same first action, another kind at one later click), followed by plan memory when it wins', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    const rollout = new HeuristicCorpAI({ planner: false });
    const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
    // `favour(i, action)`: sample values rise with it (a line's index in its order of play, and its first action)
    const run = (arm: 'S' | 'T', mult: number, favour: (i: number, first: GameAction) => number) => {
      Object.assign(STAGE0, { mult, arm });
      const calls: { line: number; from: number }[] = [];
      const order = new Map<GameState, number>();
      let actions: GameAction[] = [];
      const memory = { line: [] as { key: string; action: GameAction }[] };
      const ai: PlannerAI = {
        rank: x => rollout.rankMainActions(x),
        answer: x => rollout.chooseAction(x),
        intake: (open, k) => plannerIntake(open, k),
        reply: (st, leaf, call?: ReplyCall) => {
          if (!order.has(st)) order.set(st, order.size);
          const i = order.get(st)!;
          const { from, count } = call!.range!;
          calls.push({ line: i, from });
          const values = Array.from({ length: count }, () => leaf(st) * 0 + favour(i, actions[i] ?? ({} as GameAction)));
          return { mean: values[0], values, work: count };
        },
      };
      const tried = stage0Stats.variantTried;
      const opened = stage0Stats.opened;
      const pick = withDiagnostics(d => {
        d.onCandidates = (side, _values, acts) => {
          if (side === 'corp') actions = acts;
        };
        return inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory }));
      });
      return { calls, actions, pick, line: memory.line, tried: stage0Stats.variantTried - tried, opened: stage0Stats.opened - opened };
    };
    const today = run('S', 1, i => i);
    const n0 = today.actions.length;
    // Variant lines come after today's and score highest: the pick is a variant's first action, and its line is kept
    // At 8x every line reaches the pick level (at 2x the opened lines may not, and are then out of the pick)
    const T = run('T', 8, i => (i >= n0 ? 100 + i : i));
    expect(T.actions.slice(0, n0)).toEqual(today.actions);
    expect(T.tried).toBeGreaterThan(0);
    expect(T.opened).toBe(T.actions.length - n0);
    expect(T.opened).toBeGreaterThan(0);
    // Each variant's first action is one of today's first moves
    const firsts = today.actions.map(a => JSON.stringify(a));
    for (const a of T.actions.slice(n0)) expect(firsts).toContain(JSON.stringify(a));
    // Phase 1 is today's look-ahead, call for call
    expect(T.calls.slice(0, today.calls.length)).toEqual(today.calls);
    // The rule line of the picked first move (today, favouring it), against the kept variant line: same prefix, then another kind
    const at = firsts.indexOf(JSON.stringify(T.pick));
    const rule = run('S', 1, i => (i === at ? 100 : i));
    expect(JSON.stringify(rule.pick)).toBe(JSON.stringify(T.pick));
    expect(T.line.length).toBeGreaterThan(0);
    expect(JSON.stringify(T.line)).not.toBe(JSON.stringify(rule.line));
    const k = T.line.findIndex((x, j) => JSON.stringify(x.action) !== JSON.stringify(rule.line[j]?.action));
    expect(k).toBeGreaterThanOrEqual(0);
    expect(T.line.slice(0, k)).toEqual(rule.line.slice(0, k));
    expect(T.line[k].key).toBe(rule.line[k].key);
    expect(T.line[k].action.type === rule.line[k].action.type && T.line[k].action.type !== 'INSTALL_CARD').toBe(false);
  }, 120000);

  it('arm D budget: phase 2 plays arm samples from deal 0 on every line, scored apart from phase 1; a cap before every line has one falls back', () => {
    STAGE0.arm = 'D';
    const run = (mult: number, cap: number) => {
      const asked: { arm: boolean; from: number }[] = [];
      let units = 0;
      const ai: PlannerAI = {
        rank: () => [],
        answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
        reply: (_st, _leaf, call) => {
          const { from, count } = call!.range!;
          asked.push({ arm: !!call!.arm, from });
          units += count;
          return { mean: 0, values: Array.from({ length: count }, () => (call!.arm ? 50 : 1)), work: count };
        },
      };
      const budget = stage0Budget(topBudget(3, 3), mult, cap);
      const r = replyRounds(ai, budget, () => units);
      for (let i = 0; i < 6; i++) r.add({ turnNumber: i } as GameState, () => 0);
      const lines = r.close();
      return { asked, lines, pickable: budget.pickable!(lines) };
    };
    // Phase 1 = 15 today's samples (W0 15); 3x = 45: 30 arm samples, 5 a line from deal 0
    const fell = stage0Stats.armFallback;
    const d = run(3, 1000);
    expect(d.asked.filter(a => !a.arm)).toHaveLength(15);
    expect(d.asked.filter(a => a.arm)).toHaveLength(30);
    expect(d.asked.find(a => a.arm)!.from).toBe(0);
    expect(d.lines.map(l => l.n)).toEqual([5, 5, 5, 5, 5, 5]);
    expect(d.lines.every(l => l.values.every(v => v === 50))).toBe(true);
    expect(d.pickable).toEqual([0, 1, 2, 3, 4, 5]);
    expect(stage0Stats.armFallback).toBe(fell);
    // A cap of 6 x 3 = 18 units: 3 arm samples, lines 3 to 5 have none: phase 1's samples and today's top 3
    const c = run(3, 6);
    expect([...c.lines.map(l => l.n)].sort()).toEqual([1, 1, 1, 4, 4, 4]);
    expect([...c.pickable!].sort()).toEqual(c.lines.flatMap((l, i) => (l.n === 4 ? [i] : [])));
    expect(stage0Stats.armFallback).toBe(fell + 1);
  });

  it('arm D sample: an agenda naked when the reply began, unrun in Runner turn 1, moves to the Runner\'s score area on a copy; a win there ends the game', () => {
    const s: GameState = structuredClone(newGame(1));
    const code = [...s.corp.rd, ...s.corp.hq].map(c => c.cardCode).find(c => cardDef({ cardCode: c } as never).type_code === 'agenda')!;
    const id = installCorpForTest(s, code, 'remote-9');
    const points = cardDef(s.corp.servers['remote-9'].root[0]).agenda_points ?? 0;
    // Run in turn 1: kept
    const ranWatch = CORP_REPLY_DEEP.watch!(s, {});
    ranWatch.saw({ ...s, activeRun: { server: 'remote-9' } } as GameState);
    expect(ranWatch.between!(s)).toBe(s);
    // Not run: moved, with its points, on a copy
    const before = s.runner.score;
    const next = CORP_REPLY_DEEP.watch!(s, {}).between!(s);
    expect(next).not.toBe(s);
    expect(next.runner.scoreArea.map(c => c.instanceId)).toContain(id);
    expect(next.corp.servers['remote-9'].root.some(c => c.instanceId === id)).toBe(false);
    expect(next.runner.score).toBe(before + points);
    expect(s.corp.servers['remote-9'].root.some(c => c.instanceId === id)).toBe(true);
    expect(next.winner ?? null).toBeNull();
    // The points win the game: the sample ends there
    const late = structuredClone(s);
    late.runner.score = 7 - points;
    expect(CORP_REPLY_DEEP.watch!(late, {}).between!(late).winner).toBe('runner');
  });

  it('arm D sample: plays the Corp\'s next turn and a second Runner turn before the leaf', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 0;
    const seen = (side: typeof CORP_REPLY, arm: boolean) => {
      let at: GameState | null = null;
      replySampled(s, st => ((at = st), 0), { range: { from: 0, count: 1 }, arm }, side);
      return at! as GameState;
    };
    const one = seen(CORP_REPLY, false);
    const deep = seen(CORP_REPLY_DEEP, true);
    expect(deep.turnNumber).toBeGreaterThan(one.turnNumber);
    expect(deep.activePlayer).toBe('corp');
  }, 60000);

  it('the batch switches set STAGE0 (scripts/reply-env.ts) and refuse what this tree has not built', () => {
    expect(applyReplyEnv({ STAGE0_MULT: '16' })).toBe('mult=16 arm=S');
    expect(STAGE0).toEqual({ mult: 16, arm: 'S', handHeld: false, r0: 3, negatives: 2, top: 3 });
    expect(() => applyReplyEnv({ STAGE0_MULT: '16', STAGE0_ARM: 'Q' })).toThrow(/STAGE0_ARM/);
    expect(() => applyReplyEnv({ STAGE0_MULT: '1.5' })).toThrow(/STAGE0_MULT/);
    expect(() => applyReplyEnv({ STAGE0_MULT: '4', REPLY_SAMPLES: '3' })).toThrow(/phase 1/);
    // Under mult > 1 the decision's budget is the stage 0 budget
    const r = decide(decisionBudget(), 4);
    expect(r.lines.every(l => l.n > 4)).toBe(true);
  });
});
