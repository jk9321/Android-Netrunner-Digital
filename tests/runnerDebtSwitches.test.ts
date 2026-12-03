import { describe, expect, it } from 'vitest';
import { activePrompt, createCardInstance, GameState, getLegalActions } from '../src/core';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { answerPrompt, simulate } from '../src/ai/prompts';
import { digValue, evaluate } from '../src/ai/evaluate';
import { CARDS } from '../src/ai/cards';
import { taoSwap, taoWeights } from '../src/ai/cards/systemGateway';
import { serverValue } from '../src/ai/runs';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { planWith, tuning } from '../src/ai/synergy';
import { answer, installCorpForTest, installIceForTest, installProgramForTest, newGame, newGameAtSetup, startRunnerTurn } from './helpers';

/**
 * R-C1 CP2 O rev 1c (RULE-NUMBERS-SWITCHES, Jeff 2026-11-30): every Runner override O keeps as a learned-round debt (tracker
 * L-48), and Tāo's floor, has an off switch, its deletion arm: on in play (today's play), off in a learned round's
 * training batches. Each pin here shows the switch exists, is on by default, and that off takes the override out.
 */
// R-C2 Part 3 (F3, Jeff's Sourdough rules, 2026-12-01 12:38Z) deleted shareHostPick (A5) and methuselahFeed (A15)
// R-C2 Part 3 F5 kept REMOVE_TAG's flat as the debt `tag` (its deletion lost people's clears; F134, F166); F6 kept
// digValue's Runner half as the debt `dig` (its deletion lost people's draws)
// R-C2 Part 4b kept the Runner planner's read of `dominated` as the debt `dominated` (its deletion lost the g10 pair at
// 2.2 SE; its pin is tests/rc2Part4bDominated.test.ts)
const NAMES = ['mulliganRule', 'taoFloor', 'fullShareShuffle', 'tag', 'dig', 'dominated'] as const;
/** I83's own key in the same object (rev 1 F8, its pins in I83's tests). */
const ALL = ['hqRepeat', ...NAMES] as const;
const off = <T>(name: (typeof NAMES)[number], fn: () => T): T => withPricing({ plan: planWith(plan(), [`runnerDebts.${name}`]) }, fn);
const RWS = '36022';
const METHUSELAH = '36020';
const BUZZSAW = '30005', CLEAVER = '30006', ANSEL = '30038', OFFWORLD = '30067', PALISADE = '30072', TITHE = '30073';

describe('R-C1 CP2 O rev 1c: the Runner debt switches', () => {
  it('are on by default, and PLAN_OFF turns each off alone', () => {
    expect(tuning.plan.runnerDebts).toEqual(Object.fromEntries(ALL.map(n => [n, true])));
    for (const n of NAMES) expect(off(n, () => plan().runnerDebts)).toEqual(Object.fromEntries(ALL.map(m => [m, m !== n])));
  });

  it('fullShareShuffle off: a full Read-Write Share is no longer trashed by rule (A9: the ranking prices the trash at 0)', () => {
    const s = newGame();
    startRunnerTurn(s);
    const id = installProgramForTest(s, RWS);
    s.runner.rig.programs.find(p => p.instanceId === id)!.hostedCards = s.runner.stack.splice(0, 4);
    const uses = (st: GameState) => {
      const a = createAgent('runner', 'normal').chooseAction(st);
      return a.type === 'USE_ABILITY' && a.cardInstanceId === id;
    };
    expect(uses(structuredClone(s))).toBe(true);
    expect(off('fullShareShuffle', () => uses(structuredClone(s)))).toBe(false);
  });

  it('A5 and A15 deleted (R-C2 Part 3 F3): Read-Write Share and Methuselah have no prompt answer of their own, so the chain decides', () => {
    expect(CARDS[RWS]!.promptAnswer).toBeUndefined();
    expect(CARDS[METHUSELAH]!.promptAnswer).toBeUndefined();
    expect('shareHostPick' in tuning.plan.runnerDebts || 'methuselahFeed' in tuning.plan.runnerDebts).toBe(false);
  });

  it('dig off: a draw is scored as the board\'s difference, without digValue\'s Runner half (R-C2 Part 3 F6)', () => {
    // A rezzed barrier on R&D and no breaker in the rig or the grip: the chance the next card breaks it is digValue's
    const s = newGame();
    s.id = 'dig-debt-pin';
    startRunnerTurn(s);
    s.runner.grip = [];
    s.runner.rig.programs = [];
    const wall = createCardInstance(s, PALISADE);
    wall.isRezzed = true;
    s.corp.servers.rd.ice = [wall];
    const draw = () => asSide('runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s))).find(r => r.action.type === 'DRAW_CARD')!.score;
    const dig = asSide('runner', () => digValue(s, 'runner'));
    expect(dig).toBeGreaterThan(0);
    expect(draw() - off('dig', draw)).toBeCloseTo(dig, 9);
  });

  it('tag off: REMOVE_TAG is scored as the board\'s difference, not the flat 1.2 / 0.3 (R-C2 Part 3 F5)', () => {
    const s = newGame();
    s.id = 'tag-debt-pin';
    startRunnerTurn(s);
    s.runner.tags = 1;
    s.runner.credits = 6;
    const clear = () => asSide('runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s))).find(r => r.action.type === 'REMOVE_TAG')!.score;
    expect(clear()).toBe(s.runner.rig.resources.length > 0 ? 1.2 : 0.3);
    // Off: the clear's row is the board after the clear less the board before (scoreMain's general path, no flat)
    const difference = asSide('runner', () => {
      const st = structuredClone(s);
      const action = getLegalActions(st, 'runner').find(a => a.type === 'REMOVE_TAG')!;
      return evaluate(simulate(st, action)!, 'runner') - evaluate(st, 'runner');
    });
    expect(off('tag', clear)).toBeCloseTo(difference, 9);
    expect(difference).not.toBeCloseTo(0.3, 2);
  });

  it('taoFloor off: the swap weighs each server by its run worth alone (no 0.3 floor), so it picks another pair', () => {
    // Three iced servers (CP2 audit TEST-DEBT-PIN-TAOFLOOR): an agenda remote behind Ansel 1.0, Archives (empty, worth 0)
    // behind Palisade, HQ behind Tithe; the Runner with Buzzsaw and Cleaver, 9 credits. The floor weighs Archives at 0.3,
    // so moving Ansel there gains; off it weighs 0 and the swap moves Tithe to the remote instead
    const s = newGame();
    s.id = 'tao-floor-pin'; // its own game id: the per-game value caches (iceValues.ts, valueModel.ts) start from this board in any test order
    startRunnerTurn(s);
    s.runner.credits = 9;
    installProgramForTest(s, BUZZSAW);
    installProgramForTest(s, CLEAVER);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const remote = installIceForTest(s, ANSEL, 'remote-1', true);
    const archives = installIceForTest(s, PALISADE, 'archives', true);
    const hq = installIceForTest(s, TITHE, 'hq', true);
    expect(taoSwap(structuredClone(s))).toEqual([archives, remote]);
    expect(off('taoFloor', () => taoSwap(structuredClone(s)))).toEqual([hq, remote]);
  });

  it('R-206: taoFloor off weighs a trap server 0, not its negative worth (a server is worth at least 0: the Runner need not run it)', () => {
    // centralTraps.test.ts R-181 S2's board: Angelique rezzed in HQ's root at grip 1, the Corp able to pay her 2: HQ is
    // worth less than nothing to run. Before R-206 the off path weighed it at that negative worth, so a swap making HQ
    // harder read as a gain (-w x a negative saving)
    const s = newGame();
    s.id = 'r206-tao-trap';
    startRunnerTurn(s);
    s.runner.grip = [createCardInstance(s, '30063')];
    s.corp.credits = 6;
    const a = createCardInstance(s, '34063');
    a.isRezzed = true;
    a.faceUp = true;
    s.corp.servers.hq.root.push(a);
    installIceForTest(s, PALISADE, 'hq', true);
    const hqWorth = asSide('runner', () => serverValue(structuredClone(s), 'hq', 0, undefined, tuning.wary));
    expect(hqWorth).toBeLessThan(0);
    expect(asSide('runner', () => off('taoFloor', () => taoWeights(structuredClone(s)).get('hq')))).toBe(0);
    expect(asSide('runner', () => taoWeights(structuredClone(s)).get('hq'))).toBe(0.3);
  });

  it("mulliganRule off: the Runner's mulligan goes to the chain (A8); the Corp's keeps its rule", () => {
    // newGameAtSetup(20): the rule redraws the Runner's hand; the chain keeps it (it reads the redraw as nothing: L-48's
    // value, the redrawn hand's worth)
    const s = answer(newGameAtSetup(20), { kind: 'mulligan', mulligan: false });
    expect(activePrompt(s)?.kind === 'mulligan' && activePrompt(s)?.side).toBe('runner');
    const pick = (st: GameState) => {
      const a = answerPrompt(st, 'runner');
      return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'mulligan' ? a.choice.mulligan : undefined;
    };
    expect(pick(structuredClone(s))).toBe(true);
    expect(off('mulliganRule', () => pick(structuredClone(s)))).toBe(false);
    // The Corp's mulligan is not a Runner debt: the same rule answers it with the switch off
    const corp = newGameAtSetup(20);
    const corpPick = (st: GameState) => answerPrompt(st, 'corp');
    expect(off('mulliganRule', () => corpPick(structuredClone(corp)))).toEqual(corpPick(structuredClone(corp)));
  });
});
