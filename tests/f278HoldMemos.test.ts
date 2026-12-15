/**
 * F278 (report-49 seed 2228128952, Corp T13: one Corp decision took 416 s at a 4.9 GB peak and ran a CI batch piece out
 * of memory). A hold answer kept for the decision holds values only, never its walks' memos: the agenda remote's
 * question here walks every rez set (none holds), and kept memos held millions of walk nodes across the decision.
 * The run sequence (`entries`) walks its own memos, read bounded then in full the same as a fresh answer's.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { answerHold, entriesUpTo, solveTurn, turnQuestion } from '../src/ai/corp/hold';
import { nextTurn } from '../src/ai/nextTurnMoney';
import { walkWork } from '../src/ai/walk/traversal';

const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f278-report49-s2228128952-t13.json', import.meta.url), 'utf8'));

describe('F278: hold answers keep no walk memos', () => {
  it('answers the agenda remote with values only, and reads entries as a fresh answer does', () => {
    const s = board();
    const q = turnQuestion(s, 'remote-3', s.corp.credits, nextTurn(s));
    expect(q.ice).toHaveLength(5);
    const a = solveTurn(q);
    expect(a.holds).toBe(false);
    expect(Object.keys(a).sort()).toEqual(['holds', 'need', 'set', 'work']);
    // Bounded, then in full: the same entries as one fresh full read, and the same walk work counted (the steps walked
    // once, charged back when read again)
    const work = (f: () => number): [number, number] => {
      const q0 = walkWork.q;
      const v = f();
      return [v, walkWork.q - q0];
    };
    const fresh = answerHold(q);
    const [all, freshWork] = work(() => fresh.entries);
    const h = answerHold(q);
    const [bounded, w1] = work(() => entriesUpTo(h, 1));
    const [full, w2] = work(() => h.entries);
    expect(bounded).toBe(Math.min(all, 1));
    expect(full).toBe(all);
    expect(w1 + w2).toBe(freshWork);
  }, 120_000);
});
