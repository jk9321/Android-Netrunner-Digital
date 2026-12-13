import { afterEach, describe, expect, it } from 'vitest';
import type { GameAction } from '../src/core';
import { type RankedCandidate, plannerIntake } from '../src/ai/corp/candidates';
import { applyPlanOff, tuning } from '../src/ai/synergy';

/**
 * Tree search stage 0, plan.intakeEcon (measurement, branch ai-tree-stage0; the diagnosis of 12-13: draw cut from the
 * planner's candidates in 30% of searched decisions, credit in 14%): the draw and the credit click always in K.
 */
const was = tuning.plan;
afterEach(() => {
  tuning.plan = was;
});

const cand = (type: string, line: number, card?: string): RankedCandidate => ({ action: { type, player: 'corp', ...(card ? { cardInstanceId: card } : {}) } as unknown as GameAction, score: 0, line, behind: false, card });
const order = (): RankedCandidate[] => [cand('INSTALL_CARD', 1, 'a'), cand('INSTALL_CARD', 2, 'b'), cand('PLAY_OPERATION_OR_EVENT', 4, 'c'), cand('ADVANCE_CARD', 5, 'd'), cand('INSTALL_CARD', 6, 'e'), cand('DRAW_CARD', 7), cand('GAIN_CREDIT', 7)];
const types = (open: RankedCandidate[]) => plannerIntake(open, 4).picked.map(c => c.action.type);

describe('plan.intakeEcon', () => {
  it('is off in play: the draw and the credit past K stay out', () => {
    expect(tuning.plan.intakeEcon).toBe(false);
    expect(types(order())).toEqual(['INSTALL_CARD', 'INSTALL_CARD', 'PLAY_OPERATION_OR_EVENT', 'ADVANCE_CARD']);
  });

  it('on (plan_off=+intakeEcon): both join after the first K, each once, marked as the econ slot', () => {
    applyPlanOff('+intakeEcon');
    const open = order();
    const { picked, slots } = plannerIntake(open, 4);
    expect(picked.map(c => c.action.type)).toEqual(['INSTALL_CARD', 'INSTALL_CARD', 'PLAY_OPERATION_OR_EVENT', 'ADVANCE_CARD', 'DRAW_CARD', 'GAIN_CREDIT']);
    expect([...slots.values()]).toEqual(['econ', 'econ']);
    // Already in K: not added twice
    expect(types([cand('DRAW_CARD', 7), ...order().filter(c => c.action.type !== 'DRAW_CARD')])).toEqual(['DRAW_CARD', 'INSTALL_CARD', 'INSTALL_CARD', 'PLAY_OPERATION_OR_EVENT', 'GAIN_CREDIT']);
  });
});
