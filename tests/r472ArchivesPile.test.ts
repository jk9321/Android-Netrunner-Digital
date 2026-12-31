/**
 * R-472: the Runner looks at an open Archives once it has filled up. Every facedown Archives card the Runner can't name
 * counts in the breach price (breachWorth.ts serverWorth), at the open share for a Corp that may choose what it throws
 * there (hiddenPool.ts archivesChosenShare, K.archivesOpenShare); behind ice, at the measured iced share. A breach turns
 * every facedown card faceup (rules 7.3.2), so the pile is the cards since the last look.
 * Board: recorded self-play, Still no targets v The Emerald Tablet, T10, the Runner's last click, 12 credits, Archives
 * open with 7 facedown cards it can't name (none an agenda).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { serverValue } from '../src/ai/breachWorth';
import { asSide } from '../src/ai/pricing';
import { inDecision } from './helpers/pricing';
import { installIceForTest } from './helpers';

type Ranked = { action: GameAction; score: number }[];
const fx = JSON.parse(readFileSync(new URL('./fixtures/r472/snt-emerald-t10.json', import.meta.url), 'utf8'));
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n) as never;
const board = (): GameState => {
  let s: GameState = { ...createInitialGameState(deckGameSetup(fx.seed, deck(fx.corp), deck(fx.runner))), stops: fx.startStops } as GameState;
  for (const m of fx.moves) s = executeAction(s, m);
  return s;
};
/** The board with only the first `n` facedown Archives cards (the rest leave the game). */
const pile = (n: number): GameState => { const s = structuredClone(board()); s.corp.archives.faceDown.splice(n); return s; };
const rank = (s: GameState): Ranked => asSide('runner', () => (createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): Ranked }).rankMainActions(s));
const name = ({ action }: Ranked[number]) => { const a = action as { type: string; targetServerId?: string }; return a.type === 'INITIATE_RUN' ? 'run ' + a.targetServerId : a.type; };
const archives = (s: GameState) => inDecision(s, 'runner', () => serverValue(s, 'archives'));

describe('R-472: an open Archives pile', () => {
  it('the recorded board: 7 unseen cards, open, last click', () => {
    const s = board();
    expect(s.corp.archives.faceDown).toHaveLength(7);
    expect(s.corp.servers.archives.ice).toHaveLength(0);
    expect(s.runner.clicks).toBe(1);
  });

  // Each smaller pile here leaves the game's other cards as they are, so the pool's odds move a little with it; under the
  // old cap of 3 the breach was flat from 3 cards on (slightly falling), now it rises with every card
  const rises = (value: (n: number) => number) => {
    const v = [1, 2, 3, 4, 5, 6, 7].map(value);
    for (let k = 1; k < v.length; k++) expect(v[k], `${k + 1} cards`).toBeGreaterThan(v[k - 1]);
    expect(v[6] / v[2]).toBeGreaterThan(2);
  };

  it('every unseen card counts: the breach rises with each card past 3 (no cap)', () => rises(n => archives(pile(n))));

  // Without the Simulchip in hand: put down it reloads the dry Propeller for the Tree Line on HQ (keptInstall.ts), worth more than any of these
  // The Runner is at 5 points, so a 2-point steal wins: R-544's price of it lifts the R&D run over the look (4.09 v 3.28; 1.56
  // v 1.85 on the bare curve). The pin is the pile's own: over every other move with 7 cards, below the credit click with 1
  it('with 7 unseen cards the last click is better spent on Archives than on anything but R&D; with 1 not even than on a credit', () => {
    const noChip = (n: number) => { const s = pile(n); s.runner.grip = s.runner.grip.filter(c => cardDef(c).title !== 'Simulchip'); return s; };
    const order = (n: number) => rank(noChip(n)).map(name);
    expect(order(7).slice(0, 2)).toEqual(['run rd', 'run archives']);
    expect(order(1).indexOf('run archives')).toBeGreaterThan(order(1).indexOf('GAIN_CREDIT'));
  });

  it('behind ice the cap is gone too: the breach rises with each card, each at the iced share (above the open one)', () => {
    const iced = (n: number) => { const s = pile(n); installIceForTest(s, '30072', 'archives'); return s; }; // Palisade
    rises(n => archives(iced(n)));
    expect(archives(iced(1))).toBeGreaterThan(archives(pile(1)));
  });
});
