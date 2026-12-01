import { CardInstance, GameState } from '../../core';
import { iceStop } from '../iceValues';
import { iceCost } from '../runs';
import { iceAdvanceWorth } from '../effectValues';

/**
 * The Corp's card-specific rules (Step 4 Stage C4, spec-step4-corp-core.md 2.1; tuning ladder lever 5), moved word for
 * word from the ranking (corpAI.ts) with the card codes they already named. Each reads the Corp's own cards and the
 * public board only (10.2.2a). The list of exports may only shrink (tests/codeHealth.test.ts).
 */

const PETTY_CASH = '35081';
const PHAROS = '35076';
const SYAILENDRA = '30063';

/** Petty Cash from HQ: playable only as the turn's first action. */
export const isPettyCash = (state: GameState, a: { type: string; cardInstanceId?: string }): boolean =>
  a.type === 'PLAY_OPERATION_OR_EVENT' && state.corp.hq.find(c => c.instanceId === a.cardInstanceId)?.cardCode === PETTY_CASH;

/** Pharos (+5 strength at 3 counters) and Syailendra (places counters when encountered at 3): ice worth advancing. */
export const advancesAsIce = (card: CardInstance): boolean => card.cardCode === PHAROS || card.cardCode === SYAILENDRA;

/** What an advance on Pharos or Syailendra is worth (iceAdvanceWorth on the Runner's cost to get past it). */
export function iceAdvanceValue(state: GameState, card: CardInstance): number {
  const at = (n: number) => Math.min(iceStop(state), iceCost(state, { ...card, isRezzed: true, advancementCounters: n }));
  return iceAdvanceWorth(state, card, at);
}
