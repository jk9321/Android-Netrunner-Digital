import {
  CardInstance,
  GameAction,
  GameState,
  ServerState,
  activePrompt,
  advancementRequirement,
  cardDef,
  executeAction,
  getLegalActions,
  isLegalAction,
  rezCostOf,
  virusCountersInPlay,
  iceSubtypes,
  iceStrength,
} from '../core';
import { Agent, ScoredAction } from './agent';
import { agentDecision } from './pricing';
import { inDecision } from './handValues';
import { answerPrompt, settled } from './prompts';
import { isTerminalPlay } from './bestClick';
import { scoreNowPlan, winNowAction } from './winNow';
import { PlanMemory, corpDecisionView, planTurn, promptCardsInPlace } from './turnPlanner';
import { type ReplyCall, replySampled } from './runnerReply';
import { GameRunner } from './playout';
import { HeuristicRunnerAI } from './runnerAI';
import { plan } from './pricing';
import { keptActions } from './corp/legal';
import { stopReadings } from './corp/rez';
import { archivesWantsIce, matchPointRez, onRezOnly, rezAllowed } from './rezTiming';
import { countHonest } from './corp/core';
import { BLOCK, asRezzed, breachAccesses, bypassesAhead, iceCreditNeed, isTrap, plannedSubroutines, runBudget, subroutineBlocks } from './runs';
import { CARD_PROFILES } from './cardProfiles';
import { placedCounterWorth } from './effectValues';
import { agendaCountersOf, bareBonusOf, countsIcedRootsOf, rezEffectOf } from './cards';
import { knownIncome, runnerMoney } from './nextTurnMoney';
import { iceFitsRig, iceNeedNow, remoteLocked, rigTypes, runnerTurnBoard } from './iceFit';
// The Corp ports prompts.ts reads (rez money, run stands) are registered when the heuristic Corp loads
import { REPLY_AGENTS } from './corpAI';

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
  /** The main phase's steps in order (STEPS); the default is the milestone's (SHIP_STEPS). */
  steps: [] as string[],
  /** Credits the Corp keeps above the scoring remote's lock money. */
  floorAbove: 3,
  /** The floor never goes below / above these. */
  floorMin: 5,
  floorMax: 10,
  /** Ice on the scoring remote before it counts as built; more while it is not locked. */
  remoteIce: 2,
  remoteIceOpen: 3,
  remoteIceMax: 4,
  /** A server is locked when its break-in is above the Runner's credits plus this (its next turn's clicks). */
  lockMargin: 3,
  /** Anti-hoard valve: agendas in HQ, Runner points, or cards left in R&D at which an agenda is jammed anyway. */
  jamHqAgendas: 2,
  jamRunnerPoints: 5,
  jamRdCards: 10,
  /** Jam only into a remote with at least this much ice. */
  jamIce: 2,
  /** Also jam when HQ is open and holds 2+ agendas, into a remote that costs the Runner all its credits. */
  exposedJam: false,
  /** Install only an agenda that can be finished by next turn. */
  readyOnly: false,
  /** Advance an installed agenda whenever the lock money allows (v1: only when needed or spare). */
  advanceAll: false,
  /** Central ice rez: rez when it stops the run, or when the Runner pays at least this share of its rez cost. */
  taxShare: 0.5,
  /** Also rez central ice while the money left stays within this of the floor (null: only when rich, richAbove over it). */
  rezBelowFloor: null as number | null,
  /** On the agenda's server (or HQ holding agendas), rez every ice the Corp can pay for. */
  stakesRezAll: false,
  /** The Runner's clicks break one bioroid on a server (break-in and lock reads). */
  bioroidClicks: false,
  /** Remote ice choice: weight of ice that fits the rig (no breaker for it, or dearer than the Runner's budget). */
  fitWeight: 0,
  /** Ice per central after the remote is built. */
  centralIceLate: 2,
  /** Draw when HQ holds fewer cards than this. */
  drawBelow: 4,
  /** Rich: credits this far above the floor. A rich Corp draws for agendas, rezzes central ice and ices deeper. */
  richAbove: 4,
  centralIceRich: 3,
  remoteIceRich: 5,
  /** Purge at this many virus counters in play. */
  purgeAt: 3,
  /** Runner turns a hit on HQ / R&D is remembered for. */
  hitTurns: 2,
  /** react: HQ's second ice only once the remote is built (Jeff 12-19: scoring them out is the real fix). */
  reactAfterRemote: true,
  /** react: R&D's second ice only while this share of R&D is agendas. */
  rdDenseShare: 0.15,
  /**
   * react (Jeff 12-19, R1): when set, R&D's second ice instead waits for the odds that one R&D run finds an agenda,
   * with the rig's extra R&D accesses (breachAccesses: Deva Drone-style diggers) counted, to reach this; null = rdDenseShare.
   */
  rdHitOdds: null as number | null,
  /** engine: never a second copy of an upgrade in the same server (A3: no install that does nothing new). */
  upgradeOnce: false,
  /** window (S3, odds not veto): with no lock, an agenda still goes into a remote that costs the Runner more than HQ. */
  saferThanHq: false,
  /** window: the jam valve only over hand size (not at it) and only with the remote's rez money in hand (M1). */
  jamStrict: false,
  /** HQ ice while agendas wait in HQ is picked by stopping power, not cheapness (H2). */
  hqStrong: false,
  /** Lock test against the Runner's budget projected to its turn (credits + what it raises before running, S2). */
  projectedHold: false,
  /** window: the lock test counts the credits the Corp will spend advancing the agenda this turn. */
  lockAfterAdvance: false,
  /** engine: the operation or ability that does the most (not the first that does anything), never below the floor. */
  engineBest: false,
  /** Candidates (the steps' top few) the look-ahead ranks; 0 or 1 = rules only. 3 = the 12-19 milestone (path B). */
  lookahead: 3,
  /** With lookahead: candidates are distinct forks (agenda, remote ice, central ice, money, support), and a non-winning score line is searched, not forced. */
  forks: false,
  /** B3 (with lookahead): agenda decisions priced after the Corp's next turn (rules) and a second Runner reply. */
  depth2: false,
  /** R1: R&D's second and later ice only while rdHitChance >= rdByOddsAt. */
  rdByOdds: false,
  rdByOddsAt: 0.3,
  /** With lookahead: an agenda install/advance into a remote that passes the hold walk is not searched. */
  protectAgenda: false,
  /** Engine steps the B3 Corp turn may take. */
  depth2Steps: 200,
  /** Runner clicks the fit test reads for click breaks (0: credits only; 4: the window-count bar's reading). */
  fitClicks: 0,
  /** fits() by beta's Runner-turn hold walk (iceFit.ts iceFitsRig) instead of the credit-need test. */
  fitWalk: false,
  /** locked() by beta's Runner-turn hold walk (iceFit.ts remoteLocked) instead of lockCost. */
  lockWalk: false,
  /** Free actions (no click) a decision point allows before it only takes clicks. */
  freeLimit: 6,
  /** money: an advance that pays (credits now plus the turn-start payment its counter unlocks) is a money click. */
  advancePays: true,
  /**
   * Assets go behind ice (lesson A1, Jeff 2.5 a game): into an iced remote with an empty root (the lightest), not the
   * scoring remote while agendas wait in HQ; a new remote only when there is none.
   */
  assetIced: false,
  /**
   * Wide (Jeff 12-20): a deck holding a card whose payoff counts iced remotes with a root card (countsIcedRoots: Flood the
   * Market, Fully Operational) puts one cheap ice in front of each remote whose root holds a non-agenda card and no ice.
   */
  assetWide: false,
  /**
   * Ice choice reads the server's break-in on the board after the install (the engine's real strengths: Scatter Field
   * alone, harmonics, Rime), minus the break-in before, instead of the new ice's own need read from HQ.
   */
  placeAfter: false,
  /**
   * With the look-ahead: an agenda install into the iced scoring remote that does not lock joins the candidates when the
   * agenda can be finished next turn (the install-now, score-next-turn line; its steal risk is the replies' to price).
   */
  twoTurn: false,
  /** With the look-ahead: a rez of an installed asset or upgrade (not a trap) on the Corp's own turn joins the candidates (A4). */
  rezOwn: false,
  /**
   * Root rezzes by the card's window (rezTiming.ts rezAllowed, shared with the old Corp): at the turn's start the cards
   * due then (turn-start payers, La Costa Grid, Clearinghouse, upgrades worth it), in the action phase the ones due now
   * (click-only assets right before their use, click money with a click left); and the match-point answer at a run's rez
   * window (matchPointRez). Off: v1 (every non-trap asset at the turn's start, no match-point read).
   */
  rootRez: true,
  /**
   * A terminal play (its script ends the action phase whatever clicks are left: Oppo Research; bestClick.ts isTerminalPlay)
   * is held back while 2+ clicks remain and offered first on the last click, as the engine step would pick it. Off: v1.
   */
  terminalLast: true,
  /**
   * A card that trades agendas for advancement counters (CardAI agendaCounters: Moon Pool) is used only in its line: an
   * installed agenda short of its requirement to take the counters and an agenda in HQ or facedown in Archives to trade.
   * The rules then pick the line first (the card's rez, then its use; also with no click left), the look-ahead judging it
   * against the steps' picks, and answer its prompts for the line (agendaCountersAnswer: trash
   * HQ agendas, reveal agendas, counters onto the installed agenda nearest its requirement). Off: v1 (the generic ability
   * step, prompts by the chain).
   */
  agendaCounters: true,
  /** With rootRez: upgrades too (off: upgrades keep v1, rezzed only in runs). Diagnostic arm for the LEOgards trace. */
  rootRezUpgrades: true,
  /** With rootRez: runRez answers match point (matchPointRez). Diagnostic arm for the LEOgards trace. */
  matchRez: true,
  /**
   * runRez: ice the run bypasses once rezzed (runs.ts bypassesAhead: S-Dobrado, Malandragem...) is not rezzed, as no
   * subroutine of it resolves (6.5.8a); ice with an effect of its own on rez (CardAI rezEffect: Ping's tag) still is. Off: v1.
   */
  bypassRez: true,
  /** With the look-ahead: an advance on ice or a non-agenda root card (its counter's worth by placedCounterWorth) joins the candidates. */
  advanceExtra: false,
  /**
   * advance: an installed agenda not scoring this turn is advanced only in a remote with ice ('bare') or one that locks
   * ('held', locked()); 'off' = v1, advanced anyway.
   */
  advanceGuard: 'off' as 'off' | 'bare' | 'held',
  /**
   * Ice choice: an ice is not placed where it lowers the strength of ice already on that server (ice whose strength
   * depends on its server: Scatter Field +4 only while alone), read on the board after the install with the ice rezzed.
   */
  keepStrength: false,
  /**
   * Archives' first ice, once the remote is built and the floor kept, only while Archives is worth ice (Jeff 12-19: the
   * Runner's deck pays off Archives runs, or Archives holds an agenda; corp/rez.ts archivesWantsIce).
   */
  archivesIce: false,
};

const typeOf = (c: CardInstance): string => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const isIce = (c: CardInstance) => typeOf(c) === 'ice';
const isAsset = (c: CardInstance) => typeOf(c) === 'asset';
const isUpgrade = (c: CardInstance) => typeOf(c) === 'upgrade';
const isCentral = (id: string) => id === 'hq' || id === 'rd' || id === 'archives';
const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);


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
  if (!SIMPLE.bioroidClicks) {
    const rb = runnerTurnBoard(s);
    return ice.map(c => iceNeed(rb, c));
  }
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
  const budget = s.runner.credits + (SIMPLE.projectedHold ? safeRunnerMoney(s) : SIMPLE.lockMargin);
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

function safeRunnerMoney(s: GameState): number {
  try {
    return runnerMoney(s);
  } catch {
    return SIMPLE.lockMargin;
  }
}

/** Whether the Runner can't get into `server` next turn, with the ice the Corp can afford to rez. */
export function locked(s: GameState, server: ServerState, creditsAfter = s.corp.credits): boolean {
  if (SIMPLE.lockWalk) return remoteLocked(s, server.id, s.corp.credits - creditsAfter);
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

/**
 * placeAfter: what installing `card` adds to its server's break-in, read on the board after the install (BLOCK when the
 * server becomes a wall it was not). The ice already there is read with the new one beside it.
 */
function placedNeed(s: GameState, action: GameAction, card: CardInstance, before: number): number {
  const after = settled(s, action, 'simpleCorp');
  const server = after && Object.values(after.corp.servers).find(v => v.ice.some(c => c.instanceId === card.instanceId));
  if (!after || !server) return 0;
  const b = breakIn(after, server);
  if (b === BLOCK) return before === BLOCK ? 0 : BLOCK;
  return before === BLOCK ? -1 : Math.max(-1, b - before);
}

/** rootRez below the floor: the card's click ability, legal right after its rez, leaves the Corp richer than before the rez. */
function rezUsePays(s: GameState, rez: GameAction, card: CardInstance): boolean {
  const after = settled(s, rez, 'simpleCorp');
  const use = after && getLegalActions(after, 'corp').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === card.instanceId);
  const used = use && settled(after, use, 'simpleCorp');
  return !!used && used.corp.credits > s.corp.credits;
}

/** keepStrength: installing `card` lowers the strength of an ice already on its server (read as rezzed, before v after). */
export function weakensServer(s: GameState, action: GameAction, card: CardInstance): boolean {
  const after = settled(s, action, 'simpleCorp');
  const server = after && Object.values(after.corp.servers).find(v => v.ice.some(c => c.instanceId === card.instanceId));
  if (!after || !server) return false;
  return server.ice.some(c => {
    if (c.instanceId === card.instanceId) return false;
    const was = Object.values(s.corp.servers).flatMap(v => v.ice).find(x => x.instanceId === c.instanceId);
    return !!was && iceStrength(after, asRezzed(after, c)) < iceStrength(s, asRezzed(s, was));
  });
}

/**
 * keepStrength on an ice install's server pick (a card's install prompt, source.data.install): an answer that lowers the
 * strength of ice already on that server gives way to the first answer that does not (the prompt's order otherwise).
 */
function keepStrengthAnswer(s: GameState, pick: GameAction): GameAction {
  const p = activePrompt(s);
  if (!SIMPLE.keepStrength || !p || p.side !== 'corp' || p.kind !== 'effect_choice' || !p.source.data?.install) return pick;
  const id = p.source.data.cardId;
  const card = typeof id === 'string' ? Object.values(s.corp.servers).flatMap(v => v.ice).concat(s.corp.hq).find(c => c.instanceId === id) : undefined;
  if (!card || cardDef(card).type_code !== 'ice' || !weakensServer(s, pick, card)) return pick;
  return getLegalActions(s, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && !weakensServer(s, a, card)) ?? pick;
}

/** Ice install cost on a server (one per ice already there). */
const installCost = (server: ServerState | 'new') => (server === 'new' ? 0 : server.ice.length);

interface Ctx {
  state: GameState;
  view: GameState;
  legal: GameAction[];
  freeOk: boolean;
  /** Successful Runner runs on HQ and R&D over its last two turns (what the Runner is hitting). */
  hits: { hq: number; rd: number };
}

function find(ctx: Ctx, pred: (a: GameAction) => boolean): GameAction | undefined {
  return ctx.legal.find(pred);
}

/**
 * The install of `card` into `server`: facedown, or faceup where the engine offers only that (an "install only faceup"
 * card, rule 3.2.3a: Sacrifice Zone Expansion).
 */
function installTo(ctx: Ctx, card: CardInstance, server: ServerState | 'new'): GameAction | undefined {
  const into = (a: GameAction): a is Extract<GameAction, { type: 'INSTALL_CARD' }> =>
    a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && !a.trashFirst?.length && (server === 'new' ? a.asNewRemote === true : a.targetServerId === server.id);
  return find(ctx, a => into(a) && !a.faceUp) ?? find(ctx, a => into(a) && !!a.faceUp);
}

/** The Corp's own deck (every zone: it knows its deck list, never R&D's order) holds a card that counts iced remotes with a root card. */
const deckCountsIcedRoots = (s: GameState): boolean =>
  [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceUp, ...s.corp.archives.faceDown, ...Object.values(s.corp.servers).flatMap(v => v.root)].some(c => countsIcedRootsOf(c.cardCode));

/** Where an asset goes (assetIced): the lightest iced remote with an empty root, else a new remote. */
function assetInstall(ctx: Ctx, card: CardInstance): GameAction | undefined {
  if (SIMPLE.assetIced) {
    const s = ctx.view;
    const keep = s.corp.hq.some(isAgenda) ? scoringRemote(s) : undefined;
    const homes = remotes(s)
      .filter(v => !bareBonusOf(card.cardCode) && v.ice.length > 0 && v.root.length === 0 && v !== keep)
      .sort((a, b) => a.ice.length - b.ice.length);
    for (const v of homes) {
      const a = installTo(ctx, card, v);
      if (a) return a;
    }
  }
  return installTo(ctx, card, 'new');
}

/** Credits a played action nets once its prompts are answered (null: the engine refuses it). */
function netCredits(view: GameState, a: GameAction): { after: GameState; net: number } | null {
  const after = settled(view, a, 'simpleCorp');
  if (!after) return null;
  return { after, net: after.corp.credits - view.corp.credits };
}

/** What an operation or ability did, in credits: Corp credits and cards, the Runner's credits, cards, tags and rig. */
function opWorth(before: GameState, after: GameState): number {
  const r0 = before.runner,
    r1 = after.runner;
  const rig = (r: GameState['runner']) => r.rig.programs.length + r.rig.hardware.length + r.rig.resources.length;
  return (
    after.corp.credits - before.corp.credits +
    (after.corp.hq.length - before.corp.hq.length + 1) +
    (r0.credits - r1.credits) +
    2 * (r0.grip.length - r1.grip.length) +
    2 * (r1.tags - r0.tags) +
    3 * (rig(r0) - rig(r1)) +
    5 * (after.corp.score - before.corp.score)
  );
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

/** Whether `ice` fits the rig (iceFit.ts): budget the Runner's credits + lockMargin, clicks SIMPLE.fitClicks. */
export function fits(s: GameState, ice: CardInstance, server?: ServerState | 'new'): boolean {
  if (SIMPLE.fitWalk) return iceFitsRig(s, ice, server && server !== 'new' ? server.id : null);
  // The cheap test: no installed breaker covers it, or its credit need is past the Runner's credits + lockMargin
  const rig = rigTypes(s);
  if (rig !== 'any' && !iceSubtypes(ice).some(t => rig.has(t))) return true;
  const need = iceNeedNow(s, ice, SIMPLE.fitClicks);
  return need === BLOCK || need > s.runner.credits + SIMPLE.lockMargin;
}

/**
 * The ice in HQ the Corp should put on `server`. A remote: ice that fits the rig first, then the dearest break, a new
 * subtype breaking ties. A central (`cheapest`): light ice, a stop that costs little to rez.
 */
function bestIceFor(ctx: Ctx, server: ServerState | 'new', ice: CardInstance[], cheapest = false): { card: CardInstance; action: GameAction } | undefined {
  const s = ctx.view;
  const v1 = !SIMPLE.fitWeight;
  const rb = runnerTurnBoard(s, v1 ? 4 : 0);
  const have = new Set((server === 'new' ? [] : server.ice).flatMap(c => iceSubtypes(c)));
  let best: { card: CardInstance; action: GameAction; score: number } | undefined;
  const before = server === 'new' || !server.ice.length ? 0 : breakIn(s, server);
  for (const card of ice) {
    const action = installTo(ctx, card, server);
    if (!action) continue;
    if (SIMPLE.keepStrength && server !== 'new' && server.ice.length && weakensServer(s, action, card)) continue;
    const rez = safeRezCost(s, card);
    const need = SIMPLE.placeAfter ? placedNeed(s, action, card, before) : iceNeed(rb, card);
    // placeAfter: an ice that leaves its server weaker than before (Scatter Field no longer alone) is not placed there
    if (need < 0) continue;
    const fresh = iceSubtypes(card).some(k => !have.has(k)) ? 1 : 0;
    let score: number;
    if (v1) score = cheapest ? -rez + (need === BLOCK ? 3 : Math.min(need, 3)) * 0.5 : (need === BLOCK ? 20 : need) + 0.5 * fresh - (rez > s.corp.credits ? 10 : 0);
    else {
      const dear = rez > s.corp.credits - installCost(server) ? 10 : 0;
      score = cheapest ? -rez + (need === BLOCK ? 3 : Math.min(need, 3)) * 0.5 + fresh - dear : SIMPLE.fitWeight * (fits(s, card, server) ? 1 : 0) + (need === BLOCK ? 20 : Math.min(need, 19)) + 2 * fresh - dear;
    }
    if (!best || score > best.score) best = { card, action, score };
  }
  return best;
}

/** Ice install cost on a server (one per ice already there). */

export class SimpleCorpAI implements Agent {
  readonly side = 'corp' as const;
  /** The steps' top SIMPLE.lookahead candidates ranked by beta's look-ahead (turnPlanner planTurn, Runner reply), off in playouts. */
  private readonly search: boolean;
  private planMemory: PlanMemory = { line: [] };
  constructor(options: { search?: boolean } = {}) {
    this.search = options.search ?? true;
  }
  private freeKey = '';
  private freeCount = 0;
  /** Successful runs on HQ / R&D per Runner turn, newest last (rules 10.2: runs are public). */
  private hitLog: { turn: number; hq: number; rd: number }[] = [];

  private hits(state: GameState): { hq: number; rd: number } {
    if (state.activePlayer === 'corp' && !this.hitLog.some(h => h.turn === state.turnNumber)) {
      const runs = state.runnerLastTurnRuns ?? [];
      this.hitLog.push({ turn: state.turnNumber, hq: runs.filter(r => r.successful && r.server === 'hq').length, rd: runs.filter(r => r.successful && r.server === 'rd').length });
      this.hitLog = this.hitLog.slice(-SIMPLE.hitTurns);
    }
    return { hq: this.hitLog.reduce((n, h) => n + h.hq, 0), rd: this.hitLog.reduce((n, h) => n + h.rd, 0) };
  }

  chooseAction(state: GameState): GameAction {
    return agentDecision('corp', () => {
      const view = corpDecisionView(state);
      const action = inDecision(view, 'corp', () => this.decide(state, view));
      if (isLegalAction(state, action)) return this.played(state, action);
      // The view and the board disagree: decide again on the board itself, counted as the old Corp counts it (corp/core.ts)
      countHonest(activePrompt(state) ? 'illegalPrompt' : 'illegalAction');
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
    const prompt = activePrompt(state);
    // A Runner's prompt inside the Corp's turn (Public Trail's pay-or-tag, met in a look-ahead playout, where the planner
    // asks this agent): answered as the Runner would on the Corp's view (prompts.ts answerPrompt; rule 1.13: no grip read)
    if (prompt && prompt.side === 'runner') return answerPrompt(view, 'runner');
    if (prompt) {
      const v = promptCardsInPlace(state, view) ? view : state;
      const score = scoreNowPlan(v);
      // agendaCounters: the line's answer, unless it gives up points a score-this-turn line takes
      const line = SIMPLE.agendaCounters ? agendaCountersAnswer(v) : undefined;
      if (line && isLegalAction(state, line) && (!score || (scoreNowPlan(executeAction(v, line))?.points ?? 0) >= score.points)) return line;
      if (score) return score.first;
      return keepStrengthAnswer(v, answerPrompt(v, 'corp'));
    }
    const legal = keptActions(view, getLegalActions(state, 'corp'));
    if (!legal.length) return fallback(state);
    const key = `${state.turnNumber}|${state.corp.clicks}`;
    const freeOk = key !== this.freeKey || this.freeCount < SIMPLE.freeLimit;
    const ctx: Ctx = { state, view, legal, freeOk, hits: this.hits(state) };
    if (view.turnStep?.kind === 'corp_turn_start') return turnStart(ctx);
    if (!this.search || SIMPLE.lookahead < 2) return mainStep(ctx);
    const c = mainCandidates(ctx, SIMPLE.lookahead);
    if (c.reflex || c.actions.length < 2) return c.actions[0];
    // protectAgenda: the rules' agenda install or advance into a remote that holds over the Runner's next turn (hold walk)
    // stands; the look-ahead's leaf prices an unadvanced installed agenda below the same card in hand (Fable 12-19)
    if (SIMPLE.protectAgenda && agendaIntoHeldRemote(view, c.actions[0])) return c.actions[0];
    const ranked: ScoredAction[] = c.actions.map((action, i) => ({ action, score: c.actions.length - i }));
    const rollout = new SimpleCorpAI({ search: false });
    // B3: on an agenda decision (an agenda in HQ or installed), each reply sample's end is priced after the Corp's next
    // turn (played by the rules) and one more Runner reply, so no Corp turn goes unpunished at the leaf
    const deep = SIMPLE.depth2 && (view.corp.hq.some(isAgenda) || !!agendaRemote(view));
    const reply = plan().runnerReply ? (b: GameState, leaf: (b: GameState) => number, call?: ReplyCall) => replySampled(b, deep ? (e: GameState) => secondTurnLeaf(e, leaf) : leaf, REPLY_AGENTS, call) : undefined;
    const picked = planTurn(state, 'corp', ranked, { rank: b => rollout.rankMain(b), answer: b => rollout.chooseAction(b), reply, memory: this.planMemory });
    if (typeof process !== 'undefined' && process.env?.SC_OVERRIDES && picked && !sameAction(picked, c.actions[0])) logOverride(view, c.actions, picked);
    return picked ?? c.actions[0];
  }

  /** The rules' main-phase candidates on a playout board (the planner's `rank`): the steps' top few, best first. */
  rankMain(state: GameState): ScoredAction[] {
    return inDecision(state, 'corp', () => {
      if (activePrompt(state) || state.corp.clicks <= 0 && !getLegalActions(state, 'corp').some(a => a.type === 'SCORE_AGENDA')) return [];
      const legal = keptActions(state, getLegalActions(state, 'corp'));
      if (!legal.length) return [];
      const ctx: Ctx = { state, view: state, legal, freeOk: true, hits: this.hits(state) };
      // The playout plays the rules' own pick (the first): one candidate is enough
      const c = mainCandidates(ctx, 1);
      return c.actions.map((action, i) => ({ action, score: c.actions.length - i }));
    });
  }

  /** The rez window of a run, decided on the Corp's view (rule 10.2.2a: no grip or R&D order read); the real board only when the view's pick is not legal there. */
  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return agentDecision('corp', () => {
      const view = corpDecisionView(state);
      const action = inDecision(view, 'corp', () => runRez(view, cards));
      if (view === state || !action || isLegalAction(state, action)) return action;
      countHonest('illegalRez');
      return inDecision(state, 'corp', () => runRez(state, cards));
    });
  }
}

/**
 * B3's leaf: from the end of the Runner's reply, the Corp's next turn played by the rules (SimpleCorpAI, no search; the
 * Runner's answers by the rule Runner), then one sampled Runner reply, scored by `leaf`. A game over, or a board not back
 * at the Corp, is scored as it stands.
 */
function secondTurnLeaf(end: GameState, leaf: (b: GameState) => number): number {
  if (end.winner || end.activePlayer !== 'corp') return leaf(end);
  const gr = new GameRunner(end, { corp: new SimpleCorpAI({ search: false }), runner: new HeuristicRunnerAI({ planner: false }) }, true);
  try {
    for (let i = 0; i < SIMPLE.depth2Steps && !gr.state.winner; i++) {
      if (!gr.step()) break;
      if (gr.state.activePlayer === 'runner' && !gr.state.activeRun && !activePrompt(gr.state)) break;
    }
  } catch {
    return leaf(end);
  }
  const t2 = gr.state;
  if (t2.winner || t2.activePlayer !== 'runner') return leaf(t2);
  return replySampled(t2, leaf, REPLY_AGENTS, { range: { from: 0, count: 1 } }).mean;
}

/** Measurement only (SC_OVERRIDES): one stderr line where the look-ahead picked other than the rules' first choice. */
function describe(s: GameState, a: GameAction): string {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const card = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(c => c.instanceId === id) : undefined;
  const t = card ? cardDef(card).type_code : '';
  const at = (a as { asNewRemote?: boolean }).asNewRemote ? 'new' : ((a as { targetServerId?: string }).targetServerId ?? '');
  const where = at && s.corp.servers[at] ? `${at}(${s.corp.servers[at].ice.length}i)` : at;
  return `${a.type}${card ? ` ${t}:${cardDef(card).title}` : ''}${where ? ` -> ${where}` : ''}`;
}
function logOverride(s: GameState, cands: GameAction[], picked: GameAction): void {
  const sv = Object.values(s.corp.servers).map(v => `${v.id}:${v.ice.length}i${v.ice.filter(c => c.isRezzed).length}r[${v.root.map(c => cardDef(c).title + (isAgenda(c) ? '*' : '')).join('+')}]`).join(' ');
  console.error(
    'OVERRIDE ' +
      JSON.stringify({
        turn: s.turnNumber,
        clicks: s.corp.clicks,
        cr: s.corp.credits,
        rc: s.runner.credits,
        pts: `${s.corp.score}-${s.runner.scoreArea.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0)}`,
        hqAgendas: s.corp.hq.filter(isAgenda).map(c => cardDef(c).title),
        rig: installedIcebreakersTitles(s),
        rules: describe(s, cands[0]),
        picked: describe(s, picked),
        others: cands.slice(1).map(a => describe(s, a)),
        board: sv,
      }),
  );
}
const installedIcebreakersTitles = (s: GameState) => s.runner.rig.programs.map(c => cardDef(c).title);

function agendaIntoHeldRemote(s: GameState, a: GameAction): boolean {
  if (a.type === 'INSTALL_CARD') {
    const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    return !!card && isAgenda(card) && !a.asNewRemote && !!a.targetServerId && !isCentral(a.targetServerId) && remoteLocked(s, a.targetServerId, s.corp.servers[a.targetServerId].ice.length);
  }
  if (a.type === 'ADVANCE_CARD') {
    const v = Object.values(s.corp.servers).find(x => x.root.some(c => c.instanceId === a.cardInstanceId));
    return !!v && v.isRemote && v.root.some(c => c.instanceId === a.cardInstanceId && isAgenda(c)) && remoteLocked(s, v.id, 1);
  }
  return false;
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
      if (!card || isIce(card)) continue;
      if (SIMPLE.rootRez ? !rezAllowed(s, card, keep) || (!SIMPLE.rootRezUpgrades && isUpgrade(card)) : !isAsset(card) || isTrap(card.cardCode)) continue;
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

/** One step of the main phase: the action it takes, or undefined to pass the click on. */
type Step = (m: Main) => GameAction | undefined;

/** What every step reads, worked out once a decision. */
interface Main {
  ctx: Ctx;
  s: GameState;
  floor: number;
  credits: number;
  hq: CardInstance[];
  iceInHq: CardInstance[];
  agendasInHq: CardInstance[];
  remote: ServerState | undefined;
  held: ServerState | undefined;
  rd: ServerState;
  hqServer: ServerState;
}

/** HQ's ice is light (cheapest) unless hqStrong and agendas wait there. */
const hqCheap = (m: Main) => !(SIMPLE.hqStrong && m.agendasInHq.length > 0);
const canRez = (m: Main, server: ServerState | 'new', card: CardInstance) => m.credits - installCost(server) >= Math.min(safeRezCost(m.s, card), SIMPLE.floorMax);

/** Agendas left in R&D per card (the Corp knows its deck's contents, never their order). */
const rdAgendaShare = (s: GameState) => (s.corp.rd.length ? s.corp.rd.filter(isAgenda).length / s.corp.rd.length : 0);
/** Chance one R&D breach meets an agenda: the Corp knows R&D's contents (not its order), the Runner's rig is public. */
function rdHitChance(s: GameState): number {
  const n = s.corp.rd.length;
  const a = s.corp.rd.filter(isAgenda).length;
  const k = Math.min(n, 1 + breachAccesses(s, 'rd').accesses);
  let miss = 1;
  for (let i = 0; i < k; i++) miss *= Math.max(0, n - a - i) / (n - i);
  return 1 - miss;
}
/** rdByOdds (R1): R&D past its first ice only while one R&D run (with the rig's extra accesses) finds an agenda often enough. */
const rdMayTakeIce = (m: Main, v: ServerState) => !SIMPLE.rdByOdds || v !== m.rd || v.ice.length === 0 || rdHitChance(m.s) >= SIMPLE.rdByOddsAt;
const rdWorthIcing = (s: GameState) => (SIMPLE.rdHitOdds == null ? rdAgendaShare(s) >= SIMPLE.rdDenseShare : rdHitChance(s) >= SIMPLE.rdHitOdds);

/** Window: an agenda into the scoring remote when it is locked, or the anti-hoard valve. */
function windowStep(m: Main): GameAction | undefined {
  const { s, remote, agendasInHq, credits, hq, hqServer } = m;
  if (!agendasInHq.length || !remote || !openRemote(remote) || !remote.ice.length) return undefined;
  const ready = SIMPLE.readyOnly ? agendasInHq.filter(a => advancementRequirement(s, a) <= s.corp.clicks - 1 + s.corp.maxClicks) : agendasInHq;
  const ag = [...ready].sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b) || (cardDef(b).agenda_points ?? 0) - (cardDef(a).agenda_points ?? 0))[0];
  const install = ag && installTo(m.ctx, ag, remote);
  if (!install) return undefined;
  const advNow = SIMPLE.lockAfterAdvance ? Math.min(Math.max(0, s.corp.clicks - 1), advancementRequirement(s, ag)) : 0;
  if (locked(s, remote, credits - advNow)) return install;
  const runnerPts = s.runner.scoreArea.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
  const pressure = agendasInHq.length >= SIMPLE.jamHqAgendas || runnerPts >= SIMPLE.jamRunnerPoints || s.corp.rd.length <= SIMPLE.jamRdCards;
  const full = SIMPLE.jamStrict ? hq.length > s.corp.handSizeLimit : hq.length >= s.corp.handSizeLimit;
  const jamMoney = SIMPLE.jamStrict ? rezMoney(s, remote) : Math.min(remoteMoney(s, remote), 4);
  if ((pressure || full) && remote.ice.length >= SIMPLE.jamIce && credits >= jamMoney) return install;
  if (SIMPLE.saferThanHq) {
    // S3: no lock, but the remote (its ice all rezzed) costs the Runner more than HQ does, and the Corp can rez it
    const b = breakIn(s, remote);
    const h = hqServer.ice.length ? breakIn(s, hqServer) : 0;
    if (h !== BLOCK && (b === BLOCK || b > h) && credits >= rezMoney(s, remote)) return install;
  }
  if (SIMPLE.exposedJam) {
    const hqOpen = !hqServer.ice.length || breakIn(s, hqServer) <= s.runner.credits;
    const b = breakIn(s, remote);
    if (hqOpen && agendasInHq.length >= 2 && (b === BLOCK || b > s.runner.credits) && credits >= remoteMoney(s, remote)) return install;
  }
  return undefined;
}

const STEPS: Record<string, Step> = {
  // An installed agenda: v1 advances when next turn can't finish it, the money is spare, or it scores this turn
  advance: m => {
    if (!m.held) return undefined;
    const ag = m.held.root.find(isAgenda)!;
    const left = advancementRequirement(m.s, ag) - ag.advancementCounters;
    const adv = find(m.ctx, a => a.type === 'ADVANCE_CARD' && a.cardInstanceId === ag.instanceId);
    if (!adv || left <= 0 || m.credits - 1 < remoteMoney(m.s, m.held)) return undefined;
    if (left > m.s.corp.clicks && SIMPLE.advanceGuard !== 'off' && (SIMPLE.advanceGuard === 'bare' ? !m.held.ice.length : !locked(m.s, m.held, m.credits - 1))) return undefined;
    if (SIMPLE.advanceAll || left > m.s.corp.maxClicks || m.credits - 1 >= m.floor || left <= m.s.corp.clicks) return adv;
    return undefined;
  },
  // Tagged Runner: trash its dearest resource while the money stays above 3
  trash: m => {
    if (m.s.runner.tags <= 0 || m.credits - 2 < 3) return undefined;
    return m.ctx.legal.filter(a => a.type === 'TRASH_RESOURCE').sort((a, b) => cost(m.s, (b as { cardInstanceId: string }).cardInstanceId) - cost(m.s, (a as { cardInstanceId: string }).cardInstanceId))[0];
  },
  // Tempo: an ice the rig can't get past locks a fresh remote, so an agenda can follow it in this turn
  tempo: m => {
    if (!m.iceInHq.length || !m.agendasInHq.length || (m.remote && m.remote.ice.length)) return undefined;
    const pick = bestIceFor(m.ctx, m.remote ?? 'new', m.iceInHq);
    return pick && fits(m.s, pick.card, m.remote ?? 'new') && m.credits - installCost(m.remote ?? 'new') >= safeRezCost(m.s, pick.card) ? pick.action : undefined;
  },
  window: windowStep,
  // v1: cover bare centrals, R&D first, HQ once it holds an agenda or from turn 3
  cover: m => {
    if (!m.iceInHq.length) return undefined;
    if (m.rd.ice.length === 0) return bestIceFor(m.ctx, m.rd, m.iceInHq, true)?.action;
    if (m.hqServer.ice.length === 0 && (m.agendasInHq.length > 0 || m.s.turnNumber >= 3)) return bestIceFor(m.ctx, m.hqServer, m.iceInHq, hqCheap(m))?.action;
    return undefined;
  },
  // HQ's first ice while it holds an agenda (Jeff: relief while agendas wait); no R&D cover
  hqFirst: m => {
    if (!m.iceInHq.length || !m.agendasInHq.length || m.hqServer.ice.length) return undefined;
    return bestIceFor(m.ctx, m.hqServer, m.iceInHq, hqCheap(m))?.action;
  },
  // R&D's first, light ice
  rdFirst: m => (m.iceInHq.length && !m.rd.ice.length ? bestIceFor(m.ctx, m.rd, m.iceInHq, true)?.action : undefined),
  // Reaction (Jeff 12-19): HQ's second ice (a new subtype) at 2+ agendas or after HQ was hit lately, once the remote has its
  // ice; R&D's second after repeated R&D hits while agendas are dense enough there to make digging pay
  react: m => {
    if (!m.iceInHq.length) return undefined;
    const remoteBuilt = !!m.remote && m.remote.ice.length >= SIMPLE.remoteIce;
    if (m.agendasInHq.length && m.hqServer.ice.length < 2 && (m.agendasInHq.length >= 2 || m.ctx.hits.hq > 0) && (remoteBuilt || !SIMPLE.reactAfterRemote)) {
      const pick = bestIceFor(m.ctx, m.hqServer, m.iceInHq);
      if (pick && canRez(m, m.hqServer, pick.card)) return pick.action;
    }
    if (m.rd.ice.length < 2 && m.ctx.hits.rd >= 2 && rdWorthIcing(m.s)) {
      const pick = bestIceFor(m.ctx, m.rd, m.iceInHq);
      if (pick && canRez(m, m.rd, pick.card)) return pick.action;
    }
    return undefined;
  },
  // Agendas wait, the scoring remote doesn't lock and no ice in HQ fits the rig: draw for one (supply, not choice)
  fitDig: m => {
    if (!m.agendasInHq.length || !m.remote || locked(m.s, m.remote) || m.iceInHq.some(c => fits(m.s, c, m.remote))) return undefined;
    if (m.credits < 3 || m.s.corp.rd.length <= SIMPLE.jamRdCards) return undefined;
    return find(m.ctx, a => a.type === 'DRAW_CARD');
  },
  // No ice in hand while agendas wait and the remote has none: dig for ice
  dig: m => {
    if (m.iceInHq.length || !m.agendasInHq.length || (m.remote && m.remote.ice.length) || m.credits < 3 || m.s.corp.rd.length <= SIMPLE.jamRdCards) return undefined;
    return find(m.ctx, a => a.type === 'DRAW_CARD');
  },
  solvent: m => (m.credits < m.floor ? moneyAction(m.ctx) : undefined),
  // v1: build the scoring remote to 2 ice (3 while not locked)
  build: m => {
    if (!m.iceInHq.length) return undefined;
    const target = m.remote && locked(m.s, m.remote) ? SIMPLE.remoteIce : SIMPLE.remoteIceOpen;
    const where: ServerState | 'new' = m.remote ?? 'new';
    const have = where === 'new' ? 0 : where.ice.length;
    if (have >= Math.min(target, SIMPLE.remoteIceMax)) return undefined;
    const pick = bestIceFor(m.ctx, where, m.iceInHq);
    return pick && m.credits >= installCost(where) + Math.min(SIMPLE.floorAbove, safeRezCost(m.s, pick.card)) ? pick.action : undefined;
  },
  // Remote ice that fits the rig (remote-ice-fit): stop at 2 unless the next one fits, and only ice it can rez
  buildFit: m => {
    if (!m.iceInHq.length) return undefined;
    const where: ServerState | 'new' = m.remote ?? 'new';
    const have = where === 'new' ? 0 : where.ice.length;
    const pick = bestIceFor(m.ctx, where, m.iceInHq);
    if (!pick) return undefined;
    const fitsIt = fits(m.s, pick.card, where);
    const room = have < SIMPLE.remoteIce || (fitsIt && have < SIMPLE.remoteIceMax && !(where !== 'new' && locked(m.s, where)));
    return room && (fitsIt || have === 0) && canRez(m, where, pick.card) ? pick.action : undefined;
  },
  // Wide (assetWide): one cheap ice in front of each bare remote holding a non-agenda card, in a deck that counts them
  wide: m => {
    if (!SIMPLE.assetWide || !m.iceInHq.length || !deckCountsIcedRoots(m.s)) return undefined;
    const bare = remotes(m.s).find(v => !v.ice.length && v.root.length > 0 && v.root.every(c => !isAgenda(c) && !bareBonusOf(c.cardCode)));
    if (!bare) return undefined;
    const pick = bestIceFor(m.ctx, bare, m.iceInHq, true);
    return pick && m.credits - installCost(bare) >= m.floor ? pick.action : undefined;
  },
  // A root card whose rez is due now on the Corp's own turn (rezTiming.ts rezAllowed: a click-only asset right before its
  // use, click money with a click left, an upgrade worth it), keeping the floor; a rez costs no click
  rootRez: m => {
    if (!SIMPLE.rootRez) return undefined;
    for (const a of m.ctx.legal) {
      if (a.type !== 'REZ_CARD') continue;
      const card = findInstalled(m.s, a.cardInstanceId);
      if (!card || isIce(card) || (!SIMPLE.rootRezUpgrades && isUpgrade(card)) || !rezAllowed(m.s, card, m.floor)) continue;
      const cost = safeRezCost(m.s, card);
      // Below the floor only a rez whose use right after it pays back more than the rez (a click-only money asset)
      if (m.credits - cost >= m.floor || (cost <= m.credits && rezUsePays(m.s, a, card))) return a;
    }
    return undefined;
  },
  purge: m => (virusCountersInPlay(m.s) >= SIMPLE.purgeAt && m.s.corp.clicks >= 3 ? find(m.ctx, a => a.type === 'PURGE_VIRUS') : undefined),
  // v1: a second HQ ice while 2+ agendas wait
  hq2: m => {
    if (!m.iceInHq.length || m.agendasInHq.length < 2 || m.hqServer.ice.length >= 2) return undefined;
    const pick = bestIceFor(m.ctx, m.hqServer, m.iceInHq, hqCheap(m));
    return pick && m.credits - installCost(m.hqServer) >= 3 ? pick.action : undefined;
  },
  // v1: centrals to 2 and the remote to 4 once the remote is built, keeping the floor
  centrals: m => {
    if (!m.iceInHq.length || !m.remote || m.remote.ice.length < SIMPLE.remoteIce) return undefined;
    const central = [m.rd, m.hqServer].filter(v => v.ice.length < SIMPLE.centralIceLate && rdMayTakeIce(m, v)).sort((a, b) => a.ice.length - b.ice.length)[0];
    if (central) {
      const pick = bestIceFor(m.ctx, central, m.iceInHq, true);
      if (pick && m.credits - installCost(central) >= m.floor) return pick.action;
    }
    if (m.remote.ice.length < SIMPLE.remoteIceMax) {
      const pick = bestIceFor(m.ctx, m.remote, m.iceInHq);
      if (pick && m.credits - installCost(m.remote) >= m.floor) return pick.action;
    }
    return undefined;
  },
  archives: m => {
    if (!SIMPLE.archivesIce || !m.iceInHq.length || !m.remote || m.remote.ice.length < SIMPLE.remoteIce) return undefined;
    const archives = m.s.corp.servers.archives;
    if (!archives || archives.ice.length || !archivesWantsIce(m.s)) return undefined;
    const pick = bestIceFor(m.ctx, archives, m.iceInHq, true);
    return pick && m.credits - installCost(archives) >= m.floor ? pick.action : undefined;
  },
  engine: m => engineAction(m.ctx, m.floor),
  // v1: a rich Corp ices deeper
  rich: m => {
    if (m.credits < m.floor + SIMPLE.richAbove || !m.iceInHq.length || !m.remote) return undefined;
    const central = [m.rd, m.hqServer].filter(v => v.ice.length < SIMPLE.centralIceRich && rdMayTakeIce(m, v)).sort((a, b) => a.ice.length - b.ice.length)[0];
    const target = central && central.ice.length < m.remote.ice.length - 1 ? central : m.remote.ice.length < SIMPLE.remoteIceRich ? m.remote : central;
    if (!target) return undefined;
    const pick = bestIceFor(m.ctx, target, m.iceInHq, target !== m.remote);
    return pick && m.credits - installCost(target) >= m.floor ? pick.action : undefined;
  },
  // Draw toward a nearly empty hand (a rich Corp with no agenda digs for one)
  draw: m => {
    const rich = m.credits >= m.floor + SIMPLE.richAbove;
    if (m.s.corp.rd.length <= SIMPLE.jamRdCards) return undefined;
    if (m.hq.length < SIMPLE.drawBelow || (rich && !m.agendasInHq.length && !m.held)) return find(m.ctx, a => a.type === 'DRAW_CARD');
    return undefined;
  },
  money: m => moneyAction(m.ctx),
};

/** The v1 order; arms reorder or swap steps (scripts/simple-corp/play.ts steps=...). */
export const V1_STEPS = ['advance', 'trash', 'cover', 'solvent', 'window', 'build', 'purge', 'hq2', 'centrals', 'engine', 'rich', 'draw', 'money'];
/**
 * The milestone's order (12-19, path B): v1 with hqFirst after trash, and the purge first (it takes all three clicks,
 * so behind any other step it was never offered).
 */
export const SHIP_STEPS = ['purge', 'rootRez', 'advance', 'trash', 'hqFirst', 'cover', 'solvent', 'window', 'build', 'wide', 'hq2', 'centrals', 'archives', 'engine', 'rich', 'draw', 'money'];
SIMPLE.steps = [...SHIP_STEPS];

function mainStep(ctx: Ctx): GameAction {
  return mainCandidates(ctx, 1).actions[0];
}

/**
 * The main phase's candidates, best first: a reflex (win now, score now) alone (`reflex`), else the first `k` distinct
 * actions the steps offer in SIMPLE.steps order, then the money fallback. The first is the rules' own pick.
 */
function mainCandidates(ctx: Ctx, k: number): { actions: GameAction[]; reflex: boolean } {
  const s = ctx.view;
  const endTurn = find(ctx, a => a.type === 'END_TURN') ?? fallback(ctx.state);
  const one = (a: GameAction) => ({ actions: [a], reflex: true });
  // Reflexes
  const win = winNowAction(s);
  if (win && isLegalAction(ctx.state, win)) return one(win);
  const scoreNow = find(ctx, a => a.type === 'SCORE_AGENDA');
  if (scoreNow) return one(scoreNow);
  const score = scoreNowPlan(s);
  const scoreFirst = score && isLegalAction(ctx.state, score.first) ? score.first : undefined;
  // A score-this-turn line that doesn't win: forced for the rules alone; with forks, the search's first candidate
  if (scoreFirst && !(SIMPLE.forks && k > 1)) return one(scoreFirst);
  // agendaCounters: the line (the card rezzed first when it is not, then its use), the rules' first pick; a free action, so
  // also with no click left, beside the turn's end
  const line = SIMPLE.agendaCounters && ctx.freeOk ? agendaCountersLine(ctx) : undefined;
  if (s.corp.clicks <= 0) return line ? (k > 1 ? { actions: [line, endTurn], reflex: false } : one(line)) : one(endTurn);
  const hq = s.corp.hq;
  // terminalLast: a play that ends the action phase waits for the last click
  const terminal = SIMPLE.terminalLast ? ctx.legal.filter(a => isTerminalPlay(s, a)) : [];
  // agendaCounters: such a card's use is the line's alone (below), never a step's generic ability
  const lineUses = SIMPLE.agendaCounters ? ctx.legal.filter(a => agendaCountersUse(s, a)) : [];
  const held = [...terminal.filter(() => s.corp.clicks > 1), ...lineUses];
  const stepCtx = held.length ? { ...ctx, legal: ctx.legal.filter(a => !held.includes(a)) } : ctx;
  const m: Main = {
    ctx: stepCtx,
    s,
    floor: creditFloor(s),
    credits: s.corp.credits,
    hq,
    iceInHq: hq.filter(isIce),
    agendasInHq: hq.filter(isAgenda),
    remote: scoringRemote(s),
    held: agendaRemote(s),
    rd: s.corp.servers.rd,
    hqServer: s.corp.servers.hq,
  };
  if (SIMPLE.forks && k > 1) return { actions: forkCandidates(m, k, scoreFirst), reflex: false };
  const out: GameAction[] = [];
  const add = (a: GameAction | undefined) => {
    if (a && out.length < k && !out.some(b => sameAction(a, b))) out.push(a);
  };
  if (line) add(line);
  if (terminal.length && s.corp.clicks === 1) add(engineAction({ ...ctx, legal: terminal }, m.floor));
  for (const name of SIMPLE.steps) {
    if (out.length >= k) break;
    const a = STEPS[name]?.(m);
    add(a);
    // A card the engine also lets the Corp install faceup (BANGUN's agendas): that form beside it, for the look-ahead to price
    if (k > 1 && a?.type === 'INSTALL_CARD' && !a.faceUp)
      add(find(ctx, b => b.type === 'INSTALL_CARD' && b.faceUp === true && b.cardInstanceId === a.cardInstanceId && b.targetServerId === a.targetServerId && b.asNewRemote === a.asNewRemote && !b.trashFirst?.length));
  }
  if (!out.length) add(find(ctx, a => a.type === 'GAIN_CREDIT') ?? find(ctx, a => a.type === 'DRAW_CARD') ?? endTurn);
  // Kinds the steps never propose, behind the steps' picks for the look-ahead to price (switches, off by default)
  if (k > 1) for (const a of extraCandidates(m)) if (!out.some(b => sameAction(a, b))) out.push(a);
  return { actions: out, reflex: false };
}

/** A legal use of an installed card whose ability trades agendas for advancement counters (CardAI agendaCounters). */
function agendaCountersUse(s: GameState, a: GameAction): boolean {
  if (a.type !== 'USE_ABILITY') return false;
  const card = findInstalled(s, a.cardInstanceId);
  return !!card && !!agendaCountersOf(card.cardCode);
}

/**
 * agendaCounters: the line's next action, when an installed agenda still short of its requirement can take counters and
 * an agenda in HQ or facedown in Archives can be traded: the card's rez when it is unrezzed (rezTiming.ts rezAllowed never
 * rezzes it on its own: the rez serves this use alone), else its use.
 */
function agendaCountersLine(ctx: Ctx): GameAction | undefined {
  const s = ctx.view;
  const target = agendaCountersTarget(s);
  if (!target || advancementRequirement(s, target) - target.advancementCounters <= 0) return undefined;
  for (const a of ctx.legal) {
    if (a.type !== 'USE_ABILITY' && a.type !== 'REZ_CARD') continue;
    const card = findInstalled(s, a.cardInstanceId);
    const fact = card && agendaCountersOf(card.cardCode);
    if (fact && tradableAgendas(s, fact) > 0) return a;
  }
  return undefined;
}

/** The installed agenda an agendaCounters line advances: the one with the fewest counters left to its requirement (one still short first). */
function agendaCountersTarget(s: GameState): CardInstance | undefined {
  const left = (c: CardInstance) => advancementRequirement(s, c) - c.advancementCounters;
  const installed = Object.values(s.corp.servers).flatMap(v => v.root).filter(isAgenda);
  return installed.sort((a, b) => Number(left(a) <= 0) - Number(left(b) <= 0) || left(a) - left(b))[0];
}

/** Agendas the line can reveal: up to `trash` from HQ (facedown in Archives once trashed, engine corpTrashFromHQ) plus those already facedown there, up to `reveal`. */
function tradableAgendas(s: GameState, fact: NonNullable<ReturnType<typeof agendaCountersOf>>): number {
  return Math.min(fact.reveal, Math.min(fact.trash, s.corp.hq.filter(isAgenda).length) + s.corp.archives.faceDown.filter(isAgenda).length);
}

/**
 * agendaCounters: the line's answer to the card's own prompts, when an installed agenda can take the counters: trash HQ's
 * agendas, reveal facedown agendas, place each counter on the target agenda. Undefined leaves the prompt to the chain.
 */
function agendaCountersAnswer(s: GameState): GameAction | undefined {
  const p = activePrompt(s);
  if (!p || p.side !== 'corp' || p.kind !== 'effect_cards') return undefined;
  const fact = agendaCountersOf(p.source.cardCode);
  const target = fact && agendaCountersTarget(s);
  if (!fact || !target) return undefined;
  const agenda = (id: string) => [...s.corp.hq, ...s.corp.archives.faceDown].some(c => c.instanceId === id && isAgenda(c));
  const step = p.source.step;
  const pick =
    step === fact.steps.trash || step === fact.steps.reveal ? p.candidateIds.filter(agenda).slice(0, p.max)
    : step === fact.steps.place && p.candidateIds.includes(target.instanceId) ? [target.instanceId]
    : undefined;
  if (!pick || pick.length < p.min) return undefined;
  return { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: pick } };
}

/** The look-ahead's extra candidates (rezOwn, advanceExtra): at most one of each, keeping the money floor. */
function extraCandidates(m: Main): GameAction[] {
  const { ctx, s, floor } = m;
  const out: GameAction[] = [];
  const payable = (spend: number) => m.credits - spend >= floor;
  if (SIMPLE.rezOwn) {
    const rez = ctx.legal
      .filter((a): a is Extract<GameAction, { type: 'REZ_CARD' }> => a.type === 'REZ_CARD')
      .map(a => ({ a, card: findInstalled(s, a.cardInstanceId) }))
      .filter(x => x.card && !isIce(x.card) && (isUpgrade(x.card) || (isAsset(x.card) && !isTrap(x.card.cardCode))))
      .map(x => ({ a: x.a, cost: safeRezCost(s, x.card!) }))
      .filter(x => payable(x.cost))
      .sort((p, q) => p.cost - q.cost)[0];
    if (rez) out.push(rez.a);
  }
  if (SIMPLE.twoTurn && m.remote && m.remote.ice.length && openRemote(m.remote) && !locked(s, m.remote)) {
    const next = s.corp.maxClicks + Math.max(0, s.corp.clicks - 1);
    const ag = m.agendasInHq.filter(c => advancementRequirement(s, c) <= next).sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b))[0];
    const a = ag && installTo(ctx, ag, m.remote);
    if (a) out.push(a);
  }
  if (SIMPLE.advanceExtra) {
    const adv = ctx.legal
      .filter((a): a is Extract<GameAction, { type: 'ADVANCE_CARD' }> => a.type === 'ADVANCE_CARD')
      .map(a => ({ a, card: findInstalled(s, a.cardInstanceId) }))
      .filter(x => x.card && !isAgenda(x.card) && payable(1))
      .map(x => ({ a: x.a, worth: placedCounterWorth(s, x.card!) }))
      .sort((p, q) => q.worth - p.worth)[0];
    if (adv) out.push(adv.a);
  }
  return out;
}

type Fork = 'agenda' | 'remoteIce' | 'centralIce' | 'money' | 'support';

/** Which strategic fork an action is: an agenda line, remote ice, central ice, money (credits, draw), or a support play. */
function forkOf(s: GameState, a: GameAction): Fork {
  if (a.type === 'ADVANCE_CARD' || a.type === 'SCORE_AGENDA') return 'agenda';
  if (a.type === 'GAIN_CREDIT' || a.type === 'DRAW_CARD') return 'money';
  if (a.type === 'INSTALL_CARD') {
    const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    if (card && isAgenda(card)) return 'agenda';
    if (card && isIce(card)) return a.asNewRemote || (a.targetServerId && !isCentral(a.targetServerId)) ? 'remoteIce' : 'centralIce';
    if (card && CARD_PROFILES[card.cardCode]) return 'money';
    return 'support';
  }
  if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') {
    const r = netCredits(s, a);
    return r && r.net >= 2 ? 'money' : 'support';
  }
  return 'support';
}

/**
 * Path B candidates (forks): the first action each step offers per fork, in step order (the rules' own pick first),
 * a fork the steps didn't offer filled in where it can be (the agenda into the scoring remote, the remote's best ice, the
 * thinnest central's ice, the best money click, the best support play), at most `k`. The look-ahead chooses among them.
 */
function forkCandidates(m: Main, k: number, scoreFirst?: GameAction): GameAction[] {
  const s = m.s;
  const byFork = new Map<Fork, GameAction>();
  const order: GameAction[] = [];
  const add = (a: GameAction | undefined) => {
    if (!a || order.some(b => sameAction(a, b))) return;
    const f = forkOf(s, a);
    if (byFork.has(f)) return;
    byFork.set(f, a);
    order.push(a);
  };
  add(scoreFirst);
  for (const name of SIMPLE.steps) add(STEPS[name]?.(m));
  // Fill the forks the steps left out
  if (!byFork.has('agenda') && m.agendasInHq.length && m.remote && openRemote(m.remote) && m.remote.ice.length) {
    const ag = [...m.agendasInHq].sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b))[0];
    add(installTo(m.ctx, ag, m.remote));
  }
  if (!byFork.has('remoteIce') && m.iceInHq.length) add(bestIceFor(m.ctx, m.remote ?? 'new', m.iceInHq)?.action);
  if (!byFork.has('centralIce') && m.iceInHq.length) {
    const central = [m.hqServer, m.rd].sort((a, b) => a.ice.length - b.ice.length)[0];
    add(bestIceFor(m.ctx, central, m.iceInHq, true)?.action);
  }
  if (!byFork.has('money')) add(moneyAction(m.ctx) ?? find(m.ctx, a => a.type === 'GAIN_CREDIT'));
  if (!byFork.has('support')) add(engineAction(m.ctx, m.floor));
  if (!order.length) order.push(find(m.ctx, a => a.type === 'GAIN_CREDIT') ?? find(m.ctx, a => a.type === 'END_TURN') ?? fallback(m.ctx.state));
  return order.slice(0, k);
}

function cost(s: GameState, id: string): number {
  const c = [...s.runner.rig.resources].find(x => x.instanceId === id);
  return c ? (cardDef(c).cost ?? 0) : 0;
}

/**
 * The best money click: an econ operation or ability that nets the most, an advance that pays (advancePays), an econ
 * asset to install, else a credit.
 */
function moneyAction(ctx: Ctx): GameAction | undefined {
  const s = ctx.view;
  let best: { a: GameAction; net: number } | undefined;
  for (const a of ctx.legal) {
    const advance = a.type === 'ADVANCE_CARD' && SIMPLE.advancePays;
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY' && !advance) continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const r = netCredits(s, a);
    if (!r) continue;
    // A click spent on it is worth one credit
    const clicks = s.corp.clicks - r.after.corp.clicks;
    // An advance (rule 5.2.6: a click and a credit) also pays what its counter adds to the next turn-start payments
    // (knownIncome 'most': the payments the Corp may take, 9.2.8e), as an advanceable asset's hosted counter does
    const unlocked = advance ? knownIncome(r.after, 'most') - knownIncome(s, 'most') : 0;
    const net = r.net + unlocked - Math.max(0, clicks - 1);
    if (net >= 2 && (!best || net > best.net)) best = { a, net };
  }
  if (best) return best.a;
  // An econ asset into its own remote
  const econ = s.corp.hq.filter(c => isAsset(c) && CARD_PROFILES[c.cardCode]);
  for (const c of econ) {
    const a = assetInstall(ctx, c);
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
    const twice = (v: ServerState | undefined) => SIMPLE.upgradeOnce && !!v && v.root.some(x => x.cardCode === c.cardCode);
    const a = (remote && !twice(remote) && installTo(ctx, c, remote)) || (!twice(s.corp.servers.hq) ? installTo(ctx, c, s.corp.servers.hq) : undefined);
    if (a) return a;
  }
  // Other assets into their own remote (not traps: those wait as bluffs below)
  for (const c of hq.filter(c => isAsset(c) && !isTrap(c.cardCode))) {
    if (s.corp.credits - safeRezCost(s, c) < floor - SIMPLE.floorAbove) continue;
    const a = assetInstall(ctx, c);
    if (a) return a;
  }
  // Other operations and abilities that do something, keeping the floor
  let bestOp: { a: GameAction; score: number } | undefined;
  for (const a of ctx.legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const r = netCredits(s, a);
    if (!r || r.after.corp.credits < Math.min(floor, s.corp.credits) - (SIMPLE.engineBest ? 0 : 2)) continue;
    if (r.after.corp.credits < 0) continue;
    if (!didSomething(s, r.after)) continue;
    if (!SIMPLE.engineBest) return a;
    const score = opWorth(s, r.after);
    if (!bestOp || score > bestOp.score) bestOp = { a, score };
  }
  if (bestOp) return bestOp.a;
  // Traps as bluffs into their own remote while the money is spare
  for (const c of hq.filter(c => isAsset(c) && isTrap(c.cardCode))) {
    if (s.corp.credits < floor) break;
    const a = assetInstall(ctx, c);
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
      // Match point (rezTiming.ts matchPointRez): the run can win the Runner the game
      const atMatch = SIMPLE.rootRez && SIMPLE.matchRez ? matchPointRez(state, card) : null;
      if (atMatch === 'rez') return rez;
      if (atMatch === 'pass') continue;
      if (SIMPLE.bypassRez && run.icePosition !== null && !rezEffectOf(card.cardCode) && bypassedOnRez(state, server, run.icePosition, card)) continue;
      const need = iceNeed(state, card);
      const budget = runBudget(state, serverId);
      const stops = need === BLOCK || need > budget;
      const subs = safeSubs(state, card);
      const blocks = subs.some(l => safeBlocks(state, l, card));
      // Something to protect?
      const empty = server.isRemote && server.root.length === 0;
      if (empty) continue;
      // An agenda behind it: rez whatever the Corp can pay for (v1: whatever stops, taxes or fires)
      if (stakes && (SIMPLE.stakesRezAll || stops || need > 0 || !blocks)) return rez;
      if (stakes) continue;
      if (credits - price < reserve) continue;
      if (serverId === 'archives' && !state.corp.archives.faceDown.some(isAgenda) && !state.corp.archives.faceUp.some(isAgenda) && !stops) continue;
      if (stops || need >= SIMPLE.taxShare * price) return rez;
      // Rez central ice while the money stays near the floor: the Runner pays on every run after this one
      const near = SIMPLE.rezBelowFloor === null ? -SIMPLE.richAbove : SIMPLE.rezBelowFloor;
      if (subs.length && credits - price >= creditFloor(state) - near) return rez;
      // Ice with no run-ending subroutine (damage, tags): rez when cheap
      if (!blocks && price <= 3 && subs.length) return rez;
      continue;
    }
    if (isUpgrade(card)) {
      if (credits - price >= reserve && (stakes || isCentral(serverId))) return rez;
    }
    // Spin Doctor-style "when you rez, draw" assets (Jeff's rule): the Runner came anyway, so the draw costs it a run
    if (isAsset(card) && onRezOnly(card) && credits - price >= reserve) return rez;
  }
  // Run stoppers at the approach to the server (LEO, Event Horizon, Perfect Recall...): beta's priced stopper readings
  if (run.phase === 'approach_server') {
    let best: { action: GameAction; gain: number } | undefined;
    for (const r of safeStops(state)) if (r.fires && (!best || r.gain > best.gain)) best = r;
    if (best) return best.action;
  }
  return null;
}

/** bypassRez: the run bypasses `ice` once it is rezzed (runs.ts bypassesAhead over the ice up to the one approached, read rezzed). */
function bypassedOnRez(state: GameState, server: ServerState, position: number, ice: CardInstance): boolean {
  const up = asRezzed(state, ice);
  const view: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? up : c)) } } } };
  return bypassesAhead(view, view.corp.servers[server.id].ice.slice(0, position + 1), true).has(ice.instanceId);
}

function safeStops(state: GameState): ReturnType<typeof stopReadings> {
  try {
    return stopReadings(state);
  } catch {
    return [];
  }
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
