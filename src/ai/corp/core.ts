import { GameAction, GameState, activePrompt, getLegalActions, isLegalAction } from '../../core';
import { ScoredAction } from '../agent';
import { keepsScore, scoreNowPlan, winNowAction } from '../winNow';
import { answerPrompt, archivesRuleAnswers, promptAnswers } from '../prompts';
import { inDecision } from '../handValues';
import { note, tally, unsunk } from '../diagnostics';
import { HeldLine, heldLaterStep, sameAction } from './lines';
import { moneyPick } from '../incomeLine';
import { plan } from '../pricing';
import { goalStep, lineStep, planStep, scoreInTwoPick, stepMoves } from './placement';
import { keptActions } from './legal';

/**
 * The Corp's decision pipeline, Q0 to Q7, one function for the
 * Normal Corp (corpAI.ts HeuristicCorpAI, its look-ahead the turn planner) and the planner's rollouts (no look-ahead, no counted questions).
 *
 *   Q1 win now (winNow.ts) · Q3 score now (scoreNowPlan; a pick that keeps the score stands, keepsScore) · Q0 a prompt
 *   (prompts.ts) · Q7 the order (corp/candidates.ts, the caller's rank) with the look-ahead over it, skipped once a
 *   counted question has the click · Q6 money (incomeLine.ts moneyPick) · Q4/Q5 the held line's step or a two-turn line
 *   begun (scoreInTwoPick, corp/placement.ts; lineAsk, which the planner's playouts ask too: playoutLine) · the gap step
 *   (placement.ts goalStep: the gameplan's goal can be reached, after Q5 and before Q6; counted decisions only, the
 *   playouts do not ask it). Placement is inside the candidates: each install is already at place's
 *   server, so nothing rewrites the pick.
 *
 * Q2 (the turn-start window, rule 5.6.1b) is the order's (the rez candidates at corp_turn_start, line 4).
 */

export interface CorpMemory {
  /** plan.scoreInTwo (counted scoring C2): the two-turn score line this Corp holds, keyed by game id (corp/lines.ts). */
  heldLine: HeldLine | null;
}

export interface CorpContext {
  /** The counted questions (Q1, Q3 to Q6): the deciding Corp; off in the planner's rollouts. */
  counted: boolean;
  memory: CorpMemory;
  /** Q7's order: main-phase actions, first first (corp/candidates.ts asRanked). */
  rank(state: GameState, legal: GameAction[]): ScoredAction[];
  /** Q7's look-ahead over the order (the turn planner); null: the order's first. */
  lookahead?(state: GameState, ranked: ScoredAction[]): GameAction | null;
  /** The action played (the caller's loop guard). */
  note(action: GameAction): void;
  /** Saves the look-ahead's memory before a decision on a view, returning its restore (corpDecide's fallback). */
  snapshot?(): () => void;
}


/**
 * ai-honest-corp-decision: the deciding Corp's decisions taken again on the real state (an answer not legal there, a
 * prompt the view cannot hold), by cause, for the fire count (scripts/honest-corp-decision); expected near zero.
 */
export const honestCorpCounts: Record<string, number> = {};
export const countHonest = (cause: string) => void (honestCorpCounts[cause] = (honestCorpCounts[cause] ?? 0) + 1);

/**
 * The Corp's action at `state` (see the file comment). `view`: the state every question reads (ai-honest-corp-decision,
 * rule 10.2.2a: the deciding Corp's own deal, turnPlanner.ts corpDecisionView; by default the state itself, as for the
 * planner's rollouts). The legal list is the real state's. The answer must be legal on the real
 * state: one that is not (the view and the state disagree about something public) is thrown away before anything is
 * committed (the loop guard, the held line, the planner's line) and the decision is
 * taken again on the real state, and counted (countHonest). So is a prompt whose named cards the view cannot hold where
 * they are (`inPlace` false: turnPlanner.ts promptCardsInPlace).
 */
export function corpDecide(state: GameState, ctx: CorpContext, view: GameState = state, inPlace = true): GameAction {
  if (view !== state && activePrompt(state) && !inPlace) {
    countHonest(`promptReal:${promptKind(state)}`);
    view = state;
  }
  const held = view !== state ? structuredClone(ctx.memory.heldLine) : null;
  const restore = view !== state ? ctx.snapshot?.() : undefined;
  const out = decideOn(state, view, ctx);
  if (view !== state && !isLegalAction(state, out.action)) {
    countHonest(activePrompt(state) ? 'illegalPrompt' : 'illegalAction');
    ctx.memory.heldLine = held;
    restore?.();
    return corpDecide(state, ctx, state);
  }
  if (out.held !== undefined) ctx.memory.heldLine = out.held;
  if (out.note) ctx.note(out.action);
  return out.action;
}

/** The kind of the active prompt, for the counts: kind, card and step. */
function promptKind(state: GameState): string {
  const p = activePrompt(state)!;
  return 'source' in p ? `${p.kind}:${p.source.cardCode}:${p.source.step}` : p.kind;
}

/** One decision read on `view` (the real `state` only for the legal list), its commits returned for corpDecide to make. Its pricing frame (inDecision) is made here, the decision's entry. */
function decideOn(state: GameState, view: GameState, ctx: CorpContext): { action: GameAction; note: boolean; held?: HeldLine | null } {
  return inDecision(view, 'corp', () => decideIn(state, view, ctx));
}

function decideIn(state: GameState, view: GameState, ctx: CorpContext): { action: GameAction; note: boolean; held?: HeldLine | null } {
  // Q1. plan.winNow (bug report #33): a line that wins the game this turn is played before any judgement (winNow.ts)
  if (ctx.counted) {
    const win = winNowAction(view);
    if (win) return tookClick('winNow', { action: win, note: true });
  }
  // Q3. plan.scoreNow (counted scoring C1): a line that scores an agenda this turn, the same search (winNow.ts); the
  // Corp's own pick stands while it keeps the score (keepsScore), the line's action is played otherwise
  const score = ctx.counted ? scoreNowPlan(view) : null;
  // A pick of cards inside the line keeps Jeff's Archives rule where an answer that keeps it also keeps the score
  // (archivesRuleAnswers, keepsScore); the line's answer otherwise
  if (score && activePrompt(view)) {
    const kept = archivesRuleAnswers(view);
    const first = !kept || kept.has(JSON.stringify(score.first)) ? score.first : (promptAnswers(view, 'corp').find(a => kept.has(JSON.stringify(a)) && keepsScore(view, a, score)) ?? score.first);
    return { action: first, note: true };
  }
  // Q0. A prompt
  if (activePrompt(view)) return { action: answerPrompt(view, 'corp'), note: false };
  // The no-self-deck guard (corp/legal.ts): every layer below reads the list without the actions that deck the Corp
  const legal = keptActions(view, getLegalActions(state, 'corp'));
  const ranked = ctx.rank(view, legal);
  note(d => d.onOrder?.(view, ranked));
  const turnStart = view.turnStep?.kind === 'corp_turn_start';
  // Planner speed P1: the count has decided this click, so the look-ahead is not run. A scoreNow line: the Corp's pick
  // is then the order's first, kept while it keeps the score (keepsScore), the line's action otherwise. A held two-turn
  // line on a later turn (Q4): its step (advance or score, heldLaterStep) does not depend on the pick, and scoreInTwoPick
  // plays it (lineAsk). Spec 1.3 authority 2: the step a two-turn line plays now (Q5) is the line's, asked before the
  // look-ahead and never weighed by it.
  let by = 'order';
  const choose = (decided: boolean, lineFirst: GameAction | null): GameAction => {
    // Jeff's gameplan (placement.ts planStep, 12-19): on a counted click the step says what kind of move it makes, and
    // the look-ahead and the order pick only among that step's moves (stepMoves). The gap step (goalStep) is asked only
    // where no step applies
    const step = !decided && ctx.counted && !turnStart ? planStep(view) : null;
    if (step) tally('goal', step.kind === 'centrals' ? 'stepCentrals' : step.kind === 'build' ? 'stepBuild' : step.kind === 'cover' ? 'stepCover' : 'stepScore');
    const moves = step ? stepMoves(view, ranked, step) : ranked;
    const goal = !decided && !step && ctx.counted && !turnStart ? goalStep(view, legal) : null;
    const planned = ctx.lookahead && !turnStart && !decided && !goal ? ctx.lookahead(view, moves) : null;
    // Q6. Money step M1 (incomeLine.ts): an econ operation that nets credits is the counted pick for its click, ahead of
    // the Corp's own; a score this turn, a held two-turn line's step, or the Corp's own pick moving an agenda keeps the click.
    // So does a look-ahead pick that is a support play (candidates.ts supportPlay: the order's `effect`):
    // the look-ahead played it out against the other candidates, the econ plays among them
    const ownSupport = !!planned && !!(ranked.find(r => planned && sameAction(r.action, planned as unknown as Record<string, unknown>)) as { effect?: boolean } | undefined)?.effect;
    if (ownSupport && !decided && ctx.counted && !turnStart && plan().corpDebts.moneyStep) tally('money', 'supportKept');
    const money = !decided && !goal && ctx.counted && !turnStart && plan().corpDebts.moneyStep && !ownSupport ? moneyPick(view, planned ?? ranked[0]?.action) : null;
    let chosen = lineFirst ?? goal ?? money ?? planned ?? (moves[0]?.score > -Infinity ? moves[0].action : legal.find(a => a.type === 'END_TURN') ?? legal[0]);
    // plan.corpDebts.tagFirst: the planner's leaf counts a tag kept as a trash still to come, but the Runner clears it on its turn
    if (!lineFirst && plan().corpDebts.tagFirst && ranked[0]?.action.type === 'TRASH_RESOURCE' && ranked[0].tagFirst) chosen = ranked[0].action;
    by = chosen === lineFirst ? 'lineStep' : chosen === goal ? 'goalStep' : chosen === money ? 'money' : chosen === planned ? 'lookahead' : 'order';
    return chosen;
  };
  if (score) {
    let picked = choose(true, null);
    if (!keepsScore(view, picked, score)) picked = score.first;
    return tookClick('scoreNow', { action: picked, note: true });
  }
  // Q4, Q5. plan.scoreInTwo (counted scoring C2): a held two-turn score line's step, else the pick (lineAsk, shared with
  // the planner's playouts: playoutLine)
  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));
  if (!ctx.counted) {
    tally('scoreInTwo', 'rolloutDecisions');
    if (two.lineFirst || two.action !== two.chosen) tally('scoreInTwo', 'rolloutTaken');
  }
  // Who took the click (measurement): Q4's later step, Q5's step, Q6 money, the look-ahead, the order's first; 'linePick'
  // when scoreInTwoPick played its line's step in place of the pick
  if (ctx.counted) tookClick(two.later ? 'heldLater' : two.action !== two.chosen ? 'linePick' : by, two);
  return { action: two.action!, note: true, held: two.held };
}

/** Tells the measurement hook (diagnostics onDecided) which step of the pipeline took a main-phase decision; returns `out`. */
function tookClick<T>(step: string, out: T): T {
  note(d => d.onDecided?.(step));
  return out;
}

/**
 * Q4 and Q5, the one sequence, for corpDecide and the planner's playouts (playoutLine):
 * a held line's later-turn step (Q4), else the step a held or new two-turn line plays now (Q5, lineStep on a copy); then
 * `choose` picks the click (null: none), and scoreInTwoPick plays the line's step, keeps the line (`held` is changed in
 * place, the line to keep is the result's); a spare click is played as picked.
 */
export function lineAsk(state: GameState, held: HeldLine | null, choose: (lineFirst: GameAction | null, later: boolean) => GameAction | null) {
  const later = !!heldLaterStep(state, held);
  const lineFirst = !later ? lineStep(state, held ? structuredClone(held) : null) : null;
  const chosen = choose(lineFirst, later);
  const two = chosen ? scoreInTwoPick(state, chosen, held) : { action: null, held };
  return { ...two, lineFirst, chosen, later };
}

/**
 * The Corp of one planner playout. It holds `held` (a copy of the deciding Corp's line, one per
 * playout, so nothing reaches the real memory or another playout), its order reads it, the first action (the planner's
 * candidate, never replaced) only brings it up to date, and each later main-phase step with clicks asks lineAsk on the
 * order's first open entry, after a score (Q3's precedence, which playouts do not ask). Its scoreInTwo
 * counts go to the playoutLine group.
 */
export function playoutLine(held: HeldLine | null, rank: (state: GameState, held: HeldLine | null) => ScoredAction[]) {
  let line = held;
  return {
    rank: (state: GameState) => rank(state, line),
    // Only the held line is kept (F146)
    first: (state: GameState, action: GameAction) => {
      line = unsunk(() => scoreInTwoPick(state, action, line)).held;
    },
    step(state: GameState, pick: GameAction | null): GameAction | null {
      if (pick?.type === 'SCORE_AGENDA') return (tally('playoutLine', 'scoreFirst'), pick);
      const two = unsunk(() => lineAsk(state, line, lineFirst => lineFirst ?? pick));
      tally('playoutLine', two.later ? 'q4Asks' : 'q5Asks');
      const why = two.later ? 'q4Takes' : 'q5Steps';
      if (two.action && two.action !== pick) {
        tally('playoutLine', why);
        note(d => d.onPlayoutLine?.(pick, two.action!, why));
      }
      line = two.held;
      return two.action;
    },
  };
}
