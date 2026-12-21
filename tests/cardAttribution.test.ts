import { beforeAll, describe, expect, it } from 'vitest';
import { CARDS } from '../src/ai/cards';
import { getCardDefinition } from '../src/core';
import { auditCards, flagKeys } from '../scripts/card-attribution/attribution';
import type { Row } from '../scripts/card-attribution/attribution';

/**
 * RULE-ONE-OWNER for card entries. pricerRegistry.test.ts exempts the sets' card entries as per-card formulas; this test
 * checks them by price instead: each card with an AI entry is placed on the audit's neutral boards
 * (scripts/card-attribution/attribution.ts) and every mechanic it declares (damage, tags, access, memory, income, counters, coverage) is driven. A flag is a
 * card whose own term and the mechanic's generic owner both move toward the same side: the mechanic priced twice.
 */

/**
 * Flags known and not yet fixed, keyed `code mechanic`, each with its tracker row. Shrink only: a listed flag that no
 * longer fires fails until it is removed. A new double credit gets fixed in its card entry or owner, not listed here.
 */
const KNOWN_DOUBLES: Record<string, string> = {};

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
    expect(flags.filter(k => !(k in KNOWN_DOUBLES)), 'a card entry and a generic owner both price this mechanic').toEqual([]);
    expect(Object.keys(KNOWN_DOUBLES).filter(k => !flags.includes(k)), 'remove these from KNOWN_DOUBLES').toEqual([]);
  });
});
