import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { STAGE0, type ReplyCall, stage0Stats } from '../src/ai/runnerReply';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { plannerIntake } from '../src/ai/corp/candidates';
import { withDiagnostics } from '../src/ai/diagnostics';
import { type PlannerAI, type TeacherDecision, planTurn } from '../src/ai/turnPlanner';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
import { snapshot } from '../scripts/tree-teacher/snapshot';

/**
 * The teacher data logger (stage 2, branch ai-tree-teacher, netrunner-ai/teacher-run/builder-step0.md section 4): a
 * Corp look-ahead under arm D at mult > 1 records every line's end board with its one-turn and teacher samples, plus
 * STAGE0.negatives off-shortlist moves scored on the first STAGE0.r0 deep deals and never pickable. The hook changes
 * nothing of the decision: the same pick and the same reply calls, in the same order, before the negatives' own.
 */

const saved = { ...STAGE0 };
afterEach(() => void Object.assign(STAGE0, saved));

function decide(s: GameState, log: boolean) {
  const rollout = new HeuristicCorpAI({ planner: false });
  const calls: { line: string; from: number; count: number; arm: boolean }[] = [];
  const ai: PlannerAI = {
    rank: x => rollout.rankMainActions(x),
    answer: x => rollout.chooseAction(x),
    intake: (open, k) => plannerIntake(open, k),
    // Each sample evaluates the line's end board once (so the meter grows with the samples); deep samples score apart
    reply: (st, leaf, call?: ReplyCall) => {
      const { from, count } = call!.range!;
      calls.push({ line: JSON.stringify([st.corp.credits, st.corp.clicks, st.corp.hq.length, Object.keys(st.corp.servers).length]), from, count, arm: !!call?.arm });
      const values = Array.from({ length: count }, (_, k) => leaf(st) - (from + k) * (call?.arm ? 0.5 : 1));
      return { mean: values.reduce((a, b) => a + b, 0) / count, values, work: count };
    },
  };
  const ranked = inDecision(s, 'corp', () => rollout.rankMainActions(s));
  const rows: TeacherDecision[] = [];
  const before = { ...stage0Stats };
  const pick = withDiagnostics(d => {
    if (log) d.onTeacherDecision = row => rows.push(row);
    return inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { ...ai, memory: { line: [] } }));
  });
  const stats = Object.fromEntries(Object.entries(stage0Stats).map(([k, v]) => [k, v - before[k as keyof typeof before]]));
  return { pick: JSON.stringify(pick), calls, rows, stats };
}

describe('teacher data logger (branch ai-tree-teacher)', () => {
  it('logs every line and the negatives under arm D, and leaves the pick, the reply calls and the stage 0 tallies as without it', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    Object.assign(STAGE0, { mult: 2, arm: 'D' });
    // The meter counts evaluations, which the value caches make fewer on a second ask: both reads on warm caches
    decide(s, false);
    const off = decide(s, false);
    const on = decide(s, true);
    expect(decide(s, false).calls).toEqual(off.calls);
    expect(on.pick).toBe(off.pick);
    expect(on.calls.slice(0, off.calls.length)).toEqual(off.calls);
    expect(on.stats).toEqual(off.stats);
    expect(off.rows).toEqual([]);
    expect(on.rows).toHaveLength(1);
    const row = on.rows[0];
    expect(row.deep).toBe(true);
    const lines = row.lines.filter(l => !l.negative);
    const negatives = row.lines.filter(l => l.negative);
    expect(lines.filter(l => l.picked)).toHaveLength(1);
    expect(JSON.stringify(lines.find(l => l.picked)!.first)).toBe(on.pick);
    for (const l of lines) {
      expect(l.end).not.toBeNull();
      expect(l.one?.n).toBeGreaterThan(0);
      expect(l.teacher?.n).toBeGreaterThan(0);
    }
    // The negatives: off the shortlist, scored on the first r0 deep deals, never pickable, played after the decision
    expect(negatives.length).toBe(Math.min(STAGE0.negatives, negatives.length));
    expect(negatives.length).toBeGreaterThan(0);
    const firsts = new Set(lines.map(l => JSON.stringify(l.first)));
    for (const n of negatives) {
      expect(firsts.has(JSON.stringify(n.first))).toBe(false);
      expect(n.pickable).toBe(false);
      expect(n.picked).toBe(false);
      if (n.teacher) expect(n.teacher.n).toBe(STAGE0.r0);
    }
    const extra = on.calls.slice(off.calls.length);
    expect(extra.every(c => c.arm && c.from === 0 && c.count === STAGE0.r0)).toBe(true);
  }, 180000);

  it('logs nothing at mult 1 or under a one-turn arm', () => {
    const s: GameState = structuredClone(newGame(1));
    s.corp.clicks = 3;
    Object.assign(STAGE0, { mult: 1, arm: 'D' });
    expect(decide(s, true).rows).toEqual([]);
    Object.assign(STAGE0, { mult: 2, arm: 'S' });
    expect(decide(s, true).rows).toEqual([]);
  }, 180000);

  it('the snapshot keeps what the Corp sees: no Runner grip or stack identities, R&D as a count, re-dealt draws unnamed', () => {
    const s: GameState = structuredClone(newGame(1));
    const drawn = s.corp.hq[0].instanceId;
    const snap = snapshot(s, [drawn]);
    expect(snap.runner.grip).toBe(s.runner.grip.length);
    expect(snap.runner.stack).toBe(s.runner.stack.length);
    expect(snap.corp.rd).toBe(s.corp.rd.length);
    expect(snap.corp.hq[0][0]).toBeNull();
    expect(snap.corp.hq.slice(1).every(c => typeof c[0] === 'string')).toBe(true);
    const text = JSON.stringify(snap);
    for (const c of [...s.runner.grip, ...s.runner.stack]) if (!s.runner.heap.some(h => h.cardCode === c.cardCode)) expect(text).not.toContain(`"${c.cardCode}"`);
  });
});

