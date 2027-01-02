import { activePrompt, getCardDefinition, getLegalActions, type CardInstance, type GameAction, type GameState } from '../core';
import { maxHandSize } from '../core/engine/cardEffects';
import { hiddenFromRunner } from '../core/engine/helpers';
import { CARDS } from './cards';
import { changesIce } from './keptInstall';
import { pricing } from './pricing';
import { discardQuestion, simulate } from './promptOutcome';
import { runnerPorts } from './runnerPorts';
import type { RunnerMemory } from './runs';
import { searchDeck } from './effectValues';
import { idleDiscards, landing, searchPlay, searchWaits, usedAnswers } from './searchUse';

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
 * In a deck built around search cards (effectValues.ts searchDeck) a card that searches as it is installed (Muse) waits for a use too,
 * asked at the same places (searchUse.ts); there the discard to hand size is asked as well.
 * The deciding Runner's only: the Runner a Corp decision imagines plays without it. Nothing is priced here.
 */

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
  if (action.type !== 'INSTALL_CARD' || !applies(state)) return false;
  if (searchDeck(state) && searchPlay(state, action)) return searchWaits(state, action, memory);
  const card = state.runner.grip.find(c => c.instanceId === action.cardInstanceId);
  if (!card || !landing(card)) return false;
  const saved = !!CARDS[state.runner.identity.cardCode]?.discardInstall;
  if (!saved && state.runner.clicks === 1 && state.runner.grip.length > maxHandSize(state, 'runner')) return false;
  const after = simulate(state, action);
  return !!after && !activePrompt(after) && landed(state, after).some(c => !usedByRun(after, c, memory));
}

/** The answers to a Runner's search that fetch no program too soon, as a filter for the generic answer; undefined where none does. */
export function landingAnswers(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined {
  const prompt = activePrompt(state);
  if (prompt?.side !== 'runner' || !applies(state)) return undefined;
  if (searchDeck(state)) {
    // Where no answer has a use, a program too soon still waits (below)
    const kept = 'source' in prompt && CARDS[prompt.source.cardCode]?.installSearch ? usedAnswers(state, memory) : idleDiscards(state, memory);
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
