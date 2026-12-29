import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { damageClock, evaluate, handCount, keepValue, tagsWorth, threatSteps } from '../src/ai/evaluate';
import { heldWorth, inDecision, ownHandValue, withKnownCards } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { scoreAnswer, withChainWork } from '../src/ai/promptChain';
import { simulate } from '../src/ai/promptOutcome';
import { CardInstance, GameAction, GameState, SideCode, activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, installProgramForTest, newGame, scoreForTest } from './helpers';

/**
 * An operation a clock reads while it waits in HQ is paid there: a tag punisher on the tag clock, a sure hit on the damage
 * clock. A hand priced card by card (ownHandValue: what a prompt fetches, installs or gives up) pays only what the card's own
 * price is over that threat (evaluate.ts threatSteps), so the two together are the larger, never the sum. A hand by count
 * keeps the card's place: tests/corpOwnHandClock.test.ts, End of the Line at the discard. Retribution: "Play only if
 * the Runner is tagged. Trash 1 installed program or piece of hardware." End of the Line: "Remove 1 tag. Do 4 meat damage."
 * Boards: persons' recorded games, the middle one of the Corp's turns from turn 5, the Runner tagged, three cards of HQ
 * kept (from the fourth on, a card in hand adds its own price and no more).
 */
const RETRIBUTION = '30065', END_OF_THE_LINE = '33125', HEDGE_FUND = '30075', PALISADE = '30072', MALAPERT = '30066', OFFWORLD = '30067';
const ICE = ['30073', '30074', PALISADE];
const GAMES = [116, 121, 124];
const asked = <T>(s: GameState, side: SideCode, fn: () => T): T => asSide(side, () => inDecision(s, side, fn));

function midGame(game: number, ...hq: string[]): GameState {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  const turns: GameState[] = [];
  for (const m of r.moves as GameAction[]) {
    if (s.activePlayer === 'corp' && s.turnNumber >= 5 && s.corp.clicks > 0 && !activePrompt(s) && !s.winner && turns.at(-1)?.turnNumber !== s.turnNumber) turns.push(s);
    s = executeAction(s, m);
  }
  const z = structuredClone(turns[Math.floor(turns.length / 2)]);
  z.runner.tags = 1;
  z.corp.credits = 10;
  z.corp.hq = [...ICE, ...hq].map(code => createCardInstance(z, code));
  return z;
}
/** The same board with its last cards of HQ gone, or changed to `code`. */
const less = (s: GameState, n = 1): GameState => ({ ...s, corp: { ...s.corp, hq: s.corp.hq.slice(0, -n) } });
const last = (s: GameState, code: string): GameState => ({ ...s, corp: { ...s.corp, hq: [...s.corp.hq.slice(0, -1), { ...s.corp.hq.at(-1)!, cardCode: code }] } });
/** The Corp's own prices of a board in its decision on `root`: its hand by count and by card, and its two clocks. */
const prices = (s: GameState, root = s) => asked(root, 'corp', () => ({ count: handCount(s, 'corp', 'corp'), cards: ownHandValue(s, 'corp'), tags: tagsWorth(s, 'corp'), damage: damageClock(s, 'corp') }));

describe('a held punisher is paid once', () => {
  it.each(GAMES)('game %i: Retribution on the tag clock, by card; its place in the count stays', game => {
    const s = midGame(game, RETRIBUTION), held = prices(s), without = prices(less(s), s), plain = prices(last(s, PALISADE), s);
    const threat = held.tags - without.tags, own = asked(s, 'corp', () => heldWorth(s, s.corp.hq.at(-1)!, 'corp')), place = plain.count - without.count;
    expect(threat).toBeGreaterThan(0.05);
    expect(held.cards - without.cards + threat).toBeCloseTo(Math.max(own, threat), 9);
    expect(held.count - without.count).toBeCloseTo(place, 9);
  });

  it('End of the Line on the damage clock, read against the same hand with a card no clock reads', () => {
    const s = midGame(GAMES[0], END_OF_THE_LINE);
    s.runner.grip = s.runner.grip.slice(0, 2);
    const blank = last(s, PALISADE), held = prices(s), plain = prices(blank, s), without = prices(less(s), s);
    const threat = held.damage - plain.damage, own = asked(s, 'corp', () => heldWorth(s, s.corp.hq.at(-1)!, 'corp'));
    expect(threat).toBeGreaterThan(5);
    expect(held.cards - without.cards + threat).toBeCloseTo(Math.max(own, threat), 9);
    // The hand size itself moves that clock: no card's threat
    expect(asked(blank, 'corp', () => threatSteps(blank).size)).toBe(0);
  });

  it('two copies: the steps add up to what the clock pays for both, and the second adds no more than the first', () => {
    const s = midGame(GAMES[0], RETRIBUTION, RETRIBUTION);
    const [first, second] = asked(s, 'corp', () => [...threatSteps(s).values()]);
    expect(first + second).toBeCloseTo(prices(s).tags - prices(less(s, 2), s).tags, 9);
    expect(second).toBeLessThanOrEqual(first);
  });

  it('a prompt pays it once too: Malapert Data Vault fetching Retribution, the Runner tagged', () => {
    let s = newGame();
    s.corp.hq = ICE.map(code => createCardInstance(s, code));
    installCorpForTest(s, MALAPERT, 'remote-score', true);
    s.corp.rd.push(createCardInstance(s, RETRIBUTION));
    s.runner.tags = 1;
    installProgramForTest(s, '30006');
    s = scoreForTest(s, OFFWORLD);
    const prompt = activePrompt(s)!, before = s.corp.hq;
    const id = (prompt.kind === 'effect_cards' ? prompt.candidateIds : []).find(x => findCardAnywhere(s, x)!.cardCode === RETRIBUTION)!;
    const a: GameAction = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: [id] } };
    const after = simulate(s, a)!, without: GameState = { ...after, corp: { ...after.corp, hq: after.corp.hq.filter(c => c.instanceId !== id) } };
    const keep = (b: GameState, cs: CardInstance[]) => 0.5 * cs.reduce((n, c) => n + keepValue(b, c), 0);
    inDecision(s, 'corp', () => {
      const score = withChainWork(s, at => scoreAnswer(s, prompt, a, after, 'corp', undefined, at));
      withKnownCards('corp', [id], () => {
        const moved = (f: (b: GameState) => number) => f(after) - f(without);
        const threat = moved(b => tagsWorth(b, 'corp'));
        // What one more card in HQ of any kind moves on the board: the damage clock's draws, the odds to access an agenda
        const size = moved(b => evaluate(b, 'corp')) - moved(b => handCount(b, 'corp', 'corp')) - threat;
        const fetched = score - (evaluate(without, 'corp') + keep(without, without.corp.hq.filter(c => before.some(b => b.instanceId === c.instanceId))) - keep(s, before));
        expect(threat).toBeGreaterThan(0.05);
        expect(fetched - size).toBeCloseTo(Math.max(heldWorth(after, after.corp.hq.find(c => c.instanceId === id)!, 'corp'), threat), 6);
      });
    });
  });

  it("the Runner's decisions read no steps, and a hand without a punisher or a Runner without tags has none", () => {
    const s = midGame(GAMES[0], RETRIBUTION), plain = midGame(GAMES[0], HEDGE_FUND), untagged = { ...s, runner: { ...s.runner, tags: 0 } };
    expect(cardDef(s.corp.hq.at(-1)!).title).toBe('Retribution');
    expect(asked(s, 'runner', () => threatSteps(s).size)).toBe(0);
    expect(asked(plain, 'corp', () => threatSteps(plain).size)).toBe(0);
    expect(asked(untagged, 'corp', () => threatSteps(untagged).size)).toBe(0);
  });
});
