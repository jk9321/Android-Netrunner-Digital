/**
 * The accesses cards add to a breach (rules 7.3.5b: an ability that lets the Runner access additional cards raises the
 * breach's access limit), counted by one engine owner (run.ts cardBreachAccesses) that the engine's breach and the AI's
 * prices (accessPrices.ts breachAccesses) both read: Docklands Pass, Manuel Lattes de Moura, Eru Ayase-Pessoa's R&D breach
 * on an Archives run, Climactic Showdown's first-breach bonus, and "Pretty" Mary da Silva's offer (a "may").
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createCardInstance, GameState } from '../src/core';
import { cardBreachAccesses } from '../src/core/engine/actions/run';
import { TurnFlag } from '../src/core/engine/cardEffects';
import { breachAccesses } from '../src/ai/accessPrices';
import { breachRest, offeredValueWin, serverValue, serverValueWin } from '../src/ai/breachWorth';
import { hqRunBreach } from '../src/ai/evaluate';
import { asSide } from '../src/ai/pricing';
import { stake } from '../src/ai/corp/pools';
import { runLine } from '../src/ai/runner/runLine';
import { breachMemoKey, type EndBoard } from '../src/ai/runner/walkWorth';
import { inDecision } from './helpers/pricing';
import { cont, keepGoing, answer, installIceForTest, newGame, run, startRunnerTurn } from './helpers';

const DOCKLANDS = '30013';
const ERU = '34007';
const MANUEL = '34075';
const MARY = '34093';
const TWINNING = '33010';
const NICO = '30037';
const DRONE = '35031';
const BUMI = '35041';

function rig(s: GameState, code: string, zone: 'hardware' | 'resources' | 'programs', power = 0): void {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  if (power) c.tokens = { ...c.tokens, power };
  s.runner.rig[zone].push(c);
}
const breachTotal = (s: GameState) => {
  const b = s.activeRun?.breach;
  return b ? b.zoneLeft + b.chosen.length : 0;
};
const nicos = (s: GameState, zone: 'rd' | 'hq', n = 4) => s.corp[zone].unshift(...Array.from({ length: n }, () => createCardInstance(s, NICO)));

describe('cardBreachAccesses: one count of the cards\' extra accesses (rules 7.3.5b)', () => {
  it('Docklands Pass: 1 on the first HQ breach this turn, 0 after; the count changes no state and matches the breach', () => {
    let s = newGame();
    rig(s, DOCKLANDS, 'hardware');
    nicos(s, 'hq');
    const before = structuredClone(s);
    expect(cardBreachAccesses(s, 'hq', 'hq')).toEqual({ forced: 1, offered: 0 });
    expect(s).toEqual(before);
    s = cont(run(s, 'hq'));
    expect(breachTotal(s)).toBe(2);
    expect(cardBreachAccesses(s, 'hq', 'hq').forced).toBe(0);
  });

  it('Climactic Showdown\'s bonus is read without being used; the breach uses it', () => {
    let s = newGame();
    nicos(s, 'rd');
    s.turnFlags[TurnFlag.firstCentralBreachBonus] = 2;
    expect(cardBreachAccesses(s, 'rd', 'rd').forced).toBe(2);
    expect(s.turnFlags[TurnFlag.firstCentralBreachBonus]).toBe(2);
    s = cont(run(s, 'rd'));
    expect(breachTotal(s)).toBe(3);
    expect(s.turnFlags[TurnFlag.firstCentralBreachBonus]).toBeUndefined();
  });

  it('Eru Ayase-Pessoa: 1 more on R&D for a run on Archives at threat 3 only', () => {
    const s = newGame();
    rig(s, ERU, 'resources');
    s.corp.score = 3;
    expect(cardBreachAccesses(s, 'rd', 'archives').forced).toBe(1);
    expect(cardBreachAccesses(s, 'rd', 'rd').forced).toBe(0);
    s.corp.score = 2;
    expect(cardBreachAccesses(s, 'rd', 'archives').forced).toBe(0);
  });

  it('"Pretty" Mary\'s offer: 1 when 2 or more R&D accesses are allowed, asked by her prompt, never added by the engine', () => {
    let s = newGame();
    rig(s, MARY, 'resources');
    nicos(s, 'rd');
    expect(cardBreachAccesses(s, 'rd', 'rd')).toEqual({ forced: 0, offered: 0 });
    expect(cardBreachAccesses(s, 'rd', 'rd', 1)).toEqual({ forced: 0, offered: 1 });
    s = cont(run(s, 'rd'));
    expect(breachTotal(s)).toBe(1);
    let t = newGame();
    rig(t, MARY, 'resources');
    rig(t, MANUEL, 'resources');
    nicos(t, 'rd');
    t.runner.tags = 1;
    expect(cardBreachAccesses(t, 'rd', 'rd')).toEqual({ forced: 1, offered: 1 });
    t = cont(run(t, 'rd'));
    expect(breachTotal(t)).toBe(2);
    expect(breachTotal(keepGoing(answer(t, { kind: 'effect_choice', optionId: 'yes' })))).toBe(3);
  });
});

describe('the AI reads the same count (accessPrices.ts breachAccesses)', () => {
  it('The Twinning\'s counters count on HQ and on R&D', () => {
    const s = newGame();
    rig(s, TWINNING, 'resources', 2);
    expect(breachAccesses(s, 'hq').accesses).toBe(2);
    expect(breachAccesses(s, 'rd').accesses).toBe(2);
    expect(breachAccesses(s, 'archives').accesses).toBe(0);
  });

  it('Docklands Pass and Manuel add at no cost; Mary\'s offer is apart and counts the run\'s own extra accesses', () => {
    const s = newGame();
    rig(s, DOCKLANDS, 'hardware');
    rig(s, MANUEL, 'resources');
    rig(s, MARY, 'resources');
    s.runner.tags = 1;
    expect(breachAccesses(s, 'hq')).toEqual({ accesses: 2, offered: 0, cost: 0 });
    expect(breachAccesses(s, 'rd')).toEqual({ accesses: 1, offered: 1, cost: 0 });
    const u = structuredClone(s);
    u.runner.tags = 0;
    expect(breachAccesses(u, 'rd')).toEqual({ accesses: 0, offered: 0, cost: 0 });
    expect(breachAccesses(u, 'rd', { before: 1 }).offered).toBe(1);
  });

  it('an offered access is a may: the breach is worth the better of taking it and not', () => {
    const s = newGame();
    rig(s, MARY, 'resources');
    nicos(s, 'rd');
    const without = serverValueWin(s, 'rd', 1);
    const taken = serverValueWin(s, 'rd', 2);
    expect(offeredValueWin(s, 'rd', 1, 1).value).toBe(Math.max(without.value, taken.value));
    expect(offeredValueWin(s, 'rd', 1, 0)).toEqual(without);
  });

  it('the Corp\'s next-turn read: Docklands Pass is back after the Runner\'s HQ breach this turn', () => {
    let s = newGame();
    rig(s, DOCKLANDS, 'hardware');
    nicos(s, 'hq');
    s = cont(run(s, 'hq'));
    expect(breachAccesses(s, 'hq').accesses).toBe(0);
    expect(breachAccesses(s, 'hq', { nextTurn: true }).accesses).toBe(1);
    expect(asSide('corp', () => hqRunBreach(s)).accesses).toBe(2);
  });

  it('in a breach under way the engine\'s count rules: the price reads its zoneLeft, never the extra accesses again', () => {
    let s = newGame();
    rig(s, DOCKLANDS, 'hardware');
    nicos(s, 'hq');
    s = cont(run(s, 'hq'));
    const rest = breachRest(s);
    expect(rest?.under).toBeDefined();
    expect(serverValue(s, 'hq', 3, undefined, rest)).toBe(serverValue(s, 'hq', 0, undefined, rest));
  });
});

describe('the walk prices the extra accesses on its end board', () => {
  // Bumi 1.0 rezzed on R&D ("Trash 1 installed program"; no breaker, no click left for its own break), the Runner's only
  // program a Devadatta Drone: the line loses the Drone, so its breach has no Drone access, counters or not
  const droneBoard = (power: number): GameState => {
    const s = newGame();
    startRunnerTurn(s);
    installIceForTest(s, BUMI, 'rd');
    rig(s, DRONE, 'programs', power);
    nicos(s, 'rd');
    s.runner.clicks = 1;
    return s;
  };
  it('a Drone the line loses adds no access (Bumi 1.0, R&D)', () => {
    const live = droneBoard(2);
    const spent = droneBoard(0);
    const a = inDecision(live, 'runner', () => runLine(live, 'rd', {}));
    const b = inDecision(spent, 'runner', () => runLine(spent, 'rd', {}));
    expect(a.reaches).toBe(true);
    expect(a.end?.gone).toEqual([0]);
    expect(a.parts?.breach).toBe(b.parts?.breach);
  });
  // the walk's breach reads Eru's access for the server the run was MADE on (Archives), not the one it breaches (R&D)
  const eruBoard = (threat: number, eru: boolean): GameState => {
    const s = newGame();
    startRunnerTurn(s);
    if (eru) rig(s, ERU, 'resources');
    nicos(s, 'rd');
    s.corp.score = threat;
    return s;
  };
  it('Eru Ayase-Pessoa\'s access on an Archives run that breaches R&D counts at threat 3 only', () => {
    const breach = (threat: number, eru: boolean) => {
      const s = eruBoard(threat, eru);
      const a = inDecision(s, 'runner', () => runLine(s, 'archives', { breachAs: 'rd' }));
      expect(a.reaches).toBe(true);
      return a.parts?.breach ?? 0;
    };
    expect(breach(3, true)).toBeGreaterThan(breach(3, false));
    expect(breach(2, true)).toBe(breach(2, false));
  });
  // "Pretty" Mary offers her access only when 2 or more are allowed: a run that brings its own access (a Jailbreak) has 2
  it('Mary\'s offer counts the run\'s own extra access on R&D', () => {
    const breach = (extraAccesses: number, mary: boolean) => {
      const s = newGame();
      startRunnerTurn(s);
      if (mary) rig(s, MARY, 'resources');
      nicos(s, 'rd');
      const a = inDecision(s, 'runner', () => runLine(s, 'rd', { extraAccesses }));
      expect(a.reaches).toBe(true);
      return a.parts?.breach ?? 0;
    };
    expect(breach(1, true)).toBeGreaterThan(breach(1, false));
    expect(breach(0, true)).toBe(breach(0, false));
  });
  it('the breach memo tells apart ends that lost different rig cards', () => {
    const e = { kind: 'breach', pool: 3, tags: 0, clicks: 1, gone: [0], corp: 5, grip: 4, fund: 0, hosted: 0, stealth: 0, programs: 0, up: [] } as unknown as EndBoard;
    expect(breachMemoKey(e)).not.toBe(breachMemoKey({ ...e, gone: [1] }));
    expect(breachMemoKey(e)).not.toBe(breachMemoKey({ ...e, gone: [] }));
  });
});

describe('the Corp\'s stake of a breach counts the Runner\'s cards\' accesses (corp/pools.ts)', () => {
  it('Docklands Pass: a run the Corp expects on HQ takes its two best agendas, one without it', () => {
    const s = newGame();
    s.corp.hq = ['30069', '30067', NICO].map(code => createCardInstance(s, code));
    expect(asSide('corp', () => stake(s, 'hq')).points).toBe(3);
    rig(s, DOCKLANDS, 'hardware');
    expect(s.activePlayer).toBe('corp');
    expect(asSide('corp', () => stake(s, 'hq')).points).toBe(5);
  });
});
