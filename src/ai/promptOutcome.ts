/**
 * The board an answer leads to and its score, for the prompt answers (prompts.ts): the one-step board (simulate) and the
 * board with the prompts it leaves answered (settled), the no-self-deck guard's read of a step (deckLevel), the outcome's
 * score from one side's view (scoreOutcome) with its walk terms in a run and its hand terms (the seen arrivals, the
 * chosen and chance departures), and the free rez's saving (freeRezSaving).
 */
import { CardInstance, GameAction, GameState, Prompt, SideCode, activePrompt, getLegalActions, executeAction } from '../core';
import { evaluate, handCount, keepValue } from './evaluate';
import { CARDS } from './cards';
import { NOTHING, RunnerMemory, runRestWorth } from './runs';
import { keepBonus } from './synergy';
import { iceWorth, paidOnIce } from './iceValues';
import { rezCost } from '../core/engine/cardEffects';
import { frameKeys, P, pricing } from './pricing';
import { K } from './params';
import { deadCopy, handByCard, ownHandValue } from './handValues';
import { promptCardFaces, viewShownBeforePrompts } from '../core/view';
import { knownToCorpInRd } from '../core/engine/rdKnowledge';
import { memo, rdAfterDraw, selfDecks } from './valueModel';
import { builtBoard } from './boards';
import { runnerPorts } from './runnerPorts';
import { noteSwallowed } from './stepCounts';
import { answerPrompt } from './prompts';

/** Applies an action, or returns null if the engine rejects it (the board is the shared one, boards.ts). */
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
export const guardPass = { own: 0 };

export const hand = (state: GameState, side: SideCode) => (side === 'corp' ? state.corp.hq : state.runner.grip);
/**
 * How much a side wants to keep a card, plus (deck-aware AI) how well it fits the deck's plan. A dead copy
 * (handValues.ts deadCopy) is kept at 0, below the floor, as heldWorth holds it: it neither plays nor fits the plan.
 */
export const keep = (state: GameState, card: CardInstance) => (deadCopy(state, card) ? 0 : keepValue(state, card) + keepBonus(state, card));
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
  // An answer that begins a run (Alarm Clock's "run HQ?", Trick Shot's and Aircheck's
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
    // server, 7.3.1), so its accesses are counted in full
    score += runRestWorth(after, memory);
  }
  return score;
}

/**
 * The Runner's board terms for an in-run answer on the walk's readers, evaluate less corpBoardValue's ice
 * terms (evaluate.ts corpBoardValue: each ice's iceWorth for the Runner and paidOnIce, every server's, so an answer that moves the run,
 * Baker's, is priced on the same terms as one that does not): the walk's rest prices what the ice costs this run.
 */
export function walkBoardTerms(state: GameState): number {
  if (state.winner) return evaluate(state, 'runner');
  let ice = paidOnIce(state, 'runner');
  for (const server of Object.values(state.corp.servers)) for (const c of server.ice) ice += iceWorth(state, c, 'runner');
  return evaluate(state, 'runner') + ice;
}

/**
 * RULE-ONE-OWNER, the in-run half: a card an in-run answer's
 * board lost by chance from the grip (byChance: damage, a trash at random) is priced by its owner, the walk's damage
 * mark (damageClock.ts damageMark, with the clicks the walk's line from that board leaves to draw back): runRest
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

/** An in-run step's board terms (reader 3's step): walkBoardTerms' move, a card lost by chance held (`lost`, for the walk to price). */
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
 * The hand terms of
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
 * keep base's term, the count and the half keep (the damage's own owner is damageWorth), on the scored
 * board exactly as base prices them (the board's read of which cards the simulated RNG took is the deal's).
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
    const at = withLimit(seen.length ? without(seen) : after, side, before);
    term -= owner - (handCount(withHand(at, side, [...hand(at, side), ...chosen]), side, side) - handCount(at, side, side));
  }
  // The staying cards' half keep, its before sum on the board before without the chosen departures (what they did to the
  // staying cards is in the owner's difference). Chance departures keep base's term, the count and the half keep: they
  // stay in the before sum, priced on the scored board as base prices them (the simulated RNG's read is
  // the deal's)
  const was = chosen.length ? withHand(before, side, hand(before, side).filter(c => !chosen.includes(c))) : before;
  const keepBoard = late.length ? toDeck(without(seen), side, late) : seen.length ? without(seen) : after;
  return term + P(K.promptArrivalKeep) * (sumKeep(keepBoard, hand(keepBoard, side).filter(c => had.has(c.instanceId))) - sumKeep(was, hand(was, side).filter(c => now.has(c.instanceId) || chance.includes(c))));
}

/**
 * The owner's price of the hand before a prompt's answers, once per prompt state and frame,
 * keyed with the frame's whole context: ownHandValue reads `frozen`'s deck prices and the anchor's credits too.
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
export function withHand(state: GameState, side: SideCode, cards: CardInstance[]): GameState {
  return side === 'corp' ? { ...state, corp: { ...state.corp, hq: cards } } : { ...state, runner: { ...state.runner, grip: cards } };
}

/**
 * How a step is read for seenArrivals: `real`, the step answers the prompt the decision itself is answering (its
 * root, or the Runner's honest view of it: the same moment of the same game), not a simulated one (a chain past its first
 * answer, a ranking's look-ahead, a planner playout); `rootRd`, the Corp's R&D cards whose place it knows at the
 * decision's root (the place and the id agree: runnerReply.ts corpKnownRdSlots' test, which promptOutcome.ts cannot import).
 */
export interface ArrivalHow {
  readonly real: boolean;
  readonly rootRd: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();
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
 * (the seen arrivals here, and runner/prompt.ts promptShownIds, which reads it with its own filter and freeze).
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
/**
 * `side`'s prompt raised by the discard to hand size it just made ("whenever you discard", rules 5.6.3a, 5.7.2a), or by a
 * card one of those questions installed: the turn has not passed yet, and passes once the last is answered.
 */
export function discardQuestion(state: GameState, side: SideCode): Prompt | undefined {
  const step = state.turnStep;
  const prompt = step?.kind === 'end_turn' && step.stage === 'discarded' && step.side === side ? activePrompt(state) : undefined;
  return prompt?.side === side ? prompt : undefined;
}

/** The card ids an answer names: its chosen cards, the inst ids in its option, and the prompt's install data. */
export function answerNames(prompt: Prompt | undefined, action: GameAction | undefined): Set<string> {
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
 * `promptShows.inPlace` key of the prompt's data (one card, or a list), and with `promptShows.stackTop` the stack cards the
 * prompt shows face up (shownByPrompt), which the card text puts on top of the stack. Read from the card's fact, never from where the real
 * cards sit: a search's cards keep their identity only.
 */
export function promptInPlaceIds(state: GameState): Set<string> {
  const prompt = activePrompt(state);
  const out = new Set<string>();
  if (!prompt || prompt.side !== 'runner' || !('source' in prompt)) return out;
  const shows = CARDS[prompt.source.cardCode]?.promptShows;
  const named: unknown = shows?.inPlace ? prompt.source.data?.[shows.inPlace] : undefined;
  for (const id of Array.isArray(named) ? named : [named]) if (typeof id === 'string') out.add(id);
  if (shows?.stackTop) {
    const stack = new Set(state.runner.stack.map(c => c.instanceId));
    for (const shown of shownByPrompt(state, 'runner')) if (stack.has(shown)) out.add(shown);
  }
  return out;
}

/**
 * The seen arrivals of one step (`action` on `before` gave `after`), for `side`. An arrival is a card in the
 * side's hand after the step that was not in it before. It is unseen only if it was in the side's own deck (R&D, the
 * stack) before the step and none of these holds:
 *  (i)   the prompt shows it by face (the screen's rule, core/view.ts promptCardFaces) and the answer names it, or the
 *        prompt's install data does (a card a search names is the same card in any deal), or the step is the decision's
 *        real prompt (`how.real`: the side saw that very card; AU Co.'s and Blueberry!™ Diesel's looked-at cards that
 *        arrive unnamed). A simulated step's unnamed card is the deal's guess: unseen;
 *  (ii)  real prompts, the Corp only: it was drawn from an R&D place the Corp knew before the step (rdKnownToCorp);
 *  (iii) real prompts, the Runner only: its source's entry shows it in place (`promptShows.inPlace`, promptInPlaceIds);
 *  on a simulated step, the Corp only: it was drawn from an R&D place known at the decision's root (not the simulated
 *        state's, which the playout writes) and still in the simulated rdKnownToCorp by id (a shuffle empties it, 4.2.2).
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
    if (shownByPrompt(before, side).has(id) && (how.real || named.has(id))) out.push(id);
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

/**
 * The chance departures: a card that left the side's own hand on the scored board that no answer of the side named,
 * and that is now in its discard pile or deck (net, meat, core or brain damage; an "at random" trash), left by chance.
 * arrivalTerms keeps base's term for them, the count and the half keep (the simulated board holds the very cards the
 * engine's RNG took, as base reads it: `RULE-HIDDEN-INFO`).
 */
function byChance(board: GameState, side: SideCode, named: ReadonlySet<string>, card: CardInstance): boolean {
  if (named.has(card.instanceId)) return false;
  const id = card.instanceId;
  const has = (cs: CardInstance[]) => cs.some(c => c.instanceId === id);
  return side === 'corp' ? has(board.corp.archives.faceUp) || has(board.corp.archives.faceDown) || has(board.corp.rd) : has(board.runner.heap) || has(board.runner.stack);
}

/**
 * An answer that rezzes ice ignoring all costs (Send a Message,
 * Unleash; rules 1.16.5c). The free rez saves the ice's rez cost, which the
 * Corp would otherwise pay to rez it at all, whatever its credits now (Pharos at 2
 * credits is not declined for a saving counted as 0). The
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
