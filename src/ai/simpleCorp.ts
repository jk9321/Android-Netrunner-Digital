import {
  CardInstance,
  GameAction,
  GameState,
  ServerState,
  activePrompt,
  advancementRequirement,
  cardDef,
  getLegalActions,
  isLegalAction,
  rezCostOf,
  virusCountersInPlay,
  iceSubtypes,
  installedIcebreakers,
} from '../core';
import { breakerTypesNow } from './evaluate';
import { Agent } from './agent';
import { agentDecision } from './pricing';
import { inDecision } from './handValues';
import { answerPrompt, settled } from './prompts';
import { scoreNowPlan, winNowAction } from './winNow';
import { corpDecisionView, promptCardsInPlace } from './turnPlanner';
import { keptActions } from './corp/legal';
import { BLOCK, asRezzed, iceCreditNeed, isTrap, plannedSubroutines, runBudget, subroutineBlocks } from './runs';
import { CARD_PROFILES } from './cardProfiles';
// The Corp ports prompts.ts reads (rez money, run stands) are registered when the heuristic Corp loads
import './corpAI';

/**
 * Clean-sheet Corp (Jeff 12-19, Gemini's proposal): one readable gameplan, no valuation layer of its own.
 *
 *   Reflexes: win now, score now (winNow.ts), prompts (prompts.ts answerPrompt), trash a tagged Runner's resource.
 *   Then each click takes the first step that applies:
 *     1. Cover bare centrals (R&D first; HQ once it holds an agenda or from turn 2).
 *     2. Stay solvent: below the credit floor (the scoring remote's rez money + 3), make money.
 *     3. Score in a window: an agenda goes into the scoring remote when the Runner can't get in next turn (break-in above
 *        its credits + 3) and the ice can be rezzed; or anyway when agendas pile up in HQ (the anti-hoard valve).
 *     4. Build the one scoring remote to 2 ice (3 while it is not locked).
 *     5. Engine: econ assets, upgrades, other operations that do something, central ice, draw, click for a credit.
 *   Rez: centrals when the ice stops the run or taxes at least half its rez cost; the agenda's server whenever it helps;
 *   assets at the turn-start window.
 *
 * Every threshold is in SIMPLE (one place, named). Reads the deciding Corp's own view (rule 10.2.2a, corpDecisionView).
 */
export const SIMPLE = {
  /** Credits the Corp keeps above the scoring remote's rez money. */
  floorAbove: 3,
  /** The floor never goes below / above these. */
  floorMin: 6,
  floorMax: 10,
  /** Ice on the scoring remote before it counts as built; more while it is not locked. */
  remoteIce: 2,
  remoteIceOpen: 3,
  remoteIceMax: 4,
  /** A server is locked when its break-in is above the Runner's credits plus this (its next turn's clicks). */
  lockMargin: 3,
  /** Anti-hoard valve: agendas in HQ, Runner points, or cards left in R&D at which an agenda is jammed anyway. */
  jamHqAgendas: 3,
  jamRunnerPoints: 5,
  jamRdCards: 10,
  /** Jam only into a remote with at least this much ice. */
  jamIce: 2,
  /** Central ice rez: rez when it stops the run, or when the Runner pays at least this share of its rez cost. */
  taxShare: 0.5,
  /** Central ice is rezzed (every run after pays) while the money left stays within this of the floor. */
  rezBelowFloor: 2,
  /** Ice per central before the remote is built / after. */
  centralIce: 1,
  centralIceLate: 2,
  /** Draw when HQ holds fewer cards than this. */
  drawBelow: 2,
  /** Rich: credits this far above the floor. A rich Corp draws for agendas, rezzes central ice and ices deeper. */
  richAbove: 4,
  centralIceRich: 3,
  remoteIceRich: 5,
  /** Purge at this many virus counters in play. */
  purgeAt: 3,
  /** Free actions (no click) a decision point allows before it only takes clicks. */
  freeLimit: 6,
};

const typeOf = (c: CardInstance): string => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const isIce = (c: CardInstance) => typeOf(c) === 'ice';
const isAsset = (c: CardInstance) => typeOf(c) === 'asset';
const isUpgrade = (c: CardInstance) => typeOf(c) === 'upgrade';
const isCentral = (id: string) => id === 'hq' || id === 'rd' || id === 'archives';
const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);

/** The board the Runner's next turn starts from, for break-in costs: no run, `clicks` clicks. */
function runnerTurnBoard(s: GameState, clicks = 4): GameState {
  return { ...s, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...s.runner, clicks } };
}

/** Credits the Runner needs to get through `ice` as rezzed (BLOCK: it can't). */
function iceNeed(rb: GameState, ice: CardInstance): number {
  try {
    return iceCreditNeed(rb, asRezzed(rb, ice));
  } catch {
    return 0;
  }
}

/**
 * Credits the Runner needs next turn for each ice on the server, as rezzed. Its clicks (3 after the run's) break one
 * bioroid at most: the ice where clicks save the most is read with them, every other with credits only.
 */
function serverNeeds(s: GameState, ice: CardInstance[]): number[] {
  const withClicks = runnerTurnBoard(s, 3);
  const noClicks = runnerTurnBoard(s, 0);
  const n0 = ice.map(c => iceNeed(noClicks, c));
  const n3 = ice.map(c => iceNeed(withClicks, c));
  let best = -1;
  let gap = 0;
  for (let i = 0; i < ice.length; i++) {
    const g = n0[i] === BLOCK ? (n3[i] === BLOCK ? 0 : Infinity) : n0[i] - n3[i];
    if (g > gap) {
      gap = g;
      best = i;
    }
  }
  return n0.map((n, i) => (i === best ? n3[i] : n));
}

/** Credits the Runner needs next turn to get through every ice on the server, all read as rezzed. */
export function breakIn(s: GameState, server: ServerState, extra?: CardInstance): number {
  let sum = 0;
  for (const n of serverNeeds(s, extra ? [...server.ice, extra] : server.ice)) {
    if (n === BLOCK) return BLOCK;
    sum += n;
  }
  return sum;
}

/** Credits to rez the unrezzed ice on a server. */
function rezMoney(s: GameState, server: ServerState | undefined): number {
  if (!server) return 0;
  return server.ice.filter(c => !c.isRezzed).reduce((n, c) => n + safeRezCost(s, c), 0);
}

function safeRezCost(s: GameState, c: CardInstance): number {
  try {
    return rezCostOf(s, c);
  } catch {
    return cardDef(c).cost ?? 0;
  }
}

/** A remote that can take an agenda: no agenda or asset in its root. */
const openRemote = (v: ServerState) => v.root.every(c => isUpgrade(c));
/** The remote holding an installed (unscored) agenda, or an advanced card, if any. */
const agendaRemote = (s: GameState): ServerState | undefined => remotes(s).find(v => v.root.some(c => isAgenda(c)));

/** The one scoring remote: an open remote with the most ice (ties: the dearer break-in), or the agenda's remote. */
export function scoringRemote(s: GameState): ServerState | undefined {
  const held = agendaRemote(s);
  if (held) return held;
  const open = remotes(s).filter(openRemote);
  if (!open.length) return undefined;
  return open.reduce((best, v) => (v.ice.length > best.ice.length ? v : best));
}

/**
 * Credits the Corp must still spend rezzing ice on `server` so the Runner can't get in next turn (break-in above its
 * credits + 3): 0 when the rezzed ice already does it, Infinity when even all of it does not. The cheapest of: one
 * unrezzed ice it can't get past at all, or unrezzed ice taken by tax per credit until the break-in is past its budget.
 */
export function lockCost(s: GameState, server: ServerState | undefined): number {
  if (!server || !server.ice.length) return Infinity;
  const budget = s.runner.credits + SIMPLE.lockMargin;
  const needs = serverNeeds(s, server.ice);
  const items = server.ice.map((c, i) => ({ need: needs[i], rez: c.isRezzed ? 0 : safeRezCost(s, c) }));
  let need = 0;
  for (const it of items) if (it.rez === 0) need = it.need === BLOCK || need === BLOCK ? BLOCK : need + it.need;
  if (need === BLOCK || need > budget) return 0;
  const open = items.filter(it => it.rez > 0);
  const wall = Math.min(Infinity, ...open.filter(it => it.need === BLOCK).map(it => it.rez));
  let cost = 0;
  let greedy = Infinity;
  for (const it of open.filter(it => it.need !== BLOCK).sort((a, b) => b.need / b.rez - a.need / a.rez)) {
    if (it.need <= 0) continue;
    cost += it.rez;
    need += it.need;
    if (need > budget) {
      greedy = cost;
      break;
    }
  }
  return Math.min(wall, greedy);
}

/** Whether the Runner can't get into `server` next turn, with the ice the Corp can afford to rez. */
export function locked(s: GameState, server: ServerState, creditsAfter = s.corp.credits): boolean {
  return lockCost(s, server) <= creditsAfter;
}

/** Credits promised to the scoring remote: what locks it, or (when nothing can) its rez money. */
function remoteMoney(s: GameState, server: ServerState | undefined): number {
  const lock = lockCost(s, server);
  return Number.isFinite(lock) ? lock : rezMoney(s, server);
}

/** The credit floor: the scoring remote's lock money + 3, within [floorMin, floorMax]. */
export function creditFloor(s: GameState): number {
  const r = scoringRemote(s);
  return Math.min(SIMPLE.floorMax, Math.max(SIMPLE.floorMin, remoteMoney(s, r) + SIMPLE.floorAbove));
}

const sameAction = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

/** Ice install cost on a server (one per ice already there). */
const installCost = (server: ServerState | 'new') => (server === 'new' ? 0 : server.ice.length);

interface Ctx {
  state: GameState;
  view: GameState;
  legal: GameAction[];
  freeOk: boolean;
}

function find(ctx: Ctx, pred: (a: GameAction) => boolean): GameAction | undefined {
  return ctx.legal.find(pred);
}

function installTo(ctx: Ctx, card: CardInstance, server: ServerState | 'new'): GameAction | undefined {
  return find(ctx, a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && !a.faceUp && !a.trashFirst?.length && (server === 'new' ? !!a.asNewRemote : a.targetServerId === server.id));
}

/** Credits a played action nets once its prompts are answered (null: the engine refuses it). */
function netCredits(view: GameState, a: GameAction): { after: GameState; net: number } | null {
  const after = settled(view, a, 'simpleCorp');
  if (!after) return null;
  return { after, net: after.corp.credits - view.corp.credits };
}

/** Whether a played card or ability did something beyond spending itself: the Runner lost something, the Corp gained. */
function didSomething(before: GameState, after: GameState): boolean {
  if (after.winner === 'corp') return true;
  const r0 = before.runner,
    r1 = after.runner;
  const rig = (r: GameState['runner']) => r.rig.programs.length + r.rig.hardware.length + r.rig.resources.length;
  if (r1.grip.length < r0.grip.length || r1.tags > r0.tags || r1.credits < r0.credits || rig(r1) < rig(r0)) return true;
  if (after.corp.credits > before.corp.credits) return true;
  if (after.corp.score > before.corp.score) return true;
  // Counters placed on the Corp's own installed cards
  const tokens = (s: GameState) =>
    Object.values(s.corp.servers)
      .flatMap(v => [...v.ice, ...v.root])
      .reduce((n, c) => n + c.advancementCounters + Object.values(c.tokens ?? {}).reduce((m, x) => m + (x ?? 0), 0), 0);
  if (tokens(after) > tokens(before)) return true;
  const installed = (s: GameState) => Object.values(s.corp.servers).reduce((n, v) => n + v.ice.length + v.root.length, 0);
  if (installed(after) > installed(before)) return true;
  // Cards drawn or fetched into HQ (the played card itself left)
  if (after.corp.hq.length >= before.corp.hq.length) return true;
  return false;
}

/** The subtypes the Runner's installed icebreakers break now ('any' for an AI breaker). */
function rigTypes(s: GameState): Set<string> | 'any' {
  const out = new Set<string>();
  for (const c of installedIcebreakers(s)) {
    const t = breakerTypesNow(s, c);
    if (t === 'any') return 'any';
    for (const x of t ?? []) out.add(x);
  }
  return out;
}

/** Whether `ice` fits the rig: no installed breaker breaks it, or getting past it costs more than the Runner's budget. */
export function fits(s: GameState, ice: CardInstance): boolean {
  const rig = rigTypes(s);
  const covered = rig === 'any' || iceSubtypes(ice).some(t => rig.has(t));
  if (!covered) return true;
  const need = iceNeed(runnerTurnBoard(s, 0), ice);
  return need === BLOCK || need > s.runner.credits + SIMPLE.lockMargin;
}

/**
 * The ice in HQ the Corp should put on `server`. A remote: ice that fits the rig first, then the dearest break, a new
 * subtype breaking ties. A central (`cheapest`): light ice, a stop that costs little to rez.
 */
function bestIceFor(ctx: Ctx, server: ServerState | 'new', ice: CardInstance[], cheapest = false): { card: CardInstance; action: GameAction } | undefined {
  const s = ctx.view;
  const rb = runnerTurnBoard(s, 0);
  const have = new Set((server === 'new' ? [] : server.ice).flatMap(c => iceSubtypes(c)));
  let best: { card: CardInstance; action: GameAction; score: number } | undefined;
  for (const card of ice) {
    const action = installTo(ctx, card, server);
    if (!action) continue;
    const rez = safeRezCost(s, card);
    const need = iceNeed(rb, card);
    const fresh = iceSubtypes(card).some(k => !have.has(k)) ? 1 : 0;
    const fit = fits(s, card) ? 1 : 0;
    const dear = rez > s.corp.credits - installCost(server) ? 10 : 0;
    const score = cheapest ? -rez + (need === BLOCK ? 3 : Math.min(need, 3)) * 0.5 + fresh - dear : 30 * fit + (need === BLOCK ? 20 : Math.min(need, 19)) + 2 * fresh - dear;
    if (!best || score > best.score) best = { card, action, score };
  }
  return best;
}

/** Ice install cost on a server (one per ice already there). */

export class SimpleCorpAI implements Agent {
  readonly side = 'corp' as const;
  private freeKey = '';
  private freeCount = 0;

  chooseAction(state: GameState): GameAction {
    return agentDecision('corp', () => {
      const view = corpDecisionView(state);
      const action = inDecision(view, 'corp', () => this.decide(state, view));
      if (isLegalAction(state, action)) return this.played(state, action);
      // The view and the board disagree: decide again on the board itself
      const again = inDecision(state, 'corp', () => this.decide(state, state));
      return this.played(state, isLegalAction(state, again) ? again : fallback(state));
    });
  }

  private played(state: GameState, action: GameAction): GameAction {
    const key = `${state.turnNumber}|${state.corp.clicks}`;
    if (key !== this.freeKey) {
      this.freeKey = key;
      this.freeCount = 0;
    }
    if (action.type !== 'END_TURN' && action.type !== 'START_TURN') this.freeCount++;
    return action;
  }

  private decide(state: GameState, view: GameState): GameAction {
    if (activePrompt(state)) {
      const v = promptCardsInPlace(state, view) ? view : state;
      const score = scoreNowPlan(v);
      if (score) return score.first;
      return answerPrompt(v, 'corp');
    }
    const legal = keptActions(view, getLegalActions(state, 'corp'));
    if (!legal.length) return fallback(state);
    const key = `${state.turnNumber}|${state.corp.clicks}`;
    const freeOk = key !== this.freeKey || this.freeCount < SIMPLE.freeLimit;
    const ctx: Ctx = { state, view, legal, freeOk };
    if (view.turnStep?.kind === 'corp_turn_start') return turnStart(ctx);
    return mainStep(ctx);
  }

  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return agentDecision('corp', () => inDecision(state, 'corp', () => runRez(state, cards)));
  }
}

function fallback(state: GameState): GameAction {
  const legal = getLegalActions(state, 'corp');
  return legal.find(a => a.type === 'END_TURN') ?? legal.find(a => a.type === 'PASS') ?? legal.find(a => a.type === 'START_TURN') ?? legal[0];
}

/** The turn-start window (rule 5.6.1b): rez assets while the money keeps the agenda's ice rezzable, then begin. */
function turnStart(ctx: Ctx): GameAction {
  const s = ctx.view;
  if (ctx.freeOk) {
    const keep = Math.max(2, remoteMoney(s, agendaRemote(s)));
    const rezzes = ctx.legal.filter(a => a.type === 'REZ_CARD');
    for (const a of rezzes) {
      const card = findInstalled(s, (a as { cardInstanceId: string }).cardInstanceId);
      if (!card || !isAsset(card) || isTrap(card.cardCode)) continue;
      if (s.corp.credits - safeRezCost(s, card) >= keep) return a;
    }
  }
  return find(ctx, a => a.type === 'START_TURN') ?? fallback(ctx.state);
}

function findInstalled(s: GameState, id: string): CardInstance | undefined {
  for (const v of Object.values(s.corp.servers)) {
    const c = v.ice.find(x => x.instanceId === id) ?? v.root.find(x => x.instanceId === id);
    if (c) return c;
  }
  return undefined;
}

function mainStep(ctx: Ctx): GameAction {
  const s = ctx.view;
  const endTurn = find(ctx, a => a.type === 'END_TURN') ?? fallback(ctx.state);
  // Reflexes
  const win = winNowAction(s);
  if (win && isLegalAction(ctx.state, win)) return win;
  const score = scoreNowPlan(s);
  if (score && isLegalAction(ctx.state, score.first)) return score.first;
  const scoreNow = find(ctx, a => a.type === 'SCORE_AGENDA');
  if (scoreNow) return scoreNow;
  if (s.corp.clicks <= 0) return endTurn;

  const floor = creditFloor(s);
  const credits = s.corp.credits;
  const hq = s.corp.hq;
  const iceInHq = hq.filter(isIce);
  const agendasInHq = hq.filter(isAgenda);
  const remote = scoringRemote(s);
  const held = agendaRemote(s);
  const rd = s.corp.servers.rd,
    hqServer = s.corp.servers.hq;

  // An installed agenda: advance it while the money keeps the remote's lock money
  if (held) {
    const ag = held.root.find(isAgenda)!;
    const left = advancementRequirement(s, ag) - ag.advancementCounters;
    const adv = find(ctx, a => a.type === 'ADVANCE_CARD' && a.cardInstanceId === ag.instanceId);
    if (adv && left > 0 && credits - 1 >= remoteMoney(s, held)) return adv;
  }

  // Tagged Runner: trash its dearest resource while the money stays above 3
  if (s.runner.tags > 0 && credits - 2 >= 3) {
    const trash = ctx.legal
      .filter(a => a.type === 'TRASH_RESOURCE')
      .sort((a, b) => cost(s, (b as { cardInstanceId: string }).cardInstanceId) - cost(s, (a as { cardInstanceId: string }).cardInstanceId))[0];
    if (trash) return trash;
  }

  // 1. The opening: ice follows what is at stake. Agendas in HQ and no iced remote: the remote's first ice. Then light
  // ice on a bare R&D, and HQ's first ice only while it holds agendas no remote can take yet.
  if (iceInHq.length) {
    // Two or more agendas in hand: HQ is the stake, its first ice comes first
    if (agendasInHq.length >= 2 && hqServer.ice.length === 0) {
      const pick = bestIceFor(ctx, hqServer, iceInHq, true);
      if (pick) return pick.action;
    }
    if (agendasInHq.length && !(remote && remote.ice.length)) {
      const pick = bestIceFor(ctx, remote ?? 'new', iceInHq);
      if (pick && credits - installCost(remote ?? 'new') >= Math.min(safeRezCost(s, pick.card), SIMPLE.floorMax)) return pick.action;
    }
    if (rd.ice.length === 0) {
      const pick = bestIceFor(ctx, rd, iceInHq, true);
      if (pick) return pick.action;
    }
    const remoteReady = !!remote && locked(s, remote);
    if (hqServer.ice.length === 0 && (agendasInHq.length >= 2 || (agendasInHq.length && !remoteReady))) {
      const pick = bestIceFor(ctx, hqServer, iceInHq, true);
      if (pick) return pick.action;
    }
  }

  // Agendas in an open HQ (no ice, or the Runner's credits get it in): HQ ice of a subtype the rig doesn't break, up to 2
  if (iceInHq.length && agendasInHq.length && hqServer.ice.length < 2 && breakIn(s, hqServer) <= s.runner.credits && !(remote && locked(s, remote))) {
    const pick = bestIceFor(ctx, hqServer, iceInHq);
    if (pick && credits - installCost(hqServer) >= Math.min(safeRezCost(s, pick.card), SIMPLE.floorMax)) return pick.action;
  }

  // No ice in hand while it is needed (agendas wait in an open HQ, or the remote has fewer than 2 ice): dig for ice
  const hqOpen = !hqServer.ice.length || breakIn(s, hqServer) <= s.runner.credits;
  const needIce = (agendasInHq.length && hqOpen) || !remote || remote.ice.length < SIMPLE.remoteIce;
  if (!iceInHq.length && needIce && credits >= Math.min(floor, 3 + 2 * agendasInHq.length)) {
    const dig = find(ctx, a => a.type === 'DRAW_CARD');
    if (dig && s.corp.rd.length > SIMPLE.jamRdCards) return dig;
  }

  // 2. Stay solvent
  if (credits < floor) {
    const money = moneyAction(ctx);
    if (money) return money;
  }

  // 3. Score in a window: only an agenda it can finish by next turn
  if (agendasInHq.length && remote && openRemote(remote) && remote.ice.length) {
    const ready = agendasInHq.filter(a => advancementRequirement(s, a) <= s.corp.clicks - 1 + s.corp.maxClicks);
    const ag = [...ready].sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b) || (cardDef(b).agenda_points ?? 0) - (cardDef(a).agenda_points ?? 0))[0];
    const install = ag && installTo(ctx, ag, remote);
    if (install) {
      const isLocked = locked(s, remote);
      const runnerPts = s.runner.scoreArea.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
      const pressure = agendasInHq.length >= SIMPLE.jamHqAgendas || runnerPts >= SIMPLE.jamRunnerPoints || s.corp.rd.length <= SIMPLE.jamRdCards;
      const full = hq.length >= s.corp.handSizeLimit;
      // An open HQ holding 2+ agendas: a remote with one ice is the safer place
      const exposed = hqOpen && agendasInHq.length >= 2;
      const costsAll = (() => { const b = breakIn(s, remote); return b === BLOCK || b > s.runner.credits; })();
      const jam = ((pressure || full) && remote.ice.length >= SIMPLE.jamIce && credits >= Math.min(remoteMoney(s, remote), 4)) || (exposed && costsAll && credits >= remoteMoney(s, remote));
      if (isLocked || jam) return install;
    }
  }

  // 4. Build the scoring remote with ice that fits the rig (no breaker for it, or dearer than the Runner's budget);
  // a remote stops at 2 ice unless the next one fits
  if (iceInHq.length) {
    const where: ServerState | 'new' = remote ?? 'new';
    const have = where === 'new' ? 0 : where.ice.length;
    const pick = bestIceFor(ctx, where, iceInHq);
    const fitsIt = !!pick && fits(s, pick.card);
    const room = have < SIMPLE.remoteIce || (fitsIt && have < SIMPLE.remoteIceMax && !(where !== 'new' && locked(s, where)));
    if (pick && room && (fitsIt || have === 0) && credits - installCost(where) >= Math.min(safeRezCost(s, pick.card), SIMPLE.floorMax)) return pick.action;
  }

  // Purge a growing virus board
  if (virusCountersInPlay(s) >= SIMPLE.purgeAt && s.corp.clicks >= 3) {
    const purge = find(ctx, a => a.type === 'PURGE_VIRUS');
    if (purge) return purge;
  }

  // HQ holding agendas with no window to score them: a second ice on HQ
  if (iceInHq.length && agendasInHq.length >= 2 && hqServer.ice.length < 2 && !(remote && locked(s, remote))) {
    const pick = bestIceFor(ctx, hqServer, iceInHq, true);
    if (pick && credits - installCost(hqServer) >= floor) return pick.action;
  }

  // 5. Engine and tempo
  const engine = engineAction(ctx, floor);
  if (engine) return engine;

  // A second ice of a new subtype on a central the rig gets into cheaply, once the remote is built (2 a central at most)
  if (iceInHq.length && remote && remote.ice.length >= SIMPLE.remoteIce) {
    for (const central of [rd, hqServer].sort((a, b) => a.ice.length - b.ice.length)) {
      if (central.ice.length >= SIMPLE.centralIceLate) continue;
      const pick = bestIceFor(ctx, central, iceInHq, true);
      if (pick && credits - installCost(central) >= floor) return pick.action;
    }
  }

  // Draw only toward a nearly empty hand (a rich Corp with no agenda digs for one), else money
  const rich = credits >= floor + SIMPLE.richAbove;
  const draw = find(ctx, a => a.type === 'DRAW_CARD');
  const deckOk = s.corp.rd.length > SIMPLE.jamRdCards;
  if (draw && deckOk && (hq.length < SIMPLE.drawBelow || (rich && !agendasInHq.length && !held))) return draw;
  const money = moneyAction(ctx);
  if (money) return money;
  const credit = find(ctx, a => a.type === 'GAIN_CREDIT');
  return credit ?? draw ?? endTurn;
}

function cost(s: GameState, id: string): number {
  const c = [...s.runner.rig.resources].find(x => x.instanceId === id);
  return c ? (cardDef(c).cost ?? 0) : 0;
}

/** The best money click: an econ operation or ability that nets the most, an econ asset to install, else a credit. */
function moneyAction(ctx: Ctx): GameAction | undefined {
  const s = ctx.view;
  let best: { a: GameAction; net: number } | undefined;
  for (const a of ctx.legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const r = netCredits(s, a);
    if (!r) continue;
    // A click spent on it is worth one credit
    const clicks = s.corp.clicks - r.after.corp.clicks;
    const net = r.net - Math.max(0, clicks - 1);
    if (net >= 2 && (!best || net > best.net)) best = { a, net };
  }
  if (best) return best.a;
  // An econ asset into its own remote
  const econ = s.corp.hq.filter(c => isAsset(c) && CARD_PROFILES[c.cardCode]);
  for (const c of econ) {
    const a = installTo(ctx, c, 'new');
    if (a && s.corp.credits >= safeRezCost(s, c)) return a;
  }
  return find(ctx, a => a.type === 'GAIN_CREDIT');
}

/** Step 5: econ assets, upgrades into the scoring remote, other cards that do something, keeping the floor. */
function engineAction(ctx: Ctx, floor: number): GameAction | undefined {
  const s = ctx.view;
  const hq = s.corp.hq;
  // Econ that nets credits (operations, click abilities)
  const money = moneyAction(ctx);
  if (money && money.type !== 'GAIN_CREDIT') return money;
  // Upgrades into the scoring remote (or a central when there is none)
  const remote = scoringRemote(s);
  for (const c of hq.filter(isUpgrade)) {
    if (s.corp.credits < floor) break;
    const a = (remote && installTo(ctx, c, remote)) || installTo(ctx, c, s.corp.servers.hq);
    if (a) return a;
  }
  // Other assets into their own remote (not traps: those wait as bluffs below)
  for (const c of hq.filter(c => isAsset(c) && !isTrap(c.cardCode))) {
    if (s.corp.credits - safeRezCost(s, c) < floor - SIMPLE.floorAbove) continue;
    const a = installTo(ctx, c, 'new');
    if (a) return a;
  }
  // Other operations and abilities that do something, keeping the floor
  for (const a of ctx.legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const r = netCredits(s, a);
    if (!r || r.after.corp.credits < Math.min(floor, s.corp.credits) - 2) continue;
    if (r.after.corp.credits < 0) continue;
    if (didSomething(s, r.after)) return a;
  }
  // Traps as bluffs into their own remote while the money is spare
  for (const c of hq.filter(c => isAsset(c) && isTrap(c.cardCode))) {
    if (s.corp.credits < floor) break;
    const a = installTo(ctx, c, 'new');
    if (a) return a;
  }
  void sameAction;
  return undefined;
}

/** The rez window of a run: approached ice, or the root of the server about to be breached. */
function runRez(state: GameState, cards: CardInstance[]): GameAction | null {
  const run = state.activeRun;
  if (!run) return null;
  const serverId = run.server;
  const server = state.corp.servers[serverId];
  if (!server) return null;
  const credits = state.corp.credits;
  const held = agendaRemote(state);
  const stakes = server.root.some(c => isAgenda(c) || c.advancementCounters > 0) || (serverId === 'hq' && state.corp.hq.some(isAgenda));
  // Money promised to the agenda's ice elsewhere
  const reserve = held && held.id !== serverId ? remoteMoney(state, held) : 0;
  for (const card of cards) {
    const price = safeRezCost(state, card);
    if (price > credits) continue;
    const rez: GameAction = { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
    if (!isLegalAction(state, rez)) continue;
    if (isIce(card)) {
      const need = iceNeed(state, card);
      const budget = runBudget(state, serverId);
      const stops = need === BLOCK || need > budget;
      const subs = safeSubs(state, card);
      const blocks = subs.some(l => safeBlocks(state, l, card));
      // Something to protect?
      const empty = server.isRemote && server.root.length === 0;
      if (empty) continue;
      // An agenda behind it: rez whatever the Corp can pay for
      if (stakes) return rez;
      if (credits - price < reserve) continue;
      if (serverId === 'archives' && !state.corp.archives.faceDown.some(isAgenda) && !state.corp.archives.faceUp.some(isAgenda) && !stops) continue;
      if (stops || need >= SIMPLE.taxShare * price) return rez;
      // Rez central ice while the money stays near the floor: the Runner pays on every run after this one
      if (subs.length && credits - price >= creditFloor(state) - SIMPLE.rezBelowFloor) return rez;
      // Ice with no run-ending subroutine (damage, tags): rez when cheap
      if (!blocks && price <= 3 && subs.length) return rez;
      continue;
    }
    if (isUpgrade(card)) {
      if (credits - price >= reserve && (stakes || isCentral(serverId))) return rez;
    }
  }
  return null;
}

function safeSubs(state: GameState, ice: CardInstance): string[] {
  try {
    return plannedSubroutines(state, asRezzed(state, ice)).map(x => x.label);
  } catch {
    return [];
  }
}

function safeBlocks(state: GameState, label: string, ice: CardInstance): boolean {
  try {
    return subroutineBlocks(state, label, ice);
  } catch {
    return false;
  }
}
