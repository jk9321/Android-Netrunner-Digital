import { describe, expect, it, vi } from 'vitest';
import { createAgent } from '../src/ai';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { runnerReply } from '../src/ai/runnerReply';
import { pricing, withPricing } from '../src/ai/pricing';
import { callerFor, callerRows, walkReads } from '../src/ai/runner/callers';
import type { Caller } from '../src/ai/runner/callers';
import { newGame, passTurn, startRunnerTurn } from './helpers';

/**
 * R-C1 W2 commit 0 (brief rc1-w2-readers-move.md, C1, Rev 1 S5 and M6): the caller kind rides in the pricing frame, set
 * by the Runner agent as it decides; the reply's first ranking of each sample (and the run it starts) apart from its later
 * ones. Recorded at the ranking's own frame (each move it scores) and at each in-run decision (runner/run.ts runAction).
 */
const seen = vi.hoisted(() => ({ on: false, rank: [] as (Caller | null)[], run: [] as (Caller | null)[], pricing: null as null | (() => { caller: Caller | null }) }));
// Each move the ranking scores (scoreMain, inside the ranking's own frame): one record per run of equal callers
const proto = HeuristicRunnerAI.prototype as unknown as { scoreMain: (...a: unknown[]) => number };
const scoreMain = proto.scoreMain;
proto.scoreMain = function (this: unknown, ...a: unknown[]) {
  if (seen.on && seen.pricing) {
    const c = seen.pricing().caller;
    if (seen.rank[seen.rank.length - 1] !== c) seen.rank.push(c);
  }
  return scoreMain.apply(this, a);
};
vi.mock('../src/ai/runner/run', async importOriginal => {
  const m = await importOriginal<typeof import('../src/ai/runner/run')>();
  return {
    ...m,
    runAction: (...a: Parameters<typeof m.runAction>) => {
      if (seen.on && seen.pricing) seen.run.push(seen.pricing().caller);
      return m.runAction(...a);
    },
  };
});

const record = <T,>(fn: () => T): T => {
  seen.pricing = pricing;
  seen.rank = [];
  seen.run = [];
  seen.on = true;
  try {
    return fn();
  } finally {
    seen.on = false;
  }
};

describe('R-C1 W2: the caller kind (runner/callers.ts)', () => {
  it("commit 2: the reply row is B+ (the sample's first ranking and its run read the walk, later ones the fenced path, R-140); deciding and rollout read it everywhere", () => {
    expect(callerRows).toEqual({ deciding: [], rollout: [], reply: ['laterRanking', 'laterRun'] });
    expect(pricing().caller).toBeNull();
    expect(walkReads('ranking')).toBe(true);
    expect(walkReads('run')).toBe(true);
    for (const first of [true, false]) {
      for (const kind of ['deciding', 'rollout'] as const) {
        withPricing({ caller: callerFor(kind, first) }, () => {
          expect(walkReads('ranking')).toBe(true);
          expect(walkReads('run')).toBe(true);
        });
      }
      withPricing({ caller: callerFor('reply', first) }, () => {
        expect(walkReads('ranking')).toBe(first);
        expect(walkReads('run')).toBe(first);
      });
    }
  });

  it("a rollout or deciding agent inside a reply's frame keeps the reply's caller (it inherits); a reply keeps its own", () => {
    const later = callerFor('reply', false);
    withPricing({ caller: later }, () => {
      expect(callerFor('rollout', true)).toBe(later);
      expect(callerFor('deciding', true)).toBe(later);
      expect(callerFor('reply', true)).toEqual({ kind: 'reply', first: true });
    });
    withPricing({ caller: callerFor('deciding', true) }, () => expect(callerFor('rollout', true)).toEqual({ kind: 'rollout', first: true }));
  });

  it("the deciding Runner ranks as 'deciding', its planner's rollouts as 'rollout'", () => {
    const s = passTurn(newGame(3));
    startRunnerTurn(s);
    record(() => createAgent('runner').chooseAction(s));
    const kinds = new Set(seen.rank.map(c => c?.kind));
    expect(kinds.has('deciding')).toBe(true);
    expect([...kinds].every(k => k === 'deciding' || k === 'rollout')).toBe(true);
  }, 60_000);

  it("a reply sample's Runner is 'reply'; its first ranking is `first`, its later ones not; in-run decisions follow the ranking that started the run", () => {
    const end = newGame(5);
    record(() => runnerReply(end, true, () => 0, { from: 0, count: 1 }));
    const reply = seen.rank.filter(c => c?.kind === 'reply');
    expect(reply.length).toBeGreaterThan(1);
    expect(seen.rank.filter(c => c?.kind !== 'reply')).toEqual([]);
    expect(reply[0]!.first).toBe(true);
    // The first ranking's frame, then the later rankings' (equal callers in a row are one record)
    expect(reply.slice(1).every(c => !c!.first)).toBe(true);
    expect(seen.run.every(c => c?.kind === 'reply')).toBe(true);
  }, 60_000);

  it('the agent counts a ranking only when the order asks for one (runner/core.ts runnerDecide)', () => {
    const ai = new HeuristicRunnerAI({ planner: false, caller: 'reply' });
    const s = passTurn(newGame(3));
    startRunnerTurn(s);
    const asCaller = (ai as unknown as { asCaller<T>(fn: () => T): T }).asCaller.bind(ai);
    expect(asCaller(() => pricing().caller)).toEqual({ kind: 'reply', first: true });
    ai.rankMainActions(s);
    expect((ai as unknown as { rankings: number }).rankings).toBe(0);
    ai.chooseAction(s);
    expect((ai as unknown as { rankings: number }).rankings).toBe(1);
    // One ranking made: the run it started is still the first (in-run decisions read `first`)
    expect(asCaller(() => pricing().caller)).toEqual({ kind: 'reply', first: true });
    ai.chooseAction(s);
    expect(asCaller(() => pricing().caller)).toEqual({ kind: 'reply', first: false });
  }, 60_000);
});
