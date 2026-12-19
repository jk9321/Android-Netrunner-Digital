import { CardInstance, GameAction, GameState, cardDef, isLegalAction, rezCostOf } from '../../core';
import { builtBoard } from '../boards';
import { HeldLine, finishTurnStep, installedAgendas, isCorpMain, legalShape, lineHolds, sameAction, scoreInTwo, scoringRemote, uniqueByCode } from './lines';
import { nextTurnCredits, runnerTurnIncome } from '../nextTurnMoney';
import { noneFound, onePool } from '../hiddenPool';
import { memo } from '../valueModel';
import { ScoreLine, keepsScore } from '../winNow';
import { plan, runnerFrame } from '../pricing';
import { note, tally } from '../diagnostics';
import { withIceInstalled } from '../board';
import { entriesUpTo, serverHold } from './hold';
import { corpCreditsOnRunnerTurn, lineKeep, rezMoney } from './rezMoney';
import { centralStake, stake } from './pools';
import { freeRezTargets } from '../freeRez';
import { BLOCK, rezzableAside } from '../runs';
import { iceFitsRig, iceNeedNow } from '../iceFit';

/**
 * Owner: where a card goes (registry row "placement").
 *
 * The counted two-turn line (scoreInTwoPick, Q5 in corp/core.ts) and the placement rules.
 * The order (corp/candidates.ts) offers every legal install and ranks where it goes by its sections; only a counted
 * line places an order candidate (countedPlace, step 0-1 below). The rules 2 to 5 (`place`) now give only the servers
 * the price of an ice in R&D reads (offeredIceServers, handValues.ts placedIce).
 * `place(state, card, ctx)[0]` is where the Corp's install of `card` goes when `ctx.from` is proposed:
 *   0. a counted score this turn (scoreNowPlan): the pick stands while it keeps the score (keepsScore), else the score's
 *      line takes the click;
 *   1. a counted line (scoreInTwoPick): a score line's step that installs this card places it where the line goes; a held agenda line, or a line step with another card, leaves the click
 *      to the line (no rewrite: today's rewriters are skipped while a line holds);
 *   2. central ice (centralIce): ice for a remote goes to a central with no ice first;
 *   3. asset partner (assetPartner): an asset or upgrade for a new remote goes to an iced remote with an open root,
 *      never the scoring remote reserved for an agenda (reservedForAgenda, inside assetPartner);
 *   4. ice no rule placed and that changes no count where it stands: the fallback;
 *   5. otherwise the proposal stands ('pick').
 * Rules: one agenda or asset in a remote's root (3.3.1), any number of upgrades (3.6.2); a root card may replace one
 * already there by trashing it (8.5.6a); ice costs 1 credit per ice already protecting the server (8.5.11a). The rules
 * see the Corp's own HQ and the public board only (10.2.2a).
 */

const typeOf = (c: CardInstance | undefined) => (c ? cardDef(c).type_code : undefined);
const isAgenda = (c: CardInstance | undefined) => typeOf(c) === 'agenda';
const remotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote);
/** The ice on a server that can stop a Runner: rezzed, or one the Corp can rez on this board money aside (runs.ts rezzableAside). */
export const coverOf = (s: GameState, id: string): number => s.corp.servers[id].ice.filter(c => c.isRezzed || rezzableAside(s, c)).length;
const serverOf = (s: GameState, id: string): string | undefined =>
  Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id))?.id;
type ServerLike = GameState['corp']['servers'][string];


export type PlacementReason = 'pick' | 'fallback' | 'scoreLine' | 'centralIce' | 'assetPartner';

export interface Placement {
  /** A server id, or 'new' for a new remote. */
  server: string;
  /** Cards trashed first from the server (rule 8.5.6a; the ranking's withDeadIceTrashed). */
  trash?: string[];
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
  const counted = countedPlace(state, card, ctx);
  if (counted) return counted;
  const r = placeRules(state, card, ctx.from as Install);
  return [placementOf(r.action, r.reason)];
}

/**
 * Steps 0 and 1 of place: where a counted score or line puts the install `ctx.from` of `card` (the order's candidates,
 * corp/candidates.ts placedInstalls). Empty: not offered (not an install of `card` from HQ, a counted line takes this
 * click with another step, or place's veto, B2). Null: no counted line, the proposal stands.
 */
export function countedPlace(state: GameState, card: CardInstance, ctx: PlaceContext): Placement[] | null {
  const from = ctx.from;
  if (!isInstall(from) || from.cardInstanceId !== card.instanceId || !state.corp.hq.some(c => c.instanceId === card.instanceId)) return [];
  if (ctx.scoreNow) return keepsScore(state, from, ctx.scoreNow) ? [placementOf(from, 'pick')] : [];
  // 1. The counted line (scoreInTwoPick changes the held line it is given: a copy)
  const held = ctx.held ? structuredClone(ctx.held) : null;
  // B2: place vetoes a pick that breaks the line's hold (Q5's veto, no switch)
  const two = scoreInTwoPick(state, from, held, true);
  const line = two.held && two.held.game === state.id ? two.held : null;
  if (two.action !== from) {
    // A counted line whose step installs this card: a two-turn score line (its ice in front of the agenda, or the
    // agenda itself)
    if (isInstall(two.action) && two.action.cardInstanceId === card.instanceId) return [placementOf(two.action, 'scoreLine')];
    return [];
  }
  if (line) return [placementOf(from, 'pick')];
  return null;
}

/** Rules 2 to 5 of place, for an install no counted line takes: the install that results, and the rule that chose it. */
function placeRules(state: GameState, card: CardInstance, from: Install): { action: Install; reason: PlacementReason } {
  // 2-3. Central ice, then the asset partner
  const central = centralIce(state, from);
  if (central && isInstall(central)) return { action: central, reason: 'centralIce' };
  const partner = assetPartner(state, from);
  if (partner && isInstall(partner)) return { action: partner, reason: 'assetPartner' };
  // 4. Ice no rule placed and that changes no count where it stands: spec 1.8 ice rule 3 (C1), the fallback
  if (typeOf(card) === 'ice') {
    const fallback = iceFallback(state, card, from);
    if (fallback) return { action: fallback, reason: 'fallback' };
  }
  // 5. The pick
  return { action: from, reason: 'pick' };
}

/**
 * The hold count of `server` on the Runner's next turn with the Corp's money then (corpCreditsOnRunnerTurn: credits and
 * the clicks left after the move judged, less `cost`, what that move pays now). `board`: the board the count walks, the
 * move's after-board where the move is made; `state`: the board before it, whose clicks the money counts. The one money
 * read of every runner-turn hold count of a move (iceCount, scoringShort, the candidates' ice and agenda lines), so they
 * agree on one board.
 */
export function runnerTurnHold(state: GameState, server: string, cost = 0, board: GameState = state) {
  return serverHold(board, server, { when: 'runnerTurn', corpCredits: corpCreditsOnRunnerTurn(state, cost) });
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
  const was = runnerTurnHold(state, server);
  const now = runnerTurnHold(state, server, state.corp.credits - after.corp.credits, after);
  // `now` walked no further than was.entries runs: the comparison needs no proof that one run more fails
  const improves = (now.holds && !was.holds) || (!now.holds && entriesUpTo(now, was.entries) < was.entries);
  return { server, loss, scoring, was, now, improves, staked: improves && (loss > 0 || scoring) };
}

/**
 * Whether the Corp can install `card` (ice) behind `install` ice already there (1 credit each, rule 8.5.11a) and still rez
 * it within keep when the Runner next runs (corpCreditsOnRunnerTurn: the clicks left after the install as credits, rule
 * 6.9.2b: the rez waits for the approach): the one paid test (the order's sections and the fallback below). Ice a free
 * rez coming this turn pays for (freeRezTargets, the costliest unrezzed ice per pending free rez; Send a Message, rules
 * 1.16.5c) costs 0 to rez.
 */
export function icePaidAt(state: GameState, card: CardInstance, install: number, keep: number): boolean {
  const rez = freeRezTargets(state, card).has(card.instanceId) ? 0 : rezCostOf(state, card);
  return corpCreditsOnRunnerTurn(state, install) - rez >= keep;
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

/** The install action a placement stands for, for comparing with a played move. */
export function placementAction(card: CardInstance, p: Placement): { cardInstanceId: string; server: string } {
  return { cardInstanceId: card.instanceId, server: p.server };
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
  // The advances, then the placer: its counters are not advances, so the test reads them off once played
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
 * aside, B2). A later turn advances and scores the agenda (1.17.3a-c, 1.18.1,
 * 5.2.6f); the hold is judged by capability against the Runner's credits plus its clicks' (holdCost; 3.4.3a, 6.9.2b-c).
 */
export function scoreInTwoPick(state: GameState, pick: GameAction, held: HeldLine | null, veto = false): { action: GameAction; held: HeldLine | null } {
  const r = twoTurn(state, pick, held, veto);
  return { action: r.action ?? pick, held: r.held };
}

/**
 * Q5 before the look-ahead: the step a held or newly found two-turn score line
 * plays now, or null when the line (if any) has only spare clicks left or no line exists. Called on a copy of the held line: corp/core.ts then
 * plays the step through scoreInTwoPick, which keeps the line.
 */
export function lineStep(state: GameState, held: HeldLine | null): GameAction | null {
  return twoTurn(state, null, held).action;
}

/** scoreInTwoPick's body; with no pick (lineStep), the spare clicks return null. */
function twoTurn(state: GameState, pick: GameAction | null, held: HeldLine | null, veto = false): { action: GameAction | null; held: HeldLine | null } {
  const quiet = !pick;
  const say = (a: 'scoreInTwo', b: 'dropped' | 'begun' | 'steps' | 'finished' | 'placerBegun' | 'placerPlayed') => void (quiet || tally(a, b));
  if (!plan().scoreInTwo || !isCorpMain(state) || state.corp.clicks <= 0) return { action: pick, held: held && held.game === state.id ? held : null };
  let h = held && held.game === state.id && held.turn <= state.turnNumber ? held : null;
  if (h && h.turn < state.turnNumber) {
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
  if (h && h.turn === state.turnNumber && !state.corp.hq.some(c => c.instanceId === h!.line.agendaId) && !lineHolds(state, h.line.agendaId)) {
    say('scoreInTwo', 'dropped');
    h = null;
  }
  if (!h) {
    const line = scoreInTwo(state);
    if (!line) return { action: pick, held: null };
    const card = installedAgendas(state).find(a => a.card.instanceId === line.agendaId)?.card;
    h = { game: state.id, turn: state.turnNumber, line, server: line.server === 'new remote' ? null : line.server, counters: card?.advancementCounters ?? 0 };
    if (!quiet) {
      say('scoreInTwo', 'begun');
      if (line.placer) say('scoreInTwo', 'placerBegun');
      note(d => d.scoreInTwoLines.push({ turn: state.turnNumber, agendaId: line.agendaId, form: line.form }));
    }
  }
  const step = startTurnStep(state, h);
  if (step === 'drop') {
    say('scoreInTwo', 'dropped');
    return { action: pick, held: null };
  }
  if (step) {
    if (pick && !sameAction(pick, step as unknown as Record<string, unknown>)) say('scoreInTwo', 'steps');
    // The placer's step: the line records it as played (startTurnStep then reads its counters off the advances)
    const placer = h.line.placer;
    if (placer && step.type === placer.type && (step as { cardInstanceId?: string }).cardInstanceId === placer.id) {
      h = { ...h, placed: true };
      say('scoreInTwo', 'placerPlayed');
    }
    return { action: step, held: h };
  }
  // The spare clicks: the Corp's pick, as picked. At place (`veto`, B2): a credit when the pick breaks the line's hold
  if (!pick || !veto || lineHolds(isLegalAction(state, pick) ? builtBoard(state, pick) : state, h.line.agendaId)) return { action: pick, held: h };
  return { action: legalShape(state, { type: 'GAIN_CREDIT' }) ?? pick, held: h };
}

/**
 * The scoring remote's form in the Corp's own frames: a remote whose root holds an asset counts too (board.ts
 * scoringRemote `assets`, F273), after an open root with as much ice, since the next agenda goes there by trashing the asset
 * (rule 8.5.6a): a remote prepared with a placeholder asset is the scoring remote. The Runner's frames read an asset root
 * as closed, as the frozen Runner does (pricing.ts runnerFrame).
 */
export const corpAssetRoots = (): boolean => !runnerFrame();

/**
 * The scoring remote when it does not hold by the count (serverHold against the Runner's budget with what the Corp ends
 * the turn on, less lineKeep (rezMoney.ts) for its agendas with the scoring remote itself left out of the pools: its own
 * holding rez is the question asked here, so it is not also kept; AI-SCORING-SHORT-DOUBLE-COUNT); null
 * when it holds or there is none. The double count is removed, the count is not exact: the Runner's clicks and credits
 * shared between this remote and the other staked servers are not one joint question here. Readers:
 * the order's scoring-remote section (corp/candidates.ts iceMove) and iceCount (the scoring remote's
 * `scoring` flag, read by the fallback).
 */
export function scoringShort(state: GameState): ServerLike | null {
  const scoring = scoringRemote(state, corpAssetRoots());
  if (!scoring) return null;
  const agendas = state.corp.hq.filter(isAgenda);
  const floor = lineKeep(state, agendas, scoring.id);
  return runnerTurnHold(state, scoring.id, floor).holds ? null : scoring;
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
  const scoring = agendas.length ? scoringRemote(state, corpAssetRoots()) : null;
  if (!scoring) return scoring;
  return holdsBy(state, scoring, uniqueByCode(state.corp.hq.filter(c => typeOf(c) === 'ice')), goalHorizon(state, agendas), 0) ? scoring : null;
}

/**
 * The line's money on its next turn with no rez spent and no click on the agenda yet (the most a line could have): what
 * the Corp ends this turn on, its known income and next turn's clicks as credits (5.2.6a), less lineKeep for `agendas`.
 */
const goalHorizon = (state: GameState, agendas: CardInstance[]) => nextTurnCredits(state, corpCreditsOnRunnerTurn(state), 0, 0) - lineKeep(state, agendas);

/**
 * The goal walk (reservedForAgenda's, shared with gameplanGoal): does `server` (null: a new remote, withIceInstalled's
 * 'remote-placed') hold on the Runner's turn with `horizon` to rez, by the money alone, else with one of `ices` installed
 * outermost (1 credit per ice already there, 8.5.11a)? `grow`: credits the Runner earns more while the Corp waits; the
 * single run's margin must beat them (hold margin = need - budget; 0: the count's own verdict). The money ('money') or
 * the first ice that makes it hold; null when none does.
 */
function holdsBy(state: GameState, server: ServerLike | null, ices: CardInstance[], horizon: number, grow: number): 'money' | CardInstance | null {
  const held = (board: GameState, id: string, credits: number) => {
    const h = serverHold(board, id, { when: 'runnerTurn', corpCredits: credits });
    return h.holds && (grow <= 0 || h.margin > grow);
  };
  if (server && held(state, server.id, horizon)) return 'money';
  for (const ice of ices) if (held(withIceInstalled(state, ice, server), server?.id ?? 'remote-placed', horizon - (server?.ice.length ?? 0))) return ice;
  return null;
}

/** The goal of the Corp's gameplan on a board (gameplanGoal). */
export interface GameplanGoal {
  /** 'met': the scoring remote holds now (scoringShort null); 'reach': it can by the agenda's turn; 'out': out of reach. */
  kind: 'met' | 'reach' | 'out';
  /** The scoring remote (null: none yet; the gap step builds a new one). */
  scoring: ServerLike | null;
  /** 'reach' by an ice in HQ: that ice (the gap step installs it on the scoring remote). */
  ice: CardInstance | null;
  /** 'reach' by draws: the clicks to draw this turn (0: next turn's mandatory draw is enough, 5.6.1e). */
  draws: number;
}

/**
 * The goal of the Corp's gameplan (goal-plan.md, Jeff 12-18 "longer range goals that it works towards one turn at a time
 * without look ahead"): while an agenda waits in HQ, a scoring remote that holds on the Runner's turn the agenda would sit
 * there, with the money to rez its ice (the hold owner, serverHold, at goalHorizon's rez money). Asked on boards with an
 * agenda in HQ; null without one.
 *  - met: the scoring remote holds now (scoringShort null), so an agenda goes in this turn.
 *  - reach: it holds by next turn, against the Runner's budget grown by one turn of its earning (runnerTurnIncome: the
 *    Runner grows while the Corp waits), by next turn's money alone or with one ice from HQ (holdsBy, the walk
 *    reservedForAgenda asks); or, EXPECTED, not certain, with an ice the Corp is more likely than not to draw by then:
 *    the R&D ice that would hold, from its own R&D pool (hiddenPool onePool 'corp': the multiset, never the order,
 *    10.2.2a), among the cards it sees by its next turn: next turn's mandatory draw (5.6.1e) and `draws` clicks drawn
 *    this turn, each a credit not taken (5.2.6a), so the horizon falls by one a draw. One half is "more likely than not".
 *  - out: neither; the agenda is played as a contest (candidates.ts agendaMove).
 * Kept per board (memo).
 */
export function gameplanGoal(state: GameState): GameplanGoal | null {
  const agendas = state.corp.hq.filter(isAgenda);
  if (!agendas.length) return null;
  return memo(state, 'gameplanGoal', () => {
    const scoring = scoringRemote(state, corpAssetRoots());
    if (scoring && !scoringShort(state)) return { kind: 'met', scoring, ice: null, draws: 0 } as GameplanGoal;
    const horizon = goalHorizon(state, agendas);
    const grow = runnerTurnIncome(state);
    const by = holdsBy(state, scoring, uniqueByCode(state.corp.hq.filter(c => typeOf(c) === 'ice')), horizon, grow);
    if (by) return { kind: 'reach', scoring, ice: by === 'money' ? null : by, draws: 0 } as GameplanGoal;
    // The draws: the R&D ice codes (one card each carries its code; the pool is a multiset) that would hold at the horizon
    const rd = onePool(state, 'corp').codes;
    const carriers = uniqueByCode(state.corp.rd.filter(c => typeOf(c) === 'ice'));
    const room = Math.max(0, Math.min(state.corp.clicks, state.corp.handSizeLimit - state.corp.hq.length, rd.length - 1));
    for (let draws = 0; draws <= room; draws++) {
      const holding = new Set(carriers.filter(c => holdsBy(state, scoring, [c], horizon - draws, grow)).map(c => c.cardCode));
      const marked = rd.filter(code => holding.has(code)).length;
      if (marked && 1 - noneFound(rd.length, marked, Math.min(rd.length, draws + 1)) >= 0.5) return { kind: 'reach', scoring, ice: null, draws } as GameplanGoal;
    }
    return { kind: 'out', scoring, ice: null, draws: 0 } as GameplanGoal;
  });
}

/**
 * The gap step (goal-plan.md "each turn"): while the goal can be reached and is not met (gameplanGoal 'reach'), the step
 * that closes the gap, decided by this rule and not by the look-ahead: the HQ ice that makes the scoring remote hold,
 * installed on it (a new remote when there is none), or a draw while the goal waits on an ice the Corp is likely to draw
 * this turn. Next turn's money alone, or the mandatory draw alone, asks no step. Asked after the two-turn line's step
 * (core.ts, Q5) and before the money step and the look-ahead; one of `legal` or null. Counted ('goal' tallies): the goal's
 * kind on each counted board asked, and each step played.
 */
export function goalStep(state: GameState, legal: GameAction[]): GameAction | null {
  if (!isCorpMain(state) || state.corp.clicks <= 0) return null;
  const goal = gameplanGoal(state);
  if (!goal) return null;
  tally('goal', goal.kind);
  if (goal.kind !== 'reach') return null;
  if (goal.ice) {
    const id = goal.ice.instanceId;
    const step = legal.find(a => sameAction(a, goal.scoring ? { type: 'INSTALL_CARD', cardInstanceId: id, targetServerId: goal.scoring.id } : { type: 'INSTALL_CARD', cardInstanceId: id, asNewRemote: true }));
    if (step) tally('goal', 'gapIce');
    return step ?? null;
  }
  const draw = goal.draws > 0 ? legal.find(a => a.type === 'DRAW_CARD') : undefined;
  if (draw) tally('goal', 'gapDraw');
  return draw ?? null;
}

/**
 * Asset partner (else the Corp puts assets into new bare remotes beside an iced remote with an empty root, and the
 * Runner trashes them): the Corp's own pick installs an asset or an upgrade on a new remote, and a
 * remote with ice and no agenda or asset in its root waits (one agenda or asset per root, 3.3.1; any number of upgrades,
 * 3.6.2); then the card goes there instead, the one with the most ice. Never the scoring remote while it is reserved
 * for an agenda (waitingRemotes). A pure redirect: no click or credit more (installing in a remote costs nothing for a
 * root card, 8.5.11a counts ice only). Null: no change.
 */
export function assetPartner(state: GameState, pick: GameAction): GameAction | null {
  if (!isCorpMain(state) || pick.type !== 'INSTALL_CARD' || !(pick as { asNewRemote?: boolean }).asNewRemote) return null;
  const card = state.corp.hq.find(c => c.instanceId === pick.cardInstanceId);
  if (!card || (typeOf(card) !== 'asset' && typeOf(card) !== 'upgrade')) return null;
  const waiting = waitingRemotes(state, reservedForAgenda(state)).sort((x, y) => y.ice.length - x.ice.length)[0];
  const move = waiting ? legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: waiting.id }) : undefined;
  return move ?? null;
}

/**
 * Remotes waiting for an asset (assetPartner): ice in front, no agenda or asset in the root
 * (one per root, 3.3.1), not the scoring remote while it is reserved for an agenda (reservedForAgenda: a counted line
 * could use it; upgrades there do not reserve it beyond that). In server order.
 */
function waitingRemotes(state: GameState, reserved: ServerLike | null | undefined): ServerLike[] {
  return remotes(state).filter(v => v.ice.length > 0 && !v.root.some(c => isAgenda(c) || typeOf(c) === 'asset') && v.id !== reserved?.id);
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
  // The Corp can pay the ice's rez when the Runner next runs and still keep rez money's keep (the money its staked
  // servers' holding rezzes need): the one paid test
  if (!icePaidAt(state, card, 0, rezMoney(state).keep)) return null;
  const bare = (['hq', 'rd'] as const).filter(id => coverOf(state, id) === 0);
  if (!bare.length) return null;
  const stake = centralStake(state, card.instanceId);
  const to = bare.sort((x, y) => stake[y] - stake[x])[0];
  return legalShape(state, { type: 'INSTALL_CARD', cardInstanceId: card.instanceId, targetServerId: to }) ?? null;
}

/** The Corp's gameplan step on a board (planStep): what kind of move the turn makes, and the remote it builds or scores in. */
export type PlanStep =
  | { kind: 'centrals'; bare: string[]; assets: string[] }
  | { kind: 'build'; target: string | null; bare: string[]; assets: string[] }
  | { kind: 'score'; target: string }
  | { kind: 'cover'; assets: string[] }
  | null;

/**
 * Credits the Runner needs on its next turn (4 clicks, 1.6.2) to get past every ice on a server, all read as rezzed
 * (asRezzed, iceCreditNeed); BLOCK when one can't be got past. Jeff's lock test reads it (remoteLocked).
 */
export function breakIn(state: GameState, serverId: string): number {
  const sv = state.corp.servers[serverId];
  if (!sv) return BLOCK;
  return sv.ice.reduce((sum, ice) => sum + iceNeedNow(state, ice), 0);
}

/**
 * Jeff's locked remote (12-19, the window count's measure): the Runner can't afford to break in next turn, its credits
 * now plus one turn of clicking for credits (3) short of breakIn, and the Corp can pay every rez on it now.
 */
export function remoteLocked(state: GameState, serverId: string): boolean {
  const sv = state.corp.servers[serverId];
  if (!sv?.ice.length) return false;
  const rez = sv.ice.reduce((sum, ice) => sum + (ice.isRezzed ? 0 : rezCostOf(state, ice)), 0);
  return rez <= state.corp.credits && breakIn(state, serverId) > state.runner.credits + 3;
}

/**
 * The rez money the gameplan keeps (Jeff 12-19, solvency): the rez of the unrezzed ice on the plan's remote (the one owner, scoringRemote),
 * which a squeeze rez elsewhere never spends (corp/rez.ts countedRez R6); `except` is left out (the ice being rezzed).
 */
export function planRezMoney(state: GameState, except?: string): number {
  const target = (scoringRemote(state)?.id ?? null);
  const ice = target ? state.corp.servers[target].ice : [];
  return ice.reduce((sum, c) => sum + (c.isRezzed || c.instanceId === except ? 0 : rezCostOf(state, c)), 0);
}

/**
 * The Corp's gameplan step (Jeff's way to play the Corp, 12-19): the plan says what kind of move the click makes and
 * the look-ahead picks only among the moves of that kind (stepMoves).
 *  - centrals: HQ or R&D has no ice that stops a Runner (coverOf) and an ice waits in HQ: ice goes on a bare central.
 *  - build: the plan's remote (the one owner, scoringRemote) is not locked (remoteLocked), with or without an agenda to score yet (Jeff
 *    builds it before the agendas come): ice goes on it (a new remote while there is none, after any bare central) while the Corp keeps the
 *    rez money of the ice already there plus 3 (stepMoves); an agenda goes nowhere but that remote.
 *  - score: the plan's remote is locked: an agenda goes into it, then it is advanced and scored.
 *  - cover (lessons A1): no other step, and an asset remote the Runner can afford to trash has no ice: an ice goes only
 *    on it, the cheapest in HQ (after the bare centrals in centrals; never ahead of the scoring remote in build).
 * None: the remote is locked with no agenda to score and no bare central, or three or more agendas wait in HQ
 * (flooded: the agendas are played as a contest, candidates.ts agendaMove).
 */
export function planStep(state: GameState): PlanStep {
  if (!isCorpMain(state)) return null;
  const ice = state.corp.hq.some(c => typeOf(c) === 'ice');
  const bare = ice ? ['hq', 'rd'].filter(id => coverOf(state, id) === 0) : [];
  const held = state.corp.hq.filter(isAgenda).length;
  const target = (scoringRemote(state)?.id ?? null);
  const placed = !!target && state.corp.servers[target].root.some(isAgenda);
  const locked = !!target && remoteLocked(state, target);
  // Built (lessons S4): locked, or two ice on it and no ice in HQ that fits the rig, so more ice would only stack what the
  // Runner already breaks; the agendas go in rather than wait for ice that isn't there
  const built = locked || (!!target && state.corp.servers[target].ice.length >= 2 && !fitIce(state));
  // Jeff's asset cover (lessons A1): an asset remote with no ice gets one cheap ice ("something in front to discourage a
  // free trashing"), once the centrals and the scoring remote have theirs; an asset the Runner can't afford to trash stays
  // bare. No cap on asset remotes (Jeff 12-19: some decks go wide)
  const trashable = (v: { root: CardInstance[] }) => v.root.some(c => typeOf(c) === 'asset' && (cardDef(c).trash_cost ?? 0) <= state.runner.credits);
  const assets = ice ? remotes(state).filter(v => !v.ice.length && trashable(v)).map(v => v.id) : [];
  if ((held || placed) && held < 3 && built) return { kind: 'score', target: target! };
  if (held < 3 && !built) return { kind: 'build', target, bare, assets };
  return bare.length ? { kind: 'centrals', bare, assets } : assets.length ? { kind: 'cover', assets } : null;
}

/** The Runner's budget for the lock (Jeff's measure): its credits plus one turn of clicking for credits. */
const lockBudget = (state: GameState) => state.runner.credits + 3;

/** Whether an ice in HQ fits the Runner's rig (iceFitsRig at the lock budget). */
function fitIce(state: GameState): boolean {
  return state.corp.hq.some(c => typeOf(c) === 'ice' && iceFitsRig(state, c, lockBudget(state)));
}

/** The ice in HQ with the lowest rez cost (lessons A1: an asset is covered by a cheap ice, not the best one). */
function cheapestIce(state: GameState): number {
  return Math.min(...state.corp.hq.filter(c => typeOf(c) === 'ice').map(c => rezCostOf(state, c)));
}

/**
 * The moves of the plan's step (planStep) among `ranked`, in its order; all of `ranked` when no step applies or none of
 * its moves is offered. Ice: only on a bare central while there is one, else (build) only on the plan's remote. build
 * also cuts every agenda install but into the plan's remote, and every other install into it. score: an agenda install into the
 * plan's remote while one is offered (its advances and scores beside it), else every move.
 */
export function stepMoves<T extends { action: GameAction }>(state: GameState, ranked: T[], step: PlanStep = planStep(state)): T[] {
  if (!step) return ranked;
  const cardOf = (a: GameAction) => {
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    return id ? state.corp.hq.find(c => c.instanceId === id) : undefined;
  };
  const where = (a: GameAction) => ((a as { asNewRemote?: boolean }).asNewRemote ? null : ((a as { targetServerId?: string }).targetServerId ?? null));
  const aim = step.kind === 'centrals' || step.kind === 'cover' ? undefined : step.target;
  // Solvency (Jeff 12-19): an ice install on the plan's remote leaves the rez money of the ice already on it, plus 3
  const solvent = (id: string | null) => {
    const sv = id ? state.corp.servers[id] : undefined;
    const rez = (sv?.ice ?? []).reduce((sum, ice) => sum + (ice.isRezzed ? 0 : rezCostOf(state, ice)), 0);
    return state.corp.credits - (sv?.ice.length ?? 0) >= rez + 3;
  };
  // score with an agenda already in the plan's remote: every move but an install over it (8.5.6a would trash it)
  if (step.kind === 'score' && state.corp.servers[step.target]?.root.some(isAgenda)) {
    const left = ranked.filter(({ action: a }) => a.type !== 'INSTALL_CARD' || where(a) !== aim);
    return left.length ? left : ranked;
  }
  const kept = ranked.filter(({ action: a }) => {
    if (a.type !== 'INSTALL_CARD') return step.kind !== 'score' || a.type === 'ADVANCE_CARD' || a.type === 'SCORE_AGENDA';
    const card = cardOf(a);
    if (!card) return step.kind !== 'score';
    if (step.kind === 'score') return isAgenda(card) && where(a) === aim;
    if (typeOf(card) === 'ice') {
      // A bare central first, then the scoring remote (build); an uncovered asset remote takes a cheap ice after both
      const covers = step.assets.includes(where(a) ?? '') && rezCostOf(state, card) <= cheapestIce(state);
      if (step.kind !== 'cover' && step.bare.length) return step.bare.includes(where(a) ?? '');
      if (step.kind === 'cover') return covers;
      if (step.kind === 'centrals') return !step.assets.length || covers;
      // The plan's remote takes ice that fits the rig while HQ holds one (S4), and only such ice past its second
      if (where(a) !== aim || !solvent(aim)) return false;
      const fits = iceFitsRig(state, card, lockBudget(state));
      return fits || (!fitIce(state) && (aim === null || state.corp.servers[aim].ice.length < 2));
    }
    if (step.kind !== 'build') return true;
    // An agenda may go into the plan's remote (or a new one while there is none) before it holds: whether it is safer
    // there than in HQ is the look-ahead's to price (S3: requiring a full hold lost); other cards keep its root clear
    if (isAgenda(card)) return where(a) === aim;
    return aim === null || where(a) !== aim;
  });
  if (step.kind === 'score' && !kept.some(({ action: a }) => a.type === 'INSTALL_CARD')) return ranked;
  return kept.length ? kept : ranked;
}
