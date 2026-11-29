import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { positionKey } from '../src/ai/turnPlanner';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

/**
 * R-C1 W2 (brief rc1-w2-readers-move.md, seam table: turnPlanner.ts positionKey): the Runner's key gains the walk's
 * inputs (tags, the rig's counters, the Corp's credits, the ice with its rez state); the Corp's key is unchanged.
 */
const board = (): GameState => {
  const s = newGame();
  installIceForTest(s, '30072', 'hq');
  installProgramForTest(s, '30006');
  startRunnerTurn(s);
  return s;
};
// The Corp's key as it was before W2 (turnPlanner.ts at beta e1efe7e), written out
const corpKeyBefore = (state: GameState): string => {
  const board = Object.values(state.corp.servers).map(s => s.id + ':' + [...s.ice, ...s.root].map(c => c.instanceId + (c.isRezzed ? 'r' : '') + (c.advancementCounters ?? 0)).join(','));
  return `${state.id}|${state.turnNumber}|${state.corp.clicks}|${state.corp.credits}|${state.corp.hq.map(c => c.instanceId).join(',')}|${board.join(';')}|${state.corp.score}|${state.runner.score}`;
};

describe('positionKey (R-C1 W2)', () => {
  it("keeps the Corp's key as it was", () => {
    const s = board();
    expect(positionKey(s, 'corp')).toBe(corpKeyBefore(s));
    const t = structuredClone(s);
    t.runner.tags = 2;
    t.runner.rig.programs[0].tokens = { virus: 1 };
    expect(positionKey(t, 'corp')).toBe(positionKey(s, 'corp'));
  });

  it("moves the Runner's key with its tags, the rig's counters, the Corp's credits and an ice's rez", () => {
    const s = board();
    const base = positionKey(s, 'runner');
    const edits: ((t: GameState) => void)[] = [
      t => void (t.runner.tags = 1),
      t => void (t.runner.rig.programs[0].tokens = { power: 2 }),
      t => void (t.corp.credits += 1),
      t => void (t.corp.servers.hq.ice[0].isRezzed = !t.corp.servers.hq.ice[0].isRezzed),
    ];
    for (const edit of edits) {
      const t = structuredClone(s);
      edit(t);
      expect(positionKey(t, 'runner')).not.toBe(base);
    }
    expect(positionKey(structuredClone(s), 'runner')).toBe(base);
  });
});
