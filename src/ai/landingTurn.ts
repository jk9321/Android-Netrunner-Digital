import { activePrompt, findCardAnywhere, getCardDefinition, getLegalActions, hasKeyword, type CardInstance, type GameAction, type GameState } from '../core';
import { maxHandSize } from '../core/engine/cardEffects';
import { hiddenFromRunner } from '../core/engine/helpers';
import { CARDS } from './cards';
import { certainHit } from './damageClock';
import { changesIce } from './keptInstall';
import { nextTurnClicks } from './nextTurnMoney';
import { type Anchor, pricing } from './pricing';
import { discardQuestion, simulate } from './promptOutcome';
import { planDeck, planGuess, planOn } from './testPlan';
import { sideCards } from './valueModel';
import { answerPrompt } from './prompts';
import { runnerPorts } from './runnerPorts';
import type { RunnerMemory } from './runs';

/**
 * A program that is best on the turn it is installed (CardAI `landingTurn`: Gauss's +3 strength, Euler's 0-credit break) waits for
 * a turn that uses it. On the Runner's own turn, outside a run, an install of one is left out unless the best run of the
 * board it leaves meets ice the Runner has seen that the program breaks, and is worth more with the program than without it.
 * Read by the ranking (runnerAI.ts rankMainActions: the install by click) and by the generic prompt answer (prompts.ts: Muse's and Simulchip's searches).
 *
 * Kept: an install during a run; the free install of a card the discard to hand size threw away (Magdalene, rules 5.7.2a);
 * a last-click install from a hand over its limit, which would lose a card (not with CardAI `discardInstall`, whose identity
 * installs a discarded card without a click); the set-up plays of a steal line, which are judged with that line's own run
 * (runner/stealLine.ts: the answers it keeps are given as the line is played). A held program lost to damage is not counted.
 * The deciding Runner's only: the Runner a Corp decision imagines plays without it. Nothing is priced here.
 */

const landing = (c: CardInstance): boolean => !!CARDS[c.cardCode]?.landingTurn;

/** The programs `after` has in play and `before` has not that are best on the turn they are installed. */
function landed(before: GameState, after: GameState): CardInstance[] {
  const had = new Set(before.runner.rig.programs.map(c => c.instanceId));
  return after.runner.rig.programs.filter(c => !had.has(c.instanceId) && landing(c));
}

/** Whether the best run left this turn on `board` meets ice the Runner has seen of a subtype `card` breaks, and is worth more with it in play than without it. */
function usedByRun(board: GameState, card: CardInstance, memory: RunnerMemory | undefined): boolean {
  if (board.runner.clicks <= 0) return false;
  const servers = getLegalActions(board, 'runner').flatMap(a => (a.type === 'INITIATE_RUN' ? [a.targetServerId] : []));
  const breaks = (server: string) => board.corp.servers[server].ice.some(i => (!hiddenFromRunner(i) || !!memory?.has(i.instanceId)) && changesIce(board, i, card));
  // The runs are the dear question: asked only where some server has ice for it
  if (!servers.some(breaks)) return false;
  const best = runnerPorts.bestServer(board, servers, () => ({ memory }));
  if (!best.server || best.worth <= 0 || !breaks(best.server)) return false;
  const without: GameState = { ...board, runner: { ...board.runner, rig: { ...board.runner.rig, programs: board.runner.rig.programs.filter(c => c.instanceId !== card.instanceId) } } };
  return best.worth > runnerPorts.runWorth(without, best.server, { memory });
}

const applies = (state: GameState): boolean => pricing().rootSide === 'runner' && !pricing().stealSearch && state.activePlayer === 'runner' && !state.activeRun;

/** Whether `action` installs a program that waits for a turn that uses it (the ranking leaves it out). */
export function landsTooSoon(state: GameState, action: GameAction, memory: RunnerMemory | undefined): boolean {
  if (!applies(state)) return false;
  if (planOn(state, 'use') && searchPlay(state, action)) return !spared(state, action) && !searchUsed(state, action, memory);
  if (action.type !== 'INSTALL_CARD') return false;
  const card = state.runner.grip.find(c => c.instanceId === action.cardInstanceId);
  if (!card || !landing(card)) return false;
  const saved = !!CARDS[state.runner.identity.cardCode]?.discardInstall;
  if (!saved && state.runner.clicks === 1 && state.runner.grip.length > maxHandSize(state, 'runner')) return false;
  const after = simulate(state, action);
  return !!after && !activePrompt(after) && landed(state, after).some(c => !usedByRun(after, c, memory));
}

/* The plan's `use` (testPlan.ts): a search card needs a use. */

const keptFrom = (c: CardInstance) => CARDS[c.cardCode]?.runFacts?.keptInstall?.from;
const fetcher = (c: CardInstance): boolean => keptFrom(c) === 'stack' || keptFrom(c) === 'heap';
const searcher = (c: CardInstance): boolean => !!CARDS[c.cardCode]?.installSearch;

const decks = new Map<string, boolean>();
/** A deck built around search cards: 3 that search as they are installed (Muse) and 2 or more that fetch a program from the stack or the heap. */
planDeck.is = state => {
  const key = `${state.id}|${state.runner.identity.cardCode}`;
  let is = decks.get(key);
  if (is === undefined) {
    const own = sideCards(state, 'runner');
    decks.set(key, (is = own.filter(searcher).length >= 3 && own.filter(fetcher).length >= 2));
  }
  return is;
};

/** The search card of the hand (Muse) that `action` installs. */
const searchPlay = (state: GameState, action: GameAction): CardInstance | undefined =>
  action.type === 'INSTALL_CARD' ? state.runner.grip.find(c => c.instanceId === action.cardInstanceId && searcher(c)) : undefined;

/** A card of the hand that waiting would lose: to the discard at the end of the turn, or to a hit the Corp can surely deal that the hand survives without the card. */
function spared(state: GameState, action: GameAction): boolean {
  if (action.type !== 'INSTALL_CARD') return false;
  const { grip, clicks, credits } = state.runner;
  if (clicks === 1 && grip.length > maxHandSize(state, 'runner') && !CARDS[state.runner.identity.cardCode]?.discardInstall && thrownAway(state, action.cardInstanceId)) return true;
  const { hit } = certainHit(state, credits);
  return hit > 0 && hit < grip.length;
}

/** Whether the Runner's own discard, were the turn to end here, takes this card (or a copy of it). */
function thrownAway(state: GameState, id: string): boolean {
  const code = state.runner.grip.find(c => c.instanceId === id)?.cardCode;
  return once(`thrown|${code}|${boardKey(state)}`, () => {
    const end = simulate({ ...state, runner: { ...state.runner, clicks: 0 } }, { type: 'END_TURN', player: 'runner' });
    const prompt = end && activePrompt(end);
    if (!end || prompt?.kind !== 'discard' || prompt.side !== 'runner') return false;
    const given = answerPrompt(end, 'runner');
    const gone = given.type === 'RESOLVE_PROMPT' && given.choice.kind === 'discard' ? given.choice.cardInstanceIds : [];
    return gone.some(x => state.runner.grip.find(c => c.instanceId === x)?.cardCode === code);
  });
}

/** What a decision has asked already: every answer that leaves the same board has the same use. */
const asked = new WeakMap<Anchor, Map<string, unknown>>();
function once<T>(key: string, ask: () => T): T {
  const anchor = pricing().anchor;
  if (!anchor) return ask();
  let map = asked.get(anchor);
  if (!map) asked.set(anchor, (map = new Map()));
  if (!map.has(key)) map.set(key, ask());
  return map.get(key) as T;
}
/** A board as a run reads it: the Runner's side by what the cards are, the Corp's ice and cards as they lie. */
const boardKey = (s: GameState): string => {
  const { rig, grip, clicks, credits, tags, heap } = s.runner;
  const card = (c: CardInstance) => [c.cardCode, c.tokens, c.hostedOnId && (rig.programs.find(p => p.instanceId === c.hostedOnId)?.cardCode ?? c.hostedOnId)];
  const names = (l: CardInstance[]) => l.map(c => c.cardCode).sort();
  return JSON.stringify([clicks, credits, tags, names(grip), names(heap), [...rig.programs, ...rig.hardware, ...rig.resources].map(card), s.corp.credits, Object.values(s.corp.servers).map(v => [v.id, ...[...v.ice, ...v.root].map(c => [c.instanceId, c.isRezzed, c.advancementCounters])]), s.runsThisTurn.length, s.turnFlags]);
};

const runnable = (s: GameState): string[] => getLegalActions(s, 'runner').flatMap(a => (a.type === 'INITIATE_RUN' ? [a.targetServerId] : []));
const worthOf = (s: GameState, server: string, memory: RunnerMemory | undefined): number => once(`${server}|${boardKey(s)}`, () => runnerPorts.runWorth(s, server, { memory }));
/** The same board on the Runner's next turn: its clicks, today's credits. */
const nextTurnOf = (s: GameState): GameState => ({ ...s, turnFlags: {}, runsThisTurn: [], runner: { ...s.runner, clicks: nextTurnClicks(s, 'runner') } });

/**
 * Whether a run on `board`, this turn or (`later`) on the next with today's credits, at one of the servers `at`, gains
 * something and is worth more than on the board `without` the cards asked about.
 */
function opensRun(board: GameState, without: GameState, at: (server: string) => boolean, memory: RunnerMemory | undefined, later: boolean): boolean {
  const on = (b: GameState, w: GameState): boolean => {
    if (b.runner.clicks <= 0) return false;
    return runnable(b).some(id => {
      const worth = at(id) ? worthOf(b, id, memory) : 0;
      return worth > 0 && worth > worthOf(w, id, memory);
    });
  };
  // Next turn's question holds this turn's too: the same board and credits, with a whole turn's clicks
  return later ? on(nextTurnOf(board), nextTurnOf(without)) : on(board, without);
}

const seenIce = (s: GameState, memory: RunnerMemory | undefined) => (server: string): CardInstance[] => s.corp.servers[server].ice.filter(i => !hiddenFromRunner(i) || !!memory?.has(i.instanceId));
const withoutCards = (s: GameState, gone: readonly CardInstance[]): GameState => {
  const stays = (c: CardInstance) => !gone.some(g => g.instanceId === c.instanceId);
  return { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.filter(stays), hardware: s.runner.rig.hardware.filter(stays) } } };
};

/** Whether the program `card` a search put into play on `board` is used by a run (Gauss and Euler: this turn's only, so never with `atEnd`, the install made as the turn ends). */
function bringsUse(end: GameState, card: CardInstance, memory: RunnerMemory | undefined, atEnd: boolean): boolean {
  if (atEnd && landing(card)) return false;
  const board = planOn(end, 'guess') ? planGuess.board(end) : end;
  const seen = seenIce(board, memory);
  // The cheap question first: a server with seen ice the program is on, or breaks
  const at = (server: string) => seen(server).some(i => (card.hostedOnId === i.instanceId || !hasKeyword(card, 'trojan')) && changesIce(board, i, card));
  if (!Object.keys(board.corp.servers).some(at)) return false;
  return opensRun(board, withoutCards(board, [card]), at, memory, !landing(card));
}

/** An answer without what it trashes to make room. */
const plainKey = (a: GameAction): string => JSON.stringify(a.type === 'RESOLVE_PROMPT' ? { ...a.choice, trashFirst: undefined } : a);
/** The answers to the open prompt told apart by plainKey, each with the fewest cards trashed: what makes room is the install's own question. */
function plainAnswers(s: GameState): Map<string, GameAction> {
  const trashes = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && 'trashFirst' in a.choice ? a.choice.trashFirst?.length ?? 0 : 0);
  const out = new Map<string, GameAction>();
  for (const a of getLegalActions(s, 'runner')) {
    if (a.type !== 'RESOLVE_PROMPT') continue;
    const had = out.get(plainKey(a));
    if (!had || trashes(a) < trashes(had)) out.set(plainKey(a), a);
  }
  return out;
}

/** The boards a search leaves from `state`, its prompts answered every way that differs, until `found` says yes. */
function someEnd(state: GameState, memory: RunnerMemory | undefined, found: (end: GameState) => boolean): boolean {
  const seen = new Set<string>();
  const shown = planOn(state, 'guess') ? planGuess.board(state) : state;
  const known = Object.keys(shown.corp.servers).flatMap(seenIce(shown, memory));
  // The cheap question before any board is made: a program that changes no seen ice
  const idle = (s: GameState, a: GameAction): boolean => {
    if (a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_cards' || a.choice.cardInstanceIds.length !== 1) return false;
    const c = findCardAnywhere(s, a.choice.cardInstanceIds[0]);
    return !!c && getCardDefinition(c.cardCode).type_code === 'program' && !searcher(c) && !known.some(i => changesIce(s, i, c));
  };
  const go = (s: GameState, depth: number): boolean => {
    const prompt = activePrompt(s);
    if (!prompt) return found(s);
    if (prompt.side !== 'runner' || depth >= 5) return false;
    return [...plainAnswers(s).values()].some(a => {
      if (idle(s, a)) return false;
      const after = simulate(s, a);
      if (!after) return false;
      const key = `${activePrompt(after)?.kind}|${boardKey(after)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return go(after, depth + 1);
    });
  };
  return go(state, 0);
}
/** The programs (not the search cards themselves) in play on `after` and not on `before`. */
const brought = (before: GameState, after: GameState): CardInstance[] => {
  const had = new Set(before.runner.rig.programs.map(c => c.instanceId));
  return after.runner.rig.programs.filter(c => !had.has(c.instanceId) && !searcher(c));
};
const endUsed = (before: GameState, memory: RunnerMemory | undefined, atEnd = false) => (end: GameState): boolean => brought(before, end).some(c => bringsUse(end, c, memory, atEnd));

/** Whether the search card `action` plays has a use; `atEnd`: `state` is the next turn's board, and it is installed as this turn ends. */
function searchUsed(state: GameState, action: GameAction, memory: RunnerMemory | undefined, atEnd = false): boolean {
  return once(`use|${atEnd}|${searchPlay(state, action)!.cardCode}|${boardKey(state)}`, () => {
    const after = simulate(state, action);
    return !!after && someEnd(after, memory, endUsed(state, memory, atEnd));
  });
}

/**
 * The discard to hand size of an identity that installs a discarded card (CardAI `discardInstall`): a search card without a
 * use isn't discarded, nor installed from among the discarded, while it is the only copy in the hand; further copies are
 * discarded as any card. Its question is the click's, on the Runner's next turn, of a program installed as this one ends.
 */
function idleDiscards(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const prompt = activePrompt(state);
  if (!CARDS[state.runner.identity.cardCode]?.discardInstall || !prompt) return undefined;
  const free = (c: CardInstance): boolean => ['program', 'hardware'].includes(getCardDefinition(c.cardCode).type_code) && !searcher(c);
  const idle = (on: GameState, c: CardInstance): boolean => {
    const open: GameState = { ...nextTurnOf(on), pendingPrompts: [], turnStep: null };
    return !searchUsed(open, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: c.instanceId }, memory, true);
  };
  if (prompt.kind === 'discard') {
    const { grip } = state.runner;
    const held = grip.filter(searcher);
    if (!held.length || grip.length - 1 < prompt.count || !idle(state, held[0])) return undefined;
    return a => {
      const out = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' ? a.choice.cardInstanceIds : [];
      return held.some(c => !out.includes(c.instanceId));
    };
  }
  if (prompt.kind !== 'effect_cards' || !discardQuestion(state, 'runner')) return undefined;
  const among = prompt.candidateIds.flatMap(id => state.runner.heap.find(c => c.instanceId === id) ?? []);
  const muse = among.find(searcher);
  if (!muse || state.runner.grip.some(searcher) || !among.some(free)) return undefined;
  const back: GameState = { ...state, runner: { ...state.runner, grip: [...state.runner.grip, muse], heap: state.runner.heap.filter(c => c !== muse) } };
  if (!idle(back, muse)) return undefined;
  return a => a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_cards' || !a.choice.cardInstanceIds.some(id => among.some(c => c.instanceId === id && searcher(c)));
}

/** The answers to a Runner's search that fetch no program too soon, as a filter for the generic answer; undefined where none does. */
export function landingAnswers(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const prompt = activePrompt(state);
  if (prompt?.side !== 'runner' || !applies(state)) return undefined;
  if (planOn(state, 'use')) {
    // Where no answer has a use, a program too soon still waits (below)
    const search = 'source' in prompt && !!CARDS[prompt.source.cardCode]?.installSearch;
    const kept = search ? usedAnswers(state, memory) : idleDiscards(state, memory);
    if (kept) return kept;
  }
  if (prompt.kind !== 'effect_cards') return undefined;
  if (discardQuestion(state, 'runner') && getCardDefinition(prompt.source.cardCode).type_code === 'identity') return undefined;
  const held = new Set([...state.runner.grip, ...state.runner.stack, ...state.runner.heap].filter(landing).map(c => c.instanceId));
  if (!prompt.candidateIds.some(id => held.has(id))) return undefined;
  return a => {
    if (a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_cards' || !a.choice.cardInstanceIds.some(id => held.has(id))) return true;
    const after = simulate(state, a);
    return !after || landed(state, after).every(c => usedByRun(after, c, memory));
  };
}

/** The answers to a search whose program a run uses, as a filter; undefined where none does (the search is being made for another reason: the card would have been lost). */
function usedAnswers(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const answers = plainAnswers(state);
  const verdicts = new Map<string, boolean>();
  const used = (a: GameAction): boolean => {
    const key = plainKey(a);
    let v = verdicts.get(key);
    if (v === undefined) {
      const after = simulate(state, answers.get(key) ?? a);
      verdicts.set(key, (v = !!after && once(`answer|${activePrompt(after)?.kind}|${boardKey(after)}`, () => someEnd(after, memory, endUsed(state, memory)))));
    }
    return v;
  };
  return [...answers.values()].some(used) ? used : undefined;
}
