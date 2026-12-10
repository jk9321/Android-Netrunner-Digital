/**
 * Slow boards 2c (netrunner-ai/slow-boards/step0.md, Corp ruling 3): `entriesUpTo` walks a Hold's run sequence no further
 * than a reader's limit. Exact: on every turn question of the human games' boards, a bounded read is min(entries, limit),
 * a full read after it is the fresh answer's entries, and the walk work a bounded-then-full pair counts is the fresh
 * read's (the steps walked once, charged back when read again: walk/traversal.ts chargeWork). The Kingly Gift question
 * (deal 2301 T14, two Revolvers against four sentries) answers its bounded read without the third run's proof.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { type TurnQuestion, answerHold, entriesUpTo } from '../src/ai/corp/hold';
import { walkWork } from '../src/ai/walk/traversal';
import { counted, iced, questions } from './helpers/holdHq';

const T = 600_000;
const FILES = [17, 20, 23, 26, 29, 33, 36, 39, 42, 45, 48, 51, 54].map(n => `report-${n}.json`);

/** The walk work `f` counts. */
function work<X>(f: () => X): { out: X; q: number; w: number } {
  const q0 = walkWork.q, w0 = walkWork.w;
  const out = f();
  return { out, q: walkWork.q - q0, w: walkWork.w - w0 };
}

function turnQuestions(): TurnQuestion[] {
  const dir = new URL('./fixtures/human-games/', import.meta.url);
  const out: TurnQuestion[] = [];
  for (const f of FILES) {
    const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    if (!r.moves?.length) continue;
    let s: GameState = r.startsAt === 'state' ? structuredClone(r.state) : createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
    let turn = -1;
    for (const move of r.moves as GameAction[]) {
      if (s.turnNumber !== turn) {
        turn = s.turnNumber;
        if (turn % 2 === 0) counted(() => iced(s).forEach(server => out.push(...questions(s, server))));
      }
      try {
        s = executeAction(s, move);
      } catch {
        break;
      }
    }
  }
  return out;
}

describe('slow boards 2c: entries walked no further than a reader needs', () => {
  it('bounded reads are min(entries, limit), a full read after one is exact, and the pair counts the fresh read\'s work', { timeout: T }, () => {
    const qs = turnQuestions();
    let open = 0;
    counted(() => {
      for (const q of qs) {
        const h0 = answerHold(q);
        if (!h0.holds) open++;
        const fresh = work(() => h0.entries);
        // A second full read of the same answer is charged the first's work (the old getter's charge back)
        expect(work(() => h0.entries)).toEqual(fresh);
        for (const limit of [0, 1, 2, 3, 4]) {
          const h = answerHold(q);
          const bounded = work(() => entriesUpTo(h, limit));
          expect(bounded.out, `limit ${limit}`).toBe(Math.min(fresh.out, limit));
          const full = work(() => h.entries);
          expect(full.out).toBe(fresh.out);
          // Whatever the bounded read walked is charged back once by the full read: the pair is the fresh read plus that part
          expect(bounded.q + full.q).toBeGreaterThanOrEqual(fresh.q);
          expect(full.q).toBe(fresh.q);
          expect(full.w).toBe(fresh.w);
        }
      }
    });
    expect(qs.length).toBeGreaterThan(20);
    expect(open).toBeGreaterThan(5);
  });

  it('Kingly Gift (2301 T14): the bounded read at 2 runs needs no third run (the full read takes ~25 s)', { timeout: T }, () => {
    const q = JSON.parse(readFileSync(new URL('./fixtures/slow-boards/kingly-gift-q.json', import.meta.url), 'utf8'), (_, v) => (typeof v === 'string' && /^#-?Infinity$/.test(v) ? Number(v.slice(1)) : v)).q as TurnQuestion;
    const h = counted(() => answerHold(q));
    const t0 = performance.now();
    expect(counted(() => entriesUpTo(h, 2))).toBe(2);
    expect(performance.now() - t0).toBeLessThan(10_000);
  });
});
