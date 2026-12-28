import { describe, expect, it } from 'vitest';
import '../src/ai';
import { breachChance, runRate } from '../src/ai/accessRisk';
import { PACE, RUNNER_PACE, facedownBreach, pace } from '../src/ai/effectValues';
import { createCardInstance } from '../src/core';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Audit Step 3 group A (spec-step3-deletions.md, AI-FOLDED-SHELLS): PACE reads as the rates in use. Until beta 5050720
 * the run shares and the 2026-11-06 re-measure were getters laid over older literals (RUN_SHARES, PACE_NOV6); these are
 * the values those getters returned, so the rewrite plays the same.
 */
describe('PACE is the measured pace in use', () => {
  it('pins every rate to its measured value (odds re-count 2026-12-14 for runs, shares, success, breaches, trashes, programs)', () => {
    expect({ ...PACE }).toEqual({
      runs: 1.33,
      hqShare: 0.37,
      rdShare: 0.17,
      archivesShare: 0.05,
      remoteShare: 0.41,
      success: 0.84,
      facedownBreach: 0.08,
      stealOrTrash: 0.36,
      paidTrashes: 0.22,
      agendaEvents: 0.31,
      rezzes: 0.39,
      programInstalls: 0.24,
      iceInHand: 0.6,
      drawTurns: 0.7,
      draws: 0.7,
    });
  });

  it('has no accessors left: each rate is a plain field', () => {
    for (const row of [PACE, RUNNER_PACE])
      for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(row))) {
        expect(d.get, key).toBeUndefined();
        expect(d.writable, key).toBe(true);
      }
  });
});

describe('RUNNER_PACE is the Runner\'s own count, read in its decisions only', () => {
  const s = newGame();
  const asked = <T>(side: 'corp' | 'runner', f: () => T): T => inDecision(s, side, f);

  it('pins every rate to its measured value (924 open Standard games)', () => {
    expect({ ...RUNNER_PACE }).toEqual({
      runs: 1.23,
      hqShare: 0.24,
      rdShare: 0.26,
      archivesShare: 0.08,
      remoteShare: 0.41,
      success: 0.86,
      facedownBreach: 0.155,
      stealOrTrash: 0.34,
      paidTrashes: 0.21,
      agendaEvents: 0.41,
      rezzes: 0.35,
      programInstalls: 0.24,
      iceInHand: 0.6,
      drawTurns: 0.61,
      draws: 0.84,
    });
    expect(RUNNER_PACE.hqShare + RUNNER_PACE.rdShare + RUNNER_PACE.archivesShare + RUNNER_PACE.remoteShare).toBeCloseTo(1, 1);
  });

  it('the side that decides picks the row; outside a decision it is the Corp\'s', () => {
    expect(asked('runner', pace)).toBe(RUNNER_PACE);
    expect(asked('corp', pace)).toBe(PACE);
    expect(pace()).toBe(PACE);
    expect(asked('corp', () => runRate('hq'))).toBe(PACE.runs * PACE.hqShare);
    expect(asked('runner', () => runRate('hq'))).toBe(RUNNER_PACE.runs * RUNNER_PACE.hqShare);
  });

  it('Archives by the pile for the Runner, flat for the Corp', () => {
    const at = (side: 'corp' | 'runner', cards: number) => asked(side, () => facedownBreach(cards));
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(n => at('runner', n))).toEqual([0.09, 0.12, 0.17, 0.25, 0.33, 0.33, 0.45, 0.45]);
    expect([1, 7].map(n => at('corp', n))).toEqual([PACE.facedownBreach, PACE.facedownBreach]);
    s.corp.archives.faceDown = [1, 2, 3].map(() => createCardInstance(s, '30072'));
    expect(asked('runner', () => breachChance(s, 'archives'))).toBe(0.17);
  });
});
