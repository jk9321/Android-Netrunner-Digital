import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { countersPlacedWorth } from '../src/ai/placedCounters';
import { hqAgendaInstallWorth, playedWorth } from '../src/ai/handValues';
import { advancementRequirement, cardDef } from '../src/core';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { inDecision } from './helpers/pricing';
import { installCorpForTest, newGame } from './helpers';

// countersPlacedWorth: n advancement counters an effect places, at their best place as the viewer sees it: an installed
// root card (placedCounterWorth; a facedown one in the Runner's view by its agenda odds over the pool's agenda mix), or an
// agenda from HQ installed this turn (hqAgendaInstallWorth with the counters less without them).
const ORBITAL = '30068'; // agenda 4/2
const HEDGE_FUND = '30075';

function board(hq: string): GameState {
  const s = newGame(5);
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: hq }));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  return s;
}

describe('countersPlacedWorth: counters an effect places, one price', () => {
  it('an installed agenda: 4 counters on Orbital Superiority are its step to scored (Corp view)', () => {
    const s = board(HEDGE_FUND);
    installCorpForTest(s, ORBITAL, 'remote-1');
    expect(inDecision(s, 'corp', () => countersPlacedWorth(s, 4, 'corp'))).toBeGreaterThan(10);
  });

  it('nothing to place on and no agenda in HQ: 0 (Corp view); an agenda in HQ: its install with the counters less without', () => {
    expect(inDecision(board(HEDGE_FUND), 'corp', () => countersPlacedWorth(board(HEDGE_FUND), 4, 'corp'))).toBe(0);
    const s = board(ORBITAL);
    const card = s.corp.hq[0];
    const req = advancementRequirement(s, card);
    const pts = cardDef(card).agenda_points ?? 1;
    const step = inDecision(s, 'corp', () => hqAgendaInstallWorth(s, req, pts, 4) - hqAgendaInstallWorth(s, req, pts));
    expect(step).toBeGreaterThan(10);
    expect(inDecision(s, 'corp', () => countersPlacedWorth(s, 4, 'corp'))).toBeCloseTo(step, 6);
  });

  it("the hand's agenda reads the same line: playedWorth = hqAgendaInstallWorth with no counters less the click", () => {
    const s = board(ORBITAL);
    const card = s.corp.hq[0];
    const line = inDecision(s, 'corp', () => hqAgendaInstallWorth(s, advancementRequirement(s, card), cardDef(card).agenda_points ?? 1) - P(K.click));
    expect(inDecision(s, 'corp', () => playedWorth(s, card))).toBeCloseTo(line, 6);
  });

  it("the Runner's view: a facedown card's step at its agenda odds, never above the Corp's view of a known agenda", () => {
    const s = board(HEDGE_FUND);
    installCorpForTest(s, ORBITAL, 'remote-1');
    const runner = inDecision(s, 'runner', () => countersPlacedWorth(s, 4, 'runner'));
    expect(runner).toBeGreaterThan(0);
    expect(runner).toBeLessThan(inDecision(s, 'corp', () => countersPlacedWorth(s, 4, 'corp')));
  });
});
