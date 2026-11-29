import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { runScore } from '../src/ai/runs';
import { clearHandCaches } from '../src/ai/handValues';
import { clearDamageThreats } from '../src/ai/effectValues';
import { clearDeckShares } from '../src/ai/iceValues';
import { clearBuildTargets } from '../src/ai/valueModel';
import { serverHold, walkBoard, walkIce, walkStart, type Hold } from '../src/ai/corp/hold';
import * as planner from '../src/ai/turnPlanner';
import { POISON, codesOf, permuteUnseen, poisonHidden, unseenSlots } from './helpers/runnerHidden';

/**
 * R-C1 W1 pre-work (brief rc1-w1-runner-question.md rev 1, rule 4, S9, M8, M9): the harnesses the Runner's reading is
 * tested with, checked before the reading exists. Rule 10.2.2a: HQ, R&D and its order, facedown Archives and facedown
 * installed cards are hidden from the Runner (Jeff: the Normal AI may know both decklists, never hand contents, draw
 * order or facedown cards).
 *  - The harnesses themselves (a permutation keeps the unseen pool and moves only unseen cards; the poison throws).
 *  - Today's Runner price under the swap test: runScore on the Runner's dealt view of a permuted true board is the same
 *    (the same claim tests/runnerHonestView.test.ts makes for four hand-picked swaps, here on seeded permutations).
 *  - The shared-memo check (S9) with a stub ask: a Runner-view gathering of the prototype's shape (rc1-timing.ts:306-313)
 *    run on a board in the Corp's frame, then the Corp's serverHold on that board: the whole Hold equal to the one on a
 *    fresh copy. W1 commit 2 swaps the stub for the reading's own gathering.
 * The W1 tests that need the reading (runLine) are todo until commit 2 (W1 builds on W0b's merge).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', f));
const reset = () => {
  clearHandCaches();
  clearDamageThreats();
  clearDeckShares();
  clearBuildTargets();
};
/** Deal 1001 T6, the Runner's turn: facedown Palisade on HQ, Tithe on R&D, Regolith in remote 1 (runnerHonestView.test.ts). */
const t6 = (): GameState => read('runner-draws-1001-t6.json');
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

describe('W1 rule 4 harnesses: the swap and the poison', () => {
  it('a permutation keeps the unseen pool, moves only unseen cards, and keeps every slot to a card it could hold', () => {
    const base = t6();
    const before = unseenSlots(base);
    let movedAny = 0;
    for (const seed of SEEDS) {
      const { state, moved } = permuteUnseen(base, seed);
      movedAny += moved;
      const after = unseenSlots(state);
      expect(codesOf([...after.ice, ...after.root, ...after.hand])).toEqual(codesOf([...before.ice, ...before.root, ...before.hand]));
      for (const c of after.ice) expect(getCardDefinition(c.cardCode).type_code).toBe('ice');
      for (const c of after.root) expect(getCardDefinition(c.cardCode).type_code).not.toBe('ice');
      // nothing the Runner can see moves: open installed cards, faceup Archives, the score areas, the Runner's side
      const open = (s: GameState) => JSON.stringify([Object.values(s.corp.servers).map(v => [...v.ice, ...v.root].filter(c => c.isRezzed || c.faceUp || c.runnerKnows)), s.corp.archives.faceUp, s.corp.scoreArea, s.runner]);
      expect(open(state)).toBe(open(base));
    }
    expect(movedAny).toBeGreaterThan(0);
  });

  it('the poison recodes exactly the installed cards hidden from the Runner, and a lookup of one throws', () => {
    const view = honest(() => planner.runnerDecisionView(t6()));
    const { state, poisoned } = poisonHidden(view);
    expect(poisoned.length).toBeGreaterThan(0);
    const hidden = Object.values(view.corp.servers).flatMap(v => [...v.ice, ...v.root]).filter(hiddenFromRunner);
    expect([...poisoned].sort()).toEqual(hidden.map(c => c.instanceId).sort());
    expect(() => getCardDefinition(POISON)).toThrow();
    const left = Object.values(state.corp.servers).flatMap(v => [...v.ice, ...v.root]).filter(c => c.cardCode === POISON);
    expect(left.map(c => c.instanceId).sort()).toEqual([...poisoned].sort());
  });
});

describe("today's Runner price under the swap test (rule 10.2.2a)", () => {
  it('runScore on the dealt view of a permuted true board is the same for every server', () => {
    const base = t6();
    const prices = (s: GameState) => {
      reset();
      return honest(() => {
        const view = planner.runnerDecisionView(s);
        return Object.keys(view.corp.servers).map(server => runScore(view, server));
      });
    };
    const want = prices(base);
    for (const seed of SEEDS) expect(prices(permuteUnseen(base, seed).state), `seed ${seed}`).toEqual(want);
  }, 120_000);
});

describe("S9: the Runner's gathering leaves the Corp's answers on a shared board unmoved", () => {
  /** The prototype's Runner-view gathering (rc1-timing.ts runnerQuestion): the rezzed ice only, a 'thisRun' start. */
  const stubAsk = (s: GameState, server: string) => {
    const start = walkStart(s, false);
    const rezzed = walkIce(s, start, s.corp.servers[server].ice.filter(c => c.isRezzed));
    walkBoard(s, start, [{ server, ice: rezzed }]);
  };
  const holds = (s: GameState): Hold[] => Object.keys(s.corp.servers).map(server => serverHold(s, server, { when: 'runnerTurn', corpCredits: s.corp.credits }));

  it("the stub ask, run in the Corp's frame before the Corp asks: every serverHold equal to a fresh copy's", () => {
    for (const name of ['runner-draws-1001-t6.json', 'hidden-draws-1001-t10.json', 'ice-redirect-1411-t6.json']) {
      const board = read(name);
      const fresh = asSide('corp', () => holds(structuredClone(board)));
      const shared = asSide('corp', () => {
        for (const server of Object.keys(board.corp.servers)) stubAsk(board, server);
        return holds(board);
      });
      expect(shared, name).toEqual(fresh);
    }
  });

  it.todo("commit 2: the same with the Runner's own gathering (its memo keys tagged by reading), on the dealt view and on the true board");
});

describe('W1 commit 2 and 3 tests that need the reading (todo until W0b merges)', () => {
  it.todo('swap test (M8): runLine on the dealt view of a permuted true board: 0 changed fields of the outcome, every sampled board');
  it.todo('poison test (M9): the Runner gathering and walk on a poisoned dealt view: 0 throws, the same line and end board');
  it.todo('known unrezzed ice (M10): passed in the walk, priced outside it, never rezzed by the Runner reading');
});

describe("S3: the walk's outside model stays outside the traversal", () => {
  // The Corp side's condition (2026-11-28 23:46Z): tests/helpers/bruteWalk.ts (the brute force moved out of
  // tests/holdWalkReference.test.ts) imports no value from src/ai/corp/hold.ts or src/ai/walk/; types only
  it('tests/helpers/bruteWalk.ts has no value import from corp/hold or walk/', () => {
    const text = readFileSync(new URL('./helpers/bruteWalk.ts', import.meta.url), 'utf8');
    const imports = text.match(/^import[^;]*;/gms) ?? [];
    const into = imports.filter(i => /from '[^']*src\/ai\/(corp\/hold|walk\/)[^']*'/.test(i));
    expect(into.length).toBeGreaterThan(0);
    for (const i of into) expect(i, i).toMatch(/^import type /);
  });
});
