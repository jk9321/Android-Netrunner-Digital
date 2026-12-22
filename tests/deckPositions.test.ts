import { describe, expect, it } from 'vitest';
import '../src/ai';
import { actionText, ask, boardPrint, boardsOf, fits, loadPositions } from '../scripts/deck-positions/gate';

/**
 * The test-position ratchet (tracker F323; netrunner-ai/deck-pass/position-gate.md "After the merge"): every accepted
 * position (tests/fixtures/positions/*.json) rebuilds the board it was recorded on, and today's AI's pick there (look 0,
 * the board as recorded) gives the stored result. A position entered the set only with the same pick in 5 looks, so one
 * look reads it. Red means a result changed that nobody meant to change: a fix that changes one updates the stored
 * result, with its reason, in the same merge (scripts/deck-positions/gate.ts).
 */
const positions = loadPositions();

describe('deck test positions keep their stored results', () => {
  it('every position names its side, kind and stored result', () => {
    for (const p of positions) expect([p.side, typeof p.kind, p.result].join(' ')).toMatch(/^(corp|runner) string (pass|known-fail)$/);
  });
  for (const p of positions) {
    it(`${p.id} [${p.side} ${p.kind}]: ${p.result}`, { timeout: 300_000 }, () => {
      const boards = boardsOf(p);
      const s = boards[p.at];
      expect(boardPrint(s), 'stale: the moves rebuild another board; re-record the position').toBe(p.board);
      const pick = ask(p, 0, boards);
      const right = p.right.some(m => fits(s, pick, m));
      expect(right ? 'pass' : 'known-fail', `pick ${actionText(s, pick)}`).toBe(p.result);
    });
  }
});
