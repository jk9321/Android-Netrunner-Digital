import { PACE, accessWorth, placedCounterWorth } from '../src/ai/effectValues';
import { damageWorth, handSlotGain, scoreHitAfterClock } from '../src/ai/damageClock';
import { DrawWhen, cardRate, perTurn } from '../src/ai/valueModel';

const corpCard = (when: DrawWhen) => cardRate(newGame(), 'corp', when);
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { addCounters, rezCost } from '../src/core/engine/cardEffects';
import { FIRST_COUNTER } from '../src/ai/cards';
import { COUNTER_WORTH, counterWorth, countersWorth, paidOutRate } from '../src/ai/counterValues';
import { installCorpForTest, installIceForTest, newGame, runnerInstall } from './helpers';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

const ANSEL = '30038'; // bioroid sentry, rez 6, three subroutines
const make = (s: GameState, code: string): CardInstance => createCardInstance(s, code);
const worth = (code: string, type: 'credit' | 'virus' | 'power' | 'agenda') => {
  const s = newGame();
  return counterWorth(s, make(s, code), type);
};

describe('counters are worth what they do on their card (value model step 3)', () => {

  it('values Smartware credits less the more are stacked, since it pays out 1 a turn', () => {
    const s = newGame();
    const smartware = make(s, '30033');
    addCounters(smartware, 'credit', 3);
    const three = countersWorth(s, smartware, 'credit');
    expect(three).toBeCloseTo(0.85 + 0.85 ** 2 + 0.85 ** 3);
    addCounters(smartware, 'credit', 3);
    // The next 3 are worth well under the first 3, and under a click for 1 credit each turn
    expect(countersWorth(s, smartware, 'credit') - three).toBeLessThan(1.5);
  });

  it('prices trojan counters by their host', () => {
    let s = newGame();
    const ansel = installIceForTest(s, ANSEL, 'remote-9');
    let botulus: string, tranq: string;
    [s, botulus] = runnerInstall(s, '30004', ansel);
    [s, tranq] = runnerInstall(s, '30017', ansel);
    const prog = (id: string) => s.runner.rig.programs.find(c => c.instanceId === id)!;
    // Botulus's counters are in its host's price (iceValues.ts standingCost; tests/trojanHostPrice.test.ts), not a term of their own
    expect(counterWorth(s, prog(botulus), 'virus')).toBe(0);
    const ice = s.corp.servers['remote-9'].ice[0];
    const tranqWorth = counterWorth(s, prog(tranq), 'virus');
    expect(tranqWorth).toBeCloseTo(ice.isRezzed ? rezCost(s, ice) / 3 : 0.3);
    // A trojan not installed yet (in hand) is priced on the best rezzed ice it could go on, or 0.5 with none rezzed
    const unhosted = { ...prog(tranq), hostedOnId: undefined };
    expect(counterWorth(s, unhosted, 'virus')).toBeCloseTo(ice.isRezzed ? rezCost(s, ice) / 3 : 0.5);
  });

  it('Hippocampic Mechanocytes: its counters add up to the hand slots they give, the first ones winning back core damage', () => {
    for (const core of [0, 1, 2]) {
      const s = newGame();
      s.runner.coreDamage = core;
      const hippo = make(s, '33085');
      // In the grip it holds none yet: priced as the 2 it installs with
      expect(2 * counterWorth(s, hippo, 'power')).toBeCloseTo(handSlotGain(s, 2));
      for (const n of [2, 3, 4]) {
        hippo.tokens.power = n;
        expect(countersWorth(s, hippo, 'power'), `${core} core damage, ${n} counters`).toBeCloseTo(handSlotGain(s, n));
      }
    }
  });

  it('Vantage Point: run-only credits, Lampades by the stealth credits it can use, and the Corp counters by what one does', () => {
    expect(worth('36020', 'credit')).toBeCloseTo(0.9); // Methuselah
    expect(worth('36021', 'credit')).toBeCloseTo(0.9); // Touchstone
    expect(worth('36005', 'power')).toBeCloseTo(0.5); // Lampades with no stealth credits
    expect(worth('36037', 'agenda')).toBeCloseTo(1); // Lotus Haze: moves an upgrade
    expect(worth('36035', 'power')).toBeCloseTo(1.5); // Perfect Recall: protects a card for a run
    expect(worth('36045', 'power')).toBeCloseTo(2); // The Red Room: ends a run
  });

  it('Liberation: each counter by what it does', () => {
    const lib: [string, 'credit' | 'virus' | 'power' | 'agenda'][] = [
      ['34003', 'power'], ['34004', 'virus'], ['34015', 'power'], ['34019', 'credit'], ['34022', 'power'], ['34029', 'credit'],
      ['34030', 'credit'], ['34048', 'power'], ['34058', 'credit'], ['34069', 'power'], ['34081', 'power'], ['34083', 'power'],
      ['34084', 'power'], ['34086', 'power'], ['34087', 'credit'], ['34088', 'power'], ['34089', 'power'], ['34090', 'power'],
      ['34097', 'agenda'], ['34099', 'power'], ['34115', 'credit'], ['34123', 'agenda'],
    ];
    // Audrey v2: a later counter adds nothing, the first is priced apart (tests/firstCounter.test.ts)
    for (const [code, type] of lib) expect(FIRST_COUNTER[code]?.[type] ?? worth(code, type), code).toBeGreaterThan(0);
    expect(worth('34081', 'power')).toBeCloseTo(2); // Malandragem: a bypass
    expect(worth('34089', 'power')).toBeCloseTo(1.7); // Coalescence: 2 credits, no click
    expect(worth('34097', 'agenda')).toBeCloseTo(3); // Lightning Laboratory: 2 ice rezzed free
    expect(Object.keys(COUNTER_WORTH).filter(code => code.startsWith('34')).length).toBe(lib.length);
  });
});

describe('the last hand-set counter rates from what each counter turns into (Jeff, 2026-10-28; plan.counterFormulas)', () => {
  const on = (code: string, type: 'credit' | 'virus' | 'power' | 'agenda', setup?: (s: GameState, card: CardInstance) => void) => {
    const s = newGame();
    const card = make(s, code);
    setup?.(s, card);
    return counterWorth(s, card, type);
  };

  it('Mahkota Langit Grid: a credit when there are rez costs to pay in its server, less when there are none', () => {
    const owed = on('35082', 'credit', (s, grid) => {
      s.corp.servers['remote-1'] = { id: 'remote-1', name: 'remote-1', isRemote: true, ice: [make(s, '30072')], root: [grid] };
    });
    const none = on('35082', 'credit', (s, grid) => {
      s.corp.servers['remote-1'] = { id: 'remote-1', name: 'remote-1', isRemote: true, ice: [], root: [grid] };
    });
    expect(owed).toBe(1);
    expect(none).toBe(0);
  });

  it('Phật Gioan Baotixita: a net damage, most turns an agenda is scored or stolen', () => {
    // The next score's flatline step is the damage clock's; at the chance the Corp can't score then, the whole hit
    const s = newGame();
    expect(on('35051', 'power')).toBeCloseTo(Math.min(1, 2 * PACE.agendaEvents) * scoreHitAfterClock(s, 1));
    expect(scoreHitAfterClock(s, 1)).toBeLessThanOrEqual(damageWorth(s, 1));
  });

  it('AU Co.: two counters draw 2 of 3 cards', () => {
    expect(on('35046', 'power')).toBeCloseTo((2 * corpCard('later') + 0.3) / 2);
  });

  it('Project Ingatan: worth more with a card in Archives to install', () => {
    const empty = on('35038', 'agenda');
    const stocked = on('35038', 'agenda', s => s.corp.archives.faceUp.push(make(s, '30072')));
    expect(stocked).toBeGreaterThan(empty);
  });

  // Dividends brief rev 1 (2026-12-05): a Dividends counter waits its turn (paidOneATurn: one use a discard phase, each
  // card's text); with none hosted, one turn's wait (paidOutRate)
  it("Sericulture Expansion: its best root card's 2 placed advancement counters, 0 with no root card", () => {
    expect(on('35049', 'agenda')).toBe(0);
    let target: CardInstance | undefined;
    const withAgenda = on('35049', 'agenda', s => {
      installCorpForTest(s, '30067', 'remote-1');
      target = s.corp.servers['remote-1'].root[0];
    });
    const s = newGame();
    installCorpForTest(s, '30067', 'remote-1');
    expect(withAgenda).toBeCloseTo(placedCounterWorth(s, s.corp.servers['remote-1'].root[0], 2) * paidOutRate());
    expect(target).toBeDefined();
    expect(withAgenda).toBeGreaterThan(0);
  });

  it('Embedded Reporting: 0 until the board prices a known top card of R&D (tracker F211)', () => {
    expect(on('35059', 'agenda', s => (s.corp.rd = []))).toBe(0);
    expect(on('35059', 'agenda', s => (s.corp.rd = [make(s, '30075')]))).toBe(0); // Hedge Fund
  });

  it('Off the Books: a card, a click and the install saved, a turn away', () => {
    expect(on('35071', 'agenda')).toBeGreaterThan((corpCard('later') + P(K.click)) * paidOutRate());
  });

  it('Next Big Thing: 4 cards for a click, worth less into a full hand', () => {
    const roomy = on('35060', 'agenda', s => (s.corp.hq = []));
    const full = on('35060', 'agenda', s => (s.corp.hq = s.corp.hq.slice(0, 5)));
    // The card rate on the same empty-HQ board: a drawn damage card's worth reads the Corp's next-turn hand (the clock)
    const empty = newGame();
    empty.corp.hq = [];
    expect(roomy).toBeCloseTo(4 * cardRate(empty, 'corp', 'later') - P(K.click));
    expect(full).toBeLessThan(roomy);
  });

  it('Proprionegation: the steal it stops on a scoring server, more as the Runner nears 7', () => {
    const early = on('35048', 'agenda');
    const late = on('35048', 'agenda', s => (s.runner.score = 5));
    expect(late).toBeGreaterThan(early);
  });

  it('Azimat: worth a credit only as often as there are trash costs to pay', () => {
    expect(on('35029', 'credit')).toBeLessThan(1);
    expect(on('35029', 'credit')).toBeGreaterThan(0);
  });

  it('Red Team, Side Hustle, Pennyshaver: credits less the click or the wait to take them', () => {
    expect(on('30018', 'credit')).toBeLessThan(1);
    expect(on('35034', 'credit', (_s, c) => addCounters(c, 'credit', 5))).toBeGreaterThan(on('35034', 'credit'));
    expect(on('30014', 'credit', (_s, c) => addCounters(c, 'credit', 4))).toBeGreaterThan(on('30014', 'credit'));
  });

  it('Leech: what a +1 boost costs on the cheapest breaker in the rig', () => {
    const none = on('30008', 'virus', s => (s.runner.rig.programs = []));
    const cleaver = on('30008', 'virus', s => (s.runner.rig.programs = [make(s, '30006')])); // 2 credits: +1 strength
    expect(none).toBeCloseTo(0.5 * P(K.payoutClickWait));
    expect(cleaver).toBeCloseTo(2 * P(K.payoutClickWait));
  });

  it('Hantu: +2 strength is worth more against a sentry stronger than it', () => {
    const strong = on('35008', 'virus', s => {
      installIceForTest(s, ANSEL, 'hq'); // rezzed, strength 4
    });
    expect(strong).toBeGreaterThan(on('35008', 'virus'));
  });

  it('Devadatta Drone: one more R&D access, on the next R&D breach (ai-runner-fixes: the first breach at the R&D pace)', () => {
    const s = newGame();
    const p = PACE.runs * PACE.rdShare * PACE.success;
    expect(on('35031', 'power')).toBeCloseTo(perTurn(s, p * accessWorth(s, 'rd'), 'runner', 0, Infinity, 1, 1 - p));
    expect(on('35031', 'power')).toBeLessThan(accessWorth(s, 'rd')); // a counter is never worth more than the access it buys now
  });

  it('Cacophony: half of sabotage 3, the Corp picking its worst cards', () => {
    expect(on('35010', 'power')).toBeCloseTo(0.75 * corpCard('now'));
  });
});
