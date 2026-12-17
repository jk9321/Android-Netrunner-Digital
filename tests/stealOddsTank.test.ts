/**
 * The Corp's steal odds read the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices; ruling
 * netrunner-ai/fixes/corp-gameplan-1217/ruling-steal-odds.md). Boards: g3 deals replayed by the Normal Corp, each just
 * after an agenda went into a remote behind ice the Runner walks through by letting subroutines resolve (rule 9.8.7b:
 * they resolve one at a time; 10.4.4: a tank is no way past only when its damage is more than the grip). Before, the
 * Corp priced each at under 5% (canTank: the harm against a share of the agenda's points) and the Runner stole three of
 * them within a turn (trace-rd-remote-steals.md). The Runner's own test: it pays the credits part of the way past from
 * its credits and runs while the credits and the harm cost less than the steal is worth to it (runRestWorth).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import '../src/ai';
import { stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/steal-odds/${name}.json`, import.meta.url), 'utf8'));
const odds = (s: GameState, server: string) => inDecision(s, 'corp', () => stealOdds(s, server));

describe('steal odds: ice the Runner walks through is no wall', () => {
  it('seed 2071 T3: Sericulture Expansion behind an unrezzed Doomscroll the Corp can rez (2 credits, 1-card grip: its tag and no net damage at 1 tag)', () => {
    expect(odds(board('doomscroll'), 'remote-1')).toBeGreaterThan(0.2);
  });

  it('seed 2921 T9: Send a Message behind Syailendra, Flyswatter, Syailendra (Runner 7 credits)', () => {
    expect(odds(board('syailendra'), 'remote-3')).toBeGreaterThan(0.2);
  });

  it('seed 2072 T11: Proprionegation behind Flyswatter and Semak-samun (Runner 12 credits; stolen the next turn)', () => {
    expect(odds(board('semak'), 'remote-1')).toBeGreaterThan(0.2);
  });

  // Still read as a wall: the Corp prices Funhouse's tags in its own view (17.6 a tag with its HQ known, the Runner's own
  // view 7.1), and the run-price owner prices its "1 tag unless the Runner pays 4" subroutine as a tag, not the 4 credits
  // (6.1): 35 against a steal worth less. The Runner took it that turn. Both are outside the pass test (the frame's tag
  // price and plainIcePrice's subroutine price): reported with the ruling's follow-ups.
  it.fails('seed 1423 T3: Orbital Superiority behind an unrezzed Funhouse (Runner 6 credits; stolen that turn)', () => {
    expect(odds(board('funhouse'), 'remote-1')).toBeGreaterThan(0.2);
  });
});
