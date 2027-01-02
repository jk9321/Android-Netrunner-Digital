import { CardInstance, GameAction, GameState, SideCode, executeAction } from '../core';
import { type Anchor, frameChecks, frameKeys, pricing } from './pricing';
import { freezeAsked } from './valueModel';
import { type MeterWork, THIRDS, WORK_UNIT, chargeMeter, evalCalls, meterMark, meterSince, servedWork, workNow } from './workMeter';

/**
 * The board after
 * (board object, action), built once and served again to the AI's own steps (simulate, the planner's step, iceFallback,
 * spareAfter, a rollout's GameRunner.apply); a real game's GameRunner builds its own. The engine reads only the board and
 * the action (randomness and the instance counter live in the state), so a served board is the board the engine would
 * build. The key is the action, its fields sorted, plus the asker's `frozen` flag and decision seed (a memo whose key
 * leaves the frame out, freeOrder, would be served across them once the board is shared). A miss runs on its own copy
 * of the action (no served board holds a caller's action object). A board is read only once built (in the
 * tests freezeAsked freezes it, so a write throws). Past BOARDS_CAP boards held since the top-level decision began
 * (handValues.ts inDecision with no anchor), a board is built and not kept: the same board, so no value changes.
 */
const built = new WeakMap<GameState, Map<string, GameState>>();
export const BOARDS_CAP = 4096;
/** Boards kept since the top-level decision began; `hits` and `misses` are counted only with `on` (the speed pass scripts). */
export const boardCounts = { held: 0, on: false, hits: 0, misses: 0 };

const canon = (x: unknown): string =>
  x === null || typeof x !== 'object'
    ? (JSON.stringify(x) ?? 'u')
    : Array.isArray(x)
      ? `[${x.map(canon).join(',')}]`
      : `{${Object.keys(x)
          .filter(k => (x as Record<string, unknown>)[k] !== undefined)
          .sort()
          .map(k => `${JSON.stringify(k)}:${canon((x as Record<string, unknown>)[k])}`)
          .join(',')}}`;

/** A top-level decision begins: the boards it keeps are counted from 0 (handValues.ts inDecision). */
export function boardsTop(): void {
  boardCounts.held = 0;
}

/** The board after `action` on `state` (executeAction's), the same object for the same ask; throws as executeAction does. */
export function builtBoard(state: GameState, action: GameAction): GameState {
  const p = pricing();
  const key = `${p.frozen ? 'f' : ''}|${p.decisionSeed ?? ''}|${canon(action)}`;
  let boards = built.get(state);
  const hit = boards?.get(key);
  if (boardCounts.on) boardCounts[hit ? 'hits' : 'misses']++;
  if (hit) return hit;
  const next = executeAction(state, structuredClone(action));
  if (boardCounts.held >= BOARDS_CAP) return next;
  if (!boards) built.set(state, (boards = new Map()));
  boards.set(key, freezeAsked(next));
  boardCounts.held++;
  return next;
}

/**
 * The prices a decision asks before it starts to remember them (priceOnce): making the key costs about as much as an
 * ordinary decision's few repeats save, and 98 in 100 Runner decisions ask fewer (3,046 decisions of 22 games, every open list). It bounds time
 * only: no value or metered work depends on it.
 */
export const PRICES_FIRST = 256;
/** One evaluate entry on the work meter (workNow). */
const ONE_PRICE = THIRDS * WORK_UNIT.evaluate;
const codes = (zone: readonly CardInstance[]): string[] => zone.map(c => c.cardCode);

/**
 * The fields of a board no price on the Runner's side reads, left out of a remembered price's key (priceOnce);
 * tests/boardPrice.test.ts prices boards whose left-out fields throw when read.
 *   log, signals                    what happened, for people and the animations
 *   rng                             a price rolls nothing
 *   nextInstanceId, nextPromptId    the engine's counters for cards and prompts to come
 *   pendingPrompts, whenSettled     what still has to be answered or to happen: the asker settles a board before it
 *                                   prices it, or adds what the open choice is worth itself (promptOutcome.ts)
 * The Runner's stack and heap go in as the cards they hold: no price reads which copy lies there, or the heap's order. The
 * stack keeps its order, which no price reads for what it says, but an average over the stack adds up in it (the last bit).
 * Every other field is in the key, so a field added to GameState is too.
 */
export const UNREAD = ['log', 'signals', 'rng', 'nextInstanceId', 'nextPromptId', 'pendingPrompts', 'whenSettled'] as const satisfies readonly (keyof GameState)[];
const NO_FIELDS = Object.fromEntries(UNREAD.map(f => [f, undefined]));
const priceKey = (state: GameState, side: SideCode): string => {
  const { pricing: frame, context } = frameKeys();
  const { stack, heap } = state.runner;
  return `${side}|${frame}|${context}|${codes(stack).join()}|${codes(heap).sort().join()}|${JSON.stringify({ ...state, ...NO_FIELDS, runner: { ...state.runner, stack: 0, heap: 0 } })}`;
};

/**
 * `price(state)` for `side`, remembered by what the board holds, in the Runner's own decisions: answers and orders of
 * play that end on one board are priced once. Served only in the frame it was made in (both frame keys: a price reads
 * which cards the decision has seen, `known`), and only past a decision's first PRICES_FIRST prices. Kept on the
 * decision's anchor, so it goes with the decision; past BOARDS_CAP prices, a board is priced and not kept. A
 * remembered price sends its parts to no diagnostics sink again, as a memo's hit sends none.
 * The work meter reads the same with or without it, so a work cap falls in the same place: only a price whose whole
 * metered work was its own evaluate entry is kept, and a hit counts that entry. A price that walked, or was served an
 * answer that had walked (servedWork), costs by what its board object already holds, so it is worked out each time.
 */
export function priceOnce(state: GameState, side: SideCode, price: (state: GameState, side: SideCode) => number): number {
  const p = pricing();
  const prices = p.rootSide === 'runner' ? p.anchor?.prices : undefined;
  if (!prices || ++prices.asked <= PRICES_FIRST) return price(state, side);
  const key = priceKey(state, side);
  const kept = prices.kept.get(key);
  if (kept !== undefined) {
    if (priceAudit.on) auditPrice(kept, () => price(state, side));
    else evalCalls.n++;
    return kept;
  }
  const { value, plain } = metered(() => price(state, side));
  if (plain && prices.kept.size < BOARDS_CAP) prices.kept.set(key, value);
  return value;
}

/** What `price` gives, and whether its whole metered work was one evaluate entry on any board object. */
function metered(price: () => number): { value: number; plain: boolean } {
  const from = workNow();
  const served = servedWork.n;
  const value = price();
  return { value, plain: workNow() - from === ONE_PRICE && servedWork.n === served };
}

/** Test and script only: with `on`, every remembered price is worked out again on the asking board and compared, the value and its metered work. */
export const priceAudit = { on: false, hits: 0, values: 0, work: 0 };
function auditPrice(kept: number, price: () => number): void {
  const { value, plain } = metered(price);
  priceAudit.hits++;
  if (!Object.is(value, kept)) priceAudit.values++;
  if (!plain) priceAudit.work++;
}

/**
 * `after`: the metered work a decision's run questions take before it starts to remember them (runOnce), in decisionWork's
 * unit: about half a second of them. An ordinary decision ends before it, and writing out the board would cost it more than
 * its few repeats save. `cap`: the answers a decision keeps; past it a run is asked and not kept. Both bound time and memory
 * only: no value or metered work depends on them.
 */
export const RUNS = { after: 1000, cap: 1024 };
const ids = (zone: readonly CardInstance[]): string[] => zone.map(c => c.instanceId);
/**
 * What a run question reads of a board: priceKey, and two things a price reads none of. The open prompts and what is
 * parked behind them say where in a run the question is asked (walkView.ts). Which copy lies in the stack and the heap, and
 * the heap's order: a kept card's fetch names the first copy it finds there (keptInstall.ts reach).
 */
const runKey = (state: GameState): string => `${priceKey(state, 'runner')}|${JSON.stringify([state.pendingPrompts, state.whenSettled])}|${ids(state.runner.stack)}|${ids(state.runner.heap)}`;

interface KeptRun {
  answer: object;
  work: MeterWork;
}
/** A decision's run questions, by its anchor: the work they took (in workNow's thirds), and the kept ones. */
const decisionRuns = new WeakMap<Anchor, { work: number; kept: Map<string, KeptRun> }>();
/**
 * Run questions asked through runOnce, one asked inside another included, so a question that asked others is told apart;
 * `hits`, those served. Never read by a value.
 */
export const runCounts = { asked: 0, hits: 0 };

/**
 * One run question's answer (`ask`, runner/runLine.ts), remembered by what the board holds for the rest of the decision:
 * the same run is asked again on boards that differ in nothing it reads. `question`: the server and the options. `marks`:
 * what earlier questions of the decision left for later ones (the walk's grains); it is in the key, and an answer that
 * changed it is not kept, so a hit leaves it as the run itself would.
 * The work meter reads the same with or without it: a hit counts the work the answer cost, and an answer whose work can
 * differ on the next board is not kept, as in priceOnce: one that priced a board, was served an answer that had walked, or
 * asked another run (a stopper's denial is priced once a decision, stopperDenial.ts). With the frame checks on, a hit is
 * asked again and its answer and work must be the kept ones. An answer is served to several callers, so none may write to
 * it (frozen in the tests, freezeAsked). A hit sends nothing to the lockstep's fire counts (accessPrices.ts runFire) again.
 */
export function runOnce<T extends object>(state: GameState, question: string, marks: () => string, ask: () => T): T {
  const { anchor } = pricing();
  const nth = ++runCounts.asked;
  if (!anchor) return ask();
  let runs = decisionRuns.get(anchor);
  if (!runs) decisionRuns.set(anchor, (runs = { work: 0, kept: new Map() }));
  const { kept } = runs;
  const before = marks();
  const key = () => `${question}|${before}|${runKey(state)}`;
  const looked = kept.size ? key() : undefined;
  const hit = looked === undefined ? undefined : kept.get(looked);
  if (hit) {
    runCounts.hits++;
    if (frameChecks.on) checkRun(hit, ask);
    else chargeMeter(hit.work);
    return hit.answer as T;
  }
  const from = meterMark();
  const start = workNow();
  const served = servedWork.n;
  const answer = ask();
  const work = meterSince(from);
  runs.work += workNow() - start;
  if (runs.work < RUNS.after * THIRDS) return answer;
  if (work.evals === 0 && servedWork.n === served && runCounts.asked === nth && kept.size < RUNS.cap && marks() === before) kept.set(looked ?? key(), { answer: freezeAsked(answer), work });
  return answer;
}

/** frameChecks: a served run asked again on the asking board. */
function checkRun(hit: KeptRun, ask: () => object): void {
  const from = meterMark();
  const text = (x: object) => JSON.stringify(x, (_, v: unknown) => (typeof v === 'number' ? String(v) : v));
  const again = text(ask());
  if (again !== text(hit.answer)) throw new Error(`a kept run differs from the run asked again: ${text(hit.answer)} ${again}`);
  const work = meterSince(from);
  if (text(work) !== text(hit.work)) throw new Error(`a kept run's work differs from the run asked again: ${text(hit.work)} ${text(work)}`);
}
