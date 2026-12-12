import { afterEach, describe, expect, it } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { HeuristicCorpAI, HeuristicRunnerAI } from '../src/ai';
import { asSide } from '../src/ai/pricing';
import { withDiagnostics } from '../src/ai/diagnostics';
import { REPLY, type ReplyCall, type ReplyLine, decisionBudget, leafLines, leafTop, replySampled, runnerSideReply } from '../src/ai/runnerReply';
import { pointValue, pointsTerm, sampledEndWorth } from '../src/ai/valueModel';
import { type PlannerAI, corpDecisionView, planTurn, replyRounds } from '../src/ai/turnPlanner';
import { evaluate } from '../src/ai/evaluate';
import { applyReplyEnv } from '../scripts/reply-env';
import { newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Level-up step 1 item 4b (R-D ruling levelup-step1/runner-alloc/ruling-step0.md): the Runner's sampled Corp reply with
 * 4a's rule. Every Runner line is valued by its leaf (the free first pass); the k best by leaf + bonus get `samples`
 * sampled Corp turns each; the pick is among those k only. A batch-only switch (REPLY.runner, null in play).
 */

const saved = { runner: REPLY.runner };
afterEach(() => {
  REPLY.runner = saved.runner;
});

/** A line valued `leaf` by its leaf, with `bonus` and the samples `values` so far. */
const at = (leaf: number, bonus = 0, ...values: number[]): ReplyLine => ({ sum: values.reduce((a, b) => a + b, 0), n: values.length, values, work: 0, bonus, leaf: () => leaf });

describe('leafTop(k, samples): the Runner reply budget', () => {
  it('play has no Runner reply (the switch is batch-only)', () => {
    expect(REPLY.runner).toBeNull();
    expect(decisionBudget('runner')).toBeNull();
  });

  it('waits for every line; then the k best by leaf + bonus get the samples, sample-major, ties by line order; the pick is among them', () => {
    const b = leafTop(2, 2, Infinity);
    // Leaves 5, 9, 9, 2 with bonuses 0, 0, -1, 4: worths 5, 9, 8, 6 -> top 1, 2
    const lines = [at(5), at(9), at(9, -1), at(2, 4)];
    expect(b.next(lines, 0, true, 0)).toBeNull();
    expect(b.next(lines, 0, false, 0)).toEqual([1, 2].map(line => ({ line, from: 0, count: 1 })));
    lines[1] = at(9, 0, 1);
    expect(b.next(lines, 1, false, 0)).toEqual([{ line: 2, from: 0, count: 1 }]);
    lines[2] = at(9, -1, 1);
    expect(b.next(lines, 2, false, 0)).toEqual([1, 2].map(line => ({ line, from: 1, count: 1 })));
    lines[1] = at(9, 0, 1, 1);
    lines[2] = at(9, -1, 1, 1);
    expect(b.next(lines, 4, false, 0)).toBeNull();
    expect(b.pickable!(lines)).toEqual([1, 2]);
    expect(leafLines([at(1), at(3), at(3), at(3)], 2)).toEqual([1, 2]);
  });

  it('with k or fewer lines every line is replied and pickable', () => {
    const b = leafTop(3, 1, Infinity);
    const lines = [at(1), at(4)];
    expect(b.next(lines, 0, false, 0)).toEqual([1, 0].map(line => ({ line, from: 0, count: 1 })));
    expect(b.pickable!(lines)).toBeNull();
  });

  it("its cap is its own (R-D ruling 4): over once the decision's work reaches it", () => {
    const b = leafTop(2, 1, 100);
    expect(b.over!(99)).toBe(false);
    expect(b.over!(100)).toBe(true);
  });

  it('reads each line\'s leaf once, and only once every line is in (replyRounds keeps it)', () => {
    let leafCalls = 0;
    const ai: PlannerAI = { rank: () => [], answer: () => ({ type: 'END_TURN', player: 'runner' }) as never, reply: () => ({ mean: 0, values: [0], work: 1 }) };
    const r = replyRounds(ai, leafTop(2, 3, Infinity));
    for (const turnNumber of [1, 2, 3]) r.add({ turnNumber } as GameState, s => (leafCalls++, s.turnNumber));
    expect(leafCalls).toBe(0);
    const acc = r.close();
    expect(leafCalls).toBe(3);
    // Lines 2 and 1 (leaves 3, 2) take 3 samples each; line 0 none
    expect(acc.map(l => l.n)).toEqual([0, 3, 3]);
  });
});

describe("the Runner's sampled game end is priced on the point clock, for the Runner (R-D ruling 3)", () => {
  it('pointsTerm and sampledEndWorth mirror the Corp view', () => {
    const s: GameState = structuredClone(newGame(1));
    s.runner.score = 2;
    s.corp.score = 1;
    expect(pointsTerm(s, 'runner')).toBeCloseTo(pointValue(2) - pointValue(1));
    expect(sampledEndWorth('runner', 10, 'runner')).toBeCloseTo(pointValue(7) + 10);
    expect(sampledEndWorth('corp', 10, 'runner')).toBeCloseTo(-pointValue(7) + 10);
    // The Corp view's default is unchanged
    expect(sampledEndWorth('runner', 10)).toBeCloseTo(-pointValue(7) + 10);
  });
});

describe('planner pin: the Runner picks among its replied leaders only', () => {
  it('a line outside the top 2 by leaf is never the pick, though its value is the highest once the leaders are replied', () => {
    REPLY.runner = { k: 2, samples: 1, cap: Infinity };
    const s: GameState = structuredClone(newGame(1));
    startRunnerTurn(s);
    const rollout = new HeuristicRunnerAI({ planner: false });
    const replied: GameState[] = [];
    let seen: { values: number[]; actions: GameAction[] } = { values: [], actions: [] };
    const ai: PlannerAI = {
      rank: x => rollout.rankMainActions(x),
      answer: x => rollout.chooseAction(x),
      // Every sampled Corp turn is a disaster: the replied lines fall far below every unreplied leaf
      reply: (st, _leaf, call?: ReplyCall) => {
        replied.push(st);
        return { mean: -1e6, values: Array(call!.range!.count).fill(-1e6), work: 0 };
      },
    };
    // Runs left out: the stub has no runOutcome (a run line would fail and be no candidate)
    const ranked = inDecision(s, 'runner', () => rollout.rankMainActions(s)).filter(r => r.action.type !== 'INITIATE_RUN');
    const pick = withDiagnostics(d => {
      d.onCandidates = (side, values, actions) => {
        if (side === 'runner') seen = { values, actions };
      };
      return asSide('runner', () => inDecision(s, 'runner', () => planTurn(s, 'runner', ranked, { ...ai, memory: { line: [] } })));
    });
    expect(seen.values.filter(v => Number.isFinite(v)).length).toBeGreaterThan(2);
    expect(replied.length).toBe(2);
    const picked = seen.values[seen.actions.indexOf(pick as GameAction)];
    expect(picked).toBeLessThan(-1e5);
    expect(Math.max(...seen.values)).toBeGreaterThan(picked);
  }, 120_000);
});

describe('hidden information (R-D ruling 2): the sampled Corp decides on its own deal, not the Runner\'s real grip', () => {
  /** The Runner's turn over (no clicks left), and the same board with a grip card and a stack card swapped: the Corp can't tell them apart. */
  const boards = () => {
    const a: GameState = structuredClone(newGame(1));
    startRunnerTurn(a);
    a.runner.clicks = 0;
    const b: GameState = structuredClone(a);
    [b.runner.grip[0], b.runner.stack[0]] = [b.runner.stack[0], b.runner.grip[0]];
    expect(b.runner.grip.map(c => c.cardCode)).not.toEqual(a.runner.grip.map(c => c.cardCode));
    return [a, b];
  };

  it("corpDecisionView deals the two grips alike (the function that masks it; HeuristicCorpAI ownView reads it)", () => {
    const [a, b] = boards();
    const grip = (s: GameState) => corpDecisionView(s).runner.grip.map(c => c.cardCode);
    expect(grip(b)).toEqual(grip(a));
  });

  it("the sample's Corp is built to decide on corpDecisionView with its planner off (HeuristicCorpAI ownView)", () => {
    const corp = runnerSideReply(new Map()).players().corp;
    expect(corp).toBeInstanceOf(HeuristicCorpAI);
    expect(Reflect.get(corp, 'ownView')).toBe(true);
    expect(Reflect.get(corp, 'planner')).toBe(false);
  });

  // On this board the Corp's turn does not read the grip either way; the pin keeps the sample deterministic across boards
  // the Corp can't tell apart (the two tests above are the ones that fail if the mask is lost)
  it('one sample from either board plays the same Corp turn', () => {
    const [a, b] = boards();
    // Recorded through the agent, not a spy chain: a sample's Corp is a fresh HeuristicCorpAI(ownView)
    const record = (s: GameState) => {
      const actions: GameAction[] = [];
      const orig = HeuristicCorpAI.prototype.chooseAction;
      HeuristicCorpAI.prototype.chooseAction = function (this: HeuristicCorpAI, st: GameState) {
        const act = orig.call(this, st);
        actions.push(act);
        return act;
      };
      try {
        asSide('runner', () => inDecision(s, 'runner', () => replySampled(s, x => evaluate(x, 'runner'), { range: { from: 0, count: 1 } }, runnerSideReply(new Map()))));
      } finally {
        HeuristicCorpAI.prototype.chooseAction = orig;
      }
      return actions;
    };
    const ta = record(a);
    const tb = record(b);
    expect(ta.length).toBeGreaterThan(2);
    expect(tb).toEqual(ta);
  }, 120_000);
});

describe('the wiring: a Runner-rooted decision samples Corp turns only with the switch on', () => {
  const samplesFor = (on: boolean) => {
    REPLY.runner = on ? { k: 2, samples: 1, cap: Infinity } : null;
    const s: GameState = structuredClone(newGame(1));
    startRunnerTurn(s);
    const sides: string[] = [];
    withDiagnostics(d => {
      d.onReplySamples = (_values, side) => sides.push(side);
      return new HeuristicRunnerAI().chooseAction(s);
    });
    return sides;
  };
  it('off: none; on: the Runner\'s', () => {
    expect(samplesFor(false)).toEqual([]);
    const on = samplesFor(true);
    expect(on.length).toBeGreaterThan(0);
    expect(new Set(on)).toEqual(new Set(['runner']));
  }, 120_000);
});

describe('the batch switch (scripts/reply-env.ts RUNNER_REPLY)', () => {
  it('top<k>x<samples>, head-to-head with H2H=runner only; the cap from RUNNER_REPLY_CAP', () => {
    expect(applyReplyEnv({ RUNNER_REPLY: 'top2x1', H2H: 'runner' })).toBe('runner-reply=top2x1');
    expect(REPLY.runner).toEqual({ k: 2, samples: 1, cap: Infinity });
    applyReplyEnv({ RUNNER_REPLY: 'top3x2', RUNNER_REPLY_CAP: '20000', H2H: 'runner' });
    expect(REPLY.runner).toEqual({ k: 3, samples: 2, cap: 20000 });
    expect(() => applyReplyEnv({ RUNNER_REPLY: 'top2x1', H2H: 'corp' })).toThrow(/H2H=runner/);
    expect(() => applyReplyEnv({ RUNNER_REPLY: 'top2x1', H2H: 'runner' }, 'corp-losses')).toThrow(/head-to-head/);
    expect(() => applyReplyEnv({ RUNNER_REPLY: 'top1x1', H2H: 'runner' })).toThrow(/k 2 or more/);
    expect(() => applyReplyEnv({ RUNNER_REPLY_CAP: '5' })).toThrow(/without RUNNER_REPLY/);
  });
});
