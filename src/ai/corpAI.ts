import { CardInstance, GameAction, GameState, getLegalActions, isLegalAction } from '../core';
import { Agent, FreeActionGuard, ScoredAction } from './agent';
import { agentDecision } from './pricing';
import { inDecision } from './handValues';
import { PlanMemory, corpDecisionView, dominated, planTurn, plannerOn, promptCardsInPlace } from './turnPlanner';
import { type ReplyCall, armReplySide, replySampled } from './runnerReply';
import { decideRez, letInValue } from './corp/rez';
import { holdingRezIds, rezMoney } from './corp/rezMoney';
import { runStands } from './corp/hold';
import { runLoss } from './corp/pools';
import { registerCorpPorts } from './corpPorts';
import { thinnestCentrals } from './corp/placement';
import { plan } from './pricing';
import { CorpMemory, corpDecide, countHonest, playoutLine } from './corp/core';
import { asRanked, corpCandidates, offeredIceServers, plannerIntake, purgePass } from './corp/candidates';
import { keptActions } from './corp/legal';

/**
 * The Corp agent: a shell over the pipeline (corp/core.ts corpDecide), the
 * order of ordinary moves (corp/candidates.ts) and the turn planner as its look-ahead. It holds no rule and no number. It stays outside corp/ because the turn planner and the Runner reply
 * import the agent.
 */

export interface HeuristicOptions {
  /** The whole-turn planner while plan.turnPlanner is on (default on; the Hard AI's search turns it off). */
  planner?: boolean;
  /**
   * Decide on the deciding Corp's own deal (turnPlanner.ts corpDecisionView; rule 10.2.2a), so the Runner's grip and
   * R&D's order are a guess. Default: with the planner. A Corp in a sample the Runner plays out (runnerReply.ts, the
   * Runner's Corp reply) sets it with the planner off: the board it plays on holds the Runner's real grip.
   */
  ownView?: boolean;
  /** Stage 0 arm D's turn-2 Corp: `counted`, the counted questions (default: with the planner); `heldLine`, a playout's held line to start with. */
  counted?: boolean;
  heldLine?: CorpMemory['heldLine'];
}

export class HeuristicCorpAI implements Agent {
  readonly side = 'corp' as const;
  private freeActions = new FreeActionGuard(['END_TURN', 'START_TURN']);
  private planner: boolean;
  private ownView: boolean;
  private counted: boolean;
  private planMemory: PlanMemory = { line: [] };
  /** What the pipeline carries between decisions (corp/core.ts): the held two-turn score line. */
  private memory: CorpMemory;

  constructor(options: HeuristicOptions = {}) {
    this.planner = options.planner ?? true;
    this.ownView = options.ownView ?? this.planner;
    this.counted = options.counted ?? this.planner;
    this.memory = { heldLine: options.heldLine ? structuredClone(options.heldLine) : null };
  }

  chooseAction(state: GameState): GameAction {
    return agentDecision('corp', () => this.decide(state));
  }

  /** The pipeline (corp/core.ts corpDecide), the order at Q7 and the turn planner over it; the deciding Corp reads its own view for the whole decision (rule 10.2.2a; ownView). */
  private decide(state: GameState): GameAction {
    const view = this.ownView ? corpDecisionView(state) : state;
    const ctx = { counted: this.counted, memory: this.memory, note: (a: GameAction) => this.notePlayed(a) };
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
    const reply = plan().runnerReply ? (s: GameState, leaf: (s: GameState) => number, call?: ReplyCall) => replySampled(s, leaf, call, armReplySide(call?.arm)) : undefined;
    // F136: a dead purge in the intake gives its place to the pass (corp/candidates.ts purgePass)
    const pass = purgePass(state, ranked, dominated);
    const line = () => pass.line(playoutLine(structuredClone(this.memory.heldLine), (s, held) => rollout.rankMainActions(s, undefined, held)));
    return pass.picked(planTurn(state, 'corp', ranked, { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), reply, memory: this.planMemory, intake: (open, k) => plannerIntake(open, k, pass.swap), line }));
  }

  /** Main-phase actions in the order (corp/candidates.ts); the position in it is the only number (asRanked). `held`: the line place reads (a playout's own copy, playoutLine; this Corp's by default). */
  rankMainActions(state: GameState, legal?: GameAction[], held: CorpMemory['heldLine'] = this.memory.heldLine): ScoredAction[] {
    // rule 10.2.2a: the deciding Corp's own deal (ownView; a rollout plays on it already); the legal list is the real state's. Read
    // in the decision's pricing frame (corp/core.ts decideOn); asked on its own, the ranking opens it (inDecision). By
    // default the list is the guard's (corp/legal.ts keptActions: no action that decks the Corp)
    const view = this.ownView ? corpDecisionView(state) : state;
    return inDecision(view, 'corp', () => {
      this.freeActions.start(state, state.corp.clicks);
      return asRanked(view, corpCandidates(view, legal ?? keptActions(view, getLegalActions(state, 'corp')), { held, freeExhausted: this.freeActions.exhausted }));
    });
  }

  /** The rez window of a run (corp/rez.ts); the deciding Corp's on its own view under its own context, taken again on the real state if not legal there (rule 10.2.2a). */
  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return agentDecision('corp', () => {
      const view = this.ownView ? corpDecisionView(state) : state;
      const action = this.ownView ? inDecision(view, 'corp', () => decideRez(view, cards)) : decideRez(view, cards);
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
});
