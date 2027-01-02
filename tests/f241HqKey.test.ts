/**
 * F241 B (ruling f241/ruling-step0.md and the Corp co-read's 1, 3, 4): a hold question keys the Corp's HQ size only as
 * far as its walk reads it, so boards that differ in HQ size alone ask the same question. Exact only if the key keeps
 * every HQ threshold the walk reads. The walk's readers of WalkBoard.hq (src/ai/walk/traversal.ts):
 *   - a rez that trashes a card from HQ to do damage (Anemone): hq > 0;
 *   - "you may trash 1 card from HQ to end the run" (corpMayTrashHqToEndRun, Boto): hq > 0;
 *   - "end the run if there are more cards in HQ than in the grip" (hqMoreThanGrip, Piranhas): hq > the grip, which the
 *     walk changes (draws, damage, a card bounced to the grip): every grip the walk can reach;
 *   - Shred's first end (WalkBoard.firstEnd.x): hq >= x (a run under way only);
 *   - a stopper's HQ cost (WalkStopper.hq, Anoetic Void): hq >= its cost (the Runner's walk only: no Corp board has them).
 * Here, on the human games' boards at several HQ sizes and on boards made for each reader, the whole Hold of a turn
 * question (holds, rez, rezCost, need, budget, margin, entries) and each reach answer are the same with the question's
 * HQ key and with the full HQ size. Each made board also shows its reader moves the answer (so a key that missed it
 * fails here).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { hqAsRead, reachOrder, reachQuestion } from '../src/ai/corp/hold';
import { counted, holdAt, iced, made, mismatches, questions, withHq } from './helpers/holdHq';

const T = 600_000;
const C = { ANEMONE: '33043', BOTO: '34109', PIRANHAS: '34117', PALISADE: '30072', CLEAVER: '30005' };

/** The human games present at F241 (named, so a playtest added later does not change the count). */
const HUMAN_FILES = [17, 20, 23, 26, 29, 33, 36, 39, 42, 45, 48, 51, 54].map(n => `report-${n}.json`);

describe('F241 B: a hold question keys HQ size only as its walk reads it', () => {
  it('the human games: each turn start at 4 HQ sizes, the whole Hold and every reach order the same as with the full HQ size', { timeout: T }, () => {
    const dir = new URL('./fixtures/human-games/', import.meta.url);
    const found: string[] = [];
    let boards = 0;
    let asked = 0;
    for (const f of HUMAN_FILES) {
      const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
      if (!r.moves?.length) continue;
      let s: GameState = r.startsAt === 'state' ? structuredClone(r.state) : createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
      if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
      let turn = -1;
      for (const move of r.moves as GameAction[]) {
        // Every other turn's start (the Corp's and the Runner's alternate), once the board has ice
        if (s.turnNumber !== turn) {
          turn = s.turnNumber;
          if (turn % 2 === 0 && iced(s).length) {
            for (const n of [0, 1, 3, 7]) {
              boards++;
              const m = mismatches(withHq(s, n), `${f} T${turn}`);
              asked += m.asked;
              found.push(...m.found);
            }
          }
        }
        try {
          s = executeAction(s, move);
        } catch {
          break; // a fixture recorded on an older engine stops here
        }
      }
    }
    expect(found).toEqual([]);
    expect(boards).toBeGreaterThan(200);
    expect(asked).toBeGreaterThan(2000);
  });

  // One board per reader, at HQ sizes around its threshold K: keyed and full answer the same at each, and the key a wrong
  // helper would give (the reader dropped: 0; for Piranhas also the starting grip + 1, red team finding 2) answers
  // differently, so a helper that missed the reader or lowered its threshold fails the first check
  it.each([
    // Anemone unrezzed: its rez trashes a card from HQ for 2 net damage, a flatline on a grip of 1 (10.4.4); K = 1
    ['Anemone (rez damage, hq > 0)', (hq: number) => made([[C.ANEMONE, false]], { grip: 1, clicks: 1, hq }), 1, [0]],
    // Boto rezzed, nothing breaks it: "you may trash 1 card from HQ to end the run"; K = 1
    ['Boto (corpMayTrashHqToEndRun, hq > 0)', (hq: number) => made([[C.BOTO, true]], { grip: 5, clicks: 2, hq }), 1, [0]],
    // Piranhas rezzed, nothing breaks it: the Corp draws 1 (R-290), 1 net damage, then the end if HQ holds more than the
    // grip. A grip of 1 draws to 4 with 3 of 4 clicks: after the damage 3, against HQ 3 + 1 it does not get in; keyed at
    // the starting grip + 1 (2, so 3 after the draw) it does
    ['Piranhas (hqMoreThanGrip, a grip that grows by draws)', (hq: number) => made([[C.PIRANHAS, true]], { grip: 1, clicks: 4, hq }), 3, [0, 2]],
  ])('%s: keyed and full answer the same at HQ 0, 1, K and K + 1, and a wrong key answers differently', (name, board, k, wrongs) => {
    for (const hq of [0, 1, k, k + 1]) expect(mismatches(board(hq), `${name} hq ${hq}`).found).toEqual([]);
    const s = board(k);
    for (const wrong of wrongs) expect(holdAt(s, wrong)).not.toEqual(holdAt(s, k));
  });

  it("names each reader's threshold: 1 for Anemone and Boto, the grip and the stack + 1 for Piranhas, a stopper's cost, Shred's x; plus the cards that can leave HQ before a later read (R-290)", () => {
    const keyOf = (s: GameState) => counted(() => questions(s, 'remote1')[0].board.hq);
    expect(keyOf(made([[C.ANEMONE, false]], { grip: 1, clicks: 1, hq: 6 }))).toBe(1);
    // Boto on two runs: the first run's end trashes a card, so the second's "hq > 0" needs 1 more (R-290)
    expect(keyOf(made([[C.BOTO, true]], { grip: 5, clicks: 2, hq: 6 }))).toBe(2);
    expect(keyOf(made([[C.BOTO, true]], { grip: 5, clicks: 1, hq: 6 }))).toBe(1);
    expect(keyOf(made([[C.PALISADE, true]], { grip: 5, clicks: 2, hq: 6 }))).toBe(0);
    const p = made([[C.PIRANHAS, true]], { grip: 1, clicks: 3, hq: 40 });
    expect(keyOf(p)).toBe(1 + p.runner.stack.length + 1);
    // The two readers no Corp turn question meets today (a Corp target has no stoppers; Shred's is a run under way):
    // named by the helper all the same, so a later Corp board with them keys them
    const q = counted(() => questions(made([[C.PALISADE, true]], { grip: 5, clicks: 2, hq: 6 }), 'remote1')[0]);
    const target = { server: 'remote1', ice: q.ice };
    expect(hqAsRead({ ...q.board, hq: 6 }, [{ ...target, stoppers: [{ id: 'x', window: 'trigger', uses: [], credits: 2, hq: 2, tags: 0, times: 1 }] }], q.first, [], q.maxClicks)).toBe(2);
    expect(hqAsRead({ ...q.board, hq: 6, firstEnd: { x: 3 } }, [target], q.first, [], q.maxClicks)).toBe(3);
  });

  it('the walk reads HQ at five sites and moves it at five (a new reader or changer must join hqScan and this file)', () => {
    const src = readFileSync(new URL('../src/ai/walk/traversal.ts', import.meta.url), 'utf8');
    // R-290: the line's HQ (hqNow) is the one read of WalkBoard.hq; readers: a stopper, Shred, Anemone, Piranhas, Boto;
    // changers (hqMoves): a stopper's, Shred's, Anemone's and Boto's trash, the Corp's draw
    expect(src.match(/board\.hq\b/g)?.length).toBe(1);
    expect(src.match(/this\.hqNow\(/g)?.length).toBe(5);
    expect(src.match(/this\.hqMoves\(/g)?.length).toBe(5);
  });

  it('a reach question (no rez on its runs) does not read the rez damage: Anemone unrezzed, any HQ size, the same reach', () => {
    const at = (hq: number) => counted(() => reachOrder(reachQuestion(made([[C.ANEMONE, false], [C.PALISADE, false]], { grip: 1, clicks: 2, programs: [C.CLEAVER], hq }), ['remote1']), ['remote1']));
    expect(at(0)).toBe(at(3));
  });
});
