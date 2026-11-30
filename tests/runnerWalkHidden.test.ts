import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { runRank } from './helpers/pricing';
import { clearHandCaches } from '../src/ai/handValues';
import { clearDamageThreats } from '../src/ai/effectValues';
import { clearDeckShares } from '../src/ai/iceValues';
import { clearBuildTargets } from '../src/ai/valueModel';
import { serverHold, walkBoard, walkIce, walkStart, type Hold } from '../src/ai/corp/hold';
import * as planner from '../src/ai/turnPlanner';
import { POISON, codesOf, permuteUnseen, poisonHidden, seeded, unseenSlots } from './helpers/runnerHidden';

/**
 * R-C1 W1 pre-work (brief rc1-w1-runner-question.md rev 1, rule 4, S9, M8, M9): the harnesses the Runner's reading is
 * tested with, checked before the reading exists. Rule 10.2.2a: HQ, R&D and its order, facedown Archives and facedown
 * installed cards are hidden from the Runner (Jeff: the Normal AI may know both decklists, never hand contents, draw
 * order or facedown cards).
 *  - The harnesses themselves (a permutation keeps the unseen pool and moves only unseen cards; the poison throws).
 *  - Today's Runner price under the swap test: runScore on the Runner's dealt view of a permuted true board is the same
 *    (the same claim tests/runnerHonestView.test.ts makes for four hand-picked swaps, here on seeded permutations).
 *  - The shared-memo check (S9) with a stub ask: a Runner-view gathering of the prototype's shape (rc1-timing.ts:306-313 at ai-runner-w1 9b13032, since deleted)
 *    run on a board in the Corp's frame, then the Corp's serverHold on that board: the whole Hold equal to the one on a
 *    fresh copy. W1 commit 2 swaps the stub for the reading's own gathering.
 * W1 commit 3 adds the three through the play path (view, gathering, walk, worth): the swap (M8), the poison (M9) and the
 * known unrezzed ice (M10).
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
        return Object.keys(view.corp.servers).map(server => runRank(view, server));
      });
    };
    const want = prices(base);
    for (const seed of SEEDS) expect(prices(permuteUnseen(base, seed).state), `seed ${seed}`).toEqual(want);
  }, 120_000);
});

describe("S9: the Runner's gathering leaves the Corp's answers on a shared board unmoved", () => {
  /** The prototype's Runner-view gathering (rc1-timing.ts runnerQuestion, at 9b13032): the rezzed ice only, a 'thisRun' start. */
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
  // Commit 2: the same with the Runner's own gathering, on the true board and on the dealt view (tests/runnerWalk.test.ts)
});

/**
 * Seeded boards with hidden cards on the way (W1 commit 3): the Runner's turn, a remote with 1 to 3 ice, each rezzed or
 * facedown at random, and a facedown card in its root; HQ, R&D and the facedown ice are the unseen pool the swap permutes.
 */
function hiddenBoard(r: () => number): GameState {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const s = newGame(5);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.corp.credits = Math.floor(r() * 12);
  for (let k = 1 + Math.floor(r() * 3); k > 0; k--) installIceForTest(s, pick(ICE), 'remote1', r() < 0.5);
  installCorpForTest(s, '30071', 'remote1');
  for (let k = Math.floor(r() * 3); k > 0; k--) installProgramForTest(s, pick(BREAKERS));
  startRunnerTurn(s);
  s.runner.credits = Math.floor(r() * 16);
  return s;
}
const ICE = iceCodes();
const BREAKERS = breakerCodes().filter(c => (getCardDefinition(c).memory_cost ?? 0) <= 1);
/** The three fixtures and 24 seeded hidden boards, each with the servers asked. */
const boards = (): GameState[] => {
  const r = seeded(20261203);
  return [t6(), read('hidden-draws-1001-t10.json'), read('ice-redirect-1411-t6.json'), ...Array.from({ length: 24 }, () => hiddenBoard(r))];
};
/** The ask's outcome, every field the count and the judge read. */
const outcome = (a: ReturnType<typeof runLine>) => JSON.stringify({ worth: a.worth, reaches: a.reaches, line: a.line, end: a.end, refused: a.refused ?? null });
/** An end-board worth that reads no owner (the poison test's: the walk without the prices). */
const stubWorth = (e: EndBoard) => (e.kind === 'breach' ? 10 : 0) + e.pool + e.clicks - 2 * e.tags - e.damage - 3 * e.gone.length - e.labels.length;

describe('W1 commit 3: the hidden-information tests through the play path (M8, M9, M10)', () => {
  it('swap test (M8): runLine on the dealt view of a permuted true board, every server: the outcome unchanged', () => {
    let asked = 0;
    let moved = 0;
    for (const base of boards()) {
      const outcomes = (s: GameState) => {
        reset();
        return honest(() => {
          const view = planner.runnerDecisionView(s);
          return Object.keys(view.corp.servers).map(server => outcome(runLine(view, server)));
        });
      };
      const want = outcomes(base);
      asked += want.length;
      for (const seed of SEEDS.slice(0, 4)) {
        const p = permuteUnseen(base, seed);
        moved += p.moved;
        expect(outcomes(p.state), `seed ${seed}`).toEqual(want);
      }
    }
    expect(asked).toBeGreaterThan(30);
    expect(moved).toBeGreaterThan(0);
  }, 300_000);

  it('poison test (M9): the gathering, the walk, the line and the end board on a poisoned dealt view: no throw, the same outcome', () => {
    let poisonedAny = 0;
    for (const base of boards()) {
      honest(() => {
        const view = planner.runnerDecisionView(base);
        const { state, poisoned } = poisonHidden(view);
        poisonedAny += poisoned.length;
        for (const server of Object.keys(view.corp.servers)) {
          const want = outcome(runLine(view, server, {}, { worth: stubWorth }));
          expect(outcome(runLine(state, server, {}, { worth: stubWorth })), server).toBe(want);
        }
      });
    }
    expect(poisonedAny).toBeGreaterThan(0);
  }, 300_000);

  it('known unrezzed ice (M10): passed in the walk (a placeholder, its card unread), priced outside it, never rezzed', () => {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    const known = installIceForTest(s, '30072', 'remote1', false); // Palisade, facedown, known to the Runner
    installIceForTest(s, '30074', 'remote1', true); // Whitespace, rezzed, outermost
    installCorpForTest(s, '30071', 'remote1');
    startRunnerTurn(s);
    s.runner.credits = 8;
    const ice = s.corp.servers.remote1.ice.find(c => c.instanceId === known)!;
    ice.runnerKnows = true;
    expect(hiddenFromRunner(ice)).toBe(false);
    honest(() => {
      const q = gatherRun(s, 'remote1');
      if (typeof q === 'string') throw new Error(q);
      const placeholder = q.target.ice[0];
      expect(placeholder).toEqual({ id: known, rezzed: false, rezCost: 0, inS: false, subs: [], types: [], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: false, granters: [], liability: false, rezPays: [] });
      expect(q.unrezzed.map(c => c.instanceId)).toEqual([known]);
      // Priced outside the walk by today's policy (D4): icePrice's credits for it
      expect(outsidePrice(s, q, {}).credits).toBeGreaterThan(0);
      const a = runLine(s, 'remote1');
      expect(a.line.some(st => 'ice' in st && st.ice === known)).toBe(false);
      expect(JSON.stringify(a.line)).not.toContain('rez');
    });
  });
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
