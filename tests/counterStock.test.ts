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
import { newGame, startRunnerTurn } from './helpers';
import { lock, perTurn } from '../src/ai/valueModel';
import { accessWorth } from '../src/ai/effectValues';
import { CARDS } from '../src/ai/cards';

// The Twinning and WAKE Implant keep placing power counters and spend them on breaches (The Twinning: 1 the first time
// each turn credits are spent from an installed card, up to 2 on an HQ or R&D breach; WAKE Implant: 1 on each successful
// HQ run, up to 3 on an R&D breach; rule 7.3.5b, an ability that accesses additional cards). Their counters are priced as a
// stock: a held one at what one more adds to what the stock turns into, not at a full access.
const TWINNING = '33010', WAKE = '33078', AZIMAT = '35029', DAILY_CASTS = '26094', DEBBIE = '34019';

/** A board with only `code` in the rig holding `h` power counters, and a card that holds `credits` of its own to pay with (Azimat), or only to take (`from`). */
function board(code: string, h: number, credits: number | undefined, from = AZIMAT) {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  const card = createCardInstance(s, code);
  card.tokens = { ...card.tokens, power: h };
  (code === WAKE ? s.runner.rig.hardware : s.runner.rig.resources).push(card);
  if (credits !== undefined) {
    const host = createCardInstance(s, from);
    host.tokens = { ...host.tokens, credit: credits };
    (from === AZIMAT ? s.runner.rig.programs : s.runner.rig.resources).push(host);
  }
  startRunnerTurn(s);
  return { s, card };
}
const runner = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));

describe('a counter stock (The Twinning, WAKE Implant)', () => {
  it('prices the last of a large stock near 0: it is never needed before the next counters come', () => {
    // WAKE Implant spends up to 3 on an R&D breach and gains 1 on an HQ run, so its stock runs down: 10 counters are large
    for (const [code, held] of [[TWINNING, 8], [WAKE, 10]] as const) {
      const { s, card } = board(code, held, 2);
      const [last, one] = runner(s, () => [counterSteps(s, card, 'power', held - 1, 1), counterWorth(s, card, 'power')]);
      expect(one, code).toBeGreaterThan(1);
      expect(last, code).toBeLessThan(0.05 * one);
    }
  });

  it('keeps a lone counter near a full access when nothing places more: the next breach spends it', () => {
    const { s, card } = board(TWINNING, 1, undefined);
    const [held, one, first] = runner(s, () => [counterSteps(s, card, 'power', 0, 1), counterWorth(s, card, 'power'), perTurn(s, 1, 'runner', 0, 1, 1, lock())]);
    // one breach a turn spends it on the first turn ahead, at that turn's share
    expect(held).toBeCloseTo(first * one, 6);
    expect(held).toBeGreaterThan(0.5 * one);
  });

  it('nets a counter gained and then spent to nothing: the held worth and the spend cost are the same steps', () => {
    const { s, card } = board(TWINNING, 3, 2);
    const worth = (h: number) => runner(s, () => counterSteps(s, card, 'power', 0, h));
    const [w1, w3, w4] = [worth(1), worth(3), worth(4)];
    expect(runner(s, () => countersWorth(s, card, 'power'))).toBeCloseTo(w3, 9);
    expect(w4 - w3).toBeCloseTo(runner(s, () => counterSteps(s, card, 'power', 3, 1)), 9);
    // a breach of HQ spends 2 of the 3: its cost is the worth the stock loses
    const cost = runner(s, () => breachAccesses(s, 'hq').cost);
    expect(cost).toBeCloseTo(w3 - w1, 9);
  });
});

describe("The Twinning's own worth: the counters it can get", () => {
  // "The first time each turn you spend credits from an installed card, place 1 power counter on this resource."
  const worth = (credits: number | undefined, from?: string) => {
    const { s } = board(TWINNING, 0, credits, from);
    // startRunnerTurn refills what recurs: put the count back on a copy
    const t = structuredClone(s);
    for (const c of [...t.runner.rig.programs, ...t.runner.rig.resources]) if (c.cardCode !== TWINNING) c.tokens.credit = credits ?? 0;
    return runner(t, () => [CARDS[TWINNING]!.runner!(t, TWINNING), perTurn(t, 0.4 * accessWorth(t, 'any'), 'runner')]);
  };

  it('is nothing with no installed card to spend credits from, and with one whose credits are only taken (Daily Casts)', () => {
    expect(worth(undefined)[0]).toBe(0);
    expect(worth(8, DAILY_CASTS)[0]).toBe(0);
  });

  it('is its accesses with a card out whose credits pay costs, also once those are spent this turn', () => {
    for (const credits of [2, 0]) {
      const [own, accesses] = worth(credits);
      expect(own).toBeGreaterThan(0);
      expect(own).toBeCloseTo(accesses, 9);
    }
    // "[click]: Run any server. You can spend hosted credits during that run."
    expect(worth(2, DEBBIE)[0]).toBeGreaterThan(0);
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
