import { CardInstance, GameAction, GameState, activePrompt, cardDef, getCardScript, getLegalActions, isLegalAction } from '../core';
import { runnerInstallBlocker } from '../core/engine/actions/install';
import { openInstalled } from '../core/engine/helpers';
import { Agent, FreeActionGuard, ScoredAction } from './agent';
import { digValue, evaluate } from './evaluate';
import { answerPrompt, runEventOptions, simulate } from './prompts';
import type { HeuristicOptions } from './corpAI';
import { asSide, tuning } from './synergy';
import { PlanMemory, planTurn, plannerOn, runnerDecisionView } from './turnPlanner';
import { runnerUnknownSlots } from './runnerReply';
import { NOTHING, RunnerMemory } from './runs';
import { inDecision } from './handValues';
import { plan } from './pricing';
import { CARDS } from './cards';
import { RunnerContext, runnerDecide, runnerOffTurn } from './runner/core';
import { RUNNER_TERMS } from './runner/terms';
import { honestPromptAnswer } from './runner/prompt';
import { type RunAsk, type RunRow, bestLine, rankRunRows, runOutcome, runRow } from './runner/read';
import type { LineHolder } from './runner/inRun';
// The Runner's walk readers for prompts.ts and the card entries (runnerPorts.ts), filled as runner/ports.ts loads
import './runner/ports';

// Read when called, not built at load: a list built here once read runs.ts's constants before they were set (this module
// loaded inside runs.ts's import cycle then; ai-trojans-load, tests/trojansLoad.test.ts). It is now in the cycle
// {corpAI, runnerAI, runnerReply, turnPlanner} (tests/codeHealth.test.ts), and a load-time read is still unsafe here.
// The trojans are the entries with runFacts.trojan (Botulus, Tranquilizer; R-A A-move); their host's worth is
// counterValues.ts trojanHostWorth (B3b)
const isTrojan = (code: string) => !!CARDS[code]?.runFacts?.trojan;
/**
 * V3 (ruling 2026-11-30 07:28Z): the board a run event's run is asked on, the pre-play board with the Runner as the play
 * left it (its play cost paid, rule 1.16.7, before its run begins). R-C1 CP1 fix round F5 (exploit hunt 1; brief Rev 2b,
 * red team R2-2): the Runner's side is the engine's post-play one (`after`), not one patched field, so the played event is
 * out of the grip (rule 8.6.7a: placed in the play area before its cost is paid; there for the run, 8.6.5), and the walk's
 * grip (its flatline test, 10.4.4, and its damage mark) is the grip the run has. The clicks are the play's left plus the
 * run's own (R-D 2c c2, R-190: V3's convention, the run's click is the run's own; rules 1.16.7, 1.16.9, 1.16.10). Kept from
 * `state`: the stack (the deciding view's: the Runner does not know its order), less
 * the cards the play took from it (bar 2 pair 46409113164: Side Hustle paying out as the run begins draws one, which
 * stood in the grip and the stack at once, a value loop) and with any it put there at the end.
 * Readers of this shape (RULE-SEAM-READERS): scoreMain's server prompt and its run begun, the planner's runOutcome; Window
 * of Opportunity's, prompts.ts's server prompt and the in-run readers already ask on a board after the play.
 */
export const paidBoard = (state: GameState, after: GameState): GameState => {
  const left = new Set(after.runner.stack.map(c => c.instanceId));
  const was = new Set(state.runner.stack.map(c => c.instanceId));
  const stack = [...state.runner.stack.filter(c => left.has(c.instanceId)), ...after.runner.stack.filter(c => !was.has(c.instanceId))];
  // R-D 2c c2 (R-190): the clicks the play left plus the run's own one (the walk takes one click off a board with no run, so
  // it plans on exactly the clicks the cost left: Maintenance Access's extra click, a run ability's clicks, Hannah's gain)
  return { ...state, runner: { ...after.runner, clicks: after.runner.clicks + 1, stack } };
};

/**
 * R-D Part 5 (F3): B1 with a run card's success credits on it: the board less the line's n clicks, the gain in the pool,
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
const WINDOW_OF_OPPORTUNITY = '34077';

export class HeuristicRunnerAI implements Agent {
  readonly side = 'runner' as const;
  private freeActions = new FreeActionGuard(['END_TURN', 'INITIATE_RUN']);
  private memory: RunnerMemory = new Map();
  readonly synergy: boolean;
  private planner: boolean;
  private planMemory: PlanMemory = { line: [] };
  /** The walk's line last asked in a run (runner/inRun.ts LineHolder): reader 3's step at a prompt. */
  private readonly walkLine: LineHolder = {};
  /** R-C2 Part 2a: evaluate of a run row's B1 by (board, n), one ranking's (rankMainActions starts it afresh); R-D Part 5: and the gain it carries. */
  private b1 = new WeakMap<GameState, Map<string, number>>();

  constructor(options: HeuristicOptions = {}) {
    this.synergy = options.synergy ?? true;
    this.planner = options.planner ?? true;
  }

  chooseAction(state: GameState): GameAction {
    return asSide('runner', () => this.decide(state));
  }

  /**
   * On the Corp's turn: the best paid ability to use now (Madani's install),
   * judged like a free action on the Runner's own turn, or null.
   */
  chooseOffTurn(state: GameState): GameAction | null {
    return asSide('runner', () => runnerOffTurn(state, this.runnerContext()));
  }

  /** The off-turn question's scores, best first (runner/core.ts runnerOffTurn takes the first): not the ranking. */
  private offTurnRank(state: GameState): ScoredAction[] {
    this.freeActions.start(state, state.runner.clicks);
    // ai-honest-runner-view (red team 1): the baseline is scored on the same view as the actions
    const view = this.ownView(state);
    const before = evaluate(view, 'runner');
    return getLegalActions(state, 'runner')
      .filter(a => a.type === 'USE_ABILITY')
      .map(action => ({ action, score: this.scoreMain(state, action, before, view) }))
      .sort((a, b) => b.score - a.score);
  }

  /** The order of the questions (runner/core.ts runnerDecide) over this agent's context. */
  private decide(state: GameState): GameAction {
    return runnerDecide(state, this.runnerContext());
  }

  /** This agent as runner/core.ts reads it: its fields and its methods, built per decision (red team 2026-11-24 finding 11: the fields stay its own). */
  runnerContext(): RunnerContext {
    return {
      view: this.planner ? 'dealt' : 'given',
      memory: this.memory,
      remember: s => this.remember(s),
      wary: this.synergy && tuning.wary,
      walkLine: this.walkLine,
      prompt: s => this.promptAnswer(s),
      counted: readWriteFullShuffle,
      noteCounted: true,
      rank: (s, legal) => this.rankMainActions(s, legal),
      lookahead: this.planner
        ? (s, ranked) => {
            const planned = plannerOn('runner') ? this.plan(s, ranked) : null;
            return planned && { action: planned, note: true };
          }
        : undefined,
      offTurnRank: s => this.offTurnRank(s),
      note: a => this.notePlayed(a),
    };
  }

  /**
   * Root cards it has seen = the engine's marks (rezzed, faceup, `runnerKnows`; core/view.ts), only those: seen on access (rules 7.2.1; not as a candidate, 7.4.1a; not
   * on a replaced breach, 6.9.5b, 10.2.2b), new and unknown after HQ, R&D or facedown Archives (1.12.1, 1.12.3) unless seen going in (7.3.1a), kept through a derez (1.12.5).
   * An entry for a card gone back to HQ, R&D or facedown Archives goes (B4a 7(i)): what the Runner knows of those zones is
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

  /** The whole-turn planner's pick (plan.turnPlanner), its playouts by a fresh copy of this AI with what it has seen. */
  private plan(state: GameState, ranked: ScoredAction[]): GameAction | null {
    const rollout = new HeuristicRunnerAI({ synergy: this.synergy, planner: false });
    rollout.memory = new Map(this.memory);
    const options = { memory: this.memory, wary: this.synergy && tuning.wary };
    return planTurn(
      state,
      'runner',
      ranked,
      { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), runOutcome: (s, id, code, onto) => runOutcome(code && onto ? paidBoard(s, onto) : s, id, code ? { ...runEventOptions(code, s), ...options } : options, onto), memory: this.planMemory, known: this.memory },
      this.synergy,
    );
  }

  /** Main-phase actions, best first, with this AI's score for each (the search AI starts from these). */
  rankMainActions(state: GameState, legal = getLegalActions(state, 'runner')): ScoredAction[] {
    // Read in the decision's pricing frame (runner/core.ts runnerDecide); asked on its own, the ranking opens it (inDecision)
    return inDecision(state, 'runner', () => {
      this.freeActions.start(state, state.runner.clicks);
      this.b1 = new WeakMap();
      // ai-honest-runner-view (red team 1; rule 10.2.2a): the baseline, the runs and the actions are all scored on the
      // Runner's own view, so the guess of the Corp's hidden cards is not a constant offset against END_TURN, REMOVE_TAG,
      // the runs' worth and the free-action cut. B4d (e), tracker R-16: Chain Reaction's bonus reads the view too; the raw
      // state left here and in scoreMain reads only the Runner's own cards and open counters
      const view = this.ownView(state);
      const before = evaluate(view, 'runner');
      const actions = [...legal, ...makeRoomInstalls(state)];
      // R-C2 Part 3 F5: the deck-aware nudge is deleted (its last family, cleanTags; REMOVE_TAG's flat stays as the debt
      // plan.runnerDebts.tag in scoreMain): a move's score is scoreMain's alone
      const scored = (action: GameAction) => ({ action, score: this.scoreMain(state, action, before, view) });
      // Reader 1 (C6, M10): the runs asked once each, after the other actions. R-C2 Part 3 F6 deleted the dig check (a
      // draw's second score when no run paid on a breaker-short rig): a draw is the board's difference like any move
      const isRun = (a: GameAction) => a.type === 'INITIATE_RUN';
      const rows = actions.map(action => (isRun(action) ? { action, score: -Infinity } : scored(action)));
      const runs = rows.filter(r => r.action.type === 'INITIATE_RUN');
      const asks: RunAsk[] = runs.map(r => {
        const id = (r.action as Extract<GameAction, { type: 'INITIATE_RUN' }>).targetServerId;
        return { server: id, options: { memory: this.memory, wary: this.synergy && tuning.wary } };
      });
      // R-C2 Part 2a: each row on the board's scale (onBoard)
      const rated = rankRunRows(view, asks);
      runs.forEach((r, i) => (r.score = this.onBoard(rated[i], view, before)));
      return rows.sort((a, b) => b.score - a.score);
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
   * The position the ranking simulates its actions from (plan.hiddenDraws; Jeff 2026-11-14, "AI runner should not see its
   * own draws"; rule 10.2.2a): for the AI playing the game, its own view of the decision (turnPlanner.ts
   * runnerDecisionView: the stack as its planner deals it), so a draw is scored on a guessed card, not the real top of the
   * stack. A planner's rollout (planner off) already plays on that deal, and the Corp's model of the Runner on the Corp's.
   */
  private ownView(state: GameState): GameState {
    return this.planner ? runnerDecisionView(state, this.memory) : state;
  }

  /**
   * A prompt answered from the Runner's own view (rule 10.2.2a): an answer that draws (LilyPAD, Read-Write Share) is
   * scored on the guessed stack, not the real next cards. B3 commit 2: the deciding Runner answers on the honest view,
   * the dealt view with what the prompt shows kept as it is (runner/prompt.ts: shown by identity, in place, named), never
   * on the real state. With the planner off (the rollout and reply Runners) the state handed in is already a deal.
   */
  private promptAnswer(state: GameState): GameAction {
    const view = this.ownView(state);
    if (view === state) return answerPrompt(state, 'runner', this.memory, this.synergy);
    const ports = { view, slots: (s: GameState) => runnerUnknownSlots(s, this.memory), memory: this.memory, synergy: this.synergy, answer: (s: GameState) => answerPrompt(s, 'runner', this.memory, this.synergy) };
    return honestPromptAnswer(state, ports).action;
  }

  /**
   * R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, S1-S3; tracker R-147, V7): a run row on the board's scale, the
   * row = W1 + p.clicks + evaluate(B1) - evaluate(B0). The walk's worth W1 keeps the breach and the run's costs on its
   * line; its click part (a cost inside W1) is given back once, and the board charges the clicks and the card instead:
   * B0 the board before (`before`), B1 the board the walk was asked on (`board`: never the post-play state, which carries
   * the run under way) with the line's n clicks spent, clamped at 0 (tracker R-190). A refused row stays minus infinity;
   * a row with no parts stays W1. The walk-scale exceptions (Maintenance Access, Beatriz, Eru, Hannah: an extra click or
   * tag in their run facts, on success only) are R-189's.
   * R-D Part 5 (R-193, brief rd-part5-payoff.md rev 1 F3): a line on which the run card's run succeeds carries its success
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

  private scoreMain(state: GameState, action: GameAction, before: number, view: GameState = state): number {
    switch (action.type) {
      // R-C2 Part 1c: ending the turn changes nothing on the board (legal at 0 clicks only, every other row above 0 or -Infinity)
      case 'END_TURN':
        return 0;
      // R-C2 Part 3 F5: REMOVE_TAG's flat is an L-48 debt (plan.runnerDebts.tag), covering for the clear's price on the tag
      // clock (tracker F134, F166): its deletion arm lost people's clears (bar 3). Off, the clear is the board's difference
      case 'REMOVE_TAG':
        if (plan().runnerDebts.tag) return state.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource;
        break;
    }
    const after = simulate(view, action);
    if (!after) return -Infinity;
    const spendsClick = after.runner.clicks < state.runner.clicks;
    if (!spendsClick && this.freeActions.exhausted) return -Infinity;

    // Run events and run abilities (Jailbreak, Overclock, Conduit, Red Team)
    const prompt = activePrompt(after);
    const cardCode = 'cardInstanceId' in action ? state.runner.grip.concat(state.runner.rig.resources, state.runner.rig.programs).find(c => c.instanceId === action.cardInstanceId)?.cardCode : undefined;
    // V3 (ruling 2026-11-30 07:28Z, the run-event purse): a run event's run is asked on the board with its cost paid (the
    // pool after the play), so neither the line nor the access's purse spends the credits the play took. The rest is the
    // pre-play board the planning ask reads (its click is the run's own). R-C2 Part 2a: the credits and the card are the
    // board's (onBoard's B1 is this board), spendCost and the hand-set runCard are gone
    // R-D 2c c2 (R-189): every card-begun run (a free ability too: Beatriz, Eru's tag, Hannah) is asked on the paid board, so
    // the card's whole cost is the board's, charged once by onBoard's B1; the basic run's board is the view
    const paidView = action.type === 'INITIATE_RUN' ? view : paidBoard(view, after);
    // R-239 (R-D cp fix A): A7's free-action cut below on the card-begun run returns too (Hannah's run, no net click), at
    // the walk's rounding tolerance NOTHING, as the basic run's cut reads it (runner/read.ts rankRunRows; red team R9)
    const freeRunCut = (s: number): number => (!spendsClick && s <= NOTHING ? -Infinity : s);
    if (prompt?.kind === 'effect_choice' && prompt.side === 'runner' && prompt.options.every(o => after.corp.servers[o.id])) {
      const options = { ...runEventOptions(prompt.source.cardCode, state), memory: this.memory, wary: this.synergy && tuning.wary };
      const best = bestLine(paidView, prompt.options.map(o => o.id), () => options); // reader 1, the best alone (C6)
      // Jailbreak's draw on success is a success rider in the walk (walkWorth.ts successRiders; R-D 3b B2)
      return freeRunCut(this.onBoard(best, paidView, before));
    }
    // Window of Opportunity (plan.bypass): its install first (worth what the board gains, with no click), then its run
    if (cardCode === WINDOW_OF_OPPORTUNITY && plan().bypass && prompt?.side === 'runner' && !state.activeRun) {
      let ready = after;
      for (let i = 0; i < 3; i++) {
        const next = activePrompt(ready);
        if (!next || next.side !== 'runner' || (next.kind === 'effect_choice' && next.options.every(o => ready.corp.servers[o.id]))) break;
        const resolved = simulate(ready, answerPrompt(ready, 'runner', this.memory, this.synergy));
        if (!resolved) break;
        ready = resolved;
      }
      const ask = activePrompt(ready);
      if (ask?.kind === 'effect_choice' && ask.options.every(o => ready.corp.servers[o.id])) {
        const options = { ...runEventOptions(WINDOW_OF_OPPORTUNITY, ready), memory: this.memory, wary: this.synergy && tuning.wary };
        // Part 2a: the install is on the board (B1 is the ready board, its clicks the pre-play ones less the line's)
        const board = { ...ready, runner: { ...ready.runner, clicks: state.runner.clicks } };
        return freeRunCut(this.onBoard(bestLine(board, ask.options.map(o => o.id), () => options), board, before));
      }
    }
    if (!state.activeRun && after.activeRun) {
      return freeRunCut(this.onBoard(runRow(paidView, after.activeRun.server, { ...runEventOptions(cardCode ?? '', state), memory: this.memory, wary: this.synergy && tuning.wary }), paidView, before));
    }

    // Follow our own prompts (Lie Low, Scrounge, Madani) a few steps
    let resolved = after;
    // plan.answerCorpChoice: also the Corp's answer to the card's choice (Wildcat Strike: the Corp picks 6 credits or 4 cards)
    for (let i = 0; i < 3; i++) {
      const side = activePrompt(resolved)?.side;
      if (side !== 'runner' && !(side === 'corp' && this.synergy)) break;
      const next = simulate(resolved, answerPrompt(resolved, side, this.memory, this.synergy));
      if (!next) break;
      resolved = next;
    }
    let score = evaluate(resolved, 'runner') - before;
    // R-C2 Part 3 F1 and F6: the big-hand draw and the dig-for-breakers draw are deleted (a drawn card's worth is the
    // board's: evaluate's hand and the planner's deal of the stack). digValue's Runner half is an L-48 debt
    // (plan.runnerDebts.dig), covering for the grip's draw value below the hand size (the chance the next card is a breaker
    // for a shown ice type nothing breaks, or money when short), which nothing else prices: its deletion lost people's
    // draws (bar 3). Off, a draw is the board's difference. plan.drawCap: a card drawn past the hand size is discarded at
    // the end of the turn (rules 5.7.4), so it stops at the limit
    if (action.type === 'DRAW_CARD' && plan().runnerDebts.dig && this.synergy && state.runner.grip.length < state.runner.handSizeLimit) score += digValue(state, 'runner');
    if (action.type === 'INSTALL_CARD' && action.hostInstanceId && cardCode && isTrojan(cardCode)) {
      const host = Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === action.hostInstanceId);
      // B3b (S2): the host's worth is the board's own term (counterValues.ts trojanHostWorth), read through the outcome;
      // a facedown host keeps its named flat here, equal across facedown hosts, so it never picks among them
      if (!host?.isRezzed) score += RUNNER_TERMS.facedownTrojanHost;
    }
    // R-C2 Part 3 F4: saving up for a run (savingFor, saveUpTarget and its shortfall search) is deleted: money now is
    // priced by the board (evaluate's credits at the slide), as a run's cost is by the walk
    // R-C1 CP2 O (A7, rev 1 S3): a free action is played only when it improves the board (the score is already the
    // difference, evaluate(after) - before); the hand-picked 0.3 margin is gone
    if (!spendsClick && score <= 0) return -Infinity;
    return score;
  }
}

/**
 * Programs only the memory limit keeps out: install them by trashing one
 * or two installed programs first (rules 8.5.6c). Scoring the position afterwards
 * decides whether the swap is worth it.
 */
export function makeRoomInstalls(state: GameState): GameAction[] {
  if (state.activeRun || state.activePlayer !== 'runner' || state.runner.clicks < 1) return [];
  const installs: GameAction[] = [];
  for (const card of state.runner.grip) {
    if (cardDef(card).type_code !== 'program' || getCardScript(card.cardCode)?.installsOnIce) continue;
    // Blocked now, but not with all the memory back: memory is the only thing in the way
    if (!runnerInstallBlocker(state, card) || runnerInstallBlocker(state, card, undefined, 0, Infinity)) continue;
    // One program if that is enough, else two
    const programs = state.runner.rig.programs.map(c => c.instanceId);
    const singles = programs.map(id => [id]);
    const pairs = programs.flatMap((a, i) => programs.slice(i + 1).map(b => [a, b]));
    for (const options of [singles, pairs]) {
      const legal = options
        .map((trashFirst): GameAction => ({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, trashFirst }))
        .filter(action => isLegalAction(state, action));
      installs.push(...legal);
      if (legal.length > 0) break;
    }
  }
  return installs;
}

const READ_WRITE_SHARE = '36022';

/**
 * plan.runnerDebts.fullShareShuffle (Jeff, bug report #8): a Read-Write Share holding its limit of 4 cards can host
 * no more, so it only takes up memory. Trash it to shuffle the 4 back (free). R-C1 CP2 O: kept (L-48), the trash ranks at 0.
 */
export function readWriteFullShuffle(state: GameState, legal: GameAction[]): GameAction | undefined {
  const full = state.runner.rig.programs.find(p => p.cardCode === READ_WRITE_SHARE && (p.hostedCards?.length ?? 0) >= 4);
  if (!full || !plan().runnerDebts.fullShareShuffle) return undefined;
  return legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === full.instanceId);
}
