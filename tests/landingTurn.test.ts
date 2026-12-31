/**
 * A program best on the turn it is installed waits for a turn that uses it (src/ai/landingTurn.ts). Card texts: Gauss, "When you
 * install this program, it gets +3 strength for the remainder of the turn."; Euler, "Interface -> 0[credit]: Break 1 code gate
 * subroutine. Use this ability only if this program was installed this turn."; Muse, "search your stack, heap, or grip for 1
 * non-daemon program ... install it on this program." Comprehensive Rules v26.03: 5.7 (the Runner's turn), 5.7.2a (the discard).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { type GameAction, type GameState, activePrompt, cardDef, executeAction } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { agentDecision } from '../src/ai/pricing';
import { landingAnswers, landsTooSoon } from '../src/ai/landingTurn';
import { answerPrompt, promptAnswers } from '../src/ai/prompts';
import { searchAnswer } from '../src/ai/runner/searchLine';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

const GAUSS = '26024', EULER = '26087', PROPELLER = '33027', MUSE = '34091';
const KESSLEROID = '35075'; // barrier
const AGENDA = '30044';
const MAGDALENE = '35024';

/** The Runner's turn with `hand` in the grip, nothing in play, `clicks` left and plenty of credits. */
function board(hand: string[], clicks = 4): GameState {
  const s = structuredClone(newGame(3));
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.credits = 9;
  s.runner.clicks = clicks;
  s.runner.stack = s.runner.stack.filter(c => cardDef(c).type_code !== 'program');
  s.runner.grip = hand.map(code => createCardInstance(s, code));
  return s;
}
/** An advanced agenda behind a rezzed barrier in the one remote. */
function guarded(s: GameState): GameState {
  installIceForTest(s, KESSLEROID, 'remote1');
  const id = installCorpForTest(s, AGENDA, 'remote1');
  s.corp.servers.remote1.root.find(c => c.instanceId === id)!.advancementCounters = 3;
  return s;
}
const install = (s: GameState, code: string): GameAction => ({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: s.runner.grip.find(c => c.cardCode === code)!.instanceId });
const tooSoon = (s: GameState, code: string, side: 'corp' | 'runner' = 'runner') => agentDecision(side, () => landsTooSoon(s, install(s, code), undefined));

describe('landingTurn: Gauss and Euler wait for a turn that uses them', () => {
  it('with no ice to break, neither is installed; another breaker may be', () => {
    expect(tooSoon(board([GAUSS]), GAUSS)).toBe(true);
    expect(tooSoon(board([EULER]), EULER)).toBe(true);
    expect(tooSoon(board([PROPELLER]), PROPELLER)).toBe(false);
  });
  it('a barrier before an agenda and a click left: Gauss may be installed; on the last click it waits', () => {
    expect(tooSoon(guarded(board([GAUSS])), GAUSS)).toBe(false);
    expect(tooSoon(guarded(board([GAUSS], 1)), GAUSS)).toBe(true);
  });
  it('Euler does not break the barrier, so it waits there', () => {
    expect(tooSoon(guarded(board([EULER])), EULER)).toBe(true);
  });
  it('a last-click install from a hand over its limit stays, unless the identity installs a discarded card', () => {
    const s = board([GAUSS, AGENDA, AGENDA, AGENDA, AGENDA, AGENDA].map(c => (c === AGENDA ? '30030' : c)), 1);
    expect(tooSoon(s, GAUSS)).toBe(false);
    s.runner.identity = createCardInstance(s, MAGDALENE);
    expect(tooSoon(structuredClone(s), GAUSS)).toBe(true);
  });
  it('the Runner a Corp decision imagines plays without the rule', () => {
    expect(tooSoon(board([GAUSS]), GAUSS, 'corp')).toBe(false);
  });
  it('Muse leaves Gauss in the stack with nothing to break, and may fetch it for the run', () => {
    const asked = (s: GameState) => {
      s.runner.stack.push(createCardInstance(s, GAUSS), createCardInstance(s, PROPELLER));
      const at = executeAction(s, install(s, MUSE));
      expect(activePrompt(at)?.kind).toBe('effect_cards');
      const code = (a: GameAction) => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? at.runner.stack.find(c => c.instanceId === (a.choice as { cardInstanceIds: string[] }).cardInstanceIds[0])?.cardCode : undefined;
      return agentDecision('runner', () => { const waits = landingAnswers(at, undefined)!; return promptAnswers(at, 'runner').filter(waits).map(code); });
    };
    const idle = asked(board([MUSE]));
    expect(idle).toContain(PROPELLER);
    expect(idle).not.toContain(GAUSS);
    expect(asked(guarded(board([MUSE])))).toContain(GAUSS);
  });
  it('the ranking lists no install of Gauss with nothing to break, and one of Propeller', () => {
    const s = board([GAUSS, PROPELLER]);
    const ranked = agentDecision('runner', () => new HeuristicRunnerAI().rankMainActions(s)).map(r => r.action);
    expect(ranked).toContainEqual(install(s, PROPELLER));
    expect(ranked.filter(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === s.runner.grip.find(c => c.cardCode === GAUSS)!.instanceId)).toEqual([]);
  });
  it('the search line plays on from no answer that fetches Gauss with nothing to break', () => {
    const s = board([MUSE]);
    s.runner.stack.push(createCardInstance(s, GAUSS), createCardInstance(s, PROPELLER));
    const at = executeAction(s, install(s, MUSE));
    const played = new Set<string>();
    const planner = { rank: (b: GameState) => (b.runner.rig.programs.forEach(c => played.add(c.cardCode)), []), answer: (b: GameState) => answerPrompt(b, 'runner') };
    agentDecision('runner', () => searchAnswer(at, at, answerPrompt(at, 'runner'), planner, { line: [] }));
    expect(played).toContain(PROPELLER);
    expect(played).not.toContain(GAUSS);
  });
});
