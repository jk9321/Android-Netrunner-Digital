import type { CardInstance, GameState } from '../../core';
import type { TollFacts } from '../cards/types';
import type { WalkStart } from '../corp/hold';
import type { WalkBoard, WalkIce, WalkState, WalkTarget } from './traversal';

/**
 * The seam through which the
 * Runner's reading (runner/walkView.ts) reads the shared gathering, so runner/ imports nothing of corp/hold.ts and no
 * play path through the Runner's question can close a `runs -> runner -> corp/hold -> runs` cycle.
 *
 * A port, not a move: the gathering reads valuation-layer values (breakPlans.ts breakPlans,
 * bypassModes, plannedSubroutines, subroutineFacts, runFirstIceUses, bioroidBreakClicks; valueModel's memo; pricing's
 * plan; nextTurnMoney's hosted), and src/ai/walk imports no value from the rest of src/ai (tests/codeHealth.test.ts). The
 * bodies stay in corp/hold.ts, which registers them once as it loads (as corpPortOwners.ts fills corpPorts). An
 * unset port throws: no fallback.
 */
export interface Gathering {
  walkStart(state: GameState, runnerTurn: boolean, fresh?: boolean, picked?: string[]): WalkStart;
  walkIce(state: GameState, start: WalkStart, ice: CardInstance[]): WalkIce[];
  walkBoard(state: GameState, start: WalkStart, targets: WalkTarget[]): WalkBoard;
  firstState(state: GameState, start: WalkStart, clicks: number, corp: number, servers?: string[]): WalkState;
  fitMasks(board: GameState, serverId: string): number[] | undefined;
  serverTolls(state: GameState, server: string, thisRun: boolean): TollFacts[];
  subroutineChoice(state: GameState): boolean;
}

const unset = (name: string) => (): never => {
  throw new Error(`walk/gathering.${name} is not registered: src/ai/corp/hold.ts (which fills it) has not loaded; import src/ai, not one module alone`);
};

export const gathering: Gathering = {
  walkStart: unset('walkStart'),
  walkIce: unset('walkIce'),
  walkBoard: unset('walkBoard'),
  firstState: unset('firstState'),
  fitMasks: unset('fitMasks'),
  serverTolls: unset('serverTolls'),
  subroutineChoice: unset('subroutineChoice'),
};

export const registerGathering = (g: Gathering): void => void Object.assign(gathering, g);
