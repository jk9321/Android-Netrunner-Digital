import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, executeAction, isLegalAction } from '../src/core';
import { HeuristicCorpAI, HeuristicRunnerAI } from '../src/ai';
import { asSide, withPricing } from '../src/ai/pricing';
import { type Diagnostics, newDiagnostics } from '../src/ai/diagnostics';
import { evalCalls } from '../src/ai/evaluate';
import { clearHandCaches } from '../src/ai/handValues';
import { reachQuestion, reachSets, runStands, serverHold } from '../src/ai/corp/hold';
import type { ReplyCall } from '../src/ai/runnerReply';
import { PLANNER, type PlannerAI, decisionWork, planTurn } from '../src/ai/turnPlanner';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Untangle U1w (brief untangle/briefs/u1w-work-cap.md rev 2, bar 1; rev 1 items 1, 4 and 5): the Corp look-ahead's work
 * meter and its cap.
 *  - Per memo across walk questions (rev 2 item 3): a hit charges back the work its answer cost, so the meter moves the
 *    same cold and warm (turnAnswers and the lazy entries, reachAnswers, runAnswers; breachAnswers went in R-C2 Part 3 F4).
 *  - One decision's meter is the same twice, with the process-wide memos cleared or warm, and after another game.
 *  - The capped scoring: the lines that needed a reply are compared on the samples every one of them finished (S5); a
 *    line with none is not eligible (S4); with no eligible line the planner gives no pick (null: corp/core's ladder
 *    first); a line that needed no reply keeps its leaf; plan memory is not kept; the lines left are not played (M6).
 *  - The meter opens for the Corp's look-ahead with a reply and for the Runner's planner (R-270), not for the Corp's
 *    planner with no reply.
 *  - R-270 (brief runner-rework/briefs/rd-270-playout-prompt-memo.md rev 1): the Runner's cap stops its playouts; a line
 *    stopped is not eligible, the lines after it are not played, its line is not kept, and with no line the Runner plays
 *    its ranked best.
 */

const saved = { ...PLANNER.workCap };
afterEach(() => {
  Object.assign(PLANNER.workCap, saved);
});

const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

/**
 * The meter's units `fn` moved (decisionWork, read as a difference), its value, and the evaluate entries it made: the
 * memos across walk questions store and charge back questions and worth computes only, so their answers must make none
 * (a pure walk over gathered questions; checked on every cold ask below).
 */
function moved<T>(fn: () => T): { work: number; value: T; evals: number } {
  const meter = decisionWork();
  const e0 = evalCalls.n;
  const value = fn();
  const evals = evalCalls.n - e0;
  return { work: meter(), value, evals };
}

/** The F143 boards (tests/runnerWalkF143.test.ts): three rezzed ice on a remote over an agenda, two breakers, every ninth ice in the pool. */
function boards(): GameState[] {
  const ice = iceCodes();
  const breakers = breakerCodes();
  const out: GameState[] = [];
  for (let i = 0; i < ice.length; i += 9) {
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

describe('the work meter charges back each memo across walk questions (U1w rev 2 item 3)', () => {
  const all = boards();

  // breachAnswers' test went with the breach-only question and its one reader, the save-up shortfall (R-C2 Part 3 F4)
  it("turnAnswers and the lazy entries: serverHold asked twice in one decision, entries read twice, move it the same", () => {
    let walked = 0;
    let entries = 0;
    for (const s of all) {
      inDecision(s, 'corp', () => {
        const ask = () => serverHold(s, 'remote1', { when: 'runnerTurn', corpCredits: s.corp.credits });
        const a = moved(ask);
        const b = moved(ask);
        expect(b.work).toBe(a.work);
        expect(b.value.holds).toBe(a.value.holds);
        expect(a.evals).toBe(0);
        if (a.work > 0) walked++;
        if (!a.value.holds) {
          const e1 = moved(() => a.value.entries);
          const e2 = moved(() => a.value.entries);
          const e3 = moved(() => b.value.entries);
          expect([e2.value, e3.value]).toEqual([e1.value, e1.value]);
          expect([e2.work, e3.work]).toEqual([e1.work, e1.work]);
          expect(e1.evals).toBe(0);
          entries++;
        }
      });
    }
    expect(walked).toBeGreaterThan(0);
    expect(entries).toBeGreaterThan(0);
  }, 120_000);

  it('reachAnswers: a set asked twice in one decision moves it the same', () => {
    let walked = 0;
    for (const s of all) {
      inDecision(s, 'corp', () => {
        const ask = () => reachSets(reachQuestion(s, ['remote1']))(['remote1']);
        const a = moved(ask);
        const b = moved(ask);
        expect([b.value, b.work]).toEqual([a.value, a.work]);
        expect(a.evals).toBe(0);
        if (a.work > 0) walked++;
      });
    }
    expect(walked).toBeGreaterThan(0);
  }, 120_000);

  it("runAnswers: the run as it stands, its verdict asked twice in one decision, moves it the same", () => {
    let walked = 0;
    for (const s0 of all) {
      const s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
      inDecision(s, 'corp', () => {
        const ask = () => runStands(s, 'remote1')?.verdict() ?? null;
        const a = moved(ask);
        const b = moved(ask);
        expect([b.value, b.work]).toEqual([a.value, a.work]);
        expect(a.evals).toBe(0);
        if (a.work > 0) walked++;
      });
    }
    expect(walked).toBeGreaterThan(0);
  }, 120_000);
});

/** One real Corp decision (the agent, look-ahead and reply on): the meter's total and capped flag, the pick, the planner's capped tally. */
function decide(name: string): { work: number[]; capped: boolean[]; action: GameAction; tallied: number } {
  const d: Diagnostics = newDiagnostics();
  const work: number[] = [];
  const capped: boolean[] = [];
  d.onWork = (w, c) => {
    work.push(w);
    capped.push(c);
  };
  const action = withPricing({ diagnostics: d }, () => new HeuristicCorpAI({ }).chooseAction(read(name)));
  return { work, capped, action, tallied: d.planner.capped };
}

describe("one decision's meter (U1w rev 1 item 1's test)", () => {
  const BOARD = 'ice-redirect-1001-t10.json';

  it('is the same twice, with the process-wide memos cleared or warm, and after another game', () => {
    clearHandCaches();
    const cold = decide(BOARD);
    expect(cold.work.length).toBe(1);
    expect(cold.work[0]).toBeGreaterThan(0);
    expect(cold.capped).toEqual([false]);
    const warm = decide(BOARD);
    expect(warm.work).toEqual(cold.work);
    expect(warm.action).toEqual(cold.action);
    decide('hidden-draws-1001-t10.json');
    const after = decide(BOARD);
    expect(after.work).toEqual(cold.work);
    expect(after.action).toEqual(cold.action);
  }, 240_000);

  it('a cap under its work stops it: flagged and tallied, the same pick and work each time, a legal action', () => {
    const full = decide(BOARD).work[0];
    PLANNER.workCap.corp = Math.round(full / 2);
    const a = decide(BOARD);
    const b = decide(BOARD);
    expect(a.capped).toEqual([true]);
    expect(a.tallied).toBe(1);
    expect(a.work[0]).toBeGreaterThanOrEqual(PLANNER.workCap.corp);
    expect(a.work[0]).toBeLessThan(full);
    expect(b.work).toEqual(a.work);
    expect(b.action).toEqual(a.action);
    expect(isLegalAction(read(BOARD), a.action)).toBe(true);
  }, 240_000);

  it("the Runner's planner opens the meter too (R-270): its decision reports its work, side runner, uncapped at Infinity", () => {
    PLANNER.workCap.runner = Infinity;
    const d = newDiagnostics();
    const reports: [number, boolean, string][] = [];
    d.onWork = (w, c, side) => reports.push([w, c, side]);
    const s = newGame(1);
    startRunnerTurn(s);
    withPricing({ diagnostics: d }, () => new HeuristicRunnerAI({ }).chooseAction(s));
    expect(reports.length).toBe(1);
    expect(reports[0][0]).toBeGreaterThan(0);
    expect(reports[0].slice(1)).toEqual([false, 'runner']);
    expect(d.planner.runnerCapped).toBe(0);
  }, 120_000);
});

/**
 * The capped scoring on a Corp turn start (tests/replyBudget.test.ts's corpDecision): a stub reply whose samples are told
 * apart by line (the order sample 0 came in) and deal k, and which moves the meter (evalCalls) where the test says.
 * `stopAt(line, k)` true: that call runs the meter far over the cap; `stopped(line, k)` true: that sample is stopped
 * inside (no value, as replySampled under its stop).
 */
function cappedDecision(opts: { values: (line: number, k: number) => number; stopAt?: (line: number, k: number) => boolean; stopped?: (line: number, k: number) => boolean; reply?: boolean; setup?: (s: GameState) => void; first?: (s: GameState) => GameAction }) {
  // newGame(5): every candidate's line reaches its own end board, so the stub's line n is candidate n (F275 counts lines
  // that reach one board as one; newGame(1)'s 4 lines reach 3)
  const s: GameState = structuredClone(newGame(5));
  s.corp.clicks = 3;
  opts.setup?.(s);
  const rollout = new HeuristicCorpAI({ planner: false });
  const lineOf = new Map<GameState, number>();
  const ai: PlannerAI = {
    rank: x => rollout.rankMainActions(x),
    answer: x => rollout.chooseAction(x),
    reply:
      opts.reply === false
        ? undefined
        : (st, _leaf, call?: ReplyCall) => {
            if (!lineOf.has(st)) lineOf.set(st, lineOf.size);
            const line = lineOf.get(st)!;
            const { from, count } = call!.range!;
            const values: number[] = [];
            for (let k = from; k < from + count; k++) {
              if (opts.stopAt?.(line, k)) evalCalls.n += 1e9;
              if (opts.stopped?.(line, k) && call!.stop?.()) return { mean: NaN, values, work: 0, stopped: true };
              values.push(opts.values(line, k));
            }
            return { mean: values.reduce((a, b) => a + b, 0) / values.length, values, work: 0 };
          },
  };
  const order = inDecision(s, 'corp', () => rollout.rankMainActions(s));
  // `first`: an action put first in the order given to the planner (a candidate the test needs among its K)
  const ranked = opts.first ? [{ action: opts.first(s), score: 1 }, ...order] : order;
  const d = newDiagnostics();
  let values: number[] = [];
  let actions: GameAction[] = [];
  let work: [number, boolean] | null = null;
  d.onCandidates = (side, v, a) => {
    if (side === 'corp') [values, actions] = [v, a];
  };
  d.onWork = (w, c) => (work = [w, c]);
  const memory = { line: [] as { key: string; action: GameAction }[] };
  const pick = withPricing({ diagnostics: d }, () => inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory })));
  return { pick, values, actions, work: work as [number, boolean] | null, memory, lines: () => lineOf.size, tallied: d.planner.capped };
}

const BIG = 1e7;

describe('a capped decision plays the lines it finished (U1w rev 1 item 4: S4, S5, M5, M6)', () => {
  it("S5: the lines are compared on the deals every one finished: a line that won deal 0 and lost deal 1 is picked when the cap stops after line 0's deal 1", () => {
    // Line 0: +BIG on deal 0, -10 BIG on deal 1; line 1: BIG / 2 on both; the rest 0
    const values = (line: number, k: number) => (line === 0 ? (k === 0 ? BIG : -10 * BIG) : line === 1 ? BIG / 2 : 0);
    const open = cappedDecision({ values });
    expect(open.lines()).toBeGreaterThan(2);
    expect(open.work?.[1]).toBe(false);
    expect(open.pick).toEqual(open.actions[1]);
    expect(open.memory.line.length).toBeGreaterThan(0);
    PLANNER.workCap.corp = 1e8;
    const capped = cappedDecision({ values, stopAt: (line, k) => line === 0 && k === 1 });
    expect(capped.work?.[1]).toBe(true);
    expect(capped.tallied).toBe(1);
    // Every line was played (the cap came after sample 0 of each); line 0 finished deal 1, the others did not
    expect(capped.values.length).toBe(open.values.length);
    expect(capped.pick).toEqual(capped.actions[0]);
    expect(capped.values[0]).toBeGreaterThan(BIG / 2);
    // M5: a capped decision's line is not kept
    expect(capped.memory.line).toEqual([]);
  }, 120_000);

  it('S4 and M6: a line whose one sample was stopped is not eligible, and the candidates after it are not played', () => {
    PLANNER.workCap.corp = 1e8;
    // Line 0 finished deal 0 at -BIG; line 1's deal 0 runs the meter over and is stopped inside
    const r = cappedDecision({ values: line => (line === 0 ? -BIG : BIG), stopAt: line => line === 1, stopped: line => line === 1 });
    expect(r.work?.[1]).toBe(true);
    expect(r.lines()).toBe(2);
    expect(r.values.length).toBe(2);
    expect(r.values[1]).toBe(-Infinity);
    expect(r.pick).toEqual(r.actions[0]);
  }, 120_000);

  it('no eligible line: the planner gives no pick (null; corp/core plays the ladder first)', () => {
    PLANNER.workCap.corp = 1e8;
    const r = cappedDecision({ values: () => BIG, stopAt: line => line === 0, stopped: line => line === 0 });
    expect(r.work?.[1]).toBe(true);
    expect(r.values).toEqual([-Infinity]);
    expect(r.pick).toBeNull();
    expect(r.memory.line).toEqual([]);
  }, 120_000);

  it('a line that needed no reply (the game won in its playout) keeps its leaf on a capped decision', () => {
    PLANNER.workCap.corp = 1e8;
    let agenda = '';
    const setup = (s: GameState) => {
      // Offworld Office (30067, 2 points) one advance short, the Corp's last click: the line that advances it scores and
      // wins (7 points, the engine's WINNING_SCORE); every other line spends the click and needs the reply
      s.corp.score = 6;
      s.corp.clicks = 1;
      s.corp.credits = 5;
      agenda = installCorpForTest(s, '30067', 'remote9');
      const card = s.corp.servers.remote9.root.find(c => c.instanceId === agenda)!;
      card.advancementCounters = (cardDef(card).advancement_cost ?? 0) - 1;
    };
    const first = (): GameAction => ({ type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: agenda, serverId: 'remote9' });
    const r = cappedDecision({ values: () => -BIG, stopAt: (_line, k) => k === 1, setup, first });
    expect(r.work?.[1]).toBe(true);
    const won = r.actions.findIndex(a => a.type === 'ADVANCE_CARD' && 'cardInstanceId' in a && a.cardInstanceId === agenda);
    expect(won).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(r.values[won])).toBe(true);
    expect(r.pick).toEqual(r.actions[won]);
  }, 120_000);

  it("the Corp's planner with no reply opens no meter and reports no work", () => {
    PLANNER.workCap.corp = 0;
    const r = cappedDecision({ values: () => 0, reply: false });
    expect(r.work).toBeNull();
    expect(r.pick).not.toBeNull();
  }, 120_000);
});

/** One Runner planner decision on a turn start (newGame(1)): its candidates' values and actions, the work report, the pick, its kept line. */
function runnerDecision(nested = false) {
  const s: GameState = structuredClone(newGame(1));
  startRunnerTurn(s);
  const rollout = new HeuristicRunnerAI({ planner: false });
  const ai: PlannerAI = { rank: x => rollout.rankMainActions(x), answer: x => rollout.chooseAction(x) };
  const ranked = inDecision(s, 'runner', () => rollout.rankMainActions(s));
  const d = newDiagnostics();
  let values: number[] = [];
  let actions: GameAction[] = [];
  let work: [number, boolean] | null = null;
  d.onCandidates = (side, v, a) => {
    if (side === 'runner') [values, actions] = [v, a];
  };
  d.onWork = (w, c) => (work = [w, c]);
  const memory = { line: [] as { key: string; action: GameAction }[] };
  // A Runner-rooted decision (agentDecision's frame), or one nested in a Corp decision (`nested`)
  const decide = () => asSide('runner', () => inDecision(s, 'runner', () => planTurn(s, 'runner', ranked, { ...ai, memory })));
  const pick = withPricing({ diagnostics: d }, () => (nested ? asSide('corp', decide) : decide()));
  return { s, pick, values, actions, work: work as [number, boolean] | null, memory, ranked, tallied: d.planner.runnerCapped, corpTallied: d.planner.capped };
}

describe("the Runner's work cap (R-270: the Corp cap's shape)", () => {
  // Each test sets its own cap; uncapped unless it does
  beforeEach(() => {
    PLANNER.workCap.runner = Infinity;
  });
  it('uncapped: every candidate is played and the line is kept', () => {
    const open = runnerDecision();
    expect(open.work?.[1]).toBe(false);
    expect(open.actions.length).toBeGreaterThan(1);
    expect(open.values.some(v => Number.isFinite(v))).toBe(true);
    expect(open.memory.line.length).toBeGreaterThan(0);
  }, 120_000);

  it('a cap inside a later line: the lines it stopped are not eligible, the ones before keep their values, the line is not kept, the same each time', () => {
    const open = runnerDecision();
    // A cap inside the decision that stops it after at least one finished line (the first fraction of its work that does)
    let a: ReturnType<typeof runnerDecision> | undefined;
    for (const f of [0.3, 0.5, 0.7, 0.9]) {
      PLANNER.workCap.runner = Math.round(open.work![0] * f);
      const r = runnerDecision();
      if (r.values.some(v => Number.isFinite(v))) {
        a = r;
        break;
      }
    }
    expect(a).toBeDefined();
    if (!a) return;
    const b = runnerDecision();
    expect(a.work?.[1]).toBe(true);
    expect(a.tallied).toBe(1);
    expect(a.corpTallied).toBe(0);
    expect(a.work![0]).toBeGreaterThanOrEqual(PLANNER.workCap.runner);
    expect(a.work![0]).toBeLessThan(open.work![0]);
    // The lines played are the first candidates, each with its uncapped value or stopped (-Infinity), and one at least
    // stopped or not played
    expect(a.values.length).toBeLessThanOrEqual(open.values.length);
    a.values.forEach((v, i) => expect(v === open.values[i] || v === -Infinity).toBe(true));
    expect(a.values.length < open.values.length || a.values.some((v, i) => v !== open.values[i])).toBe(true);
    const best = a.values.indexOf(Math.max(...a.values));
    expect(a.pick).toEqual(a.actions[best]);
    expect(a.memory.line).toEqual([]);
    expect(b.work).toEqual(a.work);
    expect(b.pick).toEqual(a.pick);
    expect(isLegalAction(a.s, a.pick!)).toBe(true);
  }, 240_000);

  it('a cap of 0: no line is played, the planner gives no pick and the Runner plays its ranked best', () => {
    PLANNER.workCap.runner = 0;
    const r = runnerDecision();
    expect(r.pick).toBeNull();
    expect(r.work?.[1]).toBe(true);
    expect(r.memory.line).toEqual([]);
    const s = structuredClone(newGame(1));
    startRunnerTurn(s);
    const planned = new HeuristicRunnerAI({ }).chooseAction(s);
    const ranked = new HeuristicRunnerAI({ planner: false }).chooseAction(structuredClone(s));
    expect(planned).toEqual(ranked);
  }, 120_000);

  it('a Runner planner nested in a Corp decision (plan.oracle.safestRemote) opens no meter: a Runner cap of 0 leaves it as it was', () => {
    const open = runnerDecision(true);
    PLANNER.workCap.runner = 0;
    const nested = runnerDecision(true);
    expect(nested.work).toBeNull();
    expect(nested.tallied).toBe(0);
    expect(nested.pick).toEqual(open.pick);
    expect(nested.values).toEqual(open.values);
  }, 120_000);

  it("the Corp's cap is the Corp's alone: a Runner cap of 0 leaves a Corp look-ahead decision as it was", () => {
    const before = decide('ice-redirect-1001-t10.json');
    PLANNER.workCap.runner = 0;
    const after = decide('ice-redirect-1001-t10.json');
    expect(after.work).toEqual(before.work);
    expect(after.action).toEqual(before.action);
  }, 240_000);
});
