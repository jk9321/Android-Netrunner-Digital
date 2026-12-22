import { describe, expect, it } from 'vitest';
import { activePrompt, createCardInstance, GameState, getLegalActions } from '../src/core';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { simulate } from '../src/ai/promptOutcome';
import { digValue, evaluate } from '../src/ai/evaluate';
import { CARDS } from '../src/ai/cards';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { applyPlanOff, planWith, sideOff, tuning } from '../src/ai/synergy';
import { answer, installProgramForTest, newGame, newGameAtSetup, startRunnerTurn } from './helpers';

/**
 * R-C1 CP2 O rev 1c (RULE-NUMBERS-SWITCHES, Jeff 2026-11-30): every Runner override O keeps as a learned-round debt (tracker
 * L-48) has an off switch, its deletion arm: on in play (today's play), off in a learned round's
 * training batches. Each pin here shows the switch exists, is on by default, and that off takes the override out.
 */
// R-D 2e (S4, the Corp coordinator's ruling 2026-12-03) deleted taoFloor with its weight: Tāo's swap reads the walk's
// worth (its pins in tests/rd2eStoppers.test.ts)
// R-C2 Part 3 (F3, Jeff's Sourdough rules, 2026-12-01 12:38Z) deleted shareHostPick (A5) and methuselahFeed (A15)
// R-C2 Part 3 F5 kept REMOVE_TAG's flat as the debt `tag` (its deletion lost people's clears; F134, F166); F6 kept
// digValue's Runner half as the debt `dig` (its deletion lost people's draws)
// R-C2 Part 4b kept the Runner planner's read of `dominated` as the debt `dominated` (its deletion lost the g10 pair at
// 2.2 SE; its pin is tests/rc2Part4bDominated.test.ts)
const NAMES = ['mulliganRule', 'fullShareShuffle', 'tag', 'dig', 'dominated'] as const;
/** I83's own key in the same object (rev 1 F8, its pins in I83's tests). */
const ALL = ['hqRepeat', ...NAMES] as const;
const off = <T>(name: (typeof NAMES)[number], fn: () => T): T => withPricing({ plan: planWith(plan(), [`runnerDebts.${name}`]) }, fn);
const RWS = '36022';
const METHUSELAH = '36020';
const PALISADE = '30072';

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

/**
 * R-D cp fix C (tracker F162 and F194; red team adversarial/2026-12-03-rd-cp-fix R8, R10): a plan switch part must be one of
 * its object switch's own keys, on every path (planWith, and applyPlanOff's side lists); a bare object switch sets every part.
 */
describe('plan switch parts are checked', () => {
  const partOf = (p: typeof tuning.plan, name: string, part: string): unknown => (p as unknown as Record<string, Record<string, unknown>>)[name][part];
  const OBJECTS = Object.entries(tuning.plan).filter(([, v]) => typeof v === 'object' && v !== null) as [string, Record<string, unknown>][];

  it('a deleted part throws "deleted", and a part that never was throws "no plan switch"', () => {
    expect(() => planWith(tuning.plan, ['runnerDebts.taoFloor'])).toThrow(/runnerDebts\.taoFloor was deleted/);
    expect(() => planWith(tuning.plan, ['runnerDebts.hqrepeat'])).toThrow('no plan switch named runnerDebts.hqrepeat');
    expect(() => planWith(tuning.plan, ['+oracle.gripp'])).toThrow('no plan switch named oracle.gripp');
    // a part on a boolean switch, and a key of three parts (R10)
    expect(() => planWith(tuning.plan, ['runnerReply.x'])).toThrow('no plan switch named runnerReply.x');
    expect(() => planWith(tuning.plan, ['turnPlanner.corp.x'])).toThrow('no plan switch named turnPlanner.corp.x');
  });

  it('every real part of every object switch still goes through, on and off', () => {
    expect(OBJECTS.map(([k]) => k).sort()).toEqual(['oracle', 'runnerDebts', 'turnPlanner']);
    for (const [name, parts] of OBJECTS)
      for (const part of Object.keys(parts)) {
        expect(partOf(planWith(tuning.plan, [`${name}.${part}`]), name, part), `${name}.${part}`).toBe(false);
        expect(partOf(planWith(tuning.plan, [`+${name}.${part}`]), name, part), `+${name}.${part}`).toBe(true);
      }
    expect(planWith(tuning.plan, ['+oracle.grip']).oracle.grip).toBe(true);
  });

  it('a bare object switch sets every part: +name all on, name all off (R8)', () => {
    for (const name of ['runnerDebts', 'oracle'] as const) {
      const on = planWith(tuning.plan, [`+${name}`])[name] as Record<string, boolean>;
      const off = planWith(tuning.plan, [name])[name] as Record<string, boolean>;
      expect(Object.keys(on).sort(), name).toEqual(Object.keys(tuning.plan[name]).sort());
      expect(Object.values(on).every(v => v === true), `+${name}`).toBe(true);
      expect(Object.values(off).every(v => v === false), name).toBe(true);
    }
  });

  it('the side path checks the part too (R8): a real part goes through, a deleted one throws', () => {
    const before = [...sideOff.runner];
    try {
      applyPlanOff('runner:runnerDebts.tag');
      expect(sideOff.runner).toContain('runnerDebts.tag');
      applyPlanOff('runner:+runnerDebts.tag');
      expect(sideOff.runner).not.toContain('runnerDebts.tag');
      applyPlanOff('runner:+oracle.grip');
      expect(() => applyPlanOff('runner:runnerDebts.taoFloor')).toThrow(/was deleted/);
      expect(() => applyPlanOff('corp:runnerDebts.hqrepeat')).toThrow('no plan switch named runnerDebts.hqrepeat');
    } finally {
      sideOff.runner.splice(0, sideOff.runner.length, ...before);
    }
  });
});
