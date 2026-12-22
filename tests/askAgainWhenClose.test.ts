/**
 * The Runner's planner plays the first 10 rows of its ranking (PLANNER.candidates.runner) and asks again only when close
 * (askAgainWhenClose, PLANNER.askAgain): the rows within 1.0 of the best on the decision's deal, at most 3, are played
 * on a second deal of what the Runner can't see, each then at the mean of its two values (rule 10.2.2a: the playouts never
 * read the hidden cards themselves, only guesses of them). The Corp's planner keeps 4 rows.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { afterEach, beforeEach } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { newDiagnostics, withDiagnostics } from '../src/ai/diagnostics';
import { inDecision } from '../src/ai/handValues';
import { asSide, withPricing } from '../src/ai/pricing';
import { PLANNER, type PlannerAI, askAgainWhenClose, planTurn } from '../src/ai/turnPlanner';

describe('askAgainWhenClose: a second value for the close rows only', () => {
  const rows = (...v: number[]) => v.map((value, i) => ({ i, value }));
  it('the rows within `within` of the best, at most `best`, best first, ties in the rows\' order; each takes the mean of its two values', () => {
    const r = rows(5, 4.5, 3, 4.9, 4.5, -Infinity);
    let asked: number[] = [];
    askAgainWhenClose(r, { within: 1.0, best: 3 }, near => {
      asked = near.map(x => x.i);
      return near.map(() => 0);
    });
    expect(asked).toEqual([0, 3, 1]);
    expect(r.map(x => x.value)).toEqual([2.5, 2.25, 3, 2.45, 4.5, -Infinity]);
  });
  it('a row the second deal returns null for keeps its first value; with fewer than two close rows nothing is asked', () => {
    const r = rows(5, 4.8);
    askAgainWhenClose(r, { within: 1.0, best: 3 }, near => near.map((_x, i) => (i ? null : 1)));
    expect(r.map(x => x.value)).toEqual([3, 4.8]);
    let called = false;
    askAgainWhenClose(rows(5, 3.9), { within: 1.0, best: 3 }, near => ((called = true), near.map(() => 0)));
    expect(called).toBe(false);
  });
});

describe("the Runner's planner: 10 rows, a second deal when close", () => {
  // Deal 1001's Runner board at its turn start
  const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/runner-sure-gamble.json', import.meta.url), 'utf8'));
  const intake = (s: GameState): { values: number[]; actions: GameAction[] } =>
    withDiagnostics(d => {
      let got = { values: [] as number[], actions: [] as GameAction[] };
      d.onCandidates = (side, values, actions) => {
        if (side === 'runner' && !got.actions.length) got = { values: [...values], actions: [...actions] };
      };
      createAgent('runner', 'normal').chooseAction(structuredClone(s));
      return got;
    });
  it('the settings: the Runner plays 10 rows and asks again for the best 3 within 1.0; the Corp keeps 4', () => {
    expect(PLANNER.candidates).toEqual({ corp: 4, runner: 10 });
    expect(PLANNER.askAgain).toEqual({ within: 1.0, best: 3 });
  });
  it('the intake is the first 10 open rows of the Runner\'s ranking, and the pick is the same on a second ask', () => {
    const s = board();
    const ranked = new HeuristicRunnerAI({}).rankMainActions(structuredClone(s)).filter(r => r.score > -Infinity && r.action.type !== 'END_TURN');
    const got = intake(s);
    expect(got.actions.length).toBe(Math.min(10, ranked.length));
    expect(got.actions.length).toBeGreaterThan(4);
    expect(createAgent('runner', 'normal').chooseAction(structuredClone(s))).toEqual(createAgent('runner', 'normal').chooseAction(structuredClone(s)));
  }, 120000);
});

describe('a second playout the work cap cuts short: its row keeps its first value', () => {
  const saved = { cap: PLANNER.workCap.runner, again: { ...PLANNER.askAgain } };
  beforeEach(() => {
    PLANNER.workCap.runner = Infinity;
  });
  afterEach(() => {
    PLANNER.workCap.runner = saved.cap;
    PLANNER.askAgain = { ...saved.again };
  });
  // One Runner-rooted planner decision on deal 1001's turn start: its rows' values and the work it reported
  const decision = () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/runner-sure-gamble.json', import.meta.url), 'utf8'));
    const rollout = new HeuristicRunnerAI({ planner: false });
    const ai: PlannerAI = { rank: x => rollout.rankMainActions(x), answer: x => rollout.chooseAction(x), memory: { line: [] } };
    const ranked = inDecision(s, 'runner', () => rollout.rankMainActions(s));
    const d = newDiagnostics();
    let values: number[] = [];
    let work = 0;
    d.onCandidates = (side, v) => {
      if (side === 'runner') values = [...v];
    };
    d.onWork = w => (work = w);
    withPricing({ diagnostics: d }, () => asSide('runner', () => inDecision(s, 'runner', () => planTurn(s, 'runner', ranked, ai))));
    return { values, work };
  };
  it('a cap inside the second deal: every row is its first value or its value with both deals, never a half', () => {
    PLANNER.askAgain = { ...saved.again, best: 0 };
    const first = decision();
    PLANNER.askAgain = { ...saved.again };
    const both = decision();
    // The board asks again: some row's value moved with the second deal
    expect(both.values.some((v, i) => v !== first.values[i])).toBe(true);
    // A cap past the first deal's work and short of the whole decision's
    let cut: ReturnType<typeof decision> | undefined;
    for (const f of [0.9, 0.7, 0.5, 0.3]) {
      PLANNER.workCap.runner = Math.round(first.work + (both.work - first.work) * f);
      const r = decision();
      if (r.values.every((v, i) => Number.isFinite(v) === Number.isFinite(first.values[i])) && r.values.some((v, i) => v === first.values[i] && v !== both.values[i])) {
        cut = r;
        break;
      }
    }
    expect(cut).toBeDefined();
    cut!.values.forEach((v, i) => expect(v === first.values[i] || v === both.values[i]).toBe(true));
  }, 240_000);
});
