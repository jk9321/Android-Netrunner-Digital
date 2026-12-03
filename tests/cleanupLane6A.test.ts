/**
 * Cleanup lane 6 brief A (netrunner-ai/cleanup/lane6/brief-a-small-located.md, rev 0 with the rev 1 rulings; red team
 * adversarial/2026-12-03-cleanup-lane6a/findings.md).
 *
 * F181: a tag punisher's setup (cardPlans.ts tagReady) reads the card entries: a Corp operation whose synergy gives tags, or
 * an agenda that gives them on score. Bigger Picture (35065, "Play only if the Runner is tagged") is out; Oppo Research
 * (34055), See How They Run (34105), Tomorrow's Headline (30052) and Orbital Superiority (30068) are in.
 * F177: hiddenPool.ts centralShare and centralOdds stay shares: the facedown installed ice are `hiddenIce` of the pool's ice
 * codes, so a central card's ice count is taken at the pool's ice share left over, over one denominator (rule 10.2.2a: the
 * Runner can't tell which ice code is installed).
 */
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { isTagger, tagReady } from '../src/ai/cardPlans';
import { newGame } from './helpers';
import '../src/ai';

const inst = (proto: CardInstance, cardCode: string, i: number): CardInstance => ({ ...structuredClone(proto), instanceId: `inst-97${i}`, cardCode, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] });

describe('F181: the tag setup reads card entries', () => {
  /** A new game, the Runner untagged, HQ holding only `codes` and a non-tagging filler. */
  function hq(codes: string[]): GameState {
    const s = newGame(3);
    s.runner.tags = 0;
    const proto = s.corp.hq[0];
    s.corp.hq = [...codes.map((c, i) => inst(proto, c, i)), inst(proto, '30075', 9)];
    return s;
  }

  it('pin 1: Bigger Picture (it needs a tag) is not a setup: tagReady 0.2', () => {
    expect(tagReady(hq(['35065']))).toBe(0.2);
  });
  it('pin 2: Oppo Research in HQ: 0.5', () => {
    expect(tagReady(hq(['34055']))).toBe(0.5);
  });
  it('pin 3: Tomorrow\'s Headline (tags on score) in HQ: 0.5', () => {
    expect(tagReady(hq(['30052']))).toBe(0.5);
  });
  it('tagged is 1 whatever HQ holds', () => {
    const s = hq([]);
    s.runner.tags = 1;
    expect(tagReady(s)).toBe(1);
  });

  it('pin 4: the derived set over the whole card pool', () => {
    const set = ALL_CARDS.filter(c => c.side_code === 'corp' && isTagger({ instanceId: '', cardCode: c.code } as CardInstance))
      .map(c => c.code)
      .sort();
    expect(set).toEqual(['30052', '30057', '30068', '34055', '34105', '36047']);
  });
});
