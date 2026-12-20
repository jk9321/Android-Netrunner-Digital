import { CardInstance, GameAction, GameState, getLegalActions, isLegalAction } from '../core';
import { Agent, FreeActionGuard, ScoredAction } from './agent';
import { agentDecision } from './pricing';
import { inDecision } from './handValues';
import { PlanMemory, corpDecisionView, dominated, planTurn, plannerOn, promptCardsInPlace } from './turnPlanner';
import { type ReplyAgents, type ReplyCall, replySampled } from './runnerReply';
import { HeuristicRunnerAI } from './runnerAI';
import { decideRez, letInValue } from './corp/rez';
import { holdingRezIds, rezMoney } from './corp/rezMoney';
import { runStands } from './corp/hold';
import { runLoss } from './corp/pools';
import { registerCorpPorts } from './corpPorts';
import { thinnestCentrals } from './corp/placement';
import { rezCostAnswer, rezSetCost } from './rezPayment';
import { plan } from './pricing';
import { CorpMemory, corpDecide, countHonest, playoutLine } from './corp/core';
import { asRanked, corpCandidates, offeredIceServers, plannerIntake, purgeLive, purgePass } from './corp/candidates';
import { keptActions } from './corp/legal';

/**
 * The Corp agent: a shell over the pipeline (corp/core.ts corpDecide), the
 * order of ordinary moves (corp/candidates.ts) and the turn planner as its look-ahead. It holds no rule and no number. It stays outside corp/ because it
 * builds the agents its look-ahead plays (REPLY_AGENTS).
 */

export interface HeuristicOptions {
  /** The whole-turn planner while plan.turnPlanner is on (default on; off in the planner's rollouts). */
  planner?: boolean;
}

/** The agents each Runner-reply sample plays, planners off (runnerReply.ts imports no agent): the one place they are chosen. */
export const REPLY_AGENTS: ReplyAgents = { corp: () => new HeuristicCorpAI({ planner: false }), runner: () => new HeuristicRunnerAI({ planner: false }) };

export class HeuristicCorpAI implements Agent {
  readonly side = 'corp' as const;
  private freeActions = new FreeActionGuard(['END_TURN', 'START_TURN']);
  private planner: boolean;
  private planMemory: PlanMemory = { line: [] };
  /** What the pipeline carries between decisions (corp/core.ts): the held two-turn score line. */
  private memory: CorpMemory = { heldLine: null };

  constructor(options: HeuristicOptions = {}) {
    this.planner = options.planner ?? true;
  }

  chooseAction(state: GameState): GameAction {
    return agentDecision('corp', () => this.decide(state));
  }

  /** The pipeline (corp/core.ts corpDecide), the order at Q7 and the turn planner over it; the deciding Corp reads its own view for the whole decision (rule 10.2.2a). */
  private decide(state: GameState): GameAction {
    const view = this.planner ? corpDecisionView(state) : state;
    const ctx = { counted: this.planner, memory: this.memory, note: (a: GameAction) => this.notePlayed(a) };
    const snapshot = () => {
      const line = [...this.planMemory.line];
      const seen = this.planMemory.seen;
      return () => void Object.assign(this.planMemory, { line, seen });
    };
    const lookahead = this.planner ? (s: GameState, ranked: ScoredAction[]) => (plannerOn('corp') ? this.plan(s, ranked) : null) : undefined;
    return corpDecide(state, { ...ctx, rank: (s, legal) => this.rankMainActions(s, legal), lookahead, snapshot }, view, promptCardsInPlace(state, view));
  }

  /** Counts actions in a row that spent no click (loop guard). */
  notePlayed(action: GameAction) {
    this.freeActions.played(action);
  }

  /** The whole-turn planner's pick (plan.turnPlanner), its playouts by a fresh copy of this AI, each on its own copy of this Corp's held line (A1, playoutLine). */
  private plan(state: GameState, ranked: ScoredAction[]): GameAction | null {
    const rollout = new HeuristicCorpAI({ planner: false });
    const reply = plan().runnerReply ? (s: GameState, leaf: (s: GameState) => number, call?: ReplyCall) => replySampled(s, leaf, REPLY_AGENTS, call) : undefined;
    // F136: a dead purge in the intake gives its place to the pass (corp/candidates.ts purgePass)
    const pass = purgePass(state, ranked, dominated);
    const line = () => pass.line(playoutLine(structuredClone(this.memory.heldLine), (s, held) => rollout.rankMainActions(s, undefined, held)));
    return pass.picked(planTurn(state, 'corp', ranked, { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), reply, memory: this.planMemory, intake: (open, k) => plannerIntake(open, k, pass.swap, purgeLive(state)), line }));
  }

  /** Main-phase actions in the order (corp/candidates.ts); the position in it is the only number (asRanked). `held`: the line place reads (a playout's own copy, playoutLine; this Corp's by default). */
  rankMainActions(state: GameState, legal?: GameAction[], held: CorpMemory['heldLine'] = this.memory.heldLine): ScoredAction[] {
    // rule 10.2.2a: the deciding Corp's own deal (a rollout plays on it already); the legal list is the real state's. Read
    // in the decision's pricing frame (corp/core.ts decideOn); asked on its own, the ranking opens it (inDecision). By
    // default the list is the guard's (corp/legal.ts keptActions: no action that decks the Corp)
    const view = this.planner ? corpDecisionView(state) : state;
    return inDecision(view, 'corp', () => {
      this.freeActions.start(state, state.corp.clicks);
      return asRanked(view, corpCandidates(view, legal ?? keptActions(view, getLegalActions(state, 'corp')), { held, freeExhausted: this.freeActions.exhausted }));
    });
  }

  /** The rez window of a run (corp/rez.ts); the deciding Corp's on its own view under its own context, taken again on the real state if not legal there (rule 10.2.2a). */
  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return agentDecision('corp', () => {
      const view = this.planner ? corpDecisionView(state) : state;
      const action = this.planner ? inDecision(view, 'corp', () => decideRez(view, cards)) : decideRez(view, cards);
      if (view === state || !action || isLegalAction(state, action)) return action;
      countHonest('illegalRez');
      return inDecision(state, 'corp', () => decideRez(state, cards));
    });
  }
}

// The Corp owners the valuation layer and prompts.ts read: one registration, as the Corp agent loads
registerCorpPorts({
  keep: state => rezMoney(state).keep,
  holdingRezIds,
  // The run term in prompts.ts (the hold owner's run stand with its key; the let-in loss)
  runStands,
  runLoss,
  // The trace bid in prompts.ts (a trace that stops the run's steals and trashes)
  letIn: state => letInValue(state),
  // The price of an ice in R&D (handValues.ts placedIce): where the order offers its install
  iceServers: offeredIceServers,
  // The tie between an ice install prompt's servers in prompts.ts: HQ and R&D in the ice fallback's order
  centralOrder: (state, card) => thinnestCentrals(state, card),
  // The way an ice's rez cost is paid (a forfeit or credits): the counts' price, for the rez-cost prompt in prompts.ts
  rezCostAnswer: state => rezCostAnswer(state),
  // What a rez takes from the pool and pays back (a forfeit, hosted credits), for the rez budget in iceValues.ts
  rezPaid: (state, ice, credits) => rezSetCost(state, [ice], credits),
});
