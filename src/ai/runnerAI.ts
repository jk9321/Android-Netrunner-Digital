import { CardInstance, GameAction, GameState, activePrompt, getCardScript, getLegalActions, isLegalAction } from '../core';
import { makeRoomSets } from '../core/engine/actions/install';
import { installedIce } from '../core/engine/cardEffects';
import { openInstalled } from '../core/engine/helpers';
import { Agent, FreeActionGuard, HeuristicOptions, ScoredAction } from './agent';
import { digValue, evaluate } from './evaluate';
import { answerPrompt, runEventOptions } from './prompts';
import { simulate } from './promptOutcome';
import { PlanMemory, type PlannerAI, planTurn, plannerOn, runnerDecisionView } from './turnPlanner';
import { runnerUnknownSlots } from './runnerReply';
import { NOTHING, RunnerMemory } from './runs';
import { abilityBreachWorth } from './breachWorth';
import { inDecision } from './handValues';
import { agentDecision, P, plan, pricing } from './pricing';
import { CARDS, abilityBreachOf } from './cards';
import { RunnerContext, runnerDecide, runnerOffTurn } from './runner/core';
import { RUNNER_TERMS } from './runner/terms';
import { clickOrder, withClicks } from './bestClick';
import { honestPromptAnswer, honestPromptView } from './runner/prompt';
import { type RunAsk, type RunRow, bestLine, rankRunRows, runOutcome, runRow } from './runner/read';
import type { LineHolder } from './runner/inRun';
import { heldStealAnswer, stealLines, turnOf } from './runner/stealLine';
import { searchAnswer } from './runner/searchLine';
import { type GuessMemory, guessedIceBoard, iceGuessCounts } from './iceGuess';
import { barred } from './hold';
import { landsTooSoon } from './landingTurn';
// The Runner's walk readers for prompts.ts and the card entries (runnerPorts.ts), filled as runner/ports.ts loads
import './runner/ports';
import { K } from './params';

// Read when called, not built at load: this module is in the import cycle {runnerAI, runnerReply, turnPlanner}
// (tests/codeHealth.test.ts, tests/trojansLoad.test.ts), and a load-time read is unsafe here.
// The trojans are the entries with runFacts.trojan (Botulus, Tranquilizer); their host's worth is counterValues.ts
// trojanHostWorth
const isTrojan = (code: string) => !!CARDS[code]?.runFacts?.trojan;
/**
 * The board a run event's run is asked on, the pre-play board with the Runner as the play
 * left it (its play cost paid, rule 1.16.7, before its run begins). The Runner's side is the engine's post-play one (`after`), not one patched field, so the played event is
 * out of the grip (rule 8.6.7a: placed in the play area before its cost is paid; there for the run, 8.6.5), and the walk's
 * grip (its flatline test, 10.4.4, and its damage mark) is the grip the run has. The clicks are the play's left plus the
 * run's own (the run's click is the run's own; rules 1.16.7, 1.16.9, 1.16.10). Kept from
 * `state`: the stack (the deciding view's: the Runner does not know its order), less
 * the cards the play took from it (Side Hustle paying out as the run begins draws one, which would otherwise stand in the
 * grip and the stack at once, a value loop) and with any it put there at the end.
 * Readers of this shape (RULE-SEAM-READERS): scoreMain's server prompt and its run begun, the planner's runOutcome; Window
 * of Opportunity's, prompts.ts's server prompt and the in-run readers already ask on a board after the play.
 */
export const paidBoard = (state: GameState, after: GameState): GameState => {
  const left = new Set(after.runner.stack.map(c => c.instanceId));
  const was = new Set(state.runner.stack.map(c => c.instanceId));
  const stack = [...state.runner.stack.filter(c => left.has(c.instanceId)), ...after.runner.stack.filter(c => !was.has(c.instanceId))];
  // The clicks the play left plus the run's own one (the walk takes one click off a board with no run, so
  // it plans on exactly the clicks the cost left: Maintenance Access's extra click, a run ability's clicks, Hannah's gain)
  return { ...state, runner: { ...after.runner, clicks: after.runner.clicks + 1, stack } };
};

/** The server a rig card's ability at `index` breaches outside a run (CardAI.abilityBreach), or undefined. */
function abilityBreachUse(state: GameState, cardId: string, index: number): string | undefined {
  const r = state.runner.rig;
  const card = [...r.programs, ...r.hardware, ...r.resources].find(c => c.instanceId === cardId);
  const fact = card && abilityBreachOf(card.cardCode);
  return fact && fact.ability === index ? fact.server : undefined;
}

/**
 * B1 with a run card's success credits on it: the board less the line's n clicks, the gain in the pool,
 * and taken off the card it leaves (`from`, Red Team's hosted credits).
 */
function gainedOn(board: GameState, n: number, gain: number, from?: string): GameState {
  const r = board.runner;
  const off = (list: CardInstance[]) => (from ? list.map(c => (c.instanceId === from ? { ...c, tokens: { ...c.tokens, credit: Math.max(0, (c.tokens.credit ?? 0) - gain) } } : c)) : list);
  return { ...board, runner: { ...r, credits: r.credits + gain, clicks: Math.max(0, r.clicks - n), rig: { ...r.rig, programs: off(r.rig.programs), hardware: off(r.rig.hardware), resources: off(r.rig.resources) } } };
}

/**
 * Rule-based Runner: builds economy, installs icebreakers for the ice
 * subtypes it can't break yet, and runs the server with the best expected
 * value for its cost. It only looks at public information when planning runs.
 */

/**
 * Whether a play is asked again on fewer clicks (bestClick.ts): events and card abilities, unless the play is a run or
 * begins one (its row is a walk; two runs are substitutes). Runs, installs and the basic actions are not (the basic
 * credit click is the reference every re-asked play is read against).
 */
function reAskedPlay(view: GameState, action: GameAction): boolean {
  if (action.type !== 'PLAY_OPERATION_OR_EVENT' && action.type !== 'USE_ABILITY') return false;
  const after = simulate(view, action);
  if (!after) return false;
  const ask = activePrompt(after);
  return !(after.activeRun && !view.activeRun) && !(ask?.kind === 'effect_choice' && ask.options.length > 0 && ask.options.every(o => after.corp.servers[o.id]));
}

const ownsInstalled = ({ runner: { rig } }: GameState, id: string) => [...rig.programs, ...rig.hardware, ...rig.resources].some(c => c.instanceId === id);
/** The first use of `card`'s own abilities that gains credits, and the board it leaves; moneyInstead asks one click for the install and all of them. */
function payingUse(board: GameState, card: string, legal = getLegalActions(board, 'runner')): { action: GameAction; after: GameState } | undefined {
  for (const action of legal) {
    if (action.type !== 'USE_ABILITY' || action.cardInstanceId !== card) continue;
    const after = simulate(board, action);
    if (after && after.runner.credits > board.runner.credits) return { action, after };
  }
  return undefined;
}

export class HeuristicRunnerAI implements Agent {
  readonly side = 'runner' as const;
  private freeActions = new FreeActionGuard(['END_TURN', 'INITIATE_RUN']);
  private memory: RunnerMemory = new Map();
  private planner: boolean;
  private planMemory: PlanMemory = { line: [] };
  /** The ice guesses that counted as the last run began, by server (iceGuess.ts). */
  private readonly iceGuesses: GuessMemory = new Map();
  /** The walk's line last asked in a run (runner/inRun.ts LineHolder): reader 3's step at a prompt. */
  private readonly walkLine: LineHolder = {};
  /** Evaluate of a run row's B1 by (board, n) and the gain it carries, one ranking's (rankMainActions starts it afresh). */
  private b1 = new WeakMap<GameState, Map<string, number>>();

  constructor(options: HeuristicOptions = {}) {
    this.planner = options.planner ?? true;
  }

  chooseAction(state: GameState): GameAction {
    return agentDecision('runner', () => this.onGuessedIce(state, s => this.decide(s)));
  }

  /**
   * On the Corp's turn: the best paid ability to use now (Madani's install),
   * judged like a free action on the Runner's own turn, or null.
   */
  chooseOffTurn(state: GameState): GameAction | null {
    return agentDecision('runner', () => this.onGuessedIce(state, s => runnerOffTurn(s, this.runnerContext())));
  }

  /**
   * `ask` on the board with the facedown ice the Runner can guess from the cards it saw in HQ (iceGuess.ts): the deciding
   * Runner's only, never one a Corp decision imagines (the rollout's and the reply's Runners, the oracle's playout). An
   * answer the real board refuses is asked again there.
   */
  private onGuessedIce<T extends GameAction | null>(state: GameState, ask: (s: GameState) => T): T {
    if (!state.corp.iceFromHq || !this.planner || pricing().rootSide !== 'runner') return ask(state);
    this.remember(state);
    const board = inDecision(state, 'runner', () => guessedIceBoard(state, { memory: this.memory }, this.iceGuesses));
    if (board === state) return ask(state);
    iceGuessCounts.asked++;
    const action = ask(board);
    if (!action || isLegalAction(state, action)) return action;
    iceGuessCounts.refused++;
    return ask(state);
  }

  /** The off-turn question's scores, best first (runner/core.ts runnerOffTurn takes the first): not the ranking. */
  private offTurnRank(state: GameState): ScoredAction[] {
    this.freeActions.start(state, state.runner.clicks);
    // The baseline is scored on the same view as the actions
    const view = this.ownView(state);
    const before = evaluate(view, 'runner');
    return getLegalActions(state, 'runner')
      .filter(a => a.type === 'USE_ABILITY')
      .map(action => ({ action, score: this.scoreMain(view, action, before) }))
      .sort((a, b) => b.score - a.score);
  }

  /** The order of the questions (runner/core.ts runnerDecide) over this agent's context. */
  private decide(state: GameState): GameAction {
    return runnerDecide(state, this.runnerContext());
  }

  /** This agent as runner/core.ts reads it: its fields and its methods, built per decision (the fields stay its own). */
  runnerContext(): RunnerContext {
    return {
      view: s => this.ownView(s),
      memory: this.memory,
      remember: s => this.remember(s),
      walkLine: this.walkLine,
      prompt: s => heldStealAnswer(s, this.planMemory) ?? this.promptAnswer(s),
      counted: readWriteFullShuffle,
      rank: (s, legal) => this.rankMainActions(s, legal),
      lookahead: this.planner ? (s, ranked) => (plannerOn('runner') ? this.plan(s, ranked) : null) : undefined,
      offTurnRank: s => this.offTurnRank(s),
      clearInstead: (s, legal) => this.clearInstead(s, legal),
      moneyInstead: (s, legal) => this.moneyInstead(s, legal),
      moneyNext: (s, legal) => this.moneyNext(s, legal),
      note: a => this.notePlayed(a),
    };
  }

  /**
   * Root cards it has seen = the engine's marks (rezzed, faceup, `runnerKnows`; core/view.ts), only those: seen on access (rules 7.2.1; not as a candidate, 7.4.1a; not
   * on a replaced breach, 6.9.5b, 10.2.2b), new and unknown after HQ, R&D or facedown Archives (1.12.1, 1.12.3) unless seen going in (7.3.1a), kept through a derez (1.12.5).
   * An entry for a card gone back to HQ, R&D or facedown Archives goes: what the Runner knows of those zones is
   * the engine's marks (rdKnowledge.ts, helpers.ts); other entries for cards no longer installed stay as they were.
   */
  private remember(state: GameState) {
    for (const server of Object.values(state.corp.servers)) {
      for (const card of server.root) {
        if (openInstalled(card)) this.memory.set(card.instanceId, card.cardCode);
        else this.memory.delete(card.instanceId);
      }
    }
    for (const card of [...state.corp.hq, ...state.corp.rd, ...state.corp.archives.faceDown]) this.memory.delete(card.instanceId);
  }

  /** Counts actions in a row that spent no click (loop guard). */
  notePlayed(action: GameAction) {
    this.freeActions.played(action);
  }

  /** The whole-turn planner's pick (plan.turnPlanner). */
  private plan(state: GameState, ranked: ScoredAction[]): GameAction | null {
    return planTurn(state, 'runner', ranked, { ...this.rollout(), memory: this.planMemory, steal: stealLines(this.planMemory, this.memory) });
  }

  /** The planner's playouts: by a fresh copy of this AI with what it has seen. */
  private rollout(): PlannerAI {
    const rollout = new HeuristicRunnerAI({ planner: false });
    rollout.memory = new Map(this.memory);
    const options = { memory: this.memory };
    return {
      rank: s => rollout.rankMainActions(s),
      answer: s => rollout.chooseAction(s),
      runOutcome: (s, id, code, onto) => {
        const asked = code && onto ? paidBoard(s, onto) : s;
        return runOutcome(asked, id, code ? { ...runEventOptions(code, asked, id), ...options } : options, onto);
      },
      known: this.memory,
    };
  }

  /** Main-phase actions, best first, with this AI's score for each (the search AI starts from these). */
  rankMainActions(state: GameState, legal = getLegalActions(state, 'runner')): ScoredAction[] {
    // Read in the decision's pricing frame (runner/core.ts runnerDecide); asked on its own, the ranking opens it (inDecision)
    const view = this.ownView(state);
    return inDecision(view, 'runner', () => {
      this.freeActions.start(state, state.runner.clicks);
      this.b1 = new WeakMap();
      // Rule 10.2.2a: the baseline, the runs and the actions are all scored on the
      // Runner's own view, so the guess of the Corp's hidden cards is not a constant offset against END_TURN, REMOVE_TAG,
      // the runs' worth and the free-action cut; scoreMain is handed the view alone. The raw state left here reads
      // only the Runner's own cards
      const before = evaluate(view, 'runner');
      const actions = [...legal, ...makeRoomInstalls(view).filter(a => !barred(view, a))].filter(a => !landsTooSoon(view, a, this.memory));
      // A move's score is scoreMain's alone (REMOVE_TAG's flat is the debt plan.runnerDebts.tag there)
      const scored = (action: GameAction) => ({ action, score: this.scoreMain(view, action, before) });
      // Reader 1: the runs asked once each, after the other actions. A draw is the board's difference like any move
      const isRun = (a: GameAction) => a.type === 'INITIATE_RUN';
      const rows = actions.map(action => (isRun(action) ? { action, score: -Infinity } : scored(action)));
      const runs = rows.filter(r => r.action.type === 'INITIATE_RUN');
      const asks: RunAsk[] = runs.map(r => {
        const id = (r.action as Extract<GameAction, { type: 'INITIATE_RUN' }>).targetServerId;
        return { server: id, options: { memory: this.memory } };
      });
      // Each row on the board's scale (onBoard)
      const rated = rankRunRows(view, asks);
      runs.forEach((r, i) => (r.score = this.onBoard(rated[i], view, before)));
      rows.sort((a, b) => b.score - a.score);
      // The plays this turn has room for, in the order of the click each is worth most on (bestClick.ts): priced on
      // the same boards with fewer clicks
      const boards = new Map<number, { seen: GameState; before: number }>();
      const price = (k: number, action: GameAction) => {
        let at = boards.get(k);
        if (!at) {
          const seen = withClicks(view, 'runner', k);
          boards.set(k, (at = { seen, before: evaluate(seen, 'runner') }));
        }
        return this.scoreMain(at.seen, action, at.before);
      };
      return clickOrder(state, 'runner', rows, { price, reAsked: action => reAskedPlay(view, action) });
    });
  }

  /** Cards seen so far (for the search AI's guesses about hidden cards). */
  knownCards(): RunnerMemory {
    return this.memory;
  }

  /** Lets the search AI record what the Runner has seen before it ranks actions. */
  observe(state: GameState) {
    this.remember(state);
  }

  /**
   * The position the ranking simulates its actions from (plan.hiddenDraws, Jeff's rule: the Runner does not see its own
   * draws; rule 10.2.2a): for the AI playing the game, its own view of the decision (turnPlanner.ts
   * runnerDecisionView: the stack as its planner deals it), so a draw is scored on a guessed card, not the real top of the
   * stack. A planner's rollout (planner off) already plays on that deal, and the Corp's model of the Runner on the Corp's.
   */
  private ownView(state: GameState): GameState {
    return this.planner ? runnerDecisionView(state, this.memory) : state;
  }

  /**
   * A prompt answered from the Runner's own view (rule 10.2.2a): an answer that draws (LilyPAD, Read-Write Share) is
   * scored on the guessed stack, not the real next cards. The deciding Runner answers on the honest view,
   * the dealt view with what the prompt shows kept as it is (runner/prompt.ts: shown by identity, in place, named), never
   * on the real state. With the planner off (the rollout and reply Runners) the state handed in is already a deal.
   */
  private promptAnswer(state: GameState): GameAction {
    const view = this.ownView(state);
    if (view === state) return answerPrompt(state, 'runner', this.memory);
    const ports = { view, slots: (s: GameState) => runnerUnknownSlots(s, this.memory), memory: this.memory, answer: (s: GameState) => answerPrompt(s, 'runner', this.memory) };
    const own = honestPromptAnswer(state, ports).action;
    // A search on its own turn: another answer where it opens a run the own answer's turn doesn't make
    return this.planner && plannerOn('runner') && !state.activeRun ? searchAnswer(state, honestPromptView(state, ports).view, own, this.rollout(), this.planMemory) : own;
  }

  /**
   * V7: a run row on the board's scale, the
   * row = W1 + p.clicks + evaluate(B1) - evaluate(B0). The walk's worth W1 keeps the breach and the run's costs on its
   * line; its click part (a cost inside W1) is given back once, and the board charges the clicks and the card instead:
   * B0 the board before (`before`), B1 the board the walk was asked on (`board`: never the post-play state, which carries
   * the run under way) with the line's n clicks spent, clamped at 0. A refused row stays minus infinity;
   * a row with no parts stays W1. The walk-scale exceptions (Maintenance Access, Beatriz, Eru, Hannah: an extra click or
   * tag in their run facts, on success only) are priced there.
   * a line on which the run card's run succeeds carries its success
   * credits on B1 (the pool, less the card they leave: Red Team's), and W1's price of them (RunRow.payoff) is given back, so
   * the board's owners price the gain once, as they price the card's cost.
   */
  private onBoard(row: RunRow, board: GameState, before: number): number {
    if (!Number.isFinite(row.worth) || row.n === 0) return row.worth;
    let byN = this.b1.get(board);
    if (!byN) this.b1.set(board, (byN = new Map()));
    const gain = row.gain ?? 0;
    const key = `${row.n}|${gain}|${row.from ?? ''}`;
    let b1 = byN.get(key);
    if (b1 === undefined) byN.set(key, (b1 = evaluate(gain > 0 ? gainedOn(board, row.n, gain, row.from) : { ...board, runner: { ...board.runner, clicks: Math.max(0, board.runner.clicks - row.n) } }, 'runner')));
    return row.worth - (row.payoff ?? 0) + row.clicks + b1 - before;
  }

  /**
   * `after` with the prompts the action opened answered a few steps: our own (Lie Low, Scrounge, Madani) and the Corp's
   * answer to the card's choice (Wildcat Strike: the Corp picks 6 credits or 4 cards).
   */
  private promptsFollowed(after: GameState): GameState {
    let resolved = after;
    for (let i = 0; i < 3; i++) {
      const side = activePrompt(resolved)?.side;
      if (!side) break;
      const next = simulate(resolved, answerPrompt(resolved, side, this.memory));
      if (!next) break;
      resolved = next;
    }
    return resolved;
  }

  /**
   * The card's tag clear played in the basic clear's place (rules 5.2.7g, the basic action "[click], 2[credit]: Remove 1
   * tag"): asked only where the pick is REMOVE_TAG, so a card clear takes the basic's place and displaces nothing else.
   * The legal ability that leaves fewer tags on the board with the best board, where that beats the basic's board (a tie
   * keeps the basic): Vic ("[click], 1[credit]: Draw 1 card and remove 1 tag"), Hannah "Wheels" Pilintra, No Free Lunch,
   * Friend of a Friend. Anywhere else a card clear is scored as any move (scoreMain: its board, the free-action cut).
   * evaluate does not price the Runner's unspent clicks, so a click a clear saves or gains (Hannah) is left out of the
   * comparison: it leans to the basic.
   */
  private clearInstead(state: GameState, legal: GameAction[]): GameAction | undefined {
    const view = this.ownView(state);
    let best: { action?: GameAction; worth: number } | undefined;
    for (const action of legal) {
      if (action.type !== 'USE_ABILITY') continue;
      const after = simulate(view, action);
      if (!after) continue;
      const resolved = this.promptsFollowed(after);
      if (resolved.runner.tags >= view.runner.tags) continue;
      // The basic's board, read once a card clear is found
      if (!best) {
        const basic = simulate(view, { type: 'REMOVE_TAG', player: 'runner' });
        if (!basic) return undefined;
        best = { worth: evaluate(this.promptsFollowed(basic), 'runner') };
      }
      const worth = evaluate(resolved, 'runner');
      if (worth > best.worth) best = { action, worth };
    }
    return best?.action;
  }

  /**
   * The card of the hand played in the basic credit's place (rules 5.2.7b, the basic action "[click]: Gain 1[credit]"),
   * asked only where the pick is GAIN_CREDIT: the same click for more credits. An event is read off the board right after
   * the play, before any prompt it raises; an install (the legal list holds none that trashes a card) off the board its
   * own abilities leave (cashed: Coalescence), the card still in play, and its credits are taken next (moneyNext). One click spent, 2 or more
   * credits gained, no new tag, no installed card lost, no run begun. The most credits; equal gains, the first legal one.
   * A credit click of the steal line under way stays (runner/stealLine.ts: the line was judged with this hand). The
   * deciding Runner's only, never one a Corp decision imagines. Part of the debt plan.runnerDebts.dominated and goes with
   * it: it covers for a money card in the hand being priced almost as if it were already played.
   */
  private moneyInstead(state: GameState, legal: GameAction[]): GameAction | undefined {
    if (!plan().runnerDebts.dominated || pricing().rootSide !== 'runner') return undefined;
    if (stealLines(this.planMemory, this.memory).next(state)?.type === 'GAIN_CREDIT') return undefined;
    const view = this.ownView(state);
    const { runner } = view;
    const installed = (r: typeof runner) => r.rig.programs.length + r.rig.hardware.length + r.rig.resources.length;
    let best: { action: GameAction; gain: number } | undefined;
    for (const action of legal) {
      const after = action.type === 'PLAY_OPERATION_OR_EVENT' ? simulate(view, action) : action.type === 'INSTALL_CARD' ? this.cashed(view, action) : null;
      if (!after || after.activeRun) continue;
      const gain = after.runner.credits - runner.credits;
      if (gain < 2 || runner.clicks - after.runner.clicks !== 1 || after.runner.tags > runner.tags || installed(after.runner) < installed(runner)) continue;
      if (!best || gain > best.gain) best = { action, gain };
    }
    if (best?.action.type === 'INSTALL_CARD') this.planMemory.cash = { turn: turnOf(state), card: best.action.cardInstanceId };
    return best?.action;
  }

  /**
   * The board once `action`'s card is installed and has paid all its own abilities pay, a question raised on the way left
   * unanswered (LilyPAD's draw); null where they pay nothing, whatever the install itself brought in (Environmental
   * Testing's last counter), or the card is gone.
   */
  private cashed(view: GameState, action: Extract<GameAction, { type: 'INSTALL_CARD' }>): GameState | null {
    const unasked = (s: GameState): GameState => ({ ...s, pendingPrompts: [] });
    const start = simulate(view, action);
    let board: GameState | null = null;
    for (let use = start && payingUse(unasked(start), action.cardInstanceId); use; use = payingUse(board, action.cardInstanceId)) board = unasked(use.after);
    return board && ownsInstalled(board, action.cardInstanceId) ? board : null;
  }

  /**
   * The next credits of the card moneyInstead installed this turn, until it has none left; it was picked for all of them.
   * Asked in the action phase only (runner/core.ts decide). The note goes with the turn, the card or its last use.
   */
  private moneyNext(state: GameState, legal: GameAction[]): GameAction | undefined {
    const { cash } = this.planMemory;
    if (!cash || pricing().rootSide !== 'runner') return undefined;
    const use = cash.turn === turnOf(state) ? payingUse(this.ownView(state), cash.card, legal) : undefined;
    if (!use) delete this.planMemory.cash;
    return use?.action;
  }

  /** `action`'s score on the Runner's own view of the decision (ownView): the one board it is handed, so nothing in it reads a hidden card (rule 10.2.2a). */
  private scoreMain(view: GameState, action: GameAction, before: number): number {
    switch (action.type) {
      // Ending the turn changes nothing on the board (legal at 0 clicks only, every other row above 0 or -Infinity)
      case 'END_TURN':
        return 0;
      // REMOVE_TAG's flat is a debt (plan.runnerDebts.tag), covering for the clear's price on the tag
      // clock: its deletion arm lost people's clears. Off, the clear is the board's difference
      case 'REMOVE_TAG':
        if (plan().runnerDebts.tag) return view.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource;
        break;
    }
    const after = simulate(view, action);
    if (!after) return -Infinity;
    const spendsClick = after.runner.clicks < view.runner.clicks;
    if (!spendsClick && this.freeActions.exhausted) return -Infinity;

    // A rig card's breach ability (CardAI.abilityBreach): a breach with no run and no ice, priced by the breach owner
    // (breachWorth.ts abilityBreachWorth) on the board with its cost paid (the clicks and rig the use left, the rest the view's),
    // not by the one dealt card the simulated breach met; the spends weighted by the share that does not win, as endWorth
    const breachUse = action.type === 'USE_ABILITY' ? abilityBreachUse(view, action.cardInstanceId, action.abilityIndex ?? 0) : undefined;
    if (breachUse) {
      const paid: GameState = { ...view, runner: { ...view.runner, clicks: after.runner.clicks, rig: after.runner.rig } };
      const { value, win } = abilityBreachWorth(paid, breachUse, this.memory);
      return value + (1 - win) * (evaluate(paid, 'runner') - before);
    }

    // Run events and run abilities (Jailbreak, Overclock, Conduit, Red Team)
    const prompt = activePrompt(after);
    const cardCode = 'cardInstanceId' in action ? view.runner.grip.concat(view.runner.rig.resources, view.runner.rig.programs).find(c => c.instanceId === action.cardInstanceId)?.cardCode : undefined;
    // The run-event purse: a run event's run is asked on the board with its cost paid (the
    // pool after the play), so neither the line nor the access's purse spends the credits the play took. The rest is the
    // pre-play board the planning ask reads (its click is the run's own). The credits and the card are the
    // board's (onBoard's B1 is this board)
    // Every card-begun run (a free ability too: Beatriz, Eru's tag, Hannah) is asked on the paid board, so
    // the card's whole cost is the board's, charged once by onBoard's B1; the basic run's board is the view
    const paidView = action.type === 'INITIATE_RUN' ? view : paidBoard(view, after);
    // The free-action cut below on the card-begun run returns too (Hannah's run, no net click), at
    // the walk's rounding tolerance NOTHING, as the basic run's cut reads it (runner/read.ts rankRunRows); on the
    // row before its surcharge (RunRow.surcharge), as that cut
    const freeRunCut = (row: RunRow, board: GameState): number => {
      const s = this.onBoard(row, board, before);
      return !spendsClick && s + (row.surcharge ?? 0) <= NOTHING ? -Infinity : s;
    };
    if (prompt?.kind === 'effect_choice' && prompt.side === 'runner' && prompt.options.every(o => after.corp.servers[o.id])) {
      const best = bestLine(paidView, prompt.options.map(o => o.id), id => ({ ...runEventOptions(prompt.source.cardCode, paidView, id), memory: this.memory })); // reader 1, the best alone
      // Jailbreak's draw on success is a success rider in the walk (walkWorth.ts successRiders)
      return freeRunCut(best, paidView);
    }
    // A run event that asks its own questions first (CardAI runAfterOwnPrompts, Window of Opportunity's install: worth what
    // the board gains, with no click), then its run
    if (cardCode && CARDS[cardCode]?.runAfterOwnPrompts && prompt?.side === 'runner' && !view.activeRun) {
      let ready = after;
      for (let i = 0; i < 3; i++) {
        const next = activePrompt(ready);
        if (!next || next.side !== 'runner' || (next.kind === 'effect_choice' && next.options.every(o => ready.corp.servers[o.id]))) break;
        const resolved = simulate(ready, answerPrompt(ready, 'runner', this.memory));
        if (!resolved) break;
        ready = resolved;
      }
      const ask = activePrompt(ready);
      if (ask?.kind === 'effect_choice' && ask.options.every(o => ready.corp.servers[o.id])) {
        const options = { ...runEventOptions(cardCode, ready), memory: this.memory };
        // The install is on the board (B1 is the ready board, its clicks the pre-play ones less the line's)
        const board = { ...ready, runner: { ...ready.runner, clicks: view.runner.clicks } };
        return freeRunCut(bestLine(board, ask.options.map(o => o.id), () => options), board);
      }
    }
    if (!view.activeRun && after.activeRun) {
      return freeRunCut(runRow(paidView, after.activeRun.server, { ...runEventOptions(cardCode ?? '', paidView, after.activeRun.server), memory: this.memory }), paidView);
    }

    const resolved = this.promptsFollowed(after);
    let score = evaluate(resolved, 'runner') - before;
    // A drawn card's worth is the board's (evaluate's hand and the planner's deal of the stack). digValue's Runner half is a debt
    // (plan.runnerDebts.dig), covering for the grip's draw value below the hand size (the chance the next card is a breaker
    // for a shown ice type nothing breaks, or money when short), which nothing else prices: its deletion lost people's
    // draws. Off, a draw is the board's difference. A card drawn past the hand size is discarded at
    // the end of the turn (rules 5.7.2a), so it stops at the limit
    if (action.type === 'DRAW_CARD' && plan().runnerDebts.dig && view.runner.grip.length < view.runner.handSizeLimit) score += digValue(view, 'runner');
    if (action.type === 'INSTALL_CARD' && action.hostInstanceId && cardCode && isTrojan(cardCode)) {
      const host = Object.values(view.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === action.hostInstanceId);
      // The host's worth is the board's own term (counterValues.ts trojanHostWorth), read through the outcome;
      // a facedown host keeps its named flat here, equal across facedown hosts, so it never picks among them
      if (!host?.isRezzed) score += P(K.facedownTrojanHost);
    }
    // Money is priced by the board (evaluate's credits at the slide), as a run's cost is by the walk. A free action is
    // played only when it improves the board (the score is already the difference, evaluate(after) - before)
    if (!spendsClick && score <= 0) return -Infinity;
    return score;
  }
}

/**
 * Programs only the memory limit keeps out: install them by trashing the fewest installed programs that make room
 * (rules 8.5.6c; the sets are the engine's makeRoomSets, cost included). Scoring the position afterwards decides whether
 * the swap is worth it. A trojan (installed on a piece of ice) is offered on every piece of ice with one set only, since
 * every set on every piece of ice would be too many boards to weigh: the set that leaves the best board (evaluate) with
 * the trojan on the first piece of ice. What a set costs hardly depends on the host, except where it holds the trojan
 * already on that ice.
 */
export function makeRoomInstalls(state: GameState): GameAction[] {
  if (state.activeRun || state.activePlayer !== 'runner' || state.runner.clicks < 1) return [];
  const offers = state.runner.grip.flatMap((card): GameAction[] => {
    const sets: CardInstance[][] = makeRoomSets(state, card, undefined, 0, state.runner.rig.programs).next().value ?? [];
    const install = (set: CardInstance[], hostInstanceId?: string): GameAction => ({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, trashFirst: set.map(c => c.instanceId), hostInstanceId });
    if (sets.length === 0 || !getCardScript(card.cardCode)?.installsOnIce) return sets.map(set => install(set));
    const hosts = installedIce(state).map(c => c.instanceId);
    const left = (set: CardInstance[]) => {
      const after = simulate(state, install(set, hosts[0]));
      return after ? evaluate(after, 'runner') : -Infinity;
    };
    const set = sets.length === 1 ? sets[0] : sets.map(s => ({ s, worth: left(s) })).reduce((a, b) => (b.worth > a.worth ? b : a)).s;
    return hosts.map(host => install(set, host));
  });
  return offers.filter(a => isLegalAction(state, a));
}

/**
 * plan.runnerDebts.fullShareShuffle: a program holding its limit of hosted cards (CardAI shuffleWhenFull, Read-Write Share's 4)
 * can host no more, so it only takes up memory. Trash it to shuffle them back (free). A debt; the trash ranks at 0.
 */
export function readWriteFullShuffle(state: GameState, legal: GameAction[]): GameAction | undefined {
  const full = state.runner.rig.programs.find(p => {
    const hosts = CARDS[p.cardCode]?.shuffleWhenFull?.hosts;
    return hosts !== undefined && (p.hostedCards?.length ?? 0) >= hosts;
  });
  if (!full || !plan().runnerDebts.fullShareShuffle) return undefined;
  return legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === full.instanceId);
}
