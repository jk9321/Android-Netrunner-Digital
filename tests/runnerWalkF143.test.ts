import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { labelTotal, marksTail, runLine, runnerReading, type RunnerWalkState } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { endWorth, flatlineLoss, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { Traversal } from '../src/ai/walk/traversal';
import { inDecision } from './helpers/pricing';

/**
 * R-C1 CP2 speed, F143 A to C (brief rc1-cp2-speed-f143-f144.md, ruling 2026-11-30 14:45Z): play identical, so each new
 * key gives, bit for bit, the value the walk gave with every mark in its key.
 *  - A and B (the breach-only question and its kept answers) went with read.ts shortfall in R-C2 Part 3 F4.
 *  - C: the owners' worth with the labels keyed by their price total equals the walk with the labels as they are.
 * Boards: three rezzed ice on a remote over an agenda, two breakers, from every third ice in the card pool.
 */

const NUMBERS = {
  of: (v: number) => v,
  value: (v: number) => v,
  runner: (a: number, b: number) => (a >= b ? a : b),
  corp: (a: number, b: number) => (a <= b ? a : b),
  chance: (p: number, yes: number, no: number) => (p <= 0 ? no : p >= 1 ? yes : p * yes + (1 - p) * no),
};

function boards(): GameState[] {
  const ice = iceCodes();
  const breakers = breakerCodes();
  const out: GameState[] = [];
  for (let i = 0; i < ice.length; i += 3) {
    const s = newGame(7 + i);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    for (const k of [0, 11, 23]) installIceForTest(s, ice[(i + k) % ice.length], 'remote1', true);
    installCorpForTest(s, '30071', 'remote1');
    for (const k of [i, i * 7 + 3]) installProgramForTest(s, breakers[k % breakers.length]);
    startRunnerTurn(s);
    s.runner.credits = 4 + (i % 9);
    out.push(s);
  }
  return out;
}

/** The owners' worth walked with the memo key `tail` (runLine's question, its own start and outside price). */
function walked(s: GameState, server: string, tail: (ws: RunnerWalkState) => string): number {
  const q = gatherRun(s, server, {});
  if (typeof q === 'string') return NaN;
  const outside = outsidePrice(s, q, {});
  const start: RunnerWalkState = { ...q.first, pool: q.locked ? q.pool : Math.max(0, q.pool - outside.credits), damage: 0, core: 0, discard: 0, bounced: [], noSteal: false, labels: [] };
  const worth = (e: EndBoard) => endWorth(s, q, {}, outside, start.pool, e, 0, new Map());
  const walk = new Traversal<number, RunnerWalkState>(runnerReading(NUMBERS, q, worth, flatlineLoss(s), new Map(), tail), q.board, [q.target]);
  return walk.fromRunStart(start);
}

describe('F143 A to C: the new memo keys give the old values, bit for bit', () => {
  const all = boards();

  // A and B (the breach-only key and its answers) were deleted with their one reader, the save-up shortfall (R-C2 Part 3 F4)
  it('C: the labels keyed by their price total give the walk with the labels as they are, and labels are met', () => {
    let labelled = 0;
    let fellBack = 0;
    for (const s of all) {
      inDecision(s, 'runner', () => {
        const old = walked(s, 'remote1', ws => {
          if (ws.labels.length) labelled++;
          return marksTail(ws);
        });
        let total: (ws: RunnerWalkState) => string = labelTotal(s);
        let now: number;
        try {
          now = walked(s, 'remote1', total);
        } catch {
          fellBack++;
          total = marksTail;
          now = walked(s, 'remote1', total);
        }
        expect(Object.is(now, old), `${s.corp.servers.remote1.ice.map(c => c.cardCode)}`).toBe(true);
        // runLine itself, with the line pass and without (the frame checks walk the search beside the line pass)
        expect(Object.is(runLine(s, 'remote1').worth, old)).toBe(true);
        expect(Object.is(runLine(s, 'remote1', {}, { line: false }).worth, old)).toBe(true);
      });
    }
    expect(labelled).toBeGreaterThan(0);
    expect(fellBack).toBeLessThan(all.length);
  });
});
