import { useSyncExternalStore } from 'react';
import type { CardInstance, GameState, SideCode } from '../core';
import { cardDef, defSubtypes, findCardAnywhere, getCardDefinition, grantedBefore, iceSubroutines, isHidden, newSignals } from '../core';
import { shownCardDef } from '../data/cards';
import { shouldReduceMotion } from './animations';

/** Anchor slots for board-matched Slim HUD Tags on SideStrip, HandRow, and ScoreBoard. */
export type StatCalloutSlot =
  | 'corp-credits'
  | 'runner-credits'
  | 'corp-clicks'
  | 'runner-clicks'
  | 'corp-hand'
  | 'runner-hand'
  | 'runner-mu'
  | 'runner-tags'
  | 'runner-core'
  | 'corp-badpub'
  | 'corp-score'
  | 'runner-score';

export type StatCalloutTone =
  | 'damage'
  | 'core'
  | 'tag'
  | 'badpub'
  | 'credit-up'
  | 'credit-down'
  | 'click'
  | 'draw'
  | 'mu'
  | 'score';

interface StatCallout {
  id: number;
  slot: StatCalloutSlot;
  label: string;
  tone: StatCalloutTone;
  side: SideCode;
}

interface SubroutineToast {
  id: number;
  iceTitle: string;
  subs: string[];
}

type LastActedLabel = 'Installed' | 'Advanced' | 'Rezzed' | 'Activated';

interface LastActedEntry {
  cardId: string;
  side: SideCode;
  label: LastActedLabel;
  count: number;
  seq: number;
  expiresAt: number;
}

interface RunRedirectEvent {
  id: number;
  fromServer: string;
  toServer: string;
  toLabel: string;
}

interface RunInitiatedEvent {
  id: number;
  serverId: string;
}

interface RunEndedEvent {
  id: number;
  serverId: string;
  kind: 'jack_out' | 'etr';
}

/** Persistent run-conduit state supporting both direct runs and spliced backdoor redirects. */
interface RunConduitState {
  activeServer: string;
  entryServer: string;
  backdoorFrom: string | null;
  initSeq: number;
  redirectSeq: number;
  ending: RunEndedEvent | null;
}

interface BrokenSubsEvent {
  seq: number;
  iceId: string;
  indices: number[];
}

export type CardFlightAnchor =
  | 'pile-rd'
  | 'pile-archives'
  | 'pile-stack'
  | 'pile-heap'
  | 'hand-corp'
  | 'hand-runner'
  | 'rig-programs'
  | 'rig-hardware'
  | 'rig-resources'
  | 'score-corp'
  | 'score-runner'
  | 'corp-credits'
  | 'runner-credits'
  | 'corp-clicks-pill'
  | 'runner-clicks-pill'
  | 'corp-bad-publicity'
  | 'runner-tags'
  | 'corp-identity'
  | 'runner-identity'
  | 'corp-lockdown'
  | 'zone-corp-removed'
  | 'zone-runner-removed'
  | 'centerline'
  | `server:${string}`
  | `card:${string}`
  | `hand-card:${string}`;

type CardFlightKind = 'draw' | 'install' | 'trash' | 'play' | 'score' | 'return';

export interface CardFlightEvent {
  id: number;
  kind: CardFlightKind;
  side: SideCode;
  from: CardFlightAnchor;
  to: CardFlightAnchor;
  /** Optional fallback destination if a specific card slot isn't mounted in the DOM. */
  fallbackTo?: CardFlightAnchor;
  /** Optional fallback origin if a specific card slot isn't mounted in the DOM. */
  fallbackFrom?: CardFlightAnchor;
  /** Public card code when the viewer may see the face; null renders the official card back. */
  cardCode: string | null;
  title?: string;
  badge?: string;
  /** True for installed/accessed trashes that stage in center with a TRASHED stamp before flying to Archives/Heap. */
  staged?: boolean;
  /** Newly landed card instanceId for seamless crossfade handoff on draw / install. */
  targetCardId?: string;
  /** Agenda point value shown on scored / stolen agenda flights. */
  points?: number;
  /** Horizontal centerline lane offset for center-staged spotlights (0 = center, ±0.5 / ±1 = side by side). */
  stageLane?: number;
  /** Optional small stagger delay (ms) when multiple cards fly on the same action. */
  delayMs?: number;
}

/** Where a hit grip card was on screen when the damage was committed (viewport px), so its break plays in place. */
export interface LostCardSnap {
  left: number;
  top: number;
  width: number;
  height: number;
  /** A mini card back in the opponent's GRIP counter: it pops out enlarged before it breaks. */
  mini: boolean;
}

export interface DamageHitEvent {
  id: number;
  /** The worst type dealt this step (core > meat > net): picks the delivery, the break and the colour. */
  damageType: 'net' | 'meat' | 'core';
  /** Where the strike comes from; null when the Runner's own card hurt them (no strike, only the break). */
  from: CardFlightAnchor | null;
  fallbackFrom?: CardFlightAnchor;
  /** The source card's code when the viewer sees it (the meat thrust shows its art). */
  sourceCode: string | null;
  to: 'hand-runner';
  amount: number;
  /** Grip cards the damage trashed, in the viewer's ids (code null when face down to the viewer). */
  lost: { cardId: string; cardCode: string | null }[];
  /** Filled at emit: where each lost card sat before the hand re-rendered (null when not found). */
  snaps?: (LostCardSnap | null)[];
  /** Filled at emit: ms after the event mounts that the strike starts, and that it lands. */
  startMs?: number;
  impactMs?: number;
}

interface CreditStreamEvent {
  id: number;
  side: SideCode;
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  to: 'corp-credits' | 'runner-credits';
  amount: number;
}

export interface TagBeamEvent {
  id: number;
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  to: 'runner-tags';
  amount: number;
}

interface TagPillFx {
  id: number;
  kind: 'lock' | 'clear';
}

/**
 * A Psi Game or trace on screen (both public once they start, rules 10.14 and 10.8): `open` while its prompts wait,
 * then `reveal` (both Psi Game bids, shown together) or `resolve` (the trace's strength against link).
 */
export type ChallengeFx =
  | { id: number; kind: 'psi' | 'trace'; phase: 'open'; sourceCode: string; base?: number; strength?: number }
  | { id: number; kind: 'psi'; phase: 'reveal'; sourceCode: string; corpBid: number; runnerBid: number; match: boolean }
  | { id: number; kind: 'trace'; phase: 'resolve'; sourceCode: string; base: number; strength: number; link: number; success: boolean };

/** Psi Game reveal: chips flip at 0, the result lands at PSI_RESULT_AT_MS; the whole reveal runs PSI_REVEAL_MS. */
export const PSI_RESULT_AT_MS = 520;
export const PSI_REVEAL_MS = 3600;
/** Trace resolve: the signal waits TRACE_HOP_START_MS, then hops one relay each TRACE_HOP_MS (at most TRACE_MAX_RELAYS drawn). */
export const TRACE_HOP_START_MS = 420;
export const TRACE_HOP_MS = 280;
export const TRACE_MAX_RELAYS = 8;
/** When a resolving trace's result lands (the signal reaches the Runner or dies at the last relay). */
export const traceResultAtMs = (link: number) => TRACE_HOP_START_MS + (Math.min(Math.max(link, 0), TRACE_MAX_RELAYS) + 1) * TRACE_HOP_MS;
export const traceResolveMs = (link: number) => traceResultAtMs(link) + 2400;

export interface TokenHopEvent {
  id: number;
  kind: 'badpub' | 'advance';
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  to: CardFlightAnchor;
  fallbackTo?: CardFlightAnchor;
  /** Bad publicity gained: mini tokens gather into this many big tokens (at most BADPUB_MAX_TOKENS drawn), each ticks the counter. */
  amount?: number;
}

/** Bad publicity gather: mini tokens rise off the source and fuse at BADPUB_FUSE_MS; big token i lands at badPubLandMs(i). */
export const BADPUB_MAX_TOKENS = 3;
export const BADPUB_FUSE_MS = 840;
export const BADPUB_STAGGER_MS = 240;
export const badPubLandMs = (i: number) => BADPUB_FUSE_MS + 100 + i * BADPUB_STAGGER_MS + 300;
/** Sabotage: one demolition charge per card (at most SABOTAGE_MAX_CHARGES drawn) flies to HQ / R&D, they blink, then go off at SABOTAGE_BLAST_MS and the cards are blown to Archives. */
export const SABOTAGE_MAX_CHARGES = 4;
export const SABOTAGE_CHARGE_STAGGER_MS = 110;
export const SABOTAGE_BLAST_MS = 1080;
export const SABOTAGE_TOTAL_MS = 2300;

export interface SabotageFxEvent {
  id: number;
  fromHq: number;
  fromRd: number;
  /** Where the charges come from: the sabotaging card, the Runner identity, or the centre for a played event. */
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
}

/** How many charges to draw on HQ and on R&D: one per card, HQ first, at most SABOTAGE_MAX_CHARGES in all. */
export function sabotageCharges(fromHq: number, fromRd: number): { hq: number; rd: number } {
  const hq = Math.min(fromHq, SABOTAGE_MAX_CHARGES);
  return { hq, rd: Math.min(fromRd, SABOTAGE_MAX_CHARGES - hq) };
}

/** Several tags at once: one lock-on per tag (at most TAG_MAX_LOCKS drawn), TAG_LOCK_STAGGER_MS apart. */
export const TAG_MAX_LOCKS = 3;
export const TAG_LOCK_STAGGER_MS = 250;

interface VirusPurgeEvent {
  id: number;
}

export interface MulliganFxEvent {
  id: number;
  side: SideCode;
  newHandCardIds: string[];
  oldHandCardCodes?: (string | null)[];
  newHandCardCodes?: (string | null)[];
}

interface RemoteCollapseEvent {
  id: number;
  serverId: string;
}

interface DeckShuffleEvent {
  id: number;
  side: SideCode;
}

export interface RevealFxEvent {
  id: number;
  side: SideCode;
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  cards: { id?: string; code: string }[];
}

export interface CardMoveEvent {
  id: number;
  cardId: string;
  location: 'ice' | 'root';
  fromServer: string;
  toServer: string;
  fromIndex: number;
  toIndex: number;
  cardCode: string | null;
  side: SideCode;
}

interface CounterDeltaEvent {
  id: number;
  cardId: string;
  counter: string;
  delta: number;
}

export interface HostTetherEvent {
  id: number;
  cardId: string;
  hostId: string;
  kind: 'attach' | 'detach' | 'target';
}

export interface SubroutineDeltaEvent {
  seq: number;
  iceId: string;
  delta: number;
}

export interface ClickPulseEvent {
  id: number;
  kind: 'gain' | 'loss';
}

/**
 * Table events found for table animations (section 11 of detectTableFx): each list is empty when nothing
 * happened. Viewer-safe like the rest: ids are the viewer's, and a code only where the viewer may see the card.
 */
export interface TableHooks {
  /** An identity's ability resolved and did something (the engine's id_fired signal). */
  identityFired: { side: SideCode; cardId?: string; cardCode: string }[];
  /** Cards revealed to both players, whether they stayed put or moved on (the engine's reveal signal). */
  reveals: { side: SideCode; cards: { id?: string; code: string }[] }[];
  /** Installed Corp cards turned facedown in place. */
  derezzed: { cardId: string; serverId: string }[];
  /** Installed Corp cards that changed server or place in their server's ice without leaving play (swaps, moves). */
  moved: { cardId: string; location: 'ice' | 'root'; fromServer: string; toServer: string; fromIndex: number; toIndex: number }[];
  /** Counters other than advancement counters added or removed on a card that stayed in view (power, virus, agenda, credits on cards). */
  counters: { cardId: string; counter: string; delta: number }[];
  /** A card put on or taken off a host (`from`/`to`: the host's id, null for no host). */
  hosting: { cardId: string; from: string | null; to: string | null }[];
  /** Subroutines an ice gained or lost during a run (granted for the encounter or the run, or lost to Hush). */
  subroutines: { iceId: string; delta: number }[];
  /** Change in the Runner's memory units. */
  memoryDelta: number;
  /** Changes in a side's maximum hand size. */
  handSize: { side: SideCode; delta: number }[];
  /** Run-only credit pools changing during a run: `bonus` (Overclock's), `badpub` (bad publicity credits, rules 10.6.2). */
  runCredits: { pool: 'bonus' | 'badpub'; delta: number }[];
}

export interface MarkIdentifiedEvent {
  id: number;
  serverId: string;
}

/** Concise summary of the deciding card/effect shown inside GameOverModal. */
export interface FinalPlaySummary {
  cardCode: string | null;
  cardTitle: string | null;
  badge: string;
  headline: string;
  detail: string;
  tone: 'damage' | 'score' | 'neutral';
}

export interface GameOverFinaleState {
  holding: boolean;
  finalPlay: FinalPlaySummary | null;
  /** True when Beat 3 revealed naturally with animations on (triggers Dramatic Signal Banner -> Aperture entrance). */
  dramaticEntrance: boolean;
}

const MARK_PREFIX = 'mark:';
const CENTRAL_SERVERS = ['hq', 'rd', 'archives'] as const;

/** The central server currently designated as the Runner's mark (rules 10.11.1), or null. */
export function markedServerOf(state: GameState): string | null {
  for (const key of Object.keys(state.turnFlags)) {
    if (key.startsWith(MARK_PREFIX)) return key.slice(MARK_PREFIX.length);
  }
  return null;
}

interface DetectedTableFx {
  hooks: TableHooks;
  callouts: Omit<StatCallout, 'id'>[];
  subroutineToast: Omit<SubroutineToast, 'id'> | null;
  lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[];
  redirect: Omit<RunRedirectEvent, 'id'> | null;
  runInitiated: Omit<RunInitiatedEvent, 'id'> | null;
  runEnded: Omit<RunEndedEvent, 'id'> | null;
  markIdentified: Omit<MarkIdentifiedEvent, 'id'> | null;
  markCleared: Omit<MarkIdentifiedEvent, 'id'> | null;
  chosenTargets: { cardId: string; targetId: string }[];
  boostedBreakerIds: string[];
  brokenSubs: Omit<BrokenSubsEvent, 'seq'> | null;
  cardFlights: Omit<CardFlightEvent, 'id'>[];
  damageHit: Omit<DamageHitEvent, 'id'> | null;
  coreHit: boolean;
  creditStreams: Omit<CreditStreamEvent, 'id'>[];
  tagBeam: Omit<TagBeamEvent, 'id'> | null;
  tagCleared: boolean;
  tokenHops: Omit<TokenHopEvent, 'id'>[];
  virusPurged: boolean;
  clickPulses: { side: SideCode; kind: 'gain' | 'loss' }[];
  mulligan: Omit<MulliganFxEvent, 'id'> | null;
  collapsedRemotes: string[];
  openedRemotes: string[];
  shuffledDecks: SideCode[];
  reveals: Omit<RevealFxEvent, 'id'>[];
  cardMoves: Omit<CardMoveEvent, 'id'>[];
  lockdownPulse: 'lock' | 'trigger' | null;
  identityFlips: Omit<IdentityFlipEvent, 'id'>[];
  finalPlay: FinalPlaySummary | null;
  /** The Psi Game or trace this step started or resolved (the last one, if several). */
  challenge: DistributiveOmit<ChallengeFx, 'id'> | null;
  /** Sabotage resolved this step: the HQ / R&D split and where the charges come from. */
  sabotage: Omit<SabotageFxEvent, 'id'> | null;
  /** Publicly active board permanents whose passive/triggered ability resolved this step. */
  passiveTriggers: { cardId: string; side: SideCode; cardCode?: string }[];
}

export interface CardTriggeredFx {
  seq: number;
  side: SideCode;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface LockdownPulseEvent {
  id: number;
  kind: 'lock' | 'trigger';
}

export interface IdentityFlipEvent {
  id: number;
  side: SideCode;
  /** True when turning to the back face, false when returning to the front face. */
  flipped: boolean;
  /** Short subtitle of the active face after the flip (e.g. "Mahou Shoujo"). */
  subtitle: string;
}

export interface EmittedTableFx extends DetectedTableFx {
  /** Delay before Beat 2 secondary sound (damage/tag/sabotage) lands after a Beat 1 play/spotlight; 0 when immediate. */
  beat2Sound: 'damage' | 'tag' | 'sabotage' | null;
  beat2SoundDelayMs: number;
  /** How long GameOverModal holds so the final play choreography completes cleanly (0 when instant). */
  gameOverHoldMs: number;
  /** Total visual duration of this transition's staged FX sequence (ms). */
  sequenceEndMs: number;
}

// Phase 3C/3D: Tuned 1.0x balanced pacing for clear tabletop readability
export const BEAT2_HAZARD_DELAY_MS = 700;
export const BEAT2_RESOURCE_DELAY_MS = 450;
const LOCKDOWN_PULSE_MS = 820;
const IDENTITY_FLIP_MS = 1500;
const TRIGGER_FX_MS = 900;
const FLATLINE_VIGNETTE_MS = 1350;
const GAME_OVER_TAIL_OVERLAP_MS = 240;
const GAME_OVER_MIN_HOLD_MS = 760;
const GAME_OVER_FALLBACK_HOLD_MS = 480;
const GAME_OVER_MAX_HOLD_MS = 2150;
const STAT_CALLOUT_MS = 1600;
const SCORE_CALLOUT_MS = 1850;
export const LAST_ACTED_MS = 1650;
const SUBROUTINE_TOAST_MS = 2300;
const RUN_REDIRECT_MS = 1800;
const RUN_ENDED_MS = 460;
const MARK_ROULETTE_STEP_MS = 65;
const MARK_LOCK_MS = 1650;
const MARK_CLEAR_MS = 320;
const CONDUIT_PLUG_DELAY_MS = 220;
const BREAKER_BOOST_MS = 520;
const ICE_BROKEN_MS = 480;
/** Damage hit timing (ms from the strike start): when the strike lands, and how long each break runs. */
export const DAMAGE_IMPACT_MS = { meat: 400, net: 330, core: 330, self: 100 } as const;
export const DAMAGE_BREAK_STAGGER_MS = 150;
export const DAMAGE_BREAK_MS = { meat: 840, net: 820, core: 1320 } as const;
const HAND_HIT_MS = 560;
const CORE_HIT_MS = 680;
const CREDIT_STREAM_MS = 920;
const CREDIT_PULSE_MS = 540;
// Tag lock-on: brackets fly 480 ms to the tag counter, then the lock ring closes (880 ms)
const TAG_BEAM_MS = 1400;
const TAG_LOCK_AT_MS = 560;
const TAG_PILL_LOCK_MS = 920;
const TAG_PILL_CLEAR_MS = 500;
const TOKEN_HOP_MS = 640;
const BADPUB_RING_MS = 840;
const CLICK_HALO_MS = 700;
const VIRUS_PURGE_MS = 680;
const MULLIGAN_FX_MS = 1280;
const MULLIGAN_RIFFLE_DELAY_MS = 310;
export const MULLIGAN_DEAL_MEASURE_MS = 500;
export const MULLIGAN_DEAL_START_MS = 540;
export const MULLIGAN_DEAL_STAGGER_MS = 55;
const MULLIGAN_DEAL_LAND_OFFSET_MS = 295; // 82% of 360ms fx-mulligan-in
const REMOTE_COLLAPSE_MS = 480;
const REMOTE_OPEN_MS = 460;
const DECK_SHUFFLE_MS = 520;
const SCORE_DOCK_DELAY_MS = 860;
const STAGED_TRASH_MS = 1380;
const IDENTITY_PULSE_MS = 680;
const DEREZ_FX_MS = 420;
const REVEAL_FX_MS = 1480;
const CARD_MOVE_MS = 560;
const COUNTER_DELTA_MS = 780;
const CHARGE_FX_MS = 780;
const CHARGE_LAND_DELAY_MS = 320;
const HOST_TETHER_MS = 820;
const SUB_DELTA_MS = 760;
const MU_PULSE_MS = 560;
const CARD_FLIGHT_MS: Record<CardFlightKind, number> = {
  draw: 460,
  install: 460,
  trash: 520,
  play: 1550,
  score: 1200,
  return: 500,
};

const CENTRAL_SERVER_IDS = new Set(['hq', 'rd', 'archives']);

function formatServerShort(state: GameState, serverId: string): string {
  const name = state.corp.servers[serverId]?.name;
  if (name) return name.replace(/^Remote Server\b/, 'Remote');
  if (serverId === 'hq') return 'HQ';
  if (serverId === 'rd') return 'R&D';
  if (serverId === 'archives') return 'Archives';
  return serverId;
}

type InstalledCorpEntry = { card: CardInstance; serverId: string; location: 'ice' | 'root' };

function installedCorpMap(state: GameState): Map<string, InstalledCorpEntry> {
  const map = new Map<string, InstalledCorpEntry>();
  for (const server of Object.values(state.corp.servers)) {
    for (const c of server.root) map.set(c.instanceId, { card: c, serverId: server.id, location: 'root' });
    for (const c of server.ice) map.set(c.instanceId, { card: c, serverId: server.id, location: 'ice' });
  }
  return map;
}

type RigBucket = 'programs' | 'hardware' | 'resources';

function installedRunnerMap(state: GameState): Map<string, { card: CardInstance; bucket: RigBucket }> {
  const map = new Map<string, { card: CardInstance; bucket: RigBucket }>();
  for (const c of state.runner.rig.programs) map.set(c.instanceId, { card: c, bucket: 'programs' });
  for (const c of state.runner.rig.hardware) map.set(c.instanceId, { card: c, bucket: 'hardware' });
  for (const c of state.runner.rig.resources) map.set(c.instanceId, { card: c, bucket: 'resources' });
  return map;
}

function countersSignature(card: CardInstance): string {
  const tokens = card.tokens
    ? Object.entries(card.tokens)
        .filter(([, v]) => (v ?? 0) > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}:${v}`)
        .join(',')
    : '';
  return `${card.advancementCounters}|${tokens}`;
}

/** Installed Corp cards that are in play before and after but sit somewhere else: another server, or another place among the ice both states share. */
function movedCorpCards(
  prev: GameState,
  next: GameState,
  prevCards: Map<string, InstalledCorpEntry>,
  nextCards: Map<string, InstalledCorpEntry>,
): TableHooks['moved'] {
  const out: TableHooks['moved'] = [];
  const place = (state: GameState, serverId: string, id: string, location: 'ice' | 'root') => {
    const list = location === 'ice' ? state.corp.servers[serverId].ice : state.corp.servers[serverId].root;
    let idx = 0;
    for (const c of list) {
      if (c.instanceId === id) return idx;
      if (prevCards.has(c.instanceId) && nextCards.has(c.instanceId)) idx++;
    }
    return -1;
  };
  for (const [id, { serverId: toServer, location }] of nextCards) {
    const before = prevCards.get(id);
    if (!before || before.location !== location) continue;
    const fromServer = before.serverId;
    const fromIndex = place(prev, fromServer, id, location);
    const toIndex = place(next, toServer, id, location);
    // Within a server, only ice order counts (root cards have no order the rules use)
    if (fromServer !== toServer || (location === 'ice' && fromIndex !== toIndex)) {
      out.push({ cardId: id, location, fromServer, toServer, fromIndex, toIndex });
    }
  }
  return out;
}

/** Every card both states show on the table or in a score area, identities and hosted cards included. */
function countedCards(state: GameState): Map<string, CardInstance> {
  const map = new Map<string, CardInstance>();
  const add = (c: CardInstance) => {
    map.set(c.instanceId, c);
    for (const h of c.hostedCards ?? []) add(h);
  };
  add(state.corp.identity);
  add(state.runner.identity);
  for (const server of Object.values(state.corp.servers)) [...server.ice, ...server.root].forEach(add);
  const { programs, hardware, resources } = state.runner.rig;
  [...programs, ...hardware, ...resources, ...state.corp.scoreArea, ...state.runner.scoreArea].forEach(add);
  return map;
}

/** Counter changes (advancement counters aside) on cards in view before and after. */
function counterChanges(
  prevCounted: Map<string, CardInstance>,
  nextCounted: Map<string, CardInstance>,
): TableHooks['counters'] {
  const out: TableHooks['counters'] = [];
  for (const [id, card] of nextCounted) {
    const was = prevCounted.get(id);
    if (!was) continue;
    const kinds = new Set([...Object.keys(was.tokens ?? {}), ...Object.keys(card.tokens ?? {})]);
    for (const counter of [...kinds].sort()) {
      const delta = (card.tokens?.[counter] ?? 0) - (was.tokens?.[counter] ?? 0);
      if (delta !== 0) out.push({ cardId: id, counter, delta });
    }
  }
  return out;
}

/** Each card's host: installed cards by hostedOnId, cards hosted without being installed (Bling, Detente) by their host's list. */
function hostsOf(state: GameState): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (c: CardInstance) => {
    if (c.hostedOnId) map.set(c.instanceId, c.hostedOnId);
    for (const h of c.hostedCards ?? []) {
      map.set(h.instanceId, c.instanceId);
      walk(h);
    }
  };
  for (const server of Object.values(state.corp.servers)) [...server.ice, ...server.root].forEach(walk);
  const { programs, hardware, resources } = state.runner.rig;
  [...programs, ...hardware, ...resources, state.corp.identity, state.runner.identity].forEach(walk);
  return map;
}

/**
 * Cards put on a host or taken off one. A card leaving play with its host's link (trashed, returned to hand) is left
 * out: the card flights show it leaving.
 */
function hostingChanges(
  prev: GameState,
  next: GameState,
  nextCounted: Map<string, CardInstance>,
): TableHooks['hosting'] {
  const before = hostsOf(prev);
  const after = hostsOf(next);
  const out: TableHooks['hosting'] = [];
  for (const [id, to] of after) {
    const from = before.get(id) ?? null;
    if (from !== to) out.push({ cardId: id, from, to });
  }
  for (const [id, from] of before) {
    if (!after.has(id) && nextCounted.has(id)) out.push({ cardId: id, from, to: null });
  }
  return out;
}

/**
 * Subroutine count changes on rezzed ice the viewer sees, while a run goes on in both states (a run's gains end with
 * it). Subroutines gained for one encounter count only while that encounter goes on in both states, so an encounter's
 * end is not a loss.
 */
function subroutineChanges(prev: GameState, next: GameState): TableHooks['subroutines'] {
  if (!prev.activeRun || !next.activeRun) return [];
  const count = (state: GameState, ice: CardInstance, withEncounter: boolean) =>
    iceSubroutines(state, ice).length - (withEncounter ? 0 : grantedBefore(state, ice));
  const prevIce = new Map(Object.values(prev.corp.servers).flatMap(s => s.ice.map(c => [c.instanceId, c] as const)));
  const out: TableHooks['subroutines'] = [];
  for (const server of Object.values(next.corp.servers)) {
    for (const ice of server.ice) {
      const was = prevIce.get(ice.instanceId);
      if (!was || !was.isRezzed || !ice.isRezzed || isHidden(ice)) continue;
      const sameEncounter = prev.activeRun.encounter?.iceId === ice.instanceId && next.activeRun.encounter?.iceId === ice.instanceId;
      const delta = count(next, ice, sameEncounter) - count(prev, was, sameEncounter);
      if (delta !== 0) out.push({ iceId: ice.instanceId, delta });
    }
  }
  return out;
}

/** Run-only credit pools that changed while the run goes on (a pool ending with its run is not a change). */
function runCreditChanges(prev: GameState, next: GameState): TableHooks['runCredits'] {
  const run = next.activeRun;
  if (!run) return [];
  const out: TableHooks['runCredits'] = [];
  const bonus = run.bonusCredits - (prev.activeRun?.bonusCredits ?? 0);
  if (bonus !== 0) out.push({ pool: 'bonus', delta: bonus });
  const badpub = (run.badPublicityCredits ?? 0) - (prev.activeRun?.badPublicityCredits ?? 0);
  if (badpub !== 0) out.push({ pool: 'badpub', delta: badpub });
  return out;
}

/**
 * Pure, prose-free, viewer-safe FX detector comparing a viewer's before-and-after
 * game state reconstructions (never parsing English log wording, never reading hidden card titles).
 */
export function detectTableFx(
  prev: GameState,
  next: GameState,
  opponentSide: SideCode | null = null,
): DetectedTableFx {
  const callouts: Omit<StatCallout, 'id'>[] = [];
  const cardFlights: Omit<CardFlightEvent, 'id'>[] = [];
  const creditStreams: Omit<CreditStreamEvent, 'id'>[] = [];
  const tokenHops: Omit<TokenHopEvent, 'id'>[] = [];
  const clickPulses: { side: SideCode; kind: 'gain' | 'loss' }[] = [];
  const collapsedRemotes: string[] = [];
  const openedRemotes: string[] = [];
  const shuffledDecks: SideCode[] = [];
  // The engine's typed signals for discrete events (purge, mulligan, damage, breach replacement, removed from game)
  const signals = newSignals(prev, next);
  const damageSignals = signals.flatMap(sg => (sg.type === 'damage' ? [sg] : []));
  const hadDamage = damageSignals.length > 0;
  const damageDealt = damageSignals.reduce((n, sg) => n + sg.amount, 0);
  const isSetup = prev.turnNumber === 0 || next.turnNumber === 0;

  // 0. Turn 0 Mulligan Sweep (hand -> deck -> riffle -> 5 fresh cards)
  let mulligan: Omit<MulliganFxEvent, 'id'> | null = null;
  const mulliganSignal = signals.find(sg => sg.type === 'mulligan');
  if (mulliganSignal) {
    const side = mulliganSignal.side;
    const prevHand = side === 'corp' ? prev.corp.hq : prev.runner.grip;
    const nextHand = side === 'corp' ? next.corp.hq : next.runner.grip;
    const visibleHand = nextHand.length > 0 && !nextHand.every(isHidden);
    mulligan = visibleHand
      ? {
          side,
          newHandCardIds: nextHand.slice(0, 5).map(c => c.instanceId),
          oldHandCardCodes: prevHand.slice(0, 5).map(c => (isHidden(c) ? null : c.cardCode)),
          newHandCardCodes: nextHand.slice(0, 5).map(c => (isHidden(c) ? null : c.cardCode)),
        }
      : { side, newHandCardIds: [] };
  }

  // 1. Damage, Core Damage & Flatline
  const coreDelta = next.runner.coreDamage - prev.runner.coreDamage;
  const gripDelta = next.runner.grip.length - prev.runner.grip.length;
  let runnerHandClaimed = false;

  if (coreDelta > 0) {
    callouts.push({
      slot: 'runner-core',
      label: `+${coreDelta} Core`,
      tone: 'core',
      side: 'runner',
    });
  }
  if (hadDamage) {
    if (next.winner === 'corp' && !prev.winner) {
      callouts.push({
        slot: 'runner-hand',
        label: 'Flatline',
        tone: 'damage',
        side: 'runner',
      });
      runnerHandClaimed = true;
    } else if (gripDelta < 0 || coreDelta === 0) {
      const amt = Math.max(1, damageDealt);
      callouts.push({
        slot: 'runner-hand',
        label: `−${amt} DMG`,
        tone: 'damage',
        side: 'runner',
      });
      runnerHandClaimed = true;
    }
  }

  // 2. Tags & Bad Publicity
  const tagDelta = next.runner.tags - prev.runner.tags;
  const tagCleared = tagDelta < 0;
  if (tagDelta > 0) {
    callouts.push({
      slot: 'runner-tags',
      label: `+${tagDelta} Tag${tagDelta === 1 ? '' : 's'}`,
      tone: 'tag',
      side: 'runner',
    });
  } else if (tagDelta < 0) {
    const abs = Math.abs(tagDelta);
    callouts.push({
      slot: 'runner-tags',
      label: `−${abs} Tag${abs === 1 ? '' : 's'}`,
      tone: 'credit-up',
      side: 'runner',
    });
  }

  const bpDelta = next.corp.badPublicity - prev.corp.badPublicity;
  if (bpDelta > 0) {
    callouts.push({
      slot: 'corp-badpub',
      label: `+${bpDelta} Bad Pub`,
      tone: 'badpub',
      side: 'corp',
    });
  } else if (bpDelta < 0) {
    callouts.push({
      slot: 'corp-badpub',
      label: `−${Math.abs(bpDelta)} Bad Pub`,
      tone: 'credit-up',
      side: 'corp',
    });
  }

  // 3. Agenda Points (Scored / Stolen)
  const corpScoreDelta = next.corp.score - prev.corp.score;
  if (corpScoreDelta > 0) {
    callouts.push({
      slot: 'corp-score',
      label: `+${corpScoreDelta} PTS`,
      tone: 'score',
      side: 'corp',
    });
  }
  const runnerScoreDelta = next.runner.score - prev.runner.score;
  if (runnerScoreDelta > 0) {
    callouts.push({
      slot: 'runner-score',
      label: `+${runnerScoreDelta} PTS`,
      tone: 'score',
      side: 'runner',
    });
  }

  // 4. Credits, Bonus Clicks & Draws (suppressed on Turn 0 setup/mulligan)
  let corpDrawnCount = 0;
  let runnerDrawnCount = 0;
  let corpCredDelta = 0;
  let runnerCredDelta = 0;
  if (!isSetup) {
    corpCredDelta = next.corp.credits - prev.corp.credits;
    if (corpCredDelta !== 0) {
      callouts.push({
        slot: 'corp-credits',
        label: `${corpCredDelta > 0 ? '+' : '−'}${Math.abs(corpCredDelta)}`,
        tone: corpCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'corp',
      });
    }
    runnerCredDelta = next.runner.credits - prev.runner.credits;
    if (runnerCredDelta !== 0) {
      callouts.push({
        slot: 'runner-credits',
        label: `${runnerCredDelta > 0 ? '+' : '−'}${Math.abs(runnerCredDelta)}`,
        tone: runnerCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'runner',
      });
    }

    // Click gains & effect-driven click losses (standard action click spends stay quiet)
    const sameTurn = prev.activePlayer === next.activePlayer && prev.turnNumber === next.turnNumber;
    if (sameTurn) {
      const isEffectContext =
        Boolean(prev.activeRun) ||
        prev.pendingPrompts.length > 0 ||
        Boolean(prev.priority);
      for (const side of ['corp', 'runner'] as const) {
        const clickDelta = next[side].clicks - prev[side].clicks;
        if (clickDelta > 0 && prev.activePlayer === side) {
          callouts.push({
            slot: side === 'corp' ? 'corp-clicks' : 'runner-clicks',
            label: `+${clickDelta}`,
            tone: 'click',
            side,
          });
          clickPulses.push({ side, kind: 'gain' });
        } else if (clickDelta < 0) {
          const lost = -clickDelta;
          let effectLost = 0;
          if (isEffectContext || prev.activePlayer !== side) {
            effectLost = lost;
          } else {
            const playSig = signals.find(sg => sg.type === 'play' && sg.side === side);
            if (playSig && playSig.type === 'play') {
              const kw = defSubtypes(getCardDefinition(playSig.cardCode));
              const expectedCost = kw.includes('triple') ? 3 : kw.includes('double') ? 2 : 1;
              if (lost > expectedCost) effectLost = lost - expectedCost;
            }
          }
          if (effectLost > 0) {
            callouts.push({
              slot: side === 'corp' ? 'corp-clicks' : 'runner-clicks',
              label: `−${effectLost}`,
              tone: 'damage',
              side,
            });
            clickPulses.push({ side, kind: 'loss' });
          }
        }
      }
    } else {
      // Turn start with bonus allotted clicks above maxClicks (e.g. Aggressive Trendsetting)
      const active = next.activePlayer;
      const bonus = next[active].clicks - next[active].maxClicks;
      if (bonus > 0) {
        callouts.push({
          slot: active === 'corp' ? 'corp-clicks' : 'runner-clicks',
          label: `+${bonus}`,
          tone: 'click',
          side: active,
        });
        clickPulses.push({ side: active, kind: 'gain' });
      }
    }

    const corpHandDelta = next.corp.hq.length - prev.corp.hq.length;
    const corpRdDelta = prev.corp.rd.length - next.corp.rd.length;
    if (corpHandDelta > 0 && corpRdDelta > 0) {
      const playedOp =
        next.corp.archives.faceUp.length === prev.corp.archives.faceUp.length + 1 && corpRdDelta === corpHandDelta + 1;
      corpDrawnCount = playedOp ? corpRdDelta : Math.min(corpHandDelta, corpRdDelta);
      callouts.push({
        slot: 'corp-hand',
        label: `+${corpDrawnCount} Card${corpDrawnCount === 1 ? '' : 's'}`,
        tone: 'draw',
        side: 'corp',
      });
    }

    const runnerStackDelta = prev.runner.stack.length - next.runner.stack.length;
    if (!runnerHandClaimed && gripDelta > 0 && runnerStackDelta > 0) {
      const playedEvent =
        next.runner.heap.length === prev.runner.heap.length + 1 && runnerStackDelta === gripDelta + 1;
      runnerDrawnCount = playedEvent ? runnerStackDelta : Math.min(gripDelta, runnerStackDelta);
      callouts.push({
        slot: 'runner-hand',
        label: `+${runnerDrawnCount} Card${runnerDrawnCount === 1 ? '' : 's'}`,
        tone: 'draw',
        side: 'runner',
      });
    }
  }

  // 5. Subroutines Fired (the engine's sub_fired signals: only subroutines that resolved, on ice the viewer sees)
  let subroutineToast: Omit<SubroutineToast, 'id'> | null = null;
  const prevEnc = prev.activeRun?.encounter;
  const fired = signals.flatMap(sg => (sg.type === 'sub_fired' && sg.iceId && sg.label ? [{ iceId: sg.iceId, label: sg.label }] : []));
  if (fired.length > 0) {
    const iceId = fired[0].iceId;
    const ice = findCardAnywhere(next, iceId) ?? findCardAnywhere(prev, iceId);
    if (ice && !isHidden(ice)) {
      subroutineToast = { iceTitle: cardDef(ice).title, subs: fired.filter(f => f.iceId === iceId).map(f => f.label) };
    }
  }

  // 6. Installed board diffs: Opponent "Last Acted", Advancement Hops, Credit Sources, & Virus Purge
  const prevCorpCards = installedCorpMap(prev);
  const nextCorpCards = installedCorpMap(next);
  const prevRunnerCards = installedRunnerMap(prev);
  const nextRunnerCards = installedRunnerMap(next);

  const lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[] = [];
  const derezzed: TableHooks['derezzed'] = [];
  let corpCreditCardSource: { cardId: string; serverId: string } | null = null;
  let runnerCreditCardSource: { cardId: string; bucket: RigBucket } | null = null;
  let corpRezzedCardSource: { cardId: string; serverId: string } | null = null;

  for (const [id, { card, serverId }] of nextCorpCards) {
    const before = prevCorpCards.get(id)?.card;
    if (!before) {
      if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Installed' });
    } else {
      if (!before.isRezzed && card.isRezzed) {
        corpRezzedCardSource = { cardId: id, serverId };
        if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Rezzed' });
      } else if (before.isRezzed && !card.isRezzed) {
        derezzed.push({ cardId: id, serverId });
      } else if (card.advancementCounters > before.advancementCounters) {
        if (!isSetup) {
          tokenHops.push({
            kind: 'advance',
            from: 'corp-clicks-pill',
            to: `card:${id}`,
            fallbackTo: `server:${serverId}`,
          });
        }
        if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Advanced' });
      } else if (card.isRezzed && countersSignature(card) !== countersSignature(before)) {
        corpCreditCardSource = { cardId: id, serverId };
        if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Activated' });
      }
    }
  }

  for (const [id, { card, bucket }] of nextRunnerCards) {
    const before = prevRunnerCards.get(id)?.card;
    if (!before) {
      if (opponentSide === 'runner') lastActed.push({ cardId: id, side: 'runner', label: 'Installed' });
    } else {
      const nextVirus = card.tokens?.virus ?? 0;
      const prevVirus = before.tokens?.virus ?? 0;
      if (countersSignature(card) !== countersSignature(before)) {
        if (nextVirus === prevVirus) runnerCreditCardSource = { cardId: id, bucket };
        if (opponentSide === 'runner') lastActed.push({ cardId: id, side: 'runner', label: 'Activated' });
      }
    }
  }
  const virusPurged = !isSetup && signals.some(sg => sg.type === 'purge');
  let challenge: DetectedTableFx['challenge'] = null;
  let sabotage: DetectedTableFx['sabotage'] = null;
  for (const sg of signals) {
    if (sg.type === 'psi') {
      challenge =
        sg.stage === 'resolve'
          ? { kind: 'psi', phase: 'reveal', sourceCode: sg.sourceCode, corpBid: sg.corpBid ?? 0, runnerBid: sg.runnerBid ?? 0, match: !!sg.match }
          : { kind: 'psi', phase: 'open', sourceCode: sg.sourceCode };
    } else if (sg.type === 'trace') {
      challenge =
        sg.stage === 'resolve'
          ? { kind: 'trace', phase: 'resolve', sourceCode: sg.sourceCode, base: sg.base, strength: sg.strength ?? sg.base, link: sg.link ?? 0, success: !!sg.success }
          : { kind: 'trace', phase: 'open', sourceCode: sg.sourceCode, base: sg.base, ...(sg.stage === 'boost' && { strength: sg.strength }) };
    }
  }

  // 7. Run Lifecycle: Initiation (Circuit Conduit Jack-In), Redirect, and End (Jack-Out vs ETR)
  let runInitiated: Omit<RunInitiatedEvent, 'id'> | null = null;
  if (!prev.activeRun && next.activeRun && !next.activeRun.accessOnly) {
    runInitiated = { serverId: next.activeRun.server };
  }

  let redirect: Omit<RunRedirectEvent, 'id'> | null = null;
  if (prev.activeRun && next.activeRun && prev.activeRun.server !== next.activeRun.server) {
    redirect = {
      fromServer: prev.activeRun.server,
      toServer: next.activeRun.server,
      toLabel: formatServerShort(next, next.activeRun.server),
    };
  } else {
    // Breach-replacement backdoor (Eru Ayase-Pessoa: Archives -> R&D, Beatriz: HQ -> R&D), also when the breach
    // resolved and ended the run in the same step; breaching no server ('none': Burner) draws no arc
    const breach = signals.find(sg => sg.type === 'breach_replace' && sg.to !== 'none' && sg.to !== sg.from);
    if (breach?.type === 'breach_replace') {
      redirect = { fromServer: breach.from, toServer: breach.to, toLabel: formatServerShort(next, breach.to) };
    }
  }

  // Jack out or "end the run" (the engine's run_end signal); a successful run's end has no cue
  let runEnded: Omit<RunEndedEvent, 'id'> | null = null;
  const runEnd = signals.find(sg => sg.type === 'run_end');
  if (runEnd?.type === 'run_end' && !redirect) runEnded = { serverId: runEnd.server, kind: runEnd.kind };

  // 8. Encounter Combat Cues: Breaker Boost & Subroutine Break Slash
  const boostedSet = new Set<string>();
  const nextEnc = next.activeRun?.encounter;
  if (nextEnc) {
    for (const [id, val] of Object.entries(nextEnc.boosts)) {
      const prevVal = prevEnc?.iceId === nextEnc.iceId ? (prevEnc.boosts[id] ?? 0) : 0;
      if (val > prevVal) boostedSet.add(id);
    }
  }
  if (next.activeRun?.runBoosts) {
    for (const [id, val] of Object.entries(next.activeRun.runBoosts)) {
      const prevVal = prev.activeRun?.runBoosts?.[id] ?? 0;
      if (val > prevVal) boostedSet.add(id);
    }
  }
  const boostedBreakerIds = Array.from(boostedSet);

  let brokenSubs: Omit<BrokenSubsEvent, 'seq'> | null = null;
  if (prevEnc && nextEnc && prevEnc.iceId === nextEnc.iceId) {
    const newlyBroken: number[] = [];
    for (let i = 0; i < nextEnc.broken.length; i++) {
      if (!prevEnc.broken[i] && nextEnc.broken[i]) newlyBroken.push(i);
    }
    if (newlyBroken.length > 0) {
      brokenSubs = { iceId: nextEnc.iceId, indices: newlyBroken };
    }
  }

  // 9. Opening & Collapsing Remote Servers
  if (!isSetup) {
    for (const serverId of Object.keys(prev.corp.servers)) {
      if (!CENTRAL_SERVER_IDS.has(serverId) && !next.corp.servers[serverId]) {
        collapsedRemotes.push(serverId);
      }
    }
    for (const serverId of Object.keys(next.corp.servers)) {
      if (!CENTRAL_SERVER_IDS.has(serverId) && !prev.corp.servers[serverId]) {
        openedRemotes.push(serverId);
      }
    }
  }

  // 10. Tabletop Card Flights, Damage Bolts, Credit Streams, Tag Laser & Bad Pub Hop (suppressed on Turn 0)
  let damageHit: Omit<DamageHitEvent, 'id'> | null = null;
  let tagBeam: Omit<TagBeamEvent, 'id'> | null = null;
  let lockdownPulse: 'lock' | 'trigger' | null = null;
  let playedCorpOperation = false;
  let playedRunnerEvent = false;
  let corpScoredFrom: CardFlightAnchor | null = null;

  if (!isSetup) {
    const playedIds = new Set<string>();

    // 10a. Played Operation / Event (Hand -> Large Center Spotlight -> Archives/Heap, Lockdown slot, or Removed pill)
    const nextRfgIdSet = new Set(next.removedFromGame.map(c => c.instanceId));
    const nextLockdown = next.corp.lockdown;
    for (const sg of signals) {
      if (sg.type !== 'play') continue;
      const def = getCardDefinition(sg.cardCode);
      const corp = sg.side === 'corp';
      const isRfg = sg.cardId !== undefined && nextRfgIdSet.has(sg.cardId);
      const isLockdownPlay =
        corp &&
        Boolean(nextLockdown) &&
        ((sg.cardId !== undefined && nextLockdown!.instanceId === sg.cardId) ||
          (!prev.corp.lockdown && nextLockdown!.cardCode === sg.cardCode));
      if (sg.cardId) playedIds.add(sg.cardId);
      if (corp) playedCorpOperation = true;
      else playedRunnerEvent = true;
      if (isLockdownPlay) lockdownPulse = 'lock';
      const pile = corp ? 'pile-archives' : 'pile-heap';
      cardFlights.push({
        kind: 'play',
        side: sg.side,
        from: sg.fromHand ? (corp ? 'hand-corp' : 'hand-runner') : pile,
        to: isLockdownPlay ? 'corp-lockdown' : isRfg ? (corp ? 'zone-corp-removed' : 'zone-runner-removed') : pile,
        ...(isLockdownPlay
          ? { fallbackTo: pile, badge: 'Lockdown', targetCardId: nextLockdown!.instanceId }
          : isRfg
            ? { fallbackTo: pile, badge: 'Removed' }
            : {}),
        cardCode: def.code,
        title: def.title,
      });
    }

    // 10b. Scored / Stolen Agenda -> Center Spotlight -> Center ScoreBoard Pill
    const prevCorpScoreIds = new Set(prev.corp.scoreArea.map(c => c.instanceId));
    for (const agenda of next.corp.scoreArea) {
      if (prevCorpScoreIds.has(agenda.instanceId) || isHidden(agenda)) continue;
      const prevLoc = prevCorpCards.get(agenda.instanceId);
      const from: CardFlightAnchor = prevLoc ? `server:${prevLoc.serverId}` : 'hand-corp';
      corpScoredFrom = from;
      const def = cardDef(agenda);
      cardFlights.push({
        kind: 'score',
        side: 'corp',
        from,
        to: 'score-corp',
        cardCode: def.code,
        title: def.title,
        badge: 'Scored',
        points: def.agenda_points ?? (corpScoreDelta > 0 ? corpScoreDelta : undefined),
      });
    }

    const prevRunnerScoreIds = new Set(prev.runner.scoreArea.map(c => c.instanceId));
    for (const agenda of next.runner.scoreArea) {
      if (prevRunnerScoreIds.has(agenda.instanceId) || isHidden(agenda)) continue;
      const prevLoc = prevCorpCards.get(agenda.instanceId);
      const from: CardFlightAnchor = prevLoc
        ? `server:${prevLoc.serverId}`
        : prev.activeRun
          ? `server:${prev.activeRun.server}`
          : 'pile-rd';
      const def = cardDef(agenda);
      cardFlights.push({
        kind: 'score',
        side: 'runner',
        from,
        to: 'score-runner',
        cardCode: def.code,
        title: def.title,
        badge: 'Stolen',
        points: def.agenda_points ?? (runnerScoreDelta > 0 ? runnerScoreDelta : undefined),
      });
    }

    // 10c. Seamless Draw Flights (R&D -> exact HQ slot, Stack -> exact Grip slot)
    const prevHqIds = new Set(prev.corp.hq.map(c => c.instanceId));
    const newHqCards = next.corp.hq.filter(c => !prevHqIds.has(c.instanceId));
    const corpDrawCapped = Math.min(corpDrawnCount, 3);
    for (let i = 0; i < corpDrawCapped; i++) {
      const landed = newHqCards[i];
      const visible = landed && !isHidden(landed);
      cardFlights.push({
        kind: 'draw',
        side: 'corp',
        from: 'pile-rd',
        to: landed ? `hand-card:${landed.instanceId}` : 'hand-corp',
        fallbackTo: 'hand-corp',
        targetCardId: landed?.instanceId,
        cardCode: visible ? landed.cardCode : null,
        delayMs: i * 65,
      });
    }

    const prevGripIds = new Set(prev.runner.grip.map(c => c.instanceId));
    const newGripCards = next.runner.grip.filter(c => !prevGripIds.has(c.instanceId));
    const runnerDrawCapped = Math.min(runnerDrawnCount, 3);
    for (let i = 0; i < runnerDrawCapped; i++) {
      const landed = newGripCards[i];
      const visible = landed && !isHidden(landed);
      cardFlights.push({
        kind: 'draw',
        side: 'runner',
        from: 'pile-stack',
        to: landed ? `hand-card:${landed.instanceId}` : 'hand-runner',
        fallbackTo: 'hand-runner',
        targetCardId: landed?.instanceId,
        cardCode: visible ? landed.cardCode : null,
        delayMs: i * 65,
      });
    }

    // 10d. Seamless Install Flights (Hand -> exact Board/Rig card slot)
    for (const [id, { card, serverId }] of nextCorpCards) {
      if (!prevCorpCards.has(id)) {
        const visibleFace = !isHidden(card) && (card.isRezzed || card.faceUp);
        cardFlights.push({
          kind: 'install',
          side: 'corp',
          from: 'hand-corp',
          to: `card:${id}`,
          fallbackTo: `server:${serverId}`,
          targetCardId: id,
          cardCode: visibleFace ? card.cardCode : null,
        });
      }
    }
    for (const [id, { card, bucket }] of nextRunnerCards) {
      if (!prevRunnerCards.has(id)) {
        cardFlights.push({
          kind: 'install',
          side: 'runner',
          from: 'hand-runner',
          to: `card:${id}`,
          fallbackTo: `rig-${bucket}`,
          targetCardId: id,
          cardCode: isHidden(card) ? null : card.cardCode,
        });
      }
    }

    // 10e. Trash, Discard, Mill & Return-from-Board Flights
    // Installed server/rig trashes and accessed HQ/R&D trashes stage in center with TRASHED stamp (`staged: true`),
    // while installed cards returned to HQ/Grip or R&D/Stack (e.g. Hermes, Descent, Tatu-Bola, Test Run) fly back as `return`.
    const scoreIds = new Set([...next.corp.scoreArea, ...next.runner.scoreArea].map(c => c.instanceId));
    const rfgIds = new Set(next.removedFromGame.map(c => c.instanceId));
    const prevRfgIds = new Set(prev.removedFromGame.map(c => c.instanceId));
    const nextArchFaceUpMap = new Map(next.corp.archives.faceUp.map(c => [c.instanceId, c]));
    const nextArchFaceDownMap = new Map(next.corp.archives.faceDown.map(c => [c.instanceId, c]));
    const nextHqMap = new Map(next.corp.hq.map(c => [c.instanceId, c]));
    const nextRdMap = new Map(next.corp.rd.map(c => [c.instanceId, c]));
    const prevArchTotal = prev.corp.archives.faceUp.length + prev.corp.archives.faceDown.length;
    const nextArchTotal = next.corp.archives.faceUp.length + next.corp.archives.faceDown.length;
    const hqShrink = prev.corp.hq.length - next.corp.hq.length;
    const archGain = nextArchTotal - prevArchTotal;
    const archFaceDownGain = next.corp.archives.faceDown.length - prev.corp.archives.faceDown.length;
    const corpRdGain = next.corp.rd.length - prev.corp.rd.length;
    const corpNewInstallCount = [...nextCorpCards.keys()].filter(id => !prevCorpCards.has(id)).length;
    let playedCorpArchCount = 0;
    let playedCorpFromHandCount = 0;
    let playedRunnerHeapCount = 0;
    let playedRunnerFromHandCount = 0;
    for (const sg of signals) {
      if (sg.type !== 'play') continue;
      const isRfg = sg.cardId !== undefined && nextRfgIdSet.has(sg.cardId);
      const isLockdownPlay =
        sg.side === 'corp' &&
        Boolean(nextLockdown) &&
        ((sg.cardId !== undefined && nextLockdown!.instanceId === sg.cardId) ||
          (!prev.corp.lockdown && nextLockdown!.cardCode === sg.cardCode));
      if (sg.side === 'corp') {
        if (sg.fromHand) playedCorpFromHandCount += 1;
        if (!isRfg && !isLockdownPlay) playedCorpArchCount += 1;
      } else {
        if (sg.fromHand) playedRunnerFromHandCount += 1;
        if (!isRfg) playedRunnerHeapCount += 1;
      }
    }

    // Active Lockdown expiring at Corp turn start -> flies from Lockdown slot into Archives
    const prevLockdown = prev.corp.lockdown;
    let expiredLockdownId: string | null = null;
    let expiredLockdownArchCount = 0;
    if (prevLockdown && prevLockdown.instanceId !== nextLockdown?.instanceId) {
      const inFaceUp = nextArchFaceUpMap.get(prevLockdown.instanceId);
      const inFaceDown = nextArchFaceDownMap.get(prevLockdown.instanceId);
      if (inFaceUp || inFaceDown) {
        expiredLockdownId = prevLockdown.instanceId;
        expiredLockdownArchCount = 1;
        const visibleCard = inFaceUp ?? prevLockdown;
        const visibleCode = isHidden(visibleCard) ? null : visibleCard.cardCode;
        cardFlights.push({
          kind: 'trash',
          side: 'corp',
          from: 'corp-lockdown',
          fallbackFrom: 'corp-identity',
          to: 'pile-archives',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Expired',
        });
      }
    }

    let corpServerTrashes = 0;
    let corpServerReturnedToHq = 0;
    let corpServerReturnedToRd = 0;
    const unmatchedDepartedCorp: { id: string; card: CardInstance; serverId: string }[] = [];
    for (const [id, { card, serverId }] of prevCorpCards) {
      if (nextCorpCards.has(id) || scoreIds.has(id)) continue;
      if (rfgIds.has(id) && !prevRfgIds.has(id)) continue;
      const inFaceUp = nextArchFaceUpMap.get(id);
      const inFaceDown = nextArchFaceDownMap.get(id);
      if (inFaceUp || inFaceDown) {
        corpServerTrashes += 1;
        const visibleCode = inFaceUp && !isHidden(inFaceUp) ? inFaceUp.cardCode : null;
        cardFlights.push({
          kind: 'trash',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'pile-archives',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Trashed',
          staged: true,
        });
      } else if (nextHqMap.has(id)) {
        corpServerReturnedToHq += 1;
        const visibleCode = !isHidden(card) && (card.isRezzed || card.faceUp) ? card.cardCode : null;
        cardFlights.push({
          kind: 'return',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'hand-corp',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else if (nextRdMap.has(id)) {
        corpServerReturnedToRd += 1;
        const visibleCode = !isHidden(card) && (card.isRezzed || card.faceUp) ? card.cardCode : null;
        cardFlights.push({
          kind: 'return',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'pile-rd',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else {
        unmatchedDepartedCorp.push({ id, card, serverId });
      }
    }

    // Pass 2: masked/hidden destinations (Runner view of HQ / facedown Archives, or either view of R&D)
    let remainingArchHidden = Math.max(0, Math.max(archGain - playedCorpArchCount, archFaceDownGain) - corpServerTrashes);
    let remainingRdHidden = Math.max(0, corpRdGain - corpServerReturnedToRd);
    let remainingHqHidden = Math.max(
      0,
      next.corp.hq.length -
        prev.corp.hq.length -
        corpDrawnCount +
        corpNewInstallCount +
        playedCorpFromHandCount -
        corpServerReturnedToHq,
    );
    for (const { card, serverId } of unmatchedDepartedCorp) {
      const visibleCode = !isHidden(card) && (card.isRezzed || card.faceUp) ? card.cardCode : null;
      if (remainingArchHidden > 0) {
        remainingArchHidden -= 1;
        corpServerTrashes += 1;
        cardFlights.push({
          kind: 'trash',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'pile-archives',
          cardCode: null,
          badge: 'Trashed',
          staged: true,
        });
      } else if (remainingHqHidden > 0) {
        remainingHqHidden -= 1;
        corpServerReturnedToHq += 1;
        cardFlights.push({
          kind: 'return',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'hand-corp',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else if (remainingRdHidden > 0) {
        remainingRdHidden -= 1;
        corpServerReturnedToRd += 1;
        cardFlights.push({
          kind: 'return',
          side: 'corp',
          from: `server:${serverId}`,
          to: 'pile-rd',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      }
    }

    // Sabotage: its cards are blown out of HQ and R&D after the charges go off (they replace the plain discard / mill flights)
    const sabotageSignal = signals.find(sg => sg.type === 'sabotage');
    if (sabotageSignal) {
      const { fromHq, fromRd, sourceId } = sabotageSignal;
      const sourceRunner = sourceId ? (nextRunnerCards.get(sourceId) ?? prevRunnerCards.get(sourceId)) : undefined;
      sabotage =
        sourceId && sourceId === next.runner.identity.instanceId
          ? { fromHq, fromRd, from: 'runner-identity' }
          : sourceId && sourceRunner
            ? { fromHq, fromRd, from: `card:${sourceId}`, fallbackFrom: `rig-${sourceRunner.bucket}` }
            : { fromHq, fromRd, from: 'centerline', fallbackFrom: 'runner-identity' };
      const shown = sabotageCharges(fromHq, fromRd);
      for (let i = 0; i < shown.hq + shown.rd; i++) {
        cardFlights.push({
          kind: 'trash',
          side: 'corp',
          from: i < shown.hq ? 'server:hq' : 'pile-rd',
          fallbackFrom: i < shown.hq ? 'hand-corp' : 'server:rd',
          to: 'pile-archives',
          cardCode: null,
          badge: 'Sabotaged',
          delayMs: i * 60,
        });
      }
    }

    // Corp HQ discard / HQ access-trash
    const remainingArchGainAfterServer = sabotageSignal
      ? 0
      : Math.max(0, archGain - corpServerTrashes - playedCorpArchCount - expiredLockdownArchCount);
    const corpHandDiscards =
      hqShrink > 0 && remainingArchGainAfterServer > 0
        ? Math.min(2, hqShrink, remainingArchGainAfterServer)
        : 0;
    const isAccessPhase = prev.activeRun?.phase === 'access';
    const prevArchFaceUpOnly = new Set(prev.corp.archives.faceUp.map(c => c.instanceId));
    const newlyFaceUpArch = next.corp.archives.faceUp.filter(
      c =>
        !prevArchFaceUpOnly.has(c.instanceId) &&
        !playedIds.has(c.instanceId) &&
        c.instanceId !== expiredLockdownId &&
        !prevCorpCards.has(c.instanceId),
    );
    for (let i = 0; i < corpHandDiscards; i++) {
      const trashedCard = isAccessPhase ? newlyFaceUpArch[i] : undefined;
      const visibleCode = trashedCard && !isHidden(trashedCard) ? trashedCard.cardCode : null;
      cardFlights.push({
        kind: 'trash',
        side: 'corp',
        from: isAccessPhase ? 'server:hq' : 'hand-corp',
        to: 'pile-archives',
        cardCode: visibleCode,
        title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
        badge: isAccessPhase ? 'Trashed' : 'Discard',
        staged: isAccessPhase || undefined,
        delayMs: i * 65,
      });
    }

    // R&D mill / R&D access-trash
    const corpRdShrink = prev.corp.rd.length - next.corp.rd.length;
    const rdToArchCount =
      corpRdShrink > corpDrawnCount && remainingArchGainAfterServer > corpHandDiscards
        ? Math.min(3, corpRdShrink - corpDrawnCount, remainingArchGainAfterServer - corpHandDiscards)
        : 0;
    for (let i = 0; i < rdToArchCount; i++) {
      const milled = newlyFaceUpArch[isAccessPhase ? corpHandDiscards + i : i];
      const visibleCode = milled && !isHidden(milled) ? milled.cardCode : null;
      cardFlights.push({
        kind: 'trash',
        side: 'corp',
        from: 'pile-rd',
        to: 'pile-archives',
        cardCode: visibleCode,
        title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
        badge: isAccessPhase ? 'Trashed' : 'Milled',
        staged: isAccessPhase || undefined,
        delayMs: i * 65,
      });
    }

    // Runner Rig trashes (unified center TRASHED stamp -> Heap) & returns to Grip / Stack
    const nextHeapMap = new Map(next.runner.heap.map(c => [c.instanceId, c]));
    const nextGripMap = new Map(next.runner.grip.map(c => [c.instanceId, c]));
    const nextStackMap = new Map(next.runner.stack.map(c => [c.instanceId, c]));
    const runnerRigTrashedIds = new Set<string>();
    let runnerRigReturnedToGrip = 0;
    let runnerRigReturnedToStack = 0;
    const unmatchedDepartedRunner: { card: CardInstance; bucket: RigBucket }[] = [];
    for (const [id, { card, bucket }] of prevRunnerCards) {
      if (nextRunnerCards.has(id)) continue;
      if (rfgIds.has(id) && !prevRfgIds.has(id)) continue;
      const inHeap = nextHeapMap.get(id);
      if (inHeap) {
        runnerRigTrashedIds.add(id);
        const visibleCode = isHidden(inHeap) ? null : inHeap.cardCode;
        cardFlights.push({
          kind: 'trash',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'pile-heap',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Trashed',
          staged: true,
        });
      } else if (nextGripMap.has(id)) {
        runnerRigReturnedToGrip += 1;
        const visibleCode = isHidden(card) ? null : card.cardCode;
        cardFlights.push({
          kind: 'return',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'hand-runner',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else if (nextStackMap.has(id)) {
        runnerRigReturnedToStack += 1;
        const visibleCode = isHidden(card) ? null : card.cardCode;
        cardFlights.push({
          kind: 'return',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'pile-stack',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else {
        unmatchedDepartedRunner.push({ card, bucket });
      }
    }
    const runnerStackGain = next.runner.stack.length - prev.runner.stack.length;
    const runnerNewInstallCount = [...nextRunnerCards.keys()].filter(id => !prevRunnerCards.has(id)).length;
    let remainingRunnerStackHidden = Math.max(0, runnerStackGain - runnerRigReturnedToStack);
    let remainingGripHidden = Math.max(
      0,
      gripDelta - runnerDrawnCount + runnerNewInstallCount + playedRunnerFromHandCount - runnerRigReturnedToGrip,
    );
    for (const { card, bucket } of unmatchedDepartedRunner) {
      const visibleCode = isHidden(card) ? null : card.cardCode;
      if (remainingRunnerStackHidden > 0) {
        remainingRunnerStackHidden -= 1;
        runnerRigReturnedToStack += 1;
        cardFlights.push({
          kind: 'return',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'pile-stack',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      } else if (remainingGripHidden > 0) {
        remainingGripHidden -= 1;
        runnerRigReturnedToGrip += 1;
        cardFlights.push({
          kind: 'return',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'hand-runner',
          cardCode: visibleCode,
          title: visibleCode ? getCardDefinition(visibleCode).title : undefined,
          badge: 'Returned',
        });
      }
    }

    // 10e-pre. Damage FX: the source strikes the grip (meat thrust, net/core ghost strike), then each lost card breaks in place
    if (hadDamage) {
      const inRunConduit = Boolean(prev.activeRun && !prev.activeRun.accessOnly);
      const encounteredIceId = inRunConduit ? (prev.activeRun?.encounter?.iceId ?? null) : null;
      const agendaTriggered = corpScoreDelta > 0 || runnerScoreDelta > 0;

      const nextCorpScoreById = new Map(next.corp.scoreArea.map(c => [c.instanceId, c]));
      const scoredAgendaCounterSpent = prev.corp.scoreArea.some(c => {
        const after = nextCorpScoreById.get(c.instanceId);
        return Boolean(after && countersSignature(after) !== countersSignature(c));
      });

      let corpSelfTrashedSource: { cardId: string; serverId: string } | null = null;
      if (!agendaTriggered && !playedCorpOperation && !encounteredIceId) {
        for (const [id, { serverId }] of prevCorpCards) {
          if (!nextCorpCards.has(id)) {
            corpSelfTrashedSource = { cardId: id, serverId };
            break;
          }
        }
      }

      const installedCorpSource = corpRezzedCardSource ?? corpCreditCardSource ?? corpSelfTrashedSource;
      // The card the engine says dealt it (a signal's sourceId, when the viewer sees it), if it is on the table
      const sourceId = damageSignals.find(sg => sg.sourceId)?.sourceId;
      const sourceIsLockdown = Boolean(
        sourceId && (next.corp.lockdown?.instanceId === sourceId || prev.corp.lockdown?.instanceId === sourceId),
      );
      // An agenda scored or stolen this step is showcased at the centerline: its damage starts there, not from its old server
      const sourceScored = !!sourceId && [...next.corp.scoreArea, ...next.runner.scoreArea].some(c => c.instanceId === sourceId);
      const sourceCorp = sourceId && !sourceScored ? (nextCorpCards.get(sourceId) ?? prevCorpCards.get(sourceId)) : undefined;
      const sourceRunner = sourceId ? (nextRunnerCards.get(sourceId) ?? prevRunnerCards.get(sourceId)) : undefined;
      let from: CardFlightAnchor | null;
      let fallbackFrom: CardFlightAnchor | undefined;
      // The Runner's own card hurt them (Topan, a cybernetic's install cost): no strike, only the break (Jeff 12-11)
      const selfInflicted = damageSignals.every(sg => !sg.byCorp);

      if (selfInflicted) {
        from = null;
      } else if (sourceIsLockdown) {
        from = 'corp-lockdown';
        fallbackFrom = 'corp-identity';
        if (!lockdownPulse) lockdownPulse = 'trigger';
      } else if (sourceId && sourceId === next.corp.identity.instanceId) {
        from = 'corp-identity';
      } else if (sourceId && sourceId === next.runner.identity.instanceId) {
        from = 'runner-identity';
      } else if (sourceId && sourceCorp) {
        from = `card:${sourceId}`;
        fallbackFrom = `server:${sourceCorp.serverId}`;
      } else if (sourceId && sourceRunner) {
        from = `card:${sourceId}`;
        fallbackFrom = `rig-${sourceRunner.bucket}`;
      } else if (encounteredIceId) {
        from = `card:${encounteredIceId}`;
        fallbackFrom = `server:${prev.activeRun!.server}`;
      } else if (agendaTriggered) {
        from = 'centerline';
        fallbackFrom = corpScoreDelta > 0 ? 'score-corp' : 'score-runner';
      } else if (playedCorpOperation) {
        from = 'centerline';
        fallbackFrom = 'corp-identity';
      } else if (playedRunnerEvent) {
        from = 'centerline';
        fallbackFrom = 'runner-identity';
      } else if (scoredAgendaCounterSpent) {
        from = 'score-corp';
      } else if (installedCorpSource) {
        from = `card:${installedCorpSource.cardId}`;
        fallbackFrom = `server:${installedCorpSource.serverId}`;
      } else if (inRunConduit && prev.activeRun) {
        from = `server:${prev.activeRun.server}`;
      } else {
        from = 'corp-identity';
        fallbackFrom = 'server:hq';
      }

      const sourceStrikesFromItself =
        !!sourceId &&
        (from === `card:${sourceId}` ||
          (from === 'corp-lockdown' && sourceIsLockdown) ||
          (from === 'corp-identity' && sourceId === next.corp.identity.instanceId) ||
          (from === 'runner-identity' && sourceId === next.runner.identity.instanceId) ||
          (from === 'centerline' && (sourceScored || playedIds.has(sourceId))));
      damageHit = {
        damageType: damageSignals.some(sg => sg.damageType === 'core') || coreDelta > 0
          ? 'core'
          : damageSignals.some(sg => sg.damageType === 'meat')
            ? 'meat'
            : 'net',
        from,
        fallbackFrom,
        // The source's art only where the strike starts at that very card (else a plain frame, never the wrong face)
        sourceCode: sourceStrikesFromItself ? (damageSignals.find(sg => sg.sourceId === sourceId)?.sourceCode ?? null) : null,
        to: 'hand-runner',
        amount: Math.max(1, damageDealt),
        lost: [],
      };
    }

    // Runner Grip discards into Heap (fast arcs); damage losses go on the damage hit instead
    const prevHeapOnlyIds = new Set(prev.runner.heap.map(c => c.instanceId));
    let runnerGripDiscards = 0;
    const maxGripDiscards = hadDamage ? 5 : 3;
    if (next.runner.grip.length < prev.runner.grip.length || hadDamage) {
      for (const c of next.runner.heap) {
        if (prevHeapOnlyIds.has(c.instanceId) || playedIds.has(c.instanceId) || runnerRigTrashedIds.has(c.instanceId)) {
          continue;
        }
        if (runnerGripDiscards >= maxGripDiscards) break;
        if (damageHit) {
          // A damage loss breaks in place in the overlay instead of flying to the heap
          damageHit.lost.push({ cardId: c.instanceId, cardCode: isHidden(c) ? null : c.cardCode });
        } else {
          cardFlights.push({
            kind: 'trash',
            side: 'runner',
            from: 'hand-runner',
            to: 'pile-heap',
            cardCode: isHidden(c) ? null : c.cardCode,
            badge: 'Discard',
            delayMs: runnerGripDiscards * 65,
          });
        }
        runnerGripDiscards += 1;
      }
    }

    // Runner Stack mill -> Heap
    const stackShrink = prev.runner.stack.length - next.runner.stack.length;
    const heapGain = next.runner.heap.length - prev.runner.heap.length;
    const accountedHeap = runnerRigTrashedIds.size + runnerGripDiscards + playedRunnerHeapCount;
    const stackMillCount =
      stackShrink > runnerDrawnCount && heapGain > accountedHeap
        ? Math.min(3, stackShrink - runnerDrawnCount, heapGain - accountedHeap)
        : 0;
    if (stackMillCount > 0) {
      const milledCards = next.runner.heap.filter(
        c => !prevHeapOnlyIds.has(c.instanceId) && !playedIds.has(c.instanceId) && !runnerRigTrashedIds.has(c.instanceId),
      );
      for (let i = 0; i < stackMillCount; i++) {
        const c = milledCards[i];
        cardFlights.push({
          kind: 'trash',
          side: 'runner',
          from: 'pile-stack',
          to: 'pile-heap',
          cardCode: c && !isHidden(c) ? c.cardCode : null,
          badge: 'Milled',
          delayMs: i * 65,
        });
      }
    }

    // 10f. Recursion & Shuffle-Back Flights
    const remainingCorpRdGain = Math.max(0, corpRdGain - corpServerReturnedToRd);
    const remainingCorpHqGain = Math.max(0, next.corp.hq.length - prev.corp.hq.length - corpDrawnCount - corpServerReturnedToHq);
    if (remainingCorpRdGain > 0) {
      const archShrink = prevArchTotal - nextArchTotal;
      if (archShrink > 0) {
        const count = Math.min(2, remainingCorpRdGain, archShrink);
        for (let i = 0; i < count; i++) {
          cardFlights.push({
            kind: 'return',
            side: 'corp',
            from: 'pile-archives',
            to: 'pile-rd',
            cardCode: null,
            badge: 'Shuffled',
            delayMs: i * 65,
          });
        }
      } else if (hqShrink > 0) {
        const count = Math.min(2, remainingCorpRdGain, hqShrink);
        for (let i = 0; i < count; i++) {
          cardFlights.push({
            kind: 'return',
            side: 'corp',
            from: 'hand-corp',
            to: 'pile-rd',
            cardCode: null,
            badge: 'Returned',
            delayMs: i * 65,
          });
        }
      }
    } else if (prevArchTotal > nextArchTotal && remainingCorpHqGain > 0) {
      const count = Math.min(2, prevArchTotal - nextArchTotal, remainingCorpHqGain);
      for (let i = 0; i < count; i++) {
        cardFlights.push({
          kind: 'return',
          side: 'corp',
          from: 'pile-archives',
          to: 'hand-corp',
          cardCode: null,
          badge: 'Retrieved',
          delayMs: i * 65,
        });
      }
    }

    const remainingRunnerStackGain = Math.max(0, runnerStackGain - runnerRigReturnedToStack);
    const remainingRunnerGripGain = Math.max(0, gripDelta - runnerDrawnCount - runnerRigReturnedToGrip);
    const heapShrink = prev.runner.heap.length - next.runner.heap.length;
    if (remainingRunnerStackGain > 0) {
      if (heapShrink > 0) {
        const count = Math.min(2, remainingRunnerStackGain, heapShrink);
        for (let i = 0; i < count; i++) {
          cardFlights.push({
            kind: 'return',
            side: 'runner',
            from: 'pile-heap',
            to: 'pile-stack',
            cardCode: null,
            badge: 'Shuffled',
            delayMs: i * 65,
          });
        }
      } else if (gripDelta < 0) {
        const count = Math.min(2, remainingRunnerStackGain, -gripDelta);
        for (let i = 0; i < count; i++) {
          cardFlights.push({
            kind: 'return',
            side: 'runner',
            from: 'hand-runner',
            to: 'pile-stack',
            cardCode: null,
            badge: 'Returned',
            delayMs: i * 65,
          });
        }
      }
    } else if (heapShrink > 0 && remainingRunnerGripGain > 0) {
      const count = Math.min(2, heapShrink, remainingRunnerGripGain);
      for (let i = 0; i < count; i++) {
        cardFlights.push({
          kind: 'return',
          side: 'runner',
          from: 'pile-heap',
          to: 'hand-runner',
          cardCode: null,
          badge: 'Retrieved',
          delayMs: i * 65,
        });
      }
    }

    // 10g. Removed From Game (RFG) flights -> relevant side's Removed pill (the engine's rfg signal names owner and origin)
    const rfgSignals = new Map(signals.flatMap(sg => (sg.type === 'rfg' ? [[sg.cardId, sg] as const] : [])));
    let rfgCount = 0;
    for (const c of next.removedFromGame) {
      if (prevRfgIds.has(c.instanceId) || playedIds.has(c.instanceId)) continue;
      if (rfgCount >= 4) break;
      const corpLoc = prevCorpCards.get(c.instanceId);
      const runnerLoc = prevRunnerCards.get(c.instanceId);
      const fromCorpScore = prevCorpScoreIds.has(c.instanceId);
      const fromRunnerScore = prevRunnerScoreIds.has(c.instanceId);
      const rfg = rfgSignals.get(c.instanceId);
      const side: SideCode = rfg?.side ?? (isHidden(c) ? (runnerLoc || fromRunnerScore ? 'runner' : 'corp') : cardDef(c).side_code);
      const from: CardFlightAnchor = corpLoc
        ? `server:${corpLoc.serverId}`
        : runnerLoc
          ? `rig-${runnerLoc.bucket}`
          : fromCorpScore
            ? 'score-corp'
            : fromRunnerScore
              ? 'score-runner'
              : prevArchFaceUpOnly.has(c.instanceId)
                ? 'pile-archives'
                : prevHeapOnlyIds.has(c.instanceId)
                  ? 'pile-heap'
                  : rfg?.from === 'access' && prev.activeRun
                    ? `server:${prev.activeRun.breachInstead && prev.activeRun.breachInstead !== 'none' ? prev.activeRun.breachInstead : prev.activeRun.server}`
                    : rfg?.from === 'deck'
                    ? side === 'corp'
                      ? 'pile-rd'
                      : 'pile-stack'
                    : side === 'corp'
                      ? 'hand-corp'
                      : 'hand-runner';
      cardFlights.push({
        kind: 'return',
        side,
        from,
        to: side === 'corp' ? 'zone-corp-removed' : 'zone-runner-removed',
        fallbackTo: side === 'corp' ? 'pile-archives' : 'pile-heap',
        cardCode: isHidden(c) ? null : c.cardCode,
        badge: 'Removed',
        delayMs: rfgCount * 65,
      });
      rfgCount += 1;
    }

    const corpIdFired = signals.some(sg => sg.type === 'id_fired' && sg.side === 'corp');
    const runnerIdFired = signals.some(sg => sg.type === 'id_fired' && sg.side === 'runner');

    // 10h. Gain-Only Official NSG Credit Streams (Source -> Credit Pool)
    if (corpCredDelta > 0) {
      const from: CardFlightAnchor = playedCorpOperation
        ? 'centerline'
        : corpScoredFrom
          ? corpScoredFrom
          : corpCreditCardSource
            ? `card:${corpCreditCardSource.cardId}`
            : corpIdFired
              ? 'corp-identity'
              : 'corp-clicks-pill';
      const fallbackFrom: CardFlightAnchor | undefined = corpCreditCardSource
        ? `server:${corpCreditCardSource.serverId}`
        : undefined;
      creditStreams.push({
        side: 'corp',
        from,
        fallbackFrom,
        to: 'corp-credits',
        amount: corpCredDelta,
      });
    }
    if (runnerCredDelta > 0) {
      const from: CardFlightAnchor = playedRunnerEvent
        ? 'centerline'
        : runnerCreditCardSource
          ? `card:${runnerCreditCardSource.cardId}`
          : prev.activeRun
            ? `server:${prev.activeRun.server}`
            : runnerIdFired
              ? 'runner-identity'
              : 'runner-clicks-pill';
      const fallbackFrom: CardFlightAnchor | undefined = runnerCreditCardSource
        ? `rig-${runnerCreditCardSource.bucket}`
        : undefined;
      creditStreams.push({
        side: 'runner',
        from,
        fallbackFrom,
        to: 'runner-credits',
        amount: runnerCredDelta,
      });
    }

    // 10i. Amber Tag Target-Lock Laser (Source -> Runner Tags pill)
    if (tagDelta > 0) {
      const prevPrompt = prev.pendingPrompts[0];
      const promptFromLockdown =
        Boolean(prevPrompt && 'sourceCardId' in prevPrompt && prevPrompt.sourceCardId === prev.corp.lockdown?.instanceId);
      const syncLockdownTriggered =
        !prev.activeRun?.encounter?.iceId &&
        !playedCorpOperation &&
        prev.corp.lockdown?.cardCode === '26118' &&
        (promptFromLockdown || (!prev.activeRun && !!next.activeRun));
      if (syncLockdownTriggered && !lockdownPulse) lockdownPulse = 'trigger';
      const from: CardFlightAnchor = syncLockdownTriggered
        ? 'corp-lockdown'
        : prev.activeRun?.encounter?.iceId
          ? `card:${prev.activeRun.encounter.iceId}`
          : prev.activeRun
            ? `server:${prev.activeRun.server}`
            : playedCorpOperation
              ? 'centerline'
              : corpIdFired
                ? 'corp-identity'
                : 'hand-corp';
      const fallbackFrom: CardFlightAnchor | undefined = syncLockdownTriggered
        ? 'corp-identity'
        : prev.activeRun?.encounter?.iceId
          ? `server:${prev.activeRun.server}`
          : undefined;
      tagBeam = {
        from,
        fallbackFrom,
        to: 'runner-tags',
        amount: tagDelta,
      };
    }

    // 10j. Bad Publicity Floating NSG Newspaper (Source -> Corp Bad Pub pill)
    if (bpDelta > 0) {
      const from: CardFlightAnchor = corpScoredFrom
        ? corpScoredFrom
        : corpRezzedCardSource
          ? `card:${corpRezzedCardSource.cardId}`
          : playedCorpOperation
            ? 'centerline'
            : 'hand-corp';
      const fallbackFrom: CardFlightAnchor | undefined = corpRezzedCardSource
        ? `server:${corpRezzedCardSource.serverId}`
        : undefined;
      tokenHops.push({
        kind: 'badpub',
        from,
        fallbackFrom,
        to: 'corp-bad-publicity',
        amount: bpDelta,
      });
    }

    // 10l. Deck Shuffle Riffle (R&D / Stack), from the shuffle signal
    for (const side of ['corp', 'runner'] as const) {
      if (signals.some(sg => sg.type === 'shuffle' && sg.side === side)) shuffledDecks.push(side);
    }
  }

  // 11. Table hooks & derived animation payloads (viewer-safe)
  const nextCounted = isSetup ? null : countedCards(next);
  const hooks: TableHooks = {
    identityFired: signals.flatMap(sg => (sg.type === 'id_fired' ? [{ side: sg.side, ...(sg.cardId && { cardId: sg.cardId }), cardCode: sg.cardCode }] : [])),
    reveals: signals.flatMap(sg => (sg.type === 'reveal' ? [{ side: sg.side, cards: sg.cards.map(c => ({ ...c })) }] : [])),
    derezzed: isSetup ? [] : derezzed,
    moved: isSetup ? [] : movedCorpCards(prev, next, prevCorpCards, nextCorpCards),
    counters: nextCounted ? counterChanges(countedCards(prev), nextCounted) : [],
    hosting: nextCounted ? hostingChanges(prev, next, nextCounted) : [],
    subroutines: subroutineChanges(prev, next),
    memoryDelta: isSetup ? 0 : next.runner.memoryUnitsTotal - prev.runner.memoryUnitsTotal,
    handSize: isSetup
      ? []
      : (['corp', 'runner'] as const).flatMap(side => {
          const delta = next[side].handSizeLimit - prev[side].handSizeLimit;
          return delta !== 0 ? [{ side, delta }] : [];
        }),
    runCredits: runCreditChanges(prev, next),
  };

  // In-place & search card reveals: pick the viewer-safe origin anchor for each reveal signal
  const reveals: Omit<RevealFxEvent, 'id'>[] = [];
  for (const rev of hooks.reveals) {
    if (rev.cards.length === 0) continue;
    const cards = rev.cards.slice(0, 3);
    const firstId = cards.find(c => c.id)?.id;
    let from: CardFlightAnchor;
    let fallbackFrom: CardFlightAnchor | undefined;
    if (firstId && (nextCorpCards.has(firstId) || nextRunnerCards.has(firstId))) {
      from = `card:${firstId}`;
      fallbackFrom = rev.side === 'corp' ? 'hand-corp' : 'hand-runner';
    } else if (firstId && (rev.side === 'corp' ? next.corp.hq : next.runner.grip).some(c => c.instanceId === firstId)) {
      from = `hand-card:${firstId}`;
      fallbackFrom = rev.side === 'corp' ? 'hand-corp' : 'hand-runner';
    } else if (firstId && (rev.side === 'corp' ? next.corp.rd : next.runner.stack).some(c => c.instanceId === firstId)) {
      from = rev.side === 'corp' ? 'pile-rd' : 'pile-stack';
      fallbackFrom = rev.side === 'corp' ? 'hand-corp' : 'hand-runner';
    } else if (rev.side === 'corp') {
      const hqUnchanged = prev.corp.hq.length === next.corp.hq.length;
      const rdChanged = prev.corp.rd.length !== next.corp.rd.length;
      from = rdChanged || (hqUnchanged && next.corp.rd.length > 0 && !firstId) ? 'pile-rd' : 'hand-corp';
      fallbackFrom = from === 'pile-rd' ? 'hand-corp' : 'pile-rd';
    } else {
      const stackChanged = prev.runner.stack.length !== next.runner.stack.length;
      from = stackChanged ? 'pile-stack' : 'hand-runner';
      fallbackFrom = from === 'pile-stack' ? 'hand-runner' : 'pile-stack';
    }
    reveals.push({ side: rev.side, from, fallbackFrom, cards });
  }

  // Installed ice/root swaps & relocations (viewer-safe face visibility)
  const cardMoves: Omit<CardMoveEvent, 'id'>[] = hooks.moved.map(m => {
    const entry = nextCorpCards.get(m.cardId);
    const card = entry?.card;
    const visibleFace = card && !isHidden(card) && (card.isRezzed || card.faceUp);
    return {
      ...m,
      cardCode: visibleFace ? card.cardCode : null,
      side: 'corp',
    };
  });

  // MU & Max Hand Size stat callouts (core damage keeps its existing damage callout)
  if (!isSetup) {
    if (hooks.memoryDelta !== 0) {
      callouts.push({
        slot: 'runner-mu',
        label: `${hooks.memoryDelta > 0 ? '+' : '−'}${Math.abs(hooks.memoryDelta)} MU`,
        tone: 'mu',
        side: 'runner',
      });
    }
    for (const { side, delta } of hooks.handSize) {
      if (side === 'runner' && delta < 0 && coreDelta > 0) continue;
      const slot: StatCalloutSlot = side === 'corp' ? 'corp-hand' : 'runner-hand';
      if (!callouts.some(c => c.slot === slot)) {
        callouts.push({
          slot,
          label: `${delta > 0 ? '+' : '−'}${Math.abs(delta)} Max`,
          tone: 'mu',
          side,
        });
      }
    }
    if (hooks.runCredits.length > 0 && runnerCredDelta === 0) {
      const totalRunDelta = hooks.runCredits.reduce((n, r) => n + r.delta, 0);
      if (totalRunDelta !== 0) {
        callouts.push({
          slot: 'runner-credits',
          label: `${totalRunDelta > 0 ? '+' : '−'}${Math.abs(totalRunDelta)} Run`,
          tone: totalRunDelta > 0 ? 'credit-up' : 'credit-down',
          side: 'runner',
        });
      }
    }
  }

  const prevMark = markedServerOf(prev);
  const nextMark = markedServerOf(next);
  const markIdentified = nextMark && nextMark !== prevMark ? { serverId: nextMark } : null;
  const markCleared = prevMark && !nextMark ? { serverId: prevMark } : null;

  // Newly assigned chosenCardId targets (e.g. Boomerang or Trieste Model Bioroids choosing a piece of ice)
  const chosenTargets: { cardId: string; targetId: string }[] = [];
  if (!isSetup) {
    const prevChosen = new Map<string, string>();
    for (const c of prevRunnerCards.values()) if (c.card.chosenCardId) prevChosen.set(c.card.instanceId, c.card.chosenCardId);
    for (const c of prevCorpCards.values()) if (c.card.chosenCardId) prevChosen.set(c.card.instanceId, c.card.chosenCardId);
    for (const c of nextRunnerCards.values()) {
      const targetId = c.card.chosenCardId;
      if (targetId && prevChosen.get(c.card.instanceId) !== targetId) chosenTargets.push({ cardId: c.card.instanceId, targetId });
    }
    for (const c of nextCorpCards.values()) {
      const targetId = c.card.chosenCardId;
      if (targetId && prevChosen.get(c.card.instanceId) !== targetId) chosenTargets.push({ cardId: c.card.instanceId, targetId });
    }
  }

  // Deciding final-play summary for GameOverModal (viewer-safe: relies only on visible card codes/signals)
  let finalPlay: FinalPlaySummary | null = null;
  if (!prev.winner && next.winner) {
    const reason = next.winReason ?? '';
    const lowerReason = reason.toLowerCase();
    if (!lowerReason.includes('conceded')) {
      if (lowerReason.includes('flatline')) {
        const dmgSourceCode = [...damageSignals].reverse().find(sg => sg.sourceCode)?.sourceCode ?? null;
        const spotlightCode =
          cardFlights.find(f => (f.kind === 'score' || f.kind === 'play') && f.cardCode)?.cardCode ?? null;
        const encIceId = prev.activeRun?.encounter?.iceId ?? null;
        const encIce = encIceId ? prevCorpCards.get(encIceId)?.card : undefined;
        const encIceCode = encIce && !isHidden(encIce) ? encIce.cardCode : null;
        const sourceCode = dmgSourceCode ?? spotlightCode ?? encIceCode;
        const def = sourceCode ? getCardDefinition(sourceCode) : null;
        const gripBefore = prev.runner.grip.length;
        const gripText = gripBefore === 1 ? '1 card in Grip' : `${gripBefore} cards in Grip`;
        const dmgType = damageSignals[damageSignals.length - 1]?.damageType ?? 'net';
        const detail = hadDamage
          ? `Dealt ${Math.max(1, damageDealt)} ${dmgType} damage (${gripText})`
          : next.runner.handSizeLimit < 0
            ? 'Max hand size dropped below 0'
            : 'Runner flatlined';
        finalPlay = {
          cardCode: def ? sourceCode : null,
          cardTitle: def?.title ?? null,
          badge: 'FLATLINE',
          headline: def?.title ?? 'Runner Flatlined',
          detail,
          tone: 'damage',
        };
      } else if (lowerReason.includes('decked out')) {
        finalPlay = {
          cardCode: null,
          cardTitle: null,
          badge: 'DECKED',
          headline: 'R&D Depleted',
          detail: 'Corp attempted to draw from an empty R&D',
          tone: 'neutral',
        };
      } else if (corpScoreDelta > 0 || runnerScoreDelta > 0) {
        const scoreFlight =
          cardFlights.find(f => f.kind === 'score' && f.side === next.winner) ??
          cardFlights.find(f => f.kind === 'score');
        const code = scoreFlight?.cardCode ?? null;
        const def = code ? getCardDefinition(code) : null;
        const pts = next.winner === 'corp' ? corpScoreDelta : runnerScoreDelta;
        const total = next.winner === 'corp' ? next.corp.score : next.runner.score;
        const verb = scoreFlight?.badge === 'Stolen' || next.winner === 'runner' ? 'Stolen' : 'Scored';
        finalPlay = {
          cardCode: def ? code : null,
          cardTitle: def?.title ?? null,
          badge: verb.toUpperCase(),
          headline: def?.title ?? (verb === 'Stolen' ? 'Agenda Stolen' : 'Agenda Scored'),
          detail: `${verb}${pts > 0 ? ` (+${pts} pts → ${total})` : ` (${total} pts)`}`,
          tone: 'score',
        };
      } else {
        const altCode = cardFlights.find(f => f.cardCode)?.cardCode ?? null;
        const def = altCode ? getCardDefinition(altCode) : null;
        finalPlay = {
          cardCode: def ? altCode : null,
          cardTitle: def?.title ?? null,
          badge: 'VICTORY',
          headline: def?.title ?? (next.winner === 'corp' ? 'Corp Victory' : 'Runner Victory'),
          detail: reason || `${next.winner === 'corp' ? 'Corp' : 'Runner'} wins`,
          tone: 'neutral',
        };
      }
    }
  }

  const identityFlips: Omit<IdentityFlipEvent, 'id'>[] = [];
  if (!isSetup) {
    for (const side of ['corp', 'runner'] as const) {
      const prevId = prev[side].identity;
      const nextId = next[side].identity;
      if (prevId.instanceId === nextId.instanceId && Boolean(prevId.flipped) !== Boolean(nextId.flipped)) {
        const title = shownCardDef(nextId, next).title;
        const colon = title.indexOf(': ');
        const subtitle = colon >= 0 ? title.slice(colon + 2) : title;
        identityFlips.push({ side, flipped: Boolean(nextId.flipped), subtitle });
      }
    }
  }

  const seenPassiveTrigger = new Set<string>();
  const passiveTriggers: { cardId: string; side: SideCode; cardCode?: string }[] = [];
  if (!isSetup) {
    for (const sg of signals) {
      if (sg.type !== 'card_fired' || !sg.cardId || seenPassiveTrigger.has(sg.cardId)) continue;
      seenPassiveTrigger.add(sg.cardId);
      passiveTriggers.push({
        cardId: sg.cardId,
        side: sg.side,
        ...(sg.cardCode !== undefined && { cardCode: sg.cardCode }),
      });
    }
    // Also flash a board permanent when it opens a new prompt to the local viewer (e.g. LilyPAD / Umbrella draw prompt).
    // Computed purely from the viewer's own pendingPrompts so it never mutates engine signals or leaks hidden prompts.
    const nextPrompt = next.pendingPrompts[0];
    const prevPrompt = prev.pendingPrompts[0];
    if (
      nextPrompt &&
      nextPrompt.id !== prevPrompt?.id &&
      'source' in nextPrompt &&
      nextPrompt.source?.instanceId &&
      !seenPassiveTrigger.has(nextPrompt.source.instanceId)
    ) {
      const srcId = nextPrompt.source.instanceId;
      const onBoard = nextCorpCards.get(srcId)?.card ?? nextRunnerCards.get(srcId)?.card;
      if (onBoard) {
        const def = cardDef(onBoard);
        if (def.type_code !== 'identity') {
          seenPassiveTrigger.add(srcId);
          passiveTriggers.push({ cardId: srcId, side: def.side_code, cardCode: onBoard.cardCode });
        }
      }
    }
  }

  return {
    hooks,
    callouts,
    subroutineToast,
    lastActed,
    redirect,
    runInitiated,
    runEnded,
    markIdentified,
    markCleared,
    chosenTargets,
    boostedBreakerIds,
    brokenSubs,
    cardFlights,
    damageHit,
    coreHit: !isSetup && coreDelta > 0,
    creditStreams,
    tagBeam,
    tagCleared,
    tokenHops,
    virusPurged,
    clickPulses,
    mulligan,
    collapsedRemotes,
    openedRemotes,
    shuffledDecks,
    reveals,
    cardMoves,
    lockdownPulse,
    identityFlips,
    finalPlay,
    sabotage,
    challenge,
    passiveTriggers,
  };
}

// ---------------------------------------------------------------------------
// FX stores read with useSyncExternalStore. Three shapes cover every channel:
// a slot (one value at a time), a keyed store (one value per card, side or
// stat), and a list (several at once, newest kept). Each shown value expires
// after its time unless something newer replaced it first.
// ---------------------------------------------------------------------------

type Timer = ReturnType<typeof setTimeout>;
type Listener = () => void;

/** One value at a time (a run arrow, the tag pill); `empty` while nothing shows. */
function fxSlot<T>(empty: T) {
  let value = empty;
  let timer: Timer | null = null;
  const listeners = new Set<Listener>();
  const notify = () => {
    for (const fn of listeners) fn();
  };
  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    get: () => value,
    subscribe: (cb: Listener) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    /** Shows `v` with no expiry (and drops a pending one). */
    set(v: T) {
      stopTimer();
      value = v;
      notify();
    },
    /** Shows `v`, then clears it after `ms` unless a newer value replaced it. */
    show(v: T, ms: number) {
      stopTimer();
      value = v;
      timer = setTimeout(() => {
        timer = null;
        if (value === v) {
          value = empty;
          notify();
        }
      }, ms);
      notify();
    },
    clear() {
      stopTimer();
      if (value !== empty) {
        value = empty;
        notify();
      }
    },
  };
}

/** One value per key (a card, a side, a stat slot), each with its own expiry and listeners. */
function fxKeyed<K extends string, V>() {
  const values = new Map<K, V>();
  const timers = new Map<K, Timer>();
  const listeners = new Map<K, Set<Listener>>();
  const notify = (key: K) => {
    const set = listeners.get(key);
    if (set) for (const fn of set) fn();
  };
  return {
    get: (key: K) => values.get(key),
    subscribe(key: K, cb: Listener) {
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) listeners.delete(key);
      };
    },
    /** Shows `v` under `key`, then clears it after `ms` unless a newer value replaced it. */
    show(key: K, v: V, ms: number) {
      values.set(key, v);
      const old = timers.get(key);
      if (old) clearTimeout(old);
      timers.set(
        key,
        setTimeout(() => {
          if (values.get(key) === v) {
            values.delete(key);
            timers.delete(key);
            notify(key);
          }
        }, ms),
      );
      notify(key);
    },
    clear() {
      const dirty = Array.from(values.keys());
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      values.clear();
      for (const key of dirty) notify(key);
    },
  };
}

/** Several at once (card flights, credit streams); keeps the newest `cap`, each cleared after its own time. */
function fxList<T extends { id: number }>(cap: number) {
  let items: readonly T[] = [];
  const timers = new Map<number, Timer>();
  const listeners = new Set<Listener>();
  const notify = () => {
    for (const fn of listeners) fn();
  };
  return {
    get: () => items,
    subscribe: (cb: Listener) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    add(added: readonly T[], ms: (item: T) => number) {
      for (const item of added) {
        timers.set(
          item.id,
          setTimeout(() => {
            timers.delete(item.id);
            items = items.filter(x => x.id !== item.id);
            notify();
          }, ms(item)),
        );
      }
      items = [...items, ...added].slice(-cap);
      notify();
    },
    clear() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      if (items.length > 0) {
        items = [];
        notify();
      }
    },
  };
}

/** Delays before an effect starts (a score callout waiting for its card to dock), by name. */
const delays = new Map<string, Timer>();
function later(key: string, ms: number, fn: () => void) {
  cancelLater(key);
  delays.set(
    key,
    setTimeout(() => {
      delays.delete(key);
      fn();
    }, ms),
  );
}
function cancelLater(key: string) {
  const t = delays.get(key);
  if (t) clearTimeout(t);
  delays.delete(key);
}

let nextId = 1;

const statCallouts = fxKeyed<StatCalloutSlot, StatCallout>();
const lastActed = fxKeyed<string, LastActedEntry>();
const subToasts = fxList<SubroutineToast>(3);
const redirect = fxSlot<RunRedirectEvent | null>(null);
const runEnded = fxSlot<RunEndedEvent | null>(null);
const runConduit = fxSlot<RunConduitState | null>(null);
const conduitPlugging = fxSlot(false);
const boostedBreakers = fxKeyed<string, number>();
const brokenIce = fxKeyed<string, BrokenSubsEvent>();
const cardFlights = fxList<CardFlightEvent>(8);
const incomingCards = fxKeyed<string, number>();
const damageHits = fxList<DamageHitEvent>(3);
const creditStreams = fxList<CreditStreamEvent>(4);
const creditPulses = fxKeyed<SideCode, number>();
const tagBeams = fxList<TagBeamEvent>(2);
const tagFx = fxSlot<TagPillFx | null>(null);
const tokenHops = fxList<TokenHopEvent>(6);
const badPubPulse = fxSlot(0);
const virusPurge = fxSlot<VirusPurgeEvent | null>(null);
const clickPulses = fxKeyed<SideCode, ClickPulseEvent>();
const handHits = fxKeyed<SideCode, number>();
const coreHit = fxSlot(0);
const mulliganBySide = fxKeyed<SideCode, MulliganFxEvent>();
const mulliganCard5At: Partial<Record<SideCode, number>> = {};
const remoteCollapses = fxList<RemoteCollapseEvent>(4);
const openedRemotes = fxKeyed<string, number>();
const deckShuffles = fxKeyed<SideCode, DeckShuffleEvent>();
const identityPulses = fxKeyed<SideCode, number>();
const identityFlips = fxKeyed<SideCode, IdentityFlipEvent>();
const derezzedCards = fxKeyed<string, number>();
const cardReveals = fxList<RevealFxEvent>(3);
const cardMoves = fxList<CardMoveEvent>(6);
const counterDeltas = fxKeyed<string, readonly CounterDeltaEvent[]>();
const cardCharges = fxKeyed<string, number>();
const triggeredCards = fxKeyed<string, CardTriggeredFx>();
const hostTethers = fxList<HostTetherEvent>(4);
const subroutineDeltas = fxKeyed<string, SubroutineDeltaEvent>();
const muPulse = fxSlot(0);
const markScan = fxSlot<string | null>(null);
const markLocked = fxSlot<MarkIdentifiedEvent | null>(null);
const markCleared = fxSlot<MarkIdentifiedEvent | null>(null);
const lockdownPulseSlot = fxSlot<LockdownPulseEvent | null>(null);
const flatlineVignette = fxSlot(0);
const challengeFx = fxSlot<ChallengeFx | null>(null);
const sabotageFx = fxList<SabotageFxEvent>(2);
/** A counter shown at a value its effect has not reached yet (tags and bad publicity tick once per lock-on / token). */
const heldStats = fxKeyed<'runner-tags' | 'corp-badpub', number>();

const EMPTY_GAME_OVER_FINALE: GameOverFinaleState = { holding: false, finalPlay: null, dramaticEntrance: false };
const gameOverFinale = fxSlot<GameOverFinaleState>(EMPTY_GAME_OVER_FINALE);
let gameOverHoldTimer: Timer | null = null;
const gameOverRevealCallbacks = new Set<() => void>();
let aiSequenceHoldUntil = 0;

function flushGameOverRevealCallbacks() {
  if (gameOverRevealCallbacks.size === 0) return;
  const cbs = Array.from(gameOverRevealCallbacks);
  gameOverRevealCallbacks.clear();
  for (const cb of cbs) cb();
}

/** Register a one-shot callback invoked when the Game Over hold beat finishes (or is skipped). */
export function onGameOverReveal(cb: () => void): () => void {
  if (!gameOverFinale.get().holding) {
    cb();
    return () => {};
  }
  gameOverRevealCallbacks.add(cb);
  return () => {
    gameOverRevealCallbacks.delete(cb);
  };
}

/** Immediately finish any active Game Over hold beat (e.g., player clicked or pressed Space/Esc). */
export function skipGameOverHold(): void {
  if (gameOverHoldTimer) {
    clearTimeout(gameOverHoldTimer);
    gameOverHoldTimer = null;
  }
  const cur = gameOverFinale.get();
  if (cur.holding || cur.dramaticEntrance) {
    gameOverFinale.set({ ...cur, holding: false, dramaticEntrance: false });
  }
  flushGameOverRevealCallbacks();
}

/** Clear the Game Over finale hold & final-play summary (called on new game / unmount / rematch). */
export function resetGameOverFinale(): void {
  if (gameOverHoldTimer) {
    clearTimeout(gameOverHoldTimer);
    gameOverHoldTimer = null;
  }
  gameOverRevealCallbacks.clear();
  aiSequenceHoldUntil = 0;
  gameOverFinale.set(EMPTY_GAME_OVER_FINALE);
}

/** Remaining ms for an active multi-beat hazard sequence so AI moves don't trample Beat 2. */
export function getAiSequenceHoldRemainingMs(): number {
  return Math.max(0, aiSequenceHoldUntil - Date.now());
}

function triggerDeckShuffle(side: SideCode) {
  deckShuffles.show(side, { id: nextId++, side }, DECK_SHUFFLE_MS);
}

function triggerConduitPlugDelay() {
  if (typeof window === 'undefined' || shouldReduceMotion()) return;
  conduitPlugging.show(true, CONDUIT_PLUG_DELAY_MS);
}

function commitStatCallout(c: Omit<StatCallout, 'id'>) {
  statCallouts.show(c.slot, { id: nextId++, ...c }, c.tone === 'score' ? SCORE_CALLOUT_MS : STAT_CALLOUT_MS);
}

const SPOTLIGHT_LANE_CANDIDATES = [0, 1, -1, 1.5, -1.5, 2, -2, 0.5, -0.5, 2.5, -2.5] as const;
const SPOTLIGHT_STAGGER_MS = 110;

function isSpotlightFlight(f: Pick<CardFlightEvent, 'kind' | 'staged'>): boolean {
  return f.kind === 'play' || f.kind === 'score' || (f.kind === 'trash' && Boolean(f.staged));
}

function spotlightPriority(f: Pick<CardFlightEvent, 'kind'>): number {
  return f.kind === 'score' ? 0 : f.kind === 'play' ? 1 : 2;
}

/**
 * Assigns non-overlapping horizontal centerline lanes (`stageLane`) to center-staged spotlight flights
 * (Play, Scored/Stolen, staged Trashed) so simultaneous or back-to-back spotlights appear side by side
 * without shifting any already-flying card.
 */
function assignSpotlightLanes(existing: readonly CardFlightEvent[], incoming: CardFlightEvent[]): void {
  const incomingSpotlights = incoming.filter(isSpotlightFlight);
  if (incomingSpotlights.length === 0) return;

  // Score flights stay first so their 0ms launch stays locked to SCORE_DOCK_DELAY_MS
  const ordered = [...incomingSpotlights].sort((a, b) => spotlightPriority(a) - spotlightPriority(b));
  const occupied = existing.filter(isSpotlightFlight).map(f => f.stageLane ?? 0);

  if (occupied.length === 0) {
    const count = ordered.length;
    for (let i = 0; i < count; i++) {
      ordered[i].stageLane = i - (count - 1) / 2;
      if (i > 0) ordered[i].delayMs = (ordered[i].delayMs ?? 0) + i * SPOTLIGHT_STAGGER_MS;
    }
    return;
  }

  for (let i = 0; i < ordered.length; i++) {
    const lane =
      SPOTLIGHT_LANE_CANDIDATES.find(cand => occupied.every(o => Math.abs(o - cand) >= 0.95)) ??
      occupied.length;
    ordered[i].stageLane = lane;
    occupied.push(lane);
    if (i > 0) ordered[i].delayMs = (ordered[i].delayMs ?? 0) + i * SPOTLIGHT_STAGGER_MS;
  }
}

/**
 * Where each lost grip card sits right now. emitTableFx runs from the table's move listener, before React
 * re-renders, so the old hand is still on screen: own grip cards by id, else the opponent GRIP counter's mini backs.
 */
function snapLostCards(lost: DamageHitEvent['lost']): (LostCardSnap | null)[] {
  if (typeof document === 'undefined' || lost.length === 0) return [];
  const rectOf = (el: Element | null): DOMRect | null => {
    const r = el?.getBoundingClientRect();
    return r && r.width > 0 ? r : null;
  };
  const snap = (r: DOMRect, mini: boolean): LostCardSnap => ({ left: r.left, top: r.top, width: r.width, height: r.height, mini });
  const byId = lost.map(l => rectOf(document.querySelector(`[data-hand-card-id="${l.cardId.replace(/["\\]/g, '\\$&')}"]`)));
  if (byId.some(Boolean)) return byId.map(r => (r ? snap(r, false) : null));
  const minis = Array.from(document.querySelectorAll('[data-testid="hand-runner"] [data-hand-card]'))
    .map(rectOf)
    .filter((r): r is DOMRect => r !== null);
  return lost.map((_, i) => {
    const r = minis[minis.length - 1 - i];
    return r ? snap(r, true) : null;
  });
}

/** Commit detected table FX into the UI store; each channel manages its own expiry timers. */
export function emitTableFx(
  prev: GameState,
  next: GameState,
  opponentSide: SideCode | null = null,
): EmittedTableFx {
  const fx = detectTableFx(prev, next, opponentSide);
  const canAnimate = typeof window !== 'undefined' && !shouldReduceMotion();

  if (!next.winner && (gameOverFinale.get().holding || gameOverFinale.get().finalPlay)) {
    resetGameOverFinale();
  }

  const hasCorpScoreFlight = fx.cardFlights.some(f => f.kind === 'score' && f.side === 'corp');
  const hasRunnerScoreFlight = fx.cardFlights.some(f => f.kind === 'score' && f.side === 'runner');
  const hasSpotlight = fx.cardFlights.some(f => f.kind === 'score' || f.kind === 'play');

  // Beat 1 (0ms) = Cause spotlight (score/play). Beat 2 = triggered secondary consequences.
  // A resolving Psi Game or trace plays first; what it causes (damage, an ended run) lands once its result shows
  const ch = fx.challenge;
  const challengeResultMs =
    !canAnimate || !ch ? 0 : ch.phase === 'reveal' ? PSI_RESULT_AT_MS + 260 : ch.phase === 'resolve' ? traceResultAtMs(ch.link) + 260 : 0;
  const hazardBeatDelay = Math.max(canAnimate && hasSpotlight ? BEAT2_HAZARD_DELAY_MS : 0, challengeResultMs);
  const resourceBeatDelay = canAnimate && hasSpotlight ? BEAT2_RESOURCE_DELAY_MS : 0;
  const hit = fx.damageHit;
  const damageImpactOffsetMs = hit ? DAMAGE_IMPACT_MS[hit.from === null ? 'self' : hit.damageType] : 0;
  const boltStartMs = hit ? hazardBeatDelay : 0;
  const damageImpactMs = hit ? boltStartMs + damageImpactOffsetMs : hazardBeatDelay;
  const tagStartMs = fx.tagBeam ? hazardBeatDelay : 0;
  const hasBadPubHop = fx.tokenHops.some(h => h.kind === 'badpub');
  const badPubStartMs = hasBadPubHop ? hazardBeatDelay : 0;

  let sequenceEndMs = 0;

  for (const c of fx.callouts) {
    cancelLater(`stat:${c.slot}`);
    const shouldDelayScore =
      canAnimate &&
      c.tone === 'score' &&
      ((c.slot === 'corp-score' && hasCorpScoreFlight) || (c.slot === 'runner-score' && hasRunnerScoreFlight));
    const shouldDelayDamage =
      canAnimate &&
      (c.slot === 'runner-hand' || c.slot === 'runner-core') &&
      (c.tone === 'damage' || c.tone === 'core') &&
      (Boolean(fx.damageHit) || hazardBeatDelay > 0);
    const shouldDelayClickLoss =
      canAnimate && (c.slot === 'corp-clicks' || c.slot === 'runner-clicks') && c.tone === 'damage' && hazardBeatDelay > 0;
    const shouldDelayTag = canAnimate && c.slot === 'runner-tags' && c.tone === 'tag' && Boolean(fx.tagBeam);
    const shouldDelayBadPub = canAnimate && c.slot === 'corp-badpub' && c.tone === 'badpub' && badPubStartMs > 0;
    const shouldDelayCreditUp =
      canAnimate &&
      c.tone === 'credit-up' &&
      resourceBeatDelay > 0 &&
      fx.creditStreams.some(s => s.side === c.side);

    if (shouldDelayScore) later(`stat:${c.slot}`, SCORE_DOCK_DELAY_MS, () => commitStatCallout(c));
    else if (shouldDelayDamage) later(`stat:${c.slot}`, damageImpactMs, () => commitStatCallout(c));
    else if (shouldDelayClickLoss) later(`stat:${c.slot}`, hazardBeatDelay, () => commitStatCallout(c));
    else if (shouldDelayTag) later(`stat:${c.slot}`, tagStartMs + TAG_LOCK_AT_MS, () => commitStatCallout(c));
    else if (shouldDelayBadPub) later(`stat:${c.slot}`, badPubStartMs + 480, () => commitStatCallout(c));
    else if (shouldDelayCreditUp) later(`stat:${c.slot}`, resourceBeatDelay + 420, () => commitStatCallout(c));
    else commitStatCallout(c);
  }

  for (const item of fx.lastActed) {
    const existing = lastActed.get(item.cardId);
    const sameLabel = existing && existing.label === item.label;
    const entry: LastActedEntry = {
      cardId: item.cardId,
      side: item.side,
      label: item.label,
      count: sameLabel ? existing.count + 1 : 1,
      seq: nextId++,
      expiresAt: Date.now() + LAST_ACTED_MS,
    };
    lastActed.show(item.cardId, entry, LAST_ACTED_MS);
  }

  if (fx.subroutineToast) subToasts.add([{ id: nextId++, ...fx.subroutineToast }], () => SUBROUTINE_TOAST_MS);

  if (fx.runInitiated) {
    const id = nextId++;
    runConduit.set({
      activeServer: fx.runInitiated.serverId,
      entryServer: fx.runInitiated.serverId,
      backdoorFrom: null,
      initSeq: id,
      redirectSeq: 0,
      ending: null,
    });
    triggerConduitPlugDelay();
  }

  if (fx.redirect) {
    const id = nextId++;
    redirect.show({ id, ...fx.redirect }, RUN_REDIRECT_MS);
    const conduit = runConduit.get();
    const nextConduit: RunConduitState = {
      activeServer: fx.redirect.toServer,
      entryServer: conduit?.entryServer ?? fx.redirect.fromServer,
      backdoorFrom: fx.redirect.fromServer,
      initSeq: conduit?.initSeq ?? id,
      redirectSeq: id,
      ending: null,
    };
    if (!next.activeRun) {
      // 1-step breachInstead access (e.g. Eru/Beatriz hitting a single non-prompt R&D card): hold spliced backdoor arc briefly before clearing
      runConduit.show(nextConduit, 850);
    } else {
      runConduit.set(nextConduit);
    }
    triggerConduitPlugDelay();
  }

  if (fx.runEnded) {
    const endedEvent: RunEndedEvent = { id: nextId++, ...fx.runEnded };
    runEnded.show(endedEvent, RUN_ENDED_MS);
    const conduit = runConduit.get();
    if (conduit) runConduit.show({ ...conduit, ending: endedEvent }, RUN_ENDED_MS);
  } else if (prev.activeRun && !next.activeRun && runConduit.get() && !fx.redirect) {
    runConduit.clear();
  } else if (next.activeRun && !next.activeRun.accessOnly && !runConduit.get()) {
    const breachRedir =
      next.activeRun.phase === 'access' &&
      next.activeRun.breachInstead &&
      next.activeRun.breachInstead !== 'none' &&
      next.activeRun.breachInstead !== next.activeRun.server
        ? next.activeRun.breachInstead
        : null;
    runConduit.set({
      activeServer: breachRedir ?? next.activeRun.server,
      entryServer: next.activeRun.server,
      backdoorFrom: breachRedir ? next.activeRun.server : null,
      initSeq: nextId++,
      redirectSeq: breachRedir ? nextId++ : 0,
      ending: null,
    });
  }

  for (const breakerId of fx.boostedBreakerIds) boostedBreakers.show(breakerId, nextId++, BREAKER_BOOST_MS);

  if (fx.brokenSubs) brokenIce.show(fx.brokenSubs.iceId, { seq: nextId++, ...fx.brokenSubs }, ICE_BROKEN_MS);

  // Sabotaged cards stay put until the charges go off, then are blown to Archives
  const sabotaged = canAnimate && fx.sabotage ? fx.cardFlights.filter(f => f.badge === 'Sabotaged') : [];
  if (sabotaged.length > 0) {
    const blown = sabotaged.map(f => ({ id: nextId++, ...f }));
    later(`sabotage:blast:${blown[0].id}`, SABOTAGE_BLAST_MS + 30, () => cardFlights.add(blown, f => CARD_FLIGHT_MS[f.kind] + (f.delayMs ?? 0)));
  }
  const flightsNow = sabotaged.length > 0 ? fx.cardFlights.filter(f => f.badge !== 'Sabotaged') : fx.cardFlights;

  if (flightsNow.length > 0) {
    const added: CardFlightEvent[] = [];
    for (const flight of flightsNow.slice(0, 6)) {
      const id = nextId++;
      // Sync secondary damage discards & spotlight-triggered draws with Beat 2
      const extraDelay =
        flight.kind === 'trash' && flight.badge === 'Damage' && boltStartMs > 0
          ? boltStartMs
          : flight.kind === 'draw' && resourceBeatDelay > 0
            ? resourceBeatDelay
            : 0;
      const delayMs = (flight.delayMs ?? 0) + extraDelay;
      const stagedFlight: CardFlightEvent = { id, ...flight, ...(delayMs > 0 ? { delayMs } : {}) };
      added.push(stagedFlight);
      if (
        canAnimate &&
        stagedFlight.targetCardId &&
        (stagedFlight.kind === 'draw' ||
          stagedFlight.kind === 'install' ||
          (stagedFlight.kind === 'play' && stagedFlight.to === 'corp-lockdown'))
      ) {
        const ratio = stagedFlight.kind === 'play' ? 0.84 : 0.72;
        const handoffMs = Math.round(CARD_FLIGHT_MS[stagedFlight.kind] * ratio) + (stagedFlight.delayMs ?? 0);
        incomingCards.show(stagedFlight.targetCardId, id, handoffMs);
      }
    }
    assignSpotlightLanes(cardFlights.get(), added);
    for (const f of added) {
      const dur = (f.kind === 'trash' && f.staged ? STAGED_TRASH_MS : CARD_FLIGHT_MS[f.kind]) + (f.delayMs ?? 0);
      sequenceEndMs = Math.max(sequenceEndMs, dur);
    }
    cardFlights.add(added, f => (f.kind === 'trash' && f.staged ? STAGED_TRASH_MS : CARD_FLIGHT_MS[f.kind]) + (f.delayMs ?? 0));
  }

  if (hit) {
    // Mounted now (not at Beat 2) so each lost card is held in place while the spotlight shows; its CSS delays run the rest
    const lostCount = Math.max(1, Math.min(5, hit.lost.length));
    const ttlMs = damageImpactMs + (lostCount - 1) * DAMAGE_BREAK_STAGGER_MS + DAMAGE_BREAK_MS[hit.damageType] + 120;
    const event: DamageHitEvent = {
      id: nextId++,
      ...hit,
      snaps: canAnimate ? snapLostCards(hit.lost) : [],
      startMs: boltStartMs,
      impactMs: damageImpactMs,
    };
    damageHits.add([event], () => ttlMs);
    const fireHandHit = () => handHits.show('runner', nextId++, HAND_HIT_MS);
    cancelLater('handHit:runner');
    if (canAnimate) later('handHit:runner', damageImpactMs, fireHandHit);
    else fireHandHit();
    sequenceEndMs = Math.max(sequenceEndMs, Math.min(ttlMs, boltStartMs + 1800));
  }

  if (fx.coreHit) {
    const fireCoreHit = () => coreHit.show(nextId++, CORE_HIT_MS);
    cancelLater('coreHit');
    // The core counter stamps in just after the burning card starts to crumble
    if (canAnimate && (hit || hazardBeatDelay > 0)) later('coreHit', damageImpactMs + (hit ? 260 : 0), fireCoreHit);
    else fireCoreHit();
  }

  const isFlatlineWin = !prev.winner && next.winner === 'corp' && (next.winReason ?? '').toLowerCase().includes('flatline');
  if (isFlatlineWin && canAnimate) {
    cancelLater('flatlineVignette');
    const fireVignette = () => flatlineVignette.show(nextId++, FLATLINE_VIGNETTE_MS);
    if (damageImpactMs > 0) later('flatlineVignette', damageImpactMs, fireVignette);
    else fireVignette();
    sequenceEndMs = Math.max(sequenceEndMs, damageImpactMs + 680);
  }

  if (fx.creditStreams.length > 0) {
    const added: CreditStreamEvent[] = [];
    for (const stream of fx.creditStreams) {
      added.push({ id: nextId++, ...stream });
      // Pulse the target credit pill right as the converging NSG tokens dock
      const side = stream.side;
      const fireCreditPulse = () => creditPulses.show(side, nextId++, CREDIT_PULSE_MS);
      cancelLater(`credit:${side}`);
      if (canAnimate) later(`credit:${side}`, resourceBeatDelay + 420, fireCreditPulse);
      else fireCreditPulse();
    }
    const launchStreams = () => creditStreams.add(added, () => CREDIT_STREAM_MS);
    if (resourceBeatDelay > 0) later(`beat2:credits:${nextId++}`, resourceBeatDelay, launchStreams);
    else launchStreams();
    sequenceEndMs = Math.max(sequenceEndMs, resourceBeatDelay + CREDIT_STREAM_MS);
  }

  if (fx.tagBeam) {
    const beamPayload = fx.tagBeam;
    const beamId = nextId++;
    // One lock-on per tag; each ring ticks the counter once (shown value held at the old count until then)
    const locks = canAnimate ? Math.min(Math.max(beamPayload.amount, 1), TAG_MAX_LOCKS) : 1;
    const beamMs = TAG_BEAM_MS + (locks - 1) * TAG_LOCK_STAGGER_MS;
    const launchTagBeam = () => tagBeams.add([{ id: beamId, ...beamPayload }], () => beamMs);
    if (tagStartMs > 0) later(`beat2:tagBeam:${beamId}`, tagStartMs, launchTagBeam);
    else launchTagBeam();
    const fireTagLock = () => tagFx.show({ id: nextId++, kind: 'lock' }, TAG_PILL_LOCK_MS);
    cancelLater('tagFx');
    for (let i = 1; i < TAG_MAX_LOCKS; i++) cancelLater(`tagFx:${i}`);
    if (canAnimate) {
      const before = next.runner.tags - beamPayload.amount;
      for (let i = 0; i < locks; i++) {
        const shown = i === locks - 1 ? next.runner.tags : before + i + 1;
        const at = tagStartMs + TAG_LOCK_AT_MS + i * TAG_LOCK_STAGGER_MS;
        later(i === 0 ? 'tagFx' : `tagFx:${i}`, at, () => {
          fireTagLock();
          if (i < locks - 1) heldStats.show('runner-tags', shown, TAG_LOCK_STAGGER_MS + 200);
          else heldStats.show('runner-tags', shown, 1);
        });
      }
      heldStats.show('runner-tags', before, tagStartMs + TAG_LOCK_AT_MS + 50);
    } else fireTagLock();
    sequenceEndMs = Math.max(sequenceEndMs, tagStartMs + beamMs);
  } else if (fx.tagCleared) {
    cancelLater('tagFx');
    tagFx.show({ id: nextId++, kind: 'clear' }, TAG_PILL_CLEAR_MS);
  }

  if (fx.tokenHops.length > 0) {
    const immediateHops: TokenHopEvent[] = [];
    const delayedBadPubHops: TokenHopEvent[] = [];
    for (const hop of fx.tokenHops.slice(0, 4)) {
      const ev: TokenHopEvent = { id: nextId++, ...hop };
      if (hop.kind === 'badpub') {
        if (badPubStartMs > 0) delayedBadPubHops.push(ev);
        else immediateHops.push(ev);
        const fireBadPubRing = () => badPubPulse.show(nextId++, BADPUB_RING_MS);
        cancelLater('badPub');
        for (let i = 1; i < BADPUB_MAX_TOKENS; i++) cancelLater(`badPub:${i}`);
        if (canAnimate) {
          // Each big token that lands rings the counter and ticks it once (held at the old count until then)
          const gained = Math.max(hop.amount ?? 1, 1);
          const tokens = Math.min(gained, BADPUB_MAX_TOKENS);
          const before = next.corp.badPublicity - gained;
          heldStats.show('corp-badpub', before, badPubStartMs + badPubLandMs(0) + 50);
          for (let i = 0; i < tokens; i++) {
            const shown = i === tokens - 1 ? next.corp.badPublicity : before + i + 1;
            later(i === 0 ? 'badPub' : `badPub:${i}`, badPubStartMs + badPubLandMs(i), () => {
              fireBadPubRing();
              heldStats.show('corp-badpub', shown, i < tokens - 1 ? BADPUB_STAGGER_MS + 200 : 1);
            });
          }
          sequenceEndMs = Math.max(sequenceEndMs, badPubStartMs + badPubLandMs(tokens - 1) + 200);
        } else fireBadPubRing();
      } else {
        immediateHops.push(ev);
      }
    }
    const hopMs = (h: TokenHopEvent) => (h.kind === 'badpub' ? badPubLandMs(Math.min(Math.max(h.amount ?? 1, 1), BADPUB_MAX_TOKENS) - 1) + 120 : TOKEN_HOP_MS);
    if (immediateHops.length > 0) tokenHops.add(immediateHops, hopMs);
    if (delayedBadPubHops.length > 0) {
      later(`beat2:badPub:${nextId++}`, badPubStartMs, () => tokenHops.add(delayedBadPubHops, hopMs));
      sequenceEndMs = Math.max(sequenceEndMs, badPubStartMs + TOKEN_HOP_MS);
    }
  }

  if (fx.virusPurged) virusPurge.show({ id: nextId++ }, VIRUS_PURGE_MS);

  for (const p of fx.clickPulses) {
    const fireClickPulse = () => clickPulses.show(p.side, { id: nextId++, kind: p.kind }, CLICK_HALO_MS);
    if (p.kind === 'loss' && hazardBeatDelay > 0) {
      later(`beat2:clickLoss:${p.side}`, hazardBeatDelay, fireClickPulse);
    } else {
      fireClickPulse();
    }
  }

  if (fx.mulligan) {
    const id = nextId++;
    const mul: MulliganFxEvent = { id, ...fx.mulligan };
    cancelLater(`mulliganRiffle:${mul.side}`);
    mulliganBySide.show(mul.side, mul, MULLIGAN_FX_MS);
    const lastIdx = Math.max(0, mul.newHandCardIds.length - 1);
    mulliganCard5At[mul.side] =
      Date.now() + MULLIGAN_DEAL_START_MS + lastIdx * MULLIGAN_DEAL_STAGGER_MS + MULLIGAN_DEAL_LAND_OFFSET_MS;
    if (canAnimate) {
      later(`mulliganRiffle:${mul.side}`, MULLIGAN_RIFFLE_DELAY_MS, () => triggerDeckShuffle(mul.side));
      mul.newHandCardIds.forEach((cardId, idx) =>
        incomingCards.show(cardId, id, MULLIGAN_DEAL_START_MS + idx * MULLIGAN_DEAL_STAGGER_MS + MULLIGAN_DEAL_LAND_OFFSET_MS),
      );
    }
  }

  if (
    prev.turnNumber === 0 &&
    next.turnNumber === 1 &&
    fx.mulligan?.side !== 'corp' &&
    mulliganBySide.get('corp') &&
    next.corp.hq.length > prev.corp.hq.length
  ) {
    // Corp's Turn 1 mandatory draw arrived while Corp's mulligan deal is still mid-flight (after Runner Keep or Mulligan):
    // hold the 6th card and deal it neatly right behind card #5 instead of popping it into an empty dock.
    const prevIds = new Set(prev.corp.hq.map(c => c.instanceId));
    const addedCorp = next.corp.hq.filter(c => !prevIds.has(c.instanceId) && !isHidden(c));
    const remaining = Math.max(0, (mulliganCard5At.corp ?? 0) - Date.now());
    if (addedCorp.length > 0 && remaining > 80) {
      const dealDelay = Math.max(0, remaining - 220);
      const addedFlights: CardFlightEvent[] = addedCorp.slice(0, 2).map((c, idx) => {
        const flightId = nextId++;
        const d = dealDelay + idx * 65;
        if (canAnimate) incomingCards.show(c.instanceId, flightId, d + 340);
        return {
          id: flightId,
          kind: 'draw',
          side: 'corp',
          from: 'pile-rd',
          to: `hand-card:${c.instanceId}`,
          fallbackTo: 'hand-corp',
          targetCardId: c.instanceId,
          cardCode: c.cardCode,
          delayMs: d,
        };
      });
      cardFlights.add(addedFlights, f => CARD_FLIGHT_MS.draw + (f.delayMs ?? 0));
    }
  }

  if (fx.collapsedRemotes.length > 0) {
    remoteCollapses.add(fx.collapsedRemotes.map(serverId => ({ id: nextId++, serverId })), () => REMOTE_COLLAPSE_MS);
  }

  for (const serverId of fx.openedRemotes) {
    openedRemotes.show(serverId, nextId++, REMOTE_OPEN_MS);
  }

  for (const side of fx.shuffledDecks) {
    triggerDeckShuffle(side);
  }

  // Wired TableHooks animations
  for (const fired of fx.hooks.identityFired) {
    identityPulses.show(fired.side, nextId++, IDENTITY_PULSE_MS);
  }

  for (const trig of fx.passiveTriggers) {
    triggeredCards.show(trig.cardId, { seq: nextId++, side: trig.side }, TRIGGER_FX_MS);
  }

  for (const flip of fx.identityFlips) {
    identityFlips.show(flip.side, { id: nextId++, ...flip }, IDENTITY_FLIP_MS);
  }

  for (const d of fx.hooks.derezzed) {
    derezzedCards.show(d.cardId, nextId++, DEREZ_FX_MS);
  }

  if (fx.reveals.length > 0) {
    cardReveals.add(
      fx.reveals.slice(0, 3).map(rev => ({ id: nextId++, ...rev })),
      () => REVEAL_FX_MS,
    );
  }

  if (fx.cardMoves.length > 0) {
    const added: CardMoveEvent[] = [];
    for (const move of fx.cardMoves.slice(0, 6)) {
      const id = nextId++;
      added.push({ id, ...move });
      if (canAnimate) incomingCards.show(move.cardId, id, Math.round(CARD_MOVE_MS * 0.78));
    }
    cardMoves.add(added, () => CARD_MOVE_MS);
  }

  if (fx.hooks.counters.length > 0) {
    const immediateByCard = new Map<string, CounterDeltaEvent[]>();
    const chargedPowerByCard = new Map<string, CounterDeltaEvent[]>();
    for (const c of fx.hooks.counters) {
      if (fx.virusPurged && c.counter === 'virus' && c.delta < 0) continue;
      const item: CounterDeltaEvent = { id: nextId++, ...c };
      if (c.counter === 'power' && c.delta > 0) {
        cardCharges.show(c.cardId, nextId++, CHARGE_FX_MS);
        const list = chargedPowerByCard.get(c.cardId) ?? [];
        list.push(item);
        chargedPowerByCard.set(c.cardId, list);
      } else {
        const list = immediateByCard.get(c.cardId) ?? [];
        list.push(item);
        immediateByCard.set(c.cardId, list);
      }
    }
    for (const [cardId, items] of immediateByCard) {
      counterDeltas.show(cardId, items, COUNTER_DELTA_MS);
    }
    for (const [cardId, items] of chargedPowerByCard) {
      const fireDelta = () => counterDeltas.show(cardId, items, COUNTER_DELTA_MS);
      cancelLater(`charge-delta:${cardId}`);
      if (canAnimate) later(`charge-delta:${cardId}`, CHARGE_LAND_DELAY_MS, fireDelta);
      else fireDelta();
    }
  }

  if (fx.hooks.hosting.length > 0 || fx.chosenTargets.length > 0) {
    const added: HostTetherEvent[] = [];
    for (const h of fx.hooks.hosting.slice(0, 4)) {
      if (h.to) added.push({ id: nextId++, cardId: h.cardId, hostId: h.to, kind: 'attach' });
      else if (h.from) added.push({ id: nextId++, cardId: h.cardId, hostId: h.from, kind: 'detach' });
    }
    for (const t of fx.chosenTargets.slice(0, 4)) {
      added.push({ id: nextId++, cardId: t.cardId, hostId: t.targetId, kind: 'target' });
    }
    if (added.length > 0) hostTethers.add(added, () => HOST_TETHER_MS);
  }

  for (const sub of fx.hooks.subroutines) {
    subroutineDeltas.show(sub.iceId, { seq: nextId++, ...sub }, SUB_DELTA_MS);
  }

  if (fx.hooks.memoryDelta !== 0) {
    muPulse.show(nextId++, MU_PULSE_MS);
  }

  if (fx.markIdentified) {
    const { serverId } = fx.markIdentified;
    for (let i = 0; i < 6; i++) cancelLater(`mark:step-${i}`);
    cancelLater('mark:lock');
    markCleared.clear();
    const commitLock = () => {
      markScan.clear();
      markLocked.show({ id: nextId++, serverId }, MARK_LOCK_MS);
    };
    const idx = CENTRAL_SERVERS.indexOf(serverId as (typeof CENTRAL_SERVERS)[number]);
    if (canAnimate && idx >= 0) {
      const seq = [
        CENTRAL_SERVERS[(idx + 1) % 3],
        CENTRAL_SERVERS[(idx + 2) % 3],
        CENTRAL_SERVERS[idx],
        CENTRAL_SERVERS[(idx + 1) % 3],
        CENTRAL_SERVERS[(idx + 2) % 3],
      ];
      markLocked.clear();
      markScan.show(seq[0], MARK_ROULETTE_STEP_MS + 40);
      for (let i = 1; i < seq.length; i++) {
        const srv = seq[i];
        later(`mark:step-${i}`, i * MARK_ROULETTE_STEP_MS, () => markScan.show(srv, MARK_ROULETTE_STEP_MS + 40));
      }
      later('mark:lock', seq.length * MARK_ROULETTE_STEP_MS, commitLock);
    } else {
      commitLock();
    }
  } else if (fx.markCleared) {
    for (let i = 0; i < 6; i++) cancelLater(`mark:step-${i}`);
    cancelLater('mark:lock');
    markScan.clear();
    markLocked.clear();
    if (canAnimate) {
      markCleared.show({ id: nextId++, serverId: fx.markCleared.serverId }, MARK_CLEAR_MS);
    } else {
      markCleared.clear();
    }
  }

  if (fx.sabotage && canAnimate) {
    sabotageFx.add([{ id: nextId++, ...fx.sabotage }], () => SABOTAGE_TOTAL_MS);
    sequenceEndMs = Math.max(sequenceEndMs, SABOTAGE_TOTAL_MS);
    if (!next.winner) aiSequenceHoldUntil = Math.max(aiSequenceHoldUntil, Date.now() + SABOTAGE_BLAST_MS + 600);
  }

  if (ch) {
    if (!canAnimate) {
      challengeFx.clear();
    } else if (ch.phase === 'open') {
      challengeFx.set({ id: nextId++, ...ch });
    } else {
      const ms = ch.phase === 'reveal' ? PSI_REVEAL_MS : traceResolveMs(ch.link);
      challengeFx.show({ id: nextId++, ...ch }, ms);
      sequenceEndMs = Math.max(sequenceEndMs, ms);
      if (!next.winner) aiSequenceHoldUntil = Math.max(aiSequenceHoldUntil, Date.now() + Math.min(2000, ms));
    }
  }

  // AI pacing bump: prevent fast AI turns from trampling a staggered Beat 2 hazard (e.g. Fujii damage bolt)
  if (canAnimate && !next.winner && hasSpotlight && (fx.damageHit || fx.tagBeam || hasBadPubHop)) {
    aiSequenceHoldUntil = Math.max(aiSequenceHoldUntil, Date.now() + Math.min(1650, sequenceEndMs));
  }

  if (fx.lockdownPulse) {
    const kind = fx.lockdownPulse;
    cancelLater('lockdownPulse');
    const fireLockdownPulse = () => lockdownPulseSlot.show({ id: nextId++, kind }, LOCKDOWN_PULSE_MS);
    if (canAnimate && kind === 'lock') {
      later('lockdownPulse', Math.round(CARD_FLIGHT_MS.play * 0.82), fireLockdownPulse);
    } else {
      fireLockdownPulse();
    }
  }

  // Beat 3 — Game Over hold: let the lethal play / winning agenda finish on screen before GameOverModal fades in
  let gameOverHoldMs = 0;
  if (!prev.winner && next.winner) {
    const isConcede = (next.winReason ?? '').toLowerCase().includes('conceded');
    gameOverHoldMs =
      !canAnimate || isConcede
        ? 0
        : sequenceEndMs > 0
          ? Math.min(GAME_OVER_MAX_HOLD_MS, Math.max(GAME_OVER_MIN_HOLD_MS, sequenceEndMs - GAME_OVER_TAIL_OVERLAP_MS))
          : GAME_OVER_FALLBACK_HOLD_MS;
    if (gameOverHoldTimer) {
      clearTimeout(gameOverHoldTimer);
      gameOverHoldTimer = null;
    }
    gameOverRevealCallbacks.clear();
    gameOverFinale.set({ holding: gameOverHoldMs > 0, finalPlay: fx.finalPlay, dramaticEntrance: gameOverHoldMs > 0 });
    if (gameOverHoldMs > 0) {
      gameOverHoldTimer = setTimeout(() => {
        gameOverHoldTimer = null;
        const cur = gameOverFinale.get();
        if (cur.holding) gameOverFinale.set({ ...cur, holding: false });
        flushGameOverRevealCallbacks();
      }, gameOverHoldMs);
    }
  }

  const beat2Sound: 'damage' | 'tag' | 'sabotage' | null = !canAnimate
    ? null
    : hasSpotlight && fx.damageHit
      ? 'damage'
      : hasSpotlight && fx.tagBeam
        ? 'tag'
        : fx.sabotage
          ? 'sabotage'
          : null;
  const beat2SoundDelayMs =
    beat2Sound === 'damage'
      ? damageImpactMs
      : beat2Sound === 'tag'
        ? tagStartMs + 180
        : beat2Sound === 'sabotage'
          ? SABOTAGE_BLAST_MS
          : 0;

  return {
    ...fx,
    beat2Sound,
    beat2SoundDelayMs,
    gameOverHoldMs,
    sequenceEndMs,
  };
}

/** Clear all active table FX and pending timers (e.g., on viewer switch, handoff, or unmount). */
export function clearTableFx(opts?: { preserveFinale?: boolean }): void {
  for (const t of delays.values()) clearTimeout(t);
  delays.clear();
  delete mulliganCard5At.corp;
  delete mulliganCard5At.runner;
  aiSequenceHoldUntil = 0;
  if (!opts?.preserveFinale) {
    resetGameOverFinale();
  }
  for (const store of [
    statCallouts,
    lastActed,
    subToasts,
    redirect,
    runEnded,
    runConduit,
    conduitPlugging,
    boostedBreakers,
    brokenIce,
    cardFlights,
    incomingCards,
    damageHits,
    creditStreams,
    creditPulses,
    tagBeams,
    tagFx,
    tokenHops,
    badPubPulse,
    virusPurge,
    clickPulses,
    handHits,
    coreHit,
    mulliganBySide,
    remoteCollapses,
    openedRemotes,
    deckShuffles,
    identityPulses,
    identityFlips,
    derezzedCards,
    cardReveals,
    cardMoves,
    counterDeltas,
    cardCharges,
    triggeredCards,
    hostTethers,
    subroutineDeltas,
    muPulse,
    markScan,
    markLocked,
    markCleared,
    lockdownPulseSlot,
    flatlineVignette,
    challengeFx,
    sabotageFx,
    heldStats,
  ]) {
    store.clear();
  }
}

/** A slot or list store's current value. */
function useFx<T>(store: { get: () => T; subscribe: (cb: Listener) => () => void }): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** A keyed store's value for `key` (undefined with no key or nothing showing). */
function useFxKey<K extends string, V>(store: { get: (key: K) => V | undefined; subscribe: (key: K, cb: Listener) => () => void }, key: K | null): V | undefined {
  const getSnapshot = () => (key ? store.get(key) : undefined);
  return useSyncExternalStore(cb => (key ? store.subscribe(key, cb) : () => {}), getSnapshot, getSnapshot);
}

export const useStatCallout = (slot: StatCalloutSlot): StatCallout | null => useFxKey(statCallouts, slot) ?? null;
export const useLastActed = (cardId: string | null): LastActedEntry | null => useFxKey(lastActed, cardId) ?? null;
export const useSubroutineToasts = (): readonly SubroutineToast[] => useFx(subToasts);
export const useRunRedirect = (): RunRedirectEvent | null => useFx(redirect);
export const useRunEnded = (): RunEndedEvent | null => useFx(runEnded);
export const useRunConduitState = (): RunConduitState | null => useFx(runConduit);
export const useConduitPlugging = (): boolean => useFx(conduitPlugging);
export const useBreakerBoosted = (cardId: string | null): number => useFxKey(boostedBreakers, cardId) ?? 0;
export const useIceBroken = (iceId: string | null): BrokenSubsEvent | null => useFxKey(brokenIce, iceId) ?? null;
export const useCardFlights = (): readonly CardFlightEvent[] => useFx(cardFlights);
export const useIncomingCard = (cardId: string | null): boolean => useFxKey(incomingCards, cardId) !== undefined;
export const useDamageHits = (): readonly DamageHitEvent[] => useFx(damageHits);
export const useCreditStreams = (): readonly CreditStreamEvent[] => useFx(creditStreams);
export const useCreditPulse = (side: SideCode): number => useFxKey(creditPulses, side) ?? 0;
export const useTagBeams = (): readonly TagBeamEvent[] => useFx(tagBeams);
export const useTagFx = (): TagPillFx | null => useFx(tagFx);
export const useTokenHops = (): readonly TokenHopEvent[] => useFx(tokenHops);
export const useBadPubPulse = (): number => useFx(badPubPulse);
export const useVirusPurge = (): VirusPurgeEvent | null => useFx(virusPurge);
export const useClickPulse = (side: SideCode): ClickPulseEvent | null => useFxKey(clickPulses, side) ?? null;
export const useHandHit = (side: SideCode): number => useFxKey(handHits, side) ?? 0;
export const useCoreHit = (): number => useFx(coreHit);
export const useSideMulliganFx = (side: SideCode): MulliganFxEvent | null => useFxKey(mulliganBySide, side) ?? null;
export const useRemoteCollapses = (): readonly RemoteCollapseEvent[] => useFx(remoteCollapses);
export const useRemoteOpened = (serverId: string | null): number => useFxKey(openedRemotes, serverId) ?? 0;
export const useDeckShuffle = (side: SideCode | null): DeckShuffleEvent | null => useFxKey(deckShuffles, side) ?? null;
export const useIdentityPulse = (side: SideCode): number => useFxKey(identityPulses, side) ?? 0;
export const useIdentityFlip = (side: SideCode): IdentityFlipEvent | null => useFxKey(identityFlips, side) ?? null;
export const useCardDerezzed = (cardId: string | null): number => useFxKey(derezzedCards, cardId) ?? 0;
export const useCardReveals = (): readonly RevealFxEvent[] => useFx(cardReveals);
export const useCardMoves = (): readonly CardMoveEvent[] => useFx(cardMoves);
export const useCounterDeltas = (cardId: string | null): readonly CounterDeltaEvent[] | null => useFxKey(counterDeltas, cardId) ?? null;
export const useCardCharged = (cardId: string | null): number => useFxKey(cardCharges, cardId) ?? 0;
export const useCardTriggered = (cardId: string | null): CardTriggeredFx | null => useFxKey(triggeredCards, cardId) ?? null;
export const useHostTethers = (): readonly HostTetherEvent[] => useFx(hostTethers);
export const useSubroutineDelta = (iceId: string | null): SubroutineDeltaEvent | null => useFxKey(subroutineDeltas, iceId) ?? null;
export const useMuPulse = (): number => useFx(muPulse);
export const useMarkScanServer = (): string | null => useFx(markScan);
export const useMarkIdentified = (): MarkIdentifiedEvent | null => useFx(markLocked);
export const useMarkCleared = (): MarkIdentifiedEvent | null => useFx(markCleared);
export const useLockdownPulse = (): LockdownPulseEvent | null => useFx(lockdownPulseSlot);
export const useFlatlineVignette = (): number => useFx(flatlineVignette);
export const useChallengeFx = (): ChallengeFx | null => useFx(challengeFx);
export const useSabotageFx = (): readonly SabotageFxEvent[] => useFx(sabotageFx);
/** The value a counter shows while its effect ticks it up, or undefined to show the real value. */
export const useHeldStat = (slot: 'runner-tags' | 'corp-badpub'): number | undefined => useFxKey(heldStats, slot);
export const useGameOverFinale = (): GameOverFinaleState => useFx(gameOverFinale);
