import { CardInstance, GameState } from '../../core';
import { iceStop } from '../iceValues';
import { iceCost } from '../runs';
import { iceAdvanceWorth } from '../effectValues';

/**
 * The Corp's card-specific rules, with the card codes they name. Each reads the Corp's own cards and the
 * public board only (10.2.2a). The list of exports may only shrink (tests/codeHealth.test.ts).
 */

// What is left is a price, not a rule: no card rule picks over the look-ahead.

/** What an advance on ice is worth (iceAdvanceWorth on the Runner's cost to get past it; Pharos, Syailendra and the like). */
export function iceAdvanceValue(state: GameState, card: CardInstance): number {
  const at = (n: number) => Math.min(iceStop(state), iceCost(state, { ...card, isRezzed: true, advancementCounters: n }));
  return iceAdvanceWorth(state, card, at);
}
