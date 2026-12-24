/**
 * R-305 (ruling runner-rework/r305/ruling-step0.md, Corp co-sign r305/corp-cosign.md): the Corp run term's settle stands
 * an install chain under a run prompt by the answers that can meet the run (promptChain.ts installChainAnswers), not every
 * card x server. Boards: the Corp's Drafter "add 1 card from Archives to HQ" answer mid-run, deal 2351 std (Butts in
 * Seats v I Love Hate), where the settle walked the second subroutine's install pick and every server under each
 * answer (up to 1,088 boards an ask). installChainAudit (on in tests/setup.ts) answers every pruned ask with the full
 * settle too and the setup asserts the two agree; here each board is pinned to be pruned. Butts in Seats is a wide plan
 * deck, whose take-back (planTakeBack) answers this prompt ahead of the settle, so the plan is turned off here.
 * Rules: 6.2.6a (ice installed outward of the Runner is not approached), 6.4.3 (ice is normally rezzed only as it is approached).
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { activePrompt, type GameState } from '../src/core';
import { installChainAudit } from '../src/ai/stepCounts';

const board = (n: number): GameState => JSON.parse(readFileSync(new URL(`./fixtures/r305/drafter-hq-2351-${n}.json`, import.meta.url), 'utf8'));

describe('R-305: the run term settle stands an install chain once', () => {
  let copies: number;
  beforeEach(() => {
    copies = SIMPLE.wideCopies;
    SIMPLE.wideCopies = Infinity;
  });
  afterEach(() => {
    SIMPLE.wideCopies = copies;
  });
  for (const n of [1, 2]) {
    it(`Drafter's first subroutine mid-run (board ${n}): the settle leaves install answers out and answers as the full settle`, () => {
      const s = board(n);
      const p = activePrompt(s);
      expect(p && 'source' in p ? p.source.step : undefined).toBe('hq');
      const before = { ...installChainAudit, diffs: installChainAudit.diffs.length };
      new SimpleCorpAI().chooseAction(s);
      expect(installChainAudit.pruned - before.pruned).toBeGreaterThan(0);
      expect(installChainAudit.cut - before.cut).toBeGreaterThan(50);
      expect(installChainAudit.diffs.length - before.diffs).toBe(0);
    });
  }
});
