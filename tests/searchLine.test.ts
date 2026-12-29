/**
 * A search answered for the run it opens this turn (src/ai/runner/searchLine.ts). The boards are the Runner's search
 * prompts in self-play games of the Standard pool, each with an answer whose turn steals. The questions of
 * one ability are asked one after another with no window between them, so the board of a held answer changes only in an
 * edited copy.
 */
import { describe, expect, it } from 'vitest';
import { activePrompt, cardDef, executeAction, findCardAnywhere, type GameAction, type GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { agentDecision } from '../src/ai/pricing';
import { answerPrompt } from '../src/ai/prompts';
import { runnerUnknownSlots } from '../src/ai/runnerReply';
import { honestPromptView } from '../src/ai/runner/prompt';
import { searchAnswer } from '../src/ai/runner/searchLine';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { PLANNER, runnerDecisionView, type PlanMemory, type PlannerAI } from '../src/ai/turnPlanner';
import { inDecision } from './helpers/pricing';
import boards from './fixtures/search-line.json';

const board = (name: keyof typeof boards): GameState => structuredClone(boards[name]) as unknown as GameState;
const runner = () => createAgent('runner', 'normal');
const titles = (s: GameState, a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? [...a.choice.cardInstanceIds, ...(a.choice.trashFirst ?? [])].map(id => cardDef(findCardAnywhere(s, id)!).title) : []);

/** The rule asked on its own: the prompt's own answer, the rule's, and what it holds for the next question. */
function ask(s: GameState, memory: PlanMemory = { line: [] }, change: (ai: PlannerAI) => PlannerAI = ai => ai) {
  return agentDecision('runner', () => {
    const view = honestPromptView(s, { view: runnerDecisionView(s, new Map()), slots: x => runnerUnknownSlots(x, new Map()), answer: x => answerPrompt(x, 'runner') }).view;
    return inDecision(view, 'runner', () => {
      const own = answerPrompt(view, 'runner', new Map());
      const ai = (new HeuristicRunnerAI() as unknown as { rollout(): PlannerAI }).rollout();
      return { own, pick: searchAnswer(s, view, own, change(ai), memory), memory };
    });
  });
}
/** A planner whose turns make no run. */
const noRuns = (ai: PlannerAI): PlannerAI => ({ ...ai, runOutcome: undefined });

describe('a search answered for the run it opens', () => {
  it.each([
    ['simulchip', ['Propeller', 'Muse']],
    ['muse-emerald', ['Euler', 'Revolver']],
    ['muse-umbrella', ['Propeller', 'Stowaway']],
  ] as const)('%s: the answer whose turn makes a run, and the run follows', (name, cards) => {
    const start = board(name);
    const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: runner() });
    const given: string[] = [];
    while (!game.state.activeRun && !game.state.winner && game.state.activePlayer === 'runner') {
      const s = game.state;
      const p = activePrompt(s);
      game.step();
      if (p?.side === 'runner' && game.last) given.push(...titles(s, game.last));
    }
    expect(given.slice(0, 2)).toEqual(cards);
    expect(game.state.activeRun).toBeTruthy();
    const { own, pick } = ask(start);
    // On the other two boards the prompt's own answer is already that one
    if (name === 'muse-emerald') expect(pick).not.toEqual(own);
  });

  it('is asked only for a question on the Runner\'s own turn, outside a run, with a click left', () => {
    const base = board('muse-emerald');
    const with_ = (change: (s: GameState) => void) => {
      const s = structuredClone(base);
      change(s);
      return s;
    };
    const view = runnerDecisionView(base, new Map());
    const own = answerPrompt(view, 'runner', new Map());
    let asked = 0;
    const planner: PlannerAI = { rank: () => (asked++, []), answer: s => (asked++, answerPrompt(s, 'runner')) };
    const at = (s: GameState) => agentDecision('runner', () => searchAnswer(s, view, own, planner, { line: [] }));
    expect(at(with_(s => (s.runner.clicks = 0)))).toBe(own);
    expect(at(with_(s => (s.activePlayer = 'corp')))).toBe(own);
    expect(at(with_(s => (s.activeRun = { server: 'hq' } as unknown as GameState['activeRun'])))).toBe(own);
    expect(asked).toBe(0);
    // The board as it is asks the planner, so the three above were not refused for another reason
    at(structuredClone(base));
    expect(asked).toBeGreaterThan(0);
  });

  it('keeps the own answer where no answer\'s turn makes a run', () => {
    const { own, pick, memory } = ask(board('muse-umbrella'), { line: [] }, noRuns);
    expect(pick).toEqual(own);
    expect(memory.search).toBeUndefined();
  });

  it('keeps the own answer over the planner\'s work cap', () => {
    const cap = PLANNER.workCap.runner;
    try {
      PLANNER.workCap.runner = 600;
      const { own, pick } = ask(board('muse-emerald'));
      expect(pick).toEqual(own);
    } finally {
      PLANNER.workCap.runner = cap;
    }
  });

  it('gives the next question the answer chosen with the first, only at the position it was chosen for', () => {
    const start = board('simulchip');
    const first = ask(start);
    const held = first.memory.search!;
    expect(held).toBeTruthy();
    const next = executeAction(start, first.pick);
    // noRuns: a question decided afresh keeps the prompt's own answer, so the held one shows
    const kept = ask(next, { line: [], search: held }, noRuns);
    expect(titles(next, kept.pick)).toEqual(['Muse']);
    expect(kept.pick).not.toEqual(kept.own);
    expect(ask(next, kept.memory, noRuns).pick).toEqual(kept.pick);
    // A piece of ice rezzed between the two questions: another position
    const rezzed = structuredClone(next);
    const ice = Object.values(rezzed.corp.servers).flatMap(v => v.ice).find(c => !c.isRezzed)!;
    ice.isRezzed = true;
    const dropped = ask(rezzed, { line: [], search: held }, noRuns);
    expect(dropped.pick).toEqual(dropped.own);
    expect(dropped.memory.search).toBeUndefined();
  });

  it.each(['simulchip', 'muse-emerald', 'muse-umbrella'] as const)('%s: the order of the stack and of R&D changes nothing (rule 10.2.2a)', name => {
    const start = board(name);
    const other = structuredClone(start);
    other.runner.stack.reverse();
    other.corp.rd.reverse();
    other.rng.state = (other.rng.state ^ 0x5bd1e995) >>> 0;
    expect(runner().chooseAction(other)).toEqual(runner().chooseAction(start));
  });
});
