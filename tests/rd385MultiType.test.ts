import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { breakerTypesNow, digValue, evaluate, keepValue, rigCoverage, runnerRigValue } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { createCardInstance, executeAction, type CardInstance, type GameState } from '../src/core';
import { turnKey } from '../src/core/engine/helpers';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// R-385: a breaker covers every ice subtype it breaks now (breakerTypesNow, evaluate.ts): Lobisomem (Decoder - Fracter)
// breaks barriers with its hosted-counter ability, Penrose (Decoder - Fracter) barriers the turn it was installed. Rig
// coverage, a held breaker's worth and the stack's dig odds read every subtype, not only the script's `breaks`.
const C = { lobisomem: '34090', penrose: '26089', unity: '30026', sureGamble: '30030', palisade: '30072', whitespace: '30074', tatuBola: '34044' };

/** Rezzed Palisade (barrier) on HQ, Whitespace (code gate) on R&D, Tatu-Bola (barrier) on Archives; the Runner's turn. */
function board(): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  for (const [code, srv] of [[C.palisade, 'hq'], [C.whitespace, 'rd'], [C.tatuBola, 'archives']] as const) {
    installIceForTest(s, code, srv);
    for (const i of s.corp.servers[srv].ice) i.isRezzed = true;
  }
  s.runner.credits = 12;
  return s;
}
/** A program installed on an earlier turn (installedTurn set, as the engine's install sets it). */
function installed(s: GameState, code: string, turn = 'old'): CardInstance {
  const id = installProgramForTest(s, code);
  const card = s.runner.rig.programs.find(c => c.instanceId === id)!;
  card.installedTurn = turn;
  return card;
}
const covered = (s: GameState) => [...rigCoverage(s, s.runner.rig.programs, s.runner.grip).covered].sort();

describe('R-385: multi-type breakers cover every subtype they break now', () => {
  it('Lobisomem: code gates always; barriers while it hosts a power counter, or before it is installed (it places one on install)', () => {
    const s = board();
    const lob = installed(s, C.lobisomem);
    expect(breakerTypesNow(s, lob)).toEqual(['code gate']);
    expect(covered(s)).toEqual(['code gate']);
    lob.tokens.power = 1;
    expect(breakerTypesNow(s, lob)).toEqual(['code gate', 'barrier']);
    expect(covered(s)).toEqual(['barrier', 'code gate']);
    expect(breakerTypesNow(s, createCardInstance(s, C.lobisomem))).toEqual(['code gate', 'barrier']);
  });

  it('Penrose: barriers only the turn it was installed (alsoBreaks); a held Penrose is a decoder', () => {
    const s = board();
    const now = installed(s, C.penrose, turnKey(s));
    expect(breakerTypesNow(s, now)).toEqual(['code gate', 'barrier']);
    expect(covered(s)).toEqual(['barrier', 'code gate']);
    now.installedTurn = 'old';
    expect(breakerTypesNow(s, now)).toEqual(['code gate']);
    expect(covered(s)).toEqual(['code gate']);
    expect(breakerTypesNow(s, createCardInstance(s, C.penrose))).toEqual(['code gate']);
  });

  it('flip: discarding to hand size, the Runner keeps Lobisomem and lets a Sure Gamble go (was: discarded Lobisomem, keep 0.5 against Unity 4.27)', () => {
    let s = board();
    s.runner.credits = 3;
    const lob = createCardInstance(s, C.lobisomem);
    const unity = createCardInstance(s, C.unity);
    const gambles = [0, 1, 2, 3].map(() => createCardInstance(s, C.sureGamble));
    s.runner.grip = [lob, unity, ...gambles];
    s.runner.clicks = 0;
    expect(inDecision(s, 'runner', () => keepValue(s, lob))).toBeGreaterThan(inDecision(s, 'runner', () => keepValue(s, unity)));
    const agent = createAgent('runner', 'normal');
    s = executeAction(s, agent.chooseAction(s)); // END_TURN
    expect(s.pendingPrompts[0]).toMatchObject({ kind: 'discard', count: 1 });
    const answer = agent.chooseAction(s);
    expect(answer).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'discard' } });
    const discarded = (answer as { choice: { cardInstanceIds: string[] } }).choice.cardInstanceIds;
    expect(discarded).toHaveLength(1);
    expect(gambles.map(g => g.instanceId)).toContain(discarded[0]);
  });

  it('dig: a Lobisomem in the stack answers a faced barrier', () => {
    const s = board();
    s.runner.grip = [];
    s.runner.stack = [createCardInstance(s, C.lobisomem), ...[0, 1, 2].map(() => createCardInstance(s, C.sureGamble))];
    // Only the barriers count: code gates are faced too, and Lobisomem answers both (one quarter each, capped at 1.2)
    expect(inDecision(s, 'runner', () => digValue(s, 'runner'))).toBeGreaterThan(0);
  });

  it('a one-type rig does not move: Unity alone covers code gates, rig value and keep as on beta', () => {
    const s = board();
    installed(s, C.unity);
    expect(covered(s)).toEqual(['code gate']);
    expect(inDecision(s, 'runner', () => runnerRigValue(s))).toBe(7.272727272727273);
    const t = board();
    installed(t, C.unity);
    const held = createCardInstance(t, C.unity);
    t.runner.grip = [held];
    expect(inDecision(t, 'runner', () => keepValue(t, held))).toBe(0.5);
  });

  it('the Corp\'s read of the Runner: an installed Lobisomem with a counter covers the barriers in the Corp\'s evaluate (beta: rig 8.77, Corp -15.55, decoder only)', () => {
    const s = board();
    installed(s, C.lobisomem).tokens.power = 1;
    expect(inDecision(s, 'runner', () => runnerRigValue(s))).toBe(22.227272727272727);
    // -29.00 before HQ agendas were charged for the Runner turns they wait (hqWaits): the move is hqAgendasExposure's alone
    // (7.48 -> 14.93; evaluate + the term is -21.52 both times)
    expect(inDecision(s, 'corp', () => evaluate(s, 'corp'))).toBeCloseTo(-36.45071763015815, 9);
  });
});
