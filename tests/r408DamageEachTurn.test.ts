// R-408: a card's damage each turn ends the game once (damageClock.ts damageEachTurn). Bladderwort's keep summed a
// flatline over the turns left (perTurn of damageWorth at flatlineWorth): on the Standard board seed 701875 T17 (the
// Runner's grip empty, the Corp on 1 credit) it read 194.95, 1.9x flatlineWorth 104.
import { describe, expect, it } from 'vitest';
import { corpCardValue } from '../src/ai/evaluate';
import { perTurn } from '../src/ai/effectValues';
import { damageEachTurn, damageWorth } from '../src/ai/damageClock';
import { flatlineWorth } from '../src/ai/valueModel';
import { turnsLeft } from '../src/ai/cardProfiles';
import { findCardAnywhere } from '../src/core';
import { installCorpForTest, newGame } from './helpers';

const BLADDERWORT = '33041';

function board(grip: number, corpCredits: number) {
  const s = newGame(7);
  s.runner.grip = s.runner.grip.slice(0, grip);
  s.corp.credits = corpCredits;
  const id = installCorpForTest(s, BLADDERWORT, 'remote-1', true);
  return { s, card: findCardAnywhere(s, id)! };
}

describe('R-408: a damage each turn that flatlines counts the game once', () => {
  // Its keep: the credit a turn (perTurn of 1, at most 1 a turn left) plus the damage, which ends the game once
  it('Bladderwort with the Runner on an empty grip and the Corp on 1 credit: its keep is at most flatlineWorth and its credits', () => {
    const { s, card } = board(0, 1);
    expect(damageWorth(s, 1)).toBe(flatlineWorth(s));
    for (const viewer of ['runner', 'corp'] as const) expect(corpCardValue(card, s, viewer, true)).toBeLessThanOrEqual(flatlineWorth(s) + turnsLeft(s));
  });

  it('the lethal case is the chance the damage lands on one of the turns left, times flatlineWorth', () => {
    const { s } = board(0, 1);
    const end = flatlineWorth(s);
    expect(damageEachTurn(s, 1, 1, 0.2)).toBeGreaterThan(0);
    expect(damageEachTurn(s, 1, 1, 0.2)).toBeLessThanOrEqual(end);
    // a smaller share a turn lands less often
    expect(damageEachTurn(s, 1, 0.3, 0.2)).toBeLessThan(damageEachTurn(s, 1, 1, 0.2));
  });

  it('a damage that does not flatline is perTurn of its damageWorth, as before', () => {
    const { s } = board(5, 1);
    expect(damageWorth(s, 1)).toBeLessThan(flatlineWorth(s));
    expect(damageEachTurn(s, 1, 0.3, 'corp')).toBeCloseTo(perTurn(s, 0.3 * damageWorth(s, 1), 'corp'), 10);
  });
});
