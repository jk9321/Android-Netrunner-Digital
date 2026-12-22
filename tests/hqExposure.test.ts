import { afterEach, describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance } from '../src/core';
import { agendaWorth, evaluate, hqAgendasExposure } from '../src/ai/evaluate';
import { hqRunStake, serverStake } from '../src/ai/iceValues';
import { HQ_RUNS, RD_RUNS, centralAccess, runRate } from '../src/ai/accessRisk';
import { PACE, runSuccess } from '../src/ai/effectValues';
import { corpPointScale, pointGain, pointValue, progress, stolenAgendaCost } from '../src/ai/valueModel';
import { asSide, valueSet, withPricing } from '../src/ai/pricing';
import { turnsLeft } from '../src/ai/cardProfiles';
import { CARDS } from '../src/ai/cards';
import { tuning } from '../src/ai/synergy';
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

const expected = (s: GameState, held: number) => runRate('hq', s) * centralAccess(s, 'held').hqNow * runSuccess(s, 'hq') * held;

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

  it('an agenda is held while it is in HQ, whatever clicks are left to install it (plan.hqAgendaHeld)', () => {
    const full = hqAgendasExposure(board({ clicks: 0 }), 'corp');
    expect(full).toBeGreaterThan(1);
    expect(hqAgendasExposure(board({ clicks: 3 }), 'corp')).toBeCloseTo(full, 6);
    expect(hqAgendasExposure(board({ clicks: 1 }), 'corp')).toBeCloseTo(full, 6);
  });

  it('switch off: charged only for the agendas the Corp cannot install before the Runner’s turn (one click each)', () => {
    const was = tuning.plan.hqAgendaHeld;
    tuning.plan.hqAgendaHeld = false;
    try {
      const full = hqAgendasExposure(board({ clicks: 0 }), 'corp');
      expect(hqAgendasExposure(board({ clicks: 3 }), 'corp')).toBe(0);
      expect(hqAgendasExposure(board({ clicks: 1 }), 'corp')).toBeCloseTo((2 / 3) * full, 6);
    } finally {
      tuning.plan.hqAgendaHeld = was;
    }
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
      entry.breachAccess = { server: 'hq', counter: 'power', most: 2 };
      expect(hqAgendasExposure(s, 'corp')).toBeCloseTo(3 * one, 6);
    });
  });

  it('in the Runner\'s frame (the frozen Runner\'s read of a Corp board): no term', () => {
    expect(asSide('runner', () => hqAgendasExposure(board(), 'corp'))).toBe(0);
  });
});

describe('HQ’s runs a turn read whether HQ has ice (plan.hqRunsByIce)', () => {
  it('bare HQ_RUNS.bare, iced HQ_RUNS.iced, whatever the ice; no board or switch off: PACE’s flat share', () => {
    expect(runRate('hq', board())).toBe(HQ_RUNS.bare);
    expect(runRate('hq', board({ iced: true }))).toBe(HQ_RUNS.iced);
    expect(runRate('hq')).toBeCloseTo(PACE.runs * PACE.hqShare, 9);
    const was = tuning.plan.hqRunsByIce;
    tuning.plan.hqRunsByIce = false;
    try {
      expect(runRate('hq', board())).toBeCloseTo(PACE.runs * PACE.hqShare, 9);
      expect(runRate('hq', board({ iced: true }))).toBeCloseTo(PACE.runs * PACE.hqShare, 9);
    } finally {
      tuning.plan.hqRunsByIce = was;
    }
  });

  it('R&D the same (plan.rdRunsByIce): bare RD_RUNS.bare, iced RD_RUNS.iced; switch off: PACE’s flat share', () => {
    const s = board();
    expect(runRate('rd', s)).toBe(RD_RUNS.bare);
    installIceForTest(s, PALISADE, 'rd');
    expect(runRate('rd', s)).toBe(RD_RUNS.iced);
    const was = tuning.plan.rdRunsByIce;
    tuning.plan.rdRunsByIce = false;
    try {
      expect(runRate('rd', s)).toBeCloseTo(PACE.runs * PACE.rdShare, 9);
    } finally {
      tuning.plan.rdRunsByIce = was;
    }
  });

  it('a bare HQ stakes more than an iced one in the HQ exposure, before the ice’s pass odds', () => {
    const bare = board();
    const iced = board({ iced: true });
    expect(hqRunStake(bare, 'held') / centralAccess(bare, 'held').hqNow).toBeCloseTo(HQ_RUNS.bare, 9);
    expect(hqRunStake(iced, 'held') / centralAccess(iced, 'held').hqNow).toBeCloseTo(HQ_RUNS.iced, 9);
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
      const hqRuns = runRate('hq', s);
      expect(hqRunStake(s, 'runner')).toBeCloseTo(hqRuns * hqNow, 9);
      expect(serverStake(s, s.corp.servers.hq)).toBeCloseTo(hqRuns * (hqNow + density * Math.max(0, turns - 1)), 9);
      expect(serverStake(s, s.corp.servers.rd)).toBeCloseTo(runRate('rd', s) * density * turns, 9);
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
