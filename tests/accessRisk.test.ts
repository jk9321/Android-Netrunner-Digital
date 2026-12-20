/**
 * The Corp's steal and access risk by server (src/ai/accessRisk.ts, docs/ai-priced-quantities.md AI-RISK-BY-SERVER,
 * tracker F265): how often the Runner gets in (breachChance) and what one breach takes (breachPool), one owner for the
 * readers that each priced it before (corp/pools.ts, centralAccess (then in threatModel.ts), evaluate's Archives rate and HQ exposure).
 *
 * Rules (Comprehensive Rules v26.03): 7.3.2 a breach of Archives turns its facedown cards faceup and the Runner accesses
 * every card there; 7.3.4a-7.3.5a an HQ access is a random card of HQ; 7.4.1 a remote's breach accesses its root.
 */
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance } from '../src/core';
import { breachChance, breachPool, centralAccess, runRate } from '../src/ai/accessRisk';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { PACE, runSuccess, stealOdds } from '../src/ai/effectValues';
import { installCorpForTest, installIceForTest, newGame } from './helpers';
import '../src/ai';

const SEND_A_MESSAGE = '30069'; // 3 points
const OFFWORLD = '30067'; // 2 points
const HEDGE_FUND = '30075';
const PALISADE = '30072';

function board(): GameState {
  const s = newGame();
  s.runner.rig.programs = [];
  s.runner.credits = 5;
  s.activePlayer = 'corp';
  s.corp.clicks = 0;
  s.corp.hq = [createCardInstance(s, OFFWORLD), createCardInstance(s, HEDGE_FUND), createCardInstance(s, HEDGE_FUND)];
  return s;
}
const codes = (cards: { cardCode: string }[]) => cards.map(c => c.cardCode).sort();

describe('breachPool: what one breach takes', () => {
  it("Archives: every agenda there, faceup or facedown, plus the root's (7.3.2)", () => {
    const s = board();
    s.corp.archives.faceDown = [createCardInstance(s, SEND_A_MESSAGE), createCardInstance(s, HEDGE_FUND)];
    s.corp.archives.faceUp = [createCardInstance(s, OFFWORLD)];
    const pool = breachPool(s, 'archives', 'real');
    expect(codes(pool.fixed)).toEqual([OFFWORLD, SEND_A_MESSAGE].sort());
    expect(pool.drawn).toBeUndefined();
  });

  it("a remote: its root's agendas, nothing drawn (7.4.1)", () => {
    const s = board();
    installCorpForTest(s, SEND_A_MESSAGE, 'remote1');
    expect(codes(breachPool(s, 'remote1', 'safe').fixed)).toEqual([SEND_A_MESSAGE]);
  });

  it('HQ: the agendas among its cards, drawn one random card an access (7.3.4a); both views alike with no look-ahead draw', () => {
    const s = board();
    for (const view of ['real', 'safe'] as const) {
      const { fixed, drawn } = breachPool(s, 'hq', view);
      expect(fixed).toEqual([]);
      expect(codes(drawn!.agendas)).toEqual([OFFWORLD]);
      expect(drawn!.size).toBe(3);
      expect(drawn!.unseen).toBe(0);
    }
  });

  it("centralAccess prices one HQ access over breachPool's safe view: its agendas' steal over HQ's size", () => {
    const s = board();
    const { hqNow, density } = centralAccess(s, 'runner');
    const rd = breachPool(s, 'rd', 'safe').drawn!;
    expect(rd.size).toBe(s.corp.rd.length);
    expect(density).toBeGreaterThanOrEqual(0);
    expect(hqNow).toBeGreaterThan(0);
  });
});

describe('runRate: the Runner\'s runs on a server a turn (what the ice protects reads it alone)', () => {
  it("HQ and R&D at PACE's shares, Archives at its breach rate, a remote with an agenda at the measured stealRun", () => {
    expect(runRate('hq')).toBe(PACE.runs * PACE.hqShare);
    expect(runRate('rd')).toBe(PACE.runs * PACE.rdShare);
    expect(runRate('archives')).toBe(PACE.facedownBreach);
    expect(runRate('remote1')).toBe(P(K.stealRun));
    expect(runRate()).toBe(P(K.stealRun));
  });
});

describe('breachChance: how often the Runner gets in on its next turn, each server by its own rule', () => {
  it('Archives at the measured breach rate, HQ and R&D at PACE runs there times a run getting in, a remote at stealOdds', () => {
    const s = board();
    installCorpForTest(s, SEND_A_MESSAGE, 'remote1');
    installIceForTest(s, PALISADE, 'remote1', true);
    expect(breachChance(s, 'archives')).toBe(PACE.facedownBreach);
    expect(breachChance(s, 'hq')).toBeCloseTo(PACE.runs * PACE.hqShare * runSuccess(s, 'hq'), 12);
    expect(breachChance(s, 'rd')).toBeCloseTo(PACE.runs * PACE.rdShare * runSuccess(s, 'rd'), 12);
    expect(breachChance(s, 'remote1')).toBe(stealOdds(s, 'remote1'));
    expect(breachChance(s, 'remote1')).toBeLessThan(1);
    expect(cardDef(s.corp.servers.remote1.root[0]).type_code).toBe('agenda');
  });

  it("Jeff's open-remote rule: an agenda in a remote with no ice is as good as stolen", () => {
    const s = board();
    installCorpForTest(s, SEND_A_MESSAGE, 'remote1');
    expect(breachChance(s, 'remote1')).toBe(1);
  });
});
