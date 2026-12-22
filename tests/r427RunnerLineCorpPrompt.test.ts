/**
 * The Runner's look-ahead line meets a question its own play puts to the Corp: Esâ Afontov's sabotage after a core
 * damage (Marrow's install), Wildcat Strike's "6 credits or 4 cards" (the Corp chooses). The rollout Runner answers it as
 * the Corp would on the line's deal (runnerAI.ts promptAnswer), so the line plays the turn on, with the card's effect;
 * the deciding Runner is never asked the Corp's question (the acting side answers, priority.ts actingSide) and still
 * refuses it. Board: a recorded Standard game (fixtures/r427, beta 5fa78611), Esâ v Efficiency Ob, seed 700017.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { withPricing } from '../src/ai/pricing';
import { runEventOptions } from '../src/ai/prompts';
import { simulate } from '../src/ai/promptOutcome';
import { runOutcome } from '../src/ai/runner/read';
import type { RunnerMemory } from '../src/ai/runs';
import { HeuristicRunnerAI, openAnswered, paidBoard } from '../src/ai/runnerAI';
import { decisionSeedFor, playout, positionKey, runnerDecisionView, type PlannerAI } from '../src/ai/turnPlanner';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions, isLegalAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';

type Recorded = { seed: number; corp: string; runner: string; moves: GameAction[] };
const recorded = (file: string) => JSON.parse(readFileSync(new URL(`./fixtures/r427/${file}`, import.meta.url), 'utf8')) as Recorded;
const game = recorded('esa-700017.json');
/** The board before move `at` of a recorded game. */
function boardAt(at: number, g: Recorded = game): GameState {
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.moves.slice(0, at)) s = executeAction(s, m);
  return s;
}
const titled = (s: GameState, a: GameAction, title: string) => 'cardInstanceId' in a && [...s.runner.grip].some(c => c.instanceId === a.cardInstanceId && cardDef(c).title === title);
const zones = (s: GameState) => [s.corp.hq.length, s.corp.rd.length, s.corp.archives.faceUp.length + s.corp.archives.faceDown.length];

/**
 * The look-ahead's line from `first` on the decision's deal, as runnerAI.ts plan() plays it; with `runs`, a run a card
 * begins is priced by plan()'s runOutcome port (the questions the play left open answered first), else runs are left out.
 */
function line(s: GameState, first: GameAction, runs = false): { end: GameState; steps: number } {
  const rollout = new HeuristicRunnerAI({ planner: false });
  const ai: PlannerAI = { rank: b => rollout.rankMainActions(b), answer: b => rollout.chooseAction(b) };
  const memory: RunnerMemory = new Map();
  if (runs)
    ai.runOutcome = (b, id, code, onto) => {
      const answered = onto ? openAnswered(onto, memory) : onto;
      return runOutcome(code && onto ? paidBoard(b, onto, answered) : b, id, code ? { ...runEventOptions(code, b, id), memory } : { memory }, answered);
    };
  return inDecision(s, 'runner', () =>
    withPricing({ frozen: true, decisionSeed: decisionSeedFor(s, 'runner') }, () => {
      const root = runnerDecisionView(s);
      const steps: { key: string; action: GameAction }[] = [];
      const ends: { state?: GameState } = {};
      playout(root, 'runner', first, ai, steps, ends);
      return { end: ends.state!, steps: steps.length };
    })
  );
}

describe("R-427: the Runner's line answers the Corp's question its own play asks", () => {
  it("Marrow's install (core damage, Esâ's sabotage): the line goes past the Corp's pick and plays the turn out", () => {
    const s = boardAt(8);
    expect([s.turnNumber, s.activePlayer, s.runner.clicks]).toEqual([1, 'runner', 4]);
    const marrow = getLegalActions(s, 'runner').find(a => a.type === 'INSTALL_CARD' && titled(s, a, 'Marrow'))!;
    expect(marrow).toBeDefined();
    const { end, steps } = line(s, marrow);
    expect(activePrompt(end)).toBeUndefined();
    expect(steps).toBeGreaterThan(0);
    // The sabotage happened on the line's deal: 2 cards from HQ or R&D to Archives
    const [hq, rd, archives] = zones(runnerDecisionView(s));
    const [hq2, rd2, archives2] = zones(end);
    expect(archives2 - archives).toBe(2);
    expect(hq - hq2 + (rd - rd2)).toBeGreaterThanOrEqual(2);
  });

  it("Wildcat Strike (the Corp picks credits or cards): the line goes on with the Corp's pick", () => {
    const s = boardAt(102);
    expect([s.turnNumber, s.runner.clicks]).toEqual([7, 4]);
    const wildcat = getLegalActions(s, 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && titled(s, a, 'Wildcat Strike'))!;
    const { end, steps } = line(s, wildcat);
    expect(activePrompt(end)).toBeUndefined();
    expect(steps).toBeGreaterThan(0);
  });

  it("the rollout Runner answers the Corp's question with a legal Corp action; the deciding Runner refuses it", () => {
    const s = boardAt(8);
    const marrow = getLegalActions(s, 'runner').find(a => a.type === 'INSTALL_CARD' && titled(s, a, 'Marrow'))!;
    // Marrow's core damage opens Esâ's question to the Runner; its yes opens the Corp's sabotage pick
    let b = executeAction(s, marrow);
    for (let i = 0; i < 4 && activePrompt(b)?.side === 'runner'; i++) b = executeAction(b, getLegalActions(b, 'runner').find(a => a.type === 'RESOLVE_PROMPT' && JSON.stringify(a).includes('"yes"'))!);
    expect(activePrompt(b)?.side).toBe('corp');
    const answer = new HeuristicRunnerAI({ planner: false }).chooseAction(b);
    expect(answer.player).toBe('corp');
    expect(isLegalAction(b, answer)).toBe(true);
    expect(() => new HeuristicRunnerAI().chooseAction(b)).toThrow();
  });

  it("the Runner's plan key reads HQ, R&D and Archives sizes: a real sabotage that took other cards drops the plan", () => {
    const s = boardAt(8);
    const moved = structuredClone(s);
    moved.corp.archives.faceDown.push(moved.corp.rd.shift()!);
    expect(positionKey(moved, 'runner')).not.toBe(positionKey(s, 'runner'));
    expect(positionKey(moved, 'corp')).toBe(positionKey(s, 'corp'));
  });

  it("Esâ's question is judged after the Corp's sabotage pick (the chain follows the other side's prompt of the same card)", () => {
    // Seed 700152, T2: Finality's run has begun and its core damage asks Esâ's question; the chain priced "yes" with the
    // Corp's sabotage pick still open and the Runner said no (yes 0.37 v no 12.75)
    const s = boardAt(21, recorded('esa-700152.json'));
    expect(activePrompt(s)?.side).toBe('runner');
    expect(s.activeRun).toBeTruthy();
    const answer = new HeuristicRunnerAI().chooseAction(s) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
    expect(answer.choice).toEqual({ kind: 'effect_choice', optionId: 'yes' });
    // Outside a run (seed 700017, T1, Marrow's install) it says yes, as today
    const t = boardAt(13);
    expect((new HeuristicRunnerAI().chooseAction(t) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>).choice).toEqual({ kind: 'effect_choice', optionId: 'yes' });
  });

  it("Finality's run is priced with Esâ's question (asked as the run begins) answered first: the draw and the sabotage", () => {
    const s = boardAt(20, recorded('esa-700152.json'));
    const finality = getLegalActions(s, 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && titled(s, a, 'Finality'))!;
    expect(finality).toBeDefined();
    const { end } = line(s, finality, true);
    const [, , archives] = zones(runnerDecisionView(s));
    // 2 cards sabotaged into Archives on the line's deal (R&D's 4 accesses take none there: R&D is not Archives)
    expect(zones(end)[2] - archives).toBe(2);
    expect(activePrompt(end)).toBeUndefined();
  });

  it('paidBoard is the same board when the play left nothing open; answered, the Corp side is the answered one', () => {
    const s = boardAt(20, recorded('esa-700152.json'));
    const finality = getLegalActions(s, 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && titled(s, a, 'Finality'))!;
    const after = simulate(s, finality)!;
    expect(activePrompt(after)?.side).toBe('runner');
    expect(paidBoard(s, after, after)).toEqual(paidBoard(s, after));
    const answered = openAnswered(after, new Map());
    expect(answered).not.toBe(after);
    expect(answered.activeRun?.server).toBe('rd');
    const paid = paidBoard(s, after, answered);
    expect(paid.corp).toBe(answered.corp);
    expect(paid.runner.grip.length).toBe(after.runner.grip.length + 1);
    expect(paid.turnFlags).toBe(s.turnFlags);
  });
});
