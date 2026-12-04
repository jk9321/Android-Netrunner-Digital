import { GameAction, GameState } from '../../core';

/**
 * The Runner's decision during a run where the walk refuses (tracker F142; the walk decides every run: runner/inRun.ts
 * walkRunAction, continuing at a toll-free server approach): the run going on, else the first legal action. The red
 * team's frozen copy of the old policy is tests/helpers/redTeamRun.ts.
 */
export function runAction(_state: GameState, legal: GameAction[]): GameAction | undefined {
  return legal.find(a => a.type === 'CONTINUE_RUN') ?? legal[0];
}
