/**
 * A rekeyed memo gets one built test where two frames differ only in a field its value reads. ownHandBefore
 * (promptOutcome.ts) is keyed with frameKeys().context: the known hands alone served one decision's value to another
 * decision asking about the same board. The board here: a Corp root with the top of R&D drawn unseen and 3 credits
 * spent, asked from that root and from the same root with no credits, where ownHandValue differs.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { ownHandValue } from '../src/ai/handValues';
import { ownHandBefore } from '../src/ai/promptOutcome';
import { inDecision } from './helpers/pricing';

const root = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/broke-hedge-fund.json', import.meta.url), 'utf8'));

describe('F128: ownHandBefore keys the whole frame context', () => {
  it('another decision with the same known hands is not served the first decision\'s value', () => {
    const s = root();
    const broke: GameState = { ...s, corp: { ...s.corp, credits: 0 } };
    const board: GameState = { ...s, corp: { ...s.corp, hq: [...s.corp.hq, s.corp.rd[0]], rd: s.corp.rd.slice(1), credits: Math.max(0, s.corp.credits - 3) } };
    const own = inDecision(s, 'corp', () => ownHandValue(board, 'corp'));
    const other = inDecision(broke, 'corp', () => ownHandValue(board, 'corp'));
    // The board this test is for: the two decisions price the hand apart
    expect(other).not.toBe(own);
    expect(inDecision(s, 'corp', () => ownHandBefore(board, 'corp'))).toBe(own);
    expect(inDecision(broke, 'corp', () => ownHandBefore(board, 'corp'))).toBe(other);
    expect(inDecision(s, 'corp', () => ownHandBefore(board, 'corp'))).toBe(own);
  });
});

// F129 (freeOrder's key): deleted with the free install's port chain (untangle U-M commit 5, D7)
