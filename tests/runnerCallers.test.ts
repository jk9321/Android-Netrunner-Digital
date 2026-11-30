import { describe, expect, it, vi } from 'vitest';
import { createAgent } from '../src/ai';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { runnerReply } from '../src/ai/runnerReply';
import { pricing, withPricing } from '../src/ai/pricing';
import { callerFor } from '../src/ai/runner/callers';
import type { Caller } from '../src/ai/runner/callers';
import { newGame, passTurn, startRunnerTurn } from './helpers';

/**
 * R-C1 W2 commit 0 (brief rc1-w2-readers-move.md, C1, Rev 1 S5 and M6): the caller kind rides in the pricing frame, set
 * by the Runner agent as it decides. Recorded at the ranking's own frame (each move it scores) and at each in-run decision
 * that falls back to runner/run.ts runAction. Untangle U1c commit 2 deleted the caller table, its dispatch (walkReads) and
 * the reply's ranking index (`first`, the agent's `rankings`): their pins went with them (the table empty, the first
 * ranking apart from the later ones, the agent counting its rankings). The kind stays for commit 3.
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
  it("a rollout or deciding agent inside a reply's frame keeps the reply's caller (it inherits); a reply keeps its own", () => {
    expect(pricing().caller).toBeNull();
    const reply = callerFor('reply');
    withPricing({ caller: reply }, () => {
      expect(callerFor('rollout')).toBe(reply);
      expect(callerFor('deciding')).toBe(reply);
      expect(callerFor('reply')).toBe(reply);
    });
    withPricing({ caller: callerFor('deciding') }, () => expect(callerFor('rollout')).toEqual({ kind: 'rollout' }));
  });

  it("the deciding Runner ranks as 'deciding', its planner's rollouts as 'rollout'", () => {
    const s = passTurn(newGame(3));
    startRunnerTurn(s);
    record(() => createAgent('runner').chooseAction(s));
    const kinds = new Set(seen.rank.map(c => c?.kind));
    expect(kinds.has('deciding')).toBe(true);
    expect([...kinds].every(k => k === 'deciding' || k === 'rollout')).toBe(true);
  }, 60_000);

  it("a reply sample's Runner is 'reply', at every ranking and in-run decision", () => {
    const end = newGame(5);
    record(() => runnerReply(end, true, () => 0, { from: 0, count: 1 }));
    const reply = seen.rank.filter(c => c?.kind === 'reply');
    // One frozen caller per kind (equal callers in a row are one record): every ranking's frame is the reply's
    expect(reply).toEqual([{ kind: 'reply' }]);
    expect(seen.rank.filter(c => c?.kind !== 'reply')).toEqual([]);
    expect(seen.run.every(c => c?.kind === 'reply')).toBe(true);
  }, 60_000);
});
