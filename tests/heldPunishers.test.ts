import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { damageClock, handCount, tagsWorth, threatSteps } from '../src/ai/evaluate';
import { heldWorth, inDecision, ownHandValue } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { GameAction, GameState, SideCode, activePrompt, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * An operation that punishes tags or deals damage is paid on the tag clock or the damage clock while it waits in HQ. The
 * hand pays only what its own price is over that threat (evaluate.ts threatSteps), by count (handCount) and by card
 * (ownHandValue), so the board holds the larger of the two, never both. Retribution: "Play only if the Runner is tagged.
 * Trash 1 installed program or piece of hardware."
 * Boards: persons' recorded games, the middle one of the Corp's turns from turn 5, the Runner given a tag.
 */
const RETRIBUTION = '30065', HEDGE_FUND = '30075', PALISADE = '30072';
const GAMES = [116, 121, 124];
const asked = <T>(s: GameState, side: SideCode, fn: () => T): T => asSide(side, () => inDecision(s, side, fn));

function midGame(game: number, tags: number, ...hq: string[]): GameState {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  const turns: GameState[] = [];
  for (const m of r.moves as GameAction[]) {
    if (s.activePlayer === 'corp' && s.turnNumber >= 5 && s.corp.clicks > 0 && !activePrompt(s) && !s.winner && turns.at(-1)?.turnNumber !== s.turnNumber) turns.push(s);
    s = executeAction(s, m);
  }
  const z = structuredClone(turns[Math.floor(turns.length / 2)]);
  z.runner.tags = tags;
  // A hand below the limit, so every card's place counts
  z.corp.hq = [...z.corp.hq.filter(c => c.cardCode !== RETRIBUTION).slice(0, 2), ...hq.map(code => createCardInstance(z, code))];
  return z;
}
/** The same board without its last `n` cards in HQ. */
const less = (s: GameState, n = 1): GameState => ({ ...s, corp: { ...s.corp, hq: s.corp.hq.slice(0, -n) } });
const clocks = (s: GameState) => tagsWorth(s, 'corp') + damageClock(s, 'corp');
/** The Corp's own prices of a board: its hand by count and by card, and its clocks. */
const prices = (s: GameState) => asked(s, 'corp', () => ({ count: handCount(s, 'corp', 'corp'), cards: ownHandValue(s, 'corp'), clocks: clocks(s) }));

describe('a held punisher is paid once', () => {
  it.each(GAMES)('game %i, the Runner tagged: by card the board holds the larger of its worth in hand and its threat', game => {
    const s = midGame(game, 1, RETRIBUTION), held = prices(s), without = prices(less(s));
    const card = s.corp.hq.at(-1)!;
    const threat = held.clocks - without.clocks;
    expect(threat).toBeGreaterThan(0.05);
    const own = asked(s, 'corp', () => heldWorth(s, card, 'corp'));
    const paid = held.cards - without.cards + threat;
    const place = paid - Math.max(own, threat); // what having one more card at all adds (the first cards of a hand)
    expect(place).toBeGreaterThanOrEqual(-1e-9);
    expect(place).toBeLessThan(1);
    expect(asked(s, 'corp', () => threatSteps(s).get(card.instanceId))).toBeCloseTo(threat, 9);
  });

  it.each(GAMES)('game %i: by count too, and a card that is no punisher keeps its place', game => {
    const s = midGame(game, 1, RETRIBUTION), held = prices(s), without = prices(less(s)), other = prices({ ...s, corp: { ...s.corp, hq: [...s.corp.hq.slice(0, -1), createCardInstance(structuredClone(s), PALISADE)] } });
    const place = other.count - without.count, threat = held.clocks - without.clocks;
    expect(held.count - without.count + threat).toBeCloseTo(Math.max(place, threat), 9);
  });

  it('two copies: the steps add up to what the clocks pay for both, and the second adds no more than the first', () => {
    const s = midGame(GAMES[0], 1, RETRIBUTION, RETRIBUTION);
    const [first, second] = asked(s, 'corp', () => [...threatSteps(s).values()]);
    expect(first + second).toBeCloseTo(prices(s).clocks - prices(less(s, 2)).clocks, 9);
    expect(second).toBeLessThanOrEqual(first);
  });

  it("the Runner's decisions read no steps, and a hand without a punisher has none", () => {
    const s = midGame(GAMES[0], 1, RETRIBUTION), plain = midGame(GAMES[0], 1, HEDGE_FUND);
    expect(asked(s, 'runner', () => threatSteps(s).size)).toBe(0);
    expect(asked(plain, 'corp', () => threatSteps(plain).size)).toBe(0);
  });
});
