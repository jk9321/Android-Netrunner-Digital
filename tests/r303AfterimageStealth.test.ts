/**
 * R-303 (closes R-286; misplay scan, round 2 corp-1 pair 325 minus, T8): the Runner (grip 1, Afterimage, Trickster Taka
 * with 2 credits) ran R&D into a rezzed Karunā (sentry, strength 3, "Do 2 net damage. The Runner may jack out." twice),
 * declined Afterimage's bypass, then continued without breaking and was flatlined. During a run the break plans' stealth
 * gate read the stealth credits for no card, which leaves out the credits that pay only programs (Taka, Mantle; rules
 * 1.10.4b), while the engine pays Afterimage's stealth-only boost with them (its abilityPurpose: stealth for the program).
 * So the walk saw no Afterimage plan mid-run, only the tank. Rules 6.9.3b (paid ability window), 3.9.5b and 3.9.5g
 * (strength 2 + 2 >= 3), 6.9.3d (every subroutine broken: none resolve), 10.4.4 (net damage past the grip flatlines).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction } from '../src/core';
import { addCounters } from '../src/core/engine/cardEffects';
import { createAgent } from '../src/ai';
import { inRunOptions } from '../src/ai/runner/inRun';
import { runLine } from '../src/ai/runner/runLine';
import type { RunOptions } from '../src/ai/runs';
import { installCorpForTest, installIceForTest, newGame, run, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const aiAction = (s: GameState): GameAction => createAgent('runner', 'normal').chooseAction(structuredClone(s));
const AFTERIMAGE = '26079', MANTLE = '26088', KARUNA = '30047', AGENDA = '30044';

// The #325 board (T8, the Runner's main phase): Afterimage inst-47, Taka inst-40 (2 credits), Karunā inst-22 on R&D
const AFTERIMAGE_ID = 'inst-47';
const KARUNA_ID = 'inst-22';
const board325 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r303-afterimage-karuna.json', import.meta.url), 'utf8'));

function atBypassPrompt(): GameState {
  let s = board325();
  s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
  s = executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' });
  const p = s.pendingPrompts[0];
  expect(p && 'source' in p ? p.source : undefined).toMatchObject({ instanceId: AFTERIMAGE_ID, step: 'bypass' });
  return s;
}
const declined = (s: GameState): GameState =>
  executeAction(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_choice', optionId: 'no' } });

/** The walk's break step for `ice` on its line from `state` (run start or the run under way), with the plan it names. */
function breakStep(state: GameState, server: string, ice: string, options: RunOptions) {
  const a = inDecision(state, 'runner', () => runLine(state, server, options));
  const step = a.line.find(st => st.kind === 'break' && st.ice === ice);
  const plan = step && 'plan' in step && step.plan ? step.plan : undefined;
  return { key: plan?.key, plan: plan ? a.plans[plan.key]?.[plan.i] : undefined };
}

describe('Afterimage with program-only stealth credits mid-run (R-303)', () => {
  it('(a) the #325 board after "no": boosts Afterimage, breaks both Karunā subroutines and reaches R&D', () => {
    let s = declined(atBypassPrompt());
    expect(s.activeRun?.encounter?.iceId).toBe(KARUNA_ID);
    const boost = aiAction(s);
    expect(boost).toEqual({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: AFTERIMAGE_ID });
    s = executeAction(s, boost);
    const brk = aiAction(s);
    expect(brk).toMatchObject({ type: 'BREAK_SUBROUTINE', breakerInstanceId: AFTERIMAGE_ID, subroutineIndices: [0, 1] });
    s = executeAction(s, brk);
    expect(s.activeRun?.encounter?.broken).toEqual([true, true]);
    s = executeAction(s, aiAction(s));
    expect(s.winner).toBeFalsy();
    expect(s.activeRun?.encounter?.iceId).not.toBe(KARUNA_ID);
  });

  it("(b) the #325 board with the AI's own bypass answer: never flatlined by Karunā", () => {
    let s = atBypassPrompt();
    // The prompt's answer, then the encounter played out by the AI (a boost, a break, continue)
    for (let i = 0; i < 5 && !s.winner && (i === 0 || s.activeRun?.encounter?.iceId === KARUNA_ID); i++) s = executeAction(s, aiAction(s));
    expect(s.winner).toBeFalsy();
    expect(s.activeRun?.encounter?.iceId).not.toBe(KARUNA_ID);
  });

  it('(c) Mantle: its 1 credit pays the boost, the pool the break, through Karunā on HQ at grip 1', () => {
    const s = newGame();
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    startRunnerTurn(s);
    s.runner.credits = 1;
    s.runner.grip = s.runner.grip.slice(0, 1);
    for (const code of [AFTERIMAGE, MANTLE]) {
      const c = createCardInstance(s, code);
      c.isRezzed = true;
      s.runner.rig.programs.push(c);
      if (code === MANTLE) addCounters(c, 'credit', 1);
    }
    const afterimage = s.runner.rig.programs[0].instanceId;
    installIceForTest(s, KARUNA, 'hq', true);
    installCorpForTest(s, AGENDA, 'remote-9');
    let x = run(s, 'hq');
    // Mantle's 1 credit is short of the bypass (2): no prompt, straight to the encounter's paid ability window
    for (let i = 0; i < 10 && x.activeRun && !(x.activeRun.phase === 'encounter_ice' && !activePrompt(x)); i++) x = executeAction(x, aiAction(x));
    expect(x.activeRun?.phase).toBe('encounter_ice');
    const boost = aiAction(x);
    expect(boost).toEqual({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: afterimage });
    x = executeAction(x, boost);
    expect(aiAction(x)).toMatchObject({ type: 'BREAK_SUBROUTINE', breakerInstanceId: afterimage, subroutineIndices: [0, 1] });
  });

  it('(d) the #325 board: at the encounter after "no", the break step names the plan the run-start line named', () => {
    const start = breakStep(board325(), 'rd', KARUNA_ID, {});
    expect(start.key).toBeDefined();
    const x = declined(atBypassPrompt());
    const now = breakStep(x, 'rd', KARUNA_ID, inRunOptions(x, undefined));
    expect(now.key).toBe(start.key);
    expect(now.plan).toEqual(start.plan);
  });
});
