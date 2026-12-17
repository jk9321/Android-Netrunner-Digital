import { describe, expect, it } from 'vitest';
import '../src/ai';
import { agentDecision, asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import ROUND_1 from '../src/ai/params/round-1.json';

// R0 split (count-only branch ai-rd-r0-model, never merges): which table the Runner's frames read, by the decision's side.
const R1 = (ROUND_1 as { runner: Record<string, number> }).runner.pointStep1;
const R0 = 8; // round-0 pointStep1
describe('R0 split, R0-model', () => {
  it('the Runner frames in a Runner decision and in a Corp decision read the intended table', () => {
    const own = agentDecision('runner', () => P(K.pointStep1));
    const modelled = agentDecision('corp', () => asSide('runner', () => P(K.pointStep1)));
    const corpOwn = agentDecision('corp', () => P(K.pointStep1));
    expect(own).toBeCloseTo(R1, 6);
    expect(modelled).toBeCloseTo(R0, 6);
    expect(corpOwn).toBeCloseTo(R0, 6); // the Corp side has no round-1 pointStep1: round-0 in both branches
  });
});
