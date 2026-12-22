import { describe, expect, it } from 'vitest';
import { corpCardValue, damageClock } from '../src/ai/evaluate';
import { corpEffect, rezzedWorth } from '../src/ai/effectValues';
import { damageAfterClock, damageEachTurn } from '../src/ai/damageClock';
import { flatlineWorth } from '../src/ai/valueModel';
import { findCardAnywhere, type GameState } from '../src/core';
import { installCorpForTest, newGame } from './helpers';

// An installed card whose boardDamage the damage clock reads (certainHit) is priced once: the clock carries the next Corp
// turn's flatline step, the card's keep the rest (damageAfterClock). Step 0's synthetic boards: newGame(7), the card
// rezzed in remote-1, Corp 3 credits; Storgotic Resonator and Prana Condenser with 2 power counters, Clearinghouse with 2
// advancement counters.
const CARDS = { bladderwort: '33041', reaper: '33107', storgotic: '26043', prana: '26107', clearinghouse: '30061' };

function board(code: string, grip: number): { without: GameState; with: GameState; id: string } {
  const b = newGame(7);
  b.runner.grip = b.runner.grip.slice(0, grip);
  b.corp.credits = 3;
  const s = structuredClone(b);
  const id = installCorpForTest(s, code, 'remote-1', true);
  const card = findCardAnywhere(s, id)!;
  if (code === CARDS.storgotic || code === CARDS.prana) card.tokens = { ...card.tokens, power: 2 };
  if (code === CARDS.clearinghouse) card.advancementCounters = 2;
  return { without: b, with: s, id };
}

describe('an open boardDamage card: one flatline counted once (keep beside the damage clock)', () => {
  for (const [name, code] of Object.entries(CARDS))
    for (const grip of [0, 1]) {
      it(`${name}, grip ${grip}: keep + the clock's step <= flatlineWorth, both views`, () => {
        const { without, with: s, id } = board(code, grip);
        const W = flatlineWorth(structuredClone(s));
        const step = damageClock(structuredClone(s), 'runner') - damageClock(structuredClone(without), 'runner');
        if (grip === 0) expect(step).toBeGreaterThan(0.9 * W); // a lethal next turn: the clock carries the game
        for (const viewer of ['corp', 'runner'] as const) {
          const card = findCardAnywhere(s, id)!;
          expect(step + corpCardValue(card, structuredClone(s), viewer)).toBeLessThanOrEqual(W);
        }
      });
    }

  it('the trash price (`left`) and the rez gate keep the damage: neither reads the clock', () => {
    const { with: s, id } = board(CARDS.bladderwort, 3);
    const card = findCardAnywhere(s, id)!;
    expect(corpCardValue(card, structuredClone(s), 'runner', true)).toBeGreaterThan(corpCardValue(card, structuredClone(s), 'runner'));
    const st = structuredClone(s);
    expect(rezzedWorth(st, card, 0)).toBeCloseTo(corpEffect(st, CARDS.bladderwort, true)!.keep!, 6);
    expect(corpEffect(st, CARDS.bladderwort, true)!.keep!).toBeGreaterThan(corpEffect(st, CARDS.bladderwort, true, false, undefined, true)!.keep!);
  });

  for (const name of ['storgotic', 'prana'] as const)
    it(`${name} with lethal counters at grip 0: the trash price (\`left\`) keeps the counters' whole damage, the board view only their cards`, () => {
      const { with: s, id } = board(CARDS[name], 0);
      const card = findCardAnywhere(s, id)!;
      const W = flatlineWorth(structuredClone(s));
      // the Runner trashing the card about to kill it: the game, as before (2 counters, each a lethal net damage at grip 0)
      expect(corpCardValue(card, structuredClone(s), 'runner', true)).toBeGreaterThanOrEqual(W);
      // on the board the clock carries the game; the card (keep + counters) prices only what it leaves out
      expect(corpCardValue(card, structuredClone(s), 'runner')).toBeLessThan(0.1 * W);
    });

  it('not lethal: the keep keeps the cards and the later turns, below damageEachTurn by about the next turn', () => {
    const { with: s } = board(CARDS.bladderwort, 5);
    const st = structuredClone(s);
    const after = damageAfterClock(st, 1, 1, 0.2);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(damageEachTurn(st, 1, 1, 0.2));
    expect(damageAfterClock(st, 1, 1, 0.2, true)).toBeLessThan(after); // a one-shot: its one hit's cards
  });
});
