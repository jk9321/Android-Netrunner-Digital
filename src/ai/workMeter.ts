import { chargeWork, walkWork, workMark, workSince, type WalkWork } from './walk/traversal';

/*
 * The work meter's counters, read by the planner's work caps (turnPlanner.ts decisionWork) and charged again by the
 * caches that serve a stored answer (simpleCorp.ts settledOnce, handValues.ts deckSum). Its own file so a cache below
 * the planner charges the meter without importing the planner.
 */

/**
 * Evaluate's entries (evaluate.ts evaluate counts each), counted before any value cache (a hit and a miss cost the same),
 * for the planners' work meter; never read by a value.
 */
export const evalCalls = { n: 0 };

/**
 * The work meter's unit, 10 x evaluate entries + walk questions + end-board worth computes / 3 (evalCalls,
 * walk/traversal.ts walkWork). Round weights that rank decisions as their ms do, a guard's unit, not a fitted value. Counts, never ms, so a decision plays the
 * same on every machine.
 */
export const WORK_UNIT = { evaluate: 10, question: 1, worth: 1 / 3 };
// Counted in thirds of a unit (each weight a whole number of thirds), so a difference is exact whatever the counters'
// totals: a float sum with worth / 3 rounds by the totals, and the same work read differently after another game
export const THIRDS = 3;
const IN_THIRDS = { evaluate: THIRDS * WORK_UNIT.evaluate, question: THIRDS * WORK_UNIT.question, worth: THIRDS * WORK_UNIT.worth };
/** The counters now, in thirds of a unit (decisionWork reads differences of it). */
export const workNow = (): number => IN_THIRDS.evaluate * evalCalls.n + IN_THIRDS.question * walkWork.q + IN_THIRDS.worth * walkWork.w;
/** The work meter's counters at a point (meterMark), or the work counted between two points (meterSince). */
export interface MeterWork { evals: number; walk: WalkWork }
export const meterMark = (): MeterWork => ({ evals: evalCalls.n, walk: workMark() });
export const meterSince = (from: MeterWork): MeterWork => ({ evals: evalCalls.n - from.evals, walk: workSince(from.walk) });
/**
 * A cache's hit (simpleCorp.ts settledOnce, handValues.ts deckSum): the work its stored answer cost, counted again, as the
 * walk's memos do (chargeWork), so a work cap reads the same work whether the answer was worked out or served.
 */
export function chargeMeter(work: MeterWork): void {
  evalCalls.n += work.evals;
  chargeWork(work.walk);
}
/**
 * Times valueModel.ts memo served an answer that had cost metered work, without charging it again: a price that asked for
 * one costs more on a board where that answer is not there yet, so boards.ts priceOnce does not remember it. Never read by a value.
 */
export const servedWork = { n: 0 };
