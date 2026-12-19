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
import { CardInstance, GameState, cardDef } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { isTagger, tagReady } from '../src/ai/cardPlans';
import { centralOdds, centralShare, onePool, type HiddenPool } from '../src/ai/hiddenPool';
import { tagPunisher } from '../src/ai/evaluate';
import { newGame } from './helpers';
import '../src/ai';

const inst = (proto: CardInstance, cardCode: string, i: number): CardInstance => ({ ...structuredClone(proto), instanceId: `inst-97${i}`, cardCode, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] });
const type = (code: string) => cardDef({ cardCode: code } as CardInstance).type_code;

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
    // Parhelion adds Distributed Tracing (33100, "Give the Runner 1 tag"; playable only after a steal, counted like
    // the other conditional taggers)
    // Midnight Sun adds Mutually Assured Destruction (33064, a tag for each rezzed card it trashes)
    // Uprising adds SYNC Rerouting (26118, a tag on each run begun unless the Runner pays 4)
    expect(set).toEqual(['26118', '30052', '30057', '30068', '33064', '33100', '34055', '34105', '36047']);
  });
});

describe('F177: the central share stays a share', () => {
  const JAGUARUNDI = '34035';
  const board5 = newGame(5);
  const punishes = (code: string) => tagPunisher({ instanceId: '', cardCode: code } as CardInstance, 'runner', board5);

  /** The brief's board: newGame(5), R&D cut to `rd` cards, HQ to `hqN`, Archives empty, `ice` facedown on HQ. */
  function board(rd: number, hqN: number, ice: string[], mod?: (s: GameState) => void): GameState {
    const s = newGame(5);
    s.corp.rd = s.corp.rd.slice(0, rd);
    s.corp.hq = s.corp.hq.slice(0, hqN);
    s.corp.archives = { ...s.corp.archives, faceUp: [], faceDown: [] };
    const proto = s.corp.hq[0];
    s.corp.servers.hq.ice = ice.map((c, i) => ({ ...inst(proto, c, i), faceUp: false }));
    mod?.(s);
    return s;
  }
  /** The share worked from the board: the non-ice codes `which` keeps, and its ice codes at (iceIn - hidden) / iceIn. */
  function expected(p: HiddenPool, which: (code: string) => boolean): number {
    const iceIn = p.codes.filter(c => type(c) === 'ice').length;
    const factor = iceIn > 0 ? Math.max(0, iceIn - p.hiddenIce) / iceIn : 0;
    const hits = p.codes.filter(which);
    const ice = hits.filter(c => type(c) === 'ice').length;
    const n = p.codes.length - Math.min(p.hiddenIce, iceIn);
    return n > 0 ? Math.min(1, (hits.length - ice + ice * factor) / n) : 0;
  }

  it('pin 1: four facedown Jaguarundi on HQ, 3 unseen central cards: the share is 1/3 (was 5/3), held below 1 and rising in HQ', () => {
    const s = board(1, 2, [JAGUARUNDI, JAGUARUNDI, JAGUARUNDI, JAGUARUNDI]);
    const p = onePool(s, 'runner');
    expect(p.hiddenIce).toBe(4);
    // The central punishers among the 3 unseen central cards: 1 here (today's 5/3 was the 4 ice + 1), the ice at 0/4
    expect(p.codes.filter(c => type(c) !== 'ice' && punishes(c)).length).toBe(1);
    const share = centralShare(p, punishes);
    expect(share).toBeCloseTo(1 / 3, 12);
    expect(share).toBeCloseTo(expected(p, punishes), 12);
    const held = (n: number) => 1 - (1 - share) ** n;
    expect(held(2)).toBeCloseTo(1 - (2 / 3) ** 2, 12);
    expect(held(3)).toBeGreaterThan(held(2));
    expect(held(3)).toBeLessThan(1);
  });

  it('pin 2: one Jaguarundi in R&D and two facedown on HQ: the ice count at (3-2)/3', () => {
    const s = board(3, 2, [JAGUARUNDI, JAGUARUNDI], st => {
      st.corp.rd[0] = inst(st.corp.rd[0], JAGUARUNDI, 5);
    });
    const p = onePool(s, 'runner');
    const iceIn = p.codes.filter(c => type(c) === 'ice').length;
    const jag = p.codes.filter(c => c === JAGUARUNDI).length;
    expect(jag).toBe(3);
    const nonIce = p.codes.filter(c => type(c) !== 'ice' && punishes(c)).length;
    const n = p.codes.length - 2;
    expect(centralShare(p, punishes)).toBeCloseTo(Math.min(1, (nonIce + jag * ((iceIn - 2) / iceIn)) / n), 12);
  });

  it('a pool with no ice code: no NaN, the share is the non-ice share; fewer ice codes than hidden: factor 0', () => {
    const noIce: HiddenPool = { codes: ['30075', '30057', '30065'], hiddenIce: 0, removed: [], viewer: 'runner' };
    expect(centralShare(noIce, punishes)).toBeCloseTo(noIce.codes.filter(punishes).length / 3, 12);
    expect(Number.isFinite(centralOdds(noIce).odds)).toBe(true);
    // A sure-card removal took an installed ice's code: 1 ice code, 2 hidden
    const stale: HiddenPool = { codes: ['30075', JAGUARUNDI, '30065', '30067'], hiddenIce: 2, removed: [], viewer: 'runner' };
    expect(centralShare(stale, c => c === JAGUARUNDI)).toBe(0);
    expect(centralOdds(stale).unseen).toBe(3);
    expect(centralOdds(stale).odds).toBeCloseTo(1 / 3, 12);
  });

  it('pin 3: on 200 random boards (seed fixed) both readings are finite, in [0, 1], and held does not fall as HQ grows', () => {
    let seed = 12345;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const ICE = [JAGUARUNDI, '30072', '30073', '30074', '30062'];
    for (let k = 0; k < 200; k++) {
      const s = board(1 + rnd(12), 1 + rnd(5), Array.from({ length: rnd(6) }, () => ICE[rnd(ICE.length)]));
      const p = onePool(s, 'runner');
      for (const which of [punishes, (c: string) => type(c) === 'ice', (c: string) => type(c) === 'operation']) {
        const v = centralShare(p, which);
        expect(Number.isFinite(v) && v >= 0 && v <= 1).toBe(true);
        expect(v).toBeCloseTo(expected(p, which), 12);
        let last = -1;
        for (let n = 0; n <= 8; n++) {
          const held = 1 - (1 - v) ** n;
          expect(held).toBeGreaterThanOrEqual(last);
          last = held;
        }
      }
      const o = centralOdds(p);
      expect(Number.isFinite(o.odds) && o.odds >= 0 && o.odds <= 1).toBe(true);
    }
  });
});
