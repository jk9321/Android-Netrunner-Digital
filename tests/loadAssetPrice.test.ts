import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CARD_PROFILES, bareAssetRisk, payoutWait, payoutWorth, turnsLeft } from '../src/ai/cardProfiles';
import { corpCardValue } from '../src/ai/evaluate';
import { K } from '../src/ai/params';
import { P } from '../src/ai/pricing';
import { cardRate } from '../src/ai/valueModel';
import type { GameState } from '../src/core';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * A rezzed asset holding credits it pays out over turns has one price, the owner of an effect over turns
 * (cardProfiles.ts payoutWorth): what the credits left will pay, at the risk of being trashed where it sits.
 * Regolith Mining License (30071): "When you rez this asset, load 15 credits onto it. When it is empty, trash it.
 * [click]: Take 3 credits from this asset."
 */
const LOADS = [['Regolith Mining License', '30071'], ['Nico Campaign', '30037'], ['Otto Campaign', '35040'], ['Anthill Excavation Contract', '35072']] as const;

/** A board with `code` rezzed in a remote, `credits` left on it, behind a rezzed ice or bare. */
function board(code: string, credits: number, iced = false): GameState {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote1', true);
  if (iced) installIceForTest(s, '30072', 'remote1');
  asset(s, id).tokens = { credit: credits };
  return s;
}
const asset = (s: GameState, id?: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => !id || c.instanceId === id)!;
const price = (s: GameState, left = false) => corpCardValue(asset(s), s, 'corp', left);

describe('a rezzed load asset is worth what its credits left will pay', () => {
  it.each(LOADS)('%s: the owner’s price, bare, iced and as the Runner would leave it', (_title, code) => {
    const profile = CARD_PROFILES[code];
    for (const iced of [false, true]) for (const left of [false, true]) {
      const s = board(code, profile.load, iced);
      expect(price(s, left)).toBeCloseTo(payoutWorth(profile, turnsLeft(s), profile.load, payoutWait(s, profile, 'corp', iced, left), cardRate(s, 'corp', 'later')), 12);
    }
  });

  it('Regolith falls as its credits go', () => {
    const prices = [15, 12, 9, 6, 3].map(n => price(board('30071', n)));
    for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeLessThan(prices[i - 1]);
    expect(prices[4]).toBeGreaterThan(0);
  });

  it('a Runner who trashes bare assets lowers it; what it would pay if left alone does not move', () => {
    const calm = board('30071', 15), hunted = board('30071', 15);
    hunted.bareAssets = { exposed: 4, trashed: 4 };
    expect(bareAssetRisk(hunted)).toBeGreaterThan(bareAssetRisk(calm));
    expect(price(hunted)).toBeLessThan(price(calm));
    expect(price(hunted, true)).toBe(price(calm, true));
    expect(price(calm, true)).toBeGreaterThan(price(calm));
  });

  it('Regolith’s 3 credits a click count less the click', () => {
    // 5 clicks, 3 credits each: never above their face value less the clicks
    expect(price(board('30071', 15), true)).toBeLessThan(15 - 5 * P(K.click));
  });
});
