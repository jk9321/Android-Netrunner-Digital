/**
 * F241 (brief runner-rework/briefs/rd-f241-slow-hold-read.md; ruling f241/ruling-step0.md, condition A and the Corp
 * co-read's 2): the Corp reading's floor cut (Reading.floor 0) is exact only while every value of a Corp walk is at
 * least 0. The hook (tests/helpers/corpFloor.ts) checks every term and fold of the Corp reading; the walk test files
 * (holdWalkReference, holdWalk, holdReentry, holdOracle) run under it too. Here: the hook catches a value below 0, and
 * random servers are walked as a single run and as the retry walk (a run that ends followed by the rest of the turn),
 * every memo entry checked as it is made.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { Walk, corpStart, firstState, runTarget, searchTarget, serverHold, walkBoard, walkIce, walkStart } from '../src/ai/corp/hold';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { installIceForTest, installProgramForTest, newGame } from './helpers';
import { corpFloorChecks, corpReadingOf, installCorpFloorCheck } from './helpers/corpFloor';

/** A memo that checks each entry as the walk makes it. */
class FloorMemo extends Map<string, number> {
  made = 0;
  override set(k: string, v: number): this {
    if (!(v >= 0)) throw new Error(`F241 Corp walk memo below its floor: ${k} = ${v}`);
    this.made++;
    return super.set(k, v);
  }
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ICE = iceCodes();
const BREAKERS = breakerCodes();
const THUNDERBOLT = '34096';
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

/** A random remote: 1 to 4 ice (some unrezzed), 0 to 3 breakers, the Runner's means at random, Thunderbolt on 1 in 4. */
function randomBoard(r: () => number): GameState {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const s = newGame(5);
  s.turnNumber = 9;
  s.corp.hq = s.corp.hq.slice(0, Math.floor(r() * 4));
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = Math.floor(r() * 10);
  s.runner.tags = r() < 0.3 ? Math.floor(r() * 3) : 0;
  s.runner.grip = s.runner.grip.slice(0, Math.floor(r() * 6));
  s.runner.maxClicks = 2 + Math.floor(r() * 3);
  s.corp.credits = Math.floor(r() * 12);
  if (r() < 0.25) s.corp.identity = createCardInstance(s, THUNDERBOLT);
  for (let k = 1 + Math.floor(r() * 4); k > 0; k--) installIceForTest(s, pick(ICE), 'remote1', r() < 0.4);
  for (let k = Math.floor(r() * 4); k > 0; k--) installProgramForTest(s, pick(BREAKERS));
  return s;
}

describe('F241: every Corp walk value is at least 0 (the floor cut is exact)', () => {
  let off: () => void;
  beforeAll(() => {
    off = installCorpFloorCheck();
  });
  afterAll(() => off());

  it('the hook catches a value below 0', () => {
    const r = corpReadingOf() as unknown as { payPool: (ws: unknown, n: number, then: () => number) => number };
    expect(() => r.payPool({}, -1, () => 0)).toThrow(/below its floor/);
  });

  it('holds on 600 random servers, single runs and the retry walk, every memo entry checked (seed 20261209)', () => {
    const r = rng(20261209);
    const before = corpFloorChecks.values;
    let one = 0;
    let retry = 0;
    for (let n = 0; n < 600; n++) {
      const s = randomBoard(r);
      inCorp(s, () => {
        const start = walkStart(s, true);
        const all = s.corp.servers.remote1.ice;
        const base = walkIce(s, start, all);
        const set = new Set(all.filter((_, i) => !base[i].rezzed && r() < 0.6).map(c => c.instanceId));
        const target = runTarget(s, base, 'remote1', set);
        const board = walkBoard(s, start, [target]);
        const first = firstState(s, start, s.runner.maxClicks, corpStart(s, base, s.corp.credits));
        for (const retries of [false, true]) {
          const memo = new FloorMemo();
          const v = new Walk(board, [searchTarget(target)], memo, retries).turn(first);
          expect(v).toBeGreaterThanOrEqual(0);
          if (retries) retry += memo.made;
          else one += memo.made;
        }
        // serverHold over every affordable set, its further runs (entries) read
        if (n % 3 === 0) void serverHold(s, 'remote1', { when: 'runnerTurn' }).entries;
      });
    }
    expect(one).toBeGreaterThan(0);
    expect(retry).toBeGreaterThan(0);
    expect(corpFloorChecks.values - before).toBeGreaterThan(10_000);
  }, 300_000);
});
