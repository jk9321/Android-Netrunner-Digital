import { type CardInstance, type GameState, getCardScript } from '../core';
import { abilityUsedKey } from '../core/engine/actions/ability';

/**
 * The turn flag of an ice trasher's own once-a-turn lowering (RunFacts.lowerForTrash paid by a tag: Arruaceiras Crew's -2),
 * the engine's own: the card's one once-a-turn ability (tests/iceTrash.test.ts: exactly one a card).
 */
export function loweringFlag(card: CardInstance): string {
  return abilityUsedKey(card.instanceId, getCardScript(card.cardCode)?.abilities?.findIndex(a => a.oncePerTurn) ?? 0);
}
export const loweringSpent = (state: GameState, card: CardInstance): boolean => !!state.turnFlags[loweringFlag(card)];
