/**
 * R-264 (brief runner-rework/briefs/rd-264-walk-size.md rev 1): one Runner walk question's size, and R-265 on the way.
 * Rules (Comprehensive Rules v26.03): 6.8.5 and 6.9.6d (durations until the end of a run expire as the run is complete),
 * 5.2.7f (a run is a basic action: the rerun after a stopper's end is a new run).
 * Boards: the step-12 board (tests/fixtures/r264, item B) and R-D 2e's LEO fixture 125-T5 (tests/fixtures/rd2e), its rezzed Bumi on remote-4 made Ansel 1.0 (30038), a
 * bioroid LEO Construction can trash to end the run, whose third subroutine is "The Runner cannot steal or trash Corp
 * cards for the remainder of this run."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import type { GameState } from '../src/core';
import { marksTail, runLine, runnerReading, type RunnerWalkState } from '../src/ai/runner/runLine';
import { endWorth, flatlineLoss, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { gatherRun } from '../src/ai/runner/walkView';
import { accessFires } from '../src/ai/accessPrices';
import { Traversal, walkWork, type WalkGrain } from '../src/ai/walk/traversal';
import { memoAudit } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';
import { asSide } from '../src/ai/synergy';

const ANSEL = '30038';
const NUMBERS = {
  of: (v: number) => v,
  value: (v: number) => v,
  runner: (a: number, b: number) => (a >= b ? a : b),
  corp: (a: number, b: number) => (a <= b ? a : b),
  chance: (p: number, yes: number, no: number) => (p <= 0 ? no : p >= 1 ? yes : p * yes + (1 - p) * no),
};
type Board = { state: GameState };
const fixture = (name: string): Board => JSON.parse(readFileSync(new URL(`./fixtures/rd2e/${name}.json`, import.meta.url), 'utf8'));

/** 125-T5 with remote-4's Bumi made Ansel 1.0, the Runner's clicks `clicks`. */
function anselBoard(clicks: number): GameState {
  const s = structuredClone(fixture('leo-125-t5').state);
  const ice = s.corp.servers['remote-4'].ice.find(c => c.isRezzed)!;
  ice.cardCode = ANSEL;
  s.runner.clicks = clicks;
  return s;
}

/** Every end board the walk works out on remote-4 (a worth that records each and prices them all the same). */
function endBoards(s: GameState): EndBoard[] {
  const seen: EndBoard[] = [];
  inDecision(s, 'runner', () => runLine(s, 'remote-4', {}, { line: false, worth: e => (seen.push(e), 0) }));
  return seen;
}

describe('R-265: the rerun after a stopper\'s end is a new run, so Ansel\'s "cannot steal" from the first run is gone (CR 6.8.5)', () => {
  it('no rerun breach carries the first run\'s noSteal; the first run\'s own breach after Ansel\'s subroutine still does', () => {
    const ends = endBoards(anselBoard(3));
    const reran = ends.filter(e => e.reran && e.kind === 'breach');
    const first = ends.filter(e => !e.reran && e.kind === 'breach');
    // the board walks both: LEO's end and a rerun that breaches, and a first run that breaches past Ansel's subroutine
    expect(reran.length).toBeGreaterThan(0);
    expect(first.some(e => e.noSteal)).toBe(true);
    expect(reran.filter(e => e.noSteal)).toEqual([]);
  }, 300_000);
});

/**
 * R-264 item B: the step-12 board (round 1 runner-1, pair 1772; learned-round-1/oom-step12/README.md), HQ with R&D's
 * Ansel swapped in for its first Bumi (HQ: Ansel, Bumi, Sleipnir, Sleipnir, Ansel) and LEO Construction's stop. On the
 * full walk this one question made 645k end boards at 2 clicks and ran out of memory at 3-4. Guarded by work counts, not
 * the clock.
 */
function step390(clicks: number): GameState {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/r264/board-step390.json', import.meta.url), 'utf8'));
  const sv = s.corp.servers;
  const a = sv.hq.ice[0], b = sv.rd.ice[2];
  return {
    ...s, activeRun: null, pendingPrompts: [], runner: { ...s.runner, clicks },
    corp: { ...s.corp, servers: { ...sv, hq: { ...sv.hq, ice: sv.hq.ice.map(c => (c === a ? b : c)) }, rd: { ...sv.rd, ice: sv.rd.ice.map(c => (c === b ? a : c)) } } },
  };
}

describe('R-264 item B: one Runner walk question is bounded (a memo-entry budget, then no rerun after a stop)', () => {
  it('the step-12 board at 2 clicks: over WALK_BUDGET, answered with no rerun; finite, counted, and runWorth and runRow agree', () => {
    const s = step390(2);
    accessFires.on = true;
    const f0 = { coarse: accessFires.walkCoarse, jack: accessFires.walkJack };
    const w0 = walkWork.w;
    const lined = inDecision(s, 'runner', () => runLine(s, 'hq', {}));
    const searched = inDecision(s, 'runner', () => runLine(s, 'hq', {}, { line: false }));
    accessFires.on = false;
    expect(Number.isFinite(lined.worth)).toBe(true);
    expect(lined.refused).toBeUndefined();
    expect(searched.worth).toBe(lined.worth);
    // each question fired once, the coarse walk was enough
    expect(accessFires.walkCoarse - f0.coarse).toBe(2);
    expect(accessFires.walkJack - f0.jack).toBe(0);
    // the two questions together: the end boards worked out stay far under the full walk's 645k for one
    expect(walkWork.w - w0).toBeLessThan(300_000);
    // the coarse line never runs again
    expect(lined.end?.reran).toBeUndefined();
  }, 120_000);

  it('in one Runner decision a server past the budget is asked at the coarser grain from then on; a changed rig, or a Corp decision, is asked in full again', () => {
    const s = step390(2);
    const [program, ...others] = s.runner.rig.programs;
    expect(program).toBeDefined();
    const changed: GameState = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: [{ ...program, instanceId: `${program.instanceId}-new` }, ...others] } } };
    const work = (state: GameState) => {
      const from = walkWork.w;
      const { worth } = runLine(state, 'hq', {}, { line: false });
      return { worth, ends: walkWork.w - from };
    };
    const [first, second, other] = inDecision(s, 'runner', () => [work(s), work(s), work(changed)]);
    expect(second.worth).toBe(first.worth);
    expect(second.ends).toBeLessThan(first.ends);
    expect(other.ends).toBe(first.ends);
    const [corpFirst, corpSecond] = inDecision(s, 'corp', () => asSide('runner', () => [work(s), work(s)]));
    expect(corpSecond.ends).toBe(corpFirst.ends);
  }, 120_000);

  it('the grains are lower bounds in order: jack-out line <= no rerun <= the full walk (the R-265 board, small)', () => {
    const s = anselBoard(3);
    const worth = (grain?: WalkGrain) =>
      inDecision(s, 'runner', () => {
        const q = gatherRun(s, 'remote-4', {});
        if (typeof q === 'string') throw new Error(q);
        const outside = outsidePrice(s, q, {});
        const start: RunnerWalkState = { ...q.first, pool: Math.max(0, q.pool - outside.credits), damage: 0, core: 0, discard: 0, bounced: [], noSteal: false, labels: [] };
        const w = (e: EndBoard) => endWorth(s, q, {}, outside, start.pool, e, 0, new Map());
        return new Traversal<number, RunnerWalkState>(runnerReading(NUMBERS, q, w, flatlineLoss(s), new Map(), marksTail, undefined, grain), q.board, [q.target]).fromRunStart(start);
      });
    const full = worth(), noRerun = worth('noRerun'), jack = worth('jack');
    expect(Number.isFinite(jack)).toBe(true);
    expect(jack).toBeLessThanOrEqual(noRerun);
    expect(noRerun).toBeLessThanOrEqual(full);
    // this board's best line reruns after LEO's stop (R-D 2e C1), so dropping the rerun costs something here
    expect(noRerun).toBeLessThan(full);
  }, 300_000);
});

describe('the end-board parts many ends share are kept on the board (walkWorth.ts endParts)', () => {
  it('every kept part, worked out again where it is served, is the same number', () => {
    memoAudit.reset();
    memoAudit.on = true;
    try {
      // HQ with an unrezzed ice the Runner knows, before a rezzed one: a line has the Corp pay for its rez (walkCorpMoney)
      const s = anselBoard(2), t = structuredClone(step390(1));
      t.corp.servers.hq.ice = [1,4].map(i => ({ ...t.corp.servers.hq.ice[i], runnerKnows: true }));
      t.corp.credits = 20;
      inDecision(s, 'runner', () => runLine(s, 'remote-4', {}, { line: false }));
      inDecision(t, 'runner', () => runLine(t, 'hq', {}, { line: false }));
      for (const part of ['walkMoney', 'walkClick', 'walkDamage', 'walkCardSpend', 'walkLostCard', 'walkCorpMoney']) {
        expect(memoAudit.byName.get(part)?.checked ?? 0, part).toBeGreaterThan(0);
        expect(memoAudit.byName.get(part)?.mismatches, part).toBe(0);
      }
    } finally {
      memoAudit.on = false;
      memoAudit.reset();
    }
  }, 120_000);
});
