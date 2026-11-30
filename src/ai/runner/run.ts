import { GameAction, GameState } from '../../core';

/**
 * R-B B2 moved the Runner's decision during a run here (runAction, encounterAction, approachClickReserve); since R-C1 W2
 * the walk decides every run (runner/inRun.ts walkRunAction), and this was its refusal fallback (tracker F142). R-C1 CP2 O
 * (B1, brief rc1-cp2-o-overrides.md rev 1b): with the walk continuing at a toll-free server approach, the fallback
 * answered 0 of the run decisions in every context (count run 46503467921: 381 games, deciding, reply, search and
 * rollout), so the encounter code is deleted (with its three unnamed numbers' debt rows). What is left is the run going
 * on, else the first legal action. The red team's frozen copy of the old policy is tests/helpers/redTeamRun.ts.
 */
export function runAction(_state: GameState, legal: GameAction[]): GameAction | undefined {
  return legal.find(a => a.type === 'CONTINUE_RUN') ?? legal[0];
}
