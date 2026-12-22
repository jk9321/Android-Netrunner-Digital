/**
 * A breaker that spends its own counters and earns them back (Audrey v2) prices its first counter apart from the later
 * ones (CardAI firstCounter): one step, read where the counter is held, earned and spent (counterValues.ts counterSteps),
 * and in no standing price of ice. Rules (Comprehensive Rules v26.03): 7.1.5 (an accessed card is trashed by paying its
 * trash cost), 1.16.1 (a cost is paid in full: a break needs its counters).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, createCardInstance, findCardAnywhere } from '../src/core';
import { accessTrash, type BreachPurse } from '../src/ai/accessPrices';
import { bestBreakPlan, planCost } from '../src/ai/breakPlans';
import { counterSteps, countersWorth } from '../src/ai/counterValues';
import { evaluate } from '../src/ai/evaluate';
import { runSuccess, stealOdds } from '../src/ai/effectValues';
import { iceStop, iceWorth, placedIceWorth } from '../src/ai/iceValues';
import { runLine } from '../src/ai/runner/runLine';
import { runOutcome, runRow } from '../src/ai/runner/read';
import { breachMemoKey, endParts, outsidePrice, steppedCards, type BreachMemo } from '../src/ai/runner/walkWorth';
import { gatherRun } from '../src/ai/runner/walkView';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, setIdentity, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const AUDREY = '34004'; // "Hosted virus counter: Break up to 2 subroutines." "Whenever you trash a card you are accessing, place 1 virus counter on this program."
const BOTULUS = '30005'; // a trojan: hosted virus counters break subroutines of its host
const FRONT_COMPANY = '34041'; // asset, worth trashing with no counter earned
const TUCANA = '34064'; // upgrade, the same
const PALISADE = '30072'; // barrier, 1 subroutine
const BRAN = '30039'; // barrier, 3 subroutines: two of Audrey's counters
const STARTER_ID = '30076'; // no trash reward
const FIRST = 10;

function board(virus: number, setup?: (s: GameState) => void): GameState {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 10;
  setIdentity(s, 'runner', STARTER_ID);
  installProgramForTest(s, AUDREY);
  audrey(s).tokens = { ...audrey(s).tokens, virus };
  setup?.(s);
  return s;
}
const audrey = (s: GameState): CardInstance => s.runner.rig.programs.find(c => c.cardCode === AUDREY)!;
const asRunner = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);
const purse: BreachPurse = { pool: 10, runOnly: 0, fund: 0, clicks: 2, keptRates: [] };

describe('the step', () => {
  it('the first counter is 10, a later one 0, and a step over the first charges it once', () => {
    const s = board(0);
    const step = (from: number, n: number) => counterSteps(s, audrey(s), 'virus', from, n);
    expect([step(0, 1), step(1, 1), step(0, 3), step(2, 2), step(0, 0)]).toEqual([FIRST, 0, FIRST, 0, 0]);
    expect([0, 1, 2, 3].map(n => countersWorth(board(n), audrey(board(n)), 'virus'))).toEqual([0, FIRST, FIRST, FIRST]);
  });
});

describe('earned', () => {
  const root = (s: GameState) => void installCorpForTest(s, FRONT_COMPANY, 'remote-1', true);
  const trash = (n: number, tolled?: ReadonlySet<string>) => {
    const s = board(n, root);
    return asRunner(s, () => accessTrash(s, s.corp.servers['remote-1'].root[0], purse, s.runner.grip.length, tolled))!.net;
  };
  it('a trash pays the first counter on an empty Audrey only, and once a breach', () => {
    expect(trash(0) - trash(1)).toBeCloseTo(FIRST, 9);
    expect(trash(2)).toBeCloseTo(trash(1), 9);
    expect(trash(0, new Set([AUDREY]))).toBeCloseTo(trash(1), 9);
  });
  it('the ranking\'s row reads it; the after board holds the counter and its price is given back', () => {
    const at = (n: number) => {
      const s = board(n, root);
      return asRunner(s, () => ({ row: runRow(s, 'remote-1', {}).worth, out: runOutcome(s, 'remote-1', {})! }));
    };
    const [empty, one] = [at(0), at(1)];
    expect(empty.row - one.row).toBeCloseTo(FIRST, 9);
    expect(audrey(empty.out.after).tokens.virus).toBe(1);
    expect(audrey(one.out.after).tokens.virus).toBe(2);
    expect(empty.out.worth).toBeCloseTo(one.out.worth, 9);
  });
  it('two trashes in one root place two counters and pay the first once', () => {
    const two = (n: number) => {
      const s = board(n, b => {
        root(b);
        installCorpForTest(b, TUCANA, 'remote-1', true);
      });
      return asRunner(s, () => ({ row: runRow(s, 'remote-1', {}).worth, after: audrey(runOutcome(s, 'remote-1', {})!.after).tokens.virus }));
    };
    expect(two(0).row - two(1).row).toBeCloseTo(FIRST, 9);
    expect(two(0).after).toBe(2);
  });
});

describe('spent', () => {
  const iced = (code: string, n: number) => {
    const s = board(n, b => void installIceForTest(b, code, 'rd'));
    return asRunner(s, () => ({ line: runLine(s, 'rd', {}), plan: bestBreakPlan(s, s.corp.servers.rd.ice[0], code === BRAN ? 3 : 1) }));
  };
  it('a break that empties her costs the first counter, one that leaves a counter costs nothing of it', () => {
    const cost = (code: string, n: number) => planCost(iced(code, n).plan!);
    expect(cost(PALISADE, 1) - cost(PALISADE, 2)).toBeCloseTo(FIRST, 9);
    expect(cost(PALISADE, 3)).toBeCloseTo(cost(PALISADE, 2), 9);
    expect(iced(BRAN, 1).plan).toBeNull();
    expect(cost(BRAN, 2) - cost(BRAN, 3)).toBeCloseTo(FIRST, 9);
  });
  it('the line\'s end charges the counters it spent from the ones it leaves', () => {
    const parts = iced(PALISADE, 2).line;
    expect(parts.end!.virus).toEqual([1]);
    expect(parts.parts!.counters).toBe(0);
  });
  it('spent on the way in and earned at the end: the trash is priced on the counters the line leaves', () => {
    const at = (n: number) => {
      const s = board(n, b => {
        installIceForTest(b, PALISADE, 'remote-1');
        installCorpForTest(b, FRONT_COMPANY, 'remote-1', true);
      });
      return asRunner(s, () => ({ line: runLine(s, 'remote-1', {}), out: runOutcome(s, 'remote-1', {})! }));
    };
    const [one, two] = [at(1), at(2)];
    expect(one.line.end!.virus).toEqual([0]);
    // (Within half a credit: the card behind this ice is worth a little less to a Runner whose Audrey the line left empty)
    expect(one.line.parts!.breach - two.line.parts!.breach).toBeCloseTo(FIRST, 0);
    expect(one.line.parts!.counters).toBeCloseTo(FIRST, 9);
    expect(one.line.worth).toBeCloseTo(two.line.worth, 0);
    expect(audrey(one.out.after).tokens.virus).toBe(1);
    // The after board holds the counter earned, so the worth beside it gives that step back, from the count the line left
    expect(one.out.worth).toBeCloseTo(two.out.worth, 0);
  });
  it('the breach memo keeps two ends apart that differ in her counters only', () => {
    const s = board(2, b => void installIceForTest(b, PALISADE, 'rd'));
    const end = asRunner(s, () => runLine(s, 'rd', {})).end!;
    const at = steppedCards(s.runner.rig.programs);
    expect(at).toEqual([0]);
    expect(breachMemoKey(end, at)).not.toBe(breachMemoKey({ ...end, virus: [0] }, at));
    expect(breachMemoKey(end)).toBe(breachMemoKey({ ...end, virus: [0] }));
  });
  it('two ends of one question that leave different counts get their own breach price', () => {
    const s = board(2, b => {
      installIceForTest(b, PALISADE, 'remote-1');
      installCorpForTest(b, FRONT_COMPANY, 'remote-1', true);
    });
    asRunner(s, () => {
      const q = gatherRun(s, 'remote-1', {});
      if (typeof q === 'string') throw new Error(q);
      const end = runLine(s, 'remote-1', {}).end!;
      const memo: BreachMemo = new Map();
      const breach = (virus: number) => endParts(s, q, {}, outsidePrice(s, q, {}), s.runner.credits, { ...end, virus: [virus] }, 0, memo).breach;
      const left = breach(1);
      expect(breach(0) - left).toBeCloseTo(FIRST, 0);
    });
  });
});

describe('held: no standing price of ice moves with the count', () => {
  const worth = (code: string, n: number, viewer: 'corp' | 'runner') => {
    const s = board(n, b => void installIceForTest(b, code, 'rd'));
    return inDecision(s, viewer, () => ({ ice: iceWorth(s, s.corp.servers.rd.ice[0], viewer), stop: iceStop(s) }));
  };
  const COUNTS = [0, 1, 2, 3];
  const one = (prices: number[]) => expect(new Set(prices.map(p => p.toFixed(9))).size).toBe(1);
  it.each([['1 subroutine', PALISADE], ['3 subroutines, two counters', BRAN]])('%s: each side reads one price at 0 to 3 counters', (_n, code) => {
    for (const viewer of ['runner', 'corp'] as const) {
      const prices = COUNTS.map(n => worth(code, n, viewer).ice);
      one(prices);
      expect(prices[0]).toBeLessThan(worth(code, 0, viewer).stop);
    }
  });
  it('an ice the Corp could place reads one price at 0 to 3 counters', () => {
    one(COUNTS.map(n => {
      const s = board(n, b => void installCorpForTest(b, FRONT_COMPANY, 'remote-1', true));
      const ice = createCardInstance(s, PALISADE);
      s.corp.hq.push(ice);
      s.corp.credits = 10;
      return inDecision(s, 'corp', () => placedIceWorth(s, ice, s.corp.servers['remote-1'], 0));
    }));
  });
  it('the odds of getting in: none behind ice only she breaks while she is empty, the same from 1 counter on', () => {
    const odds = COUNTS.map(n => {
      const s = board(n, b => {
        for (let i = 0; i < 3; i++) installIceForTest(b, PALISADE, 'remote-1');
        installCorpForTest(b, FRONT_COMPANY, 'remote-1', true);
      });
      return inDecision(s, 'corp', () => ({ run: runSuccess(s, 'remote-1'), steal: stealOdds(s, 'remote-1') }));
    });
    one(odds.slice(1).map(o => o.run));
    one(odds.slice(1).map(o => o.steal));
    expect(odds[0].run).toBeLessThan(odds[1].run);
  });
  it('the Corp\'s board loses the first counter\'s price, and beside it only what the odds of a steal carry', () => {
    const step = (server: string) => {
      const [none, one, two] = [0, 1, 2].map(n => {
        const s = board(n, b => void installIceForTest(b, PALISADE, server));
        return inDecision(s, 'corp', () => evaluate(s, 'corp'));
      });
      expect(two).toBeCloseTo(one, 9);
      return none - one;
    };
    // Ice on Archives guards nothing here; on HQ it guards the agendas in hand, which a refilled Audrey can reach (odds 0.05 to 0.42)
    expect(step('archives')).toBeCloseTo(FIRST, 9);
    expect(step('hq') - FIRST).toBeCloseTo(1.01, 1);
  });
  it('the Runner\'s board gains 10 with the first counter and nothing with the second', () => {
    const value = (n: number) => {
      const s = board(n, b => void installIceForTest(b, PALISADE, 'archives'));
      return asRunner(s, () => evaluate(s, 'runner'));
    };
    expect(value(1) - value(0)).toBeGreaterThan(FIRST - 1);
    expect(value(1) - value(0)).toBeLessThan(FIRST + 6);
    expect(value(2)).toBeCloseTo(value(1), 9);
  });
  it('Botulus is worth the same whatever she holds: what it saves is her counters', () => {
    const value = (n: number) => {
      const s = board(n);
      const host = installIceForTest(s, PALISADE, 'hq');
      const b = findCardAnywhere(s, installProgramForTest(s, BOTULUS))!;
      b.hostedOnId = host;
      b.tokens = { ...b.tokens, virus: 1 };
      return asRunner(s, () => countersWorth(s, b, 'virus'));
    };
    expect(value(0)).toBeGreaterThan(0);
    expect([1, 2, 3].map(value)).toEqual([value(0), value(0), value(0)]);
  });
});
