import { CardInstance, GameAction, GameState, HIDDEN_RUNNER, activePrompt, cardDef, executeAction, getLegalActions, isLegalAction, maxHandSize } from '../core';
import type { Agent } from './agent';
import { placesCountersOf, stolenPointsOf } from './cards';
import { serverHold } from './corp/hold';
import { ownTurnDamage } from './damageClock';
import { evaluate } from './evaluate';
import { GameRunner } from './playout';
import { answerPrompt } from './prompts';
import { noteSwallowed } from './stepCounts';
import { stealWins } from './valueModel';
import { SearchBudget, couldKillNextTurn, turnStartDamage, winFromStartAction } from './winNow';

/**
 * Setting up a kill for the Corp's next turn: which play now leaves a board whose next turn wins from its start
 * (winNow.ts winFromStartAction). It only names candidates and says whether a board wins; the look-ahead plays the Runner's
 * turn and judges them (simpleCorp.ts), so nothing here prices anything. Owner of "can the Corp win next turn".
 */
export const NEXT_TURN_WIN = {
  /** Positions all the questions of one decision may take together (winNow.ts SearchBudget). */
  positions: 8000,
  /** Positions one question may take, so a board with no win leaves the rest theirs (measured: a win took up to 1,573 on 16 boards). */
  each: 2000,
  /** Engine steps the hand-over of a turn may take (both sides' prompts and windows). */
  steps: 80,
};

/** The Corp takes credits with the clicks it has left and ends its turn (its discard aroundKill's, as keepKill plays it, unpriced); the Runner takes credits and ends its own. */
const idle = (side: 'corp' | 'runner'): Agent => ({
  side,
  chooseAction: s => {
    if (activePrompt(s)) return (side === 'corp' ? aroundKill(s, 0) : undefined) ?? answerPrompt(s, side);
    const legal = getLegalActions(s, side);
    const of = (type: GameAction['type']) => legal.find(a => a.type === type);
    return of('GAIN_CREDIT') ?? of('END_TURN') ?? of('PASS') ?? of('START_TURN') ?? legal[0];
  },
});

const firesAtStart = (state: GameState, card: CardInstance) => turnStartDamage(state, card) !== null;

const blank = (c: CardInstance): CardInstance => ({ instanceId: c.instanceId, cardCode: HIDDEN_RUNNER, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] });

/**
 * The Corp's next turn as it begins if the Runner's turn does nothing but refill its grip to its hand limit (cards
 * counted, not guessed: every card in it is blank, so no ability of a guessed card is in the way of the kill): the
 * engine plays the hand-over, so a card that acts at a turn's end or beginning does (Nihilo Agent's tag). The engine stops
 * in the window before the draw only where the Corp has something to do there, else at a card's question or after the draw.
 * Null when the game ends first.
 */
function nextStart(state: GameState): GameState | null {
  const { grip, stack } = state.runner;
  const drawn = Math.min(stack.length, Math.max(0, maxHandSize(state, 'runner') - grip.length));
  const full: GameState = { ...state, runner: { ...state.runner, grip: [...grip, ...stack.slice(0, drawn)].map(blank), stack: stack.slice(drawn) } };
  const game = new GameRunner(full, { corp: idle('corp'), runner: idle('runner') }, true);
  try {
    for (let i = 0; i < NEXT_TURN_WIN.steps && !game.state.winner; i++) {
      if (game.state.turnNumber > state.turnNumber) return game.state;
      if (!game.step()) return null;
    }
  } catch (e) {
    noteSwallowed(e, 'nextTurnWin');
  }
  return null;
}

/**
 * Whether the Corp's turn beginning on `start` wins, `end` being the board its last turn ended on. Asked only where a kill
 * could be there (couldKillNextTurn): a win on points alone is not looked for. A card that came to HQ since `end` (the draw,
 * where the engine has taken it already) is not in the line: the Corp can't know it (10.2.2b).
 */
export function winsFromStart(start: GameState, end: GameState, budget: SearchBudget): boolean {
  if (start.winner || start.activePlayer !== 'corp' || !couldKillNextTurn(start, start.runner.grip.length)) return false;
  const held = new Set(end.corp.hq.map(c => c.instanceId));
  const known: GameState = { ...start, corp: { ...start.corp, hq: start.corp.hq.filter(c => held.has(c.instanceId)) } };
  const own: SearchBudget = { left: Math.min(NEXT_TURN_WIN.each, budget.left) };
  const given = own.left;
  const wins = !!winFromStartAction(known, false, own);
  budget.left -= given - own.left;
  return wins;
}

const winsNext = (state: GameState, budget: SearchBudget): boolean => {
  const start = nextStart(state);
  return !!start && winsFromStart(start, state, budget);
};

/** A card in HQ a kill next turn can be made of: it deals damage on the Corp's turn or as it begins, or places the counters that score one that does. */
const killCard = (state: GameState, card: CardInstance): boolean =>
  ownTurnDamage({ ...state, runner: { ...state.runner, tags: Infinity } }, card.cardCode) > 0 || firesAtStart(state, card) || !!placesCountersOf(card.cardCode);

/**
 * A discard to hand size that keeps every kill card (killCard): the others go, those `worth` rates least first (hand order
 * without it), an agenda only when nothing else is left and at most `agendas` of them (Jeff's Archives rule). Undefined at
 * another prompt, or where too few other cards are held.
 */
function aroundKill(state: GameState, agendas: number, worth?: (card: CardInstance) => number): GameAction | undefined {
  const prompt = activePrompt(state);
  if (prompt?.kind !== 'discard' || prompt.side !== 'corp') return undefined;
  const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
  const others = state.corp.hq.filter(c => !killCard(state, c)).map(c => ({ c, last: isAgenda(c) ? 1 : 0, worth: worth?.(c) ?? 0 }));
  const out = others.sort((a, b) => a.last - b.last || a.worth - b.worth).slice(0, prompt.count);
  if (out.length < prompt.count || out.filter(x => x.last).length > agendas) return undefined;
  const answer: GameAction = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'discard', cardInstanceIds: out.map(x => x.c.instanceId) } };
  return isLegalAction(state, answer) ? answer : undefined;
}

/**
 * The Corp's discard to hand size: `answer`, unless it throws away a kill next turn that another (aroundKill) keeps, with
 * no agenda more in Archives. A card's worth there is what evaluate loses with it out of the hand.
 */
export function keepKill(state: GameState, answer: GameAction, budget: SearchBudget): GameAction {
  if (budget.left <= 0 || answer.type !== 'RESOLVE_PROMPT' || answer.choice.kind !== 'discard' || activePrompt(state)?.side !== 'corp') return answer;
  const gone = new Set(answer.choice.cardInstanceIds);
  const thrown = state.corp.hq.filter(c => gone.has(c.instanceId));
  if (!thrown.some(c => killCard(state, c)) || !couldKillNextTurn(state, maxHandSize(state, 'runner'))) return answer;
  if (winsNext(executeAction(state, answer), budget)) return answer;
  const without = (c: CardInstance) => -evaluate({ ...state, corp: { ...state.corp, hq: state.corp.hq.filter(x => x !== c) } }, 'corp');
  const other = aroundKill(state, thrown.filter(c => cardDef(c).type_code === 'agenda').length, without);
  return other && winsNext(executeAction(state, other), budget) ? other : answer;
}

/**
 * Whether a remote leaves out an agenda whose steal wins the Runner the game (stealWins, 10.3.1c) where the ice does not
 * hold over its turn (serverHold): waiting a turn to kill is then no plan (Jeff's match-point rule).
 */
export const risksTheGame = (state: GameState): boolean =>
  Object.values(state.corp.servers).some(
    v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda' && stealWins(state, stolenPointsOf(c.cardCode, v.id))) && !serverHold(state, v.id, { when: 'runnerTurn' }).holds,
  );

/** Whether the board carries a set-up kill: an unrezzed root card that fires as the Corp's turn begins. */
export const killBegun = (state: GameState): boolean => Object.values(state.corp.servers).some(v => v.root.some(c => !c.isRezzed && firesAtStart(state, c)));

/**
 * The plays that set up a kill for next turn against a full grip: `wait`, nothing but credits this turn; `install`, the
 * first of the fewest installs of cards from HQ that fire as a turn begins, each in a new remote. Either is left out where
 * its board does not win next turn or risksTheGame.
 */
export function killSetups(state: GameState, budget: SearchBudget): { wait: boolean; install?: GameAction } {
  if (!couldKillNextTurn(state, maxHandSize(state, 'runner'))) return { wait: false };
  const good = (s: GameState) => winsNext(s, budget) && !risksTheGame(s);
  const wait = good(state);
  let board = state;
  let install: GameAction | undefined;
  while (board.corp.clicks > 0) {
    const next = getLegalActions(board, 'corp').find(a => {
      const card = a.type === 'INSTALL_CARD' && a.asNewRemote && !a.trashFirst?.length ? board.corp.hq.find(c => c.instanceId === a.cardInstanceId) : undefined;
      return !!card && firesAtStart(board, card);
    });
    if (!next || !isLegalAction(board, next)) break;
    install ??= next;
    board = executeAction(board, next);
    if (good(board)) return { wait, install };
  }
  return { wait };
}
