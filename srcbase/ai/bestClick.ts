import { GameAction, GameState, SideCode, getCardScript } from '../core';
import type { ScoredAction } from './agent';

/**
 * The order of the plays a turn has room for, by the click each is worth most on (side-neutral; no card names). A play
 * whose worth moves with the clicks left (a draw per click left, a click lost if any remain, a play legal on the first
 * click only) is asked again on the same board with fewer clicks, by the reader's own price, so the engine decides what
 * the play does there (legality included: an illegal play prices at minus infinity).
 *
 * For two plays a and b that both fit this turn, a then b beats b then a when now(a) + later(b) >= now(b) + later(a), that
 * is when urgency(a) >= urgency(b), with urgency(x) = now(x) - later(x) at x's best later click. So among the turn's best
 * n positive rows (n = clicks left) a play worth more on a later click (urgency below 0) steps back behind the others, the
 * most to gain last, and a play legal now only goes first; ties keep score order. A small positive urgency moves nothing:
 * the price's own click terms differ by the kind of gain (credits in the pool or on a card), so it is not read as a reason
 * to go before a run. Every other row and every score stay as they are (the planner and the decision read the order).
 */
export interface ClickOrderPorts {
  /** The reader's price of `action` on the decision's board with `clicks` clicks left, against that board; minus infinity when not legal there. */
  price: (clicks: number, action: GameAction) => number;
  /** Whether the play is asked again: not a run or a play that starts one (two runs are substitutes, not both played). */
  reAsked: (action: GameAction) => boolean;
}

const clicksOf = (state: GameState, side: SideCode) => (side === 'corp' ? state.corp.clicks : state.runner.clicks);

/** The board with `clicks` clicks left for `side`, everything else shared (a fresh object: legality is cached per state). */
export const withClicks = (state: GameState, side: SideCode, clicks: number): GameState =>
  side === 'corp' ? { ...state, corp: { ...state.corp, clicks } } : { ...state, runner: { ...state.runner, clicks } };

export function clickOrder<T extends ScoredAction>(state: GameState, side: SideCode, rows: T[], ports: ClickOrderPorts): T[] {
  const n = clicksOf(state, side);
  if (n < 2) return rows;
  let m = 0;
  while (m < Math.min(n, rows.length) && rows[m].score > 0 && Number.isFinite(rows[m].score)) m++;
  const fit = rows.slice(0, m);
  const asked = fit.filter(r => r.action.type !== 'GAIN_CREDIT' && ports.reAsked(r.action));
  if (fit.length < 2 || !asked.length) return rows;
  const later = n > 2 ? [n - 1, 1] : [n - 1];
  // The ref: the basic click for a credit, the drop every click-spending play has on a later click (on the last one the
  // board has no click left for a run); runs are not re-asked, so against them it stands in for their drop, and between
  // two re-asked plays it cancels
  const ref = rows.find(r => r.action.type === 'GAIN_CREDIT');
  const refDrop = later.map(k => (ref && Number.isFinite(ref.score) ? ref.score - ports.price(k, ref.action) : 0));
  const urgency = new Map<T, number>();
  for (const row of asked) {
    const drops = later.map((k, i) => ({ p: ports.price(k, row.action), i })).filter(x => Number.isFinite(x.p)).map(x => row.score - x.p - refDrop[x.i]);
    const u = drops.length ? Math.min(...drops) : Infinity;
    urgency.set(row, u === Infinity ? u : Math.min(u, 0));
  }
  const ordered = fit.map((row, i) => ({ row, i, u: urgency.get(row) ?? 0 })).sort((a, b) => b.u - a.u || a.i - b.i);
  return [...ordered.map(x => x.row), ...rows.slice(m)];
}

/**
 * A terminal play (the card's own script fact, CardScript.terminal: "after you resolve this operation, your action phase
 * ends"; the engine ends the phase in play.ts). It loses every click still to come, so it belongs on the turn's last
 * click: clickOrder's rule, a play worth more on a later click steps back.
 */
export function isTerminalPlay(state: GameState, action: GameAction): boolean {
  if (action.type !== 'PLAY_OPERATION_OR_EVENT') return false;
  const card = [...state.corp.hq, ...state.runner.grip].find(c => c.instanceId === action.cardInstanceId);
  return !!card && !!getCardScript(card.cardCode)?.terminal;
}
