/**
 * R-311: the Runner pays what its plan priced for a 0-credit second break ability (the script's altBreak: Euler the turn
 * it is installed, Odore with 3 virtual resources). The plan (breakPlans.ts breakCredits) prices those subroutines at 0; the
 * translator (src/ai/runner/walkTranslate.ts) picks the break use by the engine's own charge (breakUseCost) per
 * subroutine, so the run played in the engine (tests/helpers/walkJudge.ts) ends with the walk's purse.
 */
import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, findCardAnywhere } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { breakUseCost, breakerScript } from '../src/core/engine/ice';
import { turnKey } from '../src/core/engine/helpers';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { judgeRun } from './helpers/walkJudge';
import '../src/ai';

const EULER = '26087';
const ODORE = '26071';
const AFSHAR = '26058'; // code gate, strength 1, 2 subroutines
const EVENT_HORIZON = '36058'; // sentry, strength 0, 2 subroutines
const BATHYNOMUS = '33044'; // sentry, strength 1, 1 subroutine
const VIRTUAL = ['26072', '26073', '26007']; // Mystic Maemi, Paladin Poemu, Fencer Fueno

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', f));

/** The Runner's turn, one rezzed ice on remote1 over an unrezzed asset, the breaker in rig, `virtual` virtual resources. */
function board(breaker: string, ice: string, fresh: boolean, virtual = 0, credits = 10): GameState {
  const s = newGame(3);
  s.turnNumber = 7;
  s.corp.hq = [];
  s.corp.credits = 8;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  installIceForTest(s, ice, 'remote1', true);
  installCorpForTest(s, '30071', 'remote1'); // Regolith Mining License, unrezzed: nothing on access
  const b = installProgramForTest(s, breaker);
  for (const code of VIRTUAL.slice(0, virtual)) {
    installProgramForTest(s, code);
    s.runner.rig.resources.push(s.runner.rig.programs.pop()!);
  }
  startRunnerTurn(s);
  findCardAnywhere(s, b)!.installedTurn = fresh ? turnKey(s) : 'earlier';
  s.runner.credits = credits;
  s.runner.clicks = 4;
  return s;
}

/** The break uses the translator played, as subroutine lists, and the walk's and the engine's purse after the run. */
function played(s: GameState) {
  const j = honest(() => judgeRun(structuredClone(s), 'remote1', 'reask'));
  const breaks = j.trace.map(t => JSON.parse(t.slice(0, t.indexOf(' <- ')))).filter(a => a.type === 'BREAK_SUBROUTINE').map(a => a.subroutineIndices);
  return { breaks, walk: j.asked.end?.pool, engine: j.actual.pool, diffs: j.diffs, gaps: j.gaps };
}

describe('R-311: the break use the plan priced', () => {
  it('Euler installed this turn, a 2-subroutine code gate: two free 1-subroutine uses, no credits spent', () => {
    const r = played(board(EULER, AFSHAR, true));
    expect(r.breaks).toEqual([[0], [1]]);
    expect(r.engine).toBe(10);
    expect(r.walk).toBe(r.engine);
    expect(r.diffs).toEqual([]);
  });

  it('Euler installed an earlier turn: one printed 2-subroutine use for 2', () => {
    const r = played(board(EULER, AFSHAR, false));
    expect(r.breaks).toEqual([[0, 1]]);
    expect(r.engine).toBe(8);
    expect(r.walk).toBe(r.engine);
  });

  it('Odore with 3 virtual resources: a 2-subroutine sentry broken one free use at a time; with 2, the printed use for 2', () => {
    const three = played(board(ODORE, EVENT_HORIZON, false, 3));
    expect(three.breaks).toEqual([[0], [1]]);
    expect(three.engine).toBe(10);
    expect(three.walk).toBe(three.engine);
    expect(three.diffs).toEqual([]);
    const two = played(board(ODORE, EVENT_HORIZON, false, 2));
    expect(two.breaks).toEqual([[0, 1]]);
    expect(two.engine).toBe(8);
    expect(two.walk).toBe(two.engine);
  });

  it('Odore with 3 virtual resources, a 1-subroutine sentry: the free use after the boost', () => {
    const r = played(board(ODORE, BATHYNOMUS, false, 3, 20));
    expect(r.breaks).toEqual([[0]]);
    expect(r.walk).toBe(r.engine);
    expect(r.engine).toBe(17); // one boost for 3, the break for 0
    expect(r.diffs).toEqual([]);
  });

  it('every other breaker: one use costs the same for any count, so the pick is the most subroutines, as before', () => {
    // The translator's per-subroutine order differs from "most subroutines first" only where a use's cost depends on its
    // count: the altBreak cards. Every other breaker in the card pool plays as before R-311.
    const s = newGame();
    const alt: string[] = [];
    for (const def of ALL_CARDS) {
      if (def.type_code !== 'program') continue;
      const b = createCardInstance(s, def.code);
      const script = breakerScript(b);
      if (!script) continue;
      if (script.altBreak) { alt.push(def.title); continue; }
      const one = breakUseCost(s, b, 1);
      for (let k = 2; k <= Math.min(script.breakMax, 6); k++) expect(breakUseCost(s, b, k), def.title).toBe(one);
    }
    expect(alt.sort()).toEqual(['Euler', 'Odore']);
  });
});
