import { GameAction, GameState, activePrompt, getLegalActions } from '../../core';
import type { ScoredAction } from '../agent';
import type { RunnerMemory } from '../runs';
import { inDecision } from '../handValues';
import { runAction } from './run';
import { type LineHolder, holdRunLine, walkPromptStep, walkRunAction } from './inRun';
import { abilityOrderAnswer } from '../prompts';
import { carry } from './burnerFirst';

/**
 * The Runner's order of questions, one function for every caller. The callers build a RunnerContext: the agent (runnerAI.ts HeuristicRunnerAI.runnerContext:
 * the Normal Runner, the planner's rollout, the reply's Runner, the oracle playout's Runner). The bodies (the ranking, the prompt answer, the memory, the planner)
 * stay methods of the agent and are reached through the context's callbacks; the decision during a run is the walk's
 * (runner/inRun.ts), else runner/run.ts's, the same for every caller. Nothing here prices anything.
 *
 *   runnerDecide   the memory brought up to date; the decision context, on the Runner's own view; a prompt; a run under way (its answer, else the first
 *                  legal action); the counted slot (a full Read-Write Share, after the run step: its ability costs no
 *                  click and is legal in a run); the ranking; the look-ahead over it; the pick (the look-ahead's, else
 *                  the ranking's first above minus infinity, else END_TURN, else the first legal action); the loop
 *                  guard's note.
 *   runnerOffTurn  the Corp's turn (a paid ability, Madani): the memory; the decision context; the off-turn scores (no
 *                  make-room installs; nothing the last ranking left is read); the best above minus infinity, noted, or null.
 *
 * The side scope is the callers' written rule, not a field: the agent's chooseAction and chooseOffTurn run inside
 * asSide('runner'); the ranking does not enter it itself.
 * No field repeats a field of pricing.ts's context (side, frozen, decisionSeed, known, anchor): those are pricing's.
 */

export interface RunnerContext {
  /**
   * The board the decision stands on, its frame's root (rule 10.2.2a; runnerAI.ts ownView): the deciding Runner's own
   * deal of `state` (turnPlanner.ts runnerDecisionView), or, planner off, `state` as handed in (a deal already). Asked
   * after `remember`: the deal keeps the cards in the memory. One object per decision, so no body opens a second frame.
   */
  view(state: GameState): GameState;
  /**
   * The live map of the Corp's cards the Runner has seen (knownCards()), read by the walk's steps in a run
   * (runner/inRun.ts) and holdRunLine; also the handle of table (a) in tests/runnerCore.test.ts.
   */
  memory: RunnerMemory;
  /** The line the walk last gave in a run (runner/inRun.ts LineHolder), the agent's own: reader 3's step at a prompt. */
  walkLine?: LineHolder;
  /** Brings `memory` up to date with what the engine marks (runnerAI.ts remember). */
  remember(state: GameState): void;
  prompt(state: GameState): GameAction;
  /** The counted slot: what exists today and nothing else, a full Read-Write Share (r-b.md decision 1). */
  counted(state: GameState, legal: GameAction[]): GameAction | undefined;
  rank(state: GameState, legal: GameAction[]): ScoredAction[];
  /** The look-ahead over the ranking (the turn planner); absent or null: the ranking's own pick. */
  lookahead?(state: GameState, ranked: ScoredAction[]): GameAction | null;
  /** The off-turn question's scores, best first (the agent's own; not the ranking). */
  offTurnRank(state: GameState): ScoredAction[];
  /** A card's tag clear to play where the pick is the basic REMOVE_TAG (runnerAI.ts clearInstead), or undefined: keep the basic. */
  clearInstead?(state: GameState, legal: GameAction[]): GameAction | undefined;
  /** A hand card that pays more at once, to play where the pick is the basic GAIN_CREDIT (runnerAI.ts moneyInstead), or undefined: keep the basic. */
  moneyInstead?(state: GameState, legal: GameAction[]): GameAction | undefined;
  /** MEASUREMENT: Burner first (runner/burnerFirst.ts), the deciding Runner's only. */
  burner?(state: GameState, legal: GameAction[]): GameAction | undefined;
  /** The action played (the loop guard's count). */
  note(action: GameAction): void;
}

/**
 * The Runner's decision frame, the memory brought up to date first: its root is the Runner's own view, as the Corp's is
 * (simpleCorp.ts corpDecisionView), so what a price reads there (the tag clock's later turns, a kept counter's place)
 * is what the Runner can know (rule 10.2.2a).
 */
function inRunnerFrame<T>(state: GameState, ctx: RunnerContext, fn: () => T): T {
  ctx.remember(state);
  return inDecision(ctx.view(state), 'runner', fn);
}

/** The Runner's action at `state` (see the file comment). */
export function runnerDecide(state: GameState, ctx: RunnerContext): GameAction {
  return inRunnerFrame(state, ctx, () => {
    const was = carry.on;
    carry.on = !!ctx.burner;
    try {
      return decide(state, ctx);
    } finally {
      carry.on = was;
    }
  });
}

function decide(state: GameState, ctx: RunnerContext): GameAction {
  // Reader 3: a prompt in a run, the walk's step for it (runner/inRun.ts), else the prompt's answer (prompts.ts,
  // which prices each answer's board by the walk there)
  if (activePrompt(state)) return abilityOrderAnswer(state) ?? walkPromptStep(state, ctx.memory, ctx.walkLine) ?? ctx.prompt(state);
  const legal = getLegalActions(state, 'runner');
  // Reader 2: the walk's next step (runner/inRun.ts), else, where the walk refuses or has no step, today's
  // in-run path (runner/run.ts runAction: both Runners' fallback)
  if (state.activeRun) return walkRunAction(state, legal, ctx.memory, ctx.walkLine) ?? runAction(state, legal) ?? legal[0];
  const full = ctx.counted(state, legal);
  if (full) {
    ctx.note(full);
    return full;
  }
  const ranked = ctx.rank(state, legal);
  const chosen = ctx.lookahead?.(state, ranked) ?? (ranked[0]?.score > -Infinity ? ranked[0].action : legal.find(a => a.type === 'END_TURN') ?? legal[0]);
  // The basic tag clear picked: a cheaper card clear goes in its place; the basic credit picked: a money card in the
  // hand does. The turn planner's kept line then no longer meets its next position (turnPlanner.ts positionKey: clicks, credits, grip, rig) and is planned again
  const pick = ctx.burner?.(state, legal) ?? ((chosen.type === 'REMOVE_TAG' && ctx.clearInstead?.(state, legal)) || (chosen.type === 'GAIN_CREDIT' && ctx.moneyInstead?.(state, legal)) || chosen);
  ctx.note(pick);
  // The run picked: its line held for a prompt before its first decision (runner/inRun.ts holdRunLine)
  if (pick.type === 'INITIATE_RUN') holdRunLine(state, pick.targetServerId, ctx.memory, ctx.walkLine);
  return pick;
}

/** The Runner's paid ability on the Corp's turn, or null (see the file comment). */
export function runnerOffTurn(state: GameState, ctx: RunnerContext): GameAction | null {
  return inRunnerFrame(state, ctx, () => offTurn(state, ctx));
}

function offTurn(state: GameState, ctx: RunnerContext): GameAction | null {
  const best = ctx.offTurnRank(state)[0];
  if (!best || best.score === -Infinity) return null;
  ctx.note(best.action);
  return best.action;
}
