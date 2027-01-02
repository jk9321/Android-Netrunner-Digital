import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { readFileSync } from 'node:fs';
import { GameState, activePrompt, findCardAnywhere, isLegalAction } from '../src/core';
import { answerPrompt, installPlays, installPlayStats, promptAnswers } from '../src/ai/prompts';
import { frameChecks, withPricing } from '../src/ai/pricing';
import { asSide } from '../src/ai/synergy';
import { inDecision } from '../src/ai/handValues';

/**
 * R-272b (brief runner-rework/briefs/rd-272b-prompt-topk.md, ruling r272b/ruling-step0.md): inside look-ahead
 * (pricing().frozen) a Runner install pick scores each distinct play once; the real answer scores every answer.
 * Board: Muse's install prompt from a self-play game (tests/fixtures/runner-prompt-view/muse-install.json), 15 answers,
 * Principia, Coalescence, LilyPAD, Ritual and Fermenter twice in the stack, one program with two trash answers.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/runner-prompt-view/muse-install.json', import.meta.url), 'utf8')).state;
/** Inside a Runner decision's look-ahead, as a planner playout or the Corp's sampled Runner turn asks it. */
const lookAhead = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', () => withPricing({ frozen: true }, f)));
const ids = (s: GameState, a: unknown) => {
  const c = (a as { choice: { cardInstanceIds: string[]; trashFirst?: string[] } }).choice;
  return { codes: c.cardInstanceIds.map(id => findCardAnywhere(s, id)?.cardCode).join(','), trash: [...(c.trashFirst ?? [])].sort().join(',') };
};

describe('R-272b: one score per distinct install play in look-ahead', () => {
  beforeEach(() => {
    installPlayStats.on = true;
    installPlayStats.asks = 0;
    installPlayStats.folded = 0;
    installPlayStats.staged = 0;
  });
  afterEach(() => {
    installPlayStats.on = false;
  });

  it('folds stack copies of one card into the first, and keeps trash answers apart', () => {
    const s = board();
    const prompt = activePrompt(s)!;
    const options = promptAnswers(s, 'runner');
    const plays = installPlays(s, 'runner', prompt, options)!;
    expect(plays.copyOf.size).toBeGreaterThan(0);
    expect(plays.unique.length + plays.copyOf.size).toBe(options.length);
    for (const [i, kept] of plays.copyOf) {
      expect(kept).toBeLessThan(i);
      expect(ids(s, options[i])).toEqual(ids(s, options[kept]));
      for (const id of (options[i] as { choice: { cardInstanceIds: string[] } }).choice.cardInstanceIds) {
        expect(s.runner.stack.some(c => c.instanceId === id) || s.runner.heap.some(c => c.instanceId === id)).toBe(true);
      }
    }
    // The two trash answers of one program are two plays
    const trash = options.map((a, i) => ({ i, ...ids(s, a) })).filter(x => x.trash);
    expect(trash.length).toBeGreaterThanOrEqual(2);
    expect(trash.every(x => !plays.copyOf.has(x.i))).toBe(true);
  });

  it('in look-ahead it folds, the on-hit audit scores every folded copy, and the answer is legal', () => {
    expect(frameChecks.on).toBe(true);
    const s = board();
    const a = lookAhead(s, () => answerPrompt(s, 'runner'));
    expect(isLegalAction(structuredClone(s), a)).toBe(true);
    expect(installPlayStats.asks).toBeGreaterThan(0);
    expect(installPlayStats.folded).toBeGreaterThan(0);
  });

  it('the real answer (not frozen) scores every answer: the short path is never taken', () => {
    const s = board();
    answerPrompt(s, 'runner');
    expect(installPlayStats.asks).toBe(0);
    expect(installPlayStats.folded).toBe(0);
  });

  // A Muse install with the memory full (saved from a reply sample of Still No Targets v Umbrella, step 0's deal 2761,
  // turn 2, scripts/r272b/step0.ts DUMP with DUMP_TRASH=8): most answers trash a program first
  const full = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r272b/muse-trash-first.json', import.meta.url), 'utf8')).state;

  /** Inside a Corp decision's look-ahead: the Runner's turn the Corp imagines (its sampled reply). */
  const corpLookAhead = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => asSide('runner', () => withPricing({ frozen: true }, f))));

  it("with trash answers, the Corp's look-ahead scores two stages: fewer plays, and a legal answer", () => {
    const s = full();
    const options = promptAnswers(s, 'runner');
    const plays = installPlays(s, 'runner', activePrompt(s)!, options)!;
    expect(plays.unique.some(i => plays.trash[i])).toBe(true);
    const short = corpLookAhead(s, () => answerPrompt(s, 'runner'));
    expect(installPlayStats.asks).toBeGreaterThan(0);
    expect(installPlayStats.staged).toBeGreaterThan(0);
    expect(isLegalAction(structuredClone(s), short)).toBe(true);
    expect(options.some(a => JSON.stringify(a) === JSON.stringify(short))).toBe(true);
  });

  it("the Runner's own look-ahead on that board folds copies but scores every distinct play (no stages)", () => {
    const s = full();
    const answer = lookAhead(s, () => answerPrompt(s, 'runner'));
    expect(installPlayStats.asks).toBeGreaterThan(0);
    expect(installPlayStats.staged).toBe(0);
    expect(isLegalAction(structuredClone(s), answer)).toBe(true);
  });

  it('the real answer on that board scores every answer (pinned: R-D ruling (a))', () => {
    const s = full();
    asSide('runner', () => inDecision(s, 'runner', () => answerPrompt(s, 'runner')));
    expect(installPlayStats.asks).toBe(0);
    expect(installPlayStats.staged).toBe(0);
  });

  it('other prompts are not install picks', () => {
    const s = board();
    const prompt = activePrompt(s)!;
    const options = promptAnswers(s, 'runner');
    expect(installPlays(s, 'corp', prompt, options)).toBeNull();
    const bare = { ...prompt, source: { ...(prompt as { source: object }).source, data: {} } } as typeof prompt;
    expect(installPlays(s, 'runner', bare, options)).toBeNull();
  });
});
