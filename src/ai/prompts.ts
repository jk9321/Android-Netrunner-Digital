import { CardInstance, GameAction, GameState, Prompt, SideCode, activePrompt, advancementRequirement, cardDef, copyBoard, findCardAnywhere, getCardDefinition, getCardScript, getLegalActions, isLegalAction, executeAction } from '../core';
import { certainHandCards } from '../core/engine/helpers';
import { corpBoardValue, evaluate, handCount, keepValue } from './evaluate';
import { CARDS, breachAccessOf, dividendsOf } from './cards';
import { counterWorth } from './counterValues';
import { PACE, placedCounterWorth } from './effectValues';
import { turnsLeft } from './cardProfiles';
import { NOTHING, RunOptions, RunnerMemory, accessAnswer, breachedServer, extraAccessWorth, runRestWorth, weakestIce } from './runs';
import { keepBonus } from './synergy';
import { corpPorts } from './corpPorts';
import { iceWorth } from './iceValues';
import { availableCredits, rezCost, RunFlag, runFlag } from '../core/engine/cardEffects';
import { TRACE_FLIP_STEP, isPsiStep, isTraceStep, linkValue } from '../core/scripts/effects';
import { frameChecks, frameKeys, modelling, P, plan, pricing, runnerFrame } from './pricing';
import { K } from './params';
import { handByCard, heldWorth, ownHandValue, playedWorth, withKnownCards } from './handValues';
import { SHRED_STEP } from '../core/engine/runEnd';
import { ABILITY_ORDER_STEP, activeCards } from '../core/engine/triggers';
import { corpInstallCost } from '../core/engine/actions/install';
import { corpInstallOptions } from '../core/scripts/effects';
import { hasKeyword } from '../core/scripts/cardHelpers';
import { promptCardFaces, viewShownBeforePrompts } from '../core/view';
import { knownToCorpInRd } from '../core/engine/rdKnowledge';
import { cardRate, corpDecksOut, memo, rdAfterDraw, selfDecks } from './valueModel';
import { tally } from './diagnostics';
import { builtBoard } from './boards';
import { runnerPorts } from './runnerPorts';
import { chainStats, installChainAudit, installPlayStats, noteSwallowed, runTermStats, runnerOtherKinds } from './stepCounts';
export { chainStats, installChainAudit, installPlayStats, runTermStats, runnerOtherKinds };

/** Applies an action, or returns null if the engine rejects it (the board is lever G's, boards.ts). */
export function simulate(state: GameState, action: GameAction): GameState | null {
  try {
    return builtBoard(state, action);
  } catch (e) {
    noteSwallowed(e, 'simulate');
    return null;
  }
}

/** The most prompts `settled` answers after one step. */
const SETTLE_STEPS = 20;
const anyPrompt = (board: GameState) => !!activePrompt(board);
/** Each side's own answer (answerPrompt). */
const ownAnswer = (board: GameState): GameAction | undefined => answerPrompt(board, activePrompt(board)!.side);
/** The engine's first legal answer: no AI work, so it reads and fills no AI cache. */
const firstAnswer = (board: GameState): GameAction | undefined => getLegalActions(board, activePrompt(board)!.side).find(a => a.type === 'RESOLVE_PROMPT');

/**
 * The board after `action` (executeAction: a new board, never a served one) with the prompts it leaves answered by
 * `answer` (default each side's own, answerPrompt), while `more` holds of the board (default: a prompt waits) and the game
 * goes on; null when the engine refuses a step (noted at `where`). Read by corpDecks (the no-self-deck guard).
 */
export function settled(state: GameState, action: GameAction, where: string, more = anyPrompt, answer = ownAnswer): GameState | null {
  try {
    let n = executeAction(state, action);
    for (let i = 0; i < SETTLE_STEPS && !n.winner && more(n); i++) {
      const a = answer(n);
      if (!a) break;
      n = executeAction(n, a);
    }
    return n;
  } catch (e) {
    noteSwallowed(e, where);
    return null;
  }
}

/**
 * The no-self-deck guard's one test of a Corp step (corp/legal.ts kept, keptAnswer): how far `action`, played out with the
 * prompts `more` names answered, decks the Corp (valueModel.ts selfDecks): 0 not, 1 R&D left empty (the Corp loses at its
 * next draw), 2 the Runner wins now or at this turn's mandatory draw (rdAfterDraw). First with the engine's first
 * answers (no AI work); a path that does not deck shows the step need not, and the Corp's own answers keep clear of a
 * deck-out where one can (keptAnswer). Only when it decks is the step played out again with each side's own answers, the guard itself off on that path (`guardPass`): a later
 * question of the same card is answered as the Corp would without it, so a test never nests another (one level, not one
 * per question).
 */
export function deckLevel(state: GameState, action: GameAction, where: string, more = anyPrompt): 0 | 1 | 2 {
  const quick = settled(state, action, where, more, firstAnswer);
  if (!quick || !selfDecks(state, quick)) return 0;
  guardPass.own++;
  try {
    const own = settled(state, action, where, more);
    return !own || !selfDecks(state, own) ? 0 : own.winner === 'runner' || rdAfterDraw(own) < 0 ? 2 : 1;
  } finally {
    guardPass.own--;
  }
}
export const corpDecks = (state: GameState, action: GameAction, where: string, more = anyPrompt): boolean => deckLevel(state, action, where, more) > 0;
const guardPass = { own: 0 };

/**
 * The card's text draws or reaches into R&D (its printed text, the engine's card data): the only cards whose play, use,
 * rez, score or prompt the no-self-deck guard simulates (corp/legal.ts, keptAnswer), so a board none of them touch pays
 * nothing for it.
 */
export function takesFromRd(code: string): boolean {
  return !!CARDS[code]?.takesFromRd;
}

const hand = (state: GameState, side: SideCode) => (side === 'corp' ? state.corp.hq : state.runner.grip);
/** How much a side wants to keep a card, plus (deck-aware AI) how well it fits the deck's plan. */
const keep = (state: GameState, card: CardInstance) => keepValue(state, card) + keepBonus(state, card);
/** Agendas first (most points first), then keep: Peer Review's hidden card and the Archives shuffles. */
const agendaFirst = (state: GameState, c: CardInstance) => (cardDef(c).type_code === 'agenda' ? 100 + (cardDef(c).agenda_points ?? 0) : keep(state, c));
/** The card was on top of R&D or the stack before (so it was drawn, not fetched by name). */
const fromDeck = (state: GameState, side: SideCode, card: CardInstance) =>
  (side === 'corp' ? state.corp.rd : state.runner.stack).some(c => c.instanceId === card.instanceId);
const sumKeep = (state: GameState, cards: CardInstance[]) => cards.reduce((n, c) => n + keep(state, c), 0);

/**
 * Position value after an answer, from `side`'s point of view. Beyond the
 * board evaluation it counts which cards are in hand (so the AI discards
 * its least useful cards) and, for the Runner, the run still in progress.
 */
export function scoreOutcome(before: GameState, answered: GameState, side: SideCode, memory?: RunnerMemory, arrivals: AnswerFrame | false = false): number {
  const after = bottomedOutOfReach(before, answered, side);
  // In a run, on the walk's readers, the board less corpBoardValue's ice terms, the walk's
  // rest of the run from the answer's board (runner/inRun.ts runRest), the hand terms below.
  // Once the breach has begun no ice is left in the run, so the board keeps its ice terms (the rest is today's full term)
  const run = before.activeRun;
  const walking = side === 'runner' && !!run && run.phase !== 'access' && !run.breached && !run.isSuccessful;
  // R-171: an answer that begins a run (Alarm Clock's "run HQ?", Trick Shot's and Aircheck's
  // "you may run a remote server") is priced by the walk's rest of that run from the answer's board (reader 3), on the
  // board's terms as they stand with no run under way; a run worth at most NOTHING (reader 1's rule, runs.ts) is no answer, so the decline wins
  const made = after.activeRun;
  const begun = side === 'runner' && !!made && after.runsThisTurn.length > before.runsThisTurn.length && made.phase !== 'access' && !made.breached && !made.isSuccessful;
  // The cards the answer's board lost by chance are priced by the walk's damage mark (walkDamage, runRest's `lost`)
  const dmg = walking || begun ? walkDamage(before, after, arrivals ? arrivals.named : NONE) : undefined;
  const walk = walking || begun ? runnerPorts.runRest(after, memory, dmg!.lost) : undefined;
  if (begun && walk! <= NOTHING) return -Infinity;
  const terms = walk === undefined ? after : dmg!.board;
  let score = walk === undefined ? evaluate(after, side) : begun ? evaluate({ ...terms, activeRun: null }, side) + walk : walkBoardTerms(terms) + walk;
  if (arrivals) score += arrivalTerms(before, terms, side, arrivals);
  else {
    // Cards that came from the deck are unknown until drawn: only the cards that left the hand count
    const drawn = (c: CardInstance) => !hand(before, side).some(b => b.instanceId === c.instanceId) && fromDeck(before, side, c);
    score += P(K.promptDrawnKeep) * (sumKeep(terms, hand(terms, side).filter(c => !drawn(c))) - sumKeep(before, hand(before, side)));
  }
  if (walk === undefined && side === 'runner' && before.activeRun) {
    // The breach begun (no walk term above): no ice is left (the Success Phase, rules 6.9.5b: the Runner breaches the
    // server, 7.3.1), so its accesses are counted in full (R-187)
    score += runRestWorth(after, memory);
  }
  return score;
}

/**
 * The Runner's board terms for an in-run answer on the walk's readers, evaluate less corpBoardValue's ice
 * terms (evaluate.ts corpBoardValue: each ice's iceWorth for the Runner, every server's, so an answer that moves the run,
 * Baker's, is priced on the same terms as one that does not): the walk's rest prices what the ice costs this run.
 */
export function walkBoardTerms(state: GameState): number {
  if (state.winner) return evaluate(state, 'runner');
  let ice = 0;
  for (const server of Object.values(state.corp.servers)) for (const c of server.ice) ice += iceWorth(state, c, 'runner');
  return evaluate(state, 'runner') + ice;
}

/**
 * RULE-ONE-OWNER, tracker F121's in-run half: a card an in-run answer's
 * board lost by chance from the grip (byChance: damage, a trash at random) is priced by its owner, the walk's damage
 * mark (runner/walkWorth.ts damageMark, with the clicks the walk's line from that board leaves to draw back): runRest
 * takes the count as `lost`. Dropped for those cards: the board's count and clock (walkBoardTerms reads `board`, the
 * answer's board with them still held) and their 0.5 x keep (the hand terms read the same board).
 */
export function walkDamage(before: GameState, after: GameState, named: ReadonlySet<string>): { board: GameState; lost: number } {
  const now = new Set(after.runner.grip.map(c => c.instanceId));
  const gone = after.winner ? [] : before.runner.grip.filter(c => !now.has(c.instanceId) && byChance(after, 'runner', named, c));
  if (!gone.length) return { board: after, lost: 0 };
  const ids = new Set(gone.map(c => c.instanceId));
  const r = after.runner;
  const board = { ...after, runner: { ...r, grip: [...r.grip, ...gone], heap: r.heap.filter(c => !ids.has(c.instanceId)), stack: r.stack.filter(c => !ids.has(c.instanceId)) } };
  return { board, lost: gone.length };
}

/** An in-run step's board terms (reader 3's M1 step, bar 6's measure): walkBoardTerms' move, a card lost by chance held (`lost`, for the walk to price). */
export function walkStepTerms(before: GameState, after: GameState): { terms: number; lost: number } {
  const d = walkDamage(before, after, NONE);
  return { terms: walkBoardTerms(d.board) - walkBoardTerms(before), lost: d.lost };
}

/** An answer's frame for its hand terms: the board after the answer itself, and the cards the side's own answers named (the first and each followed step's). */
export interface AnswerFrame {
  readonly first: GameState;
  readonly named: ReadonlySet<string>;
}
/**
 * F117 / R-93: the hand terms of
 * an answer's score in its answer frame (scoreAnswer). Where the hand is priced by count (every prompt score today), the
 * cards that move in or out of the side's own hand are priced by the hand's owner in place of the count:
 *  - the seen arrivals A (in the hand after, not before, and known to the frame: the caller's set and every seen arrival
 *    still in the hand): M - C, M the owner's difference (ownHandValue of the board less the same board without A, its
 *    sort and hand limit with it) and C the count's (handCount, on both boards: the reach card can differ);
 *  - the chosen departures D (in the hand before, not after: installed, played, or named by an answer of the side: a
 *    discard, a cost), the mirror: less (M_D - C_D), M_D the owner's difference on the board before (ownHandValue of it
 *    less the same board without D: where the cards were held, so a card now installed is not also priced in the hand
 *    of a board that holds it on a server) and C_D the count's on the board after without the seen arrivals, at the
 *    board before's hand size limit (handCount with D back in the hand less without: what evaluate's count took for
 *    them, a moved limit left to its own price; without A, so a swap of one card for the same card nets 0 whatever the
 *    hand's size).
 * Chance departures (byChance: no answer named it and it is in the discard pile or deck: damage, a trash at random)
 * keep base's term, the count and the half keep (the damage's own owner is damageWorth, tracker F121), on the scored
 * board exactly as base prices them (the board's read of which cards the simulated RNG took is R-111's).
 * Where the frame prices the hand by card (handByCard), the owner already holds the arrivals and chosen departures. The
 * half-keep term is the code's over the staying cards (in the hand before and after) and the chance departures (base's): no arrival in its list, seen or not, from any zone, and no chosen departure, whose keep is inside the
 * owner's difference (ruling, condition 1); seen arrivals are taken on the board without A (what A does to the staying
 * cards is in M), and the before sum on the board before without the chosen D (the mirror). The cards a chain's later
 * steps brought (in the hand at its end, not after its first answer, and not seen: a rez's draws) are put back in the
 * deck on that board: the staying cards' keep reads the hand and the deck, which would tell it which cards the
 * simulated deck gave (bar 6, Eminent Domain fetching Spin Doctor). With no arrival seen, no departure and no chain it
 * is today's term to the digit. Own hand only: the null slot (the other side's hand, every card known) keeps today's
 * term (scoreAnswer). `first`: the board after the answer itself, and the cards the side's answers named.
 */
function arrivalTerms(before: GameState, after: GameState, side: SideCode, { first, named }: AnswerFrame): number {
  const had = new Set(hand(before, side).map(c => c.instanceId));
  const now = new Set(hand(after, side).map(c => c.instanceId));
  const known = pricing().known[side];
  const seen = known ? hand(after, side).filter(c => !had.has(c.instanceId) && known.has(c.instanceId)) : [];
  const gone = hand(before, side).filter(c => !now.has(c.instanceId));
  const late = after === first ? [] : hand(after, side).filter(c => !had.has(c.instanceId) && !known?.has(c.instanceId) && !hand(first, side).some(f => f.instanceId === c.instanceId));
  const without = (cs: CardInstance[]) => {
    const ids = new Set(cs.map(c => c.instanceId));
    return withHand(after, side, hand(after, side).filter(c => !ids.has(c.instanceId)));
  };
  let term = 0;
  if (seen.length && !handByCard(side)) {
    const mBoard = without(seen);
    term += ownHandValue(after, side) - ownHandValue(mBoard, side) - (handCount(after, side, side) - handCount(mBoard, side, side));
  }
  const chance = gone.filter(c => byChance(after, side, named, c));
  const chosen = gone.filter(c => !chance.includes(c));
  if (chosen.length && known && !handByCard(side)) {
    // The chosen departures by the owner's difference on the board before, in place of what the count took for them (C
    // read at the board before's hand size limit: a step that moves the limit is priced where the limit is)
    const ids = new Set(chosen.map(c => c.instanceId));
    const owner = ownHandBefore(before, side) - ownHandValue(withHand(before, side, hand(before, side).filter(c => !ids.has(c.instanceId))), side);
    const at = withLimit(seen.length && side !== R381_OFF ? without(seen) : after, side, before);
    term -= owner - (handCount(withHand(at, side, [...hand(at, side), ...chosen]), side, side) - handCount(at, side, side));
  }
  // The staying cards' half keep, its before sum on the board before without the chosen departures (what they did to the
  // staying cards is in the owner's difference). Chance departures keep base's term, the count and the half keep: they
  // stay in the before sum, priced on the scored board as base prices them (the simulated RNG's read is
  // R-111's)
  const was = chosen.length ? withHand(before, side, hand(before, side).filter(c => !chosen.includes(c))) : before;
  const keepBoard = late.length ? toDeck(without(seen), side, late) : seen.length ? without(seen) : after;
  return term + P(K.promptArrivalKeep) * (sumKeep(keepBoard, hand(keepBoard, side).filter(c => had.has(c.instanceId))) - sumKeep(was, hand(was, side).filter(c => now.has(c.instanceId) || chance.includes(c))));
}

/**
 * The owner's price of the hand before a prompt's answers, once per prompt state and frame,
 * keyed with the frame's whole context: ownHandValue reads `frozen`'s deck prices and the anchor's credits too (F128).
 */
export function ownHandBefore(before: GameState, side: SideCode): number {
  return memo(before, `ownHandBefore:${side}:${frameKeys().context}`, () => ownHandValue(before, side));
}

/** `board` with `side`'s hand size limit read from `from` (a copy, only priced). */
function withLimit(board: GameState, side: SideCode, from: GameState): GameState {
  return side === 'corp' ? { ...board, corp: { ...board.corp, handSizeLimit: from.corp.handSizeLimit } } : { ...board, runner: { ...board.runner, handSizeLimit: from.runner.handSizeLimit } };
}

/** `state` with `cards` taken from `side`'s hand and put at the bottom of its deck (a copy, only priced). */
function toDeck(state: GameState, side: SideCode, cards: CardInstance[]): GameState {
  const ids = new Set(cards.map(c => c.instanceId));
  const board = withHand(state, side, hand(state, side).filter(c => !ids.has(c.instanceId)));
  return side === 'corp' ? { ...board, corp: { ...board.corp, rd: [...board.corp.rd, ...cards] } } : { ...board, runner: { ...board.runner, stack: [...board.runner.stack, ...cards] } };
}

/** `state` with `side`'s hand set to `cards` (a copy, only priced). */
function withHand(state: GameState, side: SideCode, cards: CardInstance[]): GameState {
  return side === 'corp' ? { ...state, corp: { ...state.corp, hq: cards } } : { ...state, runner: { ...state.runner, grip: cards } };
}

/**
 * How a step is read for seenArrivals (F117 D1): `real`, the step answers the prompt the decision itself is answering (its
 * root, or the Runner's honest view of it: the same moment of the same game), not a simulated one (a chain past its first
 * answer, a ranking's look-ahead, a planner playout); `rootRd`, the Corp's R&D cards whose place it knows at the
 * decision's root (the place and the id agree: runnerReply.ts corpKnownRdSlots' test, which prompts.ts cannot import).
 */
export interface ArrivalHow {
  readonly real: boolean;
  readonly rootRd: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();
/** PAIR-ARM GATE (count branch only, never merges): R-381 off for this side. */
const R381_OFF: SideCode = 'corp';
const rootRdIds = new WeakMap<GameState, ReadonlySet<string>>();
/** The R&D cards the Corp knows the place of on `state` (rdKnownToCorp, where the place and the id agree: 4.2.3). */
function knownRdIds(state: GameState): ReadonlySet<string> {
  let ids = rootRdIds.get(state);
  if (!ids) rootRdIds.set(state, (ids = new Set(knownToCorpInRd(state).filter(e => state.corp.rd[e.at]?.instanceId === e.id).map(e => e.id))));
  return ids;
}
/** The decision's own prompt: its root, or a copy of it at the same moment (the Runner's honest view), outside a playout. */
function realPrompt(state: GameState, side: SideCode): boolean {
  const p = pricing();
  const root = p.anchor?.root;
  if (p.frozen || !root || p.anchor?.side !== side) return false;
  return root === state || (root.id === state.id && root.log.length === state.log.length && activePrompt(root)?.id === activePrompt(state)?.id);
}
export function arrivalHow(state: GameState, side: SideCode, real: boolean): ArrivalHow {
  const root = pricing().anchor?.root;
  return { real: real && realPrompt(state, side), rootRd: side === 'corp' && root ? knownRdIds(root) : NONE };
}

const facesShown = new WeakMap<GameState, ReadonlySet<string>>();
/**
 * The cards `before`'s active prompt shows `side` by face (core/view.ts's face rule), once per prompt state: the one copy
 * (D1's seen arrivals here, and runner/prompt.ts promptShownIds, which reads it with its own filter and F3's freeze).
 */
export function shownByPrompt(before: GameState, side: SideCode): ReadonlySet<string> {
  const prompt = activePrompt(before);
  if (!prompt || prompt.side !== side) return NONE; // the other side's prompt shows it nothing (and is not memoised under its side)
  let shown = facesShown.get(before);
  if (shown) return shown;
  const out = new Set<string>();
  const { faced, onTable } = viewShownBeforePrompts(before, side);
  for (const [id, face] of promptCardFaces(prompt, x => faced.has(x), x => onTable.has(x))) if (face) out.add(id);
  facesShown.set(before, (shown = out));
  return shown;
}
/** The card ids an answer names: its chosen cards, the inst ids in its option, and the prompt's install data. */
function answerNames(prompt: Prompt | undefined, action: GameAction | undefined): Set<string> {
  const ids = new Set<string>();
  if (action?.type === 'RESOLVE_PROMPT') {
    const c = action.choice;
    if (c.kind === 'effect_cards') c.cardInstanceIds.forEach(id => ids.add(id));
    if (c.kind === 'effect_choice') for (const m of c.optionId.match(/inst-\d+/g) ?? []) ids.add(m);
  }
  if (prompt && 'source' in prompt && prompt.source.data?.install && typeof prompt.source.data.cardId === 'string') ids.add(prompt.source.data.cardId);
  return ids;
}

/**
 * The cards the active prompt shows the Runner in place (runner/prompt.ts reads it from here): its source entry's
 * `promptShows.inPlace` key of the prompt's data, and with `promptShows.stackTop` the stack cards the prompt shows face
 * up (shownByPrompt), which the card text puts on top of the stack. Read from the card's fact, never from where the real
 * cards sit: a search's cards keep their identity only.
 */
export function promptInPlaceIds(state: GameState): Set<string> {
  const prompt = activePrompt(state);
  const out = new Set<string>();
  if (!prompt || prompt.side !== 'runner' || !('source' in prompt)) return out;
  const shows = CARDS[prompt.source.cardCode]?.promptShows;
  const id = shows?.inPlace ? prompt.source.data?.[shows.inPlace] : undefined;
  if (typeof id === 'string') out.add(id);
  if (shows?.stackTop && R381_OFF !== 'runner') {
    const stack = new Set(state.runner.stack.map(c => c.instanceId));
    for (const shown of shownByPrompt(state, 'runner')) if (stack.has(shown)) out.add(shown);
  }
  return out;
}

/**
 * F117 D1: the seen arrivals of one step (`action` on `before` gave `after`), for `side`. An arrival is a card in the
 * side's hand after the step that was not in it before. It is unseen only if it was in the side's own deck (R&D, the
 * stack) before the step and none of these holds:
 *  (i)   the prompt shows it by face (the screen's rule, core/view.ts promptCardFaces) and the answer names it, or the
 *        prompt's install data does (a card a search names is the same card in any deal), or the step is the decision's
 *        real prompt (`how.real`: the side saw that very card; AU Co.'s and Blueberry!™ Diesel's looked-at cards that
 *        arrive unnamed). A simulated step's unnamed card is the deal's guess: unseen;
 *  (ii)  real prompts, the Corp only: it was drawn from an R&D place the Corp knew before the step (rdKnownToCorp);
 *  (iii) real prompts, the Runner only: its source's entry shows it in place (`promptShows.inPlace`, promptInPlaceIds);
 *  on a simulated step, the Corp only: it was drawn from an R&D place known at the decision's root (not the simulated
 *        state's, which the playout writes) and still in the simulated rdKnownToCorp by id (F130: a shuffle empties it, 4.2.2).
 * Every other arrival is seen: from its own Archives, the table, the heap, a host, or the set-aside place of its own
 * search; a side knows its own card. A look inside a playout makes nothing seen.
 */
export function seenArrivals(before: GameState, action: GameAction | undefined, after: GameState, side: SideCode, how: ArrivalHow): string[] {
  const had = new Set(hand(before, side).map(c => c.instanceId));
  const arrivals = hand(after, side).filter(c => !had.has(c.instanceId));
  if (!arrivals.length) return [];
  const deck = new Set((side === 'corp' ? before.corp.rd : before.runner.stack).map(c => c.instanceId));
  let named: Set<string> | undefined;
  const out: string[] = [];
  for (const c of arrivals) {
    const id = c.instanceId;
    if (!deck.has(id)) {
      out.push(id);
      continue;
    }
    named ??= answerNames(activePrompt(before), action);
    if (shownByPrompt(before, side).has(id) && ((how.real && side !== R381_OFF) || named.has(id))) out.push(id);
    else if (how.real ? (side === 'corp' ? knownRdIds(before).has(id) : promptInPlaceIds(before).has(id)) : side === 'corp' && how.rootRd.has(id) && knownToCorpInRd(before).some(e => e.id === id)) out.push(id);
  }
  return out;
}

/**
 * The answer's scored board with the cards the Runner's answer put on the bottom of its own stack taken out of the stack
 * (The Class Act's and Blueberry!™ Diesel's pick): every card the next draws reach is above them, so the stack's
 * average card (cardRate, drawWorth and the cards that read it) is the cards above. Left in the stack, a good card put on
 * the bottom raised that average and scored above keeping it in the grip. Matched only where the cards above the old
 * bottom card are the stack before less a block taken from its top (draws, the looked-at cards), in order, and every
 * card below it came from the grip or is one of that block's cards the prompt showed: a shuffle, a card brought from the
 * heap (Buffer Drive's save) and an emptied stack keep `after` as it is. The Runner's own stack only: a Corp answer's
 * board is `after`.
 */
export function bottomedOutOfReach(before: GameState, after: GameState, side: SideCode): GameState {
  if (side !== 'runner') return after;
  const was = before.runner.stack, now = after.runner.stack;
  const last = was[was.length - 1];
  const at = last ? now.findIndex(c => c.instanceId === last.instanceId) : -1;
  if (at < 0 || at === now.length - 1) return after;
  const taken = was.length - (at + 1);
  if (taken < 0) return after;
  for (let i = 0; i <= at; i++) if (now[i].instanceId !== was[taken + i].instanceId) return after;
  const grip = new Set(before.runner.grip.map(c => c.instanceId));
  const shown = shownByPrompt(before, 'runner');
  const top = new Set(was.slice(0, taken).map(c => c.instanceId));
  if (!now.slice(at + 1).every(c => grip.has(c.instanceId) || (top.has(c.instanceId) && shown.has(c.instanceId)))) return after;
  return { ...after, runner: { ...after.runner, stack: now.slice(0, at + 1) } };
}

/** The most answers the chain prices from the engine's list (which itself stops at 256). */
const ANSWER_CAP = 200;

/**
 * The answers to price: the engine's legal list, which also holds the Runner's make-room answers (trash programs first
 * so an installed program fits, rules 8.5.6c; makeRoomSets in src/core/engine/legalActions.ts owns them), plus the
 * Corp's trash-first ice answers (rules 8.5.6b), which the engine does not list.
 */
export function promptAnswers(state: GameState, side: SideCode): GameAction[] {
  // X-05: an order question the side does not price has one answer, option 0 (abilityOrderAnswer)
  const order = abilityOrderAnswer(state);
  if (order) return [order];
  const legal = getLegalActions(state, side).filter(a => a.type === 'RESOLVE_PROMPT').slice(0, ANSWER_CAP);
  return [...legal, ...iceTrashAnswers(state)];
}

/**
 * A Corp effect installing ice (Mercia B4LL4RD, Ansel 1.0): also answer
 * each server by trashing its weakest rezzed ice first (rules 8.5.6b),
 * which can make a server affordable. The outcome decides.
 */
export function iceTrashAnswers(state: GameState): GameAction[] {
  const prompt = activePrompt(state);
  if (!prompt || prompt.side !== 'corp' || prompt.kind !== 'effect_choice' || !prompt.source.data?.install) return [];
  const card = findCardAnywhere(state, String(prompt.source.data.cardId));
  if (!card || cardDef(card).type_code !== 'ice') return [];
  return prompt.options.flatMap(o => {
    const weak = o.id === 'new' ? undefined : weakestIce(state, o.id);
    if (!weak) return [];
    const action: GameAction = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'effect_choice', optionId: o.id, trashFirst: [weak.instanceId] } };
    return isLegalAction(state, action) ? [action] : [];
  });
}

function mulligan(state: GameState, prompt: Prompt): boolean {
  const cards = hand(state, prompt.side);
  // Jeff's rule: a Corp hand needs ice it can rez early (on 5 credits, with a credit to spare), not just any ice
  if (prompt.side === 'corp') return !cards.some(c => cardDef(c).type_code === 'ice' && (cardDef(c).cost ?? 0) <= 4);
  const useful = cards.some(c => /icebreaker/i.test(cardDef(c).keywords ?? '') || !!CARDS[c.cardCode]?.mulliganKeep);
  return !useful;
}

/** The server option ids of a "run any server" choice, if this prompt is one. */
function serverOptions(state: GameState, prompt: Prompt): string[] | null {
  if (prompt.kind !== 'effect_choice') return null;
  const ids = prompt.options.map(o => o.id);
  return ids.length > 0 && ids.every(id => state.corp.servers[id]) ? ids : null;
}

/**
 * A bad publicity the Runner gives the Corp: a credit on each run for the rest of the game
 * (rules 10.6), or the Corp derezzing ice instead (Kompromat), whichever is cheaper for it.
 */
export function badPublicityWorth(state: GameState): number {
  return Math.min(P(K.badPubCap), P(K.badPubRunShare) * PACE.runs * turnsLeft(state));
}

/**
 * A run card's riders, by the code of the card that starts the run (run events, Red Team, Conduit,
 * Baker, Eru...): each card's `run` entry in src/ai/cards/ (so a card's worth
 * and its run live in one place; tests/useAudit.test.ts checks every run card has one).
 */
export function runEventOptions(cardCode: string, state?: GameState, serverId?: string): RunOptions {
  const e = CARDS[cardCode];
  const options = e?.run?.(state, serverId) ?? {};
  // R-211: the card's redirect at the approach, a fact of its entry; R-284: a program's (Baker) stealth cost is its own
  // ability's (the engine's abilityPurpose), which the program-only payers help pay
  if (!e?.runFacts?.redirect) return options;
  const program = getCardDefinition(cardCode).type_code === 'program';
  return { ...options, redirect: { ...e.runFacts.redirect, ...(program ? { program } : {}) } };
}

/**
 * Picks an answer to the active prompt, which belongs to `side`. `at`: where it is asked inside an answered prompt's chain
 * (followChain); left out, the prompt is answered on its own, with a new budget of chained work (withChainWork).
 */
export function answerPrompt(state: GameState, side: SideCode, memory?: RunnerMemory, at?: ChainAt): GameAction {
  // The answering side's table (pricing.ts modelling): another side's answer inside a decision is that side modelled
  return modelling(side, () => (at ? keptAnswer(state, side, memory, at) : withChainWork(state, w => keptAnswer(state, side, memory, w))));
}

/**
 * The no-self-deck guard's prompt seam: the Corp never answers a prompt of its own card that draws or reaches
 * into R&D (takesFromRd) with an answer whose resolution decks it (valueModel.ts selfDecks; rules 1.7.2c, 4.2.7b, the
 * turn's mandatory draw after the turn-begins triggers 5.6.1d-e) while another answer decks it less (deckLevel: losing
 * now is worse than R&D left empty): the best of the least decking by the generic chain (scoredAnswer), else the first.
 * An answer is followed through the same card's next questions (AU Co.'s look to its pick, Cohort Guidance's swap to its
 * HQ card and the draw). Where no answer decks it less (a forced draw) the Corp's own stands; an ability order
 * (abilityOrderAnswer) is never replaced. Asked of a prompt answered on its own (depth 0):
 * inside a chain the chain prices each answer's board, a decked one at evaluate's deck-out sentinel.
 */
function keptAnswer(state: GameState, side: SideCode, memory: RunnerMemory | undefined, at: ChainAt): GameAction {
  const chosen = legalAnswer(state, side, memory, at);
  if (side !== 'corp' || at.depth > 0) return chosen;
  const level = answerLevel(state, chosen);
  if (!level) return chosen;
  const levels = promptAnswers(state, side).map(a => [JSON.stringify(a), answerLevel(state, a)] as const);
  const least = Math.min(level, ...levels.map(([, l]) => l));
  if (least === level) return chosen;
  const safe = new Set(levels.filter(([, l]) => l === least).map(([k]) => k));
  tally('selfDeck', 'answers');
  if (!pricing().frozen) tally('selfDeck', 'realAnswers');
  return scoredAnswer(state, side, activePrompt(state)!, memory, at, a => safe.has(JSON.stringify(a))) ?? (JSON.parse([...safe][0]) as GameAction);
}

/**
 * The prompt seam's test (keptAnswer): how far `answer` decks the Corp (deckLevel), where it answers a prompt of the
 * Corp's own card that draws or reaches into R&D (takesFromRd), not an ability order, followed through the same card's
 * next questions; 0 otherwise, and on the guard's own-answer pass.
 */
function answerLevel(state: GameState, answer: GameAction | null | undefined): number {
  const prompt = activePrompt(state);
  if (guardPass.own || answer?.type !== 'RESOLVE_PROMPT' || prompt?.side !== 'corp' || !('source' in prompt) || orderQuestion(state)) return 0;
  const code = prompt.source.cardCode;
  if (getCardDefinition(code)?.side_code !== 'corp' || !takesFromRd(code)) return 0;
  const sameCard = (board: GameState) => {
    const p = activePrompt(board);
    return p?.side === 'corp' && 'source' in p && p.source.cardCode === code;
  };
  return deckLevel(state, answer, 'keptAnswer', sameCard);
}

/**
 * X-04b safety net (rules 1.16.1: a cost not payable in full cannot be paid): an option can stay in `prompt.options` after
 * its `needs` can no longer be paid, and the engine refuses it ("Computer stuck"). Such an answer is replaced by the best
 * legal answer by the generic chain (scoredAnswer), or the first legal one if none scores. Legal answers are unchanged.
 */
function legalAnswer(state: GameState, side: SideCode, memory: RunnerMemory | undefined, at: ChainAt): GameAction {
  const chosen = answerAt(state, side, memory, at);
  const prompt = activePrompt(state);
  if (!prompt || chosen?.type !== 'RESOLVE_PROMPT' || legalOrUnknown(state, chosen, 'legal answer')) return chosen;
  const legal = scoredAnswer(state, side, prompt, memory, at);
  if (illegalAnswerStats.on) illegalAnswerStats[legal ? 'replaced' : 'noLegal']++;
  // No legal answer listed at all: today's answer stands (X-04c, counted as noLegal)
  return legal ?? chosen;
}

/** Answers the safety net replaced, and illegal answers it kept because no legal one was listed: counted only when a test turns it on. */
export const illegalAnswerStats = { on: false, replaced: 0, noLegal: 0 };

/**
 * isLegalAction, except that a throw other than an illegal action (a script bug) is noted as simulate notes it
 * (noteSwallowed) and reads as legal, so the net and the Manegarm filter keep today's answer there (X-04c).
 */
function legalOrUnknown(state: GameState, action: GameAction, where: string): boolean {
  try {
    return isLegalAction(state, action);
  } catch (e) {
    noteSwallowed(e, where);
    return true;
  }
}

/** The question of which of the abilities that triggered together resolves first (rules 9.2.8d) when it is up. */
export function orderQuestion(state: GameState): Extract<Prompt, { kind: 'effect_choice' }> | undefined {
  const p = activePrompt(state);
  return p?.kind === 'effect_choice' && p.source.step === ABILITY_ORDER_STEP ? p : undefined;
}

/**
 * F280: the sides whose order questions are priced. The pricing (answerBoard, the generic answer) is the same for either
 * side; the Runner's is not wired yet (its decision answers option 0 first, runner/core.ts; tracker row for R-D).
 */
const ordersPriced = (side: SideCode): boolean => side === 'corp' && !runnerFrame();

/**
 * F280: an order question the answering side prices (ordersPriced). Each order is played to where the abilities have
 * resolved (answerBoard) and priced there by the generic answer (the Corp's run term, then scoredAnswer), never by a
 * per-card block (the question carries its first card's code). A tie keeps option 0, the engine's order.
 */
function pricedOrder(state: GameState): boolean {
  const p = orderQuestion(state);
  return !!p && ordersPriced(p.side);
}

/**
 * X-05 (red team S7): an order question the side does not price (pricedOrder: the Runner's, and the Corp's in a Runner
 * frame) is answered with option 0, the engine's order, never scored or walked
 * (tests/abilityOrderGames.test.ts). Read first by answerAt, promptAnswers (so settledStand, runAnswer, the scored
 * fallback and runner/prompt.ts price only option 0), the Runner's decision (runner/core.ts) and the in-run walk's
 * answers (runner/inRun.ts rest). The Corp's order is not priced in the Runner's frames (pricing.ts runnerFrame), so every
 * Runner read of a Corp order question is option 0 here. The one exception: winNow and scoreNow search every legal answer, both
 * orders included, for a win or score this turn.
 */
export function abilityOrderAnswer(state: GameState): GameAction | undefined {
  const p = orderQuestion(state);
  if (!p || pricedOrder(state)) return undefined;
  return { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'effect_choice', optionId: p.options[0].id } };
}

/**
 * F280: the board an answer leads to, as the scorers price it (scoredAnswer, the run term). An answer to a priced order
 * question (pricedOrder) is played on with each side's own answers until no prompt waits (settled): the orders differ
 * only once the abilities have resolved (one step leaves a different card's question waiting: Anoetic Void's own, or
 * Manegarm Skunkworks' for the Runner). Every other answer: one step (simulate).
 */
function answerBoard(state: GameState, action: GameAction): GameState | null {
  return pricedOrder(state) ? settled(state, action, 'order') : simulate(state, action);
}

function answerAt(state: GameState, side: SideCode, memory: RunnerMemory | undefined, at: ChainAt): GameAction {
  const order = abilityOrderAnswer(state);
  if (order) return order;
  // An ice's rez cost paid with a forfeit (Biawak): the one price the Corp's counts read (rezPayment.ts forfeitTaken)
  const way = side === 'corp' ? corpPorts.rezCostAnswer(state) : undefined;
  if (way) return { type: 'RESOLVE_PROMPT', player: side, promptId: activePrompt(state)!.id, choice: { kind: 'effect_choice', optionId: way } };
  // The run under way first (follow-up 3): when it separates the answers, it decides, ahead of the per-card blocks; a tie
  // goes to today's answer (a block's or the fallback's; a priced order's is the fallback's alone)
  const run = side === 'corp' ? runAnswer(state, memory, at) : null;
  if (run?.length === 1) return run[0];
  const today = pricedOrder(state) ? scoredAnswer(state, side, activePrompt(state)!, memory, at) ?? promptAnswers(state, side)[0] : todayAnswer(state, side, memory, at);
  return run?.find(a => JSON.stringify(a) === JSON.stringify(today)) ?? run?.[0] ?? today;
}

/**
 * F117: the chained work under one answered prompt is a total, `left` scored answers shared by every chain
 * nested under it (each answer scored inside a chain counts 1), carried as an argument, never a module counter. Past it,
 * every answer of that prompt is scored at one step (`oneStep`), and a card one step leaves set aside is priced as held
 * (scoreAnswer): a bound on work never decides a pick between answers. `used`: what the prompt's chains scored.
 */
export interface ChainWork {
  left: number;
  used: number;
  readonly oneStep: boolean;
}
/** Where an answer is scored: the prompt's work, and how deep in its chain (0: the prompt itself). */
export interface ChainAt {
  readonly work: ChainWork;
  readonly depth: number;
}
/**
 * An approach toll's prompt (the engine's Manegarm Skunkworks flow, src/core/scripts/corpCards.ts manegarmFlow): each
 * option id that pays the toll, by the `unless` alternative it pays (HoldFacts.approach); any other id ('end') ends the
 * run. tests/approachFacts.test.ts pins that every card with an approach toll offers exactly these ids and 'end'.
 */
export const APPROACH_OPTIONS: Record<string, 'clicks' | 'credits'> = { clicks: 'clicks', pay: 'credits' };

/**
 * The budget of chained work per answered prompt (F117): a bound on work, not a value (as the settle's SETTLE_DEPTH).
 * Its size, 150, was counted (the scored answers per answered prompt): every real prompt fits (max 135), and 10 nested chains in rankings and playouts go past it
 * (Poétrï 8, Off the Books 2), each then scored at one step. An object so a measurement script can lift it; play never
 * writes it.
 */
export const CHAIN_BUDGET = { size: 150 };
class ChainBudgetOut extends Error {}
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sourceOf = (state: GameState) => {
  const p = activePrompt(state);
  return p && 'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : (p?.kind ?? '-');
};
/** Runs `fn` as the scoring of one answered prompt on `state`, with a new budget; past it, again at one step (counted). */
export function withChainWork<T>(state: GameState, fn: (at: ChainAt) => T): T {
  const work: ChainWork = { left: CHAIN_BUDGET.size, used: 0, oneStep: false };
  try {
    const out = fn({ work, depth: 0 });
    if (chainStats.on && work.used > 0 && chainStats.used.length < 1e6) chainStats.used.push(work.used);
    return out;
  } catch (e) {
    if (!(e instanceof ChainBudgetOut)) throw e;
    if (chainStats.on) bump(chainStats.capped, sourceOf(state));
    return fn({ work: { left: Infinity, used: 0, oneStep: true }, depth: 0 });
  }
}

/**
 * F117 D1 and D3: one answer's score, the one-answer scorer every site that scores an answer calls (the fallback below,
 * greedyCards, the run term's runPrice, the Runner's 'again' path). It follows the answer's chain (followChain), and
 * makes ONE answer frame: the caller's known set and every seen arrival of the chain still in the hand
 * (handValues.ts withKnownCards; none where the slot is null), around everything that prices the end board: evaluate,
 * the hand terms (scoreOutcome's arrivalTerms) and the caller's own terms (`finish`: freeRezSaving, rigMove, the bypass
 * skip). An own card still set aside at the chain's end (any stop) is priced as held, a seen arrival, if the side's answers or its waiting prompt's install data named it (F131: not all a search set aside). `finish` gets the score and the end board.
 */
export function scoreAnswer(
  state: GameState,
  prompt: Prompt,
  action: GameAction,
  after: GameState,
  side: SideCode,
  memory: RunnerMemory | undefined,
  at: ChainAt,
  finish?: (score: number, board: GameState) => number
): number {
  if (at.depth > 0) {
    at.work.used++;
    if (--at.work.left < 0) throw new ChainBudgetOut();
  }
  if (!pricing().known[side]) {
    // The null slot (the modelled other side): no frame, nothing added, today's hand term
    const board = followChain(prompt, state, action, after, side, memory, at, null).board;
    const score = scoreOutcome(state, board, side, memory);
    return finish ? finish(score, board) : score;
  }
  const chain = followChain(prompt, state, action, after, side, memory, at, arrivalHow(state, side, at.depth === 0));
  const waiting = activePrompt(chain.board), takes = waiting?.side === side ? new Set([...chain.named, ...answerNames(waiting, undefined)]) : chain.named;
  const kept = (chain.board.setAside ?? []).filter(c => takes.has(c.instanceId) && !(state.setAside ?? []).some(b => b.instanceId === c.instanceId) && cardDef(c).side_code === side);
  let board = chain.board;
  if (kept.length) {
    if (chainStats.on) bump(chainStats.aside, `${'source' in prompt ? prompt.source.cardCode : prompt.kind}:${chain.stop}`);
    const ids = new Set(kept.map(c => c.instanceId));
    board = withHand({ ...board, setAside: (board.setAside ?? []).filter(c => !ids.has(c.instanceId)) }, side, [...hand(board, side), ...kept]);
  }
  const frame = { first: after, named: chain.named };
  return withKnownCards(side, kept.length ? [...chain.seen, ...kept.map(c => c.instanceId)] : chain.seen, () => {
    const score = scoreOutcome(state, board, side, memory, frame);
    return finish ? finish(score, board) : score;
  });
}

/**
 * F117 departures, the chance ones: a card that left the side's own hand on the scored board that no answer of the side named,
 * and that is now in its discard pile or deck (net, meat, core or brain damage; an "at random" trash), left by chance.
 * arrivalTerms keeps base's term for them, the count and the half keep (the simulated board holds the very cards the
 * engine's RNG took, as base reads it: R-111, `RULE-HIDDEN-INFO`).
 */
function byChance(board: GameState, side: SideCode, named: ReadonlySet<string>, card: CardInstance): boolean {
  if (named.has(card.instanceId)) return false;
  const id = card.instanceId;
  const has = (cs: CardInstance[]) => cs.some(c => c.instanceId === id);
  return side === 'corp' ? has(board.corp.archives.faceUp) || has(board.corp.archives.faceDown) || has(board.corp.rd) : has(board.runner.heap) || has(board.runner.stack);
}

/** The answer of the per-card blocks and the fallback (answerPrompt before the run term). */
function todayAnswer(state: GameState, side: SideCode, memory: RunnerMemory | undefined, at: ChainAt): GameAction {
  const prompt = activePrompt(state)!;
  const base = { type: 'RESOLVE_PROMPT' as const, player: side, promptId: prompt.id };

  // A8, a learned-round debt (plan.runnerDebts.mulliganRule; off: the Runner's mulligan goes to the chain below)
  if (prompt.kind === 'mulligan' && (side === 'corp' || plan().runnerDebts.mulliganRule)) {
    return { ...base, choice: { kind: 'mulligan', mulligan: mulligan(state, prompt) } };
  }
  // A trace (10.8.6): Flip Switch's interrupt, the Corp's credits, the Runner's (traceAnswer)
  if (prompt.kind === 'effect_choice' && isTraceStep(prompt.source.step)) {
    return { ...base, choice: { kind: 'effect_choice', optionId: traceAnswer(state, side, prompt, memory) } };
  }
  // Psi Game (Liberation): a secret bid from a mixed strategy, never from the other side's bid
  if (prompt.kind === 'effect_choice' && isPsiStep(prompt.source.step)) {
    return { ...base, choice: { kind: 'effect_choice', optionId: psiBid(state, side, prompt.options.map(o => o.id)) } };
  }
  // Balanced Coverage: name the commonest non-agenda type left in R&D (the Corp knows its deck, not the order);
  // reveal it for the 2 credits (an agenda would never be named, so revealing tells the Runner little)
  if (side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '34050') {
    if (prompt.source.step === 'reveal') return { ...base, choice: { kind: 'effect_choice', optionId: 'yes' } };
    if (prompt.source.step === 'type') {
      const counts = new Map<string, number>();
      for (const c of state.corp.rd) {
        const t = cardDef(c).type_code;
        if (t !== 'agenda') counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { ...base, choice: { kind: 'effect_choice', optionId: best && prompt.options.some(o => o.id === best) ? best : 'no' } };
    }
  }
  // The Corp's turn-start draws (turnStartDraw: Cohort Guidance Program's mode, its 'trash' followed past the HQ pick to the
  // 2 credits and the draw by CardAI.chainUse) are the chain's; an answer that decks the Corp is keptAnswer's to refuse
  // Jeff's Archives rule: its 'trash' is offered only while HQ holds a card that is not an agenda, its 'flip' only while a
  // facedown card that is not an agenda can go faceup, and each pick (the HQ card, the Archives card) leaves the agendas
  // out while another card can go (the score prices a faceup agenda in Archives as a facedown one, not at the Runner's
  // odds of stealing it, until the board prices it); a flip only ties 'no' (keepsFacedown)
  const draws = side === 'corp' && prompt.kind === 'effect_choice' ? turnStartDraw(prompt) : undefined;
  if (draws) {
    const agendasOnly = (cards: CardInstance[]) => cards.every(c => cardDef(c).type_code === 'agenda');
    const barred = new Set([...(agendasOnly(state.corp.hq) ? [draws.option] : []), ...(agendasOnly(state.corp.archives.faceDown) ? ['flip'] : [])]);
    return scoredAnswer(state, side, prompt, memory, at, a => !barred.has(optionOf(a) ?? '')) ?? { ...base, choice: { kind: 'effect_choice', optionId: 'no' } };
  }
  if (side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === COHORT && (prompt.source.step === 'flip' || prompt.source.step === 'hq')) {
    const agenda = (id: string) => { const c = findCardAnywhere(state, id); return !!c && cardDef(c).type_code === 'agenda'; };
    const keep = prompt.candidateIds.some(id => !agenda(id));
    return scoredAnswer(state, side, prompt, memory, at, a => !keep || ![...answerNames(prompt, a)].some(agenda)) ?? promptAnswers(state, side)[0];
  }
  // Synapse Global's pick: the chain's, with the agendas left out before scoring. The reveal's price is
  // hidden information the score cannot see (L-48, Blind: the Runner knowing an installed agenda's identity and server). The server step that follows is the chain's too.
  if (side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === SYNAPSE && prompt.source.step === 'pick') {
    const agenda = (a: GameAction) => [...answerNames(prompt, a)].some(id => { const c = findCardAnywhere(state, id); return !!c && cardDef(c).type_code === 'agenda'; });
    return scoredAnswer(state, side, prompt, memory, at, a => !agenda(a)) ?? { ...base, choice: { kind: 'effect_cards', cardInstanceIds: [] } };
  }
  // The breach order is the chain's (each order priced on the honest view, facedown cards read as the
  // deal's; a tie keeps the list's first, the root's card)
  // Either side's discard is the chain's (each answer priced, its hand terms)

  // A run event's server (reader 1: the best alone, through runnerPorts). The run is
  // not begun yet, so the walk plans it and takes the run's own click (walkView.ts gatherRun), but the click of this run
  // was the play's or the ability's, already spent (rule 1.16.7; only the basic action's run costs a click, 5.2.7f): asked with that click
  // given back, as the ranking asks the row (runnerAI.ts paidBoard), so the server answered is the server ranked
  const servers = side === 'runner' ? serverOptions(state, prompt) : null;
  if (servers && prompt.kind === 'effect_choice') {
    const board = state.activeRun ? state : { ...state, runner: { ...state.runner, clicks: state.runner.clicks + 1 } };
    const best = runnerPorts.bestServer(board, servers, id => ({ ...runEventOptions(prompt.source.cardCode, state, id), memory }));
    return { ...base, choice: { kind: 'effect_choice', optionId: best.server ?? servers[0] } };
  }

  // A breachAccess card's prompt (Devadatta Drone) on the walk's price (runs.ts breachAccesses): "use"
  // iff one more access of the breached server (runs.ts breachedServer) beats the counter it spends (7.3.5b)
  const access = side === 'runner' && prompt.kind === 'effect_choice' && state.activeRun && 'source' in prompt ? breachAccessOf(prompt.source.cardCode) : undefined;
  const breached = state.activeRun ? breachedServer(state.activeRun) : undefined;
  const drone = access && access.server === breached && 'source' in prompt ? findCardAnywhere(state, prompt.source.instanceId) : undefined;
  if (access && drone && breached && prompt.kind === 'effect_choice' && ['use', 'no'].every(id => prompt.options.some(o => o.id === id))) {
    return { ...base, choice: { kind: 'effect_choice', optionId: extraAccessWorth(state, breached, memory) > counterWorth(state, drone, access.counter) ? 'use' : 'no' } };
  }
  // The Runner's per-card answers: each Runner card's entry (src/ai/cards, `promptAnswer`), read here in the chain's
  // order; an entry with no answer leaves the prompt to the rest of the chain. A prompt in a run before its breach is the
  // walk's (runner/inRun.ts walkPromptStep, or the chain below with each answer priced by the walk's term, scoreOutcome)
  if ('source' in prompt) {
    const own = CARDS[prompt.source.cardCode]?.promptAnswer?.({ state, side, prompt, memory });
    if (own) return { ...base, choice: own };
  }

  // The Holo Man: it goes where its 3 counters do most, the server with the agenda they bring closest to scored
  // (one they finish counts its points), and stays put when no server has one (the board score has no sense of it)
  if (side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '34120' && prompt.source.step === 'move') {
    const holo = findCardAnywhere(state, prompt.source.instanceId);
    const here = holo ? Object.values(state.corp.servers).find(v => v.root.some(c => c.instanceId === holo.instanceId))?.id : undefined;
    const pull = (serverId: string) =>
      Math.max(
        0,
        ...(state.corp.servers[serverId]?.root ?? [])
          .filter(c => cardDef(c).type_code === 'agenda')
          .map(c => {
            const cost = advancementRequirement(state, c);
            const points = cardDef(c).agenda_points ?? 1;
            return c.advancementCounters + 3 >= cost ? points : (0.5 * points * (c.advancementCounters + 3)) / cost;
          })
      );
    let best = { id: 'no', pull: here ? pull(here) : 0 };
    for (const o of prompt.options) if (o.id !== 'no' && pull(o.id) > best.pull) best = { id: o.id, pull: pull(o.id) };
    return { ...base, choice: { kind: 'effect_choice', optionId: best.id } };
  }

  // Méliès U: the secret side is the central the Runner is likeliest to run first (its share of runs), varied by turn so it can't be read
  if (side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '36036' && prompt.source.step === 'set') {
    return { ...base, choice: { kind: 'effect_choice', optionId: meliesSide(state) } };
  }

  // Peer Review: keep the best agenda hidden (the Runner already knows the other cards it might
  // hide); with no unknown agenda, the card the Corp most wants to keep. The board score can't
  // see hidden information, so trying each answer would not tell them apart. Known = surely still there (certainHandCards,
  // departures counted; I83): a card seen before an unseen departure that could have been it is not known.
  if (side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === PEER_REVIEW && prompt.source.step === 'hide') {
    const known = new Set(certainHandCards(state, 'corp').map(c => c.instanceId));
    const cards = prompt.candidateIds.map(id => state.corp.hq.find(c => c.instanceId === id)!).filter(Boolean);
    const unknown = cards.filter(c => !known.has(c.instanceId));
    const pool = unknown.length > 0 ? unknown : cards;
    const pick = [...pool].sort((a, b) => agendaFirst(state, b) - agendaFirst(state, a))[0]?.instanceId ?? prompt.candidateIds[0];
    return { ...base, choice: { kind: 'effect_cards', cardInstanceIds: [pick] } };
  }

  // IP Enforcement: simulating stops before the agenda leaves the score area, so the try-each
  // search only sees the tags it costs. Take back the most points, then the quickest to re-score.
  if (side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '35066' && prompt.source.step === 'agenda') {
    const worth = (id: string) => {
      const def = cardDef(state.runner.scoreArea.find(a => a.instanceId === id)!);
      return (def.agenda_points ?? 0) * 10 - (def.advancement_cost ?? 0);
    };
    const best = [...prompt.options].sort((a, b) => worth(b.id) - worth(a.id))[0];
    return { ...base, choice: { kind: 'effect_choice', optionId: best.id } };
  }

  // AU Co.: the power counters do nothing else, so 2 cards now beat 2 cards later. (Scored as an outcome
  // the cards drawn count for nothing: cards from R&D stay hidden.) A look that decks the Corp is keptAnswer's to refuse
  if (side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '35046' && prompt.source.step === 'use') {
    return { ...base, choice: { kind: 'effect_choice', optionId: 'use' } };
  }

  // Sabotage (rules 10.12): the Corp's own pick of HQ cards, the rest off the top of R&D
  if (side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.step === 'sabotage') {
    return { ...base, choice: { kind: 'effect_cards', cardInstanceIds: sabotagePick(state, prompt.candidateIds, Number(prompt.source.data?.x ?? prompt.max), prompt.min, prompt.max) } };
  }

  // Deck-aware AI: PT Untaian's paid advancement goes where it does the most (untaianPick), covering for a placed trap
  // counter's worth (placedCounterWorth), which the board value does not hold
  if (side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === '35047') {
    return { ...base, choice: { kind: 'effect_cards', cardInstanceIds: untaianPick(state, prompt.candidateIds) } };
  }

  // Shuffling the Corp's own Archives cards into R&D (Jeff's rule): the board score cannot tell which card
  // comes back, so none is scored; the ability is paid for, so up to max, agendas first (most points), then by keep
  if (side === 'corp' && prompt.kind === 'effect_cards' && shufflesArchivesIntoRD(state, prompt)) {
    const cards = prompt.candidateIds.map(id => findCardAnywhere(state, id)!).sort((a, b) => agendaFirst(state, b) - agendaFirst(state, a));
    return { ...base, choice: { kind: 'effect_cards', cardInstanceIds: cards.slice(0, prompt.max).map(c => c.instanceId) } };
  }

  // Two or more cards beyond the minimum (Spin Doctor's up to 2 tried every subset): build the answer one card at a time
  if (prompt.kind === 'effect_cards' && prompt.max - prompt.min >= 2 && prompt.candidateIds.length > 4) {
    return greedyCards(state, side, prompt, base, memory, at);
  }

  // A discard with more answers than the chain prices (10 cards down to 5 has 252): build it one card at a time, either
  // side's. Under the cap every answer is priced, below.
  if (prompt.kind === 'discard' && choose(hand(state, side).length, prompt.count) > ANSWER_CAP) {
    return greedyDiscard(state, side, prompt, base, memory, at);
  }

  // R-188, R-153: the Runner's trash at an access (no alternatives) and its additional cost to steal are
  // answered by the owners the walk prices them with (runs.ts accessAnswer), on the access board's purse, not the margin
  if (side === 'runner') {
    const access = accessAnswer(state, s => runnerPorts.accessPurse(s), memory);
    if (access) return { ...base, choice: access };
  }

  // Everything else: try each answer and keep the best outcome. A Corp pick of cards keeps Jeff's Archives rule
  // (archivesRuleAnswers)
  const kept = side === 'corp' ? archivesRuleAnswers(state) : undefined;
  if (kept) return scoredAnswer(state, side, prompt, memory, at, a => kept.has(JSON.stringify(a))) ?? promptAnswers(state, side)[0];
  return scoredAnswer(state, side, prompt, memory, at) ?? promptAnswers(state, side)[0];
}

/**
 * Jeff's Archives rule ("never discard an agenda while a non-agenda is available", rez rules memo): the Corp's answers to
 * a pick of cards that lists an agenda in HQ (Hansei Review's, Plutus's, the discard to hand size, 5.6.3a) that send no more agendas to Archives than the
 * fewest any answer sends, as answer keys (JSON); undefined for any other prompt. A stopgap until the board value prices
 * an archived agenda as the Runner reads it (archivedAgendasValue); read by the generic answer. Cohort Guidance's and the sabotage picks keep their own filters.
 */
export function archivesRuleAnswers(state: GameState): Set<string> | undefined {
  const prompt = activePrompt(state);
  if (prompt?.side !== 'corp' || (prompt.kind !== 'effect_cards' && prompt.kind !== 'discard')) return undefined;
  const listed = prompt.kind === 'discard' ? state.corp.hq.map(c => c.instanceId) : prompt.candidateIds;
  if (!listed.some(id => state.corp.hq.some(c => c.instanceId === id && cardDef(c).type_code === 'agenda'))) return undefined;
  const archived = promptAnswers(state, 'corp').map(a => {
    const after = simulate(state, a);
    return { key: JSON.stringify(a), n: after ? [...after.corp.archives.faceUp, ...after.corp.archives.faceDown].filter(c => cardDef(c).type_code === 'agenda').length : Infinity };
  });
  const fewest = Math.min(...archived.map(x => x.n));
  return new Set(archived.filter(x => x.n <= fewest).map(x => x.key));
}

/**
 * The generic answer: try each legal answer (promptAnswers) and keep the best outcome; the first legal answer when none
 * scores (every simulation refused); undefined when the prompt has no legal answer at all.
 */
function scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, at: ChainAt, allowed?: (a: GameAction) => boolean): GameAction | undefined {
  const options = allowed ? promptAnswers(state, side).filter(allowed) : promptAnswers(state, side);
  let best: GameAction | undefined = options[0];
  let bestScore = -Infinity;
  const simulated = side === 'corp' ? runAfters.get(state) : undefined;
  // F171a: a Corp run stopper's answer at runLoss 0 is scored on its paid board (stopperPaidScore)
  const stopper = side === 'corp' && at.depth === 0 && 'source' in prompt && !!CARDS[prompt.source.cardCode]?.stopper && !orderQuestion(state);
  /** One answer's score; NaN when the engine refuses it. */
  const scoreOf = (action: GameAction): number => {
    const after = simulated?.get(JSON.stringify(action)) ?? answerBoard(state, action);
    if (!after) return NaN;
    const paid = stopper ? stopperPaidScore(state, prompt, after, memory, at) : undefined;
    return (
      paid ??
      scoreAnswer(state, prompt, action, after, side, memory, at, s => {
        if (side === 'corp') s += freeRezSaving(state, after);
        return s;
      })
    );
  };
  // R-272b: in look-ahead, a Runner install pick scores each distinct play once (installPlays); the real answer and
  // every root ranking (not frozen) score every answer
  const plays = pricing().frozen ? installPlays(state, side, prompt, options) : null;
  if (plays && installPlayStats.on) {
    installPlayStats.asks++;
    installPlayStats.folded += plays.copyOf.size;
  }
  const scores = new Map<number, number>();
  const scored = (i: number): number => {
    let score = scores.get(i);
    if (score === undefined) scores.set(i, (score = scoreOf(options[i])));
    return score;
  };
  // A pick with trash answers inside a Corp decision (its imagined Runner turns): stage 1, then the plays of the card
  // stage 1 scores best (installStages). The Runner's own look-ahead scores every distinct play (R-D ruling (c) after
  // the keep test). The decision's side is in the context keys through the anchor (frameKeys).
  const stages = plays && pricing().rootSide === 'corp' ? installStages(state, options, plays, scored) : null;
  if (stages) {
    if (installPlayStats.on) installPlayStats.staged += plays!.unique.length - stages.length;
    if (frameChecks.on && stages.some(i => !plays!.unique.includes(i))) throw new Error('R-272b: a staged answer is not one of the distinct plays');
  }
  for (const i of stages ?? (plays ? plays.unique : options.keys())) {
    const action = options[i];
    const score = scored(i);
    if (Number.isNaN(score)) continue;
    if (score > bestScore || (score === bestScore && (deckTie(state, action, best) || keepsDividend(prompt, action) || keepsFacedown(prompt, action, best) || iceServerTie(state, prompt, action, best)))) {
      bestScore = score;
      best = action;
    }
  }
  // The on-hit audit (tests and fuzzer, frameChecks): every collapsed copy scores as the play it was folded into, up
  // to float rounding (sums over the stack run in its order, so alike copies in other places can differ in the last bits)
  if (plays && frameChecks.on) {
    plays.copyOf.forEach((kept, i) => {
      const [mine, theirs] = [scoreOf(options[i]), scored(kept)];
      if (!(Math.abs(mine - theirs) <= 1e-9 * Math.max(1, Math.abs(theirs)) || (Number.isNaN(mine) && Number.isNaN(theirs)))) {
        throw new Error(`R-272b: install answer ${JSON.stringify(options[i])} scores ${mine}, the play it was folded into ${theirs}`);
      }
    });
  }
  return best;
}

/**
 * R-272b, the distinct plays of a Runner install pick (an effect_cards prompt whose source data says install: Muse,
 * Prognostic Q-Loop, Simulchip, Gachapon...): two answers are one play when they name the same programs to trash
 * first (by instance: installed copies differ in counters and hosted cards) and cards alike in content from the same
 * deck zone (stack or heap; the content is the whole card but its instance id). Copies in the grip, hosted on a card or
 * set aside stay apart (a grip copy can differ in what the hand's pricing knows of it). Folding is exact: the scorer
 * reads no stack order (RULE-HIDDEN-INFO) and the copies are alike, so a copy scores as its play (the on-hit audit in
 * scoredAnswer checks it). `unique`: the first answer of each play, in the list's order (so ties keep today's pick);
 * `copyOf`: each folded answer's index, to the index of the answer it was folded into; `card` and `trash`: each
 * answer's card part and trash part of its play key ('' for none). Null for any other prompt.
 */
export function installPlays(state: GameState, side: SideCode, prompt: Prompt, options: GameAction[]): { unique: number[]; copyOf: Map<number, number>; card: string[]; trash: string[] } | null {
  if (side !== 'runner' || prompt.kind !== 'effect_cards' || !prompt.source.data?.install) return null;
  const { stack, heap } = state.runner;
  const cardKey = (id: string): string => {
    const zone = stack.some(c => c.instanceId === id) ? stack : heap.some(c => c.instanceId === id) ? heap : null;
    const card = zone?.find(c => c.instanceId === id);
    return card ? `${zone === stack ? 'stack' : 'heap'}:${JSON.stringify({ ...card, instanceId: undefined })}` : id;
  };
  const parts = options.map(a =>
    a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards'
      ? { card: a.choice.cardInstanceIds.map(cardKey).sort().join('|'), trash: [...(a.choice.trashFirst ?? [])].sort().join(',') }
      : { card: JSON.stringify(a), trash: '' }
  );
  const first = new Map<string, number>();
  const unique: number[] = [];
  const copyOf = new Map<number, number>();
  parts.forEach(({ card, trash }, i) => {
    const key = `${card}#${trash}`;
    const kept = first.get(key);
    if (kept === undefined) {
      first.set(key, i);
      unique.push(i);
    } else copyOf.set(i, kept);
  });
  return { unique, copyOf, card: parts.map(p => p.card), trash: parts.map(p => p.trash) };
}

/**
 * R-272b, a look-ahead install pick with trash answers (Muse with the memory full) inside a Corp decision (the Corp's
 * imagined Runner turns; the Runner's own look-ahead keeps every distinct play) in two stages, R-D's ruling (a)
 * (runner-rework/r272b/ruling-step0.md): stage 1 scores in full, among the distinct plays, every decline, for each card
 * the play whose trash the filter (installFilter) rates best, and for each trash set the card the filter rates best;
 * stage 2 adds every play of the card whose stage 1 play scored best. The answer is the best full score among them
 * (scoredAnswer, in the list's order). The filter only chooses which plays are scored, never a score. Null (every
 * play scored) when no play trashes first. Step 0 (r272b/step0.md, 12 deals): the full pick in the set 99.6% of the
 * time, a miss 0.76 credits on average.
 */
function installStages(state: GameState, options: GameAction[], plays: NonNullable<ReturnType<typeof installPlays>>, scored: (i: number) => number): number[] | null {
  if (!plays.unique.some(i => plays.trash[i])) return null;
  const rated = new Map(plays.unique.map(i => [i, installFilter(state, options[i])]));
  const best = (list: number[]) => list.reduce((b, i) => (rated.get(i)! > rated.get(b)! ? i : b));
  const byCard = new Map<string, number[]>();
  const byTrash = new Map<string, number[]>();
  const stage1 = new Set<number>();
  for (const i of plays.unique) {
    if (!plays.card[i]) {
      stage1.add(i);
      continue;
    }
    byCard.set(plays.card[i], [...(byCard.get(plays.card[i]) ?? []), i]);
    byTrash.set(plays.trash[i], [...(byTrash.get(plays.trash[i]) ?? []), i]);
  }
  for (const list of [...byCard.values(), ...byTrash.values()]) stage1.add(best(list));
  let top: { card: string; score: number } | null = null;
  for (const i of [...stage1].sort((a, b) => a - b)) {
    const score = scored(i);
    if (plays.card[i] && !Number.isNaN(score) && (!top || score > top.score)) top = { card: plays.card[i], score };
  }
  for (const i of top ? byCard.get(top.card)! : []) stage1.add(i);
  return [...stage1].sort((a, b) => a - b);
}

/**
 * R-272b's FILTER of a Runner install answer, never a worth (R-D ruling (d)): it only chooses which look-ahead plays the
 * full scorer sees (installStages). What the board gains by the played-worth owner (handValues.ts playedWorth): the
 * card on the board with the trashed programs gone, with the click playedWorth charges given back (an effect's install
 * takes none), less each trashed program's playedWorth on the board without it with its printed cost and that click
 * given back (what it adds). No other reader may use it as a price (docs/ai-priced-quantities.md, V3's readers).
 */
function installFilter(state: GameState, action: GameAction): number {
  if (action.type !== 'RESOLVE_PROMPT' || action.choice.kind !== 'effect_cards') return 0;
  const card = action.choice.cardInstanceIds[0] ? findCardAnywhere(state, action.choice.cardInstanceIds[0]) : undefined;
  if (!card) return 0;
  const click = P(K.click);
  // The board with these programs gone (cards hosted on them with them) and the installed card out of its zone (a card
  // still in the stack would be priced inside the deck's average it feeds: a value loop)
  const without = (gone: string[], moving?: string): GameState => {
    const g = new Set(gone);
    const r = state.runner;
    const out = (cs: CardInstance[]) => (moving ? cs.filter(c => c.instanceId !== moving) : cs);
    return {
      ...state,
      runner: { ...r, grip: out(r.grip), stack: out(r.stack), heap: out(r.heap), rig: { ...r.rig, programs: r.rig.programs.filter(c => !g.has(c.instanceId) && !(c.hostedOnId && g.has(c.hostedOnId))) } },
    };
  };
  const trash = action.choice.trashFirst ?? [];
  const lost = trash.reduce((n, id) => {
    const program = state.runner.rig.programs.find(c => c.instanceId === id);
    return program ? n + playedWorth(without([id]), program) + (cardDef(program).cost ?? 0) + click : n;
  }, 0);
  return playedWorth(without(trash, card.instanceId), card) + click - lost;
}

/**
 * A Dividends agenda's counter is spent only when its use is worth more than keeping it: on a tie (a target worth
 * nothing now) the counter is kept, since a target installed on a later turn is not priced (Dividends brief rev 1).
 */
const keepsDividend = (prompt: Prompt, action: GameAction): boolean =>
  'source' in prompt && dividendsOf(prompt.source.cardCode) > 0 && action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' && action.choice.optionId === 'no';

/**
 * Cohort Guidance Program's 'no' wins a tie with its 'flip': a card turned faceup is never turned back, and a flip worth
 * nothing more than 'no' (no counter that the score sees) only shows the Runner a card.
 */
const keepsFacedown = (prompt: Prompt, action: GameAction, best: GameAction | undefined): boolean =>
  'source' in prompt && prompt.source.cardCode === COHORT && prompt.source.step === 'mode' && optionOf(action) === 'no' && !!best && optionOf(best) === 'flip';

/**
 * A tie rule: on an exact tie between the servers of an ice install prompt (source.data.install), a central wins over a
 * new remote (ice alone in a new remote protects nothing), and HQ and R&D go in the ice fallback's order
 * (corpPorts.centralOrder, iceFit.ts thinnestCentrals). Every other server keeps the list's order.
 */
function iceServerTie(state: GameState, prompt: Prompt, action: GameAction, best: GameAction | undefined): boolean {
  if (!best || prompt.side !== 'corp' || prompt.kind !== 'effect_choice' || !prompt.source.data?.install) return false;
  const id = prompt.source.data.cardId;
  const card = typeof id === 'string' ? findCardAnywhere(state, id) : undefined;
  if (!card || cardDef(card).type_code !== 'ice') return false;
  const centrals = corpPorts.centralOrder(state, card);
  const rank = (o: string | undefined) => (o === 'new' ? centrals.length : o ? centrals.indexOf(o) : -1);
  const [mine, theirs] = [rank(optionOf(action)), rank(optionOf(best))];
  return mine >= 0 && theirs >= 0 && mine < theirs;
}

const optionOf = (a: GameAction): string | undefined => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined;

/**
 * F117 bar 7: a tie between two answers that each name a card of a deck (a search's candidates, listed in the deck's
 * order: a guess in a dealt view) goes to the one whose named codes sort first, not to the list's order. Answers naming
 * the same codes stay in the prompt's order (either is the same play); every other tie keeps the list's order, as today.
 */
function deckTie(state: GameState, action: GameAction, best: GameAction): boolean {
  const deck = new Set([...state.corp.rd, ...state.runner.stack].map(c => c.instanceId));
  const key = (a: GameAction) => {
    const ids = [...answerNames(undefined, a)];
    return ids.some(id => deck.has(id)) ? ids.map(id => findCardAnywhere(state, id)?.cardCode ?? id).sort().join(',') : null;
  };
  const [k, b] = [key(action), key(best)];
  return k !== null && b !== null && k < b;
}

/**
 * Méliès U's secret side, picked in proportion to the share of runs each
 * central gets in self-play (PACE), from a hash of the game and turn: a
 * fixed pick would let a human read it.
 */
/**
 * Psi Game bid (rules 10.14): neither side may see the
 * other's bid, so the AI mixes. The Corp wants the bids to differ and the
 * Runner wants them to match; with both paying their bid, cheap bids come up
 * more often (0: 45%, 1: 35%, 2: 20%), spread by the game, turn and side so
 * a human can't read it, and never more than the side can pay.
 */

/**
 * A trace's answer (10.8.6): the Runner's Flip Switch interrupt (its base strength to 0, 10.8.6b), the Corp's credits
 * (10.8.6c, spent openly first), the Runner's (10.8.6d). Few answers make sense, each played to the trace's end with the
 * other side's later answers its own (traceEnd): the Runner spends 0 or the least that beats the trace (10.8.6e: it fails
 * at a link strength equal to the trace strength); the Corp 0 or the least the Runner cannot beat with all it holds. Each
 * side keeps the answer whose end it prices best, the first on a tie: the Runner by scoreOutcome (its run term reads the
 * trace's run flag), the Corp by the let-in owner during a run (corpPorts.letIn: a trace that stops steals and trashes),
 * else its board.
 */
function traceAnswer(state: GameState, side: SideCode, prompt: Extract<Prompt, { kind: 'effect_choice' }>, memory: RunnerMemory | undefined): string {
  const ids = prompt.options.map(o => o.id);
  const data = prompt.source.data ?? {};
  const link = linkValue(state);
  const tried = prompt.source.step.startsWith(TRACE_FLIP_STEP)
    ? ['no', ...ids.filter(id => id !== 'no')]
    : side === 'corp'
      ? ['0', String(Math.max(0, link + availableCredits(state, 'runner') + 1 - Number(data.traceBase ?? 0)))]
      : ['0', String(Math.max(0, Number(data.traceCorp ?? 0) - link))];
  const candidates = [...new Set(tried)].filter(id => ids.includes(id));
  if (candidates.length <= 1) return candidates[0] ?? ids[0];
  let best = candidates[0];
  let bestValue = -Infinity;
  for (const id of candidates) {
    const end = traceEnd(simulate(state, { type: 'RESOLVE_PROMPT', player: side, promptId: prompt.id, choice: { kind: 'effect_choice', optionId: id } }), memory);
    if (!end) continue;
    const value = side === 'runner' ? scoreOutcome(state, end, 'runner', memory) : ((end.activeRun ? corpPorts.letIn(end) : undefined) ?? evaluate(end, 'corp'));
    if (value > bestValue) {
      bestValue = value;
      best = id;
    }
  }
  return best;
}

/** The board once the trace under way has resolved: its later trace prompts answered by each side's own rule (at most 3). */
function traceEnd(after: GameState | null, memory: RunnerMemory | undefined): GameState | null {
  for (let i = 0; after && i < 3; i++) {
    const next = activePrompt(after);
    if (!next || next.kind !== 'effect_choice' || !isTraceStep(next.source.step)) break;
    after = simulate(after, answerPrompt(after, next.side, next.side === 'runner' ? memory : undefined));
  }
  return after;
}

export function psiBid(state: GameState, side: SideCode, options: string[]): string {
  const weights: [string, number][] = (
    [['0', 0.45], ['1', 0.35], ['2', 0.2]] as [string, number][]
  ).filter(([id]) => options.includes(id));
  if (weights.length === 0) return options[0];
  const total = weights.reduce((n, [, w]) => n + w, 0);
  let h = 2166136261;
  for (const ch of `${state.id}:${state.turnNumber}:${side}:${state.log.length}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let roll = (((h >>> 0) % 10000) / 10000) * total;
  for (const [id, w] of weights) {
    if (roll < w) return id;
    roll -= w;
  }
  return weights[0][0];
}

export function meliesSide(state: GameState): 'hq' | 'rd' | 'archives' {
  const shares: ['hq' | 'rd' | 'archives', number][] = [['hq', PACE.hqShare], ['rd', PACE.rdShare], ['archives', PACE.archivesShare]];
  const total = shares.reduce((n, [, w]) => n + w, 0);
  let h = 2166136261;
  for (const ch of `${state.id}:${state.turnNumber}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let roll = ((h >>> 0) % 10000) / 10000 * total;
  for (const [id, w] of shares) {
    if (roll < w) return id;
    roll -= w;
  }
  return 'hq';
}

/**
 * PT Untaian: 1 credit for an advancement counter on an unrezzed card. An
 * agenda behind ice gets closer to scoring, a trap hits harder (Urtica
 * Cipher) or reads as an agenda; nothing worth it, or no spare credit: skip.
 */
/**
 * The Corp's sabotage answer: never takes R&D below the Corp's floor, counted after its next draw, while HQ can cover
 * (valueModel.ts corpDecksOut: a mandatory draw from an empty R&D loses the game, rule 1.7.2c); beyond that, cheapest
 * first: an HQ card
 * (heldWorth) goes before an unknown R&D card (the deck's card rate) only when it is worth less, and an agenda only when the
 * floor needs it (Jeff's Archives rule).
 */
export function sabotagePick(state: GameState, candidateIds: string[], x: number, min: number, max: number): string[] {
  // The fewest HQ cards that keep R&D above the Corp's floor (corpDecksOut) after its next draw too, where HQ can cover:
  // R&D 1 after a sabotage leaves the Corp one turn before it loses at the draw after (rule 1.7.2c)
  const rd = state.corp.rd.length;
  let must = Math.max(min, 0);
  while (must < max && corpDecksOut(state, rd - (x - must) - 1)) must++;
  const deckCard = cardRate(state, 'corp', 'now');
  // Jeff's Archives rule: an agenda never goes to Archives while another card can: agendas only to meet the floor's
  // count, after every non-agenda
  const hq = candidateIds
    .map(id => state.corp.hq.find(c => c.instanceId === id))
    .filter((c): c is CardInstance => !!c)
    .map(c => ({ id: c.instanceId, agenda: cardDef(c).type_code === 'agenda', worth: heldWorth(state, c, 'corp') }))
    .sort((a, b) => Number(a.agenda) - Number(b.agenda) || a.worth - b.worth);
  const picked = hq.slice(0, must);
  for (const c of hq.slice(must)) if (picked.length < max && !c.agenda && c.worth < deckCard) picked.push(c);
  return picked.map(c => c.id);
}

export function untaianPick(state: GameState, candidateIds: string[]): string[] {
  if (state.corp.credits < 2) return [];
  let best: { id: string; value: number } | null = null;
  for (const server of Object.values(state.corp.servers)) {
    for (const card of [...server.root, ...server.ice]) {
      if (!candidateIds.includes(card.instanceId)) continue;
      const def = cardDef(card);
      // What the counter adds on this card (placedCounterWorth; ice: its owner's step). In the Runner's frames (pricing.ts
      // runnerFrame) ice by card code, as the frozen Runner reads it
      const value =
        def.type_code !== 'ice' || !runnerFrame() ? placedCounterWorth(state, card) : card.cardCode === '30063' || card.cardCode === '35076' ? 0.5 : 0.3;
      if (!best || value > best.value) best = { id: card.instanceId, value };
    }
  }
  return best && best.value >= 1 ? [best.id] : [];
}

/**
 * An answer that opens the same card's next choice (AU Co.: which card to trash; Poétrï and
 * Synapse Global: which server) is judged after the AI answers that too, so the first step of a
 * good ability doesn't look like a loss on its own.
 * An identity's prompts follow any next prompt of the same instance (following every card's chain would make AI games
 * about 4x slower). F117, the narrow test: any other card's prompt is followed when the next prompt is for the
 * same side, of the same source instance, and its source data names a card the answer named (`data.cardId`: Eminent
 * Domain's and Mutual Favor's install of the card they found, Muse's host step). Up to 3 follow-ups, each answered
 * inside the chain's work (ChainAt) and in a frame with the seen arrivals so far (`how`; null: the null slot, none
 * kept). The seen set is cut to the cards still in the hand at each step (the stale rule for the chain's own marks).
 * `stop`: why the chain ended (for the set-aside count): 'other' a prompt of another source or side waits (a cut),
 * 'none' no prompt, 'depth' the limit, 'one' one step (past the budget), 'end' the next prompt names no answered card.
 */
/** A card whose yes/no "use" followChain follows into its own next question (Dividends agendas; CardAI.chainUse: Gaslight). */
const followsUse = (code: string): boolean => dividendsOf(code) > 0 || !!CARDS[code]?.chainUse;

/** The Corp's optional turn-start draws the chain answers: the option that draws (Cohort Guidance Program's 'trash'). */
function turnStartDraw(prompt: Extract<Prompt, { kind: 'effect_choice' }>): { option: string } | undefined {
  if (prompt.source.cardCode === COHORT && prompt.source.step === 'mode') return { option: 'trash' };
  return undefined;
}

function followChain(
  prompt: Prompt,
  before: GameState,
  action: GameAction,
  after: GameState,
  side: SideCode,
  memory: RunnerMemory | undefined,
  at: ChainAt,
  how: ArrivalHow | null
): { board: GameState; seen: string[]; named: Set<string>; stop: 'other' | 'none' | 'depth' | 'one' | 'end' } {
  let seen = how ? seenArrivals(before, action, after, side, how) : [];
  // The cards the side's own answers named, the first and each followed step's (byChance: a departure no answer named is chance; scoreAnswer's set-aside cards it can take)
  const named = answerNames(prompt, action);
  const out = (board: GameState, stop: 'other' | 'none' | 'depth' | 'one' | 'end') => ({ board, seen, named, stop });
  if (at.work.oneStep) return out(after, 'one');
  const identity = 'source' in prompt && getCardDefinition(prompt.source.cardCode).type_code === 'identity';
  // Followed from the card's own question only (its yes/no or mode, an effect_choice): a pick inside it (Cohort Guidance's
  // Archives card to flip) is scored by the narrow test, and the question's loop still follows that pick's next prompt
  const uses = 'source' in prompt && prompt.kind === 'effect_choice' && followsUse(prompt.source.cardCode);
  if (!('source' in prompt)) return out(after, 'end');
  let state = after;
  let last = action;
  for (let depth = 0; depth < 3; depth++) {
    const next = activePrompt(state);
    if (!next) return out(state, 'none');
    if (next.side !== side || !('source' in next) || next.source.instanceId !== prompt.source.instanceId) return out(state, 'other');
    if (!identity) {
      const id = next.source.data?.cardId;
      // A Dividends agenda's "use" (or a chainUse card's, Gaslight's) names no card but opens its own next question:
      // followed, so "use" is judged after that answer, on the same footing as "no" (the turn passed). The general yes/no
      // case is tracker F210
      if (!uses && (typeof id !== 'string' || !answerNames(undefined, last).has(id))) return out(state, 'end');
      if (chainStats.on) bump(chainStats.widened, `${prompt.source.cardCode}:${next.source.step ?? ''}:${at.depth + depth + 1}`);
      if (chainStats.on && at.depth === 0 && depth === 0 && side === 'runner' && !pricing().frozen && pricing().anchor?.root === before) chainStats.rootRunner++;
    }
    const inner: ChainAt = { work: at.work, depth: at.depth + depth + 1 };
    const answer = withKnownCards(side, seen, () => answerPrompt(state, side, memory, inner));
    const resolved = simulate(state, answer);
    if (!resolved) return out(state, 'end');
    for (const id of answerNames(next, answer)) named.add(id);
    if (how) {
      const inHand = new Set(hand(resolved, side).map(c => c.instanceId));
      seen = [...new Set([...seen, ...seenArrivals(state, answer, resolved, side, { real: false, rootRd: how.rootRd })])].filter(id => inHand.has(id));
    }
    state = resolved;
    last = answer;
  }
  return out(state, 'depth');
}

/**
 * The run under way (design: netrunner-ai/stage-d/item1-hold-count/followup3-run-answers/design-answer.md in project
 * files; the rulings cited by number below are its). A Corp
 * prompt answered during a run can decide whether the Runner gets in, and the outcome the fallback scores leaves the run
 * out (the Runner's branch has runRestWorth; the Corp's has no run term): Ballista's "trash 1 installed program or end
 * the run", Boto's and Anoetic Void's HQ trash, Shred's reveal, Lycian's subtypes and Lightning Laboratory's free rez
 * (the last two answered by per-card blocks that leave the run out the same way, ruling 8.1).
 * The hold owner says whether the Runner gets in after each answer (settledStand below: the 'thisRun' walk from where
 * the run stands, through the Corp's own choices still ahead), once per board it tells apart. When some answers let the
 * Runner in and some keep it out, each is priced: today's one-step score (scoreOutcome after followChain, and
 * freeRezSaving, as the fallback scores it; ruling 8.2) less what the access takes (runLoss, pools.ts) on the answers
 * that let it in. The best answers are returned (several on a tie: today's
 * answer among them wins). Null, and today's answer, when the run stakes nothing (runLoss 0: nothing to price), when the
 * walk cannot say for an answer, or when the answers do not separate.
 */
/** The one-step boards the run term simulated, by answer, for the fallback on the same state (the same simulate, not done twice). */
const runAfters = new WeakMap<GameState, Map<string, GameState>>();

function runAnswer(state: GameState, memory: RunnerMemory | undefined, at: ChainAt): GameAction[] | null {
  if (!installChainAudit.on) return runAnswerOf(state, memory, at, false);
  installChainAudit.asks++;
  const cut = installChainAudit.cut;
  const out = runAnswerOf(state, memory, at, false);
  if (installChainAudit.cut === cut) return out;
  installChainAudit.pruned++;
  const counts = { ...runTermStats };
  const chain = { used: chainStats.used.length, rootRunner: chainStats.rootRunner, widened: new Map(chainStats.widened), capped: new Map(chainStats.capped), aside: new Map(chainStats.aside) };
  const others = new Map(runnerOtherKinds);
  const afters = runAfters.get(state);
  const cutNow = installChainAudit.cut;
  const full = runAnswerOf(state, memory, { work: { ...at.work }, depth: at.depth }, true);
  Object.assign(runTermStats, counts);
  chainStats.used.length = chain.used;
  chainStats.rootRunner = chain.rootRunner;
  for (const k of ['widened', 'capped', 'aside'] as const) {
    chainStats[k].clear();
    for (const [x, n] of chain[k]) chainStats[k].set(x, n);
  }
  runnerOtherKinds.clear();
  for (const [x, n] of others) runnerOtherKinds.set(x, n);
  if (afters) runAfters.set(state, afters);
  installChainAudit.cut = cutNow;
  const key = (x: GameAction[] | null) => (x ? x.map(a => JSON.stringify(a)).join('|') : 'null');
  if (key(full) !== key(out)) {
    const p = activePrompt(state);
    installChainAudit.diffs.push(`${p && 'source' in p ? `${p.source.cardCode}:${p.source.step}` : p?.kind}: full ${key(full)} / A ${key(out)}`);
  }
  return out;
}
function runAnswerOf(state: GameState, memory: RunnerMemory | undefined, at: ChainAt, full: boolean): GameAction[] | null {
  const prompt = activePrompt(state);
  const run = state.activeRun;
  if (!prompt || prompt.side !== 'corp' || prompt.kind === 'mulligan' || !run || state.winner) return null;
  const loss = corpPorts.runLoss(state);
  if (!(loss > 0)) return null;
  const options = promptAnswers(state, 'corp');
  if (options.length < 2) return null;
  if (runTermStats.on) runTermStats.asked++;
  const outs: { action: GameAction; after: GameState; key: string; verdict: () => 'in' | 'out' }[] = [];
  const afters = new Map<string, GameState>();
  runAfters.set(state, afters);
  for (const action of options) {
    const after = answerBoard(state, action);
    if (!after) continue;
    afters.set(JSON.stringify(action), after);
    const stand = settledStand(after, run.server, 0, full);
    // Not known (past the cap, ruling 12): the rule is silent on this prompt and today's answer stands
    if (!stand || stand.key === NOT_KNOWN) return null;
    outs.push({ action, after, key: stand.key, verdict: stand.verdict as () => 'in' | 'out' });
  }
  // The walk is asked only of boards it tells apart (equal keys, equal verdicts)
  if (new Set(outs.map(o => o.key)).size < 2) return null;
  const verdicts = outs.map(o => o.verdict());
  if (!verdicts.includes('in') || !verdicts.includes('out')) return null;
  const priced = outs.map((o, k) => runPrice(state, prompt, o.action, o.after, memory, at) - (verdicts[k] === 'in' ? loss : 0));
  const best = Math.max(...priced);
  if (runTermStats.on) runTermStats.decided++;
  const picks = outs.filter((_, k) => priced[k] >= best - 1e-9);
  if (runTermStats.on && picks.some(o => verdicts[outs.indexOf(o)] === 'in')) runTermStats.inPick++;
  return picks.map(o => o.action);
}

/**
 * The Corp follow-ups a settle goes through (ruling 11.1): a bound on work, not a value. The recorded chains of run
 * choices are 1 to 2 deep (Boto's second subroutine, Shred's reveal after Ballista's end); 3 is one more. The chain
 * that reached the old cap of 8 is an install's prompts (Mycoweb's borrowed install in deal 2041: which ice, which
 * server, rez or not), which do not decide this run, and it cost single decisions up to 7.7x. Past it the verdict is
 * not known (ruling 12): a bound on work never decides a pick.
 */
const SETTLE_DEPTH = 3;
/** The settle's third verdict: the cap reached (ruling 12). Its key; no walk key is this string. */
const NOT_KNOWN = 'not known';
/** Where the run stands after an answer: "in", "out", or not known (the cap reached). */
export interface SettledStand {
  key: string;
  verdict(): 'in' | 'out' | typeof NOT_KNOWN;
}

/**
 * Where the run stands after an answer, by the walk's own model of the choices still ahead (ruling 10, option A; the
 * count models both sides so: the Runner takes its best line, the Corp's choices are the worst for the Runner):
 *  - a Corp prompt of the same run (Boto's second subroutine, Shred's reveal): the Corp chooses, so the stand is "out" if
 *    any legal answer leads to "out" (each answer simulated and stood again; an answer simulate refuses is no answer, and
 *    a prompt with none left is read as the board is). Its key is the set of its answers' keys;
 *  - a Runner prompt: the settle stops and the walk reads the board from there. Inside an encounter the subroutine being
 *    resolved is still ahead (runStands marks only the ones before it as resolved) and the walk prices the Runner's
 *    choice in it (the subroutines after it resolve too: the break window is over, 6.9.3c). A Runner prompt open while the
 *    ice's subroutines resolve is a subroutine's choice whatever card it names (a granted subroutine is the ice's own,
 *    9.8.3e; ruling 11.2); one open outside them (an ice's encounter ability, a trigger such as Botulus's break) the walk
 *    cannot read: runStands gives "in", the Runner's side (counted, `runnerOther`);
 *  - no prompt, or the run over or moved: the board as it is;
 *  - a Corp install chain (an install's card pick, then its server) is stood by the answers installChainAnswers keeps;
 *  - past the cap (counted, `capped`): not known (ruling 12). A Corp follow-up with an answer not known is not known
 *    (not "out" beside it: the Corp will not be deciding that follow-up by this rule), and its other answers are not
 *    walked; the run term does not decide a prompt with an answer not known, so today's answer stands there. Neither
 *    "in" nor the board as it is: at Mycoweb's rez step one answer ends the chain and another reaches the cap, so either
 *    reading would separate the answers by the chain's length, not by the board.
 * Known side (ruling 10.3, found row 48): where an answer of a follow-up keeps the Runner out, the stand is "out" even if
 * the Corp's priced pick at that follow-up would let it in; the first answer is then not charged runLoss (counted,
 * `inPick`, at the follow-up when the game reaches it).
 */
export function settledStand(board: GameState, server: string, depth = 0, full = false): SettledStand | null {
  const p = activePrompt(board);
  const run = board.activeRun;
  if (p && p.side === 'corp' && run && run.server === server && !board.winner) {
    if (depth >= SETTLE_DEPTH) {
      if (runTermStats.on) runTermStats.capped++;
      return { key: NOT_KNOWN, verdict: () => NOT_KNOWN };
    }
    const subs: SettledStand[] = [];
    const answers = promptAnswers(board, 'corp');
    for (const a of full ? answers : installChainAnswers(board, p, server, answers)) {
      const next = simulate(board, a);
      if (!next) continue;
      const sub = settledStand(next, server, depth + 1, full);
      if (!sub || sub.key === NOT_KNOWN) return sub;
      subs.push(sub);
    }
    if (subs.length === 0) return corpPorts.runStands({ ...board, pendingPrompts: [] }, server);
    const key = JSON.stringify(['or', [...new Set(subs.map(x => x.key))].sort()]);
    return { key, verdict: () => (subs.some(x => x.verdict() === 'out') ? 'out' : 'in') };
  }
  const stand = corpPorts.runStands(board, server);
  if (runTermStats.on && p && p.side === 'runner' && run?.server === server && stand?.key === 'in' && !board.winner && !run.breached && !run.isSuccessful && run.phase !== 'access') {
    runTermStats.runnerOther++;
    const kind = `${'source' in p ? `${p.source.cardCode}:${p.source.step}` : p.kind} ${run.phase}`;
    runnerOtherKinds.set(kind, (runnerOtherKinds.get(kind) ?? 0) + 1);
  }
  return stand;
}

/**
 * The answers of a Corp install chain the settle stands (an install's card pick, then its server), read by the
 * engine's own prompts, never by card code. An install can meet this run only so: ice installed on the attacked server
 * goes outermost, outward of the Runner, and is not approached this run (rule 6.2.6a); ice or any card elsewhere is off
 * this run; trashing the attacked server's own ice first (8.5.6b) only helps the Runner, never the Corp's "out". So:
 *  - the server pick (`data.install`) keeps every answer into the attacked server's root where the stand reads that root
 *    (rootMeets) and every answer that trashes a card with run-time facts to make room (displaces), and stands the rest
 *    by ONE answer: the cheapest install (the most Corp money left for rezzing inner ice; a dearer one is never further
 *    "out"), a new remote first on a tie. What a root card adds to the access (an agenda, a trap) is the run term's
 *    price (runLoss, runPrice), not the stand. An answer that trashes ice first is stood by that cheapest install only
 *    when it costs 0: the trash-first answer then leaves no more money, and its trash is off this run or only helps the
 *    Runner; with no free install kept, the trash-first answers are kept;
 *  - an optional pick of a card to install (min 0, its answers each followed by the server pick of that card) keeps the
 *    pick of nothing (the board as is: the install skipped, as free as the cheapest one) and the picks of cards that
 *    can meet this run: a card with no free install, a card that can go into a root the stand reads;
 *  - every answer is kept where the install can act this run: the card fires on install, an active Corp card listens
 *    for installs (a credit gained can pay for an inner rez), or the card is not ice and its AI entry has a run-time fact
 *    (hold, run or stopper facts, a rez effect: the Corp could rez it this run; ice is normally rezzed only as it is
 *    approached, 6.4.3, so ice off the path cannot).
 * A Runner card listening for Corp installs (Lago Paranoá Shelter: a Corp root install) needs no exception: its prompt
 * stands "in" (the settle stops at a Runner prompt), and dropping an answer that stands "in" never changes the or-set's
 * "out"; where that prompt makes the kept answer "in", it opens on every answer alike (every non-ice install is into a
 * root, no ice install is).
 */
function installChainAnswers(board: GameState, p: Prompt, server: string, answers: GameAction[]): GameAction[] {
  if (p.side !== 'corp' || !('source' in p)) return answers;
  const cardIds = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : undefined);
  if (p.kind === 'effect_choice' && p.source.data?.install) {
    const card = findCardAnywhere(board, String(p.source.data.cardId));
    if (!card || installActs(board, card)) return answers;
    const ice = cardDef(card).type_code === 'ice';
    const keep: GameAction[] = [];
    const trashFirst: GameAction[] = [];
    let best: { a: GameAction; cost: number } | undefined;
    for (const a of answers) {
      const id = optionOf(a);
      const trashes = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && !!a.choice.trashFirst?.length;
      if (id === undefined) {
        keep.push(a);
        continue;
      }
      if (trashes) {
        trashFirst.push(a);
        continue;
      }
      if ((!ice && id === server && rootMeets(board)) || displaces(board, card, id)) {
        keep.push(a);
        continue;
      }
      const cost = corpInstallCost(board, card, id === 'new' ? null : id, false);
      if (!best || cost < best.cost || (cost === best.cost && id === 'new' && optionOf(best.a) !== 'new')) best = { a, cost };
    }
    const kept = best ? [...keep, best.a] : keep;
    if (!best || best.cost > 0) kept.push(...trashFirst);
    if (installChainAudit.on) installChainAudit.cut += answers.length - kept.length;
    return kept;
  }
  if (p.kind !== 'effect_cards' || p.min !== 0) return answers;
  const none = answers.find(a => cardIds(a)?.length === 0);
  const one = answers.find(a => cardIds(a)?.length === 1);
  if (!none || !one || answers.some(a => (cardIds(a)?.length ?? 2) > 1)) return answers;
  // An install pick: picking a card asks where to install that card
  const after = simulate(board, one);
  const next = after && activePrompt(after);
  if (!next || next.side !== 'corp' || next.kind !== 'effect_choice' || !next.source.data?.install || next.source.data.cardId !== cardIds(one)![0]) return answers;
  const kept = answers.filter(a => {
    const id = cardIds(a)![0];
    if (id === undefined) return true;
    const card = findCardAnywhere(board, id);
    if (!card || installActs(board, card)) return true;
    const where = corpInstallOptions(board, card, { ignoreCosts: true }).map(o => o.id);
    const free = where.some(w => corpInstallCost(board, card, w === 'new' ? null : w, false) === 0 && !displaces(board, card, w));
    return !free || (where.includes(server) && (displaces(board, card, server) || (cardDef(card).type_code !== 'ice' && rootMeets(board))));
  });
  if (installChainAudit.on) installChainAudit.cut += answers.length - kept.length;
  return kept;
}

/** An install of `card` that can act this run by its facts (installChainAnswers' last case). */
function installActs(board: GameState, card: CardInstance): boolean {
  const script = getCardScript(card.cardCode);
  if (script?.onCorpInstalled || script?.triggers?.installed) return true;
  if (activeCards(board, 'corp').some(c => getCardScript(c.cardCode)?.triggers?.installed)) return true;
  return runTimeFacts(card);
}

/**
 * A Corp card that can act on a run by its AI entry: hold, run or stopper facts, or a rez effect. Not ice: ice is
 * normally rezzed only as it is approached (6.4.3), so ice off this run's path cannot act this run.
 */
function runTimeFacts(card: CardInstance): boolean {
  if (cardDef(card).type_code === 'ice') return false;
  const ai = CARDS[card.cardCode];
  return !!(ai?.holdFacts || ai?.runFacts || ai?.stopper || ai?.rezEffect);
}

/**
 * A plain card (installActs false) put into the attacked server's root changes where the run stands only while Shred's
 * first end is armed: the stand reads that root's size then (hold.ts runQuestion, `shred`). Otherwise the stand reads the
 * root's rezzed cards' facts, which an unrezzed install has not; a card with run-time facts trashed there to make room
 * is `displaces`'.
 */
const rootMeets = (board: GameState): boolean => runFlag(board, RunFlag.shredArmed) > 0;

/**
 * An install of `card` into server `id`'s root trashes a card there with run-time facts to make room (an agenda or
 * asset; a region). A plain card trashed so is off this run.
 */
function displaces(board: GameState, card: CardInstance, id: string): boolean {
  const sv = board.corp.servers[id];
  const def = cardDef(card);
  if (!sv || def.type_code === 'ice') return false;
  const sole = def.type_code === 'agenda' || def.type_code === 'asset';
  const region = hasKeyword(card, 'region');
  return sv.root.some(c => runTimeFacts(c) && ((sole && ['agenda', 'asset'].includes(cardDef(c).type_code)) || (region && hasKeyword(c, 'region'))));
}

/**
 * An answer's price for the run term: today's score of its one-step board (the fallback's), less the ice's movement
 * when Runner programs left the rig (rigMove, the run term's correction). Shred's reveal ("reveals and
 * trashes X cards from HQ at random") is chance, never the simulated pick (ruling 3): the board with the trashed cards
 * still in HQ, less the expected loss of X random cards of the Corp's own hand by the hand's owner (ownHandValue, the
 * registry row "a card held in HQ"), every set of X cards alike.
 */
function runPrice(state: GameState, prompt: Prompt, action: GameAction, after: GameState, memory: RunnerMemory | undefined, at: ChainAt): number {
  const shredTrash = 'source' in prompt && prompt.source.step === SHRED_STEP && action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' && action.choice.optionId === 'trash';
  if (!shredTrash) return scoreAnswer(state, prompt, action, after, 'corp', memory, at, (s, board) => s + freeRezSaving(state, after) - rigMove(state, board));
  const kept = new Set(after.corp.hq.map(c => c.instanceId));
  const gone = state.corp.hq.filter(c => !kept.has(c.instanceId));
  const ids = new Set(gone.map(c => c.instanceId));
  const archives = { ...after.corp.archives, faceUp: after.corp.archives.faceUp.filter(c => !ids.has(c.instanceId)), faceDown: after.corp.archives.faceDown.filter(c => !ids.has(c.instanceId)) };
  const board: GameState = { ...after, corp: { ...after.corp, hq: state.corp.hq, archives } };
  return scoreOutcome(state, board, 'corp', memory) + freeRezSaving(state, after) - hqChanceLoss(state, gone.length);
}

/**
 * F171a: a Corp prompt from a card with a `stopper` entry
 * (Anoetic Void) asks first and takes its cost in a later step of the same card, so the stopper answer's one-step board
 * waits with nothing paid, ties "no" and wins on list order (tracker F171). Where the run stakes nothing (runLoss 0) it
 * is scored on its paid board: simulate after the Corp's own answer to the cost step (which sees 4.4.6b), one step at
 * depth 0, the inner answer charged at depth 1 (not a wider followChain: F117). Found by its board, never by
 * option id; scored with the cost step's prompt and answer so its cards are named. Undefined, today's score,
 * otherwise: runLoss > 0 (F171b), past the budget, or the cost step refused (both counted).
 */
export const stopperStats = { on: false, paid: 0, refused: 0, oneStep: 0 };
function stopperPaidScore(state: GameState, prompt: Prompt, after: GameState, memory: RunnerMemory | undefined, at: ChainAt): number | undefined {
  const cost = activePrompt(after);
  if (!cost || cost.side !== 'corp' || !('source' in cost) || !('source' in prompt) || cost.source.instanceId !== prompt.source.instanceId) return undefined;
  if (!state.activeRun || state.winner || corpPorts.runLoss(state) > 0) return undefined;
  if (at.work.oneStep) {
    if (stopperStats.on) stopperStats.oneStep++;
    return undefined;
  }
  const answer = answerPrompt(after, 'corp', memory, { work: at.work, depth: 1 });
  const paid = simulate(after, answer);
  if (!paid) {
    if (stopperStats.on) stopperStats.refused++;
    return undefined;
  }
  if (stopperStats.on) stopperStats.paid++;
  return scoreAnswer(state, cost, answer, paid, 'corp', memory, at, s => s + freeRezSaving(state, paid));
}

/**
 * The run term's correction (Jeff's rule; registry V5 and V22, DEBT): a board on which Runner programs
 * are gone is priced by the rig's movement alone. A breaker is counted on both sides of `evaluate` (iceCost reads the rig
 * the rig's own value prices, and Ballista's "or end the run" price jumps with the last program), so a program trash
 * read the ice's rise as a Corp gain on top of the rig's fall. This takes the Corp-view board's movement back out: the
 * board less the same board with the gone programs back in the rig (the objects from `state`, which keep their host and
 * counters; a copy only priced). 0 when no program left. Every other reader of `evaluate` still counts the breaker twice;
 * this is deleted when the two terms have one owner (the guards in tests/runAnswers.test.ts fail then).
 */
function rigMove(state: GameState, board: GameState): number {
  const left = new Set(board.runner.rig.programs.map(p => p.instanceId));
  const gone = state.runner.rig.programs.filter(p => !left.has(p.instanceId));
  if (gone.length === 0) return 0;
  const back: GameState = { ...board, runner: { ...board.runner, rig: { ...board.runner.rig, programs: [...board.runner.rig.programs, ...gone] } } };
  return corpBoardValue(board, 'corp') - corpBoardValue(back, 'corp');
}

/** The expected loss of `x` cards of HQ at random, by ownHandValue: every set of x alike (up to 70 sets; past that, x times a single card's mean). */
function hqChanceLoss(state: GameState, x: number): number {
  const hq = state.corp.hq;
  if (x <= 0 || hq.length === 0) return 0;
  const full = ownHandValue(state, 'corp');
  const without = (ids: Set<string>) => full - ownHandValue({ ...state, corp: { ...state.corp, hq: hq.filter(c => !ids.has(c.instanceId)) } }, 'corp');
  const sets: string[][] = [];
  const pick = (from: number, chosen: string[]) => {
    if (sets.length > 70) return;
    if (chosen.length === x) {
      sets.push(chosen);
      return;
    }
    for (let i = from; i < hq.length; i++) pick(i + 1, [...chosen, hq[i].instanceId]);
  };
  pick(0, []);
  if (sets.length <= 70) return sets.reduce((n, ids) => n + without(new Set(ids)), 0) / sets.length;
  return (x * hq.reduce((n, c) => n + without(new Set([c.instanceId])), 0)) / hq.length;
}

/** A Corp shuffle of Archives cards only into R&D: the card says so (EffectSource.shuffle) and every candidate is in Archives (not Descent or Sleipnir with an HQ candidate). */
export function shufflesArchivesIntoRD(state: GameState, prompt: Extract<Prompt, { kind: 'effect_cards' }>): boolean {
  const archived = new Set([...state.corp.archives.faceUp, ...state.corp.archives.faceDown].map(c => c.instanceId));
  return prompt.side === 'corp' && prompt.source.shuffle?.to === 'rd' && prompt.source.shuffle.from.endsWith('archives') && prompt.candidateIds.length > 0 && prompt.candidateIds.every(id => archived.has(id));
}

/** Adds the card that helps most until no card helps (and at least `min` are chosen). */
function greedyCards(
  state: GameState,
  side: SideCode,
  prompt: Extract<Prompt, { kind: 'effect_cards' }>,
  base: { type: 'RESOLVE_PROMPT'; player: SideCode; promptId: string },
  memory: RunnerMemory | undefined,
  at: ChainAt
): GameAction {
  const answer = (ids: string[]): GameAction => ({ ...base, choice: { kind: 'effect_cards', cardInstanceIds: ids } });
  const value = (ids: string[]) => {
    const a = answer(ids);
    const after = simulate(state, a);
    return after ? scoreAnswer(state, prompt, a, after, side, memory, at) : -Infinity;
  };
  let chosen: string[] = [];
  let current = prompt.min === 0 ? value([]) : -Infinity;
  while (chosen.length < prompt.max) {
    let bestId: string | null = null;
    let bestScore = -Infinity;
    for (const id of prompt.candidateIds) {
      if (chosen.includes(id)) continue;
      const score = value([...chosen, id]);
      if (score > bestScore || (score === bestScore && bestId !== null && deckTie(state, answer([...chosen, id]), answer([...chosen, bestId])))) {
        bestScore = score;
        bestId = id;
      }
    }
    if (!bestId || (chosen.length >= prompt.min && bestScore <= current)) break;
    chosen = [...chosen, bestId];
    current = bestScore;
  }
  return answer(chosen);
}

/** n choose k, stopping once it passes the answer cap (the only question asked of it). */
function choose(n: number, k: number): number {
  let c = 1;
  for (let i = 1; i <= Math.min(k, n - k) && c <= ANSWER_CAP; i++) c = (c * (n - i + 1)) / i;
  return k < 0 || k > n ? 0 : c;
}

/**
 * A discard with more answers than the chain prices, built one card at a time (greedyCards' way): each step prices
 * discarding the cards chosen so far plus one more, on a copy of the board whose discard asks for that many, and keeps
 * the best (a tie keeps the grip's order). The copy is a fresh state, edited before any legality call on it.
 */
function greedyDiscard(
  state: GameState,
  side: SideCode,
  prompt: Extract<Prompt, { kind: 'discard' }>,
  base: { type: 'RESOLVE_PROMPT'; player: SideCode; promptId: string },
  memory: RunnerMemory | undefined,
  at: ChainAt
): GameAction {
  const answer = (ids: string[]): GameAction => ({ ...base, choice: { kind: 'discard', cardInstanceIds: ids } });
  const ids = hand(state, side).map(c => c.instanceId);
  let chosen: string[] = [];
  while (chosen.length < prompt.count) {
    const board = copyBoard(state);
    const step = board.pendingPrompts.find(p => p.id === prompt.id) as Extract<Prompt, { kind: 'discard' }>;
    step.count = chosen.length + 1;
    // Jeff's Archives rule (archivesRuleAnswers): the Corp discards an agenda only once no other card is left to discard
    const agenda = (id: string) => cardDef(findCardAnywhere(state, id)!).type_code === 'agenda';
    const spare = side === 'corp' && ids.some(id => !chosen.includes(id) && !agenda(id));
    let bestId = ids.find(id => !chosen.includes(id) && !(spare && agenda(id)))!;
    let bestScore = -Infinity;
    for (const id of ids) {
      if (chosen.includes(id) || (spare && agenda(id))) continue;
      const a = answer([...chosen, id]);
      const after = simulate(board, a);
      const score = after ? scoreAnswer(board, step, a, after, side, memory, at) : -Infinity;
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    chosen = [...chosen, bestId];
  }
  return answer(chosen);
}

const PEER_REVIEW = '35055';
const SYNAPSE = '35058';
const COHORT = '34108';

/**
 * An answer that rezzes ice ignoring all costs (Send a Message,
 * Unleash; rules 1.16.5c). The free rez saves the ice's rez cost, which the
 * Corp would otherwise pay to rez it at all, whatever its credits now (F148,
 * issue #81: Pharos at 2 credits was declined, its saving counted as 0). The
 * board score only sees the ice's worth go from unrezzed to rezzed (iceWorth),
 * so the saving is the cost less that move, and the free rez goes to the ice
 * that saves the most.
 */
export function freeRezSaving(before: GameState, after: GameState): number {
  if (after.corp.credits < before.corp.credits) return 0;
  // The answer to an ice's own rez-cost prompt pays for that rez some other way (Biawak's forfeit, its credits paid back
  // by Greenmail; rules 1.16.2e): a paid rez, not a free one (1.16.5c), and the board score already sees what it paid
  const open = activePrompt(before);
  const paying = open && 'source' in open ? open.source.instanceId : undefined;
  let saving = 0;
  for (const server of Object.values(before.corp.servers)) {
    for (const ice of server.ice) {
      if (ice.isRezzed || ice.instanceId === paying) continue;
      const now = after.corp.servers[server.id]?.ice.find(c => c.instanceId === ice.instanceId);
      if (!now?.isRezzed) continue;
      const cost = rezCost(before, ice);
      saving += Math.max(0, cost - (iceWorth(after, now, 'corp') - iceWorth(before, ice, 'corp')));
    }
  }
  return saving;
}
