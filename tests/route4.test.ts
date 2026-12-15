import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { STAGE0, raceTop, stage0Budget, stage0Stats, topBudget } from '../src/ai/runnerReply';
import { type PlannerAI, replyRounds } from '../src/ai/turnPlanner';
import { applyReplyEnv } from '../scripts/reply-env';

/**
 * Route 4, arm R (branch ai-tree-teacher, netrunner-ai/teacher-run/builder-step0.md section 3): arm D's deep samples,
 * but after round 0 (STAGE0.r0 deep samples on every line, the common deals 0 .. r0 - 1) only the STAGE0.top lines
 * best by their round-0 mean plus bonus race on to the work target; the pick is among them.
 */

const saved = { ...STAGE0 };
afterEach(() => void Object.assign(STAGE0, saved));

/** Six lines; a deep sample of line i is worth `deep(i, k)`; phase 1 samples are worth 1. Each sample is 1 unit. */
function run(mult: number, deep: (line: number, k: number) => number, cap = 1000, bonus: number[] = [], keys: string[] = []) {
  const asked: { line: number; arm: boolean; from: number }[] = [];
  let units = 0;
  const order = new Map<GameState, number>();
  const ai: PlannerAI = {
    rank: () => [],
    answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
    reply: (st, _leaf, call) => {
      const { from, count } = call!.range!;
      const line = order.get(st)!;
      asked.push({ line, arm: !!call!.arm, from });
      units += count;
      return { mean: 0, values: Array.from({ length: count }, (_, j) => (call!.arm ? deep(line, from + j) : 1)), work: count };
    },
  };
  const budget = stage0Budget(topBudget(3, 3), mult, cap);
  const r = replyRounds(ai, budget, () => units);
  // With `keys` (F275's end-board keys), a repeated key is the earlier line: `indices` is what each add returned
  const indices: number[] = [];
  const firstOf = new Map<string, number>();
  for (let i = 0; i < Math.max(6, keys.length); i++) {
    const st = { turnNumber: i } as GameState;
    // A new line's index is the count of lines before it (its samples are asked inside add); a repeat is never asked
    const k = keys[i];
    if (k === undefined || !firstOf.has(k)) order.set(st, order.size);
    if (k !== undefined && !firstOf.has(k)) firstOf.set(k, order.size - 1);
    indices.push(r.add(st, () => 0, undefined, bonus[i] ?? 0, k));
  }
  const lines = r.close();
  return { asked, lines, indices, pickable: budget.pickable!(lines) };
}

describe('Route 4: arm R races the top lines after a common round 0', () => {
  it('round 0 on every line from deal 0, then only the top 3 by round-0 mean plus bonus, levelled to the target', () => {
    Object.assign(STAGE0, { arm: 'R', r0: 3, top: 3 });
    const before = { ...stage0Stats };
    // W0 = 15 phase 1 samples; 5x = 75 units: 60 deep, 18 in round 0 (3 x 6), 42 on the 3 raced lines (14 each)
    const r = run(5, line => line);
    const deepAsks = r.asked.filter(a => a.arm);
    expect(deepAsks).toHaveLength(60);
    // Round 0 is sample-major from deal 0: every line's deal k before any line's deal k + 1
    expect(deepAsks.slice(0, 18).map(a => a.from)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect(r.lines.map(l => l.n)).toEqual([3, 3, 3, 17, 17, 17]);
    expect(r.pickable).toEqual([3, 4, 5]);
    expect(stage0Stats.raceDecisions - before.raceDecisions).toBe(1);
    expect(stage0Stats.raceRound0 - before.raceRound0).toBe(1);
    expect(stage0Stats.raceTopSamples - before.raceTopSamples).toBe(42);
  });

  it('the bonus counts in the race: a line low on samples but high on bonus is raced', () => {
    Object.assign(STAGE0, { arm: 'R', r0: 2, top: 2 });
    const r = run(3, line => line, 1000, [100, 0, 0, 0, 0, 0]);
    expect(r.pickable).toEqual([0, 5]);
  });

  it('a target reached inside round 0 leaves every line pickable, as arm D', () => {
    Object.assign(STAGE0, { arm: 'R', r0: 3, top: 3 });
    // W0 = 15; 2x = 30: 15 deep samples, 2 or 3 a line, round 0 never finished
    const r = run(2, line => line);
    expect(r.lines.every(l => l.n >= 2 && l.n <= 3)).toBe(true);
    expect(r.pickable).toEqual([0, 1, 2, 3, 4, 5]);
  });

  // F275 (beta): replyRounds returns an earlier line's index for a line that reaches the same end board, so the stage 0
  // budget's lines are distinct boards: arm R's round 0 and raced lines, and arm D's levelled asks, never ask a repeat
  it('lines that reach one end board are one line: arms R and D ask and race distinct lines only', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'd', 'a'];
    Object.assign(STAGE0, { arm: 'R', r0: 3, top: 3 });
    const plain = run(5, line => line);
    const keyed = run(5, line => line, 1000, [], keys);
    expect(keyed.indices).toEqual([0, 1, 2, 3, 4, 5, 3, 0]);
    expect(keyed.lines).toHaveLength(6);
    expect(keyed.asked.every(a => a.line < 6)).toBe(true);
    expect(keyed.lines.map(l => l.n)).toEqual(plain.lines.map(l => l.n));
    expect(keyed.pickable).toEqual([3, 4, 5]);
    expect(new Set(keyed.pickable).size).toBe(keyed.pickable!.length);
    Object.assign(STAGE0, { arm: 'D' });
    const d = run(5, line => line, 1000, [], keys);
    expect(d.lines).toHaveLength(6);
    expect(d.asked.every(a => a.line < 6)).toBe(true);
    // Levelled sample-major: no line more than one deep sample ahead of another
    const n = d.lines.map(l => l.n);
    expect(Math.max(...n) - Math.min(...n)).toBeLessThanOrEqual(1);
    expect(d.pickable).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('raceTop: the first r0 values, ties by line order', () => {
    const line = (values: number[], bonus = 0) => ({ sum: 0, n: values.length, values, work: 0, bonus });
    expect(raceTop([line([1, 1, 9]), line([2, 2, 0]), line([2, 2, 5]), line([0, 0, 0])], 2, 2)).toEqual([1, 2]);
    expect(raceTop([line([1]), line([1])], 3, 5)).toEqual([0, 1]);
  });

  it('the batch switches set arm R, round 0 and the raced lines', () => {
    expect(applyReplyEnv({ STAGE0_MULT: '8', STAGE0_ARM: 'R', STAGE0_R0: '2', STAGE0_TOP: '4' })).toBe('mult=8 arm=R r0=2 top=4');
    expect(STAGE0).toMatchObject({ mult: 8, arm: 'R', r0: 2, top: 4 });
    expect(() => applyReplyEnv({ STAGE0_TOP: '0' })).toThrow(/STAGE0_TOP/);
  });
});
