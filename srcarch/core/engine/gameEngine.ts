import { GameAction, GameActionType } from '../types/actions';
import { GameState } from '../types/state';
import { IllegalActionError } from './errors';
import { rdShuffleProbe } from './rdKnowledge';
import { copyBoard } from './boardCopy';
import { abilityOrderHook } from './triggers';
import { drawCard, gainCredit, purgeVirus, removeTag, trashResource } from './actions/basic';
import { installCard } from './actions/install';
import { advanceCard, rezCard, scoreAgenda } from './actions/corp';
import { continueRun, initiateRun, jackOut } from './actions/run';
import { concede, endTurn, startTurn } from './actions/turn';
import { resolvePrompt } from './actions/prompt';
import { playOperationOrEvent } from './actions/play';
import { bioroidBreak, boostBreaker, breakSubroutine } from './actions/breaking';
import { useAbility } from './actions/ability';
import { bumpTurnFlag, fireSettled, quoteRecording, recordPayment, setCreditHold, unrecorded, syncDerivedStats, TurnFlag, whenSettled, withPaymentPlan } from './cardEffects';
import type { PaymentQuote } from './cardEffects';
import { findCardAnywhere, forgetHiddenCards, tidySetAside } from './helpers';
import { updateKnowledge } from './rdKnowledge';
import { getCardScript } from '../scripts';
import { canRezIn, canScoreIn, currentStep, declareIntent, isActionStep, isRunStep, normalizePriority, onWindowClose, passPriority, priorityHolder, usedOption } from './priority';
import { sideName } from './prompts';
import { removeEmptyRemotes, trashOverMemoryLimit } from './checkpoint';

export { addLog } from './log';

type ActionOf<T extends GameActionType> = Extract<GameAction, { type: T }>;

/**
 * One handler per action type. A handler mutates the (already cloned) state
 * it is given, and throws IllegalActionError if the action is not legal.
 * Add new actions here; the mapped type makes a missing entry a type error.
 */
type ActionHandlers = { [T in GameActionType]: (state: GameState, action: ActionOf<T>) => void };

const handlers: ActionHandlers = {
  GAIN_CREDIT: gainCredit,
  DRAW_CARD: drawCard,
  INSTALL_CARD: installCard,
  ADVANCE_CARD: advanceCard,
  SCORE_AGENDA: scoreAgenda,
  REZ_CARD: rezCard,
  INITIATE_RUN: initiateRun,
  CONTINUE_RUN: continueRun,
  JACK_OUT: jackOut,
  END_TURN: endTurn,
  START_TURN: startTurn,
  PASS: (state, action) => passPriority(state, action.player, action.restOfRun),
  SET_STOPS: (state, action) => {
    state.stops = { ...state.stops, [action.player]: action.level };
  },
  SET_CREDIT_HOLD: setCreditHold,
  CONCEDE: concede,
  RESOLVE_PROMPT: resolvePrompt,
  PLAY_OPERATION_OR_EVENT: playOperationOrEvent,
  PURGE_VIRUS: purgeVirus,
  BREAK_SUBROUTINE: breakSubroutine,
  BOOST_BREAKER: boostBreaker,
  BIOROID_BREAK: bioroidBreak,
  USE_ABILITY: useAbility,
  REMOVE_TAG: removeTag,
  TRASH_RESOURCE: trashResource,
};

/**
 * Applies an action and returns the next state. The input state is never
 * mutated; on an illegal action an IllegalActionError is thrown. The board a
 * legality check built for the same state and action is handed over instead of
 * being built again (keptBoard).
 */
export function executeAction(prevState: GameState, action: GameAction): GameState {
  const kept = takeKept(prevState, action);
  if (kept) return kept;
  engineDepth++;
  try {
    return buildNext(prevState, action);
  } finally {
    engineDepth--;
  }
}

/** executeAction calls in progress: a board is kept and handed over only outside them (the move's own context). */
let engineDepth = 0;

/** executeAction's work: the next state built from a copy. */
function buildNext(prevState: GameState, action: GameAction): GameState {
  if (prevState.winner) {
    throw new IllegalActionError('Game is already over.');
  }
  // While a decision is pending, answering it (or conceding) is the only legal action.
  if (prevState.pendingPrompts.length > 0 && action.type !== 'RESOLVE_PROMPT' && action.type !== 'CONCEDE' && action.type !== 'SET_STOPS' && action.type !== 'SET_CREDIT_HOLD') {
    const p = prevState.pendingPrompts[0];
    throw new IllegalActionError(`Waiting on a decision: ${p.message}`);
  }
  const state = copyBoard(prevState);
  const raw = handlers[action.type] as ((state: GameState, action: GameAction) => void) | undefined;
  // The player's own split of the action's payment goes with the handler (manual payment, rules 1.10.3c)
  const handler = raw && ((st: GameState, a: GameAction) => withPaymentPlan(a, () => raw(st, a)));
  if (!handler) {
    throw new IllegalActionError(`Unknown action type: ${(action as { type: string }).type}`);
  }
  // The action carried out as the player's action this turn (for "actions taken" counts):
  // a declared action waits for the opponent's priority, and runs when the window closes.
  let taken: GameAction | null = action;
  switch (windowRole(state, action)) {
    case 'pass':
      closedIntent = null;
      try {
        passPriority(state, action.player, action.type === 'PASS' && action.restOfRun);
        taken = closedIntent;
      } finally {
        closedIntent = null;
      }
      break;
    case 'intent':
      // validate: a trial run on a copy (not counted by the fuzzer's R&D shuffle probe)
      if (declareIntent(state, action, () => trialRun(() => handler(copyBoard(state), action)))) handler(state, action);
      else taken = null;
      break;
    case 'option':
      handler(state, action);
      usedOption(state, action.player);
      break;
    default:
      handler(state, action);
  }
  normalizePriority(state);
  if (state.winner) endGame(state);
  removeEmptyRemotes(state);
  trashOverMemoryLimit(state);
  forgetHiddenCards(state);
  tidySetAside(state);
  updateKnowledge(prevState, state);
  // Petty Cash: "Play only if you have not finished an action yet this turn"
  if (taken && isClickAction(prevState, taken) && state.activePlayer === prevState.activePlayer) {
    const index = bumpTurnFlag(state, TurnFlag.actionsFinished);
    // Wage Workers: "if you have taken that action exactly 3 times this turn"
    const key = actionKey(taken);
    const count = bumpTurnFlag(state, `action:${key}`);
    whenSettled(state, { type: 'action_finished', side: taken.player, count, key, index });
  }
  fireSettled(state);
  refreshActivePrompt(state);
  syncDerivedStats(state);
  return state;
}

/** An effect_cards prompt now at the front lists only the cards its card can still choose (rules 9.2.8d). */
function refreshActivePrompt(state: GameState): void {
  const prompt = state.pendingPrompts[0];
  if (prompt?.kind !== 'effect_cards') return;
  const live = getCardScript(prompt.source.cardCode)?.liveCandidates?.(state, prompt.source);
  if (!live) return;
  prompt.candidateIds = prompt.candidateIds.filter(id => live.includes(id));
  // Nothing left to choose: the answer is no card
  prompt.min = Math.min(prompt.min, prompt.candidateIds.length);
  prompt.max = Math.min(prompt.max, prompt.candidateIds.length);
}

/** The declared action carried out when the window it waited on closed during this executeAction. */
let closedIntent: GameAction | null = null;

/** Carries out an action the active player declared, once its window closed (see priority.ts). */
function runIntent(state: GameState, action: GameAction): void {
  const handler = handlers[action.type] as (state: GameState, action: GameAction) => void;
  withPaymentPlan(action, () => handler(state, action));
  closedIntent = action;
}

// The window before an action closed: the action declared is carried out (5.6.2b, 5.7.1f)
for (const step of ['corp_action', 'runner_action'] as const) {
  onWindowClose(step, (state, pw) => {
    if (pw.intent) runIntent(state, pw.intent);
  });
}

/**
 * How an action relates to the paid ability window in progress (rules 9.2.7):
 * passing priority, an action declared by the active player (carried out once
 * the window closes), an option used with priority, or none of these
 * (answering a prompt, conceding, choosing stops). Throws if the player may
 * not act now.
 */
function windowRole(state: GameState, action: GameAction): 'pass' | 'intent' | 'option' | 'free' {
  if (action.type === 'CONCEDE' || action.type === 'RESOLVE_PROMPT' || action.type === 'SET_STOPS' || action.type === 'SET_CREDIT_HOLD') return 'free';
  const holder = priorityHolder(state);
  if (action.player !== holder) throw new IllegalActionError(`Waiting for the ${sideName(holder)}`);
  const step = currentStep(state);
  switch (action.type) {
    case 'PASS':
      // In the action phase the active player acts; in a run the Runner continues; before the Corp's turn the Corp starts it
      if (!step || (holder === state.activePlayer && isActionStep(step)) || (holder === 'runner' && state.activeRun) || (holder === 'corp' && step === 'corp_draw')) {
        throw new IllegalActionError('There is nothing to pass');
      }
      return 'pass';
    case 'START_TURN':
      if (step !== 'corp_draw' || action.player !== 'corp') throw new IllegalActionError('Not waiting to start a turn');
      return 'pass';
    case 'CONTINUE_RUN':
      if (action.player !== 'runner') throw new IllegalActionError('Only the Runner can continue a run');
      // The Runner passes in the run's windows; elsewhere Continue moves the run on (after approaching the server)
      return step && isRunStep(step) ? 'pass' : 'free';
    case 'JACK_OUT':
      if (step === 'movement') return 'intent';
      throw new IllegalActionError('You can only jack out after passing a piece of ice, or before approaching a server with no ice');
    case 'REZ_CARD':
      if (!canRezIn(step)) throw new IllegalActionError('Cards cannot be rezzed now');
      return 'option';
    case 'SCORE_AGENDA':
      if (!canScoreIn(step)) throw new IllegalActionError('Agendas can only be scored during your turn');
      return 'option';
    case 'BREAK_SUBROUTINE':
    case 'BOOST_BREAKER':
    case 'BIOROID_BREAK':
      if (step !== 'encounter') throw new IllegalActionError('Not encountering ice');
      return 'option';
    case 'USE_ABILITY': {
      const card = findCardAnywhere(state, action.cardInstanceId);
      const clicks = card ? (getCardScript(card.cardCode)?.abilities?.[action.abilityIndex]?.clicks ?? 0) : 0;
      if (clicks > 0) return actionWindowRole(state, step);
      if (!step) throw new IllegalActionError('Paid abilities can only be used in a paid ability window');
      return 'option';
    }
    default:
      return actionWindowRole(state, step);
  }
}

/** An action the active player takes in their action phase (5.6.2b, 5.7.1f): declared, then carried out. */
function actionWindowRole(state: GameState, step: ReturnType<typeof currentStep>): 'intent' | 'free' {
  // Out of the action phase, the handler gives the reason (not your turn, during a run, start your turn first)
  return isActionStep(step) && step === `${state.activePlayer}_action` && !state.activeRun ? 'intent' : 'free';
}

/**
 * The game ends the moment a player wins (rules 1.7.1, 10.3.1c), so nothing
 * still waiting is carried out: decisions queued before the win (Ryō's HQ
 * trash, the rest of a breach) are dropped and the run is over.
 */
function endGame(state: GameState): void {
  state.pendingPrompts = [];
  state.activeRun = null;
}

const CLICK_ACTIONS: GameActionType[] = [
  'GAIN_CREDIT',
  'DRAW_CARD',
  'INSTALL_CARD',
  'PLAY_OPERATION_OR_EVENT',
  'ADVANCE_CARD',
  'PURGE_VIRUS',
  'INITIATE_RUN',
  'REMOVE_TAG',
  'TRASH_RESOURCE',
];

/**
 * Which action this is, for "that action ... this turn" (Wage Workers): each
 * basic action is one action whatever card it is used on (install, play,
 * advance); each [click] ability is its own action.
 */
function actionKey(action: GameAction): string {
  return action.type === 'USE_ABILITY' ? `ability:${action.cardInstanceId}:${action.abilityIndex}` : action.type;
}

/** Is this one of the active player's actions (a basic action or a [click] ability)? */
function isClickAction(state: GameState, action: GameAction): boolean {
  if (action.player !== state.activePlayer || state.activeRun) return false;
  if (CLICK_ACTIONS.includes(action.type)) return true;
  if (action.type !== 'USE_ABILITY') return false;
  const card = findCardAnywhere(state, action.cardInstanceId);
  return !!card && (getCardScript(card.cardCode)?.abilities?.[action.abilityIndex]?.clicks ?? 0) > 0;
}

/** Runs a move on a throwaway copy (a legality check): the engine fuzzer's R&D shuffle probe does not count it. */
function trialRun(run: () => void): void {
  rdShuffleProbe.trial++;
  try {
    run();
  } finally {
    rdShuffleProbe.trial--;
  }
}

/**
 * The first credit payment `action` would make for its player, and where it could come from
 * (manual payment: the UI offers the split before sending the action). Null if the action is
 * not legal, already carries a plan, or pays no credits. Runs the action on a throwaway copy.
 */
export function paymentQuote(state: GameState, action: GameAction): PaymentQuote | null {
  if (action.payment) return null;
  try {
    return recordPayment(action.player, () => trialRun(() => executeAction(state, action)));
  } catch (err) {
    if (!(err instanceof IllegalActionError)) throw err;
    return null;
  }
}

/**
 * Answers already worked out for each state, by action. Checking legality
 * runs the whole action on a copy of the state, and the UI asks about the
 * same state many times (every render, every button), so each answer is
 * kept for as long as the state object lives. Game states are never changed
 * after they are made (executeAction returns a new one), which is what
 * makes this safe.
 */
const legalityCache = new WeakMap<GameState, Map<string, boolean>>();

/**
 * A board a legality check built, kept for the executeAction of the same action on the same state, which takes it
 * (once: the taker owns it, as it would own a board it built). `probes` are the fuzzer probe writes the build would
 * have made as a real move (rdKnowledge holdProbeWrite), done when it is taken; `orderOff` is the order question's
 * switch the build ran under.
 */
type Kept = { board: GameState; probes: (() => void)[]; orderOff: boolean };
const keptBoards = new WeakMap<GameState, Map<string, Kept>>();
/**
 * At most KEPT_CAP boards are kept, oldest dropped first (a legality check builds a board for every legal move, most of
 * which are never played). The ring holds each kept board's map and key; an entry already taken is skipped.
 */
export const KEPT_CAP = 256;
const keptRing: ({ boards: Map<string, Kept>; key: string } | undefined)[] = new Array(KEPT_CAP);
let keptNext = 0;
/**
 * Counted only with `on` (tests and speed scripts): boards kept, taken, and dropped untaken by the cap. With `audit`
 * (tests, the engine fuzzer), every board taken is built again on a trial run and the two compared; a difference throws.
 * The audit checks the board only: its rebuild runs no observer (none is set when a board is taken, atTop), so a build
 * side effect a caller reads is guarded by atTop, not by the audit (tests/keptBoard.test.ts runs with it off).
 */
export const keptCounts = { on: false, audit: false, kept: 0, taken: 0, dropped: 0 };

/** Builds in progress that a caller watches (observedBuild). */
let observers = 0;

/**
 * Runs `run`, whose executeAction calls are watched while they build: the build's own side effects are read (Cancel on
 * a choice, uncommitted.ts), so no kept board is handed over or kept inside it.
 */
export function observedBuild<T>(run: () => T): T {
  observers++;
  try {
    return run();
  } finally {
    observers--;
  }
}

/**
 * Whether a board built now is the board the move itself would build with nothing reading the build, so it may be
 * kept or handed over: outside every executeAction and trial run (the move's own context: no payment plan, card source
 * or nested window open), no payment quote watching (paymentQuote reads the payment the build makes) and no other
 * caller watching (observedBuild: uncommittedChoice reads effectResolving/effectResolved). Checkers that only collect
 * failures (the hand upkeep check, abilityOrderHook.audit) saw the same build during the check; the fuzzer's probe writes are
 * replayed (holdProbeWrite).
 */
const atTop = () => engineDepth === 0 && rdShuffleProbe.trial === 0 && observers === 0 && !quoteRecording();

function keep(state: GameState, key: string, kept: Kept): void {
  let boards = keptBoards.get(state);
  if (!boards) keptBoards.set(state, (boards = new Map()));
  boards.set(key, kept);
  const old = keptRing[keptNext];
  if (old && old.boards.delete(old.key) && keptCounts.on) keptCounts.dropped++;
  keptRing[keptNext] = { boards, key };
  keptNext = (keptNext + 1) % KEPT_CAP;
  if (keptCounts.on) keptCounts.kept++;
}

/** The board kept for `action` on `state`, taken (its probe writes done), or null. */
function takeKept(state: GameState, action: GameAction): GameState | null {
  const boards = keptBoards.get(state);
  if (!boards || !atTop()) return null;
  const key = JSON.stringify(action);
  const kept = boards.get(key);
  if (!kept) return null;
  boards.delete(key);
  if (kept.orderOff !== abilityOrderHook.off) return null;
  if (keptCounts.audit) auditKept(state, action, kept.board);
  for (const write of kept.probes) write();
  if (keptCounts.on) keptCounts.taken++;
  return kept.board;
}

function auditKept(state: GameState, action: GameAction, board: GameState): void {
  let fresh: GameState | undefined;
  engineDepth++;
  try {
    trialRun(() => (fresh = buildNext(state, action)));
  } finally {
    engineDepth--;
  }
  const a = JSON.stringify(board);
  const b = JSON.stringify(fresh);
  if (a !== b) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    throw new Error(`kept board differs from a fresh build of ${JSON.stringify(action)} at ${i}: ${a.slice(Math.max(0, i - 80), i + 80)} / ${b.slice(Math.max(0, i - 80), i + 80)}`);
  }
}

/** True if the action can be applied to the state without error. */
export function isLegalAction(state: GameState, action: GameAction): boolean {
  let known = legalityCache.get(state);
  if (!known) {
    known = new Map();
    legalityCache.set(state, known);
  }
  const key = JSON.stringify(action);
  const cached = known.get(key);
  if (cached !== undefined) return cached;
  const top = atTop();
  const probes: (() => void)[] = [];
  const held = rdShuffleProbe.held;
  if (top) rdShuffleProbe.held = probes;
  let legal: boolean;
  try {
    let board: GameState | undefined;
    // A legality check inside an action being quoted is not that action's payment
    unrecorded(() => trialRun(() => (board = executeAction(state, action))));
    legal = true;
    if (top) keep(state, key, { board: board!, probes, orderOff: abilityOrderHook.off });
  } catch (err) {
    if (!(err instanceof IllegalActionError)) throw err;
    legal = false;
  } finally {
    rdShuffleProbe.held = held;
  }
  known.set(key, legal);
  return legal;
}
