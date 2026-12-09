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
import { createCardInstance } from '../src/core/engine/gameState';
import { deckGameSetup } from '../src/data/decks';
import { type Hold, type ReachQuestion, type TurnQuestion, afterRun, answerHold, hqAsRead, nextTurnBoard, orders, reachOrder, reachQuestion, restOfTurn, turnEndDerezPicks, turnQuestion } from '../src/ai/corp/hold';
import { type TurnFrom, nextTurn } from '../src/ai/nextTurnMoney';
import { asSide, withPricing } from '../src/ai/pricing';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const T = 600_000;
const HEDGE_FUND = '30060';
const C = { ANEMONE: '33043', BOTO: '34109', PIRANHAS: '34117', PALISADE: '30072', CLEAVER: '30005' };
const counted = <X>(f: () => X): X => asSide('corp', () => withPricing({ countingHold: true }, f));

/** The board with `n` cards in HQ (cards cut from the end, or Hedge Funds added). */
function withHq(s0: GameState, n: number): GameState {
  const s = structuredClone(s0);
  s.corp.hq = s.corp.hq.slice(0, n);
  while (s.corp.hq.length < n) s.corp.hq.push(createCardInstance(s, HEDGE_FUND));
  return s;
}

/** A Hold as plain data, `entries` read. */
const plain = (h: Hold) => ({ holds: h.holds, rez: h.rez, rezCost: h.rezCost, need: h.need, budget: h.budget, margin: h.margin, entries: h.entries });
const atHq = <Q extends { board: { hq: number } }>(q: Q, hq: number): Q => ({ ...q, board: { ...q.board, hq } });

/** The turn questions serverHold asks of a server: the next turn (each pick of the turn's end derez) and, on the Runner's turn, the rest of it. */
function questions(s: GameState, server: string): TurnQuestion[] {
  const out: TurnQuestion[] = [];
  const next = nextTurnBoard(s);
  for (const picked of turnEndDerezPicks(next, [server])) out.push(turnQuestion(next, server, s.corp.credits, nextTurn(next), picked));
  if (s.activePlayer === 'runner') {
    const rest = afterRun(s);
    out.push(turnQuestion(rest, server, s.corp.credits, restOfTurn(rest)));
  }
  return out;
}

const iced = (s: GameState) => Object.keys(s.corp.servers).filter(id => s.corp.servers[id].ice.length > 0);

/** Every difference between a question's answers with its HQ key and with the full HQ size, on one board. */
function mismatches(s: GameState, name: string): { asked: number; found: string[] } {
  const found: string[] = [];
  let asked = 0;
  const full = s.corp.hq.length;
  counted(() => {
    for (const server of iced(s)) {
      for (const q of questions(s, server)) {
        asked++;
        const keyed = plain(answerHold(q));
        const whole = plain(answerHold(atHq(q, full)));
        if (JSON.stringify(keyed) !== JSON.stringify(whole)) found.push(`${name} ${server} hq ${full} (key ${q.board.hq}): ${JSON.stringify(keyed)} vs ${JSON.stringify(whole)}`);
      }
    }
    const ids = iced(s);
    for (const servers of [...ids.map(id => [id]), ...ids.flatMap((a, i) => ids.slice(i + 1).map(b => [a, b]))]) {
      const from: TurnFrom = nextTurn(s);
      const rq: ReachQuestion = reachQuestion(s, servers, from);
      for (const order of orders(servers)) {
        asked++;
        const keyed = reachOrder(rq, order);
        const whole = reachOrder(atHq(rq, full), order);
        if (keyed !== whole) found.push(`${name} reach ${order} hq ${full} (key ${rq.board.hq}): ${keyed} vs ${whole}`);
      }
    }
  });
  return { asked, found };
}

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

  /** A remote of the given ice (first innermost), an empty rig but the given programs, the Runner's grip and clicks. */
  function made(ice: [string, boolean][], opts: { grip: number; clicks: number; credits?: number; programs?: string[]; hq: number }): GameState {
    const s = newGame(7);
    s.turnNumber = 8;
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    for (const p of opts.programs ?? []) installProgramForTest(s, p);
    for (const [code, rezzed] of ice) installIceForTest(s, code, 'remote1', rezzed);
    s.runner.grip = s.runner.grip.slice(0, opts.grip);
    s.runner.maxClicks = opts.clicks;
    s.runner.credits = opts.credits ?? 5;
    s.corp.credits = 10;
    return withHq(s, opts.hq);
  }

  /** The made board's first next-turn question, answered with HQ size `hq` in its key. */
  const holdAt = (s: GameState, hq: number) => counted(() => plain(answerHold(atHq(questions(s, 'remote1')[0], hq))));

  // One board per reader, at HQ sizes around its threshold K: keyed and full answer the same at each, and the key a wrong
  // helper would give (the reader dropped: 0; for Piranhas also the starting grip + 1, red team finding 2) answers
  // differently, so a helper that missed the reader or lowered its threshold fails the first check
  it.each([
    // Anemone unrezzed: its rez trashes a card from HQ for 2 net damage, a flatline on a grip of 1 (10.4.4); K = 1
    ['Anemone (rez damage, hq > 0)', (hq: number) => made([[C.ANEMONE, false]], { grip: 1, clicks: 1, hq }), 1, [0]],
    // Boto rezzed, nothing breaks it: "you may trash 1 card from HQ to end the run"; K = 1
    ['Boto (corpMayTrashHqToEndRun, hq > 0)', (hq: number) => made([[C.BOTO, true]], { grip: 5, clicks: 2, hq }), 1, [0]],
    // Piranhas rezzed, nothing breaks it: 1 net damage, then the end if HQ holds more than the grip. A grip of 1 must
    // draw to 4 (3 clicks) to get in past an HQ of 3; with 3 clicks it cannot, keyed at the starting grip + 1 (2) it can
    ['Piranhas (hqMoreThanGrip, a grip that grows by draws)', (hq: number) => made([[C.PIRANHAS, true]], { grip: 1, clicks: 3, hq }), 3, [0, 2]],
  ])('%s: keyed and full answer the same at HQ 0, 1, K and K + 1, and a wrong key answers differently', (name, board, k, wrongs) => {
    for (const hq of [0, 1, k, k + 1]) expect(mismatches(board(hq), `${name} hq ${hq}`).found).toEqual([]);
    const s = board(k);
    for (const wrong of wrongs) expect(holdAt(s, wrong)).not.toEqual(holdAt(s, k));
  });

  it("names each reader's threshold: 1 for Anemone and Boto, the grip and the stack + 1 for Piranhas, a stopper's cost, Shred's x", () => {
    const keyOf = (s: GameState) => counted(() => questions(s, 'remote1')[0].board.hq);
    expect(keyOf(made([[C.ANEMONE, false]], { grip: 1, clicks: 1, hq: 6 }))).toBe(1);
    expect(keyOf(made([[C.BOTO, true]], { grip: 5, clicks: 2, hq: 6 }))).toBe(1);
    expect(keyOf(made([[C.PALISADE, true]], { grip: 5, clicks: 2, hq: 6 }))).toBe(0);
    const p = made([[C.PIRANHAS, true]], { grip: 1, clicks: 3, hq: 40 });
    expect(keyOf(p)).toBe(1 + p.runner.stack.length + 1);
    // The two readers no Corp turn question meets today (a Corp target has no stoppers; Shred's is a run under way):
    // named by the helper all the same, so a later Corp board with them keys them
    const q = counted(() => questions(made([[C.PALISADE, true]], { grip: 5, clicks: 2, hq: 6 }), 'remote1')[0]);
    const target = { server: 'remote1', ice: q.ice };
    expect(hqAsRead({ ...q.board, hq: 6 }, [{ ...target, stoppers: [{ id: 'x', window: 'trigger', uses: [], credits: 2, hq: 2, tags: 0 }] }], q.first, [])).toBe(2);
    expect(hqAsRead({ ...q.board, hq: 6, firstEnd: { x: 3 } }, [target], q.first, [])).toBe(3);
  });

  it('the walk reads WalkBoard.hq at five sites (a new reader must join hqAsRead and this file)', () => {
    const src = readFileSync(new URL('../src/ai/walk/traversal.ts', import.meta.url), 'utf8');
    expect(src.match(/board\.hq\b/g)?.length).toBe(5);
  });

  it('a reach question (no rez on its runs) does not read the rez damage: Anemone unrezzed, any HQ size, the same reach', () => {
    const at = (hq: number) => counted(() => reachOrder(reachQuestion(made([[C.ANEMONE, false], [C.PALISADE, false]], { grip: 1, clicks: 2, programs: [C.CLEAVER], hq }), ['remote1']), ['remote1']));
    expect(at(0)).toBe(at(3));
  });
});
