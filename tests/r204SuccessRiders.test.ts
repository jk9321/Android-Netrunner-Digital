import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { GameState, PromptChoice } from '../src/core';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { clearHandCaches } from '../src/ai/handValues';
import { answerPrompt, runEventOptions } from '../src/ai/prompts';
import { runRestWorth, type RunOptions } from '../src/ai/runs';
import { creditCost, tagCost } from '../src/ai/subroutineCosts';
import { asSide } from '../src/ai/synergy';
import { cardRate } from '../src/ai/valueModel';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { endParts, outsidePrice, type BreachMemo, type EndBoard } from '../src/ai/runner/walkWorth';
import { installCorpForTest, newGame, runnerInstall, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-204 (brief runner-rework/briefs/r204-success-riders.md rev 1; red team adversarial/2026-12-02-r204/findings.md): a
 * successful run is successful whether or not a breach follows (rules 6.9.5a, 6.9.5b), so a run card's "if successful"
 * riders (successBonus, successCredits) are priced on every successful end, a noBreach (Privileged Access, Burner) or
 * noSteal one too (walkWorth.ts endParts). With R-207's 'none' case: no breach follows a run with breachInstead 'none',
 * so runRestWorth prices no server (runs.ts).
 */

const BURNER = '34085', PRIVILEGED = '34068', TRANSFER = '35017', OFFWORLD = '30067', PRISEC = '30069', VERBAL = '30034';

/** The riders' worth as the breach branch adds them: the bonus and the draws (R-D 3b B2); the credits are EndParts.payoff (R-D Part 5). */
function riders(state: GameState, o: RunOptions): number {
  const d = o.successDraws ?? 0;
  return (o.successBonus ?? 0) + (d > 0 ? d * cardRate(state, 'runner', 'now') : 0);
}

/** HQ unprotected; a Corp card in remote1 to make its servers real; the Runner's turn, 4 clicks, 5 credits, no heap resource. */
function board(): GameState {
  const s = newGame(7);
  installCorpForTest(s, PRISEC, 'remote1', false);
  startRunnerTurn(s);
  s.runner.credits = 5;
  s.runner.heap = [];
  s.id = 'r204-board';
  return s;
}

const end = (s: GameState, over: Partial<EndBoard>): EndBoard => ({
  kind: 'breach', pool: s.runner.credits, clicks: 3, fund: 0, hosted: 0, stealth: 0, programs: 0, grip: s.runner.grip.length, damage: 0, core: 0, discard: 0,
  tags: 0, virus: [], power: [], gone: [], bounced: [], noSteal: false, labels: [], corp: s.corp.credits, up: [], ...over,
});

/** endParts for `e` on `server`, under `options`, with an optional memo. */
function partsOf(s: GameState, server: string, options: RunOptions, e: EndBoard, memo?: BreachMemo) {
  return inDecision(s, 'runner', () => {
    const q = gatherRun(s, server, options);
    if (typeof q === 'string') throw new Error(q);
    return endParts(s, q, options, outsidePrice(s, q, options), s.runner.credits, e, 0, memo);
  });
}
/** endParts' breach for `e` on `server`, under `options`, with an optional memo. */
const breachOf = (s: GameState, server: string, options: RunOptions, e: EndBoard, memo?: BreachMemo): number => partsOf(s, server, options, e, memo).breach;

describe('R-204: the success riders on a successful end with no breach or no steal (6.9.5a)', () => {
  it('a noSteal end with a credit rider (Transfer of Wealth): the breach part is the riders, the credits the payoff at the owner\'s slide', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(TRANSFER, s));
    expect(o.successTake).toEqual({ upTo: 3, per: 2 });
    const want = inDecision(s, 'runner', () => riders(s, o));
    expect(want).not.toBe(0);
    expect(breachOf(s, 'hq', o, end(s, { noSteal: true }))).toBeCloseTo(want, 9);
    // R-D Part 5 (P4): the gain is 2 for each of up to 3 credits the Corp has at the end, on the owner's slide from the end's pool
    const g = 2 * Math.min(3, s.corp.credits);
    const payoff = partsOf(s, 'hq', o, end(s, { noSteal: true })).payoff;
    expect(payoff).toBeCloseTo(inDecision(s, 'runner', () => creditCost({ ...s, runner: { ...s.runner, credits: s.runner.credits + g } }, g)), 9);
    expect(partsOf(s, 'hq', o, end(s, { noSteal: true, corp: 1 })).payoff).toBeCloseTo(inDecision(s, 'runner', () => creditCost({ ...s, runner: { ...s.runner, credits: s.runner.credits + 2 } }, 2)), 9);
    // The rider alone, never the server: the same end with no rider is worth no breach (row 19 / M5, unchanged)
    expect(breachOf(s, 'hq', {}, end(s, { noSteal: true }))).toBe(0);
  });

  it('a negative rider on a noBreach end is charged: Privileged Access with no resource in the heap is a tag (-tagCost)', () => {
    // A resource in the rig, so a tag costs something (the Corp can trash it)
    const [s] = runnerInstall(board(), VERBAL);
    s.runner.heap = [];
    const o = inDecision(s, 'runner', () => runEventOptions(PRIVILEGED, s));
    expect(o.noBreach).toBe(true);
    const tag = inDecision(s, 'runner', () => tagCost(s));
    expect(tag).toBeGreaterThan(0);
    expect(o.successBonus).toBeCloseTo(-tag, 9);
    expect(breachOf(s, 'archives', o, end(s, {}))).toBeCloseTo(-tag, 9);
  });

  it('ends that are not successful stay 0 (jack, out)', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(BURNER, s));
    expect(breachOf(s, 'hq', o, end(s, { kind: 'jack' }))).toBe(0);
    expect(breachOf(s, 'hq', o, end(s, { kind: 'out' }))).toBe(0);
  });

  it('red team F2: a noSteal end writes no breach memo, so a plain end on the same memo key keeps its own breach', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(TRANSFER, s));
    const plain = end(s, {});
    const fresh = breachOf(s, 'hq', o, plain);
    const memo: BreachMemo = new Map();
    const stolen = breachOf(s, 'hq', o, end(s, { noSteal: true }), memo);
    expect(memo.size).toBe(0);
    expect(breachOf(s, 'hq', o, plain, memo)).toBe(fresh);
    expect(memo.size).toBe(1);
    // And the noSteal end asked after the plain one does not read the plain one's memo
    expect(breachOf(s, 'hq', o, end(s, { noSteal: true }), memo)).toBe(stolen);
    // The plain end's breach with no rider is beta's: the server plus nothing
    expect(breachOf(s, 'hq', {}, plain)).toBeCloseTo(fresh - inDecision(s, 'runner', () => riders(s, o)), 9);
  });

  it('line level, the end forced (HQ unprotected): a Burner run\'s line holds its successBonus as the breach part', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(BURNER, s));
    expect(o).toMatchObject({ noBreach: true, successBonus: 3 });
    const a = inDecision(s, 'runner', () => runLine(s, 'hq', o));
    expect(a.end?.kind).toBe('breach');
    expect(a.parts!.breach).toBe(3);
  });
});

describe('R-204: Burner on the NRDB 1571 T1 board (4 clicks, HQ 3 cards, unprotected)', () => {
  afterEach(() => vi.restoreAllMocks());

  const fixture = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r204/burner-1571-T1-k4.json', import.meta.url), 'utf8'));
  const burnerRow = (s: GameState): number => {
    clearHandCaches();
    const runner = createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): { action: { cardInstanceId?: string }; score: number }[] };
    const id = s.runner.grip.find(c => c.cardCode === BURNER)!.instanceId;
    return asSide('runner', () => runner.rankMainActions(structuredClone(s))).find(r => r.action.cardInstanceId === id)!.score;
  };

  it('its row rises by its successBonus (3) against the same row with the bonus 0 (beta priced the bonus 0: -9.32, now -6.32)', () => {
    const s = fixture();
    const priced = burnerRow(s);
    const entry = CARDS[BURNER];
    const real = entry.run!;
    vi.spyOn(entry, 'run').mockImplementation(state => ({ ...real(state), successBonus: 0 }));
    // The same id: the Runner's view deals the unseen cards by it, and the tag prices read them
    const without = burnerRow(s);
    expect(priced - without).toBeCloseTo(3, 2);
  });
});

describe('R-204 with R-207\'s \'none\' case: Burner\'s own prompts read no phantom HQ breach (red team F1)', () => {
  /** burner-where.json at Burner's pick (choose 2 of the 3 revealed HQ cards), the middle one Offworld Office if `agenda`. */
  function pick(agenda: boolean): { s: GameState; memory: Map<string, string> } {
    const fx = JSON.parse(readFileSync(new URL('./fixtures/runner-prompt-view/burner-where.json', import.meta.url), 'utf8'));
    const s: GameState = fx.state;
    if (agenda) {
      s.corp.hq[1].cardCode = OFFWORLD;
      s.corp.knownToRunner!.find(k => k.id === s.corp.hq[1].instanceId)!.code = OFFWORLD;
    }
    const ids = s.corp.hq.map(c => c.instanceId);
    s.pendingPrompts = [
      { kind: 'effect_cards', side: 'runner', message: 'Burner: choose 2 of the revealed cards to add to R&D.', candidateIds: ids, min: 2, max: 2, source: { cardCode: BURNER, instanceId: 'inst-72', step: 'pick', data: {} }, id: 'prompt-20' },
    ] as GameState['pendingPrompts'];
    s.id = `r204-burner-pick-${agenda}`;
    return { s, memory: new Map(fx.memory) };
  }

  it('runRestWorth is 0 after a successful Burner run, with or without a known agenda in HQ', () => {
    for (const agenda of [false, true]) {
      const { s } = pick(agenda);
      expect(s.activeRun?.breachInstead).toBe('none');
      expect(inDecision(s, 'runner', () => runRestWorth(s))).toBe(0);
    }
  });

  it('the pick sends the known Offworld Office to R&D (it does not stay in HQ)', () => {
    const { s, memory } = pick(true);
    const a = inDecision(s, 'runner', () => answerPrompt(s, 'runner', memory));
    const choice = (a as { choice: PromptChoice }).choice as { cardInstanceIds: string[] };
    expect(choice.cardInstanceIds).toContain(s.corp.hq[1].instanceId);
  });
});
