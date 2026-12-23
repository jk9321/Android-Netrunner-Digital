/**
 * A seat at the table and its legality without the real state: the part the
 * local table (table.ts) and the online table (src/net/client.ts) share. A
 * seat has only its viewer's view; `can` answers from the legal list the
 * table (or the game server) gave it, plus the own-side probes below, run on
 * the viewer's own reconstruction.
 *
 * The one place besides table.ts that runs the engine (tests/uiBoundary.test.ts):
 * isLegalAction for the own-side probes, and executeAction for the reason
 * text of a blocked action, both on the viewer's reconstruction only.
 */
import { GameAction, GameState, GameView, PaymentQuote, SideCode, executeAction, isLegalAction, namesRepeat, paymentQuote } from '../core';
import { installedCardsGained, installedCardsLost, isInstallAction, replacementMessage } from './installReplacements';
import type { Viewer } from './viewer';

/** One viewer's place at the table. */
export interface Seat {
  side: Viewer;
  /** The viewer's view; null on the open table. */
  view: GameView | null;
  /** stateFromView(view), or the real state for 'both' (and once the game is over). */
  state: GameState;
  /** The viewer's legal actions in their ids; [] when the viewer is not acting. On the open table, both sides'. */
  legal: GameAction[];
  /** Who the game is waiting on (public). */
  waitingOn: SideCode | null;
  /** Is this action (in the viewer's ids) legal now? From `legal`, plus own-side probes (seatCan). */
  can(action: GameAction): boolean;
  /** Why an action is not possible now, for a tooltip; null if it is. */
  reason(action: GameAction): string | null;
  act(action: GameAction): Promise<void>;
  /** Drops a held (uncommitted) choice. */
  cancel?(): void;
}

/** A canonical form of an action for comparison: keys sorted, undefined left out, id sets sorted. */
function canonical(action: GameAction): string {
  const norm = structuredClone(action) as GameAction;
  if (norm.type === 'RESOLVE_PROMPT' && 'cardInstanceIds' in norm.choice) norm.choice.cardInstanceIds = [...norm.choice.cardInstanceIds].sort();
  return JSON.stringify(norm, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

export const sameAction = (a: GameAction, b: GameAction) => canonical(a) === canonical(b);

/**
 * Own-side actions the legal list can't spell out, checked against the
 * viewer's own reconstruction: installs that trash cards first or go onto a
 * host (any subset of installed cards, rules 8.5.6), and prompt answers that
 * trash first. Everything they read is the viewer's own side.
 */
export function isProbeAction(action: GameAction): boolean {
  if (action.type === 'INSTALL_CARD') return !!action.trashFirst?.length || action.hostInstanceId !== undefined;
  if (action.type === 'RESOLVE_PROMPT') return 'trashFirst' in action.choice && !!action.choice.trashFirst?.length;
  return false;
}

/**
 * "Any number of cards" prompts and discards down to hand size list at most
 * 256 answers (legalActions.ts), so a pick from the viewer's own prompt is
 * checked against the prompt itself: for a discard, exactly `count` different
 * cards of the viewer's own hand (rules 5.5.4c).
 */
function validCardsAnswer(state: GameState, action: GameAction): boolean {
  if (action.type !== 'RESOLVE_PROMPT') return false;
  if (action.choice.kind === 'discard') {
    const p = state.pendingPrompts[0];
    if (!p || p.id !== action.promptId || p.kind !== 'discard' || p.side !== action.player) return false;
    const ids = action.choice.cardInstanceIds;
    const hand = (p.side === 'corp' ? state.corp.hq : state.runner.grip).map(c => c.instanceId);
    return new Set(ids).size === ids.length && ids.length === p.count && ids.every(id => hand.includes(id));
  }
  if (action.choice.kind !== 'effect_cards' || action.choice.trashFirst?.length) return false;
  const p = state.pendingPrompts[0];
  if (!p || p.id !== action.promptId || p.kind !== 'effect_cards' || p.side !== action.player) return false;
  const ids = action.choice.cardInstanceIds;
  return new Set(ids).size === ids.length && ids.length >= p.min && ids.length <= p.max && ids.every(id => p.candidateIds.includes(id)) && !(p.differentNames && namesRepeat(state, ids));
}

/**
 * A prompt answer that installs a card trashing `trashFirst` first, when the legal list has the same answer trashing
 * only some of those (or none): a player may trash any number of like cards as part of an install (rules 8.5.6), and
 * the legal list names only the smallest sets that make room. Decided here and not by a probe, because the probe runs
 * the effect's next step on the reconstruction, which has no `source.data` (Into the Depths' modes left), and would
 * fail an install the engine accepts. Every extra card must be the viewer's own installed card; the engine still
 * checks the answer when it is made.
 */
function widerTrashOfListed(legal: GameAction[], state: GameState, action: GameAction): boolean {
  if (action.type !== 'RESOLVE_PROMPT' || !('trashFirst' in action.choice) || !action.choice.trashFirst?.length) return false;
  const p = state.pendingPrompts[0];
  if (!p || p.id !== action.promptId || !('source' in p) || !p.source.data?.install) return false;
  const trash = action.choice.trashFirst;
  if (new Set(trash).size !== trash.length) return false;
  const own = installedIds(state, action.player);
  if (!trash.every(id => own.has(id))) return false;
  const bare = withoutTrash(action);
  return legal.some(a => {
    if (a.type !== 'RESOLVE_PROMPT' || withoutTrash(a) !== bare) return false;
    const listed = 'trashFirst' in a.choice ? (a.choice.trashFirst ?? []) : [];
    return listed.every(id => trash.includes(id));
  });
}

/** canonical() of a prompt answer with its cards to trash first left out. */
function withoutTrash(action: GameAction): string {
  const norm = structuredClone(action);
  if (norm.type === 'RESOLVE_PROMPT' && 'trashFirst' in norm.choice) delete norm.choice.trashFirst;
  return canonical(norm);
}

function installedIds(state: GameState, side: SideCode): Set<string> {
  const { programs, hardware, resources } = state.runner.rig;
  if (side === 'runner') return new Set([...programs, ...hardware, ...resources].map(c => c.instanceId));
  return new Set(Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]).map(c => c.instanceId));
}

/** `can` for a seat that has only its view: the legal list, then the own-side probes on the reconstruction. */
export function seatCan(legal: GameAction[], side: SideCode, state: GameState, action: GameAction): boolean {
  if (action.player !== side) return false;
  const key = canonical(action);
  if (legal.some(a => canonical(a) === key)) return true;
  if (legal.length === 0) return false;
  if (widerTrashOfListed(legal, state, action)) return true;
  // Any exact set for a breaker the list offers breaks for: past a limit the list names one set per count of each
  // subroutine (legalActions.ts breakSets), so the engine judges the set the player picked
  if (action.type === 'BREAK_SUBROUTINE') {
    if (!legal.some(a => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === action.breakerInstanceId)) return false;
    try {
      return isLegalAction(state, action);
    } catch {
      return false;
    }
  }
  if (validCardsAnswer(state, action)) {
    // A card to install may first need programs trashed (rules 8.5.6c): the engine decides, not the prompt's candidates
    const p = state.pendingPrompts[0];
    if (!(p && 'source' in p && p.source.data?.install)) return true;
  } else if (!isProbeAction(action)) return false;
  try {
    return isLegalAction(state, action);
  } catch {
    return false;
  }
}

/** The engine's reason, on the viewer's own reconstruction: display text only, never legality. */
export function probeReason(state: GameState, action: GameAction): string {
  try {
    executeAction(state, action);
    return 'Not possible right now';
  } catch (err) {
    // Only the engine's own refusal is a reason; any other error is the reconstruction's (no source.data), not the player's
    return err instanceof Error && err.name === 'IllegalActionError' ? err.message : 'Not possible right now';
  }
}

/** `reason` for a seat that has only its view: null when `can`, else the engine's wording on the viewer's reconstruction. */
export function seatReason(legal: GameAction[], side: SideCode, state: GameState, action: GameAction): string | null {
  if (seatCan(legal, side, state, action)) return null;
  return action.player === side ? probeReason(state, action) : 'Not your decision';
}

/** Actions that never pay credits of their own (manual payment skips the trial run for them). */
const NEVER_PAYS = new Set<GameAction['type']>(['PASS', 'SET_STOPS', 'SET_CREDIT_HOLD', 'CONCEDE', 'GAIN_CREDIT', 'DRAW_CARD', 'END_TURN']);

/**
 * Manual payment: the first payment the seat's own action would make, when the player has a
 * choice of where its credits come from (rules 1.10.3c): at least two places hold credits and
 * the cost is less than all of them together (paying everything leaves nothing to choose).
 * On the viewer's own reconstruction, in their ids: only their own pool and cards are read.
 */
export function seatPaymentChoice(seat: Pick<Seat, 'state'>, action: GameAction): PaymentQuote | null {
  if (NEVER_PAYS.has(action.type) || action.payment) return null;
  let quote: PaymentQuote | null;
  try {
    quote = paymentQuote(seat.state, action);
  } catch {
    return null;
  }
  if (!quote) return null;
  const sources = quote.sources.filter(s => s.max > 0);
  const total = sources.reduce((n, s) => n + s.max, 0);
  return sources.length >= 2 && quote.amount < total ? { ...quote, sources } : null;
}

/**
 * Online install confirmation: checks on the viewer's own reconstruction whether an install
 * action will trash any of their already-installed cards (matching the local table confirm).
 * Returns the confirmation dialog copy when confirmation is needed, else null.
 */
export function seatInstallReplacement(
  seat: Pick<Seat, 'state'>,
  action: GameAction,
): { title: string; message: string } | null {
  if (!isInstallAction(seat.state, action)) return null;
  let next: GameState;
  try {
    next = executeAction(seat.state, action);
  } catch {
    return null;
  }
  const lost = installedCardsLost(seat.state, next, action.player);
  if (lost.length === 0) return null;
  return {
    title: lost.length === 1 ? 'Replace installed card?' : 'Trash installed cards?',
    message: replacementMessage(installedCardsGained(seat.state, next, action.player), lost),
  };
}
