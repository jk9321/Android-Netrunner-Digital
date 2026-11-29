/**
 * R-C1 W2 commit 1 (brief rc1-w2-readers-move.md, commit 1 and Rev 1): the walk's facts the readers need first.
 *
 * W1 review R1: under Aircheck's lock the Runner's question carries the real pool (readable, not spendable, 1.2.2), so
 * "if the Runner has n credits or less" reads it; the reading's payPool and lose refuse under the lock (Aircheck: "you
 * cannot lose or spend credits from your credit pool"; the engine's loseCredits and spendablePool).
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, getLegalActions, type GameAction, type GameState } from '../src/core';
import { readFileSync } from 'node:fs';
import { addCounters } from '../src/core/engine/cardEffects';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { serverValue } from '../src/ai/runs';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import '../src/ai';
import { runLine } from '../src/ai/runner/runLine';
import { MAX_FIT_MODES, Walk, firstState, fitMasks, searchTarget, walkBoard, walkIce, walkStart } from '../src/ai/corp/hold';
import { CARDS } from '../src/ai/cards';
import { bruteWith, type WalkFacts } from './helpers/bruteWalk';

const Brute = bruteWith((s, start, targets) => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)) as unknown as WalkFacts);

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', f));

/** HQ behind a rezzed Whitespace (30074: lose 3; if the Runner has 6 or less, end the run), the Runner with no rig. */
function whitespace(credits: number): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  installIceForTest(s, '30074', 'hq');
  s.runner.credits = credits;
  return s;
}

describe('R-C1 W2 commit 1: the pool under the lock (W1 review R1)', () => {
  it('a locked pool of 10 against Whitespace gets in; locked 5 ends the run', () => {
    expect(honest(() => runLine(whitespace(10), 'hq', { poolLocked: true })).reaches).toBe(true);
    expect(honest(() => runLine(whitespace(5), 'hq', { poolLocked: true })).reaches).toBe(false);
  });

  it('the lock keeps the 3 Whitespace takes: locked 8 gets in, unlocked 8 (left with 5) ends', () => {
    expect(honest(() => runLine(whitespace(8), 'hq', { poolLocked: true })).reaches).toBe(true);
    expect(honest(() => runLine(whitespace(8), 'hq')).reaches).toBe(false);
    expect(honest(() => runLine(whitespace(10), 'hq')).reaches).toBe(true);
  });
});

/**
 * R-142 (Diviner, 30046: "Do 1 net damage. If you trash a card this way with a printed play or install cost that is an
 * odd number, end the run"): behind Lethe (36051: "Add 1 installed Runner card to the grip"), into an empty grip the
 * card trashed is the one bounced, so the chance is its own cost's parity (0 or 1), not the grip's share (none: it threw).
 */
function bounced(program: string): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = [];
  installProgramForTest(s, program);
  installIceForTest(s, '30046', 'hq');
  installIceForTest(s, '36051', 'hq');
  s.runner.credits = 5;
  return s;
}

// The chance read plainly: a breach is worth 10, any other end 0 (LineOptions.worth, the walk without the owners)
const plain = { worth: (e: { kind: string }) => (e.kind === 'breach' ? 10 : 0) };

describe('R-C1 W2 commit 1: Diviner after a bounce into an empty grip (R-142)', () => {
  it('Leech (cost 1) bounced is the card trashed: odd, the run ends; Gourmand (cost 0): even, it gets in', () => {
    expect(honest(() => runLine(bounced('30008'), 'hq', {}, plain)).worth).toBe(0);
    expect(honest(() => runLine(bounced('35007'), 'hq', {}, plain)).worth).toBe(10);
  });

  it("with a grip, the bounced card is one of the grip's cards: the share mixes its parity with the grip's", () => {
    // One even card (Gourmand) in the grip, Leech bounced: 1 of the 2 cards is odd, the run gets in half the time
    const s = bounced('30008');
    s.runner.grip = [createCardInstance(s, '35007')];
    expect(honest(() => runLine(s, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
    // One odd card (Leech) in the grip, Gourmand bounced: the same half
    const t = bounced('35007');
    t.runner.grip = [createCardInstance(t, '30008')];
    expect(honest(() => runLine(t, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
  });
});

/**
 * Bar 4(b)'s throw (batch deal 1081, T6: an empty grip, two Side Hustles, Diviner on remote-1): Side Hustle (35034: "When
 * there are 6 or more hosted credits, take all credits from this resource, trash it, and draw 1 card") pays out as the
 * run begins, so a card reaches the empty grip from the stack, and Diviner's chance is the stack's share (it threw).
 */
describe('R-C1 W2: Diviner on a grip drawn from the stack (bar 4(b), deal 1081)', () => {
  it('an empty grip, Side Hustle at 5: no throw; the run gets in on the stack\'s even share (Leech odd, Gourmand even)', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    const hustle = createCardInstance(s, '35034');
    hustle.isRezzed = true;
    addCounters(hustle, 'credit', 5);
    s.runner.rig.resources.push(hustle);
    s.runner.grip = [];
    s.runner.stack = [createCardInstance(s, '30008'), createCardInstance(s, '35007')];
    installIceForTest(s, '30046', 'hq');
    s.runner.credits = 5;
    expect(honest(() => runLine(s, 'hq', {}, plain)).worth).toBeCloseTo(5, 12);
  });
});

/**
 * R-141 (Attini, 34042: "Threat 3 -> The Runner cannot spend credits while subroutines on this ice are resolving.
 * [subroutine] x3: Do 1 net damage unless the Runner pays 2"). Threat 3 is the ice's ability (1.17.1a, 9.3.6f: active
 * only at threat 3 or more), so the nested cost cannot be paid (1.16.11, 1.2.2) and the damage lands. Both readings read
 * it (HoldFacts.resolvingNoSpend): the Runner's breach worth and the Corp's need (it can only rise).
 */
function attini(threat: number, grip: number): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = s.runner.grip.slice(0, grip);
  installIceForTest(s, '34042', 'hq');
  s.runner.credits = 10;
  s.corp.score = threat;
  return s;
}

describe('R-C1 W2 commit 1: Attini at threat 3 (R-141)', () => {
  it('at threat 2 the Runner pays 2 three times and gets in; at threat 3 it cannot pay, so 3 net damage meets a grip of 2', () => {
    const two = honest(() => runLine(attini(2, 2), 'hq', {}, plain));
    expect(two.worth).toBe(10);
    expect(two.line.some(st => st.kind === 'unless' && st.answer === 'pay')).toBe(true);
    const three = honest(() => runLine(attini(3, 2), 'hq', {}, plain));
    expect(three.worth).toBeLessThan(10);
    expect(three.reaches).toBe(false);
  });

  it('at threat 3 with a grip of 5 it gets in on the damage, its pool kept', () => {
    const three = honest(() => runLine(attini(3, 5), 'hq', {}, plain));
    expect(three.reaches).toBe(true);
    expect(three.end?.pool).toBe(10);
    expect(three.end?.damage).toBe(3);
  });

  it("the Corp's need rises at threat 3 (one run from its start, no clicks after it; grip 2), and the outside model agrees", () => {
    const need = (s: GameState) => {
      const start = walkStart(s, true, false);
      const targets = [{ server: 'hq', ice: walkIce(s, start, s.corp.servers.hq.ice) }];
      const first = { ...firstState(s, start, 0, s.corp.credits), fund: 0 };
      const n = asSide('corp', () => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)).fromRunStart(first));
      const brute = new Brute(s, start, targets, false);
      for (let pool = 0; pool <= 8; pool++) expect(brute.beforeRun({ ...first, clicks: 1, pool }, 0), `pool ${pool}`).toBe(n <= pool);
      return n;
    };
    // Threat 2: 2 net damage taken, the third paid; threat 3: nothing can be paid, the third damage flatlines
    expect(need(attini(2, 2))).toBe(2);
    expect(need(attini(3, 2))).toBe(Infinity);
  });

  it("the Corp side's pin (rev 0a): grip 1, a $5 Runner gets in at threat 2 (1 damage, 2 paid twice) and not at 3; a $1 Runner at neither", () => {
    const need = (s: GameState) => {
      const start = walkStart(s, true, false);
      const targets = [{ server: 'hq', ice: walkIce(s, start, s.corp.servers.hq.ice) }];
      return asSide('corp', () => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)).fromRunStart({ ...firstState(s, start, 0, s.corp.credits), fund: 0 }));
    };
    const two = need(attini(2, 1));
    const three = need(attini(3, 1));
    expect([two <= 5, two <= 1]).toEqual([true, false]);
    expect([three <= 5, three <= 1]).toEqual([false, false]);
  });
});

// R-139's guard (Rev 1): a fit mask is `1 << k` over the rig's bypass modes flattened, so the count stays at 30 or under
describe('R-C1 W2 commit 1: the bypass modes fit the masks (R-139 guard)', () => {
  it("every bypass card of the pool three times over (a deck's most) makes far under 31 modes", () => {
    const modes = Object.values(CARDS).reduce((n, e) => n + 3 * (e?.runFacts?.bypass?.length ?? 0), 0);
    expect(modes).toBeGreaterThan(0);
    expect(modes).toBeLessThanOrEqual(MAX_FIT_MODES);
  });

  it('over the limit, fitMasks throws rather than wrap (16 Malandragem, 2 modes each)', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s, '30074', 'hq');
    for (let k = 0; k < 16; k++) installProgramForTest(s, '34081');
    const fits = (n: number) => withPricing({ plan: { ...plan(), bypass: true } }, () => fitMasks(n === 16 ? s : trimmed(n), 'hq'));
    const trimmed = (n: number) => ({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.slice(0, n) } } });
    expect(fits(15)).toHaveLength(1);
    expect(() => fits(16)).toThrow(/bypass modes/);
  });
});

/**
 * R-C1 W2 commit 2, Rev 1 S2: the walk's breach reads the end board's purse (BreachRest.purse), so the line's spend is
 * charged once. The red team's probe board (adversarial/2026-11-29-rc1-w2/probe-access-credits.test.ts): Palisade
 * (30072) before Regolith Mining License (30071, trash 3, 15 credits on it), the Runner with one breaker (30006).
 */
function regolith(credits: number): GameState {
  const s = newGame(3);
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  installIceForTest(s, '30072', 'remote1', true);
  installCorpForTest(s, '30071', 'remote1', true);
  installProgramForTest(s, '30006');
  s.corp.servers.remote1.root[0].tokens = { credit: 15 };
  s.runner.credits = credits;
  s.runner.clicks = 4;
  return s;
}

describe("R-C1 W2 commit 2: the breach reads the line's purse (Rev 1 S2)", () => {
  // At $7 and $8 the trash is affordable on the line's purse (3 credits left after the break and more), so the line
  // breaches; before S2 the ice was charged again and the trash read unaffordable. At $6 the line still declines, by its
  // own prices and not the double charge: the breach, 4.57 on the purse, is worth less than spending 3 of 6 credits
  // (spendCost 4.73) and the run's click; serverValue on the purse is pinned there instead
  it("at 7 and 8 credits the walk's line breaches the Regolith remote; at 6 the access reads the purse, not the ice again", () => {
    for (const credits of [7, 8]) expect(honest(() => runLine(regolith(credits), 'remote1')).reaches, `$${credits}`).toBe(true);
    const six = regolith(6);
    const left = { ...six, runner: { ...six.runner, credits: 3, clicks: 3 } };
    const purse = honest(() => serverValue(left, 'remote1', 0, undefined, false, { purse: { pool: 3, runOnly: 0, clicks: 3 } }));
    expect(purse).toBeGreaterThan(4);
    expect(honest(() => serverValue(left, 'remote1'))).toBe(0);
  });

  it("serverValue with no purse gives today's answer exactly (the Corp side's condition; values recorded at beta e1efe7e)", () => {
    const golden: Record<string, Record<string, number>> = JSON.parse(readFileSync(new URL('./fixtures/w2/server-value-golden.json', import.meta.url), 'utf8'));
    expect(Object.keys(golden).length).toBeGreaterThan(20);
    for (const [f, row] of Object.entries(golden)) {
      const s = JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
      for (const [id, v] of Object.entries(row)) expect(asSide('runner', () => serverValue(s, id, 0, undefined, true)), `${f} ${id}`).toBe(v);
    }
  });
});

/**
 * R-C1 W2 bar 6 (nrdb deals 1361 and 1621): Mayfly (30032, "Interface -> 1 credit: Break 1 subroutine. When this run
 * ends, trash this program.") used once this run is trashed as the run ends whatever the Runner does next, so the walk
 * asked again mid-encounter prices no second trash for its next break (corp/hold.ts runMayfly reads the engine's
 * trashAtRunEnd). Event Horizon (36058) on HQ, its first subroutine broken with Mayfly: the second ("End the run unless
 * the Runner pays 3") is broken for 1 credit, not paid for 3 (deal 1361's misplay: 1 + 3 credits and Mayfly lost all the same).
 */
describe('R-C1 W2 bar 6: Mayfly used this run costs no second trash', () => {
  function horizon(): GameState {
    let s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s, '36058', 'hq');
    const mayfly = installProgramForTest(s, '30032');
    s.runner.credits = 6;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' } as GameAction);
    for (let k = 0; k < 6 && !s.activeRun?.encounter; k++) s = executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN')!);
    const brk = getLegalActions(s, 'runner').find(a => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === mayfly && a.subroutineIndices.length === 1 && a.subroutineIndices[0] === 0)!;
    return executeAction(s, brk);
  }

  it('the board: sub 0 broken by Mayfly, Mayfly on the run-end trash list, 5 credits left', () => {
    const s = horizon();
    expect(s.activeRun?.encounter?.broken).toEqual([true, false]);
    expect(s.activeRun?.trashAtRunEnd).toHaveLength(1);
    expect(s.runner.credits).toBe(5);
  });

  it("the walk asked here breaks the second subroutine with Mayfly", () => {
    const s = horizon();
    const a = honest(() => runLine(s, 'hq', {}));
    expect(a.refused).toBeFalsy();
    const step = a.line.find(st => st.kind === 'break');
    expect(step && step.kind === 'break' ? step.broken : []).toContain(1);
  });
});
