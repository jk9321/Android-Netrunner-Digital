// Valuation V-A, known-answer check 2 (red-team ruling 9; brief-stage-va-owners.md rev 2): the cost-once column the
// disagreement log (scripts/value-owners/log.ts) reports for the Corp formula cards reproduces the valuation audit's P3
// (audits/2026-11-16-ai-valuation/probes/v-probes.test.ts, finding VAL-CORP-FORMULA-COST): worth unrezzed less worth
// rezzed, plus the rez cost, is the cost a formula leaves out. 15 cards leave some of it out; the other 33 take it off
// exactly once. The column is f(0) - cost (ruling 10): the formula's worth rezzed, less the cost once. These are the
// numbers V-B's cost correction starts from; when V-B fixes the 15, this table goes to all zeros in the same branch.
import { describe, expect, it } from 'vitest';
import { getCardDefinition } from '../src/core';
import '../src/ai';
import { asSide, tuning } from '../src/ai/synergy';
import { corpEffect } from '../src/ai/effectValues';
import { EFFECT_CODES } from '../src/ai/cards';
import { corpKeepValue, isEconAsset } from '../src/ai/cardValues';
import { CARDS, CARD_VALUES } from '../src/ai/cards';
import { newGame } from './helpers';

/** The audit's P3 gaps, by title (report VAL-CORP-FORMULA-COST). Every other Corp formula card: 0. */
// V-B B2: the 10 linear ones take their cost off in their entries (ruling 18: gap = cost on every board; upgrade slots
// too, whose one reader, corp/rez.ts upgradeValue, clamps at 0). Left, ruled no change (stage-vb/labels.md B2): Hype
// Machine, priced for the free-rez window only (free to rez after an agenda, so its 6 is not taken off); and four
// clamps on the tuning list, each taking its cost off once inside Math.max(0.3, ...) where the 0.3 floor swallows part
const P3_GAPS: Record<string, number> = {
  'Hype Machine': 6,
  Synchrocyclotron: 3,
  'Nihilo Agent': 1,
  'Isaac Liberdade': 2.3,
  'B-1001': 0.8,
};

/**
 * Not in the audit's list, found by this check: Vovô Ozetti takes its cost off once, but inside Math.max(0.3, ...)
 * (cards/liberation.ts), so on newGame(3) at score 0 the unrezzed worth sits on the 0.3 floor and the gap is the part of
 * the cost the floor swallowed. A clamp, not a missing subtraction: the non-linear case of ruling 10, which the log's
 * linearity column reports per card. At score 4 the floor is not reached.
 */
/*
 * V-B B3 (ruling 5): the asset formulas read the measured risk (bareAssetRisk, 0.268 at the prior, for 0.06), so four
 * more assets that take their cost off once inside Math.max(0.3, ...) sit on the same floor unrezzed on this board:
 * Wage Workers, Cybersand Harvester and Hearts and Minds at both scores, Magistrate Revontulet at score 4. The same
 * clamp, not a missing subtraction; on the tuning list with the other floor cases.
 */
/*
 * Parhelion (rough new-set values, 2026-12-02): its 12 Corp formula cards take their cost off once, and two sit on the
 * same floor unrezzed on this board: Nanisivik Grid with Archives empty (nothing to resolve) at both scores, Vera Ivanovna
 * Shuyskaya at score 4 (fewer turns left).
 */
/*
 * Midnight Sun (rough new-set values, 2026-12-07): its 10 Corp formula cards take their cost off once, and four sit on the
 * same floor unrezzed on this board: Trieste Model Bioroids with no rezzed bioroid, Moon Pool and Vladisibirsk City Grid at
 * both scores, Mavirus at score 4. Moon Pool rezzed is a card's worth (cardRate) less its cost, and the Corp prices an ice in
 * R&D installed where its order would put it, with its share of the money (handValues.ts deckPlayedWorth): on this board
 * the draw is worth more at score 0 than at score 4, so the gap is 1.52 and 1.87 (re-counted run pace).
 */
/*
 * Downfall (rough new-set values, 2026-12-07): its 12 Corp formula cards take their cost off once, and one sits on the
 * same floor unrezzed on this board: Letheia Nisei (its one replayed approach is worth less than its cost) at both scores.
 * Uprising (rough new-set values, 2026-12-07): its 9 Corp formula cards take their cost off once, and three sit on the
 * same floor unrezzed on this board, at both scores: Bass CH1R180G4, La Costa Grid and Cayambe Grid (each worth less than
 * its rez cost here).
 */
/*
 * Re-counted run pace (scripts/odds-recount.ts): the floored gaps move (Nanisivik Grid, Letheia Nisei, Moon Pool, Vera
 * Ivanovna Shuyskaya, Mavirus).
 */
/*
 * Counters a card places at their best place (placedCounters.ts keptCountersWorth, the placesCounters fact): this new board
 * has no installed card and no agenda in HQ to take them, so Vladisibirsk City Grid and The Holo Man sit on the floor
 * rezzed as well as unrezzed, and their gap is their whole rez cost (3 and 2).
 */
const FLOORED: Record<number, Record<string, number>> = {
  0: { 'Vovô Ozetti': 0.23, 'Wage Workers': 0.61, 'Cybersand Harvester': 0.51, 'Hearts and Minds': 0.09, 'Nanisivik Grid': 1.27, 'Trieste Model Bioroids': 1.8, 'Moon Pool': 1.52, 'Vladisibirsk City Grid': 3, 'The Holo Man': 2, 'Letheia Nisei': 0.47, 'Bass CH1R180G4': 1.8, 'La Costa Grid': 0.8, 'Cayambe Grid': 0.3 },
  // Vera at score 4: 0.65 (was 0.73) with the Runner deck's breakers priced by what they add to the rig
  // Mavirus at score 4: 0.86 (was 0.92) since its net damage reads the clock through the Corp's hand chance, and 0.78 (Vera Ivanovna
  // Shuyskaya 0.5, was 0.65) since the Runner's cards they take include extra accesses priced on what a steal denies the Corp as well (accessWorth)
  4: { 'Wage Workers': 0.79, 'Cybersand Harvester': 0.69, 'Hearts and Minds': 0.21, 'Magistrate Revontulet': 0.05, 'Nanisivik Grid': 1.27, 'Vera Ivanovna Shuyskaya': 0.5, 'Trieste Model Bioroids': 1.8, 'Moon Pool': 1.87, 'Vladisibirsk City Grid': 3, 'The Holo Man': 2, Mavirus: 0.78, 'Letheia Nisei': 0.47, 'Bass CH1R180G4': 1.8, 'La Costa Grid': 0.8, 'Cayambe Grid': 0.3 },
};

describe('valuation V-A known answers', () => {
  const corpCodes = EFFECT_CODES.filter(c => getCardDefinition(c).side_code === 'corp');

  it('has the 48 Corp formula cards the audit measured, Parhelion\'s 12, Midnight Sun\'s 10, Downfall\'s 12 and Uprising\'s 9', () => {
    expect(corpCodes.length).toBe(48 + 12 + 10 + 12 + 9);
    const titles = new Set(corpCodes.map(c => getCardDefinition(c).title));
    for (const t of Object.keys(P3_GAPS)) expect(titles, t).toContain(t);
  });

  // The audit measured these gaps under the flat tag read: plan.tagUseWorth (Jeff 12-20, Behold!) prices a tag by the
  // deck's own punishers, and newGame(3)'s Corp holds none, so Nihilo Agent's tag (both keeps on the 0.3 floor) and Moon
  // Pool's gap move with it. Read here with the switch off; tests/tagUseWorth.test.ts pins the priced read.
  const flatTags = <T,>(f: () => T): T => {
    const was = tuning.plan.tagUseWorth;
    tuning.plan.tagUseWorth = false;
    try {
      return f();
    } finally {
      tuning.plan.tagUseWorth = was;
    }
  };
  for (const score of [0, 4]) {
    it(`reproduces the P3 cost gaps at score ${score} (5 cards, 0.00 for the other 43)`, () => {
      const s = structuredClone(newGame(3));
      s.corp.score = score;
      const got: Record<string, number> = {};
      for (const code of corpCodes) {
        const def = getCardDefinition(code);
        const unrezzed = flatTags(() => asSide('corp', () => corpKeepValue(code, s)));
        const rezzed = flatTags(() => asSide('corp', () => corpEffect(s, code, true)?.keep ?? NaN));
        got[def.title] = Math.round((unrezzed - rezzed + (def.cost ?? 0)) * 100) / 100;
      }
      const want = Object.fromEntries(Object.keys(got).map(t => [t, P3_GAPS[t] ?? 0]));
      Object.assign(want, FLOORED[score]);
      // the audit printed two decimals and rounded Isaac Liberdade and B-1001 to one in the report
      for (const t of Object.keys(got)) expect(got[t], t).toBeCloseTo(want[t], 1);
      expect(Object.values(got).filter(g => Math.abs(g) >= 0.05).length).toBe(5 + Object.keys(FLOORED[score]).length);
    });
  }

  // V-B B2 (ruling 3): econValue's readers only asked whether it was defined. isEconAsset gives the same answer on every
  // Corp card with an AI entry: these 15, the set econValue was defined for on 15 boards of deals 1001, 2181 and 1641
  // (never 0, never varying by board), measured before econValue was deleted
  // Midnight Sun: Refuge Campaign (an `econ` entry) is the 16th. Downfall: Nanoetching Matrix, Public Health Portal,
  // Daily Quest, Tiered Subscription and Roughneck Repair Squad (`econ` entries)
  it('isEconAsset is true for exactly the 15 cards econValue priced, Refuge Campaign and five Downfall assets', () => {
    const codes = [...new Set([...Object.keys(CARDS), ...Object.keys(CARD_VALUES)])].filter(c => getCardDefinition(c)?.side_code === 'corp');
    expect(codes.filter(isEconAsset).sort()).toEqual(['26034', '26042', '26048', '26049', '26057', '30037', '30053', '30071', '33033', '34033', '34050', '34058', '34099', '34107', '34108', '34115', '35039', '35040', '35062', '35072', '36057']);
  });
});
