/**
 * Teacher net N1 in play (plan.teacherNet, branch ai-teacher-net; teacher-run/net-step0.md, red team 2026-12-16 S2/S3):
 * a Corp look-ahead at 1x asks the net about its replied pickable lines and picks among them; a capped decision keeps
 * today's capped pick and never asks it. Switch off: the decision is unchanged.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import type { ReplyCall } from '../src/ai/runnerReply';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { plannerIntake } from '../src/ai/corp/candidates';
import { withDiagnostics } from '../src/ai/diagnostics';
import { tuning } from '../src/ai/synergy';
import { PLANNER, type PlannerAI, planTurn } from '../src/ai/turnPlanner';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';

const cap = PLANNER.workCap.corp;
afterEach(() => {
  tuning.plan.teacherNet = false;
  PLANNER.workCap.corp = cap;
});

function decide(s: GameState, net: boolean) {
  tuning.plan.teacherNet = net;
  const rollout = new HeuristicCorpAI({ planner: false });
  const ai: PlannerAI = {
    rank: x => rollout.rankMainActions(x),
    answer: x => rollout.chooseAction(x),
    intake: (open, k) => plannerIntake(open, k),
    reply: (st, leaf, call?: ReplyCall) => {
      const { from, count } = call!.range!;
      const values = Array.from({ length: count }, (_, k) => leaf(st) - (from + k));
      return { mean: values.reduce((a, b) => a + b, 0) / count, values, work: count };
    },
  };
  const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
  return withDiagnostics(d => {
    const pick = inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
    return { pick: JSON.stringify(pick), asked: d.planner.teacherNetAsked, moved: d.planner.teacherNetMoved, capped: d.planner.capped };
  });
}

describe('teacher net in play (plan.teacherNet)', () => {
  it('asks the net on an uncapped Corp look-ahead; off, it is never asked', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    const off = decide(s, false);
    expect(off.asked).toBe(0);
    const on = decide(s, true);
    expect(on.capped).toBe(0);
    expect(on.asked).toBe(1);
    if (!on.moved) expect(on.pick).toBe(off.pick);
  });
  it('keeps the capped pick on a capped decision (NETCHECK capped board)', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    PLANNER.workCap.corp = 1;
    const off = decide(s, false);
    const on = decide(s, true);
    expect(on.capped).toBe(1);
    expect(on.asked).toBe(0);
    expect(on.pick).toBe(off.pick);
  });
});
