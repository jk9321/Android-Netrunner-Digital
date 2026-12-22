import { describe, expect, it } from 'vitest';
import '../src/ai';
import { readFileSync } from 'node:fs';
import type { GameAction, GameState } from '../src/core';
import { Position, boardPrint, boardsOf, fits, loadPositions, lookRight, playOn } from '../scripts/deck-positions/gate';

/**
 * The test-position ratchet (tracker F323; netrunner-ai/deck-pass/position-gate.md "After the merge"): every accepted
 * position (tests/fixtures/positions/*.json) rebuilds the board it was recorded on, and today's AI's pick there (look 0,
 * the board as recorded) gives the stored one-look result (`oneLook`, stored at entry beside the 5-look `result`, so a
 * 4-of-5 board isn't red from the start). Red means a result changed that nobody meant to change: a fix that changes one updates the stored
 * result, with its reason, in the same merge (scripts/deck-positions/gate.ts).
 * CI asks one board a deck (the first passing one by id, about ten boards); the whole set is a hand tool
 * (POSITIONS_FULL=1 npx vitest run tests/deckPositions.test.ts, or gate.ts run), since a full ask grows with every board
 * and the gate is report-only. The format check reads every position.
 */
const positions = loadPositions();
const perDeck = (ps: Position[]): Position[] => {
  const first = new Map<string, Position>();
  for (const p of [...ps].sort((a, b) => a.id.localeCompare(b.id))) if (p.result === 'pass' && p.oneLook === 'pass' && !first.has(`${p.side}:${p.deck}`)) first.set(`${p.side}:${p.deck}`, p);
  return [...first.values()];
};
const asked = process.env.POSITIONS_FULL ? positions : perDeck(positions);

describe('deck test positions keep their stored results', () => {
  it('every position names its side, kind and stored result', () => {
    for (const p of positions) expect([p.side, typeof p.kind, p.result, p.oneLook].join(' ')).toMatch(/^(corp|runner) string (pass|known-fail|unsteady) (pass|known-fail)$/);
  });
  for (const p of asked) {
    it(`${p.id} [${p.side} ${p.kind}]: ${p.oneLook} in one look`, { timeout: 300_000 }, () => {
      const boards = boardsOf(p);
      const s = boards[p.at];
      expect(boardPrint(s), 'stale: the moves rebuild another board; re-record the position').toBe(p.board);
      const look = lookRight(p, 0, boards);
      expect(look.right ? 'pass' : 'known-fail', `pick ${look.pick}`).toBe(p.oneLook);
    });
  }
});

describe('matching a pick', () => {
  const discard = (...cardInstanceIds: string[]) => ({ type: 'RESOLVE_PROMPT', player: 'corp', promptId: 'p', choice: { kind: 'discard', cardInstanceIds } }) as unknown as GameAction;
  const board = {} as GameState;
  it('takes a discard in any order, and no other set of cards', () => {
    const right = { choice: { kind: 'discard', cardInstanceIds: ['a', 'b'] } };
    expect(fits(board, discard('b', 'a'), right)).toBe(true);
    expect(fits(board, discard('a', 'c'), right)).toBe(false);
    expect(fits(board, discard('a'), right)).toBe(false);
  });
});

describe('the pattern readout', () => {
  // A Corp-turn board (known-trap-r3g1 #28, turn 2) plays the rest of that turn, the Runner's, and the next Corp turn, then stops
  it('stops after the next Corp turn on a Corp-turn board', { timeout: 300_000 }, () => {
    const game = 'tests/fixtures/known-trap-r3g1.json';
    const r = JSON.parse(readFileSync(new URL(`../${game}`, import.meta.url), 'utf8'));
    const p = { game, seed: r.config.seed, at: 28, moves: r.moves.slice(0, 28), side: 'corp' } as unknown as Position;
    const board = boardsOf(p)[28];
    expect(board.activePlayer).toBe('corp');
    expect(playOn(p).turn).toBe(board.turnNumber + 1);
  });
});
