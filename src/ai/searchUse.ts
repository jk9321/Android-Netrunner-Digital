import { activePrompt, findCardAnywhere, getCardDefinition, getLegalActions, hasKeyword, type CardInstance, type GameAction, type GameState } from '../core';
import { maxHandSize } from '../core/engine/cardEffects';
import { hiddenFromRunner } from '../core/engine/helpers';
import { CARDS } from './cards';
import { certainHit } from './damageClock';
import { searcher } from './effectValues';
import { opensEveryType } from './evaluate';
import { changesIce } from './keptInstall';
import { nextTurnClicks } from './nextTurnMoney';
import { K } from './params';
import { type Anchor, P, pricing } from './pricing';
import { discardQuestion, simulate } from './promptOutcome';
import { abilityOrderAnswer, answerPrompt } from './prompts';
import { runnerPorts } from './runnerPorts';
import type { RunnerMemory } from './runs';
import { overWorkCap } from './turnPlanner';
import { THIRDS, workNow } from './workMeter';

/**
 * A card that searches as it is installed (Muse) needs a use, in a deck built around them (effectValues.ts searchDeck): a run of this turn
 * or the next that gains something and is worth more with the program it brings than without it. Asked by landingTurn.ts
 * (the ranking's installs, the answers to its search and to the discard to hand size), on the Runner's own turn outside
 * a run. Nothing is priced here: every worth is a run's (runnerPorts.runWorth), compared on two boards.
 *
 * A use is also a program that pays credits by its own counters (Coalescence), where no program has a run: cashUse.
 *
 * The runs asked are bounded by the Runner's work cap (turnPlanner.ts overWorkCap), counted on these questions alone over
 * the decision: past it a use not shown yet counts as none, so the card waits.
 */

/** A program best on the turn it is installed (CardAI `landingTurn`: Gauss, Euler). */
export const landing = (c: CardInstance): boolean => !!CARDS[c.cardCode]?.landingTurn;

/** What one decision has asked, by its anchor: the answers, and the work its runs took. */
interface Asked {
  answers: Map<string, unknown>;
  work: number;
}
const decisions = new WeakMap<Anchor, Asked>();
function askedNow(): Asked | undefined {
  const { anchor } = pricing();
  if (!anchor) return undefined;
  let asked = decisions.get(anchor);
  if (!asked) decisions.set(anchor, (asked = { answers: new Map(), work: 0 }));
  return asked;
}
function once<T>(key: string, ask: () => T): T {
  const answers = askedNow()?.answers;
  if (!answers) return ask();
  if (!answers.has(key)) answers.set(key, ask());
  return answers.get(key) as T;
}

/** A board as a run reads it: the Runner's side by what the cards are, the Corp's ice and cards as they lie. */
const boardKey = (s: GameState): string => {
  const { rig, grip, clicks, credits, tags, heap } = s.runner;
  const card = (c: CardInstance) => [c.cardCode, c.tokens, c.hostedOnId && (rig.programs.find(p => p.instanceId === c.hostedOnId)?.cardCode ?? c.hostedOnId)];
  const names = (l: CardInstance[]) => l.map(c => c.cardCode).sort();
  return JSON.stringify([clicks, credits, tags, names(grip), names(heap), [...rig.programs, ...rig.hardware, ...rig.resources].map(card), s.corp.credits, Object.values(s.corp.servers).map(v => [v.id, ...[...v.ice, ...v.root].map(c => [c.instanceId, c.isRezzed, c.advancementCounters])]), s.runsThisTurn.length, s.turnFlags]);
};

const worthOf = (s: GameState, server: string, memory: RunnerMemory | undefined): number =>
  once(`${server}|${boardKey(s)}`, () => {
    const from = workNow();
    const worth = runnerPorts.runWorth(s, server, { memory });
    const asked = askedNow();
    if (asked) asked.work += (workNow() - from) / THIRDS;
    return worth;
  });
/** The same board on the Runner's next turn: its clicks, today's credits. */
const nextTurnOf = (s: GameState): GameState => ({ ...s, turnFlags: {}, runsThisTurn: [], runner: { ...s.runner, clicks: nextTurnClicks(s, 'runner') } });

/** Whether a run on `board` at one of the servers `at` gains something, and more than on the board `without` the card asked about. */
function opensRun(board: GameState, without: GameState, at: (server: string) => boolean, memory: RunnerMemory | undefined): boolean {
  if (board.runner.clicks <= 0) return false;
  return getLegalActions(board, 'runner').some(a => {
    if (a.type !== 'INITIATE_RUN' || !at(a.targetServerId)) return false;
    const worth = worthOf(board, a.targetServerId, memory);
    return worth > 0 && worth > worthOf(without, a.targetServerId, memory);
  });
}

const seenIce = (s: GameState, memory: RunnerMemory | undefined) => (server: string): CardInstance[] => s.corp.servers[server].ice.filter(i => !hiddenFromRunner(i) || !!memory?.has(i.instanceId));

/** Whether a run uses the program `card` a search put into play on `end`: this turn or the next, with today's credits; Gauss and Euler this turn only, so never `atEnd`, installed as the turn ends. */
function bringsUse(end: GameState, card: CardInstance, memory: RunnerMemory | undefined, atEnd: boolean): boolean {
  if (atEnd && landing(card)) return false;
  const seen = seenIce(end, memory);
  // The cheap question first: a server with seen ice the program is on, or breaks
  const at = (server: string) => seen(server).some(i => (card.hostedOnId === i.instanceId || !hasKeyword(card, 'trojan')) && changesIce(end, i, card));
  if (!Object.keys(end.corp.servers).some(at) || overWorkCap('runner', askedNow()?.work ?? 0)) return false;
  // Next turn's question holds this turn's too: the same board and credits, with a whole turn's clicks
  const board = landing(card) ? end : nextTurnOf(end);
  const without: GameState = { ...board, runner: { ...board.runner, rig: { ...board.runner.rig, programs: board.runner.rig.programs.filter(c => c.instanceId !== card.instanceId) } } };
  return opensRun(board, without, at, memory);
}

/** The one answer to a question an install raises and doesn't turn on: which ability resolves first (the engine's order, as in play), and a draw for the turn's first install (RunFacts.firstInstallDraws, LilyPAD), taken. */
export function asideAnswer(state: GameState): GameAction | undefined {
  const order = abilityOrderAnswer(state);
  const prompt = activePrompt(state);
  if (order || prompt?.kind !== 'effect_choice' || !CARDS[prompt.source.cardCode]?.runFacts?.firstInstallDraws) return order;
  return getLegalActions(state, prompt.side).find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId === 'yes');
}

/** An answer without what it trashes to make room. */
const plainKey = (a: GameAction): string => JSON.stringify(a.type === 'RESOLVE_PROMPT' ? { ...a.choice, trashFirst: undefined } : a);
/** The answers to the open prompt told apart by plainKey, each with the fewest cards trashed: what makes room is the install's own question. */
function plainAnswers(s: GameState): Map<string, GameAction> {
  const aside = asideAnswer(s);
  if (aside) return new Map([[plainKey(aside), aside]]);
  const trashes = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && 'trashFirst' in a.choice ? a.choice.trashFirst?.length ?? 0 : 0);
  const out = new Map<string, GameAction>();
  for (const a of getLegalActions(s, 'runner')) {
    if (a.type !== 'RESOLVE_PROMPT') continue;
    const had = out.get(plainKey(a));
    if (!had || trashes(a) < trashes(had)) out.set(plainKey(a), a);
  }
  return out;
}
/** The one card an answer picks. */
const picked = (s: GameState, a: GameAction): CardInstance | undefined =>
  a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 1 ? findCardAnywhere(s, a.choice.cardInstanceIds[0]) : undefined;

/** The prompts one search may open: the program, its ice, an ability beside it. */
const MAX_PROMPTS = 5;
/** Whether one of the boards the search open on `state` can leave has a use for a program it brought; `before`: the board before the search card came down. */
function someUse(state: GameState, before: GameState, memory: RunnerMemory | undefined, atEnd = false): boolean {
  const had = new Set(before.runner.rig.programs.map(c => c.instanceId));
  const seen = new Set<string>();
  const known = Object.keys(state.corp.servers).flatMap(seenIce(state, memory));
  // The cheap question before any board is made: a program that changes no seen ice
  const idle = (s: GameState, a: GameAction): boolean => {
    const c = picked(s, a);
    return !!c && getCardDefinition(c.cardCode).type_code === 'program' && !searcher(c) && !known.some(i => changesIce(s, i, c));
  };
  const go = (s: GameState, depth: number): boolean => {
    const prompt = activePrompt(s);
    if (!prompt) return s.runner.rig.programs.some(c => !had.has(c.instanceId) && !searcher(c) && bringsUse(s, c, memory, atEnd));
    if (prompt.side !== 'runner' || depth >= MAX_PROMPTS) return false;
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

/** A program that pays credits by its own counters (HoldFacts.counterCredits: Coalescence). */
const cashes = (c: CardInstance | undefined): boolean => !!c && !!CARDS[c.cardCode]?.holdFacts?.counterCredits;
/**
 * Jeff's rule for Muse and Coalescence, with a card down that trashes an installed card for its cost (HoldFacts.firstRunTrashForCost:
 * "Knickknack" O'Brian): "Only if I'm real broke", or "if I got my engine online without muse". Broke: under K.brokeCredits
 * once the search card is paid for (`open`, its search open). Online: the installed breakers open every type of ice, so
 * nothing is left that the search has to find.
 */
function cashUse(open: GameState): boolean {
  const { rig, credits } = open.runner;
  if (![...rig.programs, ...rig.hardware, ...rig.resources].some(c => CARDS[c.cardCode]?.holdFacts?.firstRunTrashForCost)) return false;
  return credits < P(K.brokeCredits) || opensEveryType(open);
}

/** The search card of the hand (Muse) that `action` installs. */
export const searchPlay = (state: GameState, action: GameAction): CardInstance | undefined =>
  action.type === 'INSTALL_CARD' ? state.runner.grip.find(c => c.instanceId === action.cardInstanceId && searcher(c)) : undefined;

/** Whether the search card `action` installs has a use; `atEnd`: `state` is the next turn's board, and it is installed as this turn ends. */
function searchUsed(state: GameState, action: GameAction, memory: RunnerMemory | undefined, atEnd = false): boolean {
  return once(`use|${atEnd}|${searchPlay(state, action)!.cardCode}|${boardKey(state)}`, () => {
    let open = simulate(state, action);
    if (!open) return false;
    if (someUse(open, state, memory, atEnd)) return true;
    if (atEnd) return false;
    for (let aside = asideAnswer(open); open && aside; aside = open ? asideAnswer(open) : undefined) open = simulate(open, aside);
    return !!open && cashUse(open) && getLegalActions(open, 'runner').some(a => cashes(picked(open!, a)));
  });
}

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

/** Whether `action` installs a search card of the hand that has no use yet, and that waiting doesn't lose. */
export const searchWaits = (state: GameState, action: GameAction, memory: RunnerMemory | undefined): boolean => !spared(state, action) && !searchUsed(state, action, memory);

/** The answers to a search card's own prompts whose program has a use, as a filter; undefined where none does (the search is being made for another reason: the card would have been lost). */
export function usedAnswers(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const answers = plainAnswers(state);
  const verdicts = new Map<string, boolean>();
  const used = (a: GameAction): boolean => {
    const key = plainKey(a);
    let v = verdicts.get(key);
    if (v === undefined) {
      const after = simulate(state, answers.get(key) ?? a);
      verdicts.set(key, (v = !!after && once(`answer|${activePrompt(after)?.kind}|${boardKey(after)}`, () => someUse(after, state, memory))));
    }
    return v;
  };
  const all = [...answers.values()];
  if (all.some(used)) return used;
  const cash = (a: GameAction) => cashes(picked(state, a));
  return all.some(cash) && cashUse(state) ? cash : undefined;
}

/**
 * The discard to hand size of an identity that installs a discarded card (CardAI `discardInstall`): the only copy of a
 * search card in the hand isn't discarded without a use, and none is installed from among the discarded without one (another
 * of them is, or nothing). Its question is the click's, on the Runner's next turn, of a program installed as this one ends.
 */
export function idleDiscards(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const prompt = activePrompt(state);
  if (!CARDS[state.runner.identity.cardCode]?.discardInstall || !prompt) return undefined;
  const idle = (on: GameState, c: CardInstance): boolean =>
    !searchUsed({ ...nextTurnOf(on), pendingPrompts: [], turnStep: null }, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: c.instanceId }, memory, true);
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
  const search = among.find(searcher);
  if (!search) return undefined;
  const back: GameState = { ...state, runner: { ...state.runner, grip: [...state.runner.grip, search], heap: state.runner.heap.filter(c => c !== search) } };
  if (!idle(back, search)) return undefined;
  return a => a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_cards' || !a.choice.cardInstanceIds.some(id => among.some(c => c.instanceId === id && searcher(c)));
}
