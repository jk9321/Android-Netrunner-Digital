import type { CardInstance, GameState } from '../core';

/**
 * The one seam where the valuation layer and prompts.ts read Corp owners: readers of the owners, not
 * copies. corpAI.ts fills it once as it loads, so corp/ sits in no import cycle. An unset port throws; no fallback.
 * keep and holdingRezIds: corp/rezMoney.ts.
 * runStands: where the Runner stands in a run and the hold owner's verdict from there (corp/hold.ts, its walk key with
 * it); runLoss: what letting the Runner in takes (corp/pools.ts). Both for prompts.ts's run term.
 * iceServers: the servers the Corp's order offers an ice's install at (corp/candidates.ts offeredIceServers), for the
 * price of an ice not installed (handValues.ts placedIce).
 */
export interface CorpPorts {
  keep(state: GameState): number;
  holdingRezIds(state: GameState): Record<string, string[]>;
  runStands(state: GameState, server: string): { key: string; verdict(): 'in' | 'out' } | null;
  runLoss(state: GameState): number;
  iceServers(state: GameState, card: CardInstance): string[];
}
const unset = (name: string) => (): never => {
  throw new Error(`corpPorts.${name} is not registered: src/ai/corpAI.ts (which fills it from corp/) has not loaded; import src/ai, not one module alone`);
};
export const corpPorts: CorpPorts = { keep: unset('keep'), holdingRezIds: unset('holdingRezIds'), runStands: unset('runStands'), runLoss: unset('runLoss'), iceServers: unset('iceServers') };
export const registerCorpPorts = (ports: CorpPorts): void => void Object.assign(corpPorts, ports);
