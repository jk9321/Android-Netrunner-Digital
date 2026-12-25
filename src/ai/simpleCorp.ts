import {
  CardInstance,
  GameAction,
  GameState,
  ServerState,
  activePrompt,
  advancementRequirement,
  cardDef,
  availableCredits,
  findLegalAction,
  getLegalActions,
  isLegalAction,
  rezCostOf,
  hasKeyword,
  sameNameUniques,
  virusCountersInPlay,
  iceSubtypes,
  iceStrength,
  getCardScript,
} from '../core';
import { runDestination } from '../core/engine/priority';
import { trashCost } from '../core/engine/cardEffects';
import { Agent, ScoredAction } from './agent';
import { agentDecision, frameKeys } from './pricing';
import { progress, stateEntries, stealWins } from './valueModel';
import { inDecision } from './handValues';
import { agendaRemote, scoringRemoteNow } from './board';
import { answerPrompt, answerWithout } from './prompts';
import { settled, simulate } from './promptOutcome';
import { isTerminalPlay } from './bestClick';
import { type SearchBudget, risksTheGame, scoreBesidePlan, scoreNowPlan, winFromStartAction, winNowAction } from './winNow';
import { NEXT_TURN_WIN, keepKill, killBegun, killSetups, winsFromStart } from './nextTurnWin';

import { PlanMemory, corpDecisionView, countHonest, planTurn, promptCardsInPlace } from './turnPlanner';
import { chargeMeter, meterMark, meterSince, type MeterWork } from './workMeter';
import { type ReplyCall, corpKnownRdSlots, replySampled } from './runnerReply';
import { GameRunner } from './playout';
import { HeuristicRunnerAI } from './runnerAI';
import { plan } from './pricing';
import { keptActions } from './corp/legal';
import { reachablePoints, stakeServer } from './corp/pools';
import { stopReadings } from './corp/rez';
import { type OwnTurnTrigger, onRezOnly, ownTurnTrigger, rezAllowed, rezForRun } from './rezTiming';
import { breachAccessesTaken } from './accessPrices';
import { isTrap } from './serverOdds';
import { bypassesAhead, counterBreaks, iceCreditNeed } from './iceCosts';
import { runBudget } from './breakPlans';
import { BLOCK, asRezzed, clickBreaks, plannedSubroutines, subroutineBlocks } from './subroutineCosts';
import { CARD_PROFILES } from './cardProfiles';
import { firesOnIceApproach, placedCounterWorth } from './effectValues';
import { CARDS, SYNERGY, agendaCountersOf, bareBonusOf, countersOneUsePlaces, countsIcedRootsOf, placesCountersOf, returnsOnScoreOf, rezEffectOf, turnStartPlacesOf } from './cards';
import { knownIncome } from './nextTurnMoney';
import { pointsToWin, WINNING_SCORE } from '../core/engine/helpers';
import { iceFitsRig, iceNeedNow, lockRezCost, remoteLocked } from './iceFit';
import { threatDamage } from './damageClock';
// The Corp ports prompts.ts reads (rez money, run stands): their one registration
import './corpPortOwners';

/**
 * Clean-sheet Corp: one readable gameplan, no valuation layer of its own.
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
  /** Anti-hoard valve: agendas in HQ, Runner points, or cards left in R&D at which an agenda is jammed anyway. */
  jamHqAgendas: 2,
  jamRunnerPoints: 5,
  jamRdCards: 10,
  /** Jam only into a remote with at least this much ice. */
  jamIce: 2,
  /** Central ice rez: rez when it stops the run, or when the Runner pays at least this share of its rez cost. */
  taxShare: 0.5,
  /** Also rez central ice while the money left stays within this of the floor (null: only when rich, richAbove over it). */
  rezBelowFloor: null as number | null,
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
  /** react: R&D's second ice only while this share of R&D is agendas. */
  rdDenseShare: 0.15,
  /**
   * react (Jeff's rule): when set, R&D's second ice instead waits for the odds that one R&D run finds an agenda,
   * with the rig's extra R&D accesses (breachAccesses: Deva Drone-style diggers) counted, to reach this; null = rdDenseShare.
   */
  rdHitOdds: null as number | null,
  /** Candidates (the steps' top few) the look-ahead ranks; 0 or 1 = rules only. 3 = the path B milestone. */
  lookahead: 3,
  /** B3 (with lookahead): agenda decisions priced after the Corp's next turn (rules) and a second Runner reply. */
  depth2: false,
  /** With lookahead: an agenda install/advance into a remote that passes the hold walk is not searched. */
  protectAgenda: false,
  /** Engine steps the B3 Corp turn may take. */
  depth2Steps: 200,
  /** Free actions (no click) a decision point allows before it only takes clicks. */
  freeLimit: 6,
  /**
   * Assets go behind ice (corp-lessons.md A1): into an iced remote with an empty root (the lightest), not the
   * scoring remote while agendas wait in HQ; a new remote only when there is none.
   */
  assetIced: false,
  /**
   * Wide (Jeff's rule): a deck whose starting decklist holds this many cards whose payoff counts iced remotes with a
   * root card (countsIcedRoots: Flood the Market, Fully Operational; a 1-of must not sway it) puts one ice in
   * front of each remote whose root holds a non-agenda card and no ice (the wide step).
   */
  wideCopies: 3,
  /** The wide plan's steps in order (STEPS); the default is PLAN_STEPS. */
  planSteps: [] as string[],
  /**
   * Wide plan: iced remotes left standing with an empty root before the next ice opens a new remote (brief step 2, the
   * checkpoint Corp's cap kept by the brief: ice doesn't run ahead of the cards). A learnable setting: how far ice may run
   * ahead depends on the draw rate of root cards, which no single board gives.
   */
  planOpenIce: 2,
  /** With the look-ahead: a rez of an installed asset or upgrade (not a trap) on the Corp's own turn joins the candidates (A4). */
  rezOwn: false,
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
};

const typeOf = (c: CardInstance): string => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const isIce = (c: CardInstance) => typeOf(c) === 'ice';
const isAsset = (c: CardInstance) => typeOf(c) === 'asset';
const isUpgrade = (c: CardInstance) => typeOf(c) === 'upgrade';
const isCentral = (id: string) => id === 'hq' || id === 'rd' || id === 'archives';
const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);


/**
 * An error a read below swallowed (its fallback answer stands), counted by where. Under vitest it is thrown, so a test
 * meets it, unless SIMPLE_SWALLOW_OK is set.
 */
export const swallowedCounts: Record<string, number> = {};
function swallowed(where: string, err: unknown): void {
  swallowedCounts[where] = (swallowedCounts[where] ?? 0) + 1;
  if (typeof process !== 'undefined' && process.env?.VITEST && !process.env?.SIMPLE_SWALLOW_OK) throw err;
}

/**
 * Credits the Runner needs to get past `ice`, read as rezzed, in the run under way (iceCosts.ts iceCreditNeed; BLOCK: it can't).
 * The Runner's ice trashers are left out on purpose (iceTrashOn: Arruaceiras Crew), so low ice on a central is rezzed all the same; the hold
 * count (corp/hold.ts) does count them, so the two can differ on such an ice.
 */
function runIceNeed(state: GameState, ice: CardInstance): number {
  try {
    return iceCreditNeed(state, asRezzed(state, ice));
  } catch (err) {
    swallowed('runIceNeed', err);
    return 0;
  }
}

/** Credits to rez the unrezzed ice on a server. */
function rezMoney(s: GameState, server: ServerState | undefined): number {
  if (!server) return 0;
  return server.ice.filter(c => !c.isRezzed).reduce((n, c) => n + safeRezCost(s, c), 0);
}

function safeRezCost(s: GameState, c: CardInstance): number {
  try {
    return rezCostOf(s, c);
  } catch (err) {
    swallowed('rezCost', err);
    return cardDef(c).cost ?? 0;
  }
}

/** A remote that can take an agenda: no agenda or asset in its root. */
const openRemote = (v: ServerState) => v.root.every(c => isUpgrade(c));
/**
 * Whether the Runner can't get into `server` next turn, with the ice the Corp can afford to rez after spending down to
 * `creditsAfter`: beta's Runner-turn hold walk (iceFit.ts remoteLocked, the one owner).
 */
export function locked(s: GameState, server: ServerState, creditsAfter = s.corp.credits): boolean {
  return remoteLocked(s, server.id, s.corp.credits - creditsAfter);
}

/**
 * Credits promised to the scoring remote: the cheapest rez set that holds it over the Runner's next turn (iceFit.ts
 * lockRezCost, the hold walk), or (when none the Corp can pay for holds) its rez money.
 */
function remoteMoney(s: GameState, server: ServerState | undefined): number {
  const lock = server ? lockRezCost(s, server.id) : Infinity;
  return Number.isFinite(lock) ? lock : rezMoney(s, server);
}

/** The credit floor: the scoring remote's lock money + 3, within [floorMin, floorMax]. */
export function creditFloor(s: GameState): number {
  const r = scoringRemoteNow(s) ?? undefined;
  return Math.min(SIMPLE.floorMax, Math.max(SIMPLE.floorMin, remoteMoney(s, r) + SIMPLE.floorAbove));
}

const sameAction = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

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
  /** find() asks this instead of searching `legal`, with the same answer: only where `legal` is worked out on demand (rulesIceServers). */
  first?: (pred: (a: GameAction) => boolean) => GameAction | undefined;
  freeOk: boolean;
  /** In a look-ahead playout: the win and score searches stay near (winNow.ts winNowAction). */
  near: boolean;
  /** Successful Runner runs on HQ and R&D over its last two turns (what the Runner is hitting). */
  hits: { hq: number; rd: number };
}

function find(ctx: Ctx, pred: (a: GameAction) => boolean): GameAction | undefined {
  return ctx.first ? ctx.first(pred) : ctx.legal.find(pred);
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

/**
 * The Corp's starting decklist holds at least `SIMPLE.wideCopies` cards that count iced remotes with a root card: every
 * zone (it knows its deck list, never R&D's order), so the plan holds once copies are played (Archives: a deck built on
 * them has its ways back) and one copy is no plan to build around. Exported for tests/simpleCorpWide.test.ts.
 */
export const deckCountsIcedRoots = (s: GameState): boolean => startingCorpCards(s).filter(c => countsIcedRootsOf(c.cardCode)).length >= SIMPLE.wideCopies;

/**
 * The Corp's starting decklist: every Corp card made at setup sits in one of these zones all game (a played operation goes
 * to Archives as it is played, or to the play area as a lockdown), so a count over them never changes mid-game.
 */
function startingCorpCards(s: GameState): CardInstance[] {
  const corp = s.corp;
  const installed = Object.values(corp.servers).flatMap(v => [...v.ice, ...v.root]);
  const away = [...s.runner.scoreArea, ...s.removedFromGame, ...(s.setAside ?? []), ...installed.flatMap(c => c.hostedCards ?? [])].filter(c => cardDef(c).side_code === 'corp');
  return [...corp.hq, ...corp.rd, ...corp.archives.faceUp, ...corp.archives.faceDown, ...installed, ...corp.scoreArea, ...(corp.lockdown ? [corp.lockdown] : []), ...away];
}

/** A card whose payoff places advancement counters by the full remotes (Flood the Market: countsIcedRoots with placesCounters). */
const scoresOffFullRemotes = (code: string): boolean => countsIcedRootsOf(code) && !!placesCountersOf(code);
/** The iced-root payoff that pays out (Fully Operational), not the one that places counters (Flood the Market). */
const icedRootsPayoff = (code: string): boolean => countsIcedRootsOf(code) && !placesCountersOf(code);

/**
 * The wide plan's two deck facts (Jeff's deck trait rule), read from the starting decklist like every trait:
 * the deck scores off full remotes (SIMPLE.wideCopies copies of a scoresOffFullRemotes card, an identity that takes a card
 * back from Archives on each score counting as 3 while the deck holds one), and three scores win it (three of its
 * lowest-point agenda reach the Corp's winning score: every agenda a three-pointer at 7).
 */
export function widePlanDeck(s: GameState): boolean {
  const cards = startingCorpCards(s);
  const copies = cards.filter(c => scoresOffFullRemotes(c.cardCode)).length;
  if (!copies || copies + (returnsOnScoreOf(s.corp.identity.cardCode) ? 3 : 0) < SIMPLE.wideCopies) return false;
  const points = cards.filter(isAgenda).map(c => cardDef(c).agenda_points ?? 0);
  return points.length > 0 && 3 * Math.min(...points) >= pointsToWin(s, 'corp');
}

/**
 * An engine card: a non-trap asset that acts as the Corp's turn begins or as its discard phase ends (its card script's
 * turn_begins or discard_phase_ends trigger): Bladderwort, Phật Gioan Baotixita, Cohort Guidance Program.
 */
const engineCard = (c: CardInstance): boolean => {
  const on = getCardScript(c.cardCode)?.triggers;
  return typeOf(c) === 'asset' && !isTrap(c.cardCode) && !!(on?.turn_begins || on?.discard_phase_ends);
};
/** An engine card that acts as the Corp's discard phase ends (rezzed at the end of the Corp's turn), not as it begins. */
const endsTurn = (c: CardInstance): boolean => !!getCardScript(c.cardCode)?.triggers?.discard_phase_ends;
/**
 * The engine deck's trait (Jeff's deck trait rule, read from the starting decklist like every trait): SIMPLE.wideCopies
 * copies of an engine card that damages the Runner on the Corp's own turn (its CardAI corpTurnDamage, the damage clock's
 * fact). On for the AU Co. lists that build around Bladderwort and Phật behind ice (and a Hyoubu list with three
 * Bladderwort, the same plan); a turn-start asset alone is too wide (most Corps run one) and the damage fact alone takes
 * in a paid ability (Reaper Function). Exported for tests.
 */
export const engineDamageDeck = (s: GameState): boolean =>
  startingCorpCards(s).filter(c => engineCard(c) && CARDS[c.cardCode]?.corpTurnDamage !== undefined).length >= SIMPLE.wideCopies;
/** Remotes holding an engine card in the root. */
const engineHomes = (s: GameState): ServerState[] => remotes(s).filter(v => v.root.some(engineCard));
// The engine plan's numbers, as the frozen script that was tested set them (next-gameplan-1224/script, au-co-plan/play.ts):
// it stops placing engine cards at ENGINE_HOMES engine remotes and digs for them until ENGINE_DIG are out; it digs in place
// of a credit only with DIG_CREDITS or more; and it installs ice whose rez cost is within its credits or DIG_CREDITS,
// whichever is more (ice it can rez by its next turn's money)
const ENGINE_HOMES = 3;
const ENGINE_DIG = 2;
const DIG_CREDITS = 5;

/**
 * The credits held back for a kill: the play cost of an operation in HQ whose damage on the Corp's turn (damageClock
 * threatDamage, the clock's one reader of what a Corp card deals there) is more than the Runner's grip (rule 10.4.4:
 * flatlined on damage beyond the grip); 0 when none.
 */
function killMoney(s: GameState): number {
  let keep = 0;
  for (const c of s.corp.hq) {
    if (typeOf(c) !== 'operation' || threatDamage(s, c.cardCode, true) <= s.runner.grip.length) continue;
    keep = Math.max(keep, cardDef(c).cost ?? 0);
  }
  return keep;
}

/** Ice that can end the run on this board: one of its subroutines blocks (subroutineBlocks, the walk's own read). */
const endsRun = (s: GameState, ice: CardInstance): boolean => plannedSubroutines(s, ice).some(sub => subroutineBlocks(s, sub.label, ice));

/**
 * Whether the engine play may stand over the pick: an engine deck (engineDamageDeck), the Corp's own decision on its turn
 * (not a look-ahead playout, which plays today's Corp as the tested script's rollouts did), never in a prompt or a run.
 * Exported for tests.
 */
export const engineOverrides = (state: GameState, view: GameState, playout: boolean): boolean =>
  !playout && view.activePlayer === 'corp' && !view.pendingPrompts.length && !view.activeRun && engineDamageDeck(state);

/** One engine-plan board: the Corp's view, its legal actions, the credits it keeps for a kill, today's pick. */
type EngineBoard = { s: GameState; legal: GameAction[]; keep: number; own: GameAction };

/**
 * The engine card's rez at its window: a turn-start card as the Corp's turn begins (its turn-start step), a discard-phase
 * card once the turn's clicks are spent, with the kill's money kept.
 */
function engineRez({ s, legal, keep }: EngineBoard): GameAction | undefined {
  const card = engineHomes(s)
    .flatMap(v => v.root)
    .find(c => engineCard(c) && !c.isRezzed && (endsTurn(c) ? !s.turnStep && s.corp.clicks === 0 : !!s.turnStep) && s.corp.credits - rezCostOf(s, c) >= keep && legal.some(a => a.type === 'REZ_CARD' && a.cardInstanceId === c.instanceId));
  return card && { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
}

/** The legal install of `card` from HQ into `server` (a new remote when null), trashing nothing. */
const installOf = ({ legal }: EngineBoard, card: CardInstance, server: string | null): GameAction | undefined =>
  legal.find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && !a.trashFirst?.length && (server ? a.targetServerId === server : a.asNewRemote));

/**
 * The ice from HQ to install on `server`, in order: one the Runner's rig can't break (iceFitsRig), then one that ends the
 * run, then one it can rez now, then the strongest; only ice whose rez is within reach (DIG_CREDITS) with the kill's money kept.
 */
function engineIce({ s, keep }: EngineBoard, server: string | null): CardInstance | undefined {
  const have = s.corp.credits;
  const keys = (c: CardInstance) => [iceFitsRig(s, c, server), endsRun(s, c), rezCostOf(s, c) <= have, cardDef(c).strength ?? 0].map(Number);
  // By the keys in turn, each higher first (ties keep HQ's order)
  const order = (a: CardInstance, b: CardInstance) => {
    const [x, y] = [keys(a), keys(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? 0 : y[i] - x[i];
  };
  return s.corp.hq.filter(c => isIce(c) && rezCostOf(s, c) <= Math.max(have, DIG_CREDITS) && have >= keep).sort(order)[0];
}

/** An agenda facedown in an Archives with no ice: ice goes on Archives. */
function guardArchives(b: EngineBoard): GameAction | undefined {
  const { s } = b;
  if (!s.corp.archives.faceDown.some(isAgenda) || s.corp.servers.archives.ice.length) return undefined;
  const ice = engineIce(b, 'archives');
  return ice && installOf(b, ice, 'archives');
}

/**
 * The engine card's home: into the open iced remote the rig breaks least (a discard-phase card first, it grows each turn,
 * and never a second copy of a unique card out already); with no open iced remote, ice on a new remote first, unless HQ
 * has no ice and two agendas (today's pick then stands).
 */
function engineHome(b: EngineBoard): GameAction | undefined {
  const { s } = b;
  const cards = s.corp.hq.filter(engineCard);
  const open = remotes(s).filter(v => v.ice.length && !v.root.length);
  if (open.length) {
    const up = new Set(engineHomes(s).flatMap(v => v.root).map(c => cardDef(c).title));
    const card = [...cards].sort((x, y) => Number(up.has(cardDef(x).title)) - Number(up.has(cardDef(y).title)) || Number(endsTurn(y)) - Number(endsTurn(x)))[0];
    const fits = (v: ServerState) => v.ice.filter(i => iceFitsRig(s, i, null)).length;
    const home = [...open].sort((x, y) => fits(y) - fits(x) || y.ice.length - x.ice.length)[0];
    return cardDef(card).uniqueness && up.has(cardDef(card).title) ? undefined : installOf(b, card, home.id);
  }
  const ice = s.corp.servers.hq.ice.length || s.corp.hq.filter(isAgenda).length < 2 ? engineIce(b, null) : undefined;
  return ice && installOf(b, ice, null);
}

/**
 * Digging: a draw in place of a credit (with DIG_CREDITS or more) or of an engine card installed bare, while fewer than
 * ENGINE_DIG engine cards are out and HQ has room.
 */
function engineDig({ s, legal, own }: EngineBoard): GameAction | undefined {
  const bare = own.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === own.cardInstanceId && engineCard(c));
  if (engineHomes(s).length >= ENGINE_DIG || s.corp.hq.length >= s.corp.handSizeLimit || !(bare || (own.type === 'GAIN_CREDIT' && s.corp.credits >= DIG_CREDITS))) return undefined;
  return legal.find(a => a.type === 'DRAW_CARD');
}

/**
 * The engine deck's play (engineDamageDeck) on the Corp's view, over today's final pick `own`: the engine card's rez at
 * its window first; then, only in place of a click today's Corp spends on a credit, a draw or an install that is no
 * agenda: Archives guarded, the engine card's home (up to ENGINE_HOMES engine remotes), and with no engine card or no ice
 * to put one behind, digging. Wins, scores, advances, operations, agenda installs, prompts and runs stay today's.
 * Undefined: today's pick. Exported for tests/simpleCorpEngine.test.ts.
 */
export function enginePlay(s: GameState, own: GameAction): GameAction | undefined {
  const b: EngineBoard = { s, legal: getLegalActions(s, 'corp'), keep: killMoney(s), own };
  const rez = engineRez(b);
  if (rez) return rez;
  if (s.turnStep || s.corp.clicks < 1) return undefined;
  const inst = own.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === own.cardInstanceId) : undefined;
  if (!(own.type === 'GAIN_CREDIT' || own.type === 'DRAW_CARD' || (inst && !isAgenda(inst)))) return undefined;
  const guard = guardArchives(b);
  if (guard) return guard;
  if (engineHomes(s).length >= ENGINE_HOMES) return undefined;
  if (!s.corp.hq.some(engineCard)) return engineDig(b);
  return engineHome(b) ?? (s.corp.hq.some(isIce) || remotes(s).some(v => v.ice.length && !v.root.length) ? undefined : engineDig(b));
}

/** Remotes with ice in front and nothing in the root: where the plan's next root card goes. */
const openIced = (s: GameState): ServerState[] => remotes(s).filter(v => v.ice.length > 0 && v.root.length === 0).sort((a, b) => a.ice.length - b.ice.length);
/** A legal play of an operation in HQ whose card passes `pred`. */
const playFromHq = (m: Main, pred: (code: string) => boolean): GameAction | undefined =>
  find(m.ctx, a => a.type === 'PLAY_OPERATION_OR_EVENT' && m.hq.some(c => c.instanceId === a.cardInstanceId && pred(c.cardCode)));
/** The steps this deck's main phase follows. */
const stepsOf = (s: GameState): string[] => (widePlanDeck(s) ? SIMPLE.planSteps : SIMPLE.steps);

/** The deck's scoring card (a scoresOffFullRemotes card in its starting decklist), the cheapest if several. */
const scoringCard = (s: GameState): CardInstance | undefined =>
  startingCorpCards(s).filter(c => scoresOffFullRemotes(c.cardCode)).sort((a, b) => (cardDef(a).cost ?? 0) - (cardDef(b).cost ?? 0))[0];
/** Its printed play cost. */
const scoringCardCost = (s: GameState): number => cardDef(scoringCard(s)!).cost ?? 0;
/**
 * The scoring card pays for its play on this board: the counters it places (its placesCounters fact), each worth an advance's
 * basic price ("[click], 1[credit]: Advance 1 installed card", rule 5.2.6f; 1.18.1), are more than its printed cost and the click it is played with. The board
 * where Flood the Market pays is the one where an agenda may score off it rather than be advanced.
 */
function floodPays(s: GameState): boolean {
  const card = scoringCard(s);
  if (!card) return false;
  const counters = placesCountersOf(card.cardCode)?.(s) ?? 0;
  return 2 * counters > (cardDef(card).cost ?? 0) + 1;
}
/**
 * Step 5: the board meets what the scoring card needs for the agenda nearest its score: its counters, with that agenda going
 * into an open iced remote (one more full remote), reach the agenda's advancement requirement. The count comes from the cards.
 */
function boardMet(s: GameState): boolean {
  const card = scoringCard(s);
  if (!card) return false;
  const agendas = startingCorpCards(s).filter(c => isAgenda(c) && !s.corp.scoreArea.includes(c) && !s.runner.scoreArea.includes(c));
  if (!agendas.length) return true;
  const need = Math.min(...agendas.map(c => advancementRequirement(s, c)));
  // The card's own count of full remotes (its placesCounters), one more with that agenda behind open ice
  return (placesCountersOf(card.cardCode)?.(s) ?? 0) + (openIced(s).length ? 1 : 0) >= need;
}
/**
 * Step 3b's reserve: the rez cost of the cheapest unrezzed ice in front of an agenda (a remote holding one, or HQ while it
 * holds one); 0 when no such ice waits.
 */
function agendaIceRez(s: GameState): number {
  const guarded = Object.values(s.corp.servers).filter(v => v.root.some(isAgenda) || (v.id === 'hq' && s.corp.hq.some(isAgenda)));
  const costs = guarded.flatMap(v => v.ice.filter(c => !c.isRezzed).map(c => safeRezCost(s, c)));
  return costs.length ? Math.min(...costs) : 0;
}
/**
 * The open iced remotes an agenda may go behind (rulings 1 and 2b: the Corp keeps the money to rez the ice in front of an
 * agenda): those whose unrezzed ice the credits pay to rez (a root install costs nothing), lightest first.
 */
const agendaHomes = (m: Main): ServerState[] =>
  openIced(m.s).filter(v => m.credits >= v.ice.filter(c => !c.isRezzed).reduce((n, c) => n + safeRezCost(m.s, c), 0));
/** The pay-out card's play `a` pays now (moneyNet at the money step's own bar). */
const payoutPays = (m: Main, a: GameAction): boolean => (moneyNet(m.ctx, a) ?? -Infinity) >= MONEY_PAYS;
/**
 * The wide plan's take-back (Precision Design's on a score, Corporate Hospitality's, Drafter's): the answer to a Corp card
 * choice among Archives cards only that keeps them (a take-back to HQ, no shuffle intent; the Corp sees its own Archives)
 * that brings back the plan's missing card: a scoring card when HQ holds none, else a pay-out card when HQ holds none.
 * Undefined leaves the usual answer.
 */
function planTakeBack(state: GameState): GameAction | undefined {
  if (!widePlanDeck(state)) return undefined;
  const prompt = activePrompt(state);
  // A question that sends the chosen cards elsewhere (Spin Doctor shuffles them into R&D) is no take-back
  if (prompt?.side !== 'corp' || prompt.kind !== 'effect_cards' || prompt.source.shuffle) return undefined;
  const archives = [...state.corp.archives.faceUp, ...state.corp.archives.faceDown];
  const shown = prompt.candidateIds.map(id => archives.find(c => c.instanceId === id));
  if (!shown.length || shown.some(c => !c)) return undefined;
  const want = [scoresOffFullRemotes, icedRootsPayoff].find(fact => !state.corp.hq.some(c => fact(c.cardCode)) && shown.some(c => fact(c!.cardCode)));
  const pick = want && shown.find(c => want(c!.cardCode));
  if (!pick) return undefined;
  return getLegalActions(state, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && !a.choice.trashFirst?.length && a.choice.cardInstanceIds.length === 1 && a.choice.cardInstanceIds[0] === pick.instanceId);
}
/** Step 2: the next ice opens a new remote while fewer than SIMPLE.planOpenIce stand open. */
const openingIce = (m: Main): GameAction | undefined =>
  m.iceInHq.length && openIced(m.s).length < SIMPLE.planOpenIce ? bestIceFor(m.ctx, 'new', m.iceInHq, true)?.action : undefined;
/**
 * Step 6: the agenda nearest its score into an open iced remote as the last root before a paid score: the scoring card in HQ
 * would place its requirement on it next turn (its placesCounters on the board after the install), and the credits now plus
 * next turn's known income pay the card. A score that fits this turn was the candidates' reflex already.
 */
function tableForScore(m: Main): GameAction | undefined {
  const card = m.hq.find(c => scoresOffFullRemotes(c.cardCode));
  const home = agendaHomes(m)[0];
  if (!card || !home || !m.agendasInHq.length) return undefined;
  if (m.credits + knownIncome(m.s) < (cardDef(card).cost ?? 0)) return undefined;
  for (const ag of [...m.agendasInHq].sort((a, b) => advancementRequirement(m.s, a) - advancementRequirement(m.s, b))) {
    const a = installTo(m.ctx, ag, home);
    const after = a && settledOnce(m.ctx.view, a);
    if (after && (placesCountersOf(card.cardCode)?.(after) ?? 0) >= advancementRequirement(after, ag)) return a;
  }
  return undefined;
}
/** The advance step's pick: the next advance on the agenda the scoring remote holds, when the money and the guard allow it. */
function advanceStep(m: Main): GameAction | undefined {
  if (!m.held) return undefined;
  const ag = m.held.root.find(isAgenda)!;
  const left = advancementRequirement(m.s, ag) - ag.advancementCounters;
  const adv = find(m.ctx, a => a.type === 'ADVANCE_CARD' && a.cardInstanceId === ag.instanceId);
  if (!adv || left <= 0 || m.credits - 1 < remoteMoney(m.s, m.held)) return undefined;
  if (left > m.s.corp.clicks && SIMPLE.advanceGuard !== 'off' && (SIMPLE.advanceGuard === 'bare' ? !m.held.ice.length : !locked(m.s, m.held, m.credits - 1))) return undefined;
  if (left > m.s.corp.maxClicks || m.credits - 1 >= m.floor || left <= m.s.corp.clicks) return adv;
  return undefined;
}
/**
 * On a plan deck a by-hand advance waits for the set-up steps (advanceLate, above the plain draw and credit clicks), except
 * an advance that keeps its place: the agenda scores this turn with it, or scoring it
 * next turn (the rest of its counters in one turn's clicks) wins the game or leaves the Corp one agenda from the win.
 */
function advanceKeepsPlace(m: Main): boolean {
  const ag = m.held?.root.find(isAgenda);
  if (!ag) return true;
  const left = advancementRequirement(m.s, ag) - ag.advancementCounters;
  if (left <= m.s.corp.clicks) return true;
  if (left - 1 > m.s.corp.maxClicks) return false;
  // On the 7-point scale (progress), so an identity that moves the win target counts
  const after = progress(m.s, 'corp') + (cardDef(ag).agenda_points ?? 0);
  const most = Math.max(0, ...startingCorpCards(m.s).filter(isAgenda).map(c => cardDef(c).agenda_points ?? 0));
  return after >= WINNING_SCORE || after + most >= WINNING_SCORE;
}
/** The look-ahead's agenda offer on a plan deck: the agenda nearest its score as a root behind open ice (step 6: offered, not ruled). */
function planAgendaRoot(m: Main): GameAction | undefined {
  const home = agendaHomes(m)[0];
  if (!home || !m.agendasInHq.length) return undefined;
  const ag = [...m.agendasInHq].sort((a, b) => advancementRequirement(m.s, a) - advancementRequirement(m.s, b))[0];
  return installTo(m.ctx, ag, home);
}

/** Where an asset goes (assetIced): the lightest iced remote with an empty root, else a new remote. */
function assetInstall(ctx: Ctx, card: CardInstance): GameAction | undefined {
  const plan = widePlanDeck(ctx.view);
  if (SIMPLE.assetIced || plan) {
    const s = ctx.view;
    // The plan keeps no scoring remote: an asset takes any open ice (an agenda that scores or is tabled this turn took it first: table)
    const keep = !plan && s.corp.hq.some(isAgenda) ? scoringRemoteNow(s) : null;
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

/**
 * The board after `a` with its prompts answered (promptOutcome.ts settled), once per board, action and pricing frame: one
 * decision asks the same play several times (netCredits, turnScore, rezCostsScore), and settled is a function of
 * those three, so a repeat ask is served the board the first one made (the caller reads it, never edits it). The play uses only
 * cards the Corp holds or knows (sureAnswer).
 */
const settledPlays = new WeakMap<GameState, Map<string, { after: GameState | null; work: MeterWork }>>();
function settledOnce(state: GameState, a: GameAction): GameState | null {
  const keys = frameKeys();
  const key = `${JSON.stringify(a)}|${keys.pricing}|${keys.context}`;
  const plays = stateEntries(settledPlays, state);
  const had = plays.get(key);
  // A repeat ask charges the work meter what the first one cost (workMeter.ts chargeMeter), so the work caps read the same
  if (had) {
    chargeMeter(had.work);
    return had.after;
  }
  const from = meterMark();
  const after = settled(state, a, 'simpleCorp', undefined, sureAnswer(state));
  plays.set(key, { after, work: meterSince(from) });
  return after;
}

/** The cards in R&D whose place the Corp does not know (corpKnownRdSlots): on its view each is one guess of many (10.2.2b). */
const unseenInRd = (s: GameState): Set<string> => {
  const known = corpKnownRdSlots(s);
  return new Set(s.corp.rd.filter((_, i) => !known.has(i)).map(c => c.instanceId));
};

/**
 * Each side's own answer, but the Corp's never uses a card that came to HQ since `from` out of a place in R&D it did not know
 * (unseenInRd), so a play that card would pay for is not there to count on (Sudden Commandment playing an operation it just
 * drew). A card a prompt shows it in R&D is not in HQ, and stays its to pick.
 */
function sureAnswer(from: GameState): (board: GameState) => GameAction {
  const unseen = unseenInRd(from);
  return board => {
    const { side } = activePrompt(board)!;
    const drawn = side === 'corp' ? board.corp.hq.map(c => c.instanceId).filter(id => unseen.has(id)) : [];
    return drawn.length ? answerWithout(board, side, new Set(drawn)) : answerPrompt(board, side);
  };
}

/** Credits a played action nets once its prompts are answered (null: the engine refuses it). */
function netCredits(view: GameState, a: GameAction): { after: GameState; net: number } | null {
  const after = settledOnce(view, a);
  if (!after) return null;
  return { after, net: after.corp.credits - view.corp.credits };
}

/**
 * What an action changes in the Corp's next turn-start payments (knownIncome 'most': the payments it may take, 9.2.8e): up
 * for a counter advanced onto an asset it pays for, down for a paying asset trashed or a counter spent.
 */
const incomeChange = (before: GameState, after: GameState): number => knownIncome(after, 'most') - knownIncome(before, 'most');

const installedCount = (s: GameState): number => Object.values(s.corp.servers).reduce((n, v) => n + v.ice.length + v.root.length, 0);

/** Whether a played card or ability did something beyond spending itself: the Runner lost something, the Corp gained. */
function didSomething(before: GameState, after: GameState): boolean {
  if (after.winner === 'corp') return true;
  const r0 = before.runner,
    r1 = after.runner;
  const rig = (r: GameState['runner']) => r.rig.programs.length + r.rig.hardware.length + r.rig.resources.length;
  if (r1.grip.length < r0.grip.length || r1.tags > r0.tags || r1.credits < r0.credits || rig(r1) < rig(r0)) return true;
  if (after.corp.credits > before.corp.credits) return true;
  if (after.corp.score > before.corp.score) return true;
  if (installedCount(after) > installedCount(before)) return true;
  // Cards drawn or fetched into HQ (the played card itself left)
  if (after.corp.hq.length >= before.corp.hq.length) return true;
  return countersDoSomething(before, after);
}

/**
 * Whether the Corp's installed cards hold more counters in all, some of them where they are worth something: advancement
 * counters by the placed-counter owner (effectValues.ts placedCounterWorth: 0 on ice that does nothing with them), any
 * other kind wherever a card's own text put it.
 */
function countersDoSomething(before: GameState, after: GameState): boolean {
  const installed = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
  const others = (c: CardInstance) => Object.values(c.tokens ?? {}).reduce((n, x) => n + (x ?? 0), 0);
  const total = (s: GameState) => installed(s).reduce((n, c) => n + c.advancementCounters + others(c), 0);
  if (total(after) <= total(before)) return false;
  const was = new Map(installed(before).map(c => [c.instanceId, c]));
  return installed(after).some(c => {
    const old = was.get(c.instanceId);
    if (!old) return c.advancementCounters + others(c) > 0;
    const placed = c.advancementCounters - old.advancementCounters;
    return others(c) > others(old) || (placed > 0 && placedCounterWorth(before, old, placed) > 0);
  });
}

/** Whether `ice` fits the rig on `server` (a new remote when none): iceFit.ts iceFitsRig, the one owner. */
export function fits(s: GameState, ice: CardInstance, server?: ServerState | 'new'): boolean {
  return iceFitsRig(s, ice, server && server !== 'new' ? server.id : null);
}

/**
 * The ice in HQ the Corp should put on `server`. A remote: ice that fits the rig first, then the dearest break, a new
 * subtype breaking ties. A central (`cheapest`): light ice, a stop that costs little to rez.
 */
function bestIceFor(ctx: Ctx, server: ServerState | 'new', ice: CardInstance[], cheapest = false): { card: CardInstance; action: GameAction } | undefined {
  const s = ctx.view;
  const have = new Set((server === 'new' ? [] : server.ice).flatMap(c => iceSubtypes(c)));
  let best: { card: CardInstance; action: GameAction; score: number } | undefined;
  for (const card of ice) {
    const action = installTo(ctx, card, server);
    if (!action) continue;
    if (SIMPLE.keepStrength && server !== 'new' && server.ice.length && weakensServer(s, action, card)) continue;
    const rez = safeRezCost(s, card);
    const need = iceNeedNow(s, card);
    const fresh = iceSubtypes(card).some(k => !have.has(k)) ? 1 : 0;
    const score = cheapest ? -rez + (need === BLOCK ? 3 : Math.min(need, 3)) * 0.5 : (need === BLOCK ? 20 : need) + 0.5 * fresh - (rez > s.corp.credits ? 10 : 0);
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
  /** The look-ahead's own agent, playing its lines on. */
  private readonly playout: boolean;
  /** The positions the decision's next-turn questions have left, shared by its playouts (nextTurnWin.ts). */
  private readonly budget: SearchBudget;
  constructor(options: { search?: boolean; playout?: boolean; budget?: SearchBudget } = {}) {
    this.playout = options.playout ?? false;
    this.budget = options.budget ?? { left: 0 };
    this.search = options.search ?? !this.playout;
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
      if (isLegalAction(state, action)) return this.engine(state, view, this.played(state, triggerRez(state, action) ?? action));
      // The view and the board disagree: decide again on the board itself, counted as the old Corp counts it (turnPlanner.ts countHonest)
      countHonest(activePrompt(state) ? 'illegalPrompt' : 'illegalAction');
      const again = inDecision(state, 'corp', () => this.decide(state, state));
      return this.engine(state, view, this.played(state, isLegalAction(state, again) ? again : fallback(state)));
    });
  }

  /**
   * The engine deck's play (enginePlay) over the final pick, the look-ahead's included: the plan was tested as a script
   * that overrode the final pick with no vote for the look-ahead (next-gameplan-1224/script), and its rules are what
   * that test measured, so they stand over the look-ahead's leaf. Only where engineOverrides allows it. The look-ahead's
   * remembered line for the pick it replaced is not followed after: turnPlanner.ts planTurn follows a remembered step only
   * at the board key it was planned for, and the replaced move leaves another board, so the line is dropped there.
   */
  private engine(state: GameState, view: GameState, own: GameAction): GameAction {
    if (!engineOverrides(state, view, this.playout)) return own;
    const mine = inDecision(view, 'corp', () => enginePlay(view, own));
    return mine && isLegalAction(state, mine) ? mine : own;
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
      // A line that wins this turn first, as at the main step: a card's own question can stand in the middle of one
      const win = winFromStartAction(v, this.playout);
      if (win && isLegalAction(state, win)) return win;
      const score = scoreNowPlan(v, this.playout);
      if (score) return score.first;
      // Moon Pool's own prompts on a line that doesn't score this turn (agendaCountersLine)
      const line = agendaCountersAnswer(v);
      if (line && isLegalAction(state, line)) return line;
      const back = planTakeBack(state);
      if (back) return back;
      const answer = keepStrengthAnswer(v, answerPrompt(v, 'corp'));
      return prompt.kind === 'discard' ? keepKill(v, answer, this.search ? { left: NEXT_TURN_WIN.positions } : this.budget) : answer;
    }
    const legal = keptActions(view, getLegalActions(state, 'corp'));
    if (!legal.length) return fallback(state);
    const key = `${state.turnNumber}|${state.corp.clicks}`;
    const freeOk = key !== this.freeKey || this.freeCount < SIMPLE.freeLimit;
    const ctx: Ctx = { state, view, legal, freeOk, near: this.playout, hits: this.hits(state) };
    if (view.turnStep?.kind === 'corp_turn_start') {
      // A win that starts before the draw comes first: the ice's rez money is spent on it
      const win = winFromStartAction(view, this.playout);
      return win && isLegalAction(state, win) ? win : turnStart(ctx);
    }
    if (!this.search || SIMPLE.lookahead < 2) return mainStep(ctx);
    const c = mainCandidates(ctx, SIMPLE.lookahead);
    const budget: SearchBudget = { left: NEXT_TURN_WIN.positions };
    if (!c.wins) addKillSetups(ctx, c, budget);
    if (c.reflex || c.actions.length < 2) return c.actions[0];
    // protectAgenda: the rules' agenda install or advance into a remote that holds over the Runner's next turn (hold walk)
    // stands; the look-ahead's leaf prices an unadvanced installed agenda below the same card in hand
    if (SIMPLE.protectAgenda && agendaIntoHeldRemote(view, c.actions[0])) return c.actions[0];
    const ranked: ScoredAction[] = c.actions.map((action, i) => ({ action, score: c.actions.length - i }));
    const rollout = new SimpleCorpAI({ playout: true, budget });
    // B3: on an agenda decision (an agenda in HQ or installed), each reply sample's end is priced after the Corp's next
    // turn (played by the rules) and one more Runner reply, so no Corp turn goes unpunished at the leaf
    const deep = SIMPLE.depth2 && (view.corp.hq.some(isAgenda) || !!agendaRemote(view));
    const reply = plan().runnerReply ? (b: GameState, leaf: (b: GameState) => number, call?: ReplyCall) => {
      // A kill found at a sample's end is no plan while the line leaves the Runner the steal that wins
      let safe: boolean | undefined;
      return replySampled(b, deep ? (e: GameState) => secondTurnLeaf(e, leaf) : leaf, { ...call, wins: last => winsFromStart(last, b, budget) && (safe ??= !risksTheGame(b)) });
    } : undefined;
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
      // A set-up kill is carried on: its next install, while the win needs one
      const next = state.corp.clicks > 0 && this.budget.left > 0 && killBegun(state) ? killSetups(state, this.budget) : undefined;
      if (next?.install && !next.wait) return [{ action: next.install, score: 1 }];
      const ctx: Ctx = { state, view: state, legal, freeOk: true, near: this.playout, hits: this.hits(state) };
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
  const gr = new GameRunner(end, { corp: new SimpleCorpAI({ playout: true }), runner: new HeuristicRunnerAI({ planner: false }) }, true);
  try {
    for (let i = 0; i < SIMPLE.depth2Steps && !gr.state.winner; i++) {
      if (!gr.step()) break;
      if (gr.state.activePlayer === 'runner' && !gr.state.activeRun && !activePrompt(gr.state)) break;
    }
  } catch (err) {
    swallowed('secondTurn', err);
    return leaf(end);
  }
  const t2 = gr.state;
  if (t2.winner || t2.activePlayer !== 'runner') return leaf(t2);
  return replySampled(t2, leaf, { range: { from: 0, count: 1 } }).mean;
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

/**
 * An upgrade is rezzed on the Corp's own turn by this step only when it places a counter as the turn begins (La Costa
 * Grid, turnStartPlacesOf) or fires when the Runner approaches ice (Mitra Aman, effectValues.ts firesOnIceApproach: the
 * Corp is asked for root cards only at the server, past every ice, 6.9.4e). One whose effect fires on a Corp action is
 * rezzed just before that action (triggerRez), one with a click ability on the score-this-turn line that uses it (winNow.ts
 * steps: The Holo Man); the rest wait for a run (runRez), as rezzing Tranquility Home Grid, Mercia or Malapert early pays
 * their cost before they do anything.
 */
function waitsForRun(card: CardInstance): boolean {
  return isUpgrade(card) && !turnStartPlacesOf(card.cardCode) && !firesOnIceApproach(card);
}

/**
 * triggerRez: the rez that goes just before `action` so an upgrade's own-turn trigger fires on it (rezTiming.ts
 * ownTurnTrigger): an agenda scored from the upgrade's server, a card installed in its root, the action phase's end. Only
 * when the rez is payable and `action` is still legal after it; the next decision plays the action on the new board.
 */
export function triggerRez(state: GameState, action: GameAction): GameAction | undefined {
  const at = (id: string | undefined) => (id ? Object.values(state.corp.servers).find(v => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id)) : undefined);
  let server: ServerState | undefined;
  let fires: OwnTurnTrigger;
  if (action.type === 'SCORE_AGENDA') {
    server = at(action.cardInstanceId);
    fires = 'score';
  } else if (action.type === 'INSTALL_CARD' && action.targetServerId && !action.asNewRemote) {
    const card = state.corp.hq.find(c => c.instanceId === action.cardInstanceId);
    if (!card || isIce(card)) return undefined;
    server = state.corp.servers[action.targetServerId];
    fires = 'install';
  } else if (action.type === 'END_TURN' && state.corp.clicks <= 0) {
    fires = 'endAction';
  } else return undefined;
  const roots = server ? server.root : Object.values(state.corp.servers).flatMap(v => v.root);
  for (const card of roots) {
    if (card.isRezzed || ownTurnTrigger(card) !== fires) continue;
    const rez: GameAction = { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
    if (!isLegalAction(state, rez)) continue;
    if (!rezKeepsMoney(state, card, rezKeep(state))) continue;
    const after = simulate(state, rez);
    if (after && isLegalAction(after, action)) return rez;
  }
  return undefined;
}

/** The credits an own-turn root rez leaves at least: what the agenda remote's ice needs to rez (remoteMoney), at least 2. */
const rezKeep = (s: GameState): number => Math.max(2, remoteMoney(s, agendaRemote(s) ?? undefined));

/**
 * An own-turn root rez that keeps the rez money (turnStart, triggerRez): the card's window (rezTiming.ts rezAllowed) and
 * the credits after the rez at least `keep` (rezKeep); a rez that costs nothing (Mitra Aman) spends no money.
 */
function rezKeepsMoney(s: GameState, card: CardInstance, keep: number): boolean {
  const cost = safeRezCost(s, card);
  return rezAllowed(s, card, keep) && (cost === 0 || s.corp.credits - cost >= keep);
}

/** The points a score-this-turn line takes (scoreNowPlan) if the turn begins from `s` now, with only the cards the Corp holds or knows it draws (10.2.2b). */
function turnScore(s: GameState): number {
  const begun = settledOnce(s, { type: 'START_TURN', player: 'corp' });
  if (!begun) return 0;
  const unseen = unseenInRd(s);
  return scoreNowPlan({ ...begun, corp: { ...begun.corp, hq: begun.corp.hq.filter(c => !unseen.has(c.instanceId)) } })?.points ?? 0;
}

/**
 * Whether a rez before the turn begins gives up points this turn would score `without` it: the credits its advances need, the
 * tag its line needs (Nihilo Agent removes one as the turn begins).
 */
function rezCostsScore(s: GameState, rez: GameAction, without: number): boolean {
  if (!without) return false;
  const after = settledOnce(s, rez);
  return !!after && turnScore(after) < without;
}

/**
 * The turn-start window (rule 5.6.1b): rez assets while the money keeps the agenda's ice rezzable and no score this turn is
 * lost (rezCostsScore), then begin.
 */
function turnStart(ctx: Ctx): GameAction {
  const s = ctx.view;
  if (ctx.freeOk) {
    const keep = rezKeep(s);
    const rezzes = ctx.legal.filter(a => a.type === 'REZ_CARD');
    // The turn's score with no rez: the same for every card asked about here
    let without: number | undefined;
    for (const a of rezzes) {
      const card = findInstalled(s, (a as { cardInstanceId: string }).cardInstanceId);
      if (!card || isIce(card)) continue;
      // Root rezzes by the card's window (rezKeepsMoney): turn-start payers, La Costa Grid, Clearinghouse; other upgrades
      // wait for a run (waitsForRun) or for their own-turn trigger (triggerRez)
      if (waitsForRun(card)) continue;
      if (rezKeepsMoney(s, card, keep) && !rezCostsScore(s, a, (without ??= turnScore(s)))) return a;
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
  /** The remote the Corp is scoring in now (board.ts scoringRemoteNow, the one owner). */
  remote: ServerState | undefined;
  /** The remote holding an installed agenda (board.ts agendaRemote, the one owner): the same remote as `remote` when there is one. */
  held: ServerState | undefined;
  rd: ServerState;
  hqServer: ServerState;
}

/** The board the steps read, the one place it is built. */
const mainOf = (ctx: Ctx, s: GameState, iceInHq: CardInstance[]): Main => ({
  ctx,
  s,
  floor: creditFloor(s),
  credits: s.corp.credits,
  hq: s.corp.hq,
  iceInHq,
  agendasInHq: s.corp.hq.filter(isAgenda),
  remote: scoringRemoteNow(s) ?? undefined,
  held: agendaRemote(s) ?? undefined,
  rd: s.corp.servers.rd,
  hqServer: s.corp.servers.hq,
});

const canRez = (m: Main, server: ServerState | 'new', card: CardInstance) => m.credits - installCost(server) >= Math.min(safeRezCost(m.s, card), SIMPLE.floorMax);

/** Agendas left in R&D per card (the Corp knows its deck's contents, never their order). */
const rdAgendaShare = (s: GameState) => (s.corp.rd.length ? s.corp.rd.filter(isAgenda).length / s.corp.rd.length : 0);
/** Chance one R&D breach meets an agenda: the Corp knows R&D's contents (not its order), the Runner's rig is public. */
function rdHitChance(s: GameState): number {
  const n = s.corp.rd.length;
  const a = s.corp.rd.filter(isAgenda).length;
  const k = Math.min(n, 1 + breachAccessesTaken(s, 'rd', { nextTurn: true }));
  let miss = 1;
  for (let i = 0; i < k; i++) miss *= Math.max(0, n - a - i) / (n - i);
  return 1 - miss;
}
const rdWorthIcing = (s: GameState) => (SIMPLE.rdHitOdds == null ? rdAgendaShare(s) >= SIMPLE.rdDenseShare : rdHitChance(s) >= SIMPLE.rdHitOdds);

/** The agenda in HQ nearest to its score (most points on a tie) into the scoring remote, while that is iced and free. */
function agendaInstall(m: Main): GameAction | undefined {
  const { s, remote, agendasInHq } = m;
  if (!agendasInHq.length || !remote || !openRemote(remote) || !remote.ice.length) return undefined;
  const ag = [...agendasInHq].sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b) || (cardDef(b).agenda_points ?? 0) - (cardDef(a).agenda_points ?? 0))[0];
  return installTo(m.ctx, ag, remote);
}

/** Window: an agenda into the scoring remote when it is locked, or the anti-hoard valve. */
function windowStep(m: Main): GameAction | undefined {
  const { s, remote, agendasInHq, credits, hq } = m;
  if (!remote) return undefined;
  const install = agendaInstall(m);
  if (!install) return undefined;
  if (locked(s, remote, credits)) return install;
  const runnerPts = s.runner.scoreArea.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
  const pressure = agendasInHq.length >= SIMPLE.jamHqAgendas || runnerPts >= SIMPLE.jamRunnerPoints || s.corp.rd.length <= SIMPLE.jamRdCards;
  const full = hq.length >= s.corp.handSizeLimit;
  const jamMoney = Math.min(remoteMoney(s, remote), 4);
  if ((pressure || full) && remote.ice.length >= SIMPLE.jamIce && credits >= jamMoney) return install;
  return undefined;
}

const STEPS: Record<string, Step> = {
  // An installed agenda: v1 advances when next turn can't finish it, the money is spare, or it scores this turn
  advance: m => {
    const a = advanceStep(m);
    return a && widePlanDeck(m.s) && !advanceKeepsPlace(m) ? undefined : a;
  },
  // Wide plan: the by-hand advance the advance step left for after the set-up steps (advanceKeepsPlace)
  advanceLate: m => (widePlanDeck(m.s) ? advanceStep(m) : undefined),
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
    if (m.hqServer.ice.length === 0 && (m.agendasInHq.length > 0 || m.s.turnNumber >= 3)) return bestIceFor(m.ctx, m.hqServer, m.iceInHq, true)?.action;
    return undefined;
  },
  // HQ's first ice while it holds an agenda (Jeff: relief while agendas wait); no R&D cover
  hqFirst: m => {
    if (!m.iceInHq.length || !m.agendasInHq.length || m.hqServer.ice.length) return undefined;
    return bestIceFor(m.ctx, m.hqServer, m.iceInHq, true)?.action;
  },
  // R&D's first, light ice
  rdFirst: m => (m.iceInHq.length && !m.rd.ice.length ? bestIceFor(m.ctx, m.rd, m.iceInHq, true)?.action : undefined),
  // Reaction (Jeff's rule): HQ's second ice (a new subtype) at 2+ agendas or after HQ was hit lately, once the remote has its
  // ice; R&D's second after repeated R&D hits while agendas are dense enough there to make digging pay
  react: m => {
    if (!m.iceInHq.length) return undefined;
    const remoteBuilt = !!m.remote && m.remote.ice.length >= SIMPLE.remoteIce;
    if (m.agendasInHq.length && m.hqServer.ice.length < 2 && (m.agendasInHq.length >= 2 || m.ctx.hits.hq > 0) && remoteBuilt) {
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
  // Wide (deckCountsIcedRoots, and the wide plan's step 2): one ice in front of each bare remote holding a non-agenda card
  wide: m => {
    if (!m.iceInHq.length || !(deckCountsIcedRoots(m.s) || widePlanDeck(m.s))) return undefined;
    const bare = remotes(m.s).find(v => !v.ice.length && v.root.length > 0 && v.root.every(c => !isAgenda(c) && !bareBonusOf(c.cardCode)));
    if (!bare) return undefined;
    // A server's first ice installs for 0 (rule 1.16.6b): no money test
    return bestIceFor(m.ctx, bare, m.iceInHq, true)?.action;
  },
  // Wide plan step 1: HQ and R&D ice by threat (Jeff's rule: react to agendas held and what the Runner hits): HQ's first ice once
  // HQ was hit, its second while agendas wait there and HQ is hit; R&D's first once R&D was hit. Before any HQ hit, HQ's first
  // ice while an agenda waits there, but only ice that stops the rig as it stands (a taxing ice waits for a hit). HQ's ice comes
  // only from the ice the Corp can rez now (canRez), so it doesn't stand unrezzed with an agenda in HQ
  threat: m => {
    if (!m.iceInHq.length) return undefined;
    const { hits } = m.ctx;
    const hqIce = m.hqServer.ice.length;
    if (hits.hq > 0 && hqIce === 0) {
      // None of it rezzable now: no HQ ice this step (R&D's rule below still reads)
      const pick = bestIceFor(m.ctx, m.hqServer, m.iceInHq.filter(c => canRez(m, m.hqServer, c)), true)?.action;
      if (pick) return pick;
    }
    if (hits.hq === 0 && hqIce === 0 && m.agendasInHq.length) {
      const stops = m.iceInHq.filter(c => canRez(m, m.hqServer, c) && (iceFitsRig(m.s, c, m.hqServer.id) || iceNeedNow(m.s, c) === BLOCK));
      const pick = bestIceFor(m.ctx, m.hqServer, stops, true)?.action;
      if (pick) return pick;
    }
    if (hits.hq > 0 && hqIce === 1 && m.agendasInHq.length) {
      const pick = bestIceFor(m.ctx, m.hqServer, m.iceInHq);
      if (pick && canRez(m, m.hqServer, pick.card)) return pick.action;
    }
    if (hits.rd > 0 && !m.rd.ice.length) return bestIceFor(m.ctx, m.rd, m.iceInHq, true)?.action;
    return undefined;
  },
  // Wide plan step 6: an agenda by rule only as the last root before a score paid for next turn
  table: m => tableForScore(m),
  // Wide plan step 2: a root card into an empty iced remote (assetInstall's homes), never a new remote here
  pair: m => {
    for (const c of m.hq.filter(isAsset)) {
      const a = assetInstall(m.ctx, c);
      if (a?.type === 'INSTALL_CARD' && !a.asNewRemote) return a;
    }
    return undefined;
  },
  // Wide plan step 4: the pay-out card (Fully Operational) whenever it pays (moneyNet, the money step's own test)
  flop: m => {
    const a = playFromHq(m, icedRootsPayoff);
    return a && payoutPays(m, a) ? a : undefined;
  },
  // Wide plan step 2 and 5: the next ice opens a new remote while fewer than planOpenIce stand open and the board is short of
  // what the scoring card needs (growIce takes it on the clicks left once it is met)
  firstIce: m => (!boardMet(m.s) ? openingIce(m) : undefined),
  growIce: m => openingIce(m),
  // Wide plan step 3b: a card that draws or installs for its click (Top-Down Solutions), before a credit click, while the money
  // after it still rezzes the cheapest unrezzed ice in front of an agenda, or the pay-out card in HQ pays now
  drawInstall: m => {
    const a = playFromHq(m, code => !!SYNERGY[code]?.gives?.draw && !!SYNERGY[code]?.gives?.install);
    if (!a) return undefined;
    const after = netCredits(m.ctx.view, a)?.after;
    if (!after) return undefined;
    const payout = playFromHq(m, icedRootsPayoff);
    return after.corp.credits >= agendaIceRez(m.s) || (!!payout && payoutPays(m, payout)) ? a : undefined;
  },
  // Wide plan step 3d: the board where the scoring card pays, its play paid, no agenda in HQ: a draw before a credit click
  drawWide: m => {
    if (m.agendasInHq.length || !floodPays(m.s) || m.credits < scoringCardCost(m.s) || m.s.corp.rd.length <= SIMPLE.jamRdCards) return undefined;
    return find(m.ctx, a => a.type === 'DRAW_CARD');
  },
  // A root card whose rez is due now on the Corp's own turn (rezTiming.ts rezAllowed: a click-only asset right before its
  // use, click money with a click left, an upgrade worth it), keeping the floor; a rez costs no click
  rootRez: m => {
    for (const a of m.ctx.legal) {
      if (a.type !== 'REZ_CARD') continue;
      const card = findInstalled(m.s, a.cardInstanceId);
      if (!card || isIce(card) || waitsForRun(card) || !rezAllowed(m.s, card, m.floor)) continue;
      const cost = safeRezCost(m.s, card);
      // Below the floor only a rez that costs nothing (Mitra Aman) or whose use right after it pays back more than the rez
      // (a click-only money asset)
      if (cost === 0 || m.credits - cost >= m.floor || (cost <= m.credits && rezUsePays(m.s, a, card))) return a;
    }
    return undefined;
  },
  purge: m => (virusCountersInPlay(m.s) >= SIMPLE.purgeAt && m.s.corp.clicks >= 3 ? find(m.ctx, a => a.type === 'PURGE_VIRUS') : undefined),
  // v1: a second HQ ice while 2+ agendas wait
  hq2: m => {
    if (!m.iceInHq.length || m.agendasInHq.length < 2 || m.hqServer.ice.length >= 2) return undefined;
    const pick = bestIceFor(m.ctx, m.hqServer, m.iceInHq, true);
    return pick && m.credits - installCost(m.hqServer) >= 3 ? pick.action : undefined;
  },
  // v1: centrals to 2 and the remote to 4 once the remote is built, keeping the floor
  centrals: m => {
    if (!m.iceInHq.length || !m.remote || m.remote.ice.length < SIMPLE.remoteIce) return undefined;
    const central = [m.rd, m.hqServer].filter(v => v.ice.length < SIMPLE.centralIceLate).sort((a, b) => a.ice.length - b.ice.length)[0];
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
  engine: m => engineAction(m.ctx, m.floor),
  // v1: a rich Corp ices deeper
  rich: m => {
    if (m.credits < m.floor + SIMPLE.richAbove || !m.iceInHq.length || !m.remote) return undefined;
    const central = [m.rd, m.hqServer].filter(v => v.ice.length < SIMPLE.centralIceRich).sort((a, b) => a.ice.length - b.ice.length)[0];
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
 * The milestone's order (path B): v1 with hqFirst after trash, and the purge first (it takes all three clicks,
 * so behind any other step it was never offered).
 */
export const SHIP_STEPS = ['purge', 'rootRez', 'advance', 'trash', 'hqFirst', 'cover', 'solvent', 'window', 'build', 'wide', 'hq2', 'centrals', 'engine', 'rich', 'draw', 'money'];
SIMPLE.steps = [...SHIP_STEPS];
/**
 * The wide plan's order (widePlanDeck; brief steps 1-7): centrals by threat, an agenda only as the last root before a paid
 * score, root cards and ice in pairs, the pay-out card when it pays, free installs and paid-for draw-installs before any credit
 * click, money from cards before a plain click (moneyAction), never a second ice on a remote. Scoring this turn is the
 * candidates' reflex (scoreNowPlan), ahead of every step.
 */
export const PLAN_STEPS = ['purge', 'rootRez', 'advance', 'trash', 'threat', 'table', 'pair', 'wide', 'flop', 'firstIce', 'drawInstall', 'engine', 'advanceLate', 'drawWide', 'solvent', 'growIce', 'draw', 'money'];
SIMPLE.planSteps = [...PLAN_STEPS];

/** The steps that install ice from HQ (rulesIceServers runs only these). */
const ICE_STEPS = new Set(['tempo', 'cover', 'hqFirst', 'rdFirst', 'react', 'build', 'buildFit', 'wide', 'threat', 'firstIce', 'growIce', 'hq2', 'centrals', 'archives', 'rich']);

/**
 * Where these rules would install the ice `card` now: the first ice step in SIMPLE.steps order that installs it, on a
 * board with `card` the only ice in HQ (taken from R&D if it is there) and a Corp main phase with a click; the server id
 * ('new' for a new remote), or none when no ice step would install it. The Runner's hits are its last turn's.
 */
export function rulesIceServers(state: GameState, card: CardInstance): string[] {
  const corp = state.corp;
  let view: GameState = corp.hq.some(c => c.instanceId === card.instanceId) ? state : { ...state, corp: { ...corp, hq: [...corp.hq, card], rd: corp.rd.filter(c => c.instanceId !== card.instanceId) } };
  if (view.activePlayer !== 'corp' || view.phase !== 'corp_turn' || view.activeRun || view.pendingPrompts.length || view.turnStep || view.corp.clicks <= 0)
    view = { ...view, activePlayer: 'corp', phase: 'corp_turn', activeRun: null, pendingPrompts: [], turnStep: null, priority: null, corp: { ...view.corp, clicks: Math.max(1, view.corp.clicks) } } as GameState;
  const runs = view.runnerLastTurnRuns ?? [];
  const hits = { hq: runs.filter(r => r.successful && r.server === 'hq').length, rd: runs.filter(r => r.successful && r.server === 'rd').length };
  const ctx: Ctx = {
    state: view,
    view,
    // The ice steps look up single installs (find): the whole list, a board built per move, only if a step reads it
    get legal() {
      return getLegalActions(view, 'corp');
    },
    first: pred => findLegalAction(view, 'corp', pred),
    freeOk: true,
    near: true,
    hits,
  };
  const m = mainOf(ctx, view, [card]);
  for (const name of stepsOf(view)) {
    if (!ICE_STEPS.has(name)) continue;
    const a = STEPS[name]?.(m);
    if (a?.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId) return [a.asNewRemote ? 'new' : (a.targetServerId ?? 'new')];
  }
  return [];
}

function mainStep(ctx: Ctx): GameAction {
  return mainCandidates(ctx, 1).actions[0];
}

/** The main phase's candidates: `reflex`, the first is played unjudged; `wins`, it starts a line that wins this turn. */
interface Candidates {
  actions: GameAction[];
  reflex: boolean;
  wins?: true;
}

/**
 * Adds the plays that set up a kill for next turn (nextTurnWin.ts killSetups) for the look-ahead to judge: the first install,
 * and, where the rules would score at once and the kill is there without the score, a credit in its place. The score is
 * then a candidate like any other.
 */
function addKillSetups(ctx: Ctx, c: Candidates, budget: SearchBudget): void {
  if (ctx.view.corp.clicks <= 0) return;
  const { wait, install } = killSetups(ctx.view, budget);
  const add = (a: GameAction | undefined) => {
    if (!a || !isLegalAction(ctx.state, a) || c.actions.some(b => sameAction(a, b))) return;
    c.actions.push(a);
    c.reflex = false;
  };
  add(install);
  if (wait && c.reflex) add(find(ctx, a => a.type === 'GAIN_CREDIT'));
}

/**
 * The main phase's candidates, best first: a reflex (win now, score now) alone (`reflex`), else the first `k` distinct
 * actions the steps offer in SIMPLE.steps order, then the money fallback. The first is the rules' own pick.
 */
function mainCandidates(ctx: Ctx, k: number): Candidates {
  const s = ctx.view;
  const endTurn = find(ctx, a => a.type === 'END_TURN') ?? fallback(ctx.state);
  const one = (a: GameAction) => ({ actions: [a], reflex: true });
  // Reflexes
  const win = winNowAction(s, ctx.near);
  if (win && isLegalAction(ctx.state, win)) return { ...one(win), wins: true };
  const scoreNow = find(ctx, a => a.type === 'SCORE_AGENDA');
  if (scoreNow) return one(scoreNow);
  const score = scoreNowPlan(s, ctx.near);
  const scoreFirst = score && isLegalAction(ctx.state, score.first) ? score.first : undefined;
  // A score-this-turn line that doesn't win: forced
  if (scoreFirst) return one(scoreFirst);
  // A card that trades agendas for advancement counters (CardAI agendaCounters: Moon Pool) is used only in its line: the
  // card rezzed first when it is not, then its use, the rules' first pick, the look-ahead judging it against the steps'
  // picks; a free action, so also with no click left, beside the turn's end
  const line = ctx.freeOk ? agendaCountersLine(ctx) : undefined;
  if (s.corp.clicks <= 0) return line ? (k > 1 ? { actions: [line, endTurn], reflex: false } : one(line)) : one(endTurn);
  const hq = s.corp.hq;
  // A terminal play (its script ends the action phase whatever clicks are left: Oppo Research; bestClick.ts isTerminalPlay)
  // waits for the last click, where it is offered first as the engine step would pick it
  const terminal = ctx.legal.filter(a => isTerminalPlay(s, a));
  // Such a card's use is the line's alone (above), never a step's generic ability
  const lineUses = ctx.legal.filter(a => agendaCountersUse(s, a));
  // An agenda's own ability used from HQ trashes it (Slash and Burn Agriculture: "reveal and trash this agenda from HQ"),
  // faceup in Archives for the Runner to steal: the uses that score this turn are the score line's (scoreFirst, above), and
  // of the others only an install (Eminent Domain: install and rez 1 card for 5 less) can be worth the agenda
  const installs = (a: GameAction) => installedCount(netCredits(s, a)?.after ?? s) > installedCount(s);
  const agendaUses = ctx.legal.filter(a => a.type === 'USE_ABILITY' && hq.some(c => c.instanceId === a.cardInstanceId && isAgenda(c)) && !installs(a));
  const held = [...terminal.filter(() => s.corp.clicks > 1), ...lineUses, ...agendaUses];
  const stepCtx = held.length ? { ...ctx, legal: ctx.legal.filter(a => !held.includes(a)) } : ctx;
  const m = mainOf(stepCtx, s, hq.filter(isIce));
  const out: GameAction[] = [];
  const add = (a: GameAction | undefined) => {
    if (a && out.length < k && !out.some(b => sameAction(a, b))) out.push(a);
  };
  /** Behind the steps' picks, whatever their number. */
  const addExtra = (a: GameAction) => {
    if (!out.some(b => sameAction(a, b))) out.push(a);
  };
  if (line) add(line);
  if (terminal.length && s.corp.clicks === 1) add(engineAction({ ...ctx, legal: terminal }, m.floor));
  for (const name of stepsOf(s)) {
    if (out.length >= k) break;
    const a = STEPS[name]?.(m);
    add(a);
    // A card the engine also lets the Corp install faceup (BANGUN's agendas): that form beside it, for the look-ahead to price
    if (k > 1 && a?.type === 'INSTALL_CARD' && !a.faceUp)
      add(find(ctx, b => b.type === 'INSTALL_CARD' && b.faceUp === true && b.cardInstanceId === a.cardInstanceId && b.targetServerId === a.targetServerId && b.asNewRemote === a.asNewRemote && !b.trashFirst?.length));
  }
  if (!out.length) add(find(ctx, a => a.type === 'GAIN_CREDIT') ?? find(ctx, a => a.type === 'DRAW_CARD') ?? endTurn);
  // A score beside an upgrade that helps it (The Holo Man), for the look-ahead to price
  const beside = k > 1 ? scoreBesidePlan(s)?.first : undefined;
  if (beside && isLegalAction(ctx.state, beside)) addExtra(beside);
  // Actions the steps left out, behind their picks for the look-ahead to price
  if (k > 1) extraCandidates(m).forEach(addExtra);
  return { actions: out, reflex: false };
}

/** A legal use of an installed card whose ability trades agendas for advancement counters (CardAI agendaCounters). */
function agendaCountersUse(s: GameState, a: GameAction): boolean {
  if (a.type !== 'USE_ABILITY') return false;
  const card = findInstalled(s, a.cardInstanceId);
  return !!card && !!agendaCountersOf(card.cardCode);
}

/**
 * Moon Pool's line: its next action, when an installed agenda still short of its requirement can take counters and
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
    if (fact && tradableAgendas(s, card.cardCode, fact) > 0) return a;
  }
  return undefined;
}

/** The installed agenda an agendaCounters line advances: the one with the fewest counters left to its requirement (one still short first). */
function agendaCountersTarget(s: GameState): CardInstance | undefined {
  const left = (c: CardInstance) => advancementRequirement(s, c) - c.advancementCounters;
  const installed = Object.values(s.corp.servers).flatMap(v => v.root).filter(isAgenda);
  return installed.sort((a, b) => Number(left(a) <= 0) - Number(left(b) <= 0) || left(a) - left(b))[0];
}

/**
 * Agendas the line can reveal: up to `trash` from HQ (facedown in Archives once trashed, engine corpTrashFromHQ) plus those
 * already facedown there, up to the counters one use places (the entry's placesCounters).
 */
function tradableAgendas(s: GameState, code: string, fact: NonNullable<ReturnType<typeof agendaCountersOf>>): number {
  return Math.min(countersOneUsePlaces(code, s), Math.min(fact.trash, s.corp.hq.filter(isAgenda).length) + s.corp.archives.faceDown.filter(isAgenda).length);
}

/**
 * Moon Pool's line: its answer to the card's own prompts, when an installed agenda can take the counters: trash HQ's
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

/**
 * The look-ahead's extra candidates, at most one of each kind: the agenda install windowStep holds back (not locked, no
 * pressure), whose steal risk there against the risk in HQ is the replies' to price; behind their switches a rez
 * (rezOwn) and an advance (advanceExtra) that keep the money floor.
 */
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
  const install = widePlanDeck(s) ? planAgendaRoot(m) : agendaInstall(m);
  if (install) out.push(install);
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

function cost(s: GameState, id: string): number {
  const c = [...s.runner.rig.resources].find(x => x.instanceId === id);
  return c ? (cardDef(c).cost ?? 0) : 0;
}

/** A money play pays when it nets this much over the click a credit would take (moneyAction's bar since v1). */
const MONEY_PAYS = 2;
/** What a money play nets: credits now and next turn-start, a click past the first spent on it worth one credit; null when it can't be played out. */
function moneyNet(ctx: Ctx, a: GameAction): number | null {
  const s = ctx.view;
  const r = netCredits(s, a);
  if (!r) return null;
  const clicks = s.corp.clicks - r.after.corp.clicks;
  return r.net + incomeChange(s, r.after) - Math.max(0, clicks - 1);
}

/**
 * The best money click: an econ operation or ability that nets the most, an advance that pays, an econ
 * asset to install, else a credit.
 */
function moneyAction(ctx: Ctx): GameAction | undefined {
  const s = ctx.view;
  let best: { a: GameAction; net: number } | undefined;
  for (const a of ctx.legal) {
    const advance = a.type === 'ADVANCE_CARD';
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY' && !advance) continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const net = moneyNet(ctx, a);
    if (net != null && net >= MONEY_PAYS && (!best || net > best.net)) best = { a, net };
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

/**
 * `server`'s root already holds a copy of this card that a second one adds nothing to: a unique card, rezzed or not (only one
 * of the two can ever be active, 10.1.1), or a region (the install trashes the one there, 3.6.5d).
 */
const holdsSameCard = (server: ServerState, card: CardInstance): boolean =>
  (!!cardDef(card).uniqueness || hasKeyword(card, 'region')) && server.root.some(c => c.instanceId !== card.instanceId && cardDef(c).title === cardDef(card).title);

/** Step 5: econ assets, upgrades into the scoring remote, other cards that do something, keeping the floor. */
function engineAction(ctx: Ctx, floor: number): GameAction | undefined {
  const s = ctx.view;
  const hq = s.corp.hq;
  // Econ that nets credits (operations, click abilities)
  const money = moneyAction(ctx);
  if (money && money.type !== 'GAIN_CREDIT') return money;
  // Upgrades into the scoring remote (or a central when there is none)
  const remote = scoringRemoteNow(s);
  for (const c of hq.filter(isUpgrade)) {
    if (s.corp.credits < floor) break;
    const into = (v: ServerState) => (holdsSameCard(v, c) ? undefined : installTo(ctx, c, v));
    const a = (remote && into(remote)) || into(s.corp.servers.hq);
    if (a) return a;
  }
  // Other assets into their own remote (not traps: those wait as bluffs below)
  for (const c of hq.filter(c => isAsset(c) && !isTrap(c.cardCode))) {
    if (s.corp.credits - safeRezCost(s, c) < floor - SIMPLE.floorAbove) continue;
    const a = assetInstall(ctx, c);
    if (a) return a;
  }
  // Other operations and abilities that do something, keeping the floor
  for (const a of ctx.legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') continue;
    if (a.type === 'USE_ABILITY' && !ctx.freeOk) continue;
    const r = netCredits(s, a);
    if (!r || r.after.corp.credits < Math.min(floor, s.corp.credits) - 2) continue;
    if (r.after.corp.credits < 0) continue;
    // Not one that gives up more turn-start money than it pays now (Charlotte Caçador cashed for 3 with 4 due)
    const income = incomeChange(s, r.after);
    if (income < 0 && r.net + income <= 0) continue;
    if (!didSomething(s, r.after)) continue;
    return a;
  }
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
  // What the run stakes, read where it takes cards (stakeServer), not where it attacks: the agendas and advanced cards in
  // that root, an agenda in HQ, R&D where a steal wins the Runner the game, and any run that takes from another server than
  // it attacks (Maintenance Access, Eru: past the ice of the server it takes from). A run that breaches nothing stakes nothing
  const to = stakeServer(run);
  const stakes =
    !!to &&
    (to !== serverId ||
      server.root.some(c => isAgenda(c) || c.advancementCounters > 0) ||
      (to === 'hq' && state.corp.hq.some(isAgenda)) ||
      (to === 'rd' && stealWins(state, reachablePoints(state))));
  // Money promised to the agenda's ice elsewhere
  const reserve = held && held.id !== serverId ? remoteMoney(state, held) : 0;
  for (const card of cards) {
    const price = safeRezCost(state, card);
    if (price > credits) continue;
    const rez: GameAction = { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
    if (!isLegalAction(state, rez)) continue;
    if (isIce(card)) {
      // The last stop of a run that takes agendas is made, and a rez that would spend the run's stop is not (rezTiming.ts
      // rezForRun)
      const forRun = rezForRun(state, card);
      if (forRun === 'rez') return rez;
      if (forRun === 'pass') continue;
      // Ice the run bypasses once rezzed (iceCosts.ts bypassesAhead: S-Dobrado, Malandragem...) is not rezzed, as no subroutine
      // of it resolves (6.5.8a); ice with an effect of its own on rez (CardAI rezEffect: Ping's tag) still is
      if (run.icePosition !== null && !rezEffectOf(card.cardCode) && bypassedOnRez(state, server, run.icePosition, card)) continue;
      // A rez that pays the Runner (Saci: 3 credits when its host ice is rezzed, rule 9.2.8, before the encounter) is read
      // with the gift counted once: the Runner's budget grows by it (stops: the toll against that budget), and the tax the
      // rez takes is the toll net of it (need)
      const gift = runnerGift(state, rez);
      const raw = runIceNeed(state, card);
      const need = raw === BLOCK ? BLOCK : raw - gift;
      const budget = runBudget(state, serverId) + gift;
      const stops = raw === BLOCK || raw > budget;
      const subs = safeSubs(state, card);
      const blocks = subs.some(l => safeBlocks(state, l, card));
      // Something to protect?
      const empty = server.isRemote && server.root.length === 0;
      if (empty) continue;
      // An agenda behind it: rez whatever the Corp can pay for (v1: whatever stops, taxes or fires; a run-ending subroutine
      // the Runner can pass for no credits is still a toll in clicks, a bioroid's (Ansel), or in a breaker's hosted
      // counters)
      if (stakes && (stops || need > 0 || !blocks || (raw === 0 && (clickBreaks(state, card) || counterBreaks(state, asRezzed(state, card)))))) return rez;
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
      // One that fires on an ice approach is past every approach here (6.9.4e): it cannot fire on this run
      if (firesOnIceApproach(card)) continue;
      // The rez trashes an active copy of the same unique card (10.1.1): never one in this server, which defends it already;
      // one elsewhere only for a stake here
      const copies = sameNameUniques(state, card);
      if (copies.length && (!stakes || copies.some(c => server.root.includes(c)))) continue;
      if (credits - price >= reserve && (stakes || isCentral(serverId)) && rezForRun(state, card) !== 'pass') return rez;
    }
    // Spin Doctor-style "when you rez, draw" assets (Jeff's rule): the Runner came anyway, so the draw costs it a run. An
    // active copy is no bar: its own draw is spent, and the new one pays again
    if (isAsset(card) && onRezOnly(card) && credits - price >= reserve) return rez;
  }
  // Run stoppers at the approach to the server (LEO, Event Horizon, Perfect Recall...): beta's priced stopper readings
  if (run.phase === 'approach_server') {
    let best: { action: GameAction; gain: number } | undefined;
    for (const r of safeStops(state)) if (r.fires && (!best || r.gain > best.gain)) best = r;
    if (best) return best.action;
    return cashDoomed(state) ?? null;
  }
  return null;
}

/**
 * At the approach to the server (the last Corp window before the breach, rule 6.9.4e): a rezzed card in the root the Runner is
 * about to access and can pay to trash is cashed for its own ability, if that trashes it for credits (Charlotte Caçador).
 */
function cashDoomed(state: GameState): GameAction | undefined {
  const root = state.corp.servers[runDestination(state.activeRun!)]?.root ?? [];
  const pays = (card: CardInstance) => (trashCost(state, card) ?? Infinity) <= availableCredits(state, 'runner', { kind: 'trash', card });
  const doomed = new Set(root.filter(c => c.isRezzed && pays(c)).map(c => c.instanceId));
  if (!doomed.size) return undefined;
  return getLegalActions(state, 'corp').find(a => {
    if (a.type !== 'USE_ABILITY' || !doomed.has(a.cardInstanceId)) return false;
    const r = netCredits(state, a);
    return !!r && r.net > 0 && !Object.values(r.after.corp.servers).some(v => v.root.some(c => c.instanceId === a.cardInstanceId));
  });
}

/**
 * The credits the Runner can spend that `rez` gives it (a hosted Saci's 3, rule 9.2.8), read on the board after it
 * (simulate) as spendable credits (availableCredits: a locked pool, Aircheck, gains nothing it can spend; 1.2.2).
 */
function runnerGift(state: GameState, rez: GameAction): number {
  const after = simulate(state, rez);
  return after ? Math.max(0, availableCredits(after, 'runner') - availableCredits(state, 'runner')) : 0;
}

/** The run bypasses `ice` once it is rezzed (iceCosts.ts bypassesAhead over the ice up to the one approached, read rezzed). */
function bypassedOnRez(state: GameState, server: ServerState, position: number, ice: CardInstance): boolean {
  const up = asRezzed(state, ice);
  const view: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? up : c)) } } } };
  return bypassesAhead(view, view.corp.servers[server.id].ice.slice(0, position + 1), true).has(ice.instanceId);
}

function safeStops(state: GameState): ReturnType<typeof stopReadings> {
  try {
    return stopReadings(state);
  } catch (err) {
    swallowed('stopReadings', err);
    return [];
  }
}

function safeSubs(state: GameState, ice: CardInstance): string[] {
  try {
    return plannedSubroutines(state, asRezzed(state, ice)).map(x => x.label);
  } catch (err) {
    swallowed('subroutines', err);
    return [];
  }
}

function safeBlocks(state: GameState, label: string, ice: CardInstance): boolean {
  try {
    return subroutineBlocks(state, label, ice);
  } catch (err) {
    swallowed('subroutineBlocks', err);
    return false;
  }
}
