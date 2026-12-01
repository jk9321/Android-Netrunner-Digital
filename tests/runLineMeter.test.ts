/**
 * R-C1 CP2 fix round, light item 3 (brief runner-rework/briefs/rc1-cp2-fix-light.md rev 0; CP2 audit
 * AI-U1W-METER-FRAMECHECK, tracker F153): the frame checks' second walk of a lined run question (runner/runLine.ts, the
 * search walked beside the line pass) is taken off the work meter (walk/traversal.ts walkWork, untangle U1w), so one
 * question moves the meter by the same {q, w} with the checks on (tests, the fuzzer) and off (play, batches).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import type { GameState } from '../src/core';
import { runLine } from '../src/ai/runner/runLine';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { asSide, frameChecks, plan, withPricing } from '../src/ai/pricing';
import { workMark, workSince } from '../src/ai/walk/traversal';
import { installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const PALISADE = '30072';

const honest = <T>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', () => inDecision(s, 'runner', f)));

/** One lined ask on `server` with the frame checks `on`: the meter's move and the answer. */
function measure(s: GameState, server: string, on: boolean) {
  const was = frameChecks.on;
  frameChecks.on = on;
  try {
    return honest(s, () => {
      const view = runnerDecisionView(s);
      const from = workMark();
      const asked = runLine(view, server);
      return { work: workSince(from), asked };
    });
  } finally {
    frameChecks.on = was;
  }
}

describe('F153: a lined run question counts the same on the work meter with the frame checks on or off', () => {
  it('HQ behind a rezzed Palisade: the same {q, w} and the same line either way', () => {
    const s = newGame();
    startRunnerTurn(s);
    installIceForTest(s, PALISADE, 'hq', true);
    const on = measure(structuredClone(s), 'hq', true);
    const offAsk = measure(structuredClone(s), 'hq', false);
    expect(on.asked.line.length).toBeGreaterThan(0); // a lined ask: the line pass ran, and with the checks on the search beside it
    expect(on.work.q).toBeGreaterThan(0);
    expect(on.work).toEqual(offAsk.work);
    expect(on.asked.worth).toBe(offAsk.asked.worth);
  });
});
