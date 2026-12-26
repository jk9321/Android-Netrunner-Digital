import { describe, expect, it } from 'vitest';
import fixture from './fixtures/counter-stock-prompts.json';
import { createAgent } from '../src/ai';
import { activePrompt, createInitialGameState, executeAction, type GameAction, type GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { breachAccesses } from '../src/ai/accessPrices';
import { counterSteps, counterWorth, countersWorth } from '../src/ai/counterValues';
import { lock, perTurn, runnerEffect } from '../src/ai/effectValues';
import { newGame, startRunnerTurn } from './helpers';

// The Twinning and WAKE Implant keep placing power counters and spend them on breaches (The Twinning: 1 the first time
// each turn credits are spent from an installed card, up to 2 on an HQ or R&D breach; WAKE Implant: 1 on each successful
// HQ run, up to 3 on an R&D breach; rule 7.3.5b, an ability that accesses additional cards). Their counters are priced as a
// stock: a held one at what one more adds to what the stock turns into, not at a full access.
const TWINNING = '33010', WAKE = '33078', PENNYSHAVER = '30014';

/** A board with only `code` in the rig holding `h` power counters, and a credit-holding card when `credits`. */
function board(code: string, h: number, credits: boolean) {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  const card = createCardInstance(s, code);
  card.tokens = { ...card.tokens, power: h };
  (code === WAKE ? s.runner.rig.hardware : s.runner.rig.resources).push(card);
  if (credits) {
    const penny = createCardInstance(s, PENNYSHAVER);
    penny.tokens = { ...penny.tokens, credit: 2 };
    s.runner.rig.programs.push(penny);
  }
  startRunnerTurn(s);
  return { s, card };
}
const runner = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));

describe('a counter stock (The Twinning, WAKE Implant)', () => {
  it('prices the last of a large stock near 0: it is never needed before the next counters come', () => {
    for (const code of [TWINNING, WAKE]) {
      const { s, card } = board(code, 8, true);
      const [last, one] = runner(s, () => [counterSteps(s, card, 'power', 7, 1), counterWorth(s, card, 'power')]);
      expect(one, code).toBeGreaterThan(1);
      expect(last, code).toBeLessThan(0.05 * one);
    }
  });

  it('keeps a lone counter near a full access when nothing places more: the next breach spends it', () => {
    const { s, card } = board(TWINNING, 1, false);
    const [held, one, first] = runner(s, () => [counterSteps(s, card, 'power', 0, 1), counterWorth(s, card, 'power'), perTurn(s, 1, 'runner', 0, 1, 1, lock())]);
    // one breach a turn spends it on the first turn ahead, at that turn's share
    expect(held).toBeCloseTo(first * one, 6);
    expect(held).toBeGreaterThan(0.5 * one);
  });

  it('nets a counter gained and then spent to nothing: the held worth and the spend cost are the same steps', () => {
    const { s, card } = board(TWINNING, 3, true);
    const worth = (h: number) => runner(s, () => counterSteps(s, card, 'power', 0, h));
    const [w1, w3, w4] = [worth(1), worth(3), worth(4)];
    expect(runner(s, () => countersWorth(s, card, 'power'))).toBeCloseTo(w3, 9);
    expect(w4 - w3).toBeCloseTo(runner(s, () => counterSteps(s, card, 'power', 3, 1)), 9);
    // a breach of HQ spends 2 of the 3: its cost is the worth the stock loses
    const cost = runner(s, () => breachAccesses(s, 'hq').cost);
    expect(cost).toBeCloseTo(w3 - w1, 9);
  });

  it("prices the installed card's own stream at S(0): the counters it will place, at a spent counter's worth", () => {
    for (const code of [TWINNING, WAKE]) {
      const { s, card } = board(code, 0, true);
      const [stream, held1] = runner(s, () => [runnerEffect(s, code, card) ?? 0, counterSteps(s, card, 'power', 0, 1)]);
      expect(stream, code).toBeGreaterThan(0);
      // a counter on top of a stream that already spends at its cap adds less than the stream's first turn
      expect(held1, code).toBeLessThan(runner(s, () => counterWorth(s, card, 'power')));
    }
  });
});

describe('the spend prompt on recorded Standard games (beta fa5603ab, run 51717523382), where the full-access price declined', () => {
  const deck = (name: string) => STANDARD_POOL_DECKS.find(d => d.name === name)!;
  const at = (g: (typeof fixture)['twinning']): GameState => {
    let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp) as never, deck(g.runner) as never)), stops: g.startStops as GameState['stops'] };
    for (const m of g.moves) s = executeAction(s, m as GameAction);
    return s;
  };
  const answer = (s: GameState): string | undefined => {
    const a = createAgent('runner').chooseAction(structuredClone(s));
    return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined;
  };

  it('The Twinning: 3 counters, an R&D breach (Dullumination Vic v High Speed Rail, turn 14): spends 2', () => {
    const s = at(fixture.twinning);
    expect((activePrompt(s) as { source?: { cardCode: string } }).source?.cardCode).toBe(TWINNING);
    expect(answer(s)).toBe('2');
  });

  it("WAKE Implant: 4 counters, an R&D breach (MA Zahya v Efficiency Ob, turn 20): spends 3", () => {
    const s = at(fixture.wake);
    expect((activePrompt(s) as { source?: { cardCode: string } }).source?.cardCode).toBe(WAKE);
    expect(answer(s)).toBe('3');
  });
});
