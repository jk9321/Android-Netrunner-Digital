import { CardInstance, GameState } from '../../core';
import { iceStop } from '../iceValues';
import { iceCost } from '../runs';
import { iceAdvanceWorth } from '../effectValues';

/**
 * The Corp's card-specific rules (Step 4 Stage C4, spec-step4-corp-core.md 2.1; tuning ladder lever 5), moved word for
 * word from the ranking (corpAI.ts) with the card codes they already named. Each reads the Corp's own cards and the
 * public board only (10.2.2a). The list of exports may only shrink (tests/codeHealth.test.ts).
 */

// Untangle U-M deleted the card rules that picked over the look-ahead: overAdvance and trapAdvanceCap (commit 1, C2, C3),
// isPettyCash and advancesAsIce (commit 4, C1, C4). What is left is a price, not a rule.

/** What an advance on ice is worth (iceAdvanceWorth on the Runner's cost to get past it; Pharos, Syailendra and the like). */
export function iceAdvanceValue(state: GameState, card: CardInstance): number {
  const at = (n: number) => Math.min(iceStop(state), iceCost(state, { ...card, isRezzed: true, advancementCounters: n }));
  return iceAdvanceWorth(state, card, at);
}
