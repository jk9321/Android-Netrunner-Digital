import { CardInstance, GameAction, GameState, cardDef, isLegalAction, rezCostOf } from '../../core';
import { upgradeAllowedIn } from '../../core/engine/cardEffects';
import { builtBoard } from '../boards';
import { HeldLine, TwoTurnLine, finishTurnStep, installedAgendas, isCorpMain, legalShape, lineHolds, sameAction, scoreInTwo, scoringRemote, uniqueByCode } from './lines';
import { knownIncome, nextTurnCredits } from '../nextTurnMoney';
import { ScoreLine, keepsScore } from '../winNow';
import { plan } from '../pricing';
import { note, tally } from '../diagnostics';
import { withIceInstalled } from '../board';
import { profileOf } from '../cardProfiles';
import { upgradeValue } from '../cardValues';
import { servesRootAssetOf } from '../cards';
import { entriesUpTo, serverHold } from './hold';
import { lineKeep, rezMoney } from './rezMoney';
import { centralStake, stake } from './pools';
import { stealWins } from '../valueModel';
import { freeRezTargets } from '../freeRez';
import { isTrap, rezzableAside } from '../runs';
import { corpEffect, effectAt } from '../effectValues';

/**
 * Owner: where a card goes (registry row "placement").
 *
 * The counted two-turn line (scoreInTwoPick, Q5 in corp/core.ts), the asset line (assetCover) and the placement rules.
 * Every install candidate of the order (corp/candidates.ts) is already at place's server, so nothing rewrites a pick
 * afterwards; the install prompts come here too. `place(state, card, ctx)[0]` is where the Corp's install of `card` goes when `ctx.from` is proposed:
 *   0. a counted score this turn (scoreNowPlan): the pick stands while it keeps the score (keepsScore), else the score's
 *      line takes the click;
 *   1. a counted line (scoreInTwoPick): an asset line (assetCover: the cheapest ice from HQ in front
 *      of the asset, or the asset into an iced remote that waits) places the asset; a score line's step that installs
 *      this card places it where the line goes; a held agenda line, or a line step with another card, leaves the click
 *      to the line (no rewrite: today's rewriters are skipped while a line holds);
 *   2. central ice (centralIce): ice for a remote goes to a central with no ice first;
 *   3. ice redirect (iceRedirect, off under plan.iceOffers): remote ice goes to the scoring remote while it does not hold;
 *   4. asset partner (assetPartner): an asset or upgrade for a new remote goes to an iced remote with an open root,
 *      never the scoring remote reserved for an agenda (reservedForAgenda, inside assetCover and assetPartner);
 *   5. ice no rule placed and that changes no count where it stands: the fallback;
 *   6. otherwise the proposal stands ('pick').
 * Rules 2 to 5 are proposers: the candidates (placedInstalls) offer the unmoved
 * proposal beside the rule's destination, and the look-ahead judges between them.
 * Rules: one agenda or asset in a remote's root (3.3.1), any number of upgrades (3.6.2); a root card may replace one
 * already there by trashing it (8.5.6a); ice costs 1 credit per ice already protecting the server (8.5.11a). The rules
 * see the Corp's own HQ and the public board only (10.2.2a).
 */

const typeOf = (c: CardInstance | undefined) => (c ? cardDef(c).type_code : undefined);
const isAgenda = (c: CardInstance | undefined) => typeOf(c) === 'agenda';
const remotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote);
/** The ice on a server that can stop a Runner: rezzed, or one the Corp can rez on this board money aside (runs.ts rezzableAside). */
const coverOf = (s: GameState, id: string): number => s.corp.servers[id].ice.filter(c => c.isRezzed || rezzableAside(s, c)).length;
const serverOf = (s: GameState, id: string): string | undefined =>
  Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id))?.id;
type ServerLike = GameState['corp']['servers'][string];


export type PlacementReason = 'pick' | 'fallback' | 'scoreLine' | 'assetCover' | 'centralIce' | 'iceRedirect' | 'assetPartner';

export interface Placement {
  /** A server id, or 'new' for a new remote. */
  server: string;
  /** Cards trashed first from the server (rule 8.5.6a; the ranking's withDeadIceTrashed). */
  trash?: string[];
  /** A card installed first, in front of this one (assetCover: the ice from HQ). */
  pairWith?: string;
  reason: PlacementReason;
}

export interface PlaceContext {
  /** The install of `card` proposed (a legal install the order or a prompt offers). */
  from: GameAction;
  /** The two-turn line the Corp holds as the decision begins (corpAI heldLine). */
  held: HeldLine | null;
  /** A counted score this turn (scoreNowPlan): no line and no rewriter runs; the pick stands only while it keeps the score. */
  scoreNow?: ScoreLine | null;
}

type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean; trashFirst?: string[] };
const isInstall = (a: GameAction): a is Install => a.type === 'INSTALL_CARD';

/** An install's own placement (its server and trash-first list), labelled by the rule that gave it. */
export const placementOf = (a: Install, reason: PlacementReason): Placement => {
  const server = a.asNewRemote ? 'new' : a.targetServerId ?? 'new';
  return { server, ...(a.trashFirst?.length ? { trash: [...a.trashFirst] } : {}), reason };
};

/**
 * Where `card` goes, best first (see the file comment). Empty when `ctx.from` is not an install of `card` from HQ, or
 * when a counted agenda line takes this click instead (its step is not a placement of this card).
 */
export function place(state: GameState, card: CardInstance, ctx: PlaceContext): Placement[] {
  const from = ctx.from;
  if (!isInstall(from) || from.cardInstanceId !== card.instanceId || !state.corp.hq.some(c => c.instanceId === card.instanceId)) return [];
  if (ctx.scoreNow) return keepsScore(state, from, ctx.scoreNow) ? [placementOf(from, 'pick')] : [];
  // 1. The counted line (scoreInTwoPick changes the held line it is given: a copy)
  const held = ctx.held ? structuredClone(ctx.held) : null;
  // plan.corpDebts.placementRules (B2, an L-48 debt): place vetoes a pick that breaks the line's hold
  const two = scoreInTwoPick(state, from, held, plan().corpDebts.placementRules);
  const line = two.held && two.held.game === state.id ? two.held : null;
  if (two.action !== from) {
    // A counted line whose step installs this card: a two-turn score line (its ice in front of the agenda, or the
    // agenda itself), or a held asset line's next step (the asset where its iced remote waits)
    if (isInstall(two.action) && two.action.cardInstanceId === card.instanceId) return [placementOf(two.action, line?.line.kind === 'asset' ? 'assetCover' : 'scoreLine')];
    // An asset line begun on this pick: its first step installs the ice in front, or the asset where an iced remote waits
    if (line?.line.kind === 'asset' && line.line.agendaId === card.instanceId && !held) {
      const server = line.line.server === 'new remote' ? 'new' : line.line.server;
      return [{ server, ...(line.line.iceId ? { pairWith: line.line.iceId } : {}), reason: 'assetCover' }];
    }
    return [];
  }
  if (line) return [placementOf(from, 'pick')];
  const r = placeRules(state, card, from);
  return [placementOf(r.action, r.reason)];
}

/** Rules 2 to 5 of place, for an install no counted line takes: the install that results, and the rule that chose it. */
function placeRules(state: GameState, card: CardInstance, from: Install): { action: Install; reason: PlacementReason } {
  // 2-4. Central ice, the ice redirect, the asset partner, in that order
  const central = centralIce(state, from);
  if (central && isInstall(central)) return { action: central, reason: 'centralIce' };
  // plan.iceOffers (F279) retires the redirect: the candidates offer HQ, R&D and the scoring remote instead
  const redirect = plan().iceOffers ? null : iceRedirect(state, from);
  if (redirect && isInstall(redirect)) return { action: redirect, reason: 'iceRedirect' };
  const partner = assetPartner(state, from);
  if (partner && isInstall(partner)) return { action: partner, reason: 'assetPartner' };
  // 5. Ice no rule placed and that changes no count where it stands: spec 1.8 ice rule 3 (C1), the fallback
  if (typeOf(card) === 'ice') {
    const fallback = iceFallback(state, card, from);
    if (fallback) return { action: fallback, reason: 'fallback' };
  }
  // 6. The pick
  return { action: from, reason: 'pick' };
}

/**
 * What an ice install does to the hold count of its server (the hold owner, runner's next turn): whether the count
 * improves (the server comes to hold, or the Runner has fewer entries), the stake there, and whether the server is the
 * scoring remote that does not hold (at stake by purpose). Null for a new remote.
 * Read by the candidates' lines 2 and 6 and by the fallback below: one computation.
 */
export function iceCount(state: GameState, a: Install, card: CardInstance, after: GameState) {
  if (a.asNewRemote || !a.targetServerId) return null;
  const server = a.targetServerId;
  const loss = stake(state, server, { leaving: card.instanceId }).loss;
  const scoring = !(loss > 0) && scoringShort(state)?.id === server;
  const was = serverHold(state, server, { when: 'runnerTurn' });
  const now = serverHold(after, server, { when: 'runnerTurn', corpCredits: after.corp.credits });
  // `now` walked no further than was.entries runs: the comparison needs no proof that one run more fails
  const improves = (now.holds && !was.holds) || (!now.holds && entriesUpTo(now, was.entries) < was.entries);
  return { server, loss, scoring, was, now, improves, staked: improves && (loss > 0 || scoring) };
}

/**
 * Whether the Corp can install `card` (ice) behind `install` ice already there (1 credit each, rule 8.5.11a) and still rez
 * it within keep: the one paid test (the order's lines and the fallback below). Ice a free rez coming this turn pays
 * for (freeRezTargets, the costliest unrezzed ice per pending free rez; Send a Message, rules 1.16.5c) costs 0 to rez.
 */
export function icePaidAt(state: GameState, card: CardInstance, install: number, keep: number): boolean {
  const rez = freeRezTargets(state, card).has(card.instanceId) ? 0 : rezCostOf(state, card);
  return state.corp.credits - install - rez >= keep;
}

/**
 * HQ and R&D (`ids`) in the ice fallback's order: the thinnest first by the ice that can stop a Runner (coverOf), then the
 * larger central stake (centralStake), then HQ before R&D (a fixed order; servers carry no instance id). Read by the
 * fallback below and, through corpPorts.centralOrder, by prompts.ts's tie between an ice install prompt's servers.
 */
export function thinnestCentrals(
  state: GameState,
  card: CardInstance,
  ids: readonly ('hq' | 'rd')[] = ['hq', 'rd'],
  stakes: { hq: number; rd: number } = centralStake(state, card.instanceId),
): ('hq' | 'rd')[] {
  return [...ids].sort((x, y) => coverOf(state, x) - coverOf(state, y) || stakes[y] - stakes[x]);
}

/**
 * The ice fallback: ice that changes no count where it was
 * proposed goes to the bare or thinnest of HQ and R&D (by the ice that can stop a Runner, coverOf; ties: the larger central stake, as centralIce), when the Corp can
 * pay its install there (1 credit per ice already in front, rule 8.5.11a) and its rez within keep; else to the scoring
 * remote; with neither paid and no scoring remote, to the thinnest central still (the paid test
 * chooses between a central and the scoring remote; unrezzed ice deters a breakerless Runner). Equally thin: the larger
 * central stake (centralStake), then HQ before R&D (a fixed order; servers carry no instance id). Ice that changes a count on a staked server stays (line 2), and ice into a new remote stays while HQ holds an
 * agenda or asset to go behind it this turn (rule 4: a build pair, two clicks). Null: the proposal stands.
 */
function iceFallback(state: GameState, card: CardInstance, from: Install): Install | null {
  if (!isCorpMain(state)) return null;
  if (from.asNewRemote || !from.targetServerId) {
    const root = state.corp.hq.some(c => c.instanceId !== card.instanceId && (typeOf(c) === 'agenda' || typeOf(c) === 'asset'));
    if (root && state.corp.clicks >= 2) return null;
  } else {
    const after = builtBoard(state, from);
    const count = after ? iceCount(state, from, card, after) : null;
    if (count?.staked) return null;
  }
  const keep = rezMoney(state).keep;
  const centralStakes = centralStake(state, card.instanceId);
  const paid = (id: string) => icePaidAt(state, card, state.corp.servers[id].ice.length, keep);
  const thinnest = (ids: readonly ('hq' | 'rd')[]) => thinnestCentrals(state, card, ids, centralStakes)[0];
  const near = thinnest((['hq', 'rd'] as const).filter(paid)) ?? scoringRemote(state)?.id;
  const to = near ?? thinnest(['hq', 'rd']);
  if (!to || to === from.targetServerId) return null;
  const action = legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: to }) as Install | undefined;
  return action ?? null;
}

/**
 * The legal install `from` moved to a placement's server (and its trash-first list), the form the candidates
 * (corp/candidates.ts) offer: the one place an install action is given a destination outside the rules above.
 */
export function placedInstall<A extends GameAction & { type: 'INSTALL_CARD' }>(from: A, p: Placement): A {
  const at = p.server === 'new' ? { asNewRemote: true } : { targetServerId: p.server };
  const rest = Object.fromEntries(Object.entries(from).filter(([k]) => k !== 'targetServerId' && k !== 'asNewRemote' && k !== 'trashFirst'));
  return { ...rest, ...at, ...(p.trash ? { trashFirst: p.trash } : {}) } as A;
}

/** The install action a placement stands for (its first step when it pairs an ice in front), for comparing with a played move. */
export function placementAction(card: CardInstance, p: Placement): { cardInstanceId: string; server: string } {
  return p.pairWith ? { cardInstanceId: p.pairWith, server: p.server } : { cardInstanceId: card.instanceId, server: p.server };
}

// ------------------------------------------------------------------------------------------- plan.scoreInTwo (C2)

/** The held line's next step on the turn it began: ice, agenda, the advances now; null when only spare clicks remain; 'drop' when it can't go on. */
function startTurnStep(state: GameState, held: HeldLine): GameAction | null | 'drop' {
  const { line } = held;
  const id = line.agendaId;
  if (held.server === null && line.server !== 'new remote') held.server = line.server;
  if (held.server === null && line.iceId) held.server = serverOf(state, line.iceId) ?? null;
  if (state.corp.hq.some(c => c.instanceId === id)) {
    if (line.form === 'install+ice' && line.iceId && state.corp.hq.some(c => c.instanceId === line.iceId))
      return legalShape(state, held.server ? { type: 'INSTALL_CARD', cardInstanceId: line.iceId, targetServerId: held.server } : { type: 'INSTALL_CARD', cardInstanceId: line.iceId, asNewRemote: true }) ?? 'drop';
    if (!held.server) return 'drop';
    return legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: id, targetServerId: held.server }) ?? 'drop';
  }
  const at = installedAgendas(state).find(a => a.card.instanceId === id);
  if (!at) return 'drop';
  // The advances, then the placer (plan.linePlacers): its counters are not advances, so the test reads them off once played
  if (at.card.advancementCounters - held.counters - (held.placed ? line.placer?.placed ?? 0 : 0) < line.advanceNow) return legalShape(state, { type: 'ADVANCE_CARD', cardInstanceId: id }) ?? 'drop';
  if (line.placer && !held.placed) {
    const { id: card, type, abilityIndex } = line.placer;
    return legalShape(state, { type, cardInstanceId: card, ...(abilityIndex !== undefined ? { abilityIndex } : {}) }) ?? 'drop';
  }
  return null;
}

/**
 * plan.scoreInTwo: called with the Corp's own pick at
 * a main-phase decision and the line it holds. A held line is re-checked every decision and continued while the count
 * still holds (dropped otherwise); with none held, scoreInTwo may begin one. On the line's first turn its steps are
 * played (ice from HQ, the agenda, the advances now), and the spare clicks follow the Corp's pick as picked (place's veto
 * aside, plan.corpDebts.placementRules). A later turn advances and scores the agenda (1.17.3a-c, 1.18.1,
 * 5.2.6f); the hold is judged by capability against the Runner's credits plus its clicks' (holdCost; 3.4.3a, 6.9.2b-c).
 */
export function scoreInTwoPick(state: GameState, pick: GameAction, held: HeldLine | null, veto = false): { action: GameAction; held: HeldLine | null } {
  const r = twoTurn(state, pick, held, veto);
  return { action: r.action ?? pick, held: r.held };
}

/**
 * Q5 before the look-ahead: the step a held or newly found two-turn score line
 * plays now, or null when the line (if any) has only spare clicks left or no line exists. Asset lines are begun from
 * the Corp's pick (assetCover reads it) and are not found here. Called on a copy of the held line: corp/core.ts then
 * plays the step through scoreInTwoPick, which keeps the line.
 */
export function lineStep(state: GameState, held: HeldLine | null): GameAction | null {
  return twoTurn(state, null, held).action;
}

/** scoreInTwoPick's body; with no pick (lineStep), no asset line is begun and the spare clicks return null. */
function twoTurn(state: GameState, pick: GameAction | null, held: HeldLine | null, veto = false): { action: GameAction | null; held: HeldLine | null } {
  const quiet = !pick;
  const say = (a: 'scoreInTwo', b: 'dropped' | 'begun' | 'steps' | 'finished' | 'placerBegun' | 'placerPlayed') => void (quiet || tally(a, b));
  if (!plan().scoreInTwo || !isCorpMain(state) || state.corp.clicks <= 0) return { action: pick, held: held && held.game === state.id ? held : null };
  let h = held && held.game === state.id && held.turn <= state.turnNumber ? held : null;
  if (h && h.turn < state.turnNumber && h.line.kind !== 'asset') {
    const step = finishTurnStep(state, h);
    if (step === 'done') {
      say('scoreInTwo', 'finished');
      return { action: pick, held: null };
    }
    if (step === 'drop') {
      say('scoreInTwo', 'dropped');
      h = null;
    } else {
      if (step.type === 'SCORE_AGENDA') {
        say('scoreInTwo', 'finished');
        return { action: step, held: null };
      }
      if (pick && !sameAction(pick, step as unknown as Record<string, unknown>)) say('scoreInTwo', 'steps');
      return { action: step, held: h };
    }
  }
  // An asset line (corpDebts.assetCover) is done once the asset is installed
  if (h && h.line.kind === 'asset' && (h.turn < state.turnNumber || !state.corp.hq.some(c => c.instanceId === h!.line.agendaId))) h = null;
  if (h && h.turn === state.turnNumber && !state.corp.hq.some(c => c.instanceId === h!.line.agendaId) && !lineHolds(state, h.line.agendaId)) {
    say('scoreInTwo', 'dropped');
    h = null;
  }
  if (!h) {
    // plan.corpDebts.assetCover: an L-48 debt (off: no asset line)
    const line = scoreInTwo(state) ?? (pick && plan().corpDebts.assetCover ? assetCover(state, pick) : null);
    if (!line) return { action: pick, held: null };
    const card = installedAgendas(state).find(a => a.card.instanceId === line.agendaId)?.card;
    h = { game: state.id, turn: state.turnNumber, line, server: line.server === 'new remote' ? null : line.server, counters: card?.advancementCounters ?? 0 };
    if (!line.kind && !quiet) {
      say('scoreInTwo', 'begun');
      if (line.placer) say('scoreInTwo', 'placerBegun');
      note(d => d.scoreInTwoLines.push({ turn: state.turnNumber, agendaId: line.agendaId, form: line.form }));
    }
  }
  // scoreInTwo diagnostics count agenda lines only: an asset line's agendaId names an asset (assetCover counts those)
  const agendaLine = !h.line.kind;
  const step = startTurnStep(state, h);
  if (step === 'drop') {
    if (agendaLine) say('scoreInTwo', 'dropped');
    return { action: pick, held: null };
  }
  if (step) {
    if (agendaLine && pick && !sameAction(pick, step as unknown as Record<string, unknown>)) say('scoreInTwo', 'steps');
    // The placer's step: the line records it as played (startTurnStep then reads its counters off the advances)
    const placer = h.line.placer;
    if (placer && step.type === placer.type && (step as { cardInstanceId?: string }).cardInstanceId === placer.id) {
      h = { ...h, placed: true };
      say('scoreInTwo', 'placerPlayed');
    }
    return { action: step, held: h };
  }
  // The spare clicks: the Corp's pick, as picked. At place (`veto`, plan.corpDebts.placementRules, B2, an L-48 debt): a credit when the pick breaks the line's hold
  if (!pick || !veto || lineHolds(isLegalAction(state, pick) ? builtBoard(state, pick) : state, h.line.agendaId)) return { action: pick, held: h };
  return { action: legalShape(state, { type: 'GAIN_CREDIT' }) ?? pick, held: h };
}

/**
 * The scoring remote when it does not hold by the count (serverHold against the Runner's budget with what the Corp ends
 * the turn on, less lineKeep (rezMoney.ts) for its agendas with the scoring remote itself left out of the pools: its own
 * holding rez is the question asked here, so it is not also kept; AI-SCORING-SHORT-DOUBLE-COUNT); null
 * when it holds or there is none. The double count is removed, the count is not exact: the Runner's clicks and credits
 * shared between this remote and the other staked servers are not one joint question here. Readers:
 * iceRedirect, assetCover's gate, and iceCount (the scoring remote's `scoring` flag, read by the order's ice lines).
 */
export function scoringShort(state: GameState): ServerLike | null {
  const scoring = scoringRemote(state);
  if (!scoring) return null;
  const agendas = state.corp.hq.filter(isAgenda);
  const floor = lineKeep(state, agendas, scoring.id);
  const end = state.corp.credits + Math.max(0, state.corp.clicks - 1);
  return serverHold(state, scoring.id, { when: 'runnerTurn', corpCredits: end - floor }).holds ? null : scoring;
}

/**
 * Ice redirect (Jeff's rule, against ice spread thin): when the Corp's
 * own pick installs ice onto a remote or a new remote, and the scoring remote does not hold by the count (holdCost
 * against runnerBudget with what the Corp ends the turn on: credits and the clicks after this one, less lineKeep
 * for its agendas), the ice goes to the scoring remote instead, outermost. Its install cost there is 1 credit for each
 * ice already protecting it (8.5.11a), against none on a new remote. A pure redirect, no veto, no
 * extra install; but inside generation a counted placement is the card's only candidate, so while the
 * redirect applies this ice is offered at the scoring remote alone, and a central install of it is centralIce's, not the
 * pick's. Null: no change. Retired under plan.iceOffers (F279): its scoring remote is then one offer among HQ and R&D.
 */
export function iceRedirect(state: GameState, pick: GameAction): GameAction | null {
  if (pick.type !== 'INSTALL_CARD' || !isCorpMain(state)) return null;
  const a = pick as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  const card = state.corp.hq.find(c => c.instanceId === a.cardInstanceId);
  if (!card || typeOf(card) !== 'ice') return null;
  const target = a.asNewRemote ? null : a.targetServerId ? state.corp.servers[a.targetServerId] : null;
  if (!a.asNewRemote && !target?.isRemote) return null;
  const scoring = scoringShort(state);
  if (!scoring || scoring.id === target?.id) return null;
  // Not while a central's loss is the game: one run there can take
  // the points that win the Runner the game (rule 1.7.2a; the stake owner's points on the point clock)
  if (['hq', 'rd'].some(id => stealWins(state, stake(state, id, { leaving: card.instanceId }).points))) return null;
  return legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: scoring.id }) ?? null;
}

/**
 * The scoring remote while it is kept free of assets for an agenda (asset cover reservation arm, play test round 3 G1
 * T7-T10: remote-2 sat empty five turns with 3-4 agendas in HQ and no line on it, and the assets went bare): an agenda
 * waits in HQ and a counted line could use the remote, that is holdCost finds a rez set for its ice, or its ice with
 * one ice from HQ in front (scoreInTwo's install+ice form, 8.5.11a: 1 credit per ice already protecting it), within the
 * line's horizon: what the Corp ends this turn on, its known income and next turn's clicks as credits (5.2.6a), less
 * lineKeep. Otherwise an asset may take its root (3.3.1); an agenda can still replace it later by trashing it
 * (8.5.6a). Null: not reserved.
 * KNOWN DOUBLE COUNT, counted and not built: the floor here keeps the scoring
 * remote's own holding rez (lineKeep without the server) and serverHold then asks that same rez of the horizon, as
 * scoringShort did before fix 1. Leaving the remote out made play worse, so it is pinned
 * known-failing instead (tests/reviewPins.test.ts, "reservedForAgenda").
 */
export function reservedForAgenda(state: GameState): ServerLike | null {
  const agendas = state.corp.hq.filter(isAgenda);
  const scoring = agendas.length ? scoringRemote(state) : null;
  if (!scoring) return scoring;
  const floor = lineKeep(state, agendas);
  // The line's money on its next turn with no rez spent and no click on the agenda yet (the most a line could have)
  const horizon = nextTurnCredits(state, state.corp.credits + Math.max(0, state.corp.clicks - 1), 0, 0) - floor;
  if (serverHold(state, scoring.id, { when: 'runnerTurn', corpCredits: horizon }).holds) return scoring;
  for (const ice of uniqueByCode(state.corp.hq.filter(c => typeOf(c) === 'ice'))) {
    const view = withIceInstalled(state, ice, scoring);
    if (serverHold(view, scoring.id, { when: 'runnerTurn', corpCredits: horizon - scoring.ice.length }).holds) return scoring;
  }
  return null;
}

/**
 * The asset line (plan.corpDebts.assetCover): the Corp's own pick installs an econ asset
 * (its card entry's profile pays credits, when the turn begins or for a click, and loads more than its rez cost) on a
 * remote with no ice. This is Jeff's rule with a counted affordability check, not a hold count: a deterministic hold count cannot
 * express that an unknown ice is a risk to the Runner, not a known price, and a bare econ asset is easy to trash (2.6.1).
 * So the line is the cheapest ice from HQ (rez cost, then install cost, 8.5.11a) in front first, then the asset ('install+ice'),
 * counted for affordability only: 2 clicks, the ice's install cost, and after it the asset's rez on the next turn
 * (5.6.1b, 5.6.2a) out of what the Corp ends on plus its known income. Not the ice's rez too (3.4.3a): an ice the Corp
 * cannot rez deters a human Runner, not ours. Not a hold count: one ice that a rigged Runner breaks for 1-3 credits
 * never holds by holdCost. On the pick's own place (a new remote, or its remote; one asset per root, 3.3.1), never
 * the scoring remote. While an agenda waits in HQ and the scoring remote does not hold (iceRedirect's count), the ice
 * goes there and no line begins. No line: the pick stands. Null: no change.
 */
/**
 * plan.rezPlacement.coverWorth (support build 2 loop 2): an asset with no money profile that the asset line covers too,
 * since it is worth more behind ice once rezzed (its formula at the iced risk against the bare one: effectValues.ts
 * corpEffect, effectAt on a remote) and worth its rez there (Humanoid Resources, Synchrocyclotron). Not a trap: it wants
 * the run (runs.ts isTrap).
 */
function coverPays(state: GameState, asset: CardInstance, rezCost: number): boolean {
  if (!plan().rezPlacement.coverWorth || isTrap(asset.cardCode)) return false;
  const at = (iced: boolean) => effectAt(corpEffect(state, asset.cardCode, true, iced), false);
  const [iced, bare] = [at(true), at(false)];
  return iced !== undefined && bare !== undefined && iced > bare && iced - rezCost > 0;
}

export function assetCover(state: GameState, pick: GameAction): TwoTurnLine | null {
  if (pick.type !== 'INSTALL_CARD') return null;
  const a = pick as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  const asset = state.corp.hq.find(c => c.instanceId === a.cardInstanceId);
  const p = asset && typeOf(asset) === 'asset' ? profileOf(asset.cardCode) : undefined;
  const rezCost = asset ? (cardDef(asset).cost ?? 0) : 0;
  if (!asset || typeOf(asset) !== 'asset') return null;
  if (!(p && p.pay > 0 && p.load > rezCost) && !coverPays(state, asset, rezCost)) return null;
  tally('assetCover', 'asked');
  const target = a.asNewRemote ? null : a.targetServerId ? state.corp.servers[a.targetServerId] : null;
  const scoring = scoringRemote(state);
  if (target && (!target.isRemote || target.ice.length > 0 || target.id === scoring?.id)) return (tally('assetCover', 'iced'), null);
  const income = knownIncome(state);
  const line = (server: string, form: TwoTurnLine['form'], ice?: { id: string; rez: number }): TwoTurnLine => ({ kind: 'asset', agenda: cardDef(asset).title, agendaId: asset.instanceId, server, form, ...(ice ? { iceId: ice.id } : {}), advanceNow: 0, advanceNext: 0, rez: ice?.rez ?? 0 });
  // assetPartner's econ case: an iced remote waiting with an open root (3.3.1) takes the asset, one click; not the
  // scoring remote while an agenda waits in HQ
  const reserved = reservedForAgenda(state);
  const waiting = waitingRemotes(state, reserved)[0];
  if (waiting && state.corp.credits + (state.corp.clicks - 1) + income >= rezCost) return line(waiting.id, 'install');
  if (reserved && scoringShort(state)) return (tally('assetCover', 'scoringShort'), null);
  if (state.corp.clicks < 2) return (tally('assetCover', 'clicks'), null);
  const end = state.corp.credits + (state.corp.clicks - 2);
  const all = uniqueByCode(state.corp.hq.filter(c => typeOf(c) === 'ice')).map(c => ({ c, rez: rezCostOf(state, c) }));
  if (!all.length) return (tally('assetCover', 'noIce'), null);
  if (end + income < rezCost) return (tally('assetCover', 'rezMoney'), null);
  const ice = all.sort((x, y) => x.rez - y.rez)[0];
  tally('assetCover', 'begun');
  return line(target ? target.id : 'new remote', 'install+ice', { id: ice.c.instanceId, rez: ice.rez });
}

/**
 * Asset partner (else the Corp puts assets into new bare remotes beside an iced remote with an empty root, and the
 * Runner trashes them): the Corp's own pick installs an asset or an upgrade on a new remote, and a
 * remote with ice and no agenda or asset in its root waits (one agenda or asset per root, 3.3.1; any number of upgrades,
 * 3.6.2); then the card goes there instead, the one with the most ice. Never the scoring remote while it is reserved
 * for an agenda (waitingRemotes). A pure redirect: no click or credit more (installing in a remote costs nothing for a
 * root card, 8.5.11a counts ice only). Econ assets take the same move in assetCover, ahead of a cover pair. An upgrade
 * (upgradePartner) and the ice of a build pair (iceForUpgrades) have their own case. Null: no change.
 */
export function assetPartner(state: GameState, pick: GameAction): GameAction | null {
  if (!isCorpMain(state) || pick.type !== 'INSTALL_CARD' || !(pick as { asNewRemote?: boolean }).asNewRemote) return null;
  const card = state.corp.hq.find(c => c.instanceId === pick.cardInstanceId);
  const joins = plan().rezPlacement.upgradeJoins;
  if (card && typeOf(card) === 'ice') return joins ? iceForUpgrades(state, card) : null;
  if (!card || (typeOf(card) !== 'asset' && typeOf(card) !== 'upgrade')) return null;
  if (typeOf(card) === 'upgrade' && joins) return upgradePartner(state, card);
  const waiting = waitingRemotes(state, reservedForAgenda(state)).sort((x, y) => y.ice.length - x.ice.length)[0];
  const move = waiting ? legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: waiting.id }) : undefined;
  return move ?? null;
}

/**
 * Remotes waiting for an asset (assetPartner, and assetCover's econ case): ice in front, no agenda or asset in the root
 * (one per root, 3.3.1), not the scoring remote while it is reserved for an agenda (reservedForAgenda: a counted line
 * could use it; upgrades there do not reserve it beyond that). In server order.
 */
function waitingRemotes(state: GameState, reserved: ServerLike | null | undefined): ServerLike[] {
  return remotes(state).filter(v => v.ice.length > 0 && !v.root.some(c => isAgenda(c) || typeOf(c) === 'asset') && v.id !== reserved?.id);
}

/** An upgrade that works on a root asset (CardAI servesRootAsset: Mahkota Langit Grid). */
const worksOnRootAsset = (card: CardInstance): boolean => servesRootAssetOf(card.cardCode);

/**
 * An upgrade that wants an agenda in its server's root: worth something in a scoring remote (upgradeValue's first
 * value) and not one that works on a root asset.
 */
function upgradeForAgenda(state: GameState, card: CardInstance): boolean {
  return typeOf(card) === 'upgrade' && !worksOnRootAsset(card) && upgradeValue(card.cardCode, state)[0] > 0;
}

/**
 * assetPartner's upgrade case: an upgrade works on its own server's root and runs on it, and takes no root slot (rule
 * 3.6.2: no limit on upgrades in a root; the one agenda or asset of 3.2.1 and 3.3.1 is not used), so it goes where the
 * Corp's agendas go rather than into a new remote of its own: a remote with no asset in its root that it may join
 * (upgradeAllowedIn: its install restriction and one region per server, 3.6.5), holding an agenda or protected by ice;
 * first one whose root holds an agenda, then the scoring remote (scoringRemote: reserved for an agenda or not, the
 * reservation keeps the root slot free and an upgrade leaves it free), then the most ice. Not an upgrade worth more on
 * HQ or R&D (upgradeValue: [in a scoring remote, on a central]), nor one that works on a root asset (worksOnRootAsset):
 * the pick stands for those. Null: no such remote, or such an upgrade; the pick's new remote stands.
 */
function upgradePartner(state: GameState, card: CardInstance): GameAction | null {
  const [remote, central] = upgradeValue(card.cardCode, state);
  if (remote < central || worksOnRootAsset(card)) return null;
  const scoring = scoringRemote(state)?.id;
  const rank = (v: ServerLike) => [v.root.some(isAgenda) ? 1 : 0, v.id === scoring ? 1 : 0, v.ice.length];
  const better = (x: ServerLike, y: ServerLike) => {
    const [a, b] = [rank(x), rank(y)];
    const i = a.findIndex((n, k) => n !== b[k]);
    return i < 0 ? 0 : b[i] - a[i];
  };
  const to = remotes(state)
    .filter(v => (v.ice.length > 0 || v.root.some(isAgenda)) && !v.root.some(c => typeOf(c) === 'asset') && upgradeAllowedIn(state, card, v.id))
    .sort(better)[0];
  return to ? legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: to.id }) ?? null : null;
}

/**
 * assetPartner's ice case, the build pair only: ice the pick puts on a new remote while HQ holds an agenda or asset to
 * go behind it this turn (2 clicks; iceFallback lets exactly this ice stay in a new remote) and the Corp can also rez it
 * (icePaidAt, 8.5.11a: no ice there yet, so the same install cost) goes instead in front of a bare remote whose root
 * holds upgrades that want an agenda there and nothing else (upgradeForAgenda): the server the pair would build, with
 * those upgrades already in it. The one with the most of them. Null: no such remote, or not a paid build pair.
 */
function iceForUpgrades(state: GameState, card: CardInstance): GameAction | null {
  const root = state.corp.hq.some(c => c.instanceId !== card.instanceId && (typeOf(c) === 'agenda' || typeOf(c) === 'asset'));
  if (!root || state.corp.clicks < 2 || !icePaidAt(state, card, 0, rezMoney(state).keep)) return null;
  const wanted = (v: ServerLike) => v.root.filter(c => upgradeForAgenda(state, c)).length;
  const to = remotes(state)
    .filter(v => v.ice.length === 0 && v.root.length > 0 && v.root.every(c => typeOf(c) === 'upgrade') && wanted(v) > 0)
    .sort((x, y) => wanted(y) - wanted(x))[0];
  return to ? legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: to.id }) ?? null : null;
}

/**
 * Central ice before remote ice (Jeff's rule: not icing remotes while HQ and R&D are bare). When the Corp's own
 * pick installs ice from HQ onto a remote or a new remote (the callers skip a held counted line's own steps), and HQ or
 * R&D has no ice that can stop a Runner (coverOf: an ice no money can rez there is none), the ice goes to that central
 * instead, when the Corp can still pay the ice's rez. Both bare: the one with more points at stake for one access
 * (HQ: its agendas' pointGain over the cards left in HQ, the Corp's own hand, 10.2.2a; R&D: the deck list's agendas not
 * yet seen over R&D's cards, times their average pointGain (rezModel rdAgendaOdds, the Corp's one R&D pool), never
 * R&D's order). At most once per central, as the central then has ice. A pure redirect (5.2.6: the same install action, one
 * click): no veto, no extra install. Null: no change.
 */
export function centralIce(state: GameState, pick: GameAction): GameAction | null {
  if (pick.type !== 'INSTALL_CARD' || !isCorpMain(state)) return null;
  const a = pick as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  const card = state.corp.hq.find(c => c.instanceId === a.cardInstanceId);
  if (!card || typeOf(card) !== 'ice') return null;
  if (!a.asNewRemote && !state.corp.servers[a.targetServerId ?? '']?.isRemote) return null;
  // The Corp can pay the ice's rez and still keep rez money's keep (the money its staked servers' holding rezzes need)
  if (state.corp.credits - rezCostOf(state, card) < rezMoney(state).keep) return null;
  const bare = (['hq', 'rd'] as const).filter(id => coverOf(state, id) === 0);
  if (!bare.length) return null;
  const stake = centralStake(state, card.instanceId);
  const to = bare.sort((x, y) => stake[y] - stake[x])[0];
  return legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: to }) ?? null;
}
