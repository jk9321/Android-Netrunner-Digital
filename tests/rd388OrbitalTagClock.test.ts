import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { ownTurnDamage } from '../src/ai/effectValues';
import { tagLossPerTurn } from '../src/ai/evaluate';
import { installProgramForTest, newGame } from './helpers';

/**
 * R-388 (split-valuation audit S4): a tag use whose whole effect is damage the damage clock carries (Orbital Superiority's
 * 4 meat, End of the Line's 4, Hypoxia's core damage) is priced by the damage clock alone, in both views. Before, the
 * Runner's tag clock also priced Orbital as a punisher (held x trashedCardCost), and both views did so for End of the Line.
 */
const ORBITAL = '30068';
const END_OF_THE_LINE = '33125';
const HEDGE_FUND = '30075'; // no tag use
const UNITY = '30025';
const RETRIBUTION = '30065';

/** newGame(5) with the Runner tagged, one program and no resources, and every Corp card in HQ and R&D swapped to `code`. */
function board(code: string): GameState {
  const s = newGame(5);
  s.runner.tags = 1;
  s.runner.rig.resources = [];
  installProgramForTest(s, UNITY); // a rig card for a punisher to take (trashedCardCost > 0)
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: code }));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: code }));
  return s;
}

describe('R-388: the tag clock leaves damage on the damage clock', () => {
  it("Orbital Superiority adds nothing to the Runner's tag clock, as in the Corp's", () => {
    for (const viewer of ['runner', 'corp'] as const) expect(tagLossPerTurn(board(ORBITAL), viewer)).toBe(tagLossPerTurn(board(HEDGE_FUND), viewer));
  });

  it('End of the Line adds nothing to either tag clock', () => {
    for (const viewer of ['runner', 'corp'] as const) expect(tagLossPerTurn(board(END_OF_THE_LINE), viewer)).toBe(tagLossPerTurn(board(HEDGE_FUND), viewer));
  });

  it("a punisher that isn't damage still counts (Retribution)", () => {
    expect(tagLossPerTurn(board(RETRIBUTION), 'runner')).toBeGreaterThan(tagLossPerTurn(board(HEDGE_FUND), 'runner') + 1);
  });

  it('the damage clock still carries both while the Runner is tagged', () => {
    const s = board(ORBITAL);
    expect(ownTurnDamage(s, ORBITAL)).toBe(4);
    expect(ownTurnDamage(s, END_OF_THE_LINE)).toBe(4);
  });
});
