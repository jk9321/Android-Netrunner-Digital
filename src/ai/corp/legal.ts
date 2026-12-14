import { GameAction, GameState, findCardAnywhere, getLegalActions } from '../../core';
import { settled, takesFromRd } from '../prompts';
import { memo, selfDecks } from '../valueModel';
import { frameKeys, pricing } from '../pricing';
import { tally } from '../diagnostics';

/**
 * The Corp's legal list as its layers read it: the engine's (legalActions.ts) less the actions that deck the Corp, the
 * no-self-deck guard's action seam (Jeff 12-14). Read by the decision (corp/core.ts decideIn: the order, the look-ahead's
 * intake and the money step), the order's default list (corpAI.ts rankMainActions: the planner's playouts), the money
 * step (incomeLine.ts moneyPick) and the two-turn line's steps (corp/lines.ts legalShape). winNow and scoreNow read the
 * engine's list: their lines never change R&D.
 */

/**
 * Whether the action could take a card from R&D, from the engine's facts: a click draw, or a play, use, rez or score of a
 * card whose text draws or reaches into R&D (prompts.ts takesFromRd). Any other action is kept without a simulation.
 */
function mayDraw(state: GameState, action: GameAction): boolean {
  if (action.type === 'DRAW_CARD') return true;
  if (action.type !== 'PLAY_OPERATION_OR_EVENT' && action.type !== 'USE_ABILITY' && action.type !== 'REZ_CARD' && action.type !== 'SCORE_AGENDA') return false;
  const card = findCardAnywhere(state, action.cardInstanceId);
  return !!card && takesFromRd(card.cardCode);
}

/**
 * Whether the Corp may take `action` on `state` by the guard: false when, played out with the prompts it opens answered as
 * each side answers them (prompts.ts settled; the Corp's own answers already keep clear of a deck-out where one can,
 * keptAnswer), it decks the Corp (valueModel.ts selfDecks: rules 1.7.2c, 4.2.7b, 5.6.1d-e) and does not win first. Read
 * on the deciding Corp's view (R&D's size is public, rule 10.2.2a), remembered per board and pricing frame (memo).
 */
export function kept(state: GameState, action: GameAction): boolean {
  if (!mayDraw(state, action)) return true;
  return memo(state, `kept:${frameKeys().context}:${JSON.stringify(action)}`, () => {
    const after = settled(state, action, 'corp legal');
    return !after || !selfDecks(state, after);
  });
}

/** `legal` (the engine's list on the real board) less the actions the guard refuses, read on `view` (kept). */
export function keptActions(view: GameState, legal: GameAction[]): GameAction[] {
  const out = legal.filter(a => kept(view, a));
  if (out.length < legal.length) {
    tally('selfDeck', 'actions', legal.length - out.length);
    if (!pricing().frozen) tally('selfDeck', 'realActions', legal.length - out.length);
  }
  return out;
}

/** The Corp's legal list on `state` by the guard (keptActions on the board itself). */
export const corpLegal = (state: GameState): GameAction[] => keptActions(state, getLegalActions(state, 'corp'));
