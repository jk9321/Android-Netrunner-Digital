import { describe, expect, it } from 'vitest';
import { corpBoardOnBottom } from '../src/ui/boardFlip';

// Issue #110: when the Corp won against the computer, the victory screen put the Runner's board at the bottom.
// At game end the viewer becomes 'both' (every card may be shown), and the board order followed the viewer.
describe('corpBoardOnBottom', () => {
  const base = { humanSide: null, viewMode: 'open' as const, hotseatSide: 'corp' as const, flipHotseat: true };

  it('keeps the Corp at the bottom after a Corp player beats the computer', () => {
    expect(corpBoardOnBottom({ ...base, viewer: 'corp', humanSide: 'corp', viewMode: 'corp' })).toBe(true);
    expect(corpBoardOnBottom({ ...base, viewer: 'both', humanSide: 'corp', viewMode: 'corp' })).toBe(true);
  });

  it('keeps the Runner at the bottom for a Runner player at game end', () => {
    expect(corpBoardOnBottom({ ...base, viewer: 'both', humanSide: 'runner', viewMode: 'runner' })).toBe(false);
  });

  it('pass and play: follows the side holding the device, only with the flip setting on', () => {
    const hs = { ...base, viewer: 'both' as const, viewMode: 'hotseat' as const };
    expect(corpBoardOnBottom({ ...hs, hotseatSide: 'corp' })).toBe(true);
    expect(corpBoardOnBottom({ ...hs, hotseatSide: 'runner' })).toBe(false);
    expect(corpBoardOnBottom({ ...hs, hotseatSide: 'corp', flipHotseat: false })).toBe(false);
  });

  it('open table keeps the Runner at the bottom', () => {
    expect(corpBoardOnBottom({ ...base, viewer: 'both' })).toBe(false);
  });
});
