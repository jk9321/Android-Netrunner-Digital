/**
 * R-207 (a) and R-183 (brief netrunner-ai/runner-rework/briefs/rd-207-183.md rev 0 and its rulings; red team
 * adversarial/2026-12-04-rd-207-183 S1-S3, M1-M6).
 *
 * R-207 (a): before the approach (6.9.4e, the server not yet approached) the walk owns the rest of the run with no toll
 * left too. Baker's choice is made at 6.9.4g ("When you would approach Archives", 9.9.1b), so reader 3's rest there is
 * the walk's (R&D or HQ), not runRestWorth's Archives. Reader 2 still continues unasked there (M1): nothing to choose at
 * 6.9.4e, 6.9.4c's jack-out behind. An open non-toll prompt at 6.9.4e stays the 'prompt' refusal (S3).
 * R-207's 'none' half is closed (S1): on the Burner toll board the 'end' is the walk's own priced answer.
 *
 * R-183: Angelique Garza Correa's worth is her threat on a later access, read at the Runner's hand size; this access's
 * damage (a flatline included, 10.4.4) is the access's own price (trapCost, accessHit; R-181, 7.3.4).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { ALL_CARDS, type GameState, type Prompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { actingSide } from '../src/core/engine/priority';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { damageWorth } from '../src/ai/effectValues';
import { asSide } from '../src/ai/pricing';
import { runEventOptions } from '../src/ai/prompts';
import { inRunOptions, rezLine, runRest } from '../src/ai/runner/inRun';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun, redirectPrompt } from '../src/ai/runner/walkView';
import { serverValue } from '../src/ai/runs';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { answer, giveCard, installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const A3 = ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === 3 && d.pack_code === 'sg')!.code;
const MA = '35016', BAKER = '36015', METHUSELAH = '36020', BURNER = '34085', MANEGARM = '30042', ANGELIQUE = '34063';
const SURE_GAMBLE = '30063';

/** Steps the engine on (continue, pass, empty prompt answers) until `done` holds. */
function until(s: GameState, done: (s: GameState) => boolean): GameState {
  for (let i = 0; i < 30 && !done(s); i++) {
    if (s.pendingPrompts.length && !redirectPrompt(s)) {
      s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
      continue;
    }
    const side = actingSide(s)!;
    const acts = getLegalActions(s, side);
    const a = acts.find(x => x.type === 'CONTINUE_RUN') ?? acts.find(x => x.type === 'PASS');
    if (!a) break;
    s = executeAction(s, a);
  }
  return s;
}
/** Three 3-point agendas and two other cards in HQ, Archives empty, no ice; Runner 4 clicks and 8 credits, Corp 8. */
function board(): GameState {
  let s = newGame();
  startRunnerTurn(s);
  s = structuredClone(s);
  s.runner.clicks = 4;
  s.runner.credits = 8;
  s.corp.credits = 8;
  s.runner.tags = 0;
  s.corp.hq = Array.from({ length: 3 }, () => createCardInstance(s, A3)).concat(s.corp.hq.slice(0, 2));
  return s;
}
const at94e = (x: GameState) => !!x.activeRun && x.activeRun.phase === 'approach_server' && !x.activeRun.serverApproached && actingSide(x) === 'runner';
/** Baker's ability run (1 stealth credit) stepped to the Runner's turn to act at 6.9.4e of Archives. */
function bakerAt94e(): GameState {
  let s = board();
  const b = createCardInstance(s, BAKER);
  b.isRezzed = true;
  s.runner.rig.programs.push(b);
  const m = createCardInstance(s, METHUSELAH);
  m.isRezzed = true;
  m.tokens.credit = 1;
  s.runner.rig.hardware.push(m);
  const use = getLegalActions(s, 'runner').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === b.instanceId)!;
  s = answer(executeAction(s, use), { kind: 'effect_cards', cardInstanceIds: [] });
  return until(s, at94e);
}
const asRunner = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', f));

describe('R-207 (a): the walk owns the run until the approach', () => {
  it("Baker at 6.9.4e with no Archives toll: reader 3's rest is the walk's (beta read Archives: 0)", () => {
    const s = bakerAt94e();
    expect(at94e(s)).toBe(true);
    expect(redirectPrompt(s)).toBe(false);
    const v = runnerDecisionView(s);
    const q = asRunner(v, () => gatherRun(v, 'archives', inRunOptions(v, undefined)));
    expect(typeof q !== 'string' && q.entry).toEqual({ kind: 'server', pos: -1 });
    const walk = asRunner(v, () => runLine(v, 'archives', inRunOptions(v, undefined)));
    // Learned round 1 part 7 (pin-gate triage D #2): under the Runner's shipped round 1 table the redirect goes to HQ, not
    // R&D (both open; cards cost more against clicks and the HQ read rises with them). The pin is the walk's ownership
    expect(walk.end?.dest).toBe('hq');
    const rest = asRunner(v, () => runRest(v, undefined));
    expect(rest).toBeGreaterThan(1);
    expect(rest).toBeCloseTo(walk.worth, 6);
  });

  // Learned round 1 part 7 (pin-gate triage D #3): the walk's answer is HQ under the shipped round 1 table (R&D at round 0)
  it('reader 2 at 6.9.4e still continues (M1); the Baker prompt that follows is answered by the walk (HQ)', () => {
    let s = bakerAt94e();
    const act = createAgent('runner', 'normal').chooseAction(structuredClone(s));
    expect(act.type).toBe('CONTINUE_RUN');
    s = until(executeAction(s, act), redirectPrompt);
    expect(redirectPrompt(s)).toBe(true);
    expect(createAgent('runner', 'normal').chooseAction(s)).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'hq' } });
  });

  it("Maintenance Access at 6.9.4e: the rest is the walk's HQ breach", () => {
    let s = board();
    const id = giveCard(s, 'runner', MA);
    s = until(executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id }), at94e);
    const v = runnerDecisionView(s);
    const walk = asRunner(v, () => runLine(v, 'archives', inRunOptions(v, undefined)));
    expect(walk.end).toMatchObject({ kind: 'breach', dest: 'hq' });
    expect(asRunner(v, () => runRest(v, undefined))).toBeCloseTo(walk.worth, 6);
  });

  it("S3: a non-toll prompt open at 6.9.4e stays the 'prompt' refusal", () => {
    const s = structuredClone(bakerAt94e());
    s.pendingPrompts.push({ kind: 'effect_choice', side: 'runner', id: 'p-test', message: 'test', source: { cardCode: SURE_GAMBLE, instanceId: 'x', step: 'test' }, options: [] } as unknown as Prompt);
    expect(asRunner(s, () => gatherRun(s, 'archives', inRunOptions(s, undefined)))).toBe('prompt');
  });

  it("M2: the Corp's rezLine keeps beta's 'past' at 6.9.4e with no toll left (its \"straight in\")", () => {
    const s = bakerAt94e();
    expect(inDecision(s, 'corp', () => rezLine(s))).toEqual({ refused: 'past' });
  });

  it("S1 (R-207's 'none' half closed): on the Burner toll board the 'end' is the walk's own priced answer", () => {
    let s = board();
    installCorpForTest(s, MANEGARM, 'hq', true);
    const id = giveCard(s, 'runner', BURNER);
    s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id });
    s = until(s, x => !!x.pendingPrompts.length && x.pendingPrompts[0].side === 'runner');
    const v = runnerDecisionView(s);
    const walk = asRunner(v, () => runLine(v, 'hq', inRunOptions(v, undefined)));
    expect(walk.line[0]).toMatchObject({ kind: 'toll', ice: 'hq^0' });
    expect(createAgent('runner', 'normal').chooseAction(structuredClone(s))).toMatchObject({ choice: { optionId: 'end' } });
    expect(runEventOptions(BURNER, s).noBreach).toBe(true);
  });
});

describe("R-183: Angelique Garza Correa's worth is her later threat, at the Runner's hand size", () => {
  const angelique = (grip: number, corpCredits: number, rezzed = true): GameState => {
    const s = newGame(3);
    startRunnerTurn(s);
    s.runner.grip = Array.from({ length: grip }, () => createCardInstance(s, SURE_GAMBLE));
    s.runner.credits = 5;
    s.runner.clicks = 4;
    s.corp.credits = corpCredits;
    const a = createCardInstance(s, ANGELIQUE);
    a.isRezzed = rezzed;
    a.faceUp = rezzed;
    s.corp.servers.hq.root.push(a);
    return s;
  };
  const hq = (s: GameState) => asRunner(s, () => serverValue(s, 'hq', 0));

  it('with the Corp unable to pay 2 at grip 1, trashing her is no longer half a game (beta: HQ 38.45)', () => {
    expect(hq(angelique(1, 1))).toBeLessThan(10);
    expect(hq(angelique(1, 1))).toBeGreaterThan(0);
  });

  it("this access's flatline is still the access's own price: at grip 1 with Corp 6 HQ stays far below 0", () => {
    // Learned round 1 part 7 (pin-gate triage V #4): the flatline is priced on the Runner's shipped point steps (x0.667):
    // -48.6 under round 1 (below -50 at round 0); the bar keeps "far below 0"
    expect(hq(angelique(1, 6))).toBeLessThan(-40);
  });

  it('her card worth at grip 1 is not a flatline (beta: 37.50, the grip of the moment)', () => {
    const at = (grip: number) => {
      const s = angelique(grip, 6);
      return asRunner(s, () => CARDS[ANGELIQUE].corp!(s, ANGELIQUE, { cost: 0 } as never).keep);
    };
    expect(at(1)).toBeLessThan(10);
    expect(Math.abs(at(1) - at(5))).toBeLessThan(1);
  });

  it("the Corp's 6.9.4e choice is unchanged by the fix (it does not rez her before an HQ access on beta either)", () => {
    const corpAt94e = (entry: 'beta' | 'fix') => {
      const orig = CARDS[ANGELIQUE].corp!;
      if (entry === 'beta')
        CARDS[ANGELIQUE].corp = ((st: GameState) => {
          const v = Math.max(0.3, 0.5 * (damageWorth(st, 2) - 2));
          return { keep: v, upgrade: [v, v] };
        }) as typeof orig;
      try {
        let s = angelique(1, 6, false);
        s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
        s = until(s, x => !!x.activeRun && x.activeRun.phase === 'approach_server' && actingSide(x) === 'corp');
        return new SimpleCorpAI().chooseAction(structuredClone(s));
      } finally {
        CARDS[ANGELIQUE].corp = orig;
      }
    };
    expect(corpAt94e('fix')).toEqual(corpAt94e('beta'));
  });
});
