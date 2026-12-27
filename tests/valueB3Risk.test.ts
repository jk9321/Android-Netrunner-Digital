import { describe, expect, it } from 'vitest';
import '../src/ai';
import { getCardDefinition } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { assetRisk, bareAssetRisk } from '../src/ai/cardProfiles';
import { PAYOUT_RISK } from '../src/ai/payoutRisk';
import { corpEffect } from '../src/ai/effectValues';
import { newGame } from './helpers';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { perTurn } from '../src/ai/valueModel';

/**
 * V-B B3 (brief rev 2, ruling 5 and the mechanism ruling in stage-vb/labels.md): a Corp asset's formula reads the measured
 * risk (assetRisk: bare before install), every other Corp card keeps P(K.payoutCorpBare) until Stage V-C measures one.
 * The credits hosted on a rezzed load asset: tests/loadAssetPrice.test.ts.
 */
describe('V-B B3: the measured risk for Corp assets', () => {
  it("perTurn at the number corpBare is perTurn at 'corp'", () => {
    const state = newGame();
    for (const [x, min, max] of [[1, 0, Infinity], [2.5, 0, 3], [0.7, 2, 4]] as const)
      expect(perTurn(state, x, P(K.payoutCorpBare), min, max)).toBe(perTurn(state, x, 'corp', min, max));
  });

  it('the risk is the owner: payoutWait reads assetRisk, bare moves with the game record', () => {
    const state = newGame();
    expect(assetRisk(state, true)).toBe(PAYOUT_RISK.moneyIced);
    expect(assetRisk(state, false)).toBe(bareAssetRisk(state));
    state.bareAssets = { exposed: 2, trashed: 2 };
    expect(assetRisk(state, false)).toBeCloseTo((3 * PAYOUT_RISK.moneyBare + 2) / 5, 12);
  });

  // F3 (Corp side ruling 2026-11-26 01:47Z, step 0.4): an upgrade moves only through the deck average, whose assets read
  // the risk (Anoetic Void, Malapert Data Vault read cardRate). Before F3 it passed by the old deckAverage key: `at` is a
  // copy with the same id and fingerprint, so the copy was served the original board's deck average
  it("every Corp asset formula that pays over time reads the measured risk; an upgrade moves only through the deck average; no other Corp card moves", () => {
    const state = newGame();
    const formulas = Object.keys(CARDS).filter(code => CARDS[code].corp);
    // With the bare risk set to corpBare, every formula prices as it did before B3: only the assets' risk moved
    const moved: string[] = [];
    const upgrades: string[] = [];
    for (const code of formulas) {
      const now = corpEffect(state, code)?.keep;
      const at = structuredClone(state);
      // exposed n, trashed k with (3 * 0.268 + k) / (3 + n) = 0.06: k = 0.06 * (3 + n) - 0.804, n = 100: k = 5.376
      at.bareAssets = { exposed: 100, trashed: 0.06 * 103 - 3 * PAYOUT_RISK.moneyBare };
      expect(bareAssetRisk(at)).toBeCloseTo(P(K.payoutCorpBare), 12);
      const before = corpEffect(at, code)?.keep;
      if (Math.abs((now ?? 0) - (before ?? 0)) > 1e-9) {
        moved.push(getCardDefinition(code).type_code);
        if (getCardDefinition(code).type_code === 'upgrade') upgrades.push(getCardDefinition(code).title);
      }
    }
    expect(moved.length).toBeGreaterThan(10);
    expect(new Set(moved)).toEqual(new Set(['asset', 'upgrade']));
    // By name: a third upgrade joining fails and is read again. AMAZE Amusements (its tags on a steal) moves only with
    // plan.tagUseWorth on, through the tag price (punishers priced by their use, R&D's contents counted)
    expect(upgrades.sort()).toEqual(['AMAZE Amusements', 'Anoetic Void', 'Malapert Data Vault']);
  });
});
