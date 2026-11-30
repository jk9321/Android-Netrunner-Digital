import { CardInstance, GameAction, GameState, getLegalActions, isLegalAction } from '../core';
import { Agent, FreeActionGuard, ScoredAction } from './agent';
import { asSide } from './synergy';
import { inDecision } from './handValues';
import { PlanMemory, corpDecisionView, dominated, planTurn, plannerOn, promptCardsInPlace } from './turnPlanner';
import { type ReplyCall, replySampled } from './runnerReply';
import { decideRez, perfectRecallTarget } from './corp/rez';
import { holdingRezIds, rezMoney } from './corp/rezMoney';
import { runStands } from './corp/hold';
import { runLoss } from './corp/pools';
import { registerCorpPorts } from './corpPorts';
import { plan } from './pricing';
import { CorpMemory, corpDecide, countHonest, playoutLine } from './corp/core';
import { asRanked, corpCandidates, freeInstallTarget, plannerIntake, purgePass } from './corp/candidates';

/**
 * The Corp agent (Step 4 Stage C, spec-step4-corp-core.md 2.1): a shell over the pipeline (corp/core.ts corpDecide), the
 * order of ordinary moves (corp/candidates.ts) and the turn planner as its look-ahead. It holds no rule and no number; the
 * hand-set move ranking that lived here is deleted. It stays outside corp/ because the turn planner and the Runner reply
 * import the agent.
 */

export interface HeuristicOptions {
  /** Deck-aware rules (synergy.ts). Off: the AI as it was before them. */
  synergy?: boolean;
  /** Log each move's synergy reasons to the console. */
  debug?: boolean;
  /** The whole-turn planner while plan.turnPlanner is on (default on; the Hard AI's search turns it off). */
  planner?: boolean;
}

export class HeuristicCorpAI implements Agent {
  readonly side = 'corp' as const;
  private freeActions = new FreeActionGuard(['END_TURN', 'START_TURN']);
  readonly synergy: boolean;
  private debug: boolean;
  private planner: boolean;
  private planMemory: PlanMemory = { line: [] };
  /** What the pipeline carries between decisions (corp/core.ts): the held two-turn score line. */
  private memory: CorpMemory = { heldLine: null };

  constructor(options: HeuristicOptions = {}) {
    this.synergy = options.synergy ?? true;
    this.debug = options.debug ?? false;
    this.planner = options.planner ?? true;
  }

  chooseAction(state: GameState): GameAction {
    return asSide('corp', () => this.decide(state));
  }

  /** The pipeline (corp/core.ts corpDecide), the order at Q7 and the turn planner over it; the deciding Corp reads its own view for the whole decision (rule 10.2.2a). */
  private decide(state: GameState): GameAction {
    const view = this.planner ? corpDecisionView(state) : state;
    const ctx = { synergy: this.synergy, counted: this.synergy && this.planner, memory: this.memory, debug: this.debug, note: (a: GameAction) => this.notePlayed(a) };
    const snapshot = () => {
      const line = [...this.planMemory.line];
      return () => void (this.planMemory.line = line);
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
    const rollout = new HeuristicCorpAI({ synergy: this.synergy, planner: false });
    const reply = plan().runnerReply ? (s: GameState, leaf: (s: GameState) => number, call?: ReplyCall) => replySampled(s, this.synergy, leaf, call) : undefined;
    // F136 (ruling-phase-a rev 2): a dead purge in the intake gives its place to the pass (corp/candidates.ts purgePass)
    const pass = purgePass(state, ranked, dominated);
    const line = () => pass.line(playoutLine(structuredClone(this.memory.heldLine), (s, held) => rollout.rankMainActions(s, undefined, held)));
    return pass.picked(planTurn(state, 'corp', ranked, { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), reply, memory: this.planMemory, intake: (open, k) => plannerIntake(open, k, pass.swap), line }, this.synergy));
  }

  /** Main-phase actions in the order (corp/candidates.ts); the position in it is the only number (asRanked). `held`: the line place reads (a playout's own copy, playoutLine; this Corp's by default). */
  rankMainActions(state: GameState, legal = getLegalActions(state, 'corp'), held: CorpMemory['heldLine'] = this.memory.heldLine): ScoredAction[] {
    // rule 10.2.2a: the deciding Corp's own deal (a rollout plays on it already); the legal list is the real state's. Read
    // in the decision's pricing frame (corp/core.ts decideOn); asked on its own, the ranking opens it (inDecision)
    const view = this.planner ? corpDecisionView(state) : state;
    return inDecision(view, 'corp', () => {
      this.freeActions.start(state, state.corp.clicks);
      return asRanked(view, corpCandidates(view, legal, { held, freeExhausted: this.freeActions.exhausted }));
    });
  }

  /** The rez window of a run (corp/rez.ts); the deciding Corp's on its own view under its own context, taken again on the real state if not legal there (rule 10.2.2a). */
  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return asSide('corp', () => {
      const view = this.planner ? corpDecisionView(state) : state;
      const action = this.planner ? inDecision(view, 'corp', () => decideRez(view, cards, this.synergy)) : decideRez(view, cards, this.synergy);
      if (view === state || !action || isLegalAction(state, action)) return action;
      countHonest('illegalRez');
      return inDecision(state, 'corp', () => decideRez(state, cards, this.synergy));
    });
  }
}

// The Corp owners the valuation layer and prompts.ts read (Stage B review R8): one registration, as the Corp agent loads
registerCorpPorts({
  keep: state => rezMoney(state).keep,
  holdingRezIds,
  // Stage C1b: the free install reads the order (corp/candidates.ts)
  freeInstallTarget,
  perfectRecallTarget,
  // Stage D item 1 follow-up 3: the run term in prompts.ts (the hold owner's run stand with its key; the let-in loss)
  runStands,
  runLoss,
});
