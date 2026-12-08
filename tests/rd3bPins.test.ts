import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import '../src/ai';
import { runEventOptions } from '../src/ai/prompts';
import type { RunOptions } from '../src/ai/runs';
import { cardRate } from '../src/ai/valueModel';
import { gatherRun } from '../src/ai/runner/walkView';
import { endParts, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-D 3b (brief runner-rework/briefs/rd-2f-which-credits.md, 3b rev 1; red team adversarial/2026-12-02-rd-3b/findings.md).
 * B2 (tracker R-203): Jailbreak's "If successful, draw 1 card" (rule 6.9.5a) is a success rider in the walk, priced at the
 * owner of a drawn card, cardRate(state, 'runner', 'now'), on successful ends only (it was scoreMain's flat 1.6 on every
 * Jailbreak row, a line that fails too: 11 of 62 rows in 6 Stolen Goods deals, r-d/2f/due-diligence.md section 4).
 */

const JAILBREAK = '30028', PRISEC = '30069';

function board(): GameState {
  const s = newGame(7);
  installCorpForTest(s, PRISEC, 'remote1', false);
  startRunnerTurn(s);
  s.runner.credits = 5;
  s.id = 'rd3b-board';
  return s;
}

const end = (s: GameState, over: Partial<EndBoard>): EndBoard => ({
  kind: 'breach', pool: s.runner.credits, clicks: 3, fund: 0, hosted: 0, stealth: 0, programs: 0, grip: s.runner.grip.length, damage: 0, core: 0, discard: 0,
  tags: 0, virus: [], power: [], gone: [], bounced: [], noSteal: false, labels: [], corp: s.corp.credits, up: [], ...over,
});

function breachOf(s: GameState, server: string, options: RunOptions, e: EndBoard): number {
  return inDecision(s, 'runner', () => {
    const q = gatherRun(s, server, options);
    if (typeof q === 'string') throw new Error(q);
    return endParts(s, q, options, outsidePrice(s, q, options), s.runner.credits, e, 0).breach;
  });
}

describe("R-D 3b B2: Jailbreak's draw is a success rider at cardRate('now') (6.9.5a; tracker R-203)", () => {
  it('a successful end prices the draw at the drawn-card owner, over the same end without it', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(JAILBREAK, s));
    expect(o.successDraws).toBe(1);
    const rate = inDecision(s, 'runner', () => cardRate(s, 'runner', 'now'));
    expect(rate).toBeGreaterThan(0);
    const { successDraws: _drop, ...bare } = o;
    void _drop;
    expect(breachOf(s, 'hq', o, end(s, {})) - breachOf(s, 'hq', bare, end(s, {}))).toBeCloseTo(rate, 9);
    // A noSteal end is successful too (R-204): the draw is still there
    expect(breachOf(s, 'hq', o, end(s, { noSteal: true }))).toBeCloseTo(rate, 9);
  });

  it('an end that is not successful (jack out, ended by the ice) prices no draw', () => {
    const s = board();
    const o = inDecision(s, 'runner', () => runEventOptions(JAILBREAK, s));
    expect(breachOf(s, 'hq', o, end(s, { kind: 'jack' }))).toBe(0);
    expect(breachOf(s, 'hq', o, end(s, { kind: 'out' }))).toBe(0);
  });
});
