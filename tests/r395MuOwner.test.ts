/**
 * R-395: one owner for the memory a Runner card gives. runnerEffect (effectValues.ts) adds the engine's own count (the
 * script's modifiers.memory, what memoryLimit adds) at muWorth each; the cards' `runner` entries price only the rest. Before
 * it, 17 entries added muWorth by hand and 5 left it out (Marrow, Virtuoso, Endurance, Swift, Aniccam), so the rig owner
 * read their memory at 0. Report: /mnt/project-files/netrunner-ai/runner-rework/r-d/r395/report.md.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { ALL_CARDS, createCardInstance, getCardScript } from '../src/core';
import type { GameState } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { muWorth, runnerEffect } from '../src/ai/effectValues';
import { rigCardLost } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { newGame } from './helpers';

const memoryCards = [...new Set(ALL_CARDS.filter(d => d.side_code === 'runner' && (getCardScript(d.code)?.modifiers?.memory ?? 0) > 0).map(d => d.code))];
/** Programs whose entry charges the memory they take (a cost, not the memory a card gives). */
const PROGRAM_MU_COST = new Set(['34089', '34091']); // Coalescence, Muse

const board = (used: number): GameState => {
  const s = newGame();
  s.runner.memoryUnitsUsed = used; // above the base 4: the memory is needed (muWorth's 2 × mu)
  return s;
};

describe('R-395: the memory a Runner card gives is read once, by runnerEffect', () => {
  it('finds the 22 memory cards, the engine count equal to the printed +N mu', () => {
    expect(memoryCards.length).toBe(22);
    // Each has a runner entry, so runnerEffect's memory term never stands in for a missing entry (the flat value.rig fallback)
    expect(memoryCards.filter(code => !CARDS[code]?.runner)).toEqual([]);
    for (const code of memoryCards) {
      const d = ALL_CARDS.find(c => c.code === code)!;
      expect([d.title, Number(/\+(\d+) ?mu\b/i.exec(d.stripped_text ?? '')?.[1])]).toEqual([d.title, getCardScript(code)!.modifiers!.memory]);
    }
  });

  for (const used of [0, 5])
    for (const side of ['corp', 'runner'] as const)
      it(`each memory card's effect is its entry plus memory × muWorth (${side} frame, ${used} MU used)`, () => {
        for (const code of memoryCards) {
          const s = board(used);
          const card = createCardInstance(s, code);
          s.runner.rig.hardware.push(card);
          inDecision(s, side, () => {
            const entry = CARDS[code]?.runner?.(s, code, card) ?? 0;
            const mu = runnerEffect(s, code, card)! - entry;
            expect([code, Math.abs(mu - getCardScript(code)!.modifiers!.memory! * muWorth(s)) < 1e-9]).toEqual([code, true]);
          });
        }
      });

  it('no Runner entry adds muWorth itself (only the programs that charge the memory they take)', () => {
    const readers = Object.entries(CARDS).filter(([, ai]) => ai.runner && /muWorth/.test(ai.runner.toString())).map(([code]) => code);
    expect(readers.sort()).toEqual([...PROGRAM_MU_COST].sort());
  });

  it('Endurance (+2 MU, an entry of 0) reads its memory; Methuselah reads its +1 MU on the F296 board', () => {
    const s = board(5);
    const endurance = createCardInstance(s, '33025');
    s.runner.rig.hardware.push(endurance);
    expect(inDecision(s, 'runner', () => runnerEffect(s, '33025', endurance))).toBe(2 * 2 * P(K.mu));
    // The F296 board (cardPlans.test.ts, Retribution): a fresh game, Methuselah its only rig card. Its memory is not needed
    // there, so the rig loses one mu: what Retribution's payoff reads (below its own cost, so tagged and untagged read alike)
    const f296 = newGame();
    const methuselah = createCardInstance(f296, '36020');
    f296.runner.rig.hardware.push(methuselah);
    expect(inDecision(f296, 'corp', () => rigCardLost(f296, [methuselah]))).toBeCloseTo(P(K.mu));
  });
});
