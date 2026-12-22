/**
 * Bladderwort (33041): "When your turn begins, gain 1 credit. Then, if you have 4 credits or less, do 1 net damage"
 * (5.6.1d). Its board fact (boardDamage) and its keep read one fire test (credits + 1 <= 4). The keep reads it only for a
 * rezzed copy, whose fire is the next turn-begin at today's credits; a copy in HQ or the pool is priced at the flat share,
 * the same at every credit count, so the Corp never skips a credit to keep a held copy dear.
 * Boards: two Standard self-play games (fixtures/r417, the moves played).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CARDS } from '../src/ai/cards';
import { corpEffect } from '../src/ai/effectValues';
import { corpCardValue } from '../src/ai/evaluate';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, newGame } from './helpers';

const BLADDERWORT = '33041';

/** A copy of `s` with the Corp on `credits` (a fresh id: the value caches key on it). */
const withCredits = (s: GameState, credits: number): GameState => ({ ...structuredClone(s), id: `${s.id}-c${credits}`, corp: { ...structuredClone(s.corp), credits } });

/** A recorded Standard game replayed to its last move. */
function deal(file: string): GameState {
  const r = JSON.parse(readFileSync(new URL(`./fixtures/r417/${file}`, import.meta.url), 'utf8')) as { seed: number; corp: string; runner: string; moves: GameAction[] };
  const deck = (name: string) => STANDARD_POOL_DECKS.find(d => d.name === name) as never;
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.seed, deck(r.corp), deck(r.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of r.moves) s = executeAction(s, m);
  return s;
}

const heldKeep = (s: GameState) => corpEffect(s, BLADDERWORT, false)!.keep;
const rezzedKeep = (s: GameState) => corpEffect(s, BLADDERWORT, true)!.keep;

describe('R-417: Bladderwort reads one fire test', () => {
  it('a rezzed copy fires at 3 credits and not at 4: its board fact and its keep agree', () => {
    const s = newGame(7);
    const id = installCorpForTest(s, BLADDERWORT, 'remote-1', true);
    const card = findCardAnywhere(s, id)!;
    const [three, four] = [withCredits(s, 3), withCredits(s, 4)];
    expect(CARDS[BLADDERWORT]!.boardDamage!(three, card)).toEqual([{ damage: 1, clicks: 0 }]);
    expect(CARDS[BLADDERWORT]!.boardDamage!(four, card)).toEqual([]);
    expect(rezzedKeep(three)).toBeGreaterThan(rezzedKeep(four));
    // The installed card on the board, as each side prices it: the keep follows the fact
    for (const viewer of ['corp', 'runner'] as const) expect(corpCardValue(card, three, viewer, true)).toBeGreaterThan(corpCardValue(card, four, viewer, true));
  });

  it('a held copy is priced the same at 3, 4, 5 and 6 credits', () => {
    const s = newGame(7);
    const keeps = [3, 4, 5, 6].map(c => heldKeep(withCredits(s, c)));
    for (const k of keeps) expect(k).toBeCloseTo(keeps[0], 10);
  });

  it('deal 41706, Runner turn 1 (Ca Phe Trung v Esa): Corp on 5 credits, a copy in the pool reads the flat share', () => {
    const s = deal('deal-41706.json');
    expect([s.turnNumber, s.activePlayer, s.corp.credits]).toEqual([1, 'runner', 5]);
    // At 5 credits it can't fire (5 + 1 > 4): 6.38, where the old test (5 credits or less) read it as firing, 13.22
    expect(heldKeep(s)).toBeCloseTo(6.38, 1);
    expect(rezzedKeep(s)).toBeCloseTo(7.38, 1);
  });

  it('deal 41702, Corp turn 28 (nobody has to drown v I love hate): two copies in HQ on 3 credits; a credit does not move their price', () => {
    const s = deal('deal-41702.json');
    expect([s.turnNumber, s.activePlayer, s.corp.credits, s.corp.clicks, s.runner.grip.length]).toEqual([28, 'corp', 3, 1, 1]);
    expect(s.corp.hq.filter(c => cardDef(c).title === 'Bladderwort')).toHaveLength(2);
    expect(heldKeep(s)).toBeCloseTo(7.81, 1);
    expect(heldKeep(withCredits(s, 4))).toBeCloseTo(heldKeep(s), 10);
    // Rezzed, the same copy would fire at 3 (21.98) and not at 4 (8.81)
    expect(rezzedKeep(s)).toBeCloseTo(21.98, 1);
    expect(rezzedKeep(withCredits(s, 4))).toBeCloseTo(8.81, 1);
  });
});
