import { afterEach, describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, createCardInstance, getCardDefinition, getCardScript } from '../src/core';
import { agendaWorth, evaluate, hqAccessPaid, hqAgendasExposure, corpBoardValue } from '../src/ai/evaluate';
import { hqRunStake, serverStake } from '../src/ai/iceValues';
import { centralAccess } from '../src/ai/accessRisk';
import { PACE, runSuccess } from '../src/ai/effectValues';
import { corpPointScale, perTurn, pointGain, pointValue, progress, stolenAgendaCost, turnsLeft } from '../src/ai/valueModel';
import { asSide, valueSet, withPricing } from '../src/ai/pricing';
import { CARDS } from '../src/ai/cards';
import { runnerCardValue } from '../src/ai/cardValues';
import { breachAccessesTaken } from '../src/ai/accessPrices';
import { installIceForTest, newGame } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * HQ exposure: an agenda held in HQ is at risk on the Runner's next turn, each HQ access a random card
 * (rules 7.3.4a, 7.3.5a), as installed agendas (agendaWorth) and Archives agendas (rule 7.3.2) already are.
 */

const PALISADE = '30072';
const CLEARINGHOUSE = '30061';
const AGENDAS = ['30069', '30067', '30060']; // Send a Message 3, Offworld Office 2, Above the Law 2
const DEVADATTA = '35031';

/** A 5-card HQ at the Corp's turn: two non-agendas and three agendas (or three Clearinghouses); a rig with no programs. */
function board(opts: { iced?: boolean; agendas?: boolean; clicks?: number } = {}): GameState {
  const s = newGame();
  s.runner.rig.programs = [];
  s.runner.credits = 5;
  s.activePlayer = 'corp';
  s.corp.clicks = opts.clicks ?? 0;
  const others = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda');
  while (others.length < 5) others.push(createCardInstance(s, CLEARINGHOUSE));
  const rest = opts.agendas === false ? others.slice(2, 5) : AGENDAS.map(code => createCardInstance(s, code));
  s.corp.hq = [...others.slice(0, 2), ...rest];
  if (opts.iced) {
    installIceForTest(s, PALISADE, 'hq');
    installIceForTest(s, PALISADE, 'hq');
  }
  return s;
}

const expected = (s: GameState, held: number) => PACE.runs * PACE.hqShare * centralAccess(s, 'held').hqNow * runSuccess(s, 'hq') * held;

describe('agendas held in HQ are priced at risk (Corp view)', () => {
  it('a bare HQ holding agendas scores below the same HQ holding assets, by the term', () => {
    const agendas = board();
    const assets = board({ agendas: false });
    const term = hqAgendasExposure(agendas, 'corp');
    expect(term).toBeGreaterThan(1);
    expect(term).toBeCloseTo(expected(agendas, 1), 6);
    expect(hqAgendasExposure(assets, 'corp')).toBe(0);
  });

  it('behind ice the Runner cannot get through, about nothing', () => {
    expect(hqAgendasExposure(board({ iced: true }), 'corp')).toBeLessThan(0.1 * hqAgendasExposure(board(), 'corp'));
  });

  it('charged only for the agendas the Corp cannot install before the Runner’s turn (one click each)', () => {
    const full = hqAgendasExposure(board({ clicks: 0 }), 'corp');
    expect(hqAgendasExposure(board({ clicks: 3 }), 'corp')).toBe(0);
    expect(hqAgendasExposure(board({ clicks: 1 }), 'corp')).toBeCloseTo((2 / 3) * full, 6);
  });

  it('on the Runner’s turn, every agenda waits out the rest of it: a turn’s runs, at most one a click left (rules 5.2.7e-f)', () => {
    const at = (clicks: number) => {
      const s = board({ clicks: 3 });
      s.activePlayer = 'runner';
      s.runner.clicks = clicks;
      return s;
    };
    const whole = hqAgendasExposure(at(4), 'corp');
    expect(whole).toBeCloseTo(expected(at(4), 1), 6);
    // Two clicks still make a turn's runs (PACE.runs 1.33); the last click makes one run of them
    expect(hqAgendasExposure(at(2), 'corp')).toBeCloseTo(whole, 6);
    expect(hqAgendasExposure(at(1), 'corp')).toBeCloseTo(whole / PACE.runs, 6);
    expect(hqAgendasExposure(at(0), 'corp')).toBe(0);
  });

  it('a card the Corp drew in a look-ahead is priced by R&D’s make-up before the draw, whatever it is (RULE-HIDDEN-INFO)', () => {
    // The same board twice; a different card of the same R&D drawn into HQ unseen: an agenda, or not
    const drawFrom = (pick: (code: string) => boolean) => {
      const s = board();
      const card = s.corp.rd.find(c => pick(cardDef(c).type_code ?? ''))!;
      const known = s.corp.hq.map(c => c.instanceId);
      s.corp.rd = s.corp.rd.filter(c => c !== card);
      s.corp.hq = [...s.corp.hq, card];
      return withPricing({ known: { corp: valueSet(known), runner: null } }, () => hqAgendasExposure(s, 'corp'));
    };
    expect(drawFrom(t => t === 'agenda')).toBeCloseTo(drawFrom(t => t !== 'agenda'), 9);
  });

  it('the Runner’s view does not read HQ', () => {
    expect(hqAgendasExposure(board(), 'runner')).toBe(0);
    expect(evaluate(board(), 'runner')).toBeCloseTo(evaluate(board({ agendas: false }), 'runner'), 9);
  });

  describe('accesses: the rig’s breachAccess entries raise the random access limit (rule 7.3.5b)', () => {
    const entry = CARDS[DEVADATTA];
    const was = entry.breachAccess;
    afterEach(() => {
      entry.breachAccess = was;
    });
    it('two counters on an HQ entry: three accesses', () => {
      const one = hqAgendasExposure(board(), 'corp');
      const s = board();
      const drone = createCardInstance(s, DEVADATTA);
      drone.tokens = { ...drone.tokens, power: 2 };
      s.runner.rig.hardware.push(drone);
      entry.breachAccess = { servers: ['hq'], counter: 'power', most: 2 };
      expect(hqAgendasExposure(s, 'corp')).toBeCloseTo(3 * one, 6);
    });
  });

  it('in the Runner\'s frame (the frozen Runner\'s read of a Corp board): no term', () => {
    expect(asSide('runner', () => hqAgendasExposure(board(), 'corp'))).toBe(0);
  });
});

describe('one statement for HQ’s run stake and a stolen agenda’s cost (play-identical structure)', () => {
  const boards = () => [board(), board({ iced: true }), board({ agendas: false }), newGame(2), newGame(3)];

  it('the swing is the Corp’s lost gain plus the Runner’s, as serverStake priced it inline', () => {
    for (const s of boards()) {
      for (const points of [1, 2, 3, 2.4]) {
        const scale = corpPointScale();
        const inline = pointValue(progress(s, 'corp') + points, scale) - pointValue(progress(s, 'corp'), scale) + pointGain(progress(s, 'runner'), points);
        expect(stolenAgendaCost(s, points, 'swing')).toBeCloseTo(inline, 9);
        expect(stolenAgendaCost(s, points, 'runner')).toBeCloseTo(pointGain(progress(s, 'runner'), points), 9);
      }
    }
  });

  it('serverStake on HQ and R&D reads the Runner’s points, as before', () => {
    for (const s of boards()) {
      const runnerGain = (code: string) => (cardDef({ cardCode: code } as never).type_code === 'agenda' ? pointGain(progress(s, 'runner'), cardDef({ cardCode: code } as never).agenda_points ?? 1) : 0);
      const pool = s.corp.rd;
      const density = pool.length ? pool.reduce((n, c) => n + runnerGain(c.cardCode), 0) / pool.length : 0;
      const hqNow = s.corp.hq.length ? s.corp.hq.reduce((n, c) => n + runnerGain(c.cardCode), 0) / s.corp.hq.length : 0;
      const turns = turnsLeft(s);
      const hqRuns = PACE.runs * PACE.hqShare;
      expect(hqRunStake(s, 'runner')).toBeCloseTo(hqRuns * hqNow, 9);
      expect(serverStake(s, s.corp.servers.hq)).toBeCloseTo(hqRuns * (hqNow + density * Math.max(0, turns - 1)), 9);
      expect(serverStake(s, s.corp.servers.rd)).toBeCloseTo(PACE.runs * PACE.rdShare * density * turns, 9);
    }
  });
});

describe('the waits read the Corp’s allotted clicks (rules 1.11.2, 5.6.1a)', () => {
  // An installed agenda on the Runner's turn: exposed through this turn, then finished in the Corp's turns at their
  // allotted clicks (nextTurnMoney.ts allottedClicks). No Corp card changes them today: the board sets maxClicks
  const wait = (need: number, maxClicks: number) => {
    const s = newGame();
    s.activePlayer = 'runner';
    s.corp.credits = 20;
    s.corp.maxClicks = maxClicks;
    // A run chance low enough that the plan to finish it is worth its advances (under agendaWorth's floor of 0 a doomed
    // agenda reads 0 at any wait)
    return agendaWorth(s, 0, need, 2, undefined, 0.05);
  };
  it('a 4-advancement agenda waits one Runner turn less for a Corp with 4 clicks a turn', () => {
    expect(wait(4, 4)).toBeGreaterThan(wait(4, 3));
  });
  it('a 2-advancement agenda waits alike at 3 or 4 clicks a turn (one install-and-score turn either way)', () => {
    expect(wait(2, 4)).toBeCloseTo(wait(2, 3), 9);
  });
});

/**
 * "The first time each turn you breach HQ, access 1 additional card" (Docklands Pass), "While you are tagged, whenever you
 * breach HQ or R&D, access 1 additional card" (Manuel Lattes de Moura): the exposure charges the Runner's next turn at the
 * agendas the Corp holds, and the card's entry pays that turn too, so the board counts the larger of the two.
 */
describe('one more HQ access is charged once on the Runner\'s next turn', () => {
  const DOCKLANDS = '30013', MANUEL = '34075';
  function withCard(code: string, opts: Parameters<typeof board>[0] = {}): { s: GameState; bare: GameState; card: CardInstance } {
    const bare = board(opts);
    bare.runner.tags = 1;
    const s = structuredClone(bare);
    const card = createCardInstance(s, code);
    (cardDef(card).type_code === 'hardware' ? s.runner.rig.hardware : s.runner.rig.resources).push(card);
    return { s, bare, card };
  }
  const decided = <T>(s: GameState, side: 'corp' | 'runner', f: () => T): T => asSide(side, () => inDecision(s, side, f));

  for (const code of [DOCKLANDS, MANUEL]) {
    const { title } = getCardDefinition(code);
    it(`${title}: the turns after the next by its entry, the next one by the larger of the entry and the exposure`, () => {
      for (const iced of [false, true]) {
        const { s, bare, card } = withCard(code, { iced });
        decided(s, 'corp', () => {
          const entry = runnerCardValue(code, s, card);
          const turn = perTurn(s, CARDS[code].accessTurn!.hq!(s), 'runner', 0, 1);
          const charged = hqAgendasExposure(s, 'corp') - hqAgendasExposure(bare, 'corp');
          expect(turn).toBeGreaterThan(0);
          expect(turn).toBeLessThan(entry);
          expect(charged).toBeGreaterThan(0);
          expect(hqAccessPaid(s, 'corp')).toBeCloseTo(Math.min(turn, charged), 9);
        });
        const lost = decided(bare, 'corp', () => corpBoardValue(bare, 'corp')) - decided(s, 'corp', () => corpBoardValue(s, 'corp'));
        const charged = decided(s, 'corp', () => hqAgendasExposure(s, 'corp') - hqAgendasExposure(bare, 'corp'));
        expect(lost).toBeCloseTo(charged - decided(s, 'corp', () => hqAccessPaid(s, 'corp')), 6);
      }
    });

    it(`${title}: with no agenda in HQ, and in the Runner's decisions, nothing is taken back`, () => {
      const none = withCard(code, { agendas: false }).s, held = withCard(code).s;
      expect(decided(none, 'corp', () => hqAccessPaid(none, 'corp'))).toBe(0);
      expect(decided(held, 'runner', () => hqAccessPaid(held, 'runner') + hqAccessPaid(held, 'corp'))).toBe(0);
    });
  }

  it('every card the engine gives an HQ access says what a turn of it is in its entry', () => {
    const missing = Object.keys(CARDS).filter(code => {
      const extra = getCardScript(code)?.modifiers?.breachAccesses;
      if (!extra || !CARDS[code].runner) return false;
      const { s, card, bare } = withCard(code);
      return extra(s, card, 'hq', 'hq') > 0 && breachAccessesTaken(s, 'hq', { nextTurn: true }) > breachAccessesTaken(bare, 'hq', { nextTurn: true }) && !CARDS[code].accessTurn?.hq;
    });
    expect(missing).toEqual([]);
  });
});
