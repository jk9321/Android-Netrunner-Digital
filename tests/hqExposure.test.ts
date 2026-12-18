import { afterEach, describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance } from '../src/core';
import { agendaWorth, evaluate, hqAgendasExposure, hqTake, hqWaits } from '../src/ai/evaluate';
import { hqRunStake, serverStake } from '../src/ai/iceValues';
import { centralAccess } from '../src/ai/threatModel';
import { PACE, runSuccess } from '../src/ai/effectValues';
import { corpPointScale, pointGain, pointValue, progress, stolenAgendaCost } from '../src/ai/valueModel';
import { asSide, valueSet, withPricing } from '../src/ai/pricing';
import { turnsLeft } from '../src/ai/cardProfiles';
import { CARDS } from '../src/ai/cards';
import { installIceForTest, newGame } from './helpers';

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

const expected = (s: GameState, held: number) => PACE.runs * PACE.hqShare * centralAccess(s, 'swing').hqNow * runSuccess(s, 'hq') * held;

/** The Runner turns HQ's agendas wait, averaged (hqWaits), each later turn at the chance the agenda was not taken yet
 * (hqTake), the first by the share of a turn left on the Runner's turn. */
const held = (s: GameState) => {
  const take = hqTake(s);
  const first = s.activePlayer === 'runner' ? Math.min(1, s.runner.clicks / PACE.runs) : 1;
  const turns = (w: number) => Array.from({ length: w }, (_, t) => (1 - take) ** t * (t === 0 ? first : 1)).reduce((a, b) => a + b, 0);
  const waits = hqWaits(s);
  return waits.reduce((n, w) => n + turns(w), 0) / waits.length;
};

describe('agendas held in HQ are priced at risk (Corp view)', () => {
  it('a bare HQ holding agendas scores below the same HQ holding assets, by the term', () => {
    const agendas = board();
    const assets = board({ agendas: false });
    const term = hqAgendasExposure(agendas, 'corp');
    expect(term).toBeGreaterThan(1);
    // Three agendas, no clicks left: each waits its install (and the installs and advances ahead of it), so more than one turn
    expect(held(agendas)).toBeGreaterThan(1);
    expect(term).toBeCloseTo(expected(agendas, held(agendas)), 6);
    expect(hqAgendasExposure(assets, 'corp')).toBe(0);
  });

  it('behind ice the Runner cannot get through, about nothing', () => {
    expect(hqAgendasExposure(board({ iced: true }), 'corp')).toBeLessThan(0.1 * hqAgendasExposure(board(), 'corp'));
  });

  it('the Corp’s clicks shorten the wait: an agenda installed this turn waits no Runner turn (hqWaits)', () => {
    const at = (clicks: number) => hqAgendasExposure(board({ clicks }), 'corp');
    expect(at(1)).toBeLessThan(at(0));
    expect(at(3)).toBeLessThan(at(1));
    const s = board({ clicks: 3 });
    expect(hqWaits(s)[0]).toBe(0);
    expect(at(3)).toBeCloseTo(expected(s, held(s)), 6);
  });

  it('on the Runner’s turn, every agenda waits out the rest of it: a turn’s runs, at most one a click left (rules 5.2.7e-f)', () => {
    const at = (clicks: number) => {
      const s = board({ clicks: 3 });
      s.activePlayer = 'runner';
      s.runner.clicks = clicks;
      return s;
    };
    const whole = hqAgendasExposure(at(4), 'corp');
    expect(whole).toBeCloseTo(expected(at(4), held(at(4))), 6);
    // Two clicks still make a turn's runs (PACE.runs 1.33); the last click makes one run of them; none, only the later turns
    expect(hqAgendasExposure(at(2), 'corp')).toBeCloseTo(whole, 6);
    expect(hqAgendasExposure(at(1), 'corp')).toBeCloseTo(whole - expected(at(1), 1 - 1 / PACE.runs), 6);
    expect(hqAgendasExposure(at(0), 'corp')).toBeCloseTo(whole - expected(at(0), 1), 6);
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
    it('two counters on an HQ entry: three accesses a run, and each later turn takes three cards of HQ (hqTake)', () => {
      const s = board();
      const drone = createCardInstance(s, DEVADATTA);
      drone.tokens = { ...drone.tokens, power: 2 };
      s.runner.rig.hardware.push(drone);
      entry.breachAccess = { server: 'hq', counter: 'power', most: 2 };
      expect(hqTake(s)).toBeCloseTo(3 * hqTake(board()), 9);
      expect(hqAgendasExposure(s, 'corp')).toBeCloseTo(3 * expected(s, held(s)), 6);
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
    return agendaWorth(s, 0, need, 2, undefined, 0.5);
  };
  it('a 4-advancement agenda waits one Runner turn less for a Corp with 4 clicks a turn', () => {
    expect(wait(4, 4)).toBeGreaterThan(wait(4, 3));
  });
  it('a 2-advancement agenda waits alike at 3 or 4 clicks a turn (one install-and-score turn either way)', () => {
    expect(wait(2, 4)).toBeCloseTo(wait(2, 3), 9);
  });
});
