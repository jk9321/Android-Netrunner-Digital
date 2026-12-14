import { CardInstance, GameAction, GameState, activePrompt, advancementRequirement, cardDef, findCardAnywhere, getLegalActions } from '../../core';
import { kept } from './legal';
import { withIceInstalled } from '../board';
import { countersOneUsePlaces, dividendsOf, scoreCreditsOf, turnStartPlacesOf } from '../cards';
import { settled } from '../prompts';
import { frameKeys, plan } from '../pricing';
import { stateEntries } from '../valueModel';
import { tally } from '../diagnostics';
import { serverHold } from './hold';
import { lineFloor } from './rezMoney';
import { knownIncome, nextClicks, nextTurnCredits } from '../nextTurnMoney';

/**
 * The counted scoring lines (Q4 and Q5), with their readers: can the Corp score an agenda by the end of its next turn with the server holding
 * through the Runner's turn (scoreInTwo), does a line under way still hold (lineHolds), the held line's step on a later
 * turn (heldLaterStep), the money they count on (knownIncome, nextTurnCredits: nextTurnMoney.ts) and the scoring remote.
 *
 * They read the owners: what holds a server is serverHold (corp/hold.ts), the money a line must leave once it has
 * scored is lineFloor (corp/rezMoney.ts), which reads rezMoney's keep.
 *
 * Viewpoint: the Corp's own cards and HQ, the public board, the Runner's installed cards, credits and clicks. Nothing
 * reads the Runner's grip or either deck's order (10.2.2a). Every function reads states and never edits one.
 */

const typeOf = (c: CardInstance | undefined) => (c ? cardDef(c).type_code : undefined);
const isAgenda = (c: CardInstance | undefined) => typeOf(c) === 'agenda';
const remotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote);
export const installedAgendas = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root.filter(isAgenda).map(c => ({ card: c, server: v.id })));

/** The Corp's main phase, outside a run and every prompt and window (where a line's next action is taken). */
export const isCorpMain = (s: GameState) =>
  s.activePlayer === 'corp' && !s.activeRun && s.pendingPrompts.length === 0 && !s.turnStep && !(s.priority && s.priority.holder !== 'corp') && !s.winner;

export interface TwoTurnLine {
  /** 'asset' (corpDebts.assetCover): a drip asset with an ice in front (assetCover; agenda and agendaId then name the asset). */
  kind?: 'asset';
  agenda: string;
  agendaId: string;
  /** The server's id, or 'new remote' */
  server: string;
  /** 'installed' | 'install' (from HQ into an iced remote) | 'install+ice' (with an ice from HQ in front) */
  form: 'installed' | 'install' | 'install+ice';
  /** The ice from HQ installed in front ('install+ice') */
  iceId?: string;
  advanceNow: number;
  advanceNext: number;
  rez: number;
  /**
   * plan.linePlacers: a card played this turn after the advances that places `placed` counters on the agenda (Flood the
   * Market, Seamless Launch on an agenda from an earlier turn), its action's type and ability.
   */
  placer?: { id: string; type: 'PLAY_OPERATION_OR_EVENT' | 'USE_ABILITY'; abilityIndex?: number; placed: number };
}

/**
 * A two-turn line the Corp holds (counted scoring C2): kept in the Corp agent's own memory (corpAI.ts heldLine), keyed
 * by game id, re-checked at every decision.
 */
export interface HeldLine {
  game: string;
  /** The Corp turn (state.turnNumber) the line began on. */
  turn: number;
  line: TwoTurnLine;
  /** The server once known (a new remote's id after its ice goes in). */
  server: string | null;
  /** Counters on the agenda when the line began (0 for an agenda from HQ). */
  counters: number;
  /** The line's placer has been played (scoreInTwoPick sets it as it plays the step). */
  placed?: boolean;
}

/**
 * plan.linePlacers: counters placed on a card in `server`'s root as the Corp's turn begins (a rezzed card there whose
 * entry has placesAdvancement turnStart: La Costa Grid; rule 5.6.1, rezzed only, which is conservative: an unrezzed one
 * could be rezzed before the turn begins).
 */
export function turnStartPlaced(state: GameState, server: string): number {
  if (!plan().linePlacers) return 0;
  return (state.corp.servers[server]?.root ?? []).filter(c => c.isRezzed && turnStartPlacesOf(c.cardCode)).length;
}

/** The Corp's plays and abilities on `state` whose card places advancement counters (countersOneUsePlaces, a prune), one per card code and type. */
function placerActions(state: GameState): GameAction[] {
  const seen = new Set<string>();
  return getLegalActions(state, 'corp').filter(a => {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') return false;
    const card = a.type === 'PLAY_OPERATION_OR_EVENT' ? state.corp.hq.find(c => c.instanceId === a.cardInstanceId) : Object.values(state.corp.servers).flatMap(v => v.root).find(c => c.instanceId === a.cardInstanceId);
    if (!card || countersOneUsePlaces(card.cardCode, state) <= 0) return false;
    const k = `${a.type}:${card.cardCode}:${(a as { abilityIndex?: number }).abilityIndex ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return kept(state, a);
  });
}

/** Whether a card in HQ or an installed card could place counters this turn (countersOneUsePlaces, the prune before any copy is played). */
const canPlace = (state: GameState): boolean => [...state.corp.hq, ...Object.values(state.corp.servers).flatMap(v => v.root)].some(c => cardDef(c).type_code !== 'agenda' && countersOneUsePlaces(c.cardCode, state) > 0);

/** `action` played on `state` with the Corp's own prompts after it answered as the Corp answers them (prompts.ts settled), or null. */
const played = (state: GameState, action: GameAction | undefined): GameState | null => (action ? settled(state, action, 'linePlacers', b => activePrompt(b)?.side === 'corp') : null);

/** The rez spend that holds `server` through the Runner's next turn with `credits` to spend (serverHold), or null. */
const holdingSpend = (state: GameState, server: string, credits: number): number | null => {
  const h = serverHold(state, server, { when: 'runnerTurn', corpCredits: credits });
  return h.holds ? h.rezCost : null;
};

/**
 * Can the Corp score an agenda by the end of its next turn, by counting only (spec M2 "feasible in two turns")? This
 * turn: (install it and) advance it a times, the rest of the clicks for credits (5.2.6a); next turn advance the rest
 * (1.18.1, 5.2.6f) and score (1.17.3a-c). In between, the server must hold through the Runner's turn: serverHold finds a
 * rez set it can afford with what it ends the turn with. Next turn's credits: what is left after that rez, its known
 * income and any clicks spare. Agendas only go in a remote with no agenda or asset in its root (a new one only with an
 * ice from HQ in front: 8.5.11a, 1 credit per ice already protecting it). No card abilities: those are the blind spot.
 */
export function scoreInTwo(state: GameState): TwoTurnLine | null {
  if (!isCorpMain(state)) return null;
  const C = state.corp.clicks;
  const N = nextClicks(state);
  const K = state.corp.credits;
  const income = knownIncome(state);
  const hqIce = state.corp.hq.filter(c => typeOf(c) === 'ice');
  const open = remotes(state).filter(v => !v.root.some(c => isAgenda(c) || typeOf(c) === 'asset'));
  // view: the board with the new ice in place, so the hold count reads its strength there (a remote's bonus: Palisade +2);
  // at: the server whose ice holds ('remote-placed' for a new remote's view)
  type Try = { agenda: CardInstance; server: string; at: string; clicks: number; credits: number; form: TwoTurnLine['form']; iceId?: string; view: GameState };
  const tries: Try[] = [];
  for (const a of installedAgendas(state)) tries.push({ agenda: a.card, server: a.server, at: a.server, clicks: 0, credits: 0, form: 'installed', view: state });
  for (const agenda of state.corp.hq.filter(isAgenda)) {
    for (const v of open) {
      if (v.ice.length) tries.push({ agenda, server: v.id, at: v.id, clicks: 1, credits: 0, form: 'install', view: state });
      for (const ice of uniqueByCode(hqIce)) {
        const view = withIceInstalled(state, ice, v);
        tries.push({ agenda, server: v.id, at: v.id, clicks: 2, credits: v.ice.length, form: 'install+ice', iceId: ice.instanceId, view });
      }
    }
    for (const ice of uniqueByCode(hqIce)) {
      const view = withIceInstalled(state, ice, null);
      tries.push({ agenda, server: 'new remote', at: 'remote-placed', clicks: 2, credits: 0, form: 'install+ice', iceId: ice.instanceId, view });
    }
  }
  // The next turn's money and floor for a line ending this turn on `end` credits with `rez` to hold and r advances left
  const finishes = (agenda: CardInstance, view: GameState, end: number, rez: number, r: number): boolean => {
    const nextCredits = nextTurnCredits(state, end, rez, r);
    if (nextCredits < r) return false;
    // The money once it scores (the agenda's own score credits and the turn after's income with it) keeps the board held
    if (nextCredits - r + scoreCreditsOf(agenda.cardCode) + income < lineFloor(view, agenda.instanceId)) {
      tally('scoreInTwo', 'floorRefused');
      return false;
    }
    return true;
  };
  let best: TwoTurnLine | null = null;
  for (const t of tries) {
    const left = advancementRequirement(state, t.agenda) - t.agenda.advancementCounters;
    if (left <= 0) continue; // scorable now: the this-turn check's case
    // La Costa Grid in the agenda's root places one as next turn begins (plan.linePlacers)
    const start = t.form === 'install+ice' && t.server === 'new remote' ? 0 : turnStartPlaced(state, t.server);
    let plain: { line: TwoTurnLine; spend: number } | null = null;
    for (let a = 0; a <= Math.min(left - 1, C - t.clicks); a++) {
      const r = Math.max(0, left - a - start);
      if (r > N) continue;
      const end = K - t.credits - a + (C - t.clicks - a);
      if (end < 0) continue;
      const rez = holdingSpend(t.view, t.at, end);
      if (rez === null) continue;
      if (!finishes(t.agenda, t.view, end, rez, r)) continue;
      // What the line spends over both turns, a click at the credit click's rate (5.2.6a): the plain line's clicks and credits
      plain = { line: { agenda: cardDef(t.agenda).title, agendaId: t.agenda.instanceId, server: t.server, form: t.form, ...(t.iceId ? { iceId: t.iceId } : {}), advanceNow: a, advanceNext: r, rez }, spend: t.clicks + a + t.credits + a + 2 * r };
      break;
    }
    const placed = t.form !== 'install+ice' && plan().linePlacers && canPlace(state) ? placerLine(state, t, left, start, finishes) : null;
    // A placer line replaces the plain one only where the plain one cannot finish, or where it spends less (or the same
    // for fewer advances next turn): the card's own worth stays the look-ahead's (1b red team S4c)
    const line = placed && (!plain || placed.spend < plain.spend || (placed.spend === plain.spend && placed.line.advanceNext < plain.line.advanceNext)) ? placed.line : plain?.line;
    if (line && (!best || line.advanceNext < best.advanceNext)) best = line;
  }
  return best;
}

/**
 * The try's line with a placer this turn (plan.linePlacers): on an engine copy, the agenda's install ('install'), `a`
 * advances, then a card that places counters (placerActions), its own prompts answered as the Corp answers them; counted
 * only where the counters went on the agenda and it is not scored this turn (a + placed <= left - 1). The end clicks
 * and credits, the hold and the spend are read from the copy. The fewest advances first, as the plain line; at that
 * count the least spend over the placers. Not on the install+ice form (its view is a built board, not a played one).
 * The copy's own prompt answer is the cost (the Corp's answer to the placer's target question), so before it: a try
 * whose line could not finish with the card's most counters (countersOneUsePlaces) and the play's printed cost is not
 * played, and a card whose counters missed the agenda or scored it at fewer advances is not tried again at more.
 */
function placerLine(state: GameState, t: { agenda: CardInstance; server: string; at: string; clicks: number; form: TwoTurnLine['form'] }, left: number, start: number, finishes: (agenda: CardInstance, view: GameState, end: number, rez: number, r: number) => boolean): { line: TwoTurnLine; spend: number } | null {
  // Asked twice a decision on the same board (Q5's lineStep, then scoreInTwoPick): kept per board, try and frame (frameKeys)
  const memo = stateEntries(placerMemo, state);
  const k = `${t.agenda.instanceId}|${t.server}|${t.form}|${frameKeys().pricing}|${frameKeys().context}`;
  if (!memo.has(k)) memo.set(k, placerLineOf(state, t, left, start, finishes));
  return memo.get(k)!;
}
const placerMemo = new WeakMap<GameState, Map<string, { line: TwoTurnLine; spend: number } | null>>();

function placerLineOf(state: GameState, t: { agenda: CardInstance; server: string; at: string; clicks: number; form: TwoTurnLine['form'] }, left: number, start: number, finishes: (agenda: CardInstance, view: GameState, end: number, rez: number, r: number) => boolean): { line: TwoTurnLine; spend: number } | null {
  const C = state.corp.clicks;
  const K = state.corp.credits;
  const N = nextClicks(state);
  const id = t.agenda.instanceId;
  let root: GameState | null = state;
  // The line's own install (its step is placement.ts startTurnStep's): the legal one into the try's server, read not built
  if (t.form === 'install') root = played(state, getLegalActions(state, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === id && a.targetServerId === t.server && !a.trashFirst?.length && !a.faceUp));
  let best: { line: TwoTurnLine; spend: number } | null = null;
  const counters = (s: GameState) => installedAgendas(s).find(x => x.card.instanceId === id)?.card.advancementCounters;
  const missed = new Set<string>();
  for (let a = 0, at: GameState | null = root; at && !best && a <= Math.min(left - 1, C - t.clicks); a++) {
    for (const p of placerActions(at)) {
      const card = findCardAnywhere(at, (p as { cardInstanceId: string }).cardInstanceId);
      if (!card || missed.has(card.cardCode)) continue;
      // The most the line can hope for: the card's most counters, its click and printed cost paid, no rez
      const rMost = Math.max(0, left - a - countersOneUsePlaces(card.cardCode, at) - start);
      const endMost = at.corp.credits + at.corp.clicks - (p.type === 'PLAY_OPERATION_OR_EVENT' ? 1 + (cardDef(card).cost ?? 0) : 0);
      const nextMost = nextTurnCredits(state, endMost, 0, rMost);
      if (rMost > N || nextMost < rMost || nextMost - rMost + scoreCreditsOf(t.agenda.cardCode) + knownIncome(state) < lineFloor(at, id, true)) continue;
      const after = played(at, p);
      const before = counters(at) ?? 0;
      const now = after && !after.winner ? counters(after) : undefined;
      if (!after || now === undefined || now <= before || a + (now - before) > left - 1) {
        missed.add(card.cardCode);
        continue;
      }
      const r = Math.max(0, left - a - (now - before) - start);
      if (r > N) continue;
      const end = after.corp.credits + after.corp.clicks;
      const rez = holdingSpend(after, t.server, end);
      if (rez === null || !finishes(t.agenda, after, end, rez, r)) continue;
      const spend = C - after.corp.clicks + (K - after.corp.credits) + 2 * r;
      if (best && spend >= best.spend) continue;
      const ability = (p as { abilityIndex?: number }).abilityIndex;
      const placer = { id: (p as { cardInstanceId: string }).cardInstanceId, type: p.type as 'PLAY_OPERATION_OR_EVENT' | 'USE_ABILITY', ...(ability !== undefined ? { abilityIndex: ability } : {}), placed: now - before };
      best = { line: { agenda: cardDef(t.agenda).title, agendaId: id, server: t.server, form: t.form, advanceNow: a, advanceNext: r, rez, placer }, spend };
    }
    at = played(at, legalShape(at, { type: 'ADVANCE_CARD', cardInstanceId: id }));
  }
  return best;
}

export const uniqueByCode = (cards: CardInstance[]) => [...new Map(cards.map(c => [c.cardCode, c])).values()];

/**
 * Whether an installed agenda's line still holds from `state` (a line under way, spec stage 0b I1): the clicks left
 * this turn all go to credits, the server holds through the Runner's turn (serverHold, with what the Corp ends on), and
 * next turn's clicks and credits finish it. Same counting as scoreInTwo's 'installed' form with no advance now.
 */
export function lineHolds(state: GameState, agendaId: string): boolean {
  const server = installedAgendas(state).find(a => a.card.instanceId === agendaId);
  if (!server) return false;
  const card = server.card;
  const r = advancementRequirement(state, card) - card.advancementCounters - turnStartPlaced(state, server.server);
  const N = nextClicks(state);
  if (r <= 0) return true;
  if (r > N) return false;
  const end = state.corp.credits + (state.activePlayer === 'corp' ? state.corp.clicks : 0);
  const rez = holdingSpend(state, server.server, end);
  if (rez === null) return false;
  const income = knownIncome(state);
  const next = nextTurnCredits(state, end, rez, r);
  if (next < r) return false;
  return next - r + scoreCreditsOf(card.cardCode) + income >= lineFloor(state, agendaId);
}

/** The action `want` describes, plain (no trash first, facedown). */
export const sameAction = (a: GameAction, want: Partial<GameAction> & Record<string, unknown>) =>
  Object.entries(want).every(([k, v]) => (a as unknown as Record<string, unknown>)[k] === v) && !(a as { trashFirst?: string[] }).trashFirst?.length && !(a as { faceUp?: boolean }).faceUp;

/** The Corp's legal action of that shape, if the no-self-deck guard keeps it (corp/legal.ts kept). */
export const legalShape = (state: GameState, want: Record<string, unknown>) => {
  const action = getLegalActions(state, 'corp').find(a => sameAction(a, want));
  return action && kept(state, action) ? action : undefined;
};

/**
 * On a later turn: score the agenda once its counters reach the requirement (1.17.3a), advance it while the turn can
 * finish it (5.2.6f); 'drop' otherwise; 'done' for a Dividends agenda at its requirement (left to the Corp's pick).
 */
export function finishTurnStep(state: GameState, held: HeldLine): GameAction | 'drop' | 'done' {
  const at = installedAgendas(state).find(a => a.card.instanceId === held.line.agendaId);
  // Scored already (plan.scoreNow, which the Corp consults first, may finish it)
  if (!at) return state.corp.scoreArea.some(c => c.instanceId === held.line.agendaId) ? 'done' : 'drop';
  const left = advancementRequirement(state, at.card) - at.card.advancementCounters;
  // A Dividends agenda at its requirement: over-advancing it is the Corp's choice (excess counters become agenda counters)
  if (left <= 0 && dividendsOf(at.card.cardCode) > 0) return 'done';
  if (left <= 0) return legalShape(state, { type: 'SCORE_AGENDA', cardInstanceId: at.card.instanceId }) ?? 'drop';
  if (left > state.corp.clicks || left > state.corp.credits) return 'drop';
  return legalShape(state, { type: 'ADVANCE_CARD', cardInstanceId: at.card.instanceId }) ?? 'drop';
}

/**
 * The held line's step on a later turn (score or advance), or null when there is none (no line, the line's own turn,
 * done or dropped). It does not depend on the Corp's pick, so the planner's search can be skipped (planner speed P1,
 * corp/core.ts decideIn); scoreInTwoPick then plays it and counts it. Reads and changes nothing else.
 */
export function heldLaterStep(state: GameState, held: HeldLine | null): GameAction | null {
  if (!plan().scoreInTwo || !isCorpMain(state) || state.corp.clicks <= 0) return null;
  if (!held || held.game !== state.id || held.turn >= state.turnNumber) return null;
  const step = finishTurnStep(state, held);
  return step === 'done' || step === 'drop' ? null : step;
}

/** The scoring remote: one owner, board.ts (F139). */
export { scoringRemote } from '../board';
