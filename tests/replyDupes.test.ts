import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameAction, GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { type PlannerAI, endBoardKey, replyRounds } from '../src/ai/turnPlanner';
import type { ReplyBudget } from '../src/ai/runnerReply';
import { planWith, tuning } from '../src/ai/synergy';
import { newGame } from './helpers';

/**
 * F275: lines that reach one end board are one line of the Corp's reply budget (turnPlanner.ts endBoardKey, replyRounds
 * `key`), so the top-k extras (runnerReply.ts topBudget) go to k distinct boards. Count and trace:
 * netrunner-ai/fixes/corp-1215/lane-c/trace.md.
 */

/** A fresh game, and two copies of one of its R&D cards taken out of R&D (the second under a new instance id). */
function twoCopies() {
  const s: GameState = structuredClone(newGame(1));
  const x = s.corp.rd.shift()!;
  const y = { ...structuredClone(x), instanceId: 'inst-900' };
  return { s, x, y };
}
const remote = (id: string, root: GameState['corp']['hq']) => ({ id, name: id, isRemote: true, ice: [], root }) as unknown as GameState['corp']['servers'][string];

describe('F275: one end board, one reply line', () => {
  it('the key relabels copies of one card: either copy in a place is the same board; copies in different places are not', () => {
    const { s, x, y } = twoCopies();
    const place = (inRemote: typeof x, inHq: typeof x, server = 'remote-9') => {
      const t = structuredClone(s);
      t.corp.hq = [...t.corp.hq, structuredClone(inHq)];
      t.corp.servers[server] = remote(server, [structuredClone(inRemote)]);
      return t;
    };
    const k = (t: GameState, bonus = 0) => endBoardKey(t, undefined, undefined, bonus);
    // x installed and y in HQ reads as y installed and x in HQ
    expect(k(place(x, y))).toBe(k(place(y, x)));
    // Another server, another bonus, or a counter on the installed copy: another board
    expect(k(place(x, y))).not.toBe(k(place(x, y, 'remote-8')));
    expect(k(place(x, y))).not.toBe(k(place(x, y), 1));
    const advanced = place(x, y);
    advanced.corp.servers['remote-9'].root[0].advancementCounters = 1;
    expect(k(place(x, y))).not.toBe(k(advanced));
    // Both copies in one remote against one copy there and one in HQ
    const both = structuredClone(s);
    both.corp.servers['remote-9'] = remote('remote-9', [structuredClone(x), structuredClone(y)]);
    expect(k(both)).not.toBe(k(place(x, y)));
    // The seen arrivals and the redeal set are part of the key, by card
    expect(endBoardKey(place(x, y), [x.instanceId], undefined, 0)).toBe(endBoardKey(place(y, x), [y.instanceId], undefined, 0));
    expect(endBoardKey(place(x, y), [x.instanceId], undefined, 0)).not.toBe(endBoardKey(place(x, y), [y.instanceId], undefined, 0));
  });

  it('replyRounds: a line whose key an earlier line has is that line (its index, no sample played)', () => {
    const played: number[] = [];
    const ai: PlannerAI = {
      rank: () => [],
      answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
      reply: (st, _leaf, call) => {
        played.push(st.turnNumber);
        return { mean: st.turnNumber, values: Array(call!.range!.count).fill(st.turnNumber), work: 1 };
      },
    };
    // Every new line's sample 0, then nothing
    const once: ReplyBudget = { next: (lines, _s, open) => (open ? lines.flatMap((l, line) => (l.n ? [] : [{ line, from: 0, count: 1 }])) : null) };
    const r = replyRounds(ai, once);
    const at = (turnNumber: number) => ({ turnNumber }) as GameState;
    expect(r.add(at(1), () => 0, undefined, 0, 'a')).toBe(0);
    expect(r.add(at(2), () => 0, undefined, 0, 'a')).toBe(0);
    expect(r.add(at(3), () => 0, undefined, 0, 'b')).toBe(1);
    // No key: always a line of its own (callers that do not key their lines)
    expect(r.add(at(4), () => 0)).toBe(2);
    expect(r.add(at(5), () => 0)).toBe(3);
    const lines = r.close();
    expect(lines.length).toBe(4);
    expect(played).toEqual([1, 3, 4, 5]);
  });

  // Lockstep board (scripts/f275/lockstep.ts, seed 7000 Flower in a Hurricane v I love hate, T2 with 2 clicks): Anoetic Void
  // on HQ and La Costa Grid on a new remote are one end board (the rest of the turn plays the other card). Before, both took
  // places in the top 3 and the credit click (best by its one sample) was left out of the extras and the pick; now the board
  // is one line, the credit click gets its 4 samples (-4.77) and beats Charlotte Caçador's advance (-5.71).
  // Run with plan.hqSlotDensity off: this pins the duplicate-board rule on the board as recorded. With it on, Anoetic Void
  // on HQ reads one HQ access at R&D's density (3.38, not today's 6.25 with Fujii Asset Retrieval held), falls from first
  // to fifth in the order and leaves the planner's candidates, so the board has no pair to merge (the pick stays the
  // credit click).
  it('lockstep board 7000 T2: the repeated board is one line and the extras reach the credit click, the pick', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/f275-flower-7000-t2.json', import.meta.url), 'utf8'));
    const was = tuning.plan;
    tuning.plan = planWith(was, ['hqSlotDensity']);
    let seen: ReturnType<typeof decide>;
    try {
      seen = decide(s);
    } finally {
      tuning.plan = was;
    }
    const { pick, values, actions } = seen;
    const title = (a: GameAction) => (a.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === a.cardInstanceId)?.cardCode : a.type);
    const at = (code: string) => values[actions.findIndex(a => title(a) === code)];
    // Anoetic Void (30050) on HQ and La Costa Grid (26112) on a new remote: one board, one value
    expect(at('30050')).toBe(at('26112'));
    expect(pick.type).toBe('GAIN_CREDIT');
  }, 120000);

  // A board with no repeated end board plays as before: values and pick identical to beta 8885f25 at the merge
  // (scripts/f275/boards.ts); pinned by its pick
  it('a board with no repeated end board keeps its pick (hidden-draws-1001-t10: ice on R&D)', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/hidden-draws-1001-t10.json', import.meta.url), 'utf8'));
    const { pick } = decide(s);
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-29', targetServerId: 'rd' });
  }, 120000);
});

/** The Normal Corp's pick on `s` and its look-ahead's candidate values (the first planner decision). */
function decide(s: GameState) {
  return withDiagnostics(d => {
    let seen: { values: number[]; actions: GameAction[] } = { values: [], actions: [] };
    d.onCandidates = (side, values, actions) => {
      if (side === 'corp' && !seen.actions.length) seen = { values: [...values], actions: [...actions] };
    };
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(s));
    return { pick, ...seen };
  });
}
