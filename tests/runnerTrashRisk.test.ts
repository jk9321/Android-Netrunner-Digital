import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, getCardDefinition } from '../src/core';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports as it loads
import { bareAssetRisk, payoutWorth, profileOf, turnsLeft } from '../src/ai/cardProfiles';
import { CARDS } from '../src/ai/cards';
import { corpEffect } from '../src/ai/effectValues';
import { corpCardValue } from '../src/ai/evaluate';
import { makeTable } from '../src/ai/params';
import { PAYOUT_RISK } from '../src/ai/payoutRisk';
import { withParams } from '../src/ai/pricing';
import { cardRate } from '../src/ai/valueModel';
import { installCorpForTest, installIceForTest, newGame } from './helpers';
import { inDecision } from './helpers/pricing';

/** RULE-HIDDEN-INFO: state.bareAssets counts facedown assets, which the Runner cannot see (rule 10.2.2a). */
describe('the bare-asset record is the Corp\'s to read', () => {
  const board = (record?: GameState['bareAssets']): GameState => ({ ...newGame(), bareAssets: record });

  it('the Runner\'s frame reads the measured rate whatever the record', () => {
    for (const record of [undefined, { exposed: 8, trashed: 0 }, { exposed: 7, trashed: 6 }]) {
      const s = board(record);
      expect(inDecision(s, 'runner', () => bareAssetRisk(s))).toBe(PAYOUT_RISK.moneyBare);
    }
  });

  it('the Corp\'s frame still moves with it', () => {
    const calm = board({ exposed: 8, trashed: 0 });
    const hunted = board({ exposed: 7, trashed: 6 });
    expect(inDecision(calm, 'corp', () => bareAssetRisk(calm))).toBeLessThan(0.1);
    expect(inDecision(hunted, 'corp', () => bareAssetRisk(hunted))).toBeGreaterThan(0.6);
  });
});

/** Trash it now or leave it: the chance the Runner trashes it on a later turn is that same choice, so `left` takes none off. */
const UPGRADES = Object.keys(CARDS).filter(code => CARDS[code].corp && getCardDefinition(code).type_code === 'upgrade');
const READS_SHARED = ['AMAZE Amusements', 'Anoetic Void', 'Increased Drop Rates', 'Malapert Data Vault'];

describe('the Runner\'s trash-or-leave price takes off no later trash', () => {
  const NICO = '30037'; // a profile: its payouts
  const REFUGE = '33033'; // a formula that reads the risk
  const ICE = '33043';
  const board = (code: string, iced = false): { s: GameState; card: CardInstance } => {
    const s = newGame();
    const id = installCorpForTest(s, code, 'remote-9', false);
    if (iced) installIceForTest(s, ICE, 'remote-9', false);
    return { s, card: Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)! };
  };

  it('an unrezzed profiled asset is its payouts, undiscounted, less its rez', () => {
    const { s, card } = board(NICO);
    const profile = profileOf(NICO)!;
    inDecision(s, 'runner', () => {
      const whole = payoutWorth(profile, turnsLeft(s), profile.load, 1, cardRate(s, 'corp', 'later')) - (cardDef(card).cost ?? 0);
      expect(corpCardValue(card, s, 'runner', true)).toBeCloseTo(whole, 9);
    });
  });

  it('a formula asset is priced at no risk, so ice in front does not change what it takes off', () => {
    for (const iced of [false, true]) {
      const { s, card } = board(REFUGE, iced);
      inDecision(s, 'runner', () => {
        const left = corpCardValue(card, s, 'runner', true);
        expect(left).toBeCloseTo(corpEffect(s, REFUGE, false, iced, undefined, false, true)!.keep, 9);
        expect(left).toBeGreaterThan(corpCardValue(card, s, 'runner'));
      });
    }
  });

  it('asked both ways in one decision, in either order, each keeps its own price', () => {
    for (const code of [NICO, REFUGE]) {
      const ask = (order: boolean[]): Map<boolean, number> => {
        const { s, card } = board(code);
        return inDecision(s, 'runner', () => new Map(order.map(left => [left, corpCardValue(card, s, 'runner', left)])));
      };
      const first = ask([true, false, true]);
      const second = ask([false, true, false]);
      expect(first.get(true)).toBe(second.get(true));
      expect(first.get(false)).toBe(second.get(false));
      expect(first.get(true)!).toBeGreaterThan(first.get(false)!);
    }
  });

  it('a board price (not `left`) and the Corp\'s own price keep the risk', () => {
    const { s, card } = board(REFUGE);
    expect(inDecision(s, 'runner', () => corpCardValue(card, s, 'runner'))).toBeCloseTo(inDecision(s, 'runner', () => corpEffect(s, REFUGE)!.keep), 9);
    expect(inDecision(s, 'corp', () => corpCardValue(card, s))).toBeCloseTo(inDecision(s, 'corp', () => corpEffect(s, REFUGE)!.keep), 9);
  });

  it('no upgrade formula looks the later-trash risk up again: its left price does not move with that setting', () => {
    const s = newGame();
    s.runner.score = 2;
    const at = (risk: number, left: boolean) =>
      withParams(makeTable({ payoutCorpBare: risk }), () =>
        inDecision(s, 'runner', () => new Map(UPGRADES.map(code => [code, corpEffect(s, code, false, false, undefined, false, left)!.keep]))));
    const moved = (left: boolean) => {
      const low = at(0.06, left);
      const high = at(0.4, left);
      return UPGRADES.filter(code => Math.abs(low.get(code)! - high.get(code)!) > 1e-9);
    };
    expect(moved(false).length).toBeGreaterThan(5);
    // These read a tag's or a card's shared price, which other cards' payouts move, and no risk of their own (by title: a
    // fifth one joining is read again)
    expect(moved(true).map(code => getCardDefinition(code).title).sort()).toEqual(READS_SHARED);
  });
});
