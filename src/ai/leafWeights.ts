/**
 * Other weights on the pieces of the Corp look-ahead's leaf: a measurement setting, off (null) unless a script sets it
 * (netrunner-ai/judge-check/weights-plan.md; run only, never merged). The leaf stays evaluate.ts's own sum; with weights
 * each piece counts `weights[i]` times, the last weight for everything the named pieces leave out.
 */
import { type GameState } from '../core';
import { corpBoardValue, evaluate, handAndClicks, runnerRigValue, tagsWorth } from './evaluate';
import { corpPointScale, pointValue, progress, sideCreditValue } from './valueModel';
import { chargeMeter, meterMark, meterSince } from './workMeter';

/** Corp credits, Corp hand and clicks, Corp points, Corp board, Runner credits, Runner hand and clicks, Runner points, tags, rig, the rest. */
export const LEAF: { weights: readonly number[] | null } = { weights: null };

/** The Corp's leaf at the end of a look-ahead line. A game end keeps its value. */
export function corpLeaf(state: GameState): number {
  const total = evaluate(state, 'corp');
  const w = LEAF.weights;
  if (!w || Math.abs(total) >= 1000) return total;
  const from = meterMark();
  const pieces = [
    sideCreditValue(state, 'corp', 'corp'),
    handAndClicks(state, 'corp', 'corp'),
    pointValue(progress(state, 'corp'), corpPointScale('corp')),
    corpBoardValue(state, 'corp'),
    -sideCreditValue(state, 'runner', 'corp'),
    -handAndClicks(state, 'runner', 'corp'),
    -pointValue(progress(state, 'runner')),
    tagsWorth(state, 'corp'),
    -runnerRigValue(state, 'corp'),
  ];
  // Priced a second time only for the weights: not counted, so the work cap stops the same decisions as without them
  const spent = meterSince(from);
  chargeMeter({ evals: -spent.evals, walk: { q: -spent.walk.q, w: -spent.walk.w } });
  const rest = w[pieces.length];
  return pieces.reduce((sum, p, i) => sum + (w[i] - rest) * p, rest * total);
}
