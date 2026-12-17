/**
 * R-C1 S item 4 (brief runner-rework/briefs/rc1-s-subroutine-text.md rev 1): the pinned faults, one commit each, each
 * pinned here first (red on the move commit).
 */
import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance } from '../src/core';
import { BLOCK, botulusBreaks, icePrice, runBypasses, subroutineCost, tankDamage } from '../src/ai/runs';
import { iceStrength } from '../src/core/engine/ice';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { newGame } from './helpers';

const LIONSMANE = '36041';
// Lionsmane's subroutines, in printed order
const LION = [
  { label: 'Do 2 net damage.', i: 0 },
  { label: 'Do 2 net damage unless the Runner pays 3 [credit].', i: 1 },
  { label: 'Do 2 net damage unless the Runner jacks out.', i: 2 },
];

function lionBoard(credits: number, grip: number): GameState {
  const s = newGame(3);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  s.runner.grip = s.runner.grip.slice(0, grip);
  const ice = createCardInstance(s, LIONSMANE);
  ice.isRezzed = true;
  s.corp.servers.remote1 = { id: 'remote1', name: 'Server 1', isRemote: true, ice: [ice], root: [] };
  return s;
}

const inRunner = <T,>(s: GameState, f: () => T): T => withPricing({ plan: { ...plan() } }, () => asSide('runner', () => inDecision(s, 'runner', f)));

describe('F4: damage behind "unless" (rules 1.16.11b, 10.4.4)', () => {
  // 1.16.11b: "[instructions] unless [player] [cost]": if the cost is paid the instructions are not resolved, otherwise
  // they are. 10.4.4: more damage than the grip flatlines the Runner. "Unless the Runner pays M" is counted only when the
  // Runner's credits are below M (the test the subroutine's price uses), and then the damage is forced; "unless the
  // Runner jacks out" is counted (to get in, it must be taken) but chosen: more than the grip ends the run, no flatline.
  it('Lionsmane at 9 credits, grip 5: the paid one is not counted, the jack-out one is; it survives', () => {
    const s = lionBoard(9, 5);
    expect(tankDamage(s, LION)).toEqual({ damage: 4, taken: 4, lethal: undefined, flatline: undefined });
    const price = inRunner(s, () => icePrice(s, s.corp.servers.remote1.ice[0]));
    expect(price.credits + price.value).toBeLessThan(BLOCK);
  });

  it('below the payment the paid one is forced damage: 1 credit, grip 3 is a flatline at the second subroutine', () => {
    expect(tankDamage(lionBoard(1, 3), LION)).toEqual({ damage: 6, taken: 4, lethal: 1, flatline: 1 });
  });

  it('the jack-out one counts toward the tank getting through, never as a flatline', () => {
    // 9 credits, grip 3: 2 forced, then 2 the Runner may refuse by jacking out: no way through, but no flatline
    expect(tankDamage(lionBoard(9, 3), LION)).toEqual({ damage: 4, taken: 2, lethal: 2, flatline: undefined });
    // 1 credit, grip 5: 4 forced, then 2 more: the Runner jacks out instead (taken: the 4 it suffers)
    expect(tankDamage(lionBoard(1, 5), LION)).toEqual({ damage: 6, taken: 4, lethal: 2, flatline: undefined });
  });

  it('"Do 1 net damage unless the Runner pays 2": counted at 1 credit, not at 2', () => {
    const sub = [{ label: 'Do 1 net damage unless the Runner pays 2 [credit].', i: 0 }];
    expect(tankDamage(lionBoard(1, 0), sub)).toEqual({ damage: 1, taken: 1, lethal: 0, flatline: 0 });
    expect(tankDamage(lionBoard(2, 0), sub)).toEqual({ damage: 0, taken: 0, lethal: undefined, flatline: undefined });
  });
});

describe('R-11: Botulus on ice only a fracter may break (rules 1.2.2, 9.8.5)', () => {
  // Semak-samun: "The Runner cannot break the printed subroutine on this ice except using a fracter." Botulus is a
  // virus program, not a fracter: its counters break nothing there (the walk already reads it so: hold.ts anyBreaker)
  const hosted = (iceCode: string) => {
    const s = lionBoard(5, 5);
    const ice = createCardInstance(s, iceCode);
    ice.isRezzed = true;
    s.corp.servers.remote1.ice = [ice];
    const botulus = createCardInstance(s, '30004');
    botulus.isRezzed = true;
    botulus.hostedOnId = ice.instanceId;
    botulus.tokens = { virus: 2 };
    s.runner.rig.programs.push(botulus);
    return { s, ice };
  };
  // F243 (#99): on the Corp's turn the Runner meets the ice after its turn has begun (5.7.1d), Botulus's counter placed
  it('Semak-samun: none; Karunā: its 2 counters on the Runner\'s turn, 3 on the Corp\'s', () => {
    const semak = hosted('35054');
    expect(botulusBreaks(semak.s, semak.ice)).toBe(0);
    const karuna = hosted('30047');
    expect(karuna.s.activePlayer).toBe('corp');
    expect(botulusBreaks(karuna.s, karuna.ice)).toBe(3);
    expect(botulusBreaks({ ...karuna.s, activePlayer: 'runner', turnStep: null }, karuna.ice)).toBe(2);
  });
});

describe('R-10c: Mycoweb\'s "another rezzed code gate" leaves its host out', () => {
  // The card: "Resolve 1 subroutine on another rezzed code gate." The walk already skips the borrowing ice (hold.ts borrow)
  const ANOTHER = 'Resolve 1 subroutine on another rezzed code gate.';
  const board = (mycowebs: number) => {
    const s = lionBoard(5, 5);
    const ice = Array.from({ length: mycowebs }, () => {
      const c = createCardInstance(s, '35053');
      c.isRezzed = true;
      return c;
    });
    s.corp.servers.remote1.ice = ice;
    return { s, ice };
  };
  it('one Mycoweb: nothing to borrow from its host; two: B lends its install and rez subroutines to A', () => {
    const one = board(1);
    expect(inRunner(one.s, () => subroutineCost(one.s, ANOTHER, one.ice[0]))).toBe(0);
    const two = board(2);
    expect(inRunner(two.s, () => subroutineCost(two.s, ANOTHER, two.ice[0]))).toBe(1.5);
    // Without the host (a caller that has none), every rezzed code gate lends, as before
    expect(inRunner(one.s, () => subroutineCost(one.s, ANOTHER))).toBe(1.5);
  });
});

describe('R-24: a rig bypass card\'s mode is the first that applies and fits (rules 1.17.1a, 6.5.8a, 9.3.6f)', () => {
  // Malandragem (34081): "Once per turn -> When you encounter a piece of ice, if its strength is 3 or less, you may remove
  // 1 hosted power counter to bypass it. Threat 4 -> When you encounter a piece of ice, you may remove this program from
  // the game to bypass it." Holding a counter at threat 4, with only a strength-5 Pharos on the server: the counter mode
  // applies but fits nothing; the removal fits, and is the card's use
  const board = (threat: number) => {
    const s = lionBoard(0, 5);
    const ice = createCardInstance(s, '30063');
    ice.isRezzed = true;
    s.corp.servers.remote1.ice = [ice];
    s.runner.clicks = 3;
    s.corp.score = threat;
    const m = createCardInstance(s, '34081');
    m.isRezzed = true;
    m.tokens = { power: 1 };
    s.runner.rig.programs.push(m);
    return { s, ice };
  };
  it('threat 4: the removal bypasses Pharos; threat 3: nothing does', () => {
    const four = board(4);
    expect(iceStrength(four.s, four.ice)).toBeGreaterThan(3);
    expect([...inRunner(four.s, () => runBypasses(four.s, 'remote1')).ids]).toEqual([four.ice.instanceId]);
    const three = board(3);
    expect([...inRunner(three.s, () => runBypasses(three.s, 'remote1')).ids]).toEqual([]);
  });
});
