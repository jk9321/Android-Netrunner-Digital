import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { ownTurnDamage } from '../src/ai/damageClock';
import { tagDamage, tagLossPerTurn, tagsWorth, tagTaken } from '../src/ai/evaluate';
import { valueLoops } from '../src/ai/valueModel';
import { installCorpForTest, installProgramForTest, newGame } from './helpers';

/**
 * R-388 (split-valuation audit S4): a tag use whose whole effect is damage the damage clock carries (Orbital Superiority's
 * 4 meat, End of the Line's 4, Hypoxia's core damage) is priced by the damage clock alone, in both views. Before, the
 * Runner's tag clock also priced Orbital as a punisher (held x trashedCardCost), and both views did so for End of the Line.
 */
const ORBITAL = '30068';
const END_OF_THE_LINE = '33125';
const HYPOXIA = '33101';
const HEDGE_FUND = '30075'; // no tag use
const UNITY = '30025';
const RETRIBUTION = '30065';
const NICO = '30037';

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

/**
 * A board for the tag priced as if given: `tags` held, `grip` cards, every Corp card in HQ and R&D `code`, and a facedown
 * remote card with 2 counters, so an Orbital Superiority it could be is scorable next Corp turn (R-396: an agenda's damage is a
 * threat only where it can be scored).
 */
function givenBoard(code: string, grip: number, tags = 0): GameState {
  const s = newGame(5);
  s.runner.tags = tags;
  s.runner.rig.resources = [];
  installProgramForTest(s, UNITY);
  s.runner.grip = s.runner.grip.slice(0, grip);
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: code }));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: code }));
  // Facedown, so the Runner can't tell it from an agenda (Nico Campaign on every board, so the boards differ only in the deck)
  const id = installCorpForTest(s, NICO, 'remote-1');
  s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!.advancementCounters = 2;
  return s;
}

describe('R-388 (b): a tag priced as if given carries the damage clock', () => {
  for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) {
    it(`${code}: the tag's price rises as the grip falls, above a deck without the card`, () => {
      const prices = [5, 4, 3, 2].map(grip => tagsWorth(givenBoard(code, grip), 'runner', 1));
      for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
      expect(prices[3]).toBeGreaterThan(tagsWorth(givenBoard(HEDGE_FUND, 2), 'runner', 1));
    });

    it(`${code}: both views read the same damage part, and the tag the same where their tag clocks agree`, () => {
      // No resource and no punisher: both tag clocks lose nothing a turn, so the tag's price is the damage part kept or
      // cleared, the same in both views
      expect(tagDamage(givenBoard(code, 3), 1, 'runner')).toBeGreaterThan(0);
      const runner = tagsWorth(givenBoard(code, 3), 'runner', 1);
      expect(tagsWorth(givenBoard(code, 3), 'corp', 1)).toBeCloseTo(runner, 9);
      expect(runner).toBeGreaterThan(tagsWorth(givenBoard(HEDGE_FUND, 3), 'runner', 1));
    });
  }

  it('an Orbital Superiority that cannot be scored next Corp turn adds no damage part (R-396)', () => {
    const s = givenBoard(ORBITAL, 3);
    for (const sv of Object.values(s.corp.servers)) for (const c of sv.root) c.advancementCounters = 0;
    expect(tagDamage(s, 1, 'runner')).toBe(0);
  });

  it('tags the Runner has are left to the board clock (no damage part); a deck without the cards reads none', () => {
    for (const viewer of ['runner', 'corp'] as const) expect(tagsWorth(givenBoard(ORBITAL, 3, 1), viewer)).toBe(tagsWorth(givenBoard(HEDGE_FUND, 3, 1), viewer));
    expect(tagDamage(givenBoard(HEDGE_FUND, 3), 1, 'runner')).toBe(0);
  });

  it('a Runner already tagged gains no damage part from another tag (the board clock reads the tags it has)', () => {
    for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) {
      expect(tagDamage(givenBoard(code, 3, 1), 1, 'runner')).toBe(0);
      expect(tagDamage(givenBoard(code, 3), 2, 'runner')).toBeCloseTo(tagDamage(givenBoard(code, 3), 1, 'runner'), 9);
      // tagTaken (two counts' difference): the first tag carries the clock's step, a second one nothing
      expect(tagTaken(givenBoard(code, 3))).toBeGreaterThan(tagTaken(givenBoard(HEDGE_FUND, 3)));
      expect(tagTaken(givenBoard(code, 3, 1))).toBeCloseTo(tagTaken(givenBoard(HEDGE_FUND, 3, 1)), 9);
    }
  });

  it('the damage part does not reach itself', () => {
    const loops = () => valueLoops.get('tagDamage > tagDamage') ?? 0;
    const before = loops();
    for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) tagsWorth(givenBoard(code, 3), 'runner', 2);
    expect(loops()).toBe(before);
  });
});

/**
 * The tagged clock read re-reads only the cards whose entry states a tag use (damageClock taggedThreat, tagsMoveClock):
 * the rest of the board's hits stand. That holds while every Corp-turn damage that reads the Runner's tags is on a card
 * with a tag use; a new card that breaks it fails here.
 */
describe('R-388 (b): only tag-use cards read tags in their Corp-turn damage', () => {
  const reading = Object.entries(CARDS).filter(([, e]) => typeof e?.corpTurnDamage === 'function');

  it('a Corp-turn damage that moves with the tags held is on a card with a tag use', () => {
    const boards = [0, 1, 2, 4].map(tags => givenBoard(HEDGE_FUND, 5, tags));
    const moves = reading.filter(([code]) => new Set(boards.map(s => ownTurnDamage(s, code))).size > 1).map(([code]) => code);
    expect(moves.length).toBeGreaterThan(0); // Orbital Superiority, End of the Line, Hypoxia at least
    expect(moves.filter(code => !CARDS[code]?.tagUse)).toEqual([]);
  });

  it("a Corp-turn damage whose own text reads the Runner's tags is on a card with a tag use", () => {
    const named = reading.filter(([, e]) => /\btags\b/.test(String(e.corpTurnDamage))).map(([code]) => code);
    expect(named).toEqual(expect.arrayContaining([ORBITAL, END_OF_THE_LINE, HYPOXIA]));
    expect(named.filter(code => !CARDS[code]?.tagUse)).toEqual([]);
  });
});
