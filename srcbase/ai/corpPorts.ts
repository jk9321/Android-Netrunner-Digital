import type { CardInstance, GameState } from '../core';

/**
 * The one seam where the valuation layer and prompts.ts read Corp owners: readers of the owners, not
 * copies. corpPortOwners.ts fills it once as it loads, so corp/ sits in no import cycle. An unset port throws; no fallback.
 * keep and holdingRezIds: corp/rezMoney.ts.
 * letIn: the let-in owner (corp/rez.ts letInValue), for prompts.ts's trace bid.
 * runWorth: the Corp's value of a run at its breach, or just ended (corp/rez.ts runWorth), for psiBid.ts.
 * runStands: where the Runner stands in a run and the hold owner's verdict from there (corp/hold.ts, its walk key with
 * it); runLoss: what letting the Runner in takes (corp/pools.ts). Both for prompts.ts's run term.
 * iceServers: the server the clean-sheet Corp's ice steps would install an ice on (simpleCorp.ts rulesIceServers), for
 * the price of an ice in R&D (handValues.ts placedIce).
 * centralOrder: HQ and R&D in the ice fallback's order (iceFit.ts thinnestCentrals), for prompts.ts's tie between
 * an ice install prompt's servers.
 * rezCostAnswer: the way an ice's rez cost is paid (rezPayment.ts, the counts' way too), for prompts.ts.
 * rezPaid: what a rez takes from the Corp's pool and pays back (rezPayment.ts rezSetCost), for the rez budget (iceValues.ts).
 */
export interface CorpPorts {
  keep(state: GameState): number;
  holdingRezIds(state: GameState): Record<string, string[]>;
  runStands(state: GameState, server: string): { key: string; verdict(): 'in' | 'out' } | null;
  runLoss(state: GameState): number;
  /** The let-in owner (corp/rez.ts letInValue): the Corp's value of letting the run under way in; undefined with none. */
  letIn(state: GameState): number | undefined;
  /** The Corp's value of a board whose run is at its breach (letIn) or over (corp/rez.ts runWorth). */
  runWorth(state: GameState): number;
  iceServers(state: GameState, card: CardInstance): string[];
  centralOrder(state: GameState, card: CardInstance): string[];
  /** The answer to an ice's own rez-cost prompt with a forfeit for part of the cost (rezPayment.ts rezCostAnswer), or undefined. */
  rezCostAnswer(state: GameState): string | undefined;
  /** The pool credits rezzing `ice` takes with `credits` to spend, what it pays back, and the agendas it forfeits (rezPayment.ts rezSetCost). */
  rezPaid(state: GameState, ice: CardInstance, credits: number): { pool: number; back: number; forfeits: string[] };
}
const unset = (name: string) => (): never => {
  throw new Error(`corpPorts.${name} is not registered: src/ai/corpPortOwners.ts (which fills it from corp/) has not loaded; import src/ai, not one module alone`);
};
export const corpPorts: CorpPorts = { keep: unset('keep'), holdingRezIds: unset('holdingRezIds'), runStands: unset('runStands'), runLoss: unset('runLoss'), letIn: unset('letIn'), runWorth: unset('runWorth'), iceServers: unset('iceServers'), centralOrder: unset('centralOrder'), rezCostAnswer: unset('rezCostAnswer'), rezPaid: unset('rezPaid') };
export const registerCorpPorts = (ports: CorpPorts): void => void Object.assign(corpPorts, ports);
