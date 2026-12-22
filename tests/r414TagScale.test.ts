import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { clearBuildTargets, flatlineWorth } from '../src/ai/valueModel';
import { certainHit, flatlineOdds, lifeGrip, ownTurnDamage } from '../src/ai/damageClock';
import { resolvedSubDamage, tagRunWorth, tagScaleWorth, tagUseWorth } from '../src/ai/tagUse';
import { damageClock, tagTaken, tagsWorth } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { pricing } from '../src/ai/pricing';
import { giveCard, installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * R-414 commit 1: extra tags against Corp-turn punishers that scale with tags or need more than one. Unleash ("As an
 * additional cost to play this operation, remove 1 tag. Rez 1 installed piece of ice, ignoring all costs. You may
 * resolve 1 subroutine on that ice.") resolves the best installed ice's subroutine at the tags its cost leaves: with a
 * rezzed Vicsek ("Do X net damage and give the Runner X tags. X is equal to the number of tags the Runner has."), X net
 * damage, on the damage clock as Unleash's own-turn damage. Flatline: more damage than cards in the grip (rules 1.7.2b,
 * 10.4.4). Only a use whose effect GROWS with the tags adds over the fewest it needs (IP Enforcement's X: "remove X
 * tags. Install 1 agenda from the Runner's score area with a printed agenda point value equal to X"); a use that is flat
 * once its need is met (Shipment from Vladisibirsk: "Play only if the Runner has at least 2 tags"; Doomscroll: "Do 2 net
 * damage if the Runner has at least 2 tags") adds nothing past tagLoss's flat price (R-D 12-21 narrow).
 * Step 0 and ruling: netrunner-ai/runner-rework/r-d/r414/.
 */

const UNLEASH = '36044';
const VICSEK = '36042';
const SHIPMENT = '33119';
const SURE_GAMBLE = '30030';
const PALISADE = '30072';
const GREENMAIL = '35070';
const IP_ENFORCEMENT = '35066';
const OFF_THE_BOOKS = '35071';
const DOOMSCROLL = '35063';

beforeEach(() => clearBuildTargets());

/** The Runner's turn with no click left: an empty rig, `grip` Sure Gambles, `tags` tags, iced centrals, no Corp hand. */
function board(grip: number, tags: number, vicsekRezzed = true, vicsek = true): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = [];
  s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, SURE_GAMBLE));
  for (let i = 0; i < grip; i++) giveCard(s, 'runner', SURE_GAMBLE);
  for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, z, true);
  if (vicsek) installIceForTest(s, VICSEK, 'remote1', vicsekRezzed);
  s.corp.rd.push(...s.corp.hq.splice(0));
  startRunnerTurn(s);
  s.runner.clicks = 0;
  s.runner.credits = 0;
  s.runner.tags = tags;
  s.corp.credits = 10;
  return s;
}

/** A card in HQ the Runner surely knows is there (its mark, as an access leaves it: rules 10.2.2b). */
function knownInHq(s: GameState, code: string): void {
  const id = giveCard(s, 'corp', code);
  s.corp.knownToRunner = [...(s.corp.knownToRunner ?? []), { id, code }];
}

describe('R-414: Unleash resolves a rezzed Vicsek at the tags its cost leaves', () => {
  it('6 tags, grip 3, Unleash sure in HQ: 5 net damage, a certain flatline; the clock prices the game', () => {
    const s = board(3, 6);
    knownInHq(s, UNLEASH);
    expect(resolvedSubDamage(s, 5)).toBe(5);
    expect(ownTurnDamage(s, UNLEASH)).toBe(5);
    expect(certainHit(s, 0).hit).toBe(5);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBe(1);
    expect(damageClock(s, 'runner')).toBeCloseTo(flatlineWorth(s), 6);
  });

  it('3 tags, grip 3: 2 net damage does not flatline', () => {
    const s = board(3, 3);
    knownInHq(s, UNLEASH);
    expect(ownTurnDamage(s, UNLEASH)).toBe(2);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBeLessThan(1);
  });

  it("Unleash's damage is the damage clock's only: its tag use prices no damage (no second price)", () => {
    const s = board(3, 6);
    expect(tagUseWorth(s, UNLEASH, 6, 'runner')).toBe(tagUseWorth(s, UNLEASH, 2, 'runner'));
    expect(tagUseWorth(s, UNLEASH, 6, 'corp')).toBe(tagUseWorth(s, UNLEASH, 2, 'corp'));
  });

  it('an unrezzed Vicsek is read by the unseen ice it may be: less than the rezzed copy, more than none (no peeking)', () => {
    const hidden = resolvedSubDamage(board(3, 6, false), 5);
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(5);
  });
});

describe('R-414: only a use that grows with the tags adds over the fewest it needs (tagScaleWorth)', () => {
  it('IP Enforcement in HQ, a 2-point agenda in the Runner\'s score area: the second tag buys its X = 2', () => {
    const s = board(5, 2);
    giveCard(s, 'corp', IP_ENFORCEMENT);
    s.runner.scoreArea.push(createCardInstance(s, OFF_THE_BOOKS));
    expect(tagUseWorth(s, IP_ENFORCEMENT, 1, 'corp')).toBe(0);
    expect(tagUseWorth(s, IP_ENFORCEMENT, 2, 'corp')).toBeGreaterThan(0);
    expect(tagScaleWorth(s, 'corp', 2)).toBeGreaterThan(0);
  });

  it('Shipment from Vladisibirsk in HQ: its use is worth something at 2 tags, but is flat past its need, so adds nothing', () => {
    const s = board(5, 2);
    knownInHq(s, SHIPMENT);
    installIceForTest(s, PALISADE, 'remote2', true);
    installCorpForTest(s, GREENMAIL, 'remote2');
    expect(tagUseWorth(s, SHIPMENT, 2, 'corp')).toBeGreaterThan(0);
    for (const t of [2, 3, 5]) {
      expect(tagScaleWorth(s, 'corp', t)).toBe(0);
      expect(tagScaleWorth(s, 'runner', t)).toBe(0);
    }
  });

  it('a Corp with no such card adds nothing', () => {
    const s = board(5, 4);
    expect(tagScaleWorth(s, 'corp', 4)).toBe(0);
    expect(tagScaleWorth(s, 'runner', 4)).toBe(0);
  });
});

describe('R-414 commit 2: held tags cost the Runner on later runs into ice whose damage grows with them (tagRunWorth)', () => {
  it('a rezzed Vicsek, grip 5: each tag up to the grip + 1 costs a damage step on later runs; past it, nothing more', () => {
    const s = board(5, 3);
    const at = (t: number) => tagRunWorth(s, 'runner', t);
    expect(at(4)).toBeGreaterThan(at(3));
    expect(at(6)).toBeGreaterThan(at(5));
    // Vicsek's X is capped at the grip + 1 by its use: 7 tags and 9 do the same
    expect(at(9)).toBeCloseTo(at(7), 9);
    // the Runner can't clear this turn (no click, no credits): the 4th tag is priced well above the flat 0.10 a tag
    expect(tagTaken(s)).toBeGreaterThan(0.5);
  });

  it('no ice whose damage grows with the tags: nothing added', () => {
    const s = board(5, 3, true, false);
    expect(tagRunWorth(s, 'runner', 6)).toBe(0);
    expect(tagRunWorth(s, 'corp', 6)).toBe(0);
  });

  it('a rezzed Doomscroll (2 net damage at 2+ tags, flat past its need): nothing added at any count', () => {
    const s = board(5, 3, true, false);
    installIceForTest(s, DOOMSCROLL, 'remote1', true);
    for (const t of [1, 2, 3, 6]) {
      expect(tagRunWorth(s, 'runner', t)).toBe(0);
      expect(tagRunWorth(s, 'corp', t)).toBe(0);
    }
  });
});

describe("R-414: inside a decision both terms are read on the root board, at the board's own tag count", () => {
  it("a look-ahead board's tag count, not the root's, sets the price: the same as the board read on its own", () => {
    const root = board(5, 3);
    /** A look-ahead board: a copy of the root (as the planner's boards are) where the Runner has taken 2 more tags. */
    const leaf = () => {
      const s = structuredClone(root);
      s.runner.tags = 5;
      return s;
    };
    const alone = leaf();
    const outside = [5, 6, 7].map(t => tagsWorth(alone, 'runner', t));
    clearBuildTargets();
    const inside = inDecision(root, 'runner', () => {
      expect(pricing().anchor?.root).toBe(root);
      const s = leaf();
      return [5, 6, 7].map(t => tagsWorth(s, 'runner', t));
    });
    inside.forEach((v, i) => expect(v).toBeCloseTo(outside[i], 6));
    expect(tagRunWorth(root, 'runner', 6)).toBeGreaterThan(tagRunWorth(root, 'runner', 5));
    expect(inside[1]).toBeGreaterThan(inside[0]);
  });
});
