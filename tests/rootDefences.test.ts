/**
 * The Corp's own root defences in its count of the Runner's next turn (corp/hold.ts serverHold `rootDefences`, asked by
 * iceFit.ts runnerTurnHold): Manegarm Skunkworks' toll and Anoetic Void's end, the unrezzed ones as the Corp could rez
 * them. Hand boards are judged by the engine (scripts/stage-d/hold-oracle.ts: the Runner's turn searched, the cards' own
 * scripts firing), the defence rezzed on a copy and its rez cost paid.
 *
 * Rules (Comprehensive Rules v26.03): 6.9.4e the Corp may rez non-ice cards before the Runner approaches the server;
 * 6.9.4g "whenever the Runner approaches this server"; 1.16.1 a cost is paid in full or not at all; 10.1.1 a second active
 * copy of a unique card trashes the first. Cards: Manegarm Skunkworks 30042 "end the run unless they either spend
 * [click][click] or pay 5[credit]"; Anoetic Void 30050 "you may pay 2[credit] and trash 2 cards from HQ. If you do, end
 * the run."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, findCardAnywhere, rezCostOf } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { createAgent } from '../src/ai';
import { serverHold } from '../src/ai/corp/hold';
import { corpCreditsOnRunnerTurn } from '../src/ai/corp/rezMoney';
import { inDecision } from '../src/ai/handValues';
import { runnerTurnHold } from '../src/ai/iceFit';
import { asSide } from '../src/ai/pricing';
import { oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { installCorpForTest, newGame } from './helpers';

const MANEGARM = '30042';
const VOID = '30050';
const HEDGE = '30075';
const T = 120_000;

interface Setup {
  root: string[];
  rezzed?: boolean;
  corp: number;
  hq: number;
  credits: number;
  clicks: number;
}
/** A Corp turn-7 board: remote1 with no ice and `root` in it, `hq` operations in HQ, the Runner with no rig. */
function board({ root, rezzed = false, corp, hq, credits, clicks }: Setup): GameState {
  const s = newGame(3);
  s.corp.hq = Array.from({ length: hq }, () => createCardInstance(s, HEDGE));
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  s.runner.maxClicks = clicks;
  s.corp.credits = corp;
  s.turnNumber = 7;
  for (const code of root) installCorpForTest(s, code, 'remote1', rezzed);
  return s;
}
const count = (s: GameState, rootDefences: boolean) =>
  asSide('corp', () => inDecision(s, 'corp', () => serverHold(s, 'remote1', { when: 'runnerTurn', corpCredits: s.corp.credits, rootDefences })));
/** The engine's answer with `s`'s root rezzed on a copy, the cost paid; the Runner may run again after a failed run. */
function truth(s0: GameState): string {
  const s = structuredClone(s0);
  for (const c of s.corp.servers.remote1.root) {
    s.corp.credits -= rezCostOf(s, c);
    c.isRezzed = true;
  }
  expect(s.corp.credits).toBeGreaterThanOrEqual(0);
  return oracleGetsIn(s, 'remote1', 'runnerTurn', [], undefined, undefined, true).answer;
}

describe('a Void the Corp can pay twice', () => {
  // The engine's Corp ends both runs; the Corp's own count reads a stopper used once a turn (walk/stoppers.ts `oneUse`),
  // so a server is not counted as locked by it
  it('the Corp counts one use of it: the second click gets in', { timeout: T }, () => {
    const s = board({ root: [VOID], rezzed: true, corp: 9, hq: 4, credits: 9, clicks: 2 });
    expect(oracleGetsIn(s, 'remote1', 'runnerTurn', [], undefined, undefined, true).answer).toBe('holds');
    expect(count(s, true).holds).toBe(false);
  });
});

describe('root defences in the runner-turn hold count', () => {
  it.each<[string, Setup, boolean]>([
    ['Manegarm: broke with 2 clicks', { root: [MANEGARM], corp: 5, hq: 0, credits: 0, clicks: 2 }, true],
    ['Manegarm: 3 clicks pay the toll in clicks', { root: [MANEGARM], corp: 5, hq: 0, credits: 0, clicks: 3 }, false],
    ['Void: one click, one run', { root: [VOID], corp: 5, hq: 2, credits: 9, clicks: 1 }, true],
    ['Void: a second click runs again', { root: [VOID], corp: 9, hq: 2, credits: 9, clicks: 2 }, false],
    ['Void: one card in HQ cannot pay it', { root: [VOID], corp: 5, hq: 1, credits: 9, clicks: 1 }, false],
    ['Void and Manegarm: broke with 3 clicks', { root: [VOID, MANEGARM], corp: 9, hq: 2, credits: 0, clicks: 3 }, true],
    ['Void and Manegarm: the toll paid in clicks after the stopped run', { root: [VOID, MANEGARM], corp: 9, hq: 2, credits: 5, clicks: 4 }, false],
  ])('%s', { timeout: T }, (_name, setup, holds) => {
    const s = board(setup);
    expect(truth(s)).toBe(holds ? 'holds' : 'getsIn');
    expect(count(s, true).holds).toBe(holds);
    // Rezzed already, the same board holds alike and costs nothing
    const up = board({ ...setup, rezzed: true });
    expect(count(up, true).holds).toBe(holds);
    if (holds) expect(count(up, true).rezCost).toBe(0);
    // Not asked for, no unrezzed root card is read
    expect(count(s, false).holds).toBe(false);
  });

  it("names the root cards and their rez cost, and needs the Corp's money for the rez and the stop", () => {
    const setup = { root: [VOID], hq: 2, credits: 9, clicks: 1 };
    const s = board({ ...setup, corp: 9 });
    const v = s.corp.servers.remote1.root[0];
    const price = rezCostOf(s, v);
    expect(count(s, true)).toMatchObject({ holds: true, rez: [v.instanceId], rezCost: price });
    expect(count(board({ ...setup, corp: price + 2 }), true).holds).toBe(true);
    expect(count(board({ ...setup, corp: price + 1 }), true).holds).toBe(false);
  });

  it('counts one copy of a unique defence', () => {
    // Two tolls would stop $5 and 1 click; only one copy can be active, so two unrezzed copies are no better than one
    const one = count(board({ root: [MANEGARM], corp: 9, hq: 0, credits: 0, clicks: 2 }), true);
    const two = count(board({ root: [MANEGARM, MANEGARM], corp: 9, hq: 0, credits: 0, clicks: 2 }), true);
    expect(two.rez).toHaveLength(1);
    expect(two.rezCost).toBe(one.rezCost);
    expect(count(board({ root: [MANEGARM, MANEGARM], corp: 9, hq: 0, credits: 5, clicks: 1 }), true).holds).toBe(false);
  });
});

/** Boards from recorded games of Flower in a Hurricane (seed, turn), the look-ahead on. */
describe('what the Corp plays with its root defences counted', () => {
  const load = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  const played = (s: GameState): string => {
    const a = createAgent('corp').chooseAction(s) as GameAction & { cardInstanceId?: string };
    const c = a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId) : undefined;
    return `${a.type}${c ? ` ${cardDef(c).title}` : ''}`;
  };
  const lock = (s: GameState, id: string) => inDecision(s, 'corp', () => runnerTurnHold(s, id).holds);

  it.each([
    ['f345-flower-700002-t6', 'remote-1'],
    ['f345-flower-700011-t15', 'remote-2'],
  ])('%s: the remote holds with them and not without them', { timeout: T }, (name, server) => {
    const s = load(name), bare = load(name);
    expect(lock(s, server)).toBe(true);
    bare.corp.servers[server].root = bare.corp.servers[server].root.filter(c => ![MANEGARM, VOID].includes(c.cardCode));
    expect(bare.corp.servers[server].root.length).toBeLessThan(s.corp.servers[server].root.length);
    expect(lock(bare, server)).toBe(false);
  });

  it('f345-flower-700002-t6: the agenda goes in behind them', { timeout: T }, () => {
    expect(played(load('f345-flower-700002-t6'))).toBe('INSTALL_CARD Fujii Asset Retrieval');
  });

  it('f345-flower-701126-t13: the largest walk of the recorded boards stays inside its budget (WALK_BUDGET) and holds', { timeout: T }, () => {
    const s = load('f345-flower-701126-t13');
    inDecision(s, 'corp', () => {
      expect(serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: corpCreditsOnRunnerTurn(s) }).holds).toBe(false);
      expect(runnerTurnHold(s, 'remote-1')).toMatchObject({ holds: true, rezCost: 0 });
    });
  });

  // The remote holds, but paying Void leaves HQ as little more than Fujii: 25 points worse played forward than trashing Arruaceiras Crew
  it.fails('f345-flower-700232-t9: Arruaceiras Crew is trashed before the advance', { timeout: T }, () => {
    expect(played(load('f345-flower-700232-t9'))).toBe('TRASH_RESOURCE Arruaceiras Crew');
  });
});
