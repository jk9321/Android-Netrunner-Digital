import { describe, expect, it } from 'vitest';
import { createCardInstance } from '../src/core';
import { deckCountsIcedRoots } from '../src/ai/simpleCorp';
import { newGame } from './helpers';

// Jeff 12-21 (issue #121, High Speed Rail): the wide lean (SIMPLE.assetWide) is a deck plan, so one copy of a card that
// counts iced remotes with a root card (Flood the Market, Fully Operational) must not sway it, and a copy already
// played is no reason to keep building wide. It reads the copies still in HQ and R&D, at least SIMPLE.wideCopies (2).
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

describe('the wide lean counts copies the Corp can still draw or play (deckCountsIcedRoots)', () => {
  it('a 1-of does not sway it', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FLOOD, HEDGE, HEDGE]))).toBe(false);
  });
  it('two copies across HQ and R&D do, whichever cards they are', () => {
    expect(deckCountsIcedRoots(deck([FLOOD], [FULLY, HEDGE]))).toBe(true);
    expect(deckCountsIcedRoots(deck([], [FULLY, FULLY, HEDGE]))).toBe(true);
  });
  it('copies already played (Archives) do not count', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FLOOD], [FLOOD, FULLY]))).toBe(false);
  });
});
