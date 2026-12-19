import { describe, expect, it } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { ownTurnDamage } from '../src/ai/effectValues';
import { tagDamage, tagLossPerTurn, tagsWorth, tagTaken } from '../src/ai/evaluate';
import { valueLoops } from '../src/ai/valueModel';
import { cont, installCorpForTest, installIceForTest, installProgramForTest, newGame, run, runnerInstall } from './helpers';

/**
 * R-388 (split-valuation audit S4; R-D ruling r-d/r388/ruling.md, option b): a tag use whose whole effect is damage the
 * damage clock carries (Orbital Superiority's 4 meat, End of the Line's 4, Hypoxia's core damage) is the damage clock's,
 * in both views: no tag-clock punisher (before, the Runner's tag clock priced Orbital as held x trashedCardCost, and both
 * views End of the Line and Hypoxia), and a tag priced as if given carries the damage clock's change with that tag
 * (tagDamage, the same number in both views) in the tag clock's loss, kept or cleared as the rest of it.
 */
const ORBITAL = '30068';
const END_OF_THE_LINE = '33125';
const HYPOXIA = '33101';
const HEDGE_FUND = '30075'; // no tag use
const UNITY = '30025';
const RETRIBUTION = '30065';

/** newGame(5), the Runner tagged with one program and no resources, `grip` cards, every Corp card in HQ and R&D `code`. */
function board(code: string, grip = 5, tags = 1): GameState {
  const s = newGame(5);
  s.runner.tags = tags;
  s.runner.rig.resources = [];
  installProgramForTest(s, UNITY); // a rig card for a punisher to take (trashedCardCost > 0)
  s.runner.grip = s.runner.grip.slice(0, grip);
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: code }));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: code }));
  return s;
}

describe('R-388: the tag clock leaves damage to the damage clock', () => {
  for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA])
    it(`${code} adds nothing to either view's tag clock`, () => {
      for (const viewer of ['runner', 'corp'] as const) expect(tagLossPerTurn(board(code), viewer)).toBe(tagLossPerTurn(board(HEDGE_FUND), viewer));
    });

  it("a punisher that isn't damage still counts (Retribution)", () => {
    expect(tagLossPerTurn(board(RETRIBUTION), 'runner')).toBeGreaterThan(tagLossPerTurn(board(HEDGE_FUND), 'runner') + 1);
  });

  it('the damage clock still carries Orbital and End of the Line while the Runner is tagged', () => {
    const s = board(ORBITAL);
    expect(ownTurnDamage(s, ORBITAL)).toBe(4);
    expect(ownTurnDamage(s, END_OF_THE_LINE)).toBe(4);
  });
});

describe('R-388: a tag priced as if given carries the damage clock', () => {
  for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) {
    it(`${code}: the tag's price rises as the grip falls, above a deck without the card`, () => {
      const at = (grip: number) => tagsWorth(board(code, grip, 0), 'runner', 1);
      const prices = [5, 4, 3, 2].map(at);
      for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
      expect(prices[3]).toBeGreaterThan(tagsWorth(board(HEDGE_FUND, 2, 0), 'runner', 1));
    });

    it(`${code}: both views read the same damage part, and the tag the same where their tag clocks agree`, () => {
      // No resource and no punisher on these boards: both views' tag clocks lose nothing a turn, so the tag's price is the
      // damage part kept or cleared, the same in both views
      const part = tagDamage(board(code, 3, 0), 1);
      expect(part).toBeGreaterThan(0);
      const runner = tagsWorth(board(code, 3, 0), 'runner', 1);
      expect(tagsWorth(board(code, 3, 0), 'corp', 1)).toBeCloseTo(runner, 9);
      expect(runner).toBeGreaterThan(tagsWorth(board(HEDGE_FUND, 3, 0), 'runner', 1));
    });
  }

  it('tags the Runner has are left to the board clock (no damage part); a deck without the cards reads none', () => {
    for (const viewer of ['runner', 'corp'] as const) expect(tagsWorth(board(ORBITAL, 3), viewer)).toBe(tagsWorth(board(HEDGE_FUND, 3), viewer));
    expect(tagDamage(board(HEDGE_FUND, 3, 0), 1)).toBe(0);
  });

  it('a Runner already tagged gains no damage part from another tag (the board clock reads the tags it has)', () => {
    for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) {
      expect(tagDamage(board(code, 3, 1), 1)).toBe(0);
      expect(tagDamage(board(code, 3, 0), 2)).toBeCloseTo(tagDamage(board(code, 3, 0), 1), 9);
      // tagTaken (two counts' difference): the first tag carries the clock's step, a second one nothing
      expect(tagTaken(board(code, 3, 0))).toBeGreaterThan(tagTaken(board(HEDGE_FUND, 3, 0)));
      expect(tagTaken(board(code, 3, 1))).toBeCloseTo(tagTaken(board(HEDGE_FUND, 3, 1)), 9);
    }
  });

  it('the damage part does not reach itself', () => {
    const loops = () => valueLoops.get('tagDamage > tagDamage') ?? 0;
    const before = loops();
    for (const code of [ORBITAL, END_OF_THE_LINE, HYPOXIA]) tagsWorth(board(code, 3, 0), 'runner', 2);
    expect(loops()).toBe(before);
  });
});

/** The r294 Hantu board (Doomscroll before Offworld Office); `withoutOrbital`: the Corp's Orbital copies are Hedge Funds. */
const aiAction = (s: GameState): GameAction => createAgent('runner', 'normal').chooseAction(structuredClone(s));
function hantuBoard(withoutOrbital: boolean, grip?: number): { s: GameState; hantu: string } {
  let [s, hantu] = runnerInstall(newGame(), '35008');
  if (grip !== undefined) s.runner.grip = s.runner.grip.slice(0, grip);
  if (withoutOrbital)
    for (const zone of [s.corp.hq, s.corp.rd]) zone.forEach((c, i) => c.cardCode === ORBITAL && (zone[i] = { ...c, cardCode: HEDGE_FUND }));
  installIceForTest(s, '35063', 'remote-1'); // Doomscroll, a sentry, strength 3
  installCorpForTest(s, '30067', 'remote-1'); // Offworld Office, an agenda behind it
  s.runner.credits = 10;
  s = cont(run(s, 'remote-1'));
  return { s, hantu };
}

describe("R-388: Hantu v Doomscroll (r294's board)", () => {
  // Without Orbital the tag alone is not worth Hantu's counter and 3 credits (the Runner lets Doomscroll fire on r294's
  // full grip), so the board that asks for the break is a grip of 2, where its 1 net damage counts
  it('without Orbital in the deck, a grip of 2: Hantu boosts by its ability', () => {
    const { s, hantu } = hantuBoard(true, 2);
    expect(s.activeRun?.phase).toBe('encounter_ice');
    expect(aiAction(s)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: hantu });
  });

  it("with Orbital in the deck, Doomscroll's tag is priced with Orbital's damage: Hantu boosts", () => {
    const { s, hantu } = hantuBoard(false);
    expect(aiAction(s)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: hantu });
  });
});
