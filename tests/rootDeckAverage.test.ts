import { afterEach, describe, expect, it } from 'vitest';
import { GameState, createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { cardRate, valueLoops } from '../src/ai/valueModel';
import { asSide, withPricing } from '../src/ai/pricing';
import { inDecision, deckAvgStats } from '../src/ai/handValues';
import { newGame } from './helpers';

// In a decision the deck's average card prices each deck card's played worth once, on the decision's board, and applies
// the asking board's credits (heldWorth's SOON): freezing the whole held worth at the root kept the Corp broke more
// (+6.9 ± 2.7, run 43326772375). Every board of a Runner decision, and the Corp's playouts.
const playout = <T,>(work: () => T): T => withPricing({ frozen: true }, work);
const withCredits = (s: GameState, credits: number): GameState => ({ ...s, corp: { ...s.corp, credits } });

describe('deck average at the decision root', () => {
  it('a board that spent its money down prices its draws lower, as the per-board average did', () => {
    const root = withCredits(newGame(3), 8);
    const [rich, broke] = asSide('corp', () => inDecision(root, 'corp', () => playout(() => [cardRate(root, 'corp', 'now'), cardRate(withCredits(root, 0), 'corp', 'now')])));
    expect(broke).toBeLessThan(rich);
    // Outside the decision (the per-board price) the same order holds
    const freshRich = cardRate(root, 'corp', 'now');
    const freshBroke = cardRate(withCredits(root, 0), 'corp', 'now');
    expect(freshBroke).toBeLessThan(freshRich);
  });

  it("prices each deck card once per decision and averages over the asking board's deck", () => {
    const root = withCredits(newGame(4), 6);
    const before = deckAvgStats.priced;
    const [full, drawn, again] = asSide('corp', () =>
      inDecision(root, 'corp', () =>
        playout(() => {
        const a = cardRate(root, 'corp', 'now');
        // A line that drew the top card: the same prices, one card fewer
        const after: GameState = { ...root, corp: { ...root.corp, rd: root.corp.rd.slice(1) } };
        const b = cardRate(after, 'corp', 'now');
        const c = cardRate(root, 'corp', 'now');
        return [a, b, c];
        }),
      ),
    );
    expect(deckAvgStats.priced - before).toBe(root.corp.rd.length);
    expect(again).toBe(full);
    expect(drawn).not.toBe(full);
  });

  it("a Runner decision's own boards take the root prices, for either deck", () => {
    const root = withCredits(newGame(5), 6);
    const before = { served: deckAvgStats.served, priced: deckAvgStats.priced };
    asSide('runner', () =>
      inDecision(root, 'runner', () => {
        cardRate(root, 'corp', 'now');
        cardRate(root, 'runner', 'now');
        cardRate(withCredits(root, 5), 'corp', 'now');
      }),
    );
    expect(deckAvgStats.served - before.served).toBe(3);
    expect(deckAvgStats.priced - before.priced).toBe(root.corp.rd.length + root.runner.stack.length);
  });

  it("a Corp decision's own boards, outside its playouts, are priced per board", () => {
    const root = withCredits(newGame(5), 6);
    const before = deckAvgStats.served;
    asSide('corp', () =>
      inDecision(root, 'corp', () => {
        cardRate(root, 'corp', 'now');
        cardRate(root, 'runner', 'now');
      }),
    );
    expect(deckAvgStats.served).toBe(before);
  });

  it('outside a decision the price is the per-board one', () => {
    const root = withCredits(newGame(5), 6);
    const before = deckAvgStats.served;
    cardRate(root, 'corp', 'now');
    cardRate(root, 'runner', 'now');
    expect(deckAvgStats.served).toBe(before);
  });

  it("in a playout the Runner's stack takes the root prices too: priced once, averaged over the asking board's stack", () => {
    const root = newGame(5);
    const before = deckAvgStats.priced;
    const [full, drawn, again] = asSide('corp', () =>
      inDecision(root, 'corp', () =>
        playout(() => {
          const a = cardRate(root, 'runner', 'now');
          const after: GameState = { ...root, runner: { ...root.runner, stack: root.runner.stack.slice(1) } };
          return [a, cardRate(after, 'runner', 'now'), cardRate(root, 'runner', 'now')];
        }),
      ),
    );
    expect(deckAvgStats.priced - before).toBe(root.runner.stack.length);
    expect(again).toBe(full);
    expect(drawn).not.toBe(full);
  });

  it('a board asked again for the same money is served its own sum; another money is summed afresh', () => {
    const root = withCredits(newGame(6), 6);
    const hits = deckAvgStats.sumHits;
    const [a, b, c] = asSide('corp', () =>
      inDecision(root, 'corp', () => playout(() => [cardRate(root, 'corp', 'now'), cardRate(root, 'corp', 'now'), cardRate(withCredits(root, 0), 'corp', 'now')])),
    );
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(deckAvgStats.sumHits - hits).toBeGreaterThanOrEqual(1);
  });

  // Stale hits (the threatCacheAudit style): with the audit on, every card price the decision's cache serves is priced
  // again on the root and must be the same. A key missing something the price reads shows as a mismatch.
  afterEach(() => {
    deckAvgStats.audit = false;
  });
  it('every price served from the decision cache is the price of its root (on-hit audit, deal 1001)', () => {
    const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
    const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
    valueLoops.clear();
    Object.assign(deckAvgStats, { audit: true, checked: 0, mismatches: 0 });
    const game = new GameRunner(createInitialGameState(deckGameSetup(1001, corpDecks[0], runnerDecks[0])), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 150 && game.step(); i++);
    deckAvgStats.audit = false;
    expect(deckAvgStats.checked).toBeGreaterThan(1000);
    expect(deckAvgStats.mismatches).toBe(0);
  }, 300_000);
});
