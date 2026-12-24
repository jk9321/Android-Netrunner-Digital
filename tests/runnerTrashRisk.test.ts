import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports as it loads
import { bareAssetRisk } from '../src/ai/cardProfiles';
import { PAYOUT_RISK } from '../src/ai/payoutRisk';
import { newGame } from './helpers';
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
