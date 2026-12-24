/**
 * Our AI at a Datastream table: a page in, one of its offered options out. It makes no request of its own; whoever runs
 * the bot fetches the page and sends the option's id back.
 *
 * One Bridge plays one game: the AI remembers what it has seen, and the bridge what our engine knew after the last move.
 */
import { actingSide, activePrompt, cardDef, executeAction, findCardAnywhere, getCardDefinition, getLegalActions, IllegalActionError, isLegalAction, legalActionsWhere, wantsStop, type CardInstance, type GameAction, type GameState, type SideCode } from '../core';
import { createAgent, GameRunner, type Agent } from '../ai';
import { abilityUsedKey } from '../core/engine/actions/ability';
import { CannotTranslate, nothingCarried, toBoard, type Board, type Carried } from './board';
import { ourCard } from './cards';
import { fallbackOption } from './fallback';
import { bundledFor, goesOn, optionFor, paired, payFor, placeFor, roomFor, splitFor, triggerOf } from './moves';
import { namedInDeck, withQuestion } from './questions';
import { asksAmount, declines, isReaction, WORDS, type DsDecks, type DsLogLine, type DsOption, type DsPage, type DsPrompt } from './page';

export interface Answer {
  option: DsOption;
  /** Our AI's move, when the option is one. */
  action?: GameAction;
  /** Why the AI was not asked, when the option is the safe answer of fallback.ts. */
  fallback?: string;
  /** What the board was played without. */
  notes: string[];
}

/** What the bridge remembers between pages, as plain JSON. */
export interface BridgeMemory {
  carried: Carried;
  /** Our last move and the board it was made on, until the next page shows what came of it. */
  asked: { board: GameState; action: GameAction } | null;
  /** The cards still to name for a question that takes several, one answer each. */
  picks: string[];
  /** Our answer to a card's question said yes to using it: the card's own next questions are answered by the same move. */
  used?: string;
}

/** The questions board.ts asks from the page alone. */
const OWN_QUESTIONS = new Set<string>(Object.values(WORDS.kinds));
const PLACING = new Set<string>(WORDS.placing);
const MAKING_ROOM = new Set<string>(WORDS.makingRoom);
/** How many draws of the engine's chance are tried to meet the card the page shows. */
const DRAWS = 30;
/** How often the AI is asked again after choosing a once-per-turn ability the page doesn't offer. */
const ASK_AGAIN = 6;

/** The AI's move and the board it was made on. `picks`: cards it has named already, which the page asks for next. */
interface Asked {
  state: GameState;
  action: GameAction | null;
  option: DsOption;
  picks?: string[];
}

export class Bridge {
  memory: BridgeMemory = { carried: nothingCarried(), asked: null, picks: [] };
  private readonly agent: Agent;
  /** The board the last move was chosen on. */
  lastBoard: GameState | null = null;

  constructor(
    readonly side: SideCode,
    private readonly decks: DsDecks,
    agent?: Agent
  ) {
    this.agent = agent ?? createAgent(side);
  }

  /** The option to send for this page's prompt, or null when it asks us nothing. */
  answer(page: DsPage): Answer | null {
    const prompt = page.view.prompt;
    if (!prompt || prompt.options.length === 0) return null;
    try {
      return this.play(page, prompt);
    } catch (e) {
      if (!(e instanceof CannotTranslate)) throw e;
      this.memory.asked = null;
      return { option: fallbackOption(prompt), fallback: e.message, notes: [] };
    }
  }

  private play(page: DsPage, prompt: DsPrompt): Answer {
    const { asked } = this.memory;
    // Which credits pay: as our engine pays, with the move already chosen
    if (prompt.kind === WORDS.paying) return { option: payFor(prompt), ...(asked && { action: asked.action }), notes: [] };
    if (prompt.kind === WORDS.splitting) return { option: splitFor(prompt), ...(asked && { action: asked.action }), notes: [] };
    const place = asked && PLACING.has(prompt.kind) && (asked.action.type === 'INSTALL_CARD' || asked.action.type === 'INITIATE_RUN') ? placeFor(asked.action, prompt, this.memory.carried.ids) : undefined;
    if (asked && place) return { option: place, action: asked.action, notes: [] };
    if (asked && MAKING_ROOM.has(prompt.kind)) return { option: roomFor(asked.action, prompt, this.memory.carried.ids), action: asked.action, notes: [] };
    // Everything on offer happens anyway: taken as the page lists it, without the AI (what may be declined waits for the
    // window that lets it be)
    const rest = prompt.options.find(o => o.verb === WORDS.verbs.accessRest) ?? (prompt.order_only || inArchives(page, prompt) ? prompt.options.find(o => !WORDS.labels.optional.test(o.label)) : undefined);
    if (rest) return { option: rest, notes: ['the order was left as the page has it'] };
    const next = asked && (this.nextPick(prompt) ?? (prompt.context?.picked ? prompt.options.find(declines) : null));
    if (next) return { option: next, action: asked.action, notes: [] };
    // A card we said yes to using: what it asks next is already in our answer
    const { used } = this.memory;
    if (used !== undefined && !OWN_QUESTIONS.has(prompt.kind) && prompt.kind !== WORDS.stealing) {
      const on = asked && prompt.asked_by?.title === used ? goesOn(asked.board, asked.action, prompt, this.memory.carried.ids) : undefined;
      if (asked && on) {
        this.memory.picks = picksLeft(asked.action, on);
        // Answered in full once it names the cards, or the amount
        if (on.card_oid || on.card_id || on.cards || asksAmount(prompt)) delete this.memory.used;
        return { option: on, action: asked.action, notes: [] };
      }
    }
    const since = this.memory.carried.seq;
    let board: Board;
    try {
      board = this.board(page, prompt);
    } catch (e) {
      // A run event with one server to run on: our engine is there already
      const server = prompt.kind === WORDS.server ? this.memory.carried.shadow?.activeRun?.server : undefined;
      const there = server && !page.view.run ? placeFor({ type: 'INITIATE_RUN', player: 'runner', targetServerId: server }, prompt, this.memory.carried.ids) : undefined;
      if (!(e instanceof CannotTranslate) || !there) throw e;
      return { option: there, notes: [] };
    }
    const only = prompt.options.length === 1 ? prompt.options[0] : null;
    // One answer: the AI has nothing to choose, but our engine follows the move. Before the Movement Phase's jack out the
    // AI is asked all the same, since that question comes next
    if (only && (board.state.activeRun?.phase !== 'movement' || !!prompt.asked_by)) return this.keep(board, only.category === 'pass' ? passing(board.state, this.side) : this.forced(board, prompt), only, prompt);
    let { state, action, option, picks } = this.ask(board, prompt);
    // A window with several cards that may act: one we don't use leaves the others to ask about
    let open = prompt;
    while (isReaction(prompt) && action && declines(option)) {
      const asked = activePrompt(state);
      const used = asked && 'source' in asked ? triggerOf(open.options, getCardDefinition(asked.source.cardCode).title) : undefined;
      open = { ...open, options: open.options.filter(o => o !== used) };
      if (!used || !open.options.some(o => !declines(o))) break;
      try {
        ({ state, action, option, picks } = this.ask({ ...board, state: withQuestion(board, executeAction(state, action), page, open, this.side, since) }, open));
      } catch (e) {
        if (!(e instanceof CannotTranslate)) throw e;
        break;
      }
    }
    const answer = this.keep({ ...board, state }, action, option, prompt);
    if (picks) this.memory.picks = picks;
    return answer;
  }

  /** Our engine's move for the page's only answer, where it asks the same. */
  private forced(board: Board, prompt: DsPrompt): GameAction | null {
    if (!activePrompt(board.state)) return null;
    try {
      return this.ask(board, prompt).action;
    } catch (e) {
      if (!(e instanceof CannotTranslate)) throw e;
      return null;
    }
  }

  /** The next card of an answer that names several, while the page still offers it. */
  private nextPick(prompt: DsPrompt): DsOption | null {
    const [id, ...rest] = this.memory.picks;
    const { ids } = this.memory.carried;
    const board = this.memory.asked?.board;
    // A card without a place on the page (set aside, in a deck) is known by its name
    const code = id && board ? findCardAnywhere(board, id)?.cardCode : undefined;
    const option = id && (prompt.options.find(o => o.card_oid && ids[o.card_oid] === id) ?? prompt.options.find(o => !(o.card_oid && ids[o.card_oid]) && !!code && !!o.card_id && ourCard({ card_id: o.card_id, title: o.card_title })?.code === code));
    this.memory.picks = option ? rest : [];
    return option || null;
  }

  /** The page as a board, with the question of a card we used taken from our own engine. */
  board(page: DsPage, prompt: DsPrompt): Board {
    const carried = { ...this.memory.carried, shadow: this.followed(page) };
    const since = carried.seq;
    const board = toBoard(page, this.decks, carried);
    // What our engine holds is remembered even when the question turns out to be one we can't put to the AI
    this.memory.carried = { shadow: carried.shadow, ids: board.ids, since: board.since, seq: board.seq, bare: board.bare };
    if (OWN_QUESTIONS.has(prompt.kind) && (prompt.kind !== WORDS.kinds.accessOrder || activePrompt(board.state))) return board;
    try {
      board.state = withQuestion(board, carried.shadow, page, prompt, this.side, since);
    } catch (e) {
      // With one answer there is nothing to choose, only a question our engine may not follow
      if (!(e instanceof CannotTranslate) || prompt.options.length > 1) throw e;
    }
    return board;
  }

  /** The AI's move on this board, as an offered option. */
  private ask(board: Board, prompt: DsPrompt): Asked {
    let { state } = board;
    // A window before the turn's actions are on offer: our move waits for them
    const early = !prompt.options.some(o => o.action) && prompt.options.find(o => o.id === 'pass');
    for (let i = 0; ; i++) {
      const action = this.pick(state);
      if (early && prompt.kind === WORDS.kinds.window && isTurnAction(action)) return { state, action: null, option: early };
      try {
        const option = optionFor(state, action, prompt, board.ids);
        // A steal paid with a card: our engine asks which one after the yes
        const paid = prompt.kind === WORDS.stealing && option.card_oid ? this.placedFirst(state, action, prompt, board.ids) : undefined;
        return paid ?? { state, action, option };
      } catch (e) {
        const both = action.type === 'USE_ABILITY' || action.type === 'BOOST_BREAKER' || action.type === 'REZ_CARD' ? this.bundled(state, action, prompt, board.ids) : undefined;
        if (both) return both;
        const placed = action.type === 'RESOLVE_PROMPT' && prompt.kind === WORDS.server ? this.placedFirst(state, action, prompt, board.ids) : undefined;
        if (placed) return placed;
        // Our engine lets us name none where the page takes no such answer
        const [first, ...others] = state.pendingPrompts;
        if (first?.kind === 'effect_cards' && first.min === 0 && action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_cards' && !action.choice.cardInstanceIds.length && !prompt.options.some(declines)) {
          state = { ...state, pendingPrompts: [{ ...first, min: 1 }, ...others] };
          continue;
        }
        // An ability our engine allows and the page doesn't offer was used earlier this turn
        if (action.type !== 'USE_ABILITY' || i === ASK_AGAIN) throw e;
        state = { ...state, turnFlags: { ...state.turnFlags, [abilityUsedKey(action.cardInstanceId, action.abilityIndex)]: 1 } };
        if (isLegalAction(state, action)) throw e;
      }
    }
  }

  /** The answer to what our engine asks next, for a page that asks this first or at the same time. */
  private placedFirst(state: GameState, card: GameAction, prompt: DsPrompt, ids: Record<string, string>): Asked | undefined {
    if (!isLegalAction(state, card)) return undefined;
    const placing = executeAction(state, card);
    if (activePrompt(placing)?.side !== this.side) return undefined;
    const action = this.pick(placing);
    return { state: placing, action, option: optionFor(placing, action, prompt, ids), picks: allPicks(card) };
  }

  /** An ability the page offers once for each way to pay its cost, which our engine asks after the ability is chosen. */
  private bundled(state: GameState, use: GameAction, prompt: DsPrompt, ids: Record<string, string>): Asked | undefined {
    if (!isLegalAction(state, use)) return undefined;
    const paying = executeAction(state, use);
    if (activePrompt(paying)?.side !== this.side) return undefined;
    const action = this.pick(paying);
    const option = bundledFor(paying, use, action, prompt, ids);
    return option && { state: paying, action, option };
  }

  /** The AI's own move, asked as our game asks it. */
  pick(state: GameState): GameAction {
    if (actingSide(state) !== this.side) throw new CannotTranslate('by our rules it is not our move');
    const window = state.priority;
    if (!activePrompt(state) && window && window.holder === state.activePlayer && !wantsStop(state, this.side, window)) {
      return window.step === 'corp_draw' ? { type: 'START_TURN', player: 'corp' } : this.side === 'runner' && state.activeRun ? { type: 'CONTINUE_RUN', player: 'runner' } : { type: 'PASS', player: this.side };
    }
    if (getLegalActions(state, this.side).length === 0) throw new CannotTranslate('by our rules there is nothing to do here');
    const table = new GameRunner(state, { corp: this.agent, runner: this.agent });
    table.step();
    return table.last!;
  }

  /** Remembers the move, and answers with its option. */
  private keep(board: Board, action: GameAction | null, option: DsOption, prompt: DsPrompt): Answer {
    const used = usedBy(board.state, action, option, prompt, board.ids);
    this.lastBoard = board.state;
    this.memory = {
      carried: { shadow: board.state, ids: board.ids, since: board.since, seq: board.seq, bare: board.bare },
      asked: action && { board: board.state, action },
      picks: option.card_oid || option.cards || option.card_id ? picksLeft(action, option) : allPicks(action),
      ...(used !== undefined && { used }),
    };
    return { option, ...(action && { action }), notes: board.notes };
  }

  /** Our engine's board after our last move, played on the cards this page shows came of it. */
  private followed(page: DsPage): GameState | null {
    const { asked, carried } = this.memory;
    if (!asked) return carried.shadow;
    this.memory.asked = null;
    // Closing the window before jacking out moves nothing yet: the page asks about jacking out next
    if (page.view.prompt?.kind === WORDS.kinds.jackOut) return asked.board;
    const lines = page.log.filter(l => l.seq > carried.seq);
    const seen = accessedIn(lines);
    const start = withCardsSeen(asked.board, page, lines, carried.ids, this.side);
    let next: GameState | null = null;
    // Which card of HQ an access meets is chance: the engine's draw is taken again until it meets the ones the log names
    for (let i = 0; i < DRAWS; i++) {
      try {
        const from = i === 0 ? start : { ...start, rng: { ...start.rng, state: start.rng.state + i * 7919 } };
        const after = passFor(executeAction(from, asked.action), page, carried.ids, this.side);
        next ??= after;
        const met = after.log.slice(from.log.length).flatMap(l => (l.event === 'access' && l.cardCode ? [getCardDefinition(l.cardCode).title] : []));
        if (met.every((title, k) => title === seen[k])) return after;
      } catch (e) {
        if (!(e instanceof IllegalActionError)) throw e;
        break;
      }
    }
    // Our engine can't follow this move: what it knew before the move still stands
    return next ?? asked.board;
  }
}

/** Whether this only asks which card of Archives to access next: a breach there accesses them all (rules 7.3.2). */
function inArchives(page: DsPage, prompt: DsPrompt): boolean {
  const archives = new Set(page.view.archives.map(c => c.oid));
  return prompt.kind === WORDS.kinds.accessOrder && prompt.options.every(o => !!o.card_oid && archives.has(o.card_oid));
}

/** Our engine's move for a pass, where it has just the one. */
function passing(state: GameState, side: SideCode): GameAction | null {
  if (activePrompt(state) || actingSide(state) !== side) return null;
  const moves = legalActionsWhere(state, side, a => a.type === 'PASS' || a.type === 'CONTINUE_RUN' || a.type === 'START_TURN' || a.type === 'END_TURN');
  return moves.length === 1 ? moves[0] : null;
}

/** The cards of an answer that names several and whose option names only the first. */
function picksLeft(action: GameAction | null, option: DsOption): string[] {
  if (action?.type !== 'RESOLVE_PROMPT' || (action.choice.kind !== 'effect_cards' && action.choice.kind !== 'discard')) return [];
  return (option.cards?.length ?? 1) === action.choice.cardInstanceIds.length ? [] : action.choice.cardInstanceIds.slice(1);
}

const allPicks = (action: GameAction | null): string[] => (action?.type === 'RESOLVE_PROMPT' && (action.choice.kind === 'effect_cards' || action.choice.kind === 'discard') ? action.choice.cardInstanceIds : []);

/**
 * The title of the card whose question this answers, where the option says less than our answer does: the card is used,
 * without the cards or the amount we named.
 */
function usedBy(state: GameState, action: GameAction | null, option: DsOption, prompt: DsPrompt, ids: Record<string, string>): string | undefined {
  const asked = activePrompt(state);
  if (action?.type !== 'RESOLVE_PROMPT' || declines(option) || (asked?.kind !== 'effect_choice' && asked?.kind !== 'effect_cards')) return undefined;
  const short = asked.kind === 'effect_cards' ? !option.card_oid && !option.card_id && !option.cards : [...(paired(state, asked, prompt, ids)?.values() ?? [])].filter(o => o === option).length > 1;
  return isReaction(prompt) || short ? getCardDefinition(asked.source.cardCode).title : undefined;
}

const TURN_ACTIONS = new Set<GameAction['type']>(['GAIN_CREDIT', 'DRAW_CARD', 'REMOVE_TAG', 'TRASH_RESOURCE', 'PURGE_VIRUS', 'ADVANCE_CARD', 'INITIATE_RUN', 'PLAY_OPERATION_OR_EVENT', 'INSTALL_CARD']);
const isTurnAction = (a: GameAction): boolean => TURN_ACTIONS.has(a.type);

/** The titles of the cards met, in order. */
const accessedIn = (lines: DsLogLine[]): string[] => lines.flatMap(l => (l.accessed ? [l.accessed] : []));

/** The hidden cards of `state` in the order its owner would meet them. */
const hiddenPiles = (state: GameState, side: SideCode): CardInstance[][] =>
  side === 'corp' ? [state.runner.grip, state.runner.stack, state.corp.rd] : [state.corp.hq, state.corp.rd, state.runner.stack];

/**
 * A copy of `before` where the cards the page has shown since lie where our move finds them: ours on top of our deck, a
 * facedown card that turned out to be another one swapped for it.
 */
function withCardsSeen(before: GameState, page: DsPage, lines: DsLogLine[], ids: Record<string, string>, side: SideCode): GameState {
  const state = structuredClone(before);
  if (page.view.turn.mark) state.turnFlags[`mark:${page.view.turn.mark}`] = 1;
  const { view } = page;
  const all = [...view.servers.flatMap(s => [...s.ice, ...s.root]), ...(view.run?.accessing ? [view.run.accessing] : [])];
  const piles = hiddenPiles(state, side);
  for (const card of all) {
    const code = card.card_id || card.title ? ourCard(card)?.code : undefined;
    const here = ids[card.oid] ? findCardAnywhere(state, ids[card.oid]) : undefined;
    if (!code || (here && here.cardCode === code)) continue;
    const real = piles.flat().find(c => c.cardCode === code);
    if (!real) continue;
    if (here) [here.cardCode, real.cardCode] = [real.cardCode, here.cardCode];
    else if (view.run?.accessing === card) for (const pile of piles) if (pile.includes(real)) pile.unshift(...pile.splice(pile.indexOf(real), 1));
  }
  // Cards the Runner met in HQ or R&D are there, R&D's on top
  if (side === 'runner' && before.activeRun) {
    const { hq, rd } = state.corp;
    const top: CardInstance[] = [];
    for (const title of accessedIn(lines)) {
      const code = ourCard({ title })?.code;
      const inHq = hq.find(c => c.cardCode === code);
      const at = rd.findIndex(c => c.cardCode === code);
      if (before.activeRun.server === 'rd' && at >= 0) top.push(...rd.splice(at, 1));
      else if (before.activeRun.server === 'hq' && !inHq && at >= 0 && hq.length > 0) [hq[0].cardCode, rd[at].cardCode] = [rd[at].cardCode, hq[0].cardCode];
    }
    rd.unshift(...top);
  }
  // Our cards in sight now that were not before came off the top of our deck, those the question names after them
  const deck = side === 'corp' ? state.corp.rd : state.runner.stack;
  const { runner, corp } = view;
  const ours = side === 'corp' ? [...corp.score_area, ...view.servers.flatMap(s => [...s.ice, ...s.root]), ...view.archives] : [...runner.rig, ...runner.heap];
  const inSight = [...ours, ...(view.hosted ?? []), ...(view.play_area ?? []), ...(view.removed ?? []), ...view.hand].flatMap(c => (c.card_id || c.title ? (ourCard(c)?.code ?? []) : []));
  const inDeck = new Map<string, number>();
  for (const c of deck) inDeck.set(c.cardCode, (inDeck.get(c.cardCode) ?? 0) + 1);
  const spare = new Map<string, number>();
  for (const code of inSight) spare.set(code, (spare.get(code) ?? 0) + 1);
  const unplaced = (view.prompt?.options ?? []).filter(o => !(o.card_oid && ids[o.card_oid]));
  const named = unplaced.flatMap(o => (o.card_id || o.card_title ? (ourCard({ card_id: o.card_id, title: o.card_title })?.code ?? []) : []));
  // A card named only in an option's words, or on the log's line of what we looked at
  const spoken = namedInDeck(deck, { id: '', kind: '', options: unplaced }, lines).map(c => c.cardCode);
  const total = countCopies(before, side);
  const top: CardInstance[] = [];
  const draw = (code: string) => {
    const at = deck.findIndex(c => c.cardCode === code);
    if (at >= 0) top.push(...deck.splice(at, 1));
  };
  for (const [code, n] of spare) for (let i = 0; i < n - ((total.get(code) ?? 0) - (inDeck.get(code) ?? 0)); i++) draw(code);
  // In the order the page lists them, as they were met; those only looked at lie under the ones we drew
  top.sort((a, b) => inSight.indexOf(a.cardCode) - inSight.indexOf(b.cardCode));
  for (const code of [...named, ...spoken.filter(c => !named.includes(c))]) draw(code);
  deck.unshift(...top);
  return state;
}

/** How many copies of each of `side`'s cards the board holds, wherever they are. */
function countCopies(state: GameState, side: SideCode): Map<string, number> {
  const out = new Map<string, number>();
  const { corp, runner } = state;
  const add = (cards: CardInstance[]) => {
    for (const c of cards) {
      if (cardDef(c).side_code === side) out.set(c.cardCode, (out.get(c.cardCode) ?? 0) + 1);
      add(c.hostedCards ?? []);
    }
  };
  for (const zone of [corp.hq, corp.rd, corp.archives.faceUp, corp.archives.faceDown, corp.scoreArea, corp.lockdown ? [corp.lockdown] : [], ...Object.values(corp.servers).flatMap(s => [s.ice, s.root]), runner.grip, runner.stack, runner.heap, runner.scoreArea, ...Object.values(runner.rig), state.removedFromGame, state.setAside ?? []]) add(zone);
  return out;
}

/** The run phases of the page once the run is successful. */
const reached = new Set(Object.entries(WORDS.phases).flatMap(([theirs, ours]) => (ours === 'access' ? [theirs] : [])));

/** Plays on past the opponent's windows, which the page has already closed: a card they rezzed there is rezzed here. */
function passFor(state: GameState, page: DsPage, ids: Record<string, string>, side: SideCode): GameState {
  const rezzed = new Set(page.view.servers.flatMap(s => [...s.ice, ...s.root]).filter(c => c.rezzed).map(c => ids[c.oid]));
  for (let i = 0; i < 40; i++) {
    const acting = actingSide(state);
    // Our own step to the server, which the page took without asking
    if (acting === side && side === 'runner' && !activePrompt(state) && state.activeRun?.phase === 'approach_server' && !!page.view.run && reached.has(page.view.run.phase)) {
      state = executeAction(state, { type: 'CONTINUE_RUN', player: 'runner' });
      continue;
    }
    // Past a window of theirs only: their own moves are for the next page to show
    if (!acting || acting === side || activePrompt(state) || !state.priority) return state;
    const rez = getLegalActions(state, acting).find(a => a.type === 'REZ_CARD' && rezzed.has(a.cardInstanceId));
    state = executeAction(state, rez ?? { type: state.priority.step === 'corp_draw' ? 'START_TURN' : 'PASS', player: acting } as GameAction);
  }
  return state;
}

/** The title of a card of the board, for a log or a report. */
export const titleOf = (state: GameState, instanceId: string): string => {
  const card = findCardAnywhere(state, instanceId);
  return card ? cardDef(card).title : instanceId;
};
