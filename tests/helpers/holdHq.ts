/**
 * Hold questions at chosen HQ sizes (F241's HQ key, R-290's HQ that moves during a run): made remotes, the turn
 * questions serverHold asks, and every difference between a question's answers with its HQ key and with the full HQ.
 */
import type { GameState } from '../../src/core';
import { createCardInstance } from '../../src/core/engine/gameState';
import { type Hold, type ReachQuestion, type TurnQuestion, afterRun, answerHold, nextTurnBoard, orders, reachOrder, reachQuestion, restOfTurn, turnEndDerezPicks, turnQuestion } from '../../src/ai/corp/hold';
import { type TurnFrom, nextTurn } from '../../src/ai/nextTurnMoney';
import { asSide, withPricing } from '../../src/ai/pricing';
import { installIceForTest, installProgramForTest, newGame } from '../helpers';

const HEDGE_FUND = '30060';
export const counted = <X>(f: () => X): X => asSide('corp', () => withPricing({ countingHold: true }, f));

/** The board with `n` cards in HQ (cards cut from the end, or Hedge Funds added). */
export function withHq(s0: GameState, n: number): GameState {
  const s = structuredClone(s0);
  s.corp.hq = s.corp.hq.slice(0, n);
  while (s.corp.hq.length < n) s.corp.hq.push(createCardInstance(s, HEDGE_FUND));
  return s;
}

/** A Hold as plain data, `entries` read. */
export const plain = (h: Hold) => ({ holds: h.holds, rez: h.rez, rezCost: h.rezCost, need: h.need, budget: h.budget, margin: h.margin, entries: h.entries });
export const atHq = <Q extends { board: { hq: number } }>(q: Q, hq: number): Q => ({ ...q, board: { ...q.board, hq } });

/** The turn questions serverHold asks of a server: the next turn (each pick of the turn's end derez) and, on the Runner's turn, the rest of it. */
export function questions(s: GameState, server: string): TurnQuestion[] {
  const out: TurnQuestion[] = [];
  const next = nextTurnBoard(s);
  for (const picked of turnEndDerezPicks(next, [server])) out.push(turnQuestion(next, server, s.corp.credits, nextTurn(next), picked));
  if (s.activePlayer === 'runner') {
    const rest = afterRun(s);
    out.push(turnQuestion(rest, server, s.corp.credits, restOfTurn(rest)));
  }
  return out;
}

export const iced = (s: GameState) => Object.keys(s.corp.servers).filter(id => s.corp.servers[id].ice.length > 0);

/** Every difference between a question's answers with its HQ key and with the full HQ size, on one board. */
export function mismatches(s: GameState, name: string): { asked: number; found: string[] } {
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

/** A remote of the given ice (first innermost), an empty rig but the given programs, the Runner's grip (cut, or drawn from the stack) and clicks. */
export function made(ice: [string, boolean][], opts: { grip: number; clicks: number; credits?: number; programs?: string[]; hq: number }): GameState {
  const s = newGame(7);
  s.turnNumber = 8;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  for (const p of opts.programs ?? []) installProgramForTest(s, p);
  for (const [code, rezzed] of ice) installIceForTest(s, code, 'remote1', rezzed);
  s.runner.grip = s.runner.grip.slice(0, opts.grip);
  while (s.runner.grip.length < opts.grip) s.runner.grip.push(s.runner.stack.shift()!);
  s.runner.maxClicks = opts.clicks;
  s.runner.credits = opts.credits ?? 5;
  s.corp.credits = 10;
  return withHq(s, opts.hq);
}

/** The made board's first next-turn question, answered with HQ size `hq` in its key (the board's own key when absent). */
export const holdAt = (s: GameState, hq?: number) => counted(() => {
  const q = questions(s, 'remote1')[0];
  return plain(answerHold(hq === undefined ? q : atHq(q, hq)));
});
