/**
 * A side's next-turn money has one owner (nextTurnMoney.ts): the Runner's turn of earning (runnerTurnIncome, iceStop's
 * cap) and the Corp's (corpTurnIncome, the rez budget's next-turn money and digValue's usable ice) read the same
 * earnings the hold count and the steal odds read; on a bare board they are a click a credit (5.2.6a, 5.2.7a).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import '../src/ai';
import { corpTurnIncome, runnerEarnings, runnerTurnIncome } from '../src/ai/nextTurnMoney';

const start = () => {
  const r = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));
  return structuredClone(createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)));
};

describe('next-turn income owners', () => {
  it('a bare board: the Runner raises 4 in a turn, the Corp 3', () => {
    const s = start();
    expect(runnerTurnIncome(s)).toBe(4);
    expect(corpTurnIncome(s)).toBe(3);
  });

  it("the Runner's turn of income is runnerEarnings on all its clicks", () => {
    const s = start();
    const e = runnerEarnings(s, { rest: false, clicks: 4, credits: s.runner.credits });
    expect(runnerTurnIncome(s)).toBe(e[4]);
  });
});
