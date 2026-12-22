import { describe, expect, it } from 'vitest';
import { createCardInstance } from '../src/core';
import { deckCountsIcedRoots } from '../src/ai/simpleCorp';
import { newGame } from './helpers';

// Jeff 12-21 (issue #121, High Speed Rail): the wide lean (SIMPLE.assetWide) is a deck plan, so one copy of a card that
// counts iced remotes with a root card (Flood the Market, Fully Operational) must not sway it; the starting decklist
// decides, so copies already played (Archives) still count. At least SIMPLE.wideCopies (3: two odd 1-ofs must not sway it either).
const FLOOD = '36053'; // Flood the Market
const FULLY = '26036'; // Fully Operational
const HEDGE = '30075';

function deck(hq: string[], rd: string[], archives: string[] = []) {
  const s = newGame();
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  s.corp.rd = rd.map(code => createCardInstance(s, code));
  s.corp.archives.faceUp = archives.map(code => createCardInstance(s, code));
  return s;
}

describe('the wide lean counts copies in the starting decklist (deckCountsIcedRoots)', () => {
  it('a 1-of does not sway it', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FLOOD, HEDGE, HEDGE]))).toBe(false);
  });
  it('two 1-ofs do not; three copies do, combined across the cards', () => {
    expect(deckCountsIcedRoots(deck([FLOOD], [FULLY, HEDGE]))).toBe(false);
    expect(deckCountsIcedRoots(deck([FLOOD], [FULLY, FULLY, HEDGE]))).toBe(true);
    expect(deckCountsIcedRoots(deck([], [FULLY, FULLY, FULLY]))).toBe(true);
  });
  it('copies already played (Archives) still count: the plan does not flip off mid-game', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FULLY], [FLOOD, FULLY]))).toBe(true);
  });
  it('a copy removed from the game or scored by the Runner still counts: the starting decklist, every zone', () => {
    const s = deck([HEDGE], [FULLY, FULLY]);
    s.removedFromGame = [createCardInstance(s, FLOOD)];
    expect(deckCountsIcedRoots(s)).toBe(true);
    s.removedFromGame = [];
    expect(deckCountsIcedRoots(s)).toBe(false);
  });
});
