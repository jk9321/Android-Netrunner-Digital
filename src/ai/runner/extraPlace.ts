import { type GameAction, type GameState, cardDef } from '../../core';
import { isIcebreaker } from '../../core/engine/ice';
import type { ScoredAction } from '../agent';
import { CARDS } from '../cards';
import { isEcon } from '../evaluate';
import { allottedClicks } from '../nextTurnMoney';

type PlayKind = 'breaker' | 'program' | 'hardware' | 'resource' | 'event';

/**
 * What a main-phase action puts to use from the grip: an install by its card's kind (one made over trashed programs, runnerAI.ts
 * makeRoomInstalls, counts), or an event that is not mainly money (evaluate.ts isEcon; a run event counts). Undefined for anything
 * else, an install through a card's ability or from the heap or stack among them.
 */
function playKind(state: GameState, action: GameAction): PlayKind | undefined {
  if (action.type !== 'INSTALL_CARD' && action.type !== 'PLAY_OPERATION_OR_EVENT') return undefined;
  const card = state.runner.grip.find(c => c.instanceId === action.cardInstanceId);
  if (!card) return undefined;
  const type = cardDef(card).type_code;
  if (type === 'event') return isEcon(card) ? undefined : 'event';
  if (type === 'program') return isIcebreaker(card) ? 'breaker' : 'program';
  return type === 'hardware' || type === 'resource' ? type : undefined;
}

/**
 * A play that draws a card for each click left (CardAI drawsPerClick), on the turn's first click and outside the plays
 * looked at. The quick ranking reads the hand as it stands, with no room for the clicks still to come, so it can't price
 * this play; the playout can.
 */
function firstClickDraw(state: GameState, rest: ScoredAction[]): ScoredAction | undefined {
  if (state.runner.clicks < allottedClicks(state, 'runner')) return undefined;
  const draws = (a: GameAction) => a.type === 'PLAY_OPERATION_OR_EVENT' && state.runner.grip.some(c => c.instanceId === a.cardInstanceId && CARDS[c.cardCode]?.drawsPerClick);
  return rest.find(r => draws(r.action));
}

/**
 * The one place behind the deciding Runner's `first` K plays, played out last (turnPlanner.ts planTurn): the first-click
 * draw, or else the best-ranked play of a kind (playKind) none of the K has. `rest` is the ranking behind `first`.
 */
export function extraPlace(state: GameState, first: ScoredAction[], rest: ScoredAction[]): ScoredAction | undefined {
  const held = new Set(first.map(r => playKind(state, r.action)));
  return (
    firstClickDraw(state, rest) ??
    rest.find(r => {
      const kind = playKind(state, r.action);
      return !!kind && !held.has(kind);
    })
  );
}
