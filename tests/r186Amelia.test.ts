/**
 * R-186: Amelia Earhart ("Whenever a run on HQ or R&D ends, if you accessed 3 or more cards during that run, place 1
 * power counter on this resource. When your turn begins, you may remove 3 hosted power counters and trash this
 * resource. If you do, the Corp loses 10[credit].") Her hook prices the counters still to come (3 less the ones held),
 * at half; the ones she holds are countersWorth's on the board (R-143), so a loaded Amelia is not priced twice.
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance } from '../src/core';
import '../src/ai';
import { runnerEffect } from '../src/ai/effectValues';
import { asSide } from '../src/ai/pricing';
import { newGame, startRunnerTurn } from './helpers';

const AMELIA = '34083';

describe('R-186: Amelia Earhart prices the counters still to come', () => {
  const hook = (held: number | undefined) => {
    const s = newGame();
    startRunnerTurn(s);
    const card = createCardInstance(s, AMELIA);
    card.isRezzed = true;
    if (held !== undefined) card.tokens.power = held;
    s.runner.rig.resources.push(card);
    return asSide('runner', () => runnerEffect(s, AMELIA, held === undefined ? undefined : card)!);
  };

  it('falls by a third per counter held, to 0 when loaded; with no card read, all three are still to come', () => {
    const empty = hook(0);
    expect(empty).toBeGreaterThan(0);
    expect(hook(undefined)).toBeCloseTo(empty, 9);
    expect(hook(1)).toBeCloseTo((2 / 3) * empty, 9);
    expect(hook(2)).toBeCloseTo((1 / 3) * empty, 9);
    expect(hook(3)).toBe(0);
  });
});
