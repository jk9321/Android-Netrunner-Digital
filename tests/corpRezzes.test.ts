/**
 * One "can the Corp rez it" read (iceCosts.ts corpRezzes) for the Runner's prices and the Corp's steal odds: icePrice's unknown
 * guess, passOdds' unrezzed share and the walk's corpCanRez ask it, each with its own cost, so at any Corp credits they
 * agree on the threshold they share.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import '../src/ai';
import { K } from '../src/ai/params';
import { P } from '../src/ai/pricing';
import { corpRezzes, icePrice } from '../src/ai/iceCosts';
import { corpCanRez } from '../src/ai/runner/walkWorth';

const board = (credits: number): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/steal-odds/doomscroll.json', import.meta.url), 'utf8'));
  s.corp.credits = credits;
  return s;
};

describe('corpRezzes: one owner for "the Corp can rez this"', () => {
  it("icePrice's unknown-ice guess flips exactly where corpRezzes' default does", () => {
    const at = P(K.unknownIceRichAt);
    for (const credits of [0, at - 1, at, at + 1]) {
      const s = board(credits);
      const ice = s.corp.servers['remote-1'].ice[0];
      expect(ice.isRezzed).toBe(false);
      expect(icePrice(s, ice).credits).toBe(corpRezzes(s) ? P(K.unknownIceCreditsRich) : P(K.unknownIceCreditsBroke));
    }
    expect(corpRezzes(board(at - 1))).toBe(false);
    expect(corpRezzes(board(at))).toBe(true);
  });

  it("the walk's rez policy is the same read at its own cost (the least it can pay, plus a rez tax)", () => {
    for (const credits of [0, 1, 2, 3]) {
      const s = board(credits);
      expect(corpCanRez(s, {})).toBe(corpRezzes(s, 1));
      expect(corpCanRez(s, { rezTax: 2 })).toBe(corpRezzes(s, 3));
    }
  });

  it('income counts toward the cost (digValue: a turn of income before the rez)', () => {
    expect(corpRezzes(board(2), 5)).toBe(false);
    expect(corpRezzes(board(2), 5, 3)).toBe(true);
  });
});
