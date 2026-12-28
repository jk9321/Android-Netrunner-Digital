import type { GameState } from '../core';
import { cardRate, handFilter } from './valueModel';

/*
 * Cards an effect draws for the Runner now (a trash reward's draw, a run's success draw): what they add to the grip the
 * Runner keeps. The one owner of that quantity; the hand's own worth on a board stays ownHandValue's.
 */

/**
 * `n` cards an effect draws for the Runner now, at grip `grip` with `clicks` clicks left: none from an empty stack (the
 * engine draws only the cards there are); a drawn card is kept while grip + drawn - clicks stays within the hand size,
 * each click left playing one card (a stated approximation), the rest discarded at the end of the turn (rules 5.7.2a,
 * 4.3.6). A kept card at the deck's card rate (cardRate, 'now'), the first card over the limit at handFilter (the worst
 * card goes, the slot ownHandValue gives it), the rest 0. `grip` is the grip at the draw (the walk's, after its ice's
 * damage), never the board's grip.
 */
export function effectDrawWorth(state: GameState, n: number, grip: number, clicks: number): number {
  const drawn = Math.min(n, state.runner.stack.length);
  if (drawn <= 0) return 0;
  const room = state.runner.handSizeLimit - (grip - clicks);
  let worth = 0;
  for (let i = 0; i < drawn; i++) worth += i < room ? cardRate(state, 'runner', 'now') : i === room ? handFilter() : 0;
  return worth;
}
