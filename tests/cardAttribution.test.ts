import { beforeAll, describe, expect, it } from 'vitest';
import { CARDS } from '../src/ai/cards';
import { getCardDefinition } from '../src/core';
import { auditCards, flagKeys, iceCreditedTwice } from '../scripts/card-attribution/attribution';
import type { Row } from '../scripts/card-attribution/attribution';

/**
 * RULE-ONE-OWNER for card entries. pricerRegistry.test.ts exempts the sets' card entries as per-card formulas; this test
 * checks them by price instead: each card with an AI entry is placed on the audit's neutral boards
 * (scripts/card-attribution/attribution.ts) and every mechanic it declares is driven: damage, tags, access, memory, counters
 * and income. Coverage is in the audit's report only (an icebreaker's own term is 0, so no double can show there). A flag
 * is a card whose own term and the mechanic's generic owner both move toward the same side: the mechanic priced twice
 * (income: the card's term moving with its credits at all). A card that acts on the installed ice (its strength, its rez cost,
 * a trojan on it) has a check of its own: no driver moves it, its effect is there once the ice is.
 */

/**
 * Flags known and not yet fixed, keyed `code mechanic`, each with its tracker row. Shrink only: a listed flag that no
 * longer fires fails until it is removed. A new double credit gets fixed in its card entry or owner, not listed here.
 */
const KNOWN_DOUBLES: Record<string, string> = {};

/**
 * Income flags a card whose own term moves with its side's credits (the slide prices no card of its own). These read the
 * slide through a shared owner, named in each line, not a second price of the credits. Shrink only, like KNOWN_DOUBLES;
 * a new card here names the owner it reads.
 */
const SLIDE_READERS: Record<string, string> = {
  '26023 income (runner)': 'Supercorridor: coreSlotWorth -> cardRate (V4, deckCard)',
  '26095 income (runner)': 'DreamNet: cardRate (V4, deckCard)',
  '35033 income (runner)': 'Knickknack: cardRate (V4, deckCard)',
  '36025 income (runner)': 'Word on the Street: cardRate (V4, deckCard)',
  '35039 income (corp)': "Humanoid Resources: the context's card rate (cardRate, V4)",
  '30037 income (corp)': "Nico Campaign: its profile's payout at payoutSlide (corpCardWorth)",
  '34107 income (corp)': "Charlotte Caçador: its profile's payout at payoutSlide (corpCardWorth)",
  '36057 income (corp)': "Luana Campos: its profile's payout at payoutSlide (corpCardWorth)",
  '26050 income (corp)': "Congratulations!: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '30073 income (corp)': "Tithe: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '33037 income (corp)': "Wave: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '33109 income (corp)': "Vampyronassa: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '33124 income (corp)': "Anvil: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '34060 income (corp)': "Valentão: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  '36059 income (corp)': "Flywheel: iceWorth's subroutine prices, corpGainPrice (subroutineCosts.ts SUB_ROWS)",
  // Not a price of the credits: the card text gates its damage on them ("if you have 4 credits or less, do 1 net damage"),
  // so its keep's damage rate (damageEachTurn, the damage clock) is 1 at the audit's 0 credits and 0.3 above 4
  '33041 income (corp)': 'Bladderwort: its damage condition on the Corp credits (bladderwortFires), priced by damageEachTurn',
};

describe('a card that acts on the installed ice is credited for it once', () => {
  it('its own entry and what the ice loses or gains: the board counts the larger, not both', () => {
    const { moved, twice } = iceCreditedTwice();
    // The Tungsten Tailor, K2CP Turbine, Monkeywrench, Fransofia Ward, Vovô Ozetti, Isaac Liberdade: the boards show the
    // effect, so a clean list of doubles means something
    expect(moved.map(m => m.code)).toEqual(expect.arrayContaining(['36003', '33090', '34006', '35021', '34038', '34129']));
    expect(twice.map(t => `${t.title} (${t.view}): own ${t.own.toFixed(2)}, ice ${t.ice.toFixed(2)}, counted ${t.credit.toFixed(2)}`)).toEqual([]);
  });
});

describe('card entries do not price what a generic owner prices (attribution audit)', () => {
  let rows: Row[] = [];
  // About 12 s: 613 cards, two boards, both views
  beforeAll(() => {
    rows = auditCards().rows;
  }, 120_000);

  it('audits every card with an AI entry, without errors', () => {
    const defined = Object.keys(CARDS).filter(c => {
      try {
        return !!getCardDefinition(c);
      } catch {
        return false;
      }
    });
    expect(rows.map(r => r.code).sort()).toEqual(defined.sort());
    expect(rows.filter(r => r.error).map(r => `${r.code}: ${r.error}`)).toEqual([]);
  });

  it('credits no declared mechanic twice (KNOWN_DOUBLES, shrink only)', () => {
    const flags = flagKeys(rows);
    const listed = { ...KNOWN_DOUBLES, ...SLIDE_READERS };
    expect(flags.filter(k => !(k in listed)), 'a card entry and a generic owner both price this mechanic').toEqual([]);
    expect(Object.keys(listed).filter(k => !flags.includes(k)), 'remove these from KNOWN_DOUBLES / SLIDE_READERS').toEqual([]);
  });
});
