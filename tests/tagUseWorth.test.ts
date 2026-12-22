/**
 * plan.tagUseWorth (Jeff 12-20, Behold! in The Man Who Seeks Pleasure): the tag clock prices a tag punisher by what its own
 * tag use does (tagUse.ts punisherWorth over tagUseWorth, R-414's per-use price), and the Corp's view counts the punishers its next draw
 * may bring (R&D's contents, corpDrawPool; never the order, rule 10.2.2a). The flat read priced a tag at 0 punish with no
 * punisher in HQ, so the Corp declined Behold!'s tag for 10+ credits with Shipment from Vladisibirsk in R&D.
 * - Corp view, no punisher in HQ, Shipment in R&D: the clock now counts it; off, 0.
 * - Corp view, Retribution in HQ (trash 1 rig card): the same number both ways (its use is the flat read's trashedCardCost).
 * - Runner view: a finite, non-negative loss both ways (its one hidden pool, as before).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { GameState, createCardInstance } from '../src/core';
import { tagLossPerTurn } from '../src/ai/evaluate';
import { tuning } from '../src/ai/synergy';
import { trashedCardCost } from '../src/ai/subroutineCosts';
import { readFileSync } from 'node:fs';
import { punisherWorth, tagScaleWorth, tagUseWorth } from '../src/ai/tagUse';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

const SHIPMENT = '33119'; // Shipment from Vladisibirsk: needs 2 tags, places 4 advancement counters on installed cards
const GREENMAIL = '35070'; // an agenda the counters can go on
const PALISADE = '30072'; // ice on its remote: counters on an open remote's agenda are worth nothing (it is stolen)
const RETRIBUTION = '30065'; // Retribution: needs 1 tag, trashes 1 installed program or piece of hardware
const HEDGE_FUND = '30075'; // no tag use

/** A Runner with `tags` tags and no resources (no basic-action trash), Corp HQ and R&D as given. */
function board(tags: number, hq: string[], rd: string[]): GameState {
  const s = newGame();
  s.runner.tags = tags;
  s.runner.credits = 6;
  s.corp.credits = 8;
  s.activePlayer = 'runner';
  s.runner.clicks = 4;
  s.runner.rig.hardware = [createCardInstance(s, '30003')];
  s.runner.rig.programs = [createCardInstance(s, '30006')];
  s.runner.rig.resources = [];
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  s.corp.rd = rd.map(code => createCardInstance(s, code));
  // An installed agenda behind rezzed ice: a counter-placing use is worth its counters' best place (countersPlacedWorth)
  installIceForTest(s, PALISADE, 'remote1', true);
  installCorpForTest(s, GREENMAIL, 'remote1');
  return s;
}

const saved = tuning.plan.tagUseWorth;
const withFlag = <T>(on: boolean, f: () => T): T => {
  tuning.plan.tagUseWorth = on;
  try {
    return f();
  } finally {
    tuning.plan.tagUseWorth = saved;
  }
};
afterEach(() => {
  tuning.plan.tagUseWorth = saved;
});

describe('plan.tagUseWorth: tag punishers priced by their tag use', () => {
  it('Corp view counts a punisher its next draw may bring (Shipment in R&D, none in HQ)', () => {
    const s = board(2, [HEDGE_FUND, HEDGE_FUND], [SHIPMENT, SHIPMENT, HEDGE_FUND, HEDGE_FUND, HEDGE_FUND, HEDGE_FUND]);
    const off = withFlag(false, () => tagLossPerTurn(s, 'corp'));
    const on = withFlag(true, () => tagLossPerTurn(s, 'corp'));
    expect(off).toBe(0);
    expect(on).toBeGreaterThan(0.5);
    // R&D's contents only: the same cards in another order price the same
    const t = board(2, [HEDGE_FUND, HEDGE_FUND], [HEDGE_FUND, HEDGE_FUND, HEDGE_FUND, HEDGE_FUND, SHIPMENT, SHIPMENT]);
    expect(withFlag(true, () => tagLossPerTurn(t, 'corp'))).toBeCloseTo(on, 9);
  });

  it('Corp view: Retribution in HQ prices as the flat read did (one rig card trashed)', () => {
    const s = board(1, [RETRIBUTION, HEDGE_FUND], [HEDGE_FUND, HEDGE_FUND, HEDGE_FUND]);
    const off = withFlag(false, () => tagLossPerTurn(s, 'corp'));
    const on = withFlag(true, () => tagLossPerTurn(s, 'corp'));
    expect(off).toBeGreaterThan(0);
    expect(on).toBeCloseTo(off, 6);
    expect(on).toBeCloseTo(trashedCardCost(s), 6);
  });

  it('Runner view stays finite and non-negative', () => {
    const s = board(2, [HEDGE_FUND, HEDGE_FUND, HEDGE_FUND], [SHIPMENT, RETRIBUTION, HEDGE_FUND, HEDGE_FUND]);
    for (const on of [false, true]) {
      const v = withFlag(on, () => tagLossPerTurn(s, 'runner'));
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});

/**
 * F314 co-read (R-D): a punisher whose use grows with the tags (IP Enforcement) is priced once. punisherWorth prices each
 * use at its floor (the tags it needs, at least one) and tagScaleWorth alone adds the growth (R-414); before, both held it,
 * so on the n631 board (2 tags, IP Enforcement in HQ) its 16 counted twice in the Corp's view.
 */
describe('a growing tag use is priced once: the level in punisherWorth, the growth in tagScaleWorth', () => {
  const IP_ENFORCEMENT = '35066';
  const isIp = (c: { cardCode: string }) => c.cardCode === IP_ENFORCEMENT;
  it('n631: IP Enforcement at 2 tags counts its use once in each view', () => {
    const s: GameState = JSON.parse(readFileSync('tests/fixtures/adversarial/tag-n631-T3-k1.json', 'utf8'));
    expect(s.runner.tags).toBe(2);
    const corp = tagUseWorth(s, IP_ENFORCEMENT, 2, 'corp');
    expect(corp).toBeGreaterThan(0);
    expect(punisherWorth(s, 'corp', isIp) + tagScaleWorth(s, 'corp', 2)).toBeCloseTo(corp, 9);
    expect(punisherWorth(s, 'runner', isIp)).toBe(0);
    expect(tagScaleWorth(s, 'runner', 2)).toBeLessThanOrEqual(tagUseWorth(s, IP_ENFORCEMENT, 2, 'runner'));
  });
});
