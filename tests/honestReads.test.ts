import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
// The whole AI, so the Corp owners find corpPorts filled (the swallowed-throw sink found them unloaded: lever G ruling 1)
import '../src/ai';
import { muWorth } from '../src/ai/effectValues';
import { asSide } from '../src/ai/pricing';
import { newGame } from './helpers';

/**
 * Hidden information (comprehensive rules 10.2.2a: "cards in HQ or R&D, cards in the Runner's grip or stack" are hidden;
 * 10.2.2b: a player can't learn them without a game effect; 10.2.3a: only the counts are open). Jeff's rule: the Corp AI
 * may know both deck lists, never what is in a hand or the draw order. Spec: netrunner-ai/audit-fixes/spec-honest-reads.md.
 */

const CLEAVER = '30006'; // fracter
const FILLER = '30020'; // Creative Commission

const runnerCards = (s: GameState, codes: string[]) => codes.map(code => createCardInstance(s, code));

// The breakerReach and tankPreps describes went with the ranking's hold count (Step 4 Stage C7); the hold owner that
// replaced them reads no grip and no R&D order (tests/corpOwners.test.ts, serverHold, 10.2.2a). The moneyPick describe
// (its draws not counted on) went with moneyPick (untangle U3-del); the Corp's decision view deals R&D's order
// (turnPlanner.ts corpDecisionView), which holds the 10.2.2a point for every question.

describe('muWorth counts only the grip programs the Corp was shown when the Corp decides (rules 10.2.2a)', () => {
  // Five Cleavers (1 MU each) against the base 4 MU: the grip needs more memory than the rig has
  const grip = (programs: boolean, seen = false) => {
    const s = structuredClone(newGame());
    s.runner.knownToCorp = [];
    s.runner.memoryUnitsUsed = 0;
    s.runner.grip = runnerCards(s, Array.from({ length: 5 }, () => (programs ? CLEAVER : FILLER)));
    if (seen) revealInHand(s, 'runner', s.runner.grip);
    return s;
  };

  it('the Corp prices it the same whatever unseen cards are in the grip', () => {
    expect(asSide('corp', () => muWorth(grip(true)))).toBe(asSide('corp', () => muWorth(grip(false))));
  });

  it('programs the Corp was shown still count, and the Runner still reads its own grip', () => {
    const shown = asSide('corp', () => muWorth(grip(true, true)));
    expect(shown).toBeGreaterThan(asSide('corp', () => muWorth(grip(false))));
    expect(asSide('runner', () => muWorth(grip(true)))).toBe(shown);
    expect(asSide('runner', () => muWorth(grip(true)))).toBeGreaterThan(asSide('runner', () => muWorth(grip(false))));
  });
});
