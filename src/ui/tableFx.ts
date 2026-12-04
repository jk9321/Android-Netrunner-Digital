import { useSyncExternalStore } from 'react';
import type { CardInstance, GameState, SideCode } from '../core';
import { cardDef, encounteredIce, getCardDefinition, iceSubroutines, isHidden } from '../core';
import { shouldReduceMotion } from './animations';

/** Anchor slots for board-matched Slim HUD Tags on SideStrip, HandRow, and ScoreBoard. */
export type StatCalloutSlot =
  | 'corp-credits'
  | 'runner-credits'
  | 'corp-clicks'
  | 'runner-clicks'
  | 'corp-hand'
  | 'runner-hand'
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
  | 'score';

export interface StatCallout {
  id: number;
  slot: StatCalloutSlot;
  label: string;
  tone: StatCalloutTone;
  side: SideCode;
}

export interface SubroutineToast {
  id: number;
  iceTitle: string;
  subs: string[];
}

export type LastActedLabel = 'Installed' | 'Advanced' | 'Rezzed' | 'Activated';

export interface LastActedEntry {
  cardId: string;
  side: SideCode;
  label: LastActedLabel;
  count: number;
  seq: number;
  expiresAt: number;
}

export interface RunRedirectEvent {
  id: number;
  fromServer: string;
  toServer: string;
  toLabel: string;
}

export interface RunInitiatedEvent {
  id: number;
  serverId: string;
}

export interface RunEndedEvent {
  id: number;
  serverId: string;
  kind: 'jack_out' | 'etr';
}

/** Persistent run-conduit state supporting both direct runs and spliced backdoor redirects. */
export interface RunConduitState {
  activeServer: string;
  entryServer: string;
  backdoorFrom: string | null;
  initSeq: number;
  redirectSeq: number;
  ending: RunEndedEvent | null;
}

export interface BrokenSubsEvent {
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
  | 'zone-corp-removed'
  | 'zone-runner-removed'
  | 'centerline'
  | `server:${string}`
  | `card:${string}`
  | `hand-card:${string}`;

export type CardFlightKind = 'draw' | 'install' | 'trash' | 'play' | 'score' | 'return';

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
  /** Optional small stagger delay (ms) when multiple cards fly on the same action. */
  delayMs?: number;
}

export type DamageFxMode = 'backfeed' | 'packets';

export interface DamageBoltEvent {
  id: number;
  kind: 'damage' | 'core';
  /** 'backfeed' surges backwards down the active run conduit; 'packets' launches 1-by-1 hazard/Core pods from source -> Grip. */
  mode: DamageFxMode;
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  to: CardFlightAnchor;
  amount: number;
}

export interface CreditStreamEvent {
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

export interface TagPillFx {
  id: number;
  kind: 'lock' | 'clear';
}

export interface TokenHopEvent {
  id: number;
  kind: 'badpub' | 'advance';
  from: CardFlightAnchor;
  fallbackFrom?: CardFlightAnchor;
  to: CardFlightAnchor;
  fallbackTo?: CardFlightAnchor;
}

export interface VirusPurgeEvent {
  id: number;
}

export interface MulliganFxEvent {
  id: number;
  side: SideCode;
  newHandCardIds: string[];
}

export interface RemoteCollapseEvent {
  id: number;
  serverId: string;
}

export interface DeckShuffleEvent {
  id: number;
  side: SideCode;
}

export interface DetectedTableFx {
  callouts: Omit<StatCallout, 'id'>[];
  subroutineToast: Omit<SubroutineToast, 'id'> | null;
  lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[];
  redirect: Omit<RunRedirectEvent, 'id'> | null;
  runInitiated: Omit<RunInitiatedEvent, 'id'> | null;
  runEnded: Omit<RunEndedEvent, 'id'> | null;
  boostedBreakerIds: string[];
  brokenSubs: Omit<BrokenSubsEvent, 'seq'> | null;
  cardFlights: Omit<CardFlightEvent, 'id'>[];
  damageBolt: Omit<DamageBoltEvent, 'id'> | null;
  creditStreams: Omit<CreditStreamEvent, 'id'>[];
  tagBeam: Omit<TagBeamEvent, 'id'> | null;
  tagCleared: boolean;
  tokenHops: Omit<TokenHopEvent, 'id'>[];
  virusPurged: boolean;
  clickPulses: SideCode[];
  mulligan: Omit<MulliganFxEvent, 'id'> | null;
  collapsedRemotes: string[];
  shuffledDecks: SideCode[];
}

// Phase 3C/3D: Tuned 1.0x balanced pacing for clear tabletop readability
export const STAT_CALLOUT_MS = 1600;
export const SCORE_CALLOUT_MS = 1850;
export const LAST_ACTED_MS = 1650;
export const SUBROUTINE_TOAST_MS = 2300;
export const RUN_REDIRECT_MS = 1800;
export const RUN_INITIATED_MS = 650;
export const RUN_ENDED_MS = 460;
export const CONDUIT_PLUG_DELAY_MS = 220;
export const BREAKER_BOOST_MS = 520;
export const ICE_BROKEN_MS = 480;
export const DAMAGE_BOLT_MS = 960;
export const DAMAGE_PACKET_STAGGER_MS = 175;
export const CREDIT_STREAM_MS = 920;
export const CREDIT_PULSE_MS = 540;
export const TAG_BEAM_MS = 920;
export const TAG_PILL_LOCK_MS = 920;
export const TAG_PILL_CLEAR_MS = 500;
export const TOKEN_HOP_MS = 640;
export const BADPUB_RING_MS = 840;
export const CLICK_HALO_MS = 700;
export const VIRUS_PURGE_MS = 680;
export const MULLIGAN_FX_MS = 1520;
export const REMOTE_COLLAPSE_MS = 480;
export const DECK_SHUFFLE_MS = 520;
export const SCORE_DOCK_DELAY_MS = 860;
export const STAGED_TRASH_MS = 1380;
export const CARD_FLIGHT_MS: Record<CardFlightKind, number> = {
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

function installedCorpMap(state: GameState): Map<string, { card: CardInstance; serverId: string }> {
  const map = new Map<string, { card: CardInstance; serverId: string }>();
  for (const server of Object.values(state.corp.servers)) {
    for (const c of server.root) map.set(c.instanceId, { card: c, serverId: server.id });
    for (const c of server.ice) map.set(c.instanceId, { card: c, serverId: server.id });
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
  const clickPulses: SideCode[] = [];
  const collapsedRemotes: string[] = [];
  const shuffledDecks: SideCode[] = [];
  const seenLog = new Set(prev.log.map(e => e.id));
  const newLogs = next.log.filter(e => !seenLog.has(e.id));
  const hadDamage = newLogs.some(e => e.event === 'damage');
  const isSetup = prev.turnNumber === 0 || next.turnNumber === 0;

  // 0. Turn 0 Mulligan Sweep (hand -> deck -> riffle -> 5 fresh cards)
  let mulligan: Omit<MulliganFxEvent, 'id'> | null = null;
  if (prev.turnNumber === 0 && prev.pendingPrompts[0]?.kind === 'mulligan') {
    const prompt = prev.pendingPrompts[0];
    if (!next.pendingPrompts.some(p => p.id === prompt.id)) {
      const side = prompt.side;
      const prevHand = side === 'corp' ? prev.corp.hq : prev.runner.grip;
      const nextHand = side === 'corp' ? next.corp.hq : next.runner.grip;
      const visibleHand = prevHand.length > 0 && !prevHand.every(isHidden);
      if (visibleHand) {
        const nextHandIds = new Set(nextHand.map(c => c.instanceId));
        if (prevHand.some(c => !nextHandIds.has(c.instanceId))) {
          mulligan = {
            side,
            newHandCardIds: nextHand.slice(0, 5).map(c => c.instanceId),
          };
        }
      } else if (
        prevHand.length > 0 &&
        newLogs.some(e => e.player === side && /\bmulligan\b/i.test(e.message))
      ) {
        mulligan = {
          side,
          newHandCardIds: [],
        };
      }
    }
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
      const amt = Math.max(1, -gripDelta);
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

    // Bonus clicks gained mid-turn (same active player, same turn)
    if (prev.activePlayer === next.activePlayer && prev.turnNumber === next.turnNumber) {
      const corpClickGain = next.corp.clicks - prev.corp.clicks;
      if (corpClickGain > 0 && prev.activePlayer === 'corp') {
        callouts.push({
          slot: 'corp-clicks',
          label: `+${corpClickGain}`,
          tone: 'click',
          side: 'corp',
        });
        clickPulses.push('corp');
      }
      const runnerClickGain = next.runner.clicks - prev.runner.clicks;
      if (runnerClickGain > 0 && prev.activePlayer === 'runner') {
        callouts.push({
          slot: 'runner-clicks',
          label: `+${runnerClickGain}`,
          tone: 'click',
          side: 'runner',
        });
        clickPulses.push('runner');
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

  // 5. Unbroken Subroutines Fired
  let subroutineToast: Omit<SubroutineToast, 'id'> | null = null;
  const prevEnc = prev.activeRun?.encounter;
  if (prevEnc && prevEnc.resolvingIndex === null && !prevEnc.onEncounterPending) {
    const prevIce = encounteredIce(prev);
    if (prevIce && !isHidden(prevIce)) {
      const unbroken = iceSubroutines(prev, prevIce)
        .filter((_, idx) => !prevEnc.broken[idx])
        .map(s => s.label);
      if (unbroken.length > 0) {
        const startedPromptSub =
          next.activeRun?.encounter?.iceId === prevEnc.iceId &&
          next.activeRun.encounter.resolvingIndex !== null;
        const encounterEnded = next.activeRun?.encounter?.iceId !== prevEnc.iceId;
        const iceUninstalled = Boolean(next.activeRun && next.activeRun.positionEmpty && !prev.activeRun?.positionEmpty);
        const bypassedOnFirstIce =
          next.activeRun !== null &&
          !prev.activeRun?.runFlags?.subroutineResolved &&
          !next.activeRun.runFlags?.subroutineResolved;
        const endedCleanly =
          encounterEnded &&
          !iceUninstalled &&
          !next.activeRun?.isJackedOut &&
          !bypassedOnFirstIce &&
          (!next.winner || hadDamage);

        if (startedPromptSub || endedCleanly) {
          subroutineToast = {
            iceTitle: cardDef(prevIce).title,
            subs: unbroken,
          };
        }
      }
    }
  }

  // 6. Installed board diffs: Opponent "Last Acted", Advancement Hops, Credit Sources, & Virus Purge
  const prevCorpCards = installedCorpMap(prev);
  const nextCorpCards = installedCorpMap(next);
  const prevRunnerCards = installedRunnerMap(prev);
  const nextRunnerCards = installedRunnerMap(next);

  const lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[] = [];
  let corpCreditCardSource: { cardId: string; serverId: string } | null = null;
  let runnerCreditCardSource: { cardId: string; bucket: RigBucket } | null = null;
  let corpRezzedCardSource: { cardId: string; serverId: string } | null = null;

  for (const [id, { card, serverId }] of nextCorpCards) {
    const before = prevCorpCards.get(id)?.card;
    if (!before) {
      if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Installed' });
    } else if (!before.isRezzed && card.isRezzed) {
      corpRezzedCardSource = { cardId: id, serverId };
      if (opponentSide === 'corp') lastActed.push({ cardId: id, side: 'corp', label: 'Rezzed' });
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

  let purgedVirusCount = 0;
  for (const [id, { card, bucket }] of nextRunnerCards) {
    const before = prevRunnerCards.get(id)?.card;
    if (!before) {
      if (opponentSide === 'runner') lastActed.push({ cardId: id, side: 'runner', label: 'Installed' });
    } else {
      const prevVirus = before.tokens?.virus ?? 0;
      const nextVirus = card.tokens?.virus ?? 0;
      if (prevVirus > 0 && nextVirus === 0) purgedVirusCount += 1;
      if (countersSignature(card) !== countersSignature(before)) {
        if (nextVirus === prevVirus) runnerCreditCardSource = { cardId: id, bucket };
        if (opponentSide === 'runner') lastActed.push({ cardId: id, side: 'runner', label: 'Activated' });
      }
    }
  }
  const virusPurged =
    !isSetup &&
    prev.activePlayer === 'corp' &&
    ((prev.corp.clicks - next.corp.clicks >= 3 && purgedVirusCount >= 1) || purgedVirusCount >= 2);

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
  }

  let runEnded: Omit<RunEndedEvent, 'id'> | null = null;
  if (prev.activeRun && !next.activeRun && !prev.activeRun.accessOnly) {
    if (prev.activeRun.phase === 'movement') {
      runEnded = { serverId: prev.activeRun.server, kind: 'jack_out' };
    } else if (prev.activeRun.phase === 'encounter_ice' || prev.activeRun.encounter !== null) {
      runEnded = { serverId: prev.activeRun.server, kind: 'etr' };
    }
  }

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

  // 9. Collapsing Remote Servers (cached rect dissolve in TabletopFxStage)
  if (!isSetup) {
    for (const serverId of Object.keys(prev.corp.servers)) {
      if (!CENTRAL_SERVER_IDS.has(serverId) && !next.corp.servers[serverId]) {
        collapsedRemotes.push(serverId);
      }
    }
  }

  // 10. Tabletop Card Flights, Damage Bolts, Credit Streams, Tag Laser & Bad Pub Hop (suppressed on Turn 0)
  let damageBolt: Omit<DamageBoltEvent, 'id'> | null = null;
  let tagBeam: Omit<TagBeamEvent, 'id'> | null = null;
  let playedCorpOperation = false;
  let playedRunnerEvent = false;
  let corpScoredFrom: CardFlightAnchor | null = null;

  if (!isSetup) {
    const playedIds = new Set<string>();
    const setAsideIds = new Set((prev.setAside ?? []).map(c => c.instanceId));

    // 10a. Played Operation / Event (Hand -> Large Center Spotlight -> Archives/Heap or Removed pill)
    const nextRfgIdSet = new Set(next.removedFromGame.map(c => c.instanceId));
    const prevArchFaceUpIds = new Set([...prev.corp.archives.faceUp, ...prev.removedFromGame].map(c => c.instanceId));
    const nextArchFaceUp = [...next.corp.archives.faceUp, ...next.removedFromGame];
    if (
      prev.activePlayer === 'corp' &&
      prev.turnStep?.kind !== 'end_turn' &&
      prev.activeRun?.phase !== 'access' &&
      prev.pendingPrompts[0]?.kind !== 'discard'
    ) {
      for (let i = nextArchFaceUp.length - 1; i >= 0; i--) {
        const c = nextArchFaceUp[i];
        if (prevArchFaceUpIds.has(c.instanceId) || isHidden(c)) continue;
        if (prev.pendingPrompts.length > 0 && !setAsideIds.has(c.instanceId)) continue;
        const def = cardDef(c);
        if (def.type_code === 'operation') {
          playedIds.add(c.instanceId);
          playedCorpOperation = true;
          const isRfg = nextRfgIdSet.has(c.instanceId);
          cardFlights.push({
            kind: 'play',
            side: 'corp',
            from: 'hand-corp',
            to: isRfg ? 'zone-corp-removed' : 'pile-archives',
            ...(isRfg ? { fallbackTo: 'pile-archives' as const, badge: 'Removed' } : {}),
            cardCode: def.code,
            title: def.title,
          });
          break;
        }
      }
    }

    let runnerRunEventPlayed = false;
    if (next.activeRun?.eventCode && next.activeRun.eventCode !== prev.activeRun?.eventCode) {
      const def = getCardDefinition(next.activeRun.eventCode);
      runnerRunEventPlayed = true;
      playedRunnerEvent = true;
      cardFlights.push({
        kind: 'play',
        side: 'runner',
        from: 'hand-runner',
        to: 'pile-heap',
        cardCode: def.code,
        title: def.title,
      });
    }

    const prevHeapIds = new Set([...prev.runner.heap, ...prev.removedFromGame].map(c => c.instanceId));
    const nextHeapAll = [...next.runner.heap, ...next.removedFromGame];
    if (
      !runnerRunEventPlayed &&
      prev.activePlayer === 'runner' &&
      prev.turnStep?.kind !== 'end_turn' &&
      !hadDamage &&
      prev.pendingPrompts[0]?.kind !== 'discard'
    ) {
      for (let i = nextHeapAll.length - 1; i >= 0; i--) {
        const c = nextHeapAll[i];
        if (prevHeapIds.has(c.instanceId) || isHidden(c)) continue;
        if (prev.pendingPrompts.length > 0 && !setAsideIds.has(c.instanceId)) continue;
        const def = cardDef(c);
        if (def.type_code === 'event') {
          playedIds.add(c.instanceId);
          playedRunnerEvent = true;
          const isRfg = nextRfgIdSet.has(c.instanceId);
          cardFlights.push({
            kind: 'play',
            side: 'runner',
            from: 'hand-runner',
            to: isRfg ? 'zone-runner-removed' : 'pile-heap',
            ...(isRfg ? { fallbackTo: 'pile-heap' as const, badge: 'Removed' } : {}),
            cardCode: def.code,
            title: def.title,
          });
          break;
        }
      }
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

    // 10e. Trash, Discard & Mill Flights
    // Installed server/rig trashes and accessed HQ/R&D trashes stage in center with TRASHED stamp (`staged: true`)
    const scoreIds = new Set([...next.corp.scoreArea, ...next.runner.scoreArea].map(c => c.instanceId));
    const rfgIds = new Set(next.removedFromGame.map(c => c.instanceId));
    const prevRfgIds = new Set(prev.removedFromGame.map(c => c.instanceId));
    const nextArchFaceUpMap = new Map(next.corp.archives.faceUp.map(c => [c.instanceId, c]));
    let corpServerTrashes = 0;
    for (const [id, { serverId }] of prevCorpCards) {
      if (nextCorpCards.has(id) || scoreIds.has(id)) continue;
      if (rfgIds.has(id) && !prevRfgIds.has(id)) continue;
      corpServerTrashes += 1;
      const inFaceUp = nextArchFaceUpMap.get(id);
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
    }

    // Corp HQ discard / HQ access-trash
    const prevArchTotal = prev.corp.archives.faceUp.length + prev.corp.archives.faceDown.length;
    const nextArchTotal = next.corp.archives.faceUp.length + next.corp.archives.faceDown.length;
    const hqShrink = prev.corp.hq.length - next.corp.hq.length;
    const archGain = nextArchTotal - prevArchTotal;
    const remainingArchGainAfterServer = Math.max(0, archGain - corpServerTrashes - playedIds.size);
    const corpHandDiscards =
      hqShrink > 0 && remainingArchGainAfterServer > 0
        ? Math.min(2, hqShrink, remainingArchGainAfterServer)
        : 0;
    const isAccessPhase = prev.activeRun?.phase === 'access';
    const prevArchFaceUpOnly = new Set(prev.corp.archives.faceUp.map(c => c.instanceId));
    const newlyFaceUpArch = next.corp.archives.faceUp.filter(
      c => !prevArchFaceUpOnly.has(c.instanceId) && !playedIds.has(c.instanceId) && !prevCorpCards.has(c.instanceId),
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

    // Runner Rig trashes (unified center TRASHED stamp -> Heap)
    const nextHeapMap = new Map(next.runner.heap.map(c => [c.instanceId, c]));
    const runnerRigTrashedIds = new Set<string>();
    for (const [id, { bucket }] of prevRunnerCards) {
      if (nextRunnerCards.has(id)) continue;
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
      }
    }

    // 10e-pre. Damage FX (Option D: Backfeed down active run conduit, or chunky Hazard/Core Packets from exact source -> Grip)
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
      let mode: DamageFxMode;
      let from: CardFlightAnchor;
      let fallbackFrom: CardFlightAnchor | undefined;

      if (encounteredIceId) {
        mode = 'backfeed';
        from = `card:${encounteredIceId}`;
        fallbackFrom = `server:${prev.activeRun!.server}`;
      } else if (agendaTriggered) {
        mode = 'packets';
        from = 'centerline';
        fallbackFrom = corpScoreDelta > 0 ? 'score-corp' : 'score-runner';
      } else if (playedCorpOperation) {
        mode = 'packets';
        from = 'centerline';
        fallbackFrom = 'corp-identity';
      } else if (playedRunnerEvent) {
        mode = 'packets';
        from = 'centerline';
        fallbackFrom = 'runner-identity';
      } else if (scoredAgendaCounterSpent) {
        mode = 'packets';
        from = 'score-corp';
      } else if (installedCorpSource) {
        const onRunServer = inRunConduit && installedCorpSource.serverId === prev.activeRun?.server;
        mode = onRunServer ? 'backfeed' : 'packets';
        from = `card:${installedCorpSource.cardId}`;
        fallbackFrom = `server:${installedCorpSource.serverId}`;
      } else if (inRunConduit && prev.activeRun) {
        mode = 'backfeed';
        from = `server:${prev.activeRun.server}`;
      } else if (prev.activePlayer === 'runner' && prev.pendingPrompts.length === 0) {
        mode = 'packets';
        from = 'runner-identity';
      } else {
        mode = 'packets';
        from = 'corp-identity';
        fallbackFrom = 'server:hq';
      }

      damageBolt = {
        kind: coreDelta > 0 ? 'core' : 'damage',
        mode,
        from,
        fallbackFrom,
        to: 'hand-runner',
        amount: Math.max(1, coreDelta > 0 ? coreDelta : -gripDelta),
      };
    }

    // Runner Grip discards / damage into Heap (stay direct fast arcs; synced with Backfeed or Hazard Packet impact)
    const prevHeapOnlyIds = new Set(prev.runner.heap.map(c => c.instanceId));
    let runnerGripDiscards = 0;
    const maxGripDiscards = hadDamage ? 5 : 3;
    if (next.runner.grip.length < prev.runner.grip.length || hadDamage) {
      for (const c of next.runner.heap) {
        if (prevHeapOnlyIds.has(c.instanceId) || playedIds.has(c.instanceId) || runnerRigTrashedIds.has(c.instanceId)) {
          continue;
        }
        if (runnerGripDiscards >= maxGripDiscards) break;
        const dmgDelayMs =
          damageBolt?.mode === 'packets'
            ? 560 + runnerGripDiscards * DAMAGE_PACKET_STAGGER_MS
            : 450 + runnerGripDiscards * 110;
        cardFlights.push({
          kind: 'trash',
          side: 'runner',
          from: 'hand-runner',
          to: 'pile-heap',
          cardCode: isHidden(c) ? null : c.cardCode,
          badge: hadDamage ? 'Damage' : 'Discard',
          delayMs: hadDamage ? dmgDelayMs : runnerGripDiscards * 65,
        });
        runnerGripDiscards += 1;
      }
    }

    // Runner Stack mill -> Heap
    const stackShrink = prev.runner.stack.length - next.runner.stack.length;
    const heapGain = next.runner.heap.length - prev.runner.heap.length;
    const accountedHeap = runnerRigTrashedIds.size + runnerGripDiscards + playedIds.size;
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
    const corpRdGain = next.corp.rd.length - prev.corp.rd.length;
    if (corpRdGain > 0) {
      const archShrink = prevArchTotal - nextArchTotal;
      if (archShrink > 0) {
        const count = Math.min(2, corpRdGain, archShrink);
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
        const count = Math.min(2, corpRdGain, hqShrink);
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
    } else if (prevArchTotal > nextArchTotal && next.corp.hq.length > prev.corp.hq.length) {
      const count = Math.min(2, prevArchTotal - nextArchTotal, next.corp.hq.length - prev.corp.hq.length);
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

    const runnerStackGain = next.runner.stack.length - prev.runner.stack.length;
    const heapShrink = prev.runner.heap.length - next.runner.heap.length;
    if (runnerStackGain > 0) {
      if (heapShrink > 0) {
        const count = Math.min(2, runnerStackGain, heapShrink);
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
        const count = Math.min(2, runnerStackGain, -gripDelta);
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
    } else if (heapShrink > 0 && gripDelta > 0) {
      const count = Math.min(2, heapShrink, gripDelta);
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

    // 10g. Removed From Game (RFG) flights -> relevant side's Removed pill
    let rfgCount = 0;
    for (const c of next.removedFromGame) {
      if (prevRfgIds.has(c.instanceId) || playedIds.has(c.instanceId)) continue;
      if (rfgCount >= 4) break;
      const corpLoc = prevCorpCards.get(c.instanceId);
      const runnerLoc = prevRunnerCards.get(c.instanceId);
      const fromCorpScore = prevCorpScoreIds.has(c.instanceId);
      const fromRunnerScore = prevRunnerScoreIds.has(c.instanceId);
      const side: SideCode = isHidden(c) ? (runnerLoc || fromRunnerScore ? 'runner' : 'corp') : cardDef(c).side_code;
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

    // 10h. Gain-Only Official NSG Credit Streams (Source -> Credit Pool)
    if (corpCredDelta > 0) {
      const from: CardFlightAnchor = playedCorpOperation
        ? 'centerline'
        : corpScoredFrom
          ? corpScoredFrom
          : corpCreditCardSource
            ? `card:${corpCreditCardSource.cardId}`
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
      const from: CardFlightAnchor = prev.activeRun?.encounter?.iceId
        ? `card:${prev.activeRun.encounter.iceId}`
        : prev.activeRun
          ? `server:${prev.activeRun.server}`
          : playedCorpOperation
            ? 'centerline'
            : 'hand-corp';
      const fallbackFrom: CardFlightAnchor | undefined = prev.activeRun?.encounter?.iceId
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
      });
    }

    // 10l. Viewer-safe Deck Shuffle Riffle (R&D / Stack)
    const rdShuffledByKnowledge =
      ((prev.corp.rdKnownToCorp?.length ?? 0) > 0 && (next.corp.rdKnownToCorp?.length ?? 0) === 0) ||
      Boolean(
        prev.corp.rdKnownToRunner?.some(m => m.n0 === undefined) &&
          next.corp.rdKnownToRunner &&
          next.corp.rdKnownToRunner.length > 0 &&
          next.corp.rdKnownToRunner.every(m => m.n0 !== undefined),
      );
    if (corpRdGain > 0 || rdShuffledByKnowledge) {
      shuffledDecks.push('corp');
    }

    const runnerTutorShuffle =
      prev.pendingPrompts[0]?.kind === 'effect_cards' &&
      prev.pendingPrompts[0]?.side === 'runner' &&
      next.runner.stack.length < prev.runner.stack.length &&
      runnerDrawnCount === 0 &&
      !hadDamage;
    if (runnerStackGain > 0 || runnerTutorShuffle) {
      shuffledDecks.push('runner');
    }
  }

  return {
    callouts,
    subroutineToast,
    lastActed,
    redirect,
    runInitiated,
    runEnded,
    boostedBreakerIds,
    brokenSubs,
    cardFlights,
    damageBolt,
    creditStreams,
    tagBeam,
    tagCleared,
    tokenHops,
    virusPurged,
    clickPulses,
    mulligan,
    collapsedRemotes,
    shuffledDecks,
  };
}

// ---------------------------------------------------------------------------
// Lightweight per-channel external store (useSyncExternalStore)
// ---------------------------------------------------------------------------

let nextId = 1;

const statCallouts = new Map<StatCalloutSlot, StatCallout>();
const statTimers = new Map<StatCalloutSlot, ReturnType<typeof setTimeout>>();
const statDelayTimers = new Map<StatCalloutSlot, ReturnType<typeof setTimeout>>();
const statListeners = new Map<StatCalloutSlot, Set<() => void>>();

const lastActedMap = new Map<string, LastActedEntry>();
const lastActedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastActedListeners = new Map<string, Set<() => void>>();

let subToasts: SubroutineToast[] = [];
const subToastTimers = new Map<number, ReturnType<typeof setTimeout>>();
const subToastListeners = new Set<() => void>();

let activeRedirect: RunRedirectEvent | null = null;
let redirectTimer: ReturnType<typeof setTimeout> | null = null;
const redirectListeners = new Set<() => void>();

let activeRunInitiated: RunInitiatedEvent | null = null;
let runInitiatedTimer: ReturnType<typeof setTimeout> | null = null;
const runInitiatedListeners = new Set<() => void>();

let activeRunEnded: RunEndedEvent | null = null;
let runEndedTimer: ReturnType<typeof setTimeout> | null = null;
const runEndedListeners = new Set<() => void>();

let runConduit: RunConduitState | null = null;
let runConduitClearTimer: ReturnType<typeof setTimeout> | null = null;
const runConduitListeners = new Set<() => void>();

let conduitPlugging = false;
let conduitPlugTimer: ReturnType<typeof setTimeout> | null = null;
const conduitPlugListeners = new Set<() => void>();

const boostedBreakers = new Map<string, number>();
const boostedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const boostedListeners = new Map<string, Set<() => void>>();

const brokenIceMap = new Map<string, BrokenSubsEvent>();
const brokenIceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const brokenIceListeners = new Map<string, Set<() => void>>();

let activeCardFlights: CardFlightEvent[] = [];
const cardFlightTimers = new Map<number, ReturnType<typeof setTimeout>>();
const cardFlightListeners = new Set<() => void>();

const incomingCards = new Map<string, number>();
const incomingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const incomingListeners = new Map<string, Set<() => void>>();

let activeDamageBolts: DamageBoltEvent[] = [];
const damageBoltTimers = new Map<number, ReturnType<typeof setTimeout>>();
const damageBoltListeners = new Set<() => void>();

let activeCreditStreams: CreditStreamEvent[] = [];
const creditStreamTimers = new Map<number, ReturnType<typeof setTimeout>>();
const creditStreamListeners = new Set<() => void>();

const creditPulses = new Map<SideCode, number>();
const creditPulseTimers = new Map<SideCode, ReturnType<typeof setTimeout>>();
const creditPulseDelayTimers = new Map<SideCode, ReturnType<typeof setTimeout>>();
const creditPulseListeners = new Map<SideCode, Set<() => void>>();

let activeTagBeams: TagBeamEvent[] = [];
const tagBeamTimers = new Map<number, ReturnType<typeof setTimeout>>();
const tagBeamListeners = new Set<() => void>();

let activeTagFx: TagPillFx | null = null;
let tagFxTimer: ReturnType<typeof setTimeout> | null = null;
let tagFxDelayTimer: ReturnType<typeof setTimeout> | null = null;
const tagFxListeners = new Set<() => void>();

let activeTokenHops: TokenHopEvent[] = [];
const tokenHopTimers = new Map<number, ReturnType<typeof setTimeout>>();
const tokenHopListeners = new Set<() => void>();

let badPubPulseId = 0;
let badPubPulseTimer: ReturnType<typeof setTimeout> | null = null;
let badPubPulseDelayTimer: ReturnType<typeof setTimeout> | null = null;
const badPubPulseListeners = new Set<() => void>();

let activeVirusPurge: VirusPurgeEvent | null = null;
let virusPurgeTimer: ReturnType<typeof setTimeout> | null = null;
const virusPurgeListeners = new Set<() => void>();

const clickPulseMap = new Map<SideCode, number>();
const clickPulseTimers = new Map<SideCode, ReturnType<typeof setTimeout>>();
const clickPulseListeners = new Map<SideCode, Set<() => void>>();

let activeMulligan: MulliganFxEvent | null = null;
let mulliganTimer: ReturnType<typeof setTimeout> | null = null;
let mulliganRiffleTimer: ReturnType<typeof setTimeout> | null = null;
const mulliganListeners = new Set<() => void>();

let activeRemoteCollapses: RemoteCollapseEvent[] = [];
const remoteCollapseTimers = new Map<number, ReturnType<typeof setTimeout>>();
const remoteCollapseListeners = new Set<() => void>();

const deckShuffles = new Map<SideCode, DeckShuffleEvent>();
const deckShuffleTimers = new Map<SideCode, ReturnType<typeof setTimeout>>();
const deckShuffleListeners = new Map<SideCode, Set<() => void>>();

function notifySlot(slot: StatCalloutSlot) {
  const set = statListeners.get(slot);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyCard(cardId: string) {
  const set = lastActedListeners.get(cardId);
  if (!set) return;
  for (const fn of set) fn();
}

function notifySubToasts() {
  for (const fn of subToastListeners) fn();
}

function notifyRedirect() {
  for (const fn of redirectListeners) fn();
}

function notifyRunInitiated() {
  for (const fn of runInitiatedListeners) fn();
}

function notifyRunEnded() {
  for (const fn of runEndedListeners) fn();
}

function notifyRunConduit() {
  for (const fn of runConduitListeners) fn();
}

function notifyConduitPlug() {
  for (const fn of conduitPlugListeners) fn();
}

function notifyBoosted(cardId: string) {
  const set = boostedListeners.get(cardId);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyBrokenIce(iceId: string) {
  const set = brokenIceListeners.get(iceId);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyCardFlights() {
  for (const fn of cardFlightListeners) fn();
}

function notifyIncomingCard(cardId: string) {
  const set = incomingListeners.get(cardId);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyDamageBolts() {
  for (const fn of damageBoltListeners) fn();
}

function notifyCreditStreams() {
  for (const fn of creditStreamListeners) fn();
}

function notifyCreditPulse(side: SideCode) {
  const set = creditPulseListeners.get(side);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyTagBeams() {
  for (const fn of tagBeamListeners) fn();
}

function notifyTagFx() {
  for (const fn of tagFxListeners) fn();
}

function notifyTokenHops() {
  for (const fn of tokenHopListeners) fn();
}

function notifyBadPubPulse() {
  for (const fn of badPubPulseListeners) fn();
}

function notifyVirusPurge() {
  for (const fn of virusPurgeListeners) fn();
}

function notifyClickPulse(side: SideCode) {
  const set = clickPulseListeners.get(side);
  if (!set) return;
  for (const fn of set) fn();
}

function notifyMulligan() {
  for (const fn of mulliganListeners) fn();
}

function notifyRemoteCollapses() {
  for (const fn of remoteCollapseListeners) fn();
}

function notifyDeckShuffle(side: SideCode) {
  const set = deckShuffleListeners.get(side);
  if (!set) return;
  for (const fn of set) fn();
}

function triggerDeckShuffle(side: SideCode) {
  const id = nextId++;
  deckShuffles.set(side, { id, side });
  const oldTimer = deckShuffleTimers.get(side);
  if (oldTimer) clearTimeout(oldTimer);
  deckShuffleTimers.set(
    side,
    setTimeout(() => {
      if (deckShuffles.get(side)?.id === id) {
        deckShuffles.delete(side);
        deckShuffleTimers.delete(side);
        notifyDeckShuffle(side);
      }
    }, DECK_SHUFFLE_MS),
  );
  notifyDeckShuffle(side);
}

function triggerConduitPlugDelay() {
  if (typeof window === 'undefined' || shouldReduceMotion()) return;
  if (conduitPlugTimer) clearTimeout(conduitPlugTimer);
  conduitPlugging = true;
  notifyConduitPlug();
  conduitPlugTimer = setTimeout(() => {
    conduitPlugging = false;
    conduitPlugTimer = null;
    notifyConduitPlug();
  }, CONDUIT_PLUG_DELAY_MS);
}

function commitStatCallout(c: Omit<StatCallout, 'id'>) {
  const id = nextId++;
  const entry: StatCallout = { id, ...c };
  statCallouts.set(c.slot, entry);
  const oldTimer = statTimers.get(c.slot);
  if (oldTimer) clearTimeout(oldTimer);
  const ttl = c.tone === 'score' ? SCORE_CALLOUT_MS : STAT_CALLOUT_MS;
  statTimers.set(
    c.slot,
    setTimeout(() => {
      if (statCallouts.get(c.slot)?.id === id) {
        statCallouts.delete(c.slot);
        statTimers.delete(c.slot);
        notifySlot(c.slot);
      }
    }, ttl),
  );
  notifySlot(c.slot);
}

/** Commit detected table FX into the UI store; each channel manages its own expiry timers. */
export function emitTableFx(
  prev: GameState,
  next: GameState,
  opponentSide: SideCode | null = null,
): DetectedTableFx {
  const fx = detectTableFx(prev, next, opponentSide);
  const canAnimate = typeof window !== 'undefined' && !shouldReduceMotion();

  const hasCorpScoreFlight = fx.cardFlights.some(f => f.kind === 'score' && f.side === 'corp');
  const hasRunnerScoreFlight = fx.cardFlights.some(f => f.kind === 'score' && f.side === 'runner');

  for (const c of fx.callouts) {
    const oldDelay = statDelayTimers.get(c.slot);
    if (oldDelay) {
      clearTimeout(oldDelay);
      statDelayTimers.delete(c.slot);
    }
    const shouldDelayScore =
      canAnimate &&
      c.tone === 'score' &&
      ((c.slot === 'corp-score' && hasCorpScoreFlight) || (c.slot === 'runner-score' && hasRunnerScoreFlight));
    if (shouldDelayScore) {
      statDelayTimers.set(
        c.slot,
        setTimeout(() => {
          statDelayTimers.delete(c.slot);
          commitStatCallout(c);
        }, SCORE_DOCK_DELAY_MS),
      );
    } else {
      commitStatCallout(c);
    }
  }

  for (const item of fx.lastActed) {
    const existing = lastActedMap.get(item.cardId);
    const sameLabel = existing && existing.label === item.label;
    const seq = nextId++;
    const entry: LastActedEntry = {
      cardId: item.cardId,
      side: item.side,
      label: item.label,
      count: sameLabel ? existing.count + 1 : 1,
      seq,
      expiresAt: Date.now() + LAST_ACTED_MS,
    };
    lastActedMap.set(item.cardId, entry);
    const oldTimer = lastActedTimers.get(item.cardId);
    if (oldTimer) clearTimeout(oldTimer);
    lastActedTimers.set(
      item.cardId,
      setTimeout(() => {
        if (lastActedMap.get(item.cardId)?.seq === seq) {
          lastActedMap.delete(item.cardId);
          lastActedTimers.delete(item.cardId);
          notifyCard(item.cardId);
        }
      }, LAST_ACTED_MS),
    );
    notifyCard(item.cardId);
  }

  if (fx.subroutineToast) {
    const id = nextId++;
    const toast: SubroutineToast = { id, ...fx.subroutineToast };
    subToasts = [...subToasts.slice(-2), toast];
    subToastTimers.set(
      id,
      setTimeout(() => {
        subToastTimers.delete(id);
        subToasts = subToasts.filter(t => t.id !== id);
        notifySubToasts();
      }, SUBROUTINE_TOAST_MS),
    );
    notifySubToasts();
  }

  if (fx.runInitiated) {
    const id = nextId++;
    activeRunInitiated = { id, ...fx.runInitiated };
    if (runInitiatedTimer) clearTimeout(runInitiatedTimer);
    runInitiatedTimer = setTimeout(() => {
      if (activeRunInitiated?.id === id) {
        activeRunInitiated = null;
        runInitiatedTimer = null;
        notifyRunInitiated();
      }
    }, RUN_INITIATED_MS);
    notifyRunInitiated();

    if (runConduitClearTimer) {
      clearTimeout(runConduitClearTimer);
      runConduitClearTimer = null;
    }
    runConduit = {
      activeServer: fx.runInitiated.serverId,
      entryServer: fx.runInitiated.serverId,
      backdoorFrom: null,
      initSeq: id,
      redirectSeq: 0,
      ending: null,
    };
    notifyRunConduit();
    triggerConduitPlugDelay();
  }

  if (fx.redirect) {
    const id = nextId++;
    activeRedirect = { id, ...fx.redirect };
    if (redirectTimer) clearTimeout(redirectTimer);
    redirectTimer = setTimeout(() => {
      if (activeRedirect?.id === id) {
        activeRedirect = null;
        redirectTimer = null;
        notifyRedirect();
      }
    }, RUN_REDIRECT_MS);
    notifyRedirect();

    if (runConduitClearTimer) {
      clearTimeout(runConduitClearTimer);
      runConduitClearTimer = null;
    }
    const entryServer = runConduit?.entryServer ?? fx.redirect.fromServer;
    runConduit = {
      activeServer: fx.redirect.toServer,
      entryServer,
      backdoorFrom: fx.redirect.fromServer,
      initSeq: runConduit?.initSeq ?? id,
      redirectSeq: id,
      ending: null,
    };
    notifyRunConduit();
    triggerConduitPlugDelay();
  }

  if (fx.runEnded) {
    const id = nextId++;
    const endedEvent: RunEndedEvent = { id, ...fx.runEnded };
    activeRunEnded = endedEvent;
    if (runEndedTimer) clearTimeout(runEndedTimer);
    runEndedTimer = setTimeout(() => {
      if (activeRunEnded?.id === id) {
        activeRunEnded = null;
        runEndedTimer = null;
        notifyRunEnded();
      }
    }, RUN_ENDED_MS);
    notifyRunEnded();

    if (runConduit) {
      const conduitSeq = id;
      runConduit = { ...runConduit, ending: endedEvent };
      notifyRunConduit();
      if (runConduitClearTimer) clearTimeout(runConduitClearTimer);
      runConduitClearTimer = setTimeout(() => {
        if (runConduit?.ending?.id === conduitSeq) {
          runConduit = null;
          runConduitClearTimer = null;
          notifyRunConduit();
        }
      }, RUN_ENDED_MS);
    }
  } else if (prev.activeRun && !next.activeRun && runConduit) {
    if (runConduitClearTimer) {
      clearTimeout(runConduitClearTimer);
      runConduitClearTimer = null;
    }
    runConduit = null;
    notifyRunConduit();
  } else if (next.activeRun && !next.activeRun.accessOnly && !runConduit) {
    runConduit = {
      activeServer: next.activeRun.server,
      entryServer: next.activeRun.server,
      backdoorFrom: null,
      initSeq: nextId++,
      redirectSeq: 0,
      ending: null,
    };
    notifyRunConduit();
  }

  for (const breakerId of fx.boostedBreakerIds) {
    const seq = nextId++;
    boostedBreakers.set(breakerId, seq);
    const oldTimer = boostedTimers.get(breakerId);
    if (oldTimer) clearTimeout(oldTimer);
    boostedTimers.set(
      breakerId,
      setTimeout(() => {
        if (boostedBreakers.get(breakerId) === seq) {
          boostedBreakers.delete(breakerId);
          boostedTimers.delete(breakerId);
          notifyBoosted(breakerId);
        }
      }, BREAKER_BOOST_MS),
    );
    notifyBoosted(breakerId);
  }

  if (fx.brokenSubs) {
    const seq = nextId++;
    const iceId = fx.brokenSubs.iceId;
    brokenIceMap.set(iceId, { seq, ...fx.brokenSubs });
    const oldTimer = brokenIceTimers.get(iceId);
    if (oldTimer) clearTimeout(oldTimer);
    brokenIceTimers.set(
      iceId,
      setTimeout(() => {
        if (brokenIceMap.get(iceId)?.seq === seq) {
          brokenIceMap.delete(iceId);
          brokenIceTimers.delete(iceId);
          notifyBrokenIce(iceId);
        }
      }, ICE_BROKEN_MS),
    );
    notifyBrokenIce(iceId);
  }

  if (fx.cardFlights.length > 0) {
    const added: CardFlightEvent[] = [];
    for (const flight of fx.cardFlights.slice(0, 6)) {
      const id = nextId++;
      const entry: CardFlightEvent = { id, ...flight };
      added.push(entry);
      const baseMs = flight.kind === 'trash' && flight.staged ? STAGED_TRASH_MS : CARD_FLIGHT_MS[flight.kind];
      const ttl = baseMs + (flight.delayMs ?? 0);
      cardFlightTimers.set(
        id,
        setTimeout(() => {
          cardFlightTimers.delete(id);
          activeCardFlights = activeCardFlights.filter(f => f.id !== id);
          notifyCardFlights();
        }, ttl),
      );

      if (canAnimate && flight.targetCardId && (flight.kind === 'draw' || flight.kind === 'install')) {
        const cardId = flight.targetCardId;
        const handoffMs = Math.round(CARD_FLIGHT_MS[flight.kind] * 0.72) + (flight.delayMs ?? 0);
        incomingCards.set(cardId, id);
        const oldInTimer = incomingTimers.get(cardId);
        if (oldInTimer) clearTimeout(oldInTimer);
        incomingTimers.set(
          cardId,
          setTimeout(() => {
            if (incomingCards.get(cardId) === id) {
              incomingCards.delete(cardId);
              incomingTimers.delete(cardId);
              notifyIncomingCard(cardId);
            }
          }, handoffMs),
        );
        notifyIncomingCard(cardId);
      }
    }
    activeCardFlights = [...activeCardFlights, ...added].slice(-8);
    notifyCardFlights();
  }

  if (fx.damageBolt) {
    const id = nextId++;
    const bolt: DamageBoltEvent = { id, ...fx.damageBolt };
    const packetCount = Math.min(5, Math.max(1, bolt.amount));
    const ttlMs =
      bolt.mode === 'packets' ? DAMAGE_BOLT_MS + packetCount * DAMAGE_PACKET_STAGGER_MS : DAMAGE_BOLT_MS;
    activeDamageBolts = [...activeDamageBolts.slice(-2), bolt];
    damageBoltTimers.set(
      id,
      setTimeout(() => {
        damageBoltTimers.delete(id);
        activeDamageBolts = activeDamageBolts.filter(b => b.id !== id);
        notifyDamageBolts();
      }, ttlMs),
    );
    notifyDamageBolts();
  }

  if (fx.creditStreams.length > 0) {
    const added: CreditStreamEvent[] = [];
    for (const stream of fx.creditStreams) {
      const id = nextId++;
      added.push({ id, ...stream });
      creditStreamTimers.set(
        id,
        setTimeout(() => {
          creditStreamTimers.delete(id);
          activeCreditStreams = activeCreditStreams.filter(s => s.id !== id);
          notifyCreditStreams();
        }, CREDIT_STREAM_MS),
      );

      // Pulse the target credit pill right as the converging NSG tokens dock
      const side = stream.side;
      const fireCreditPulse = () => {
        const pid = nextId++;
        creditPulses.set(side, pid);
        const oldT = creditPulseTimers.get(side);
        if (oldT) clearTimeout(oldT);
        creditPulseTimers.set(
          side,
          setTimeout(() => {
            if (creditPulses.get(side) === pid) {
              creditPulses.delete(side);
              creditPulseTimers.delete(side);
              notifyCreditPulse(side);
            }
          }, CREDIT_PULSE_MS),
        );
        notifyCreditPulse(side);
      };
      const oldDelay = creditPulseDelayTimers.get(side);
      if (oldDelay) clearTimeout(oldDelay);
      if (canAnimate) {
        creditPulseDelayTimers.set(
          side,
          setTimeout(() => {
            creditPulseDelayTimers.delete(side);
            fireCreditPulse();
          }, 420),
        );
      } else {
        fireCreditPulse();
      }
    }
    activeCreditStreams = [...activeCreditStreams, ...added].slice(-4);
    notifyCreditStreams();
  }

  if (fx.tagBeam) {
    const id = nextId++;
    const beam: TagBeamEvent = { id, ...fx.tagBeam };
    activeTagBeams = [...activeTagBeams.slice(-1), beam];
    tagBeamTimers.set(
      id,
      setTimeout(() => {
        tagBeamTimers.delete(id);
        activeTagBeams = activeTagBeams.filter(b => b.id !== id);
        notifyTagBeams();
      }, TAG_BEAM_MS),
    );
    notifyTagBeams();

    const fireTagLock = () => {
      const lid = nextId++;
      activeTagFx = { id: lid, kind: 'lock' };
      if (tagFxTimer) clearTimeout(tagFxTimer);
      tagFxTimer = setTimeout(() => {
        if (activeTagFx?.id === lid) {
          activeTagFx = null;
          tagFxTimer = null;
          notifyTagFx();
        }
      }, TAG_PILL_LOCK_MS);
      notifyTagFx();
    };
    if (tagFxDelayTimer) clearTimeout(tagFxDelayTimer);
    if (canAnimate) {
      tagFxDelayTimer = setTimeout(() => {
        tagFxDelayTimer = null;
        fireTagLock();
      }, 260);
    } else {
      fireTagLock();
    }
  } else if (fx.tagCleared) {
    if (tagFxDelayTimer) {
      clearTimeout(tagFxDelayTimer);
      tagFxDelayTimer = null;
    }
    const cid = nextId++;
    activeTagFx = { id: cid, kind: 'clear' };
    if (tagFxTimer) clearTimeout(tagFxTimer);
    tagFxTimer = setTimeout(() => {
      if (activeTagFx?.id === cid) {
        activeTagFx = null;
        tagFxTimer = null;
        notifyTagFx();
      }
    }, TAG_PILL_CLEAR_MS);
    notifyTagFx();
  }

  if (fx.tokenHops.length > 0) {
    const added: TokenHopEvent[] = [];
    for (const hop of fx.tokenHops.slice(0, 4)) {
      const id = nextId++;
      added.push({ id, ...hop });
      tokenHopTimers.set(
        id,
        setTimeout(() => {
          tokenHopTimers.delete(id);
          activeTokenHops = activeTokenHops.filter(h => h.id !== id);
          notifyTokenHops();
        }, TOKEN_HOP_MS),
      );

      if (hop.kind === 'badpub') {
        const fireBadPubRing = () => {
          const rid = nextId++;
          badPubPulseId = rid;
          if (badPubPulseTimer) clearTimeout(badPubPulseTimer);
          badPubPulseTimer = setTimeout(() => {
            if (badPubPulseId === rid) {
              badPubPulseId = 0;
              badPubPulseTimer = null;
              notifyBadPubPulse();
            }
          }, BADPUB_RING_MS);
          notifyBadPubPulse();
        };
        if (badPubPulseDelayTimer) clearTimeout(badPubPulseDelayTimer);
        if (canAnimate) {
          badPubPulseDelayTimer = setTimeout(() => {
            badPubPulseDelayTimer = null;
            fireBadPubRing();
          }, 480);
        } else {
          fireBadPubRing();
        }
      }
    }
    activeTokenHops = [...activeTokenHops, ...added].slice(-6);
    notifyTokenHops();
  }

  if (fx.virusPurged) {
    const id = nextId++;
    activeVirusPurge = { id };
    if (virusPurgeTimer) clearTimeout(virusPurgeTimer);
    virusPurgeTimer = setTimeout(() => {
      if (activeVirusPurge?.id === id) {
        activeVirusPurge = null;
        virusPurgeTimer = null;
        notifyVirusPurge();
      }
    }, VIRUS_PURGE_MS);
    notifyVirusPurge();
  }

  for (const side of fx.clickPulses) {
    const id = nextId++;
    clickPulseMap.set(side, id);
    const oldT = clickPulseTimers.get(side);
    if (oldT) clearTimeout(oldT);
    clickPulseTimers.set(
      side,
      setTimeout(() => {
        if (clickPulseMap.get(side) === id) {
          clickPulseMap.delete(side);
          clickPulseTimers.delete(side);
          notifyClickPulse(side);
        }
      }, CLICK_HALO_MS),
    );
    notifyClickPulse(side);
  }

  if (fx.mulligan) {
    const id = nextId++;
    const mul: MulliganFxEvent = { id, ...fx.mulligan };
    activeMulligan = mul;
    if (mulliganTimer) clearTimeout(mulliganTimer);
    if (mulliganRiffleTimer) clearTimeout(mulliganRiffleTimer);
    mulliganTimer = setTimeout(() => {
      if (activeMulligan?.id === id) {
        activeMulligan = null;
        mulliganTimer = null;
        notifyMulligan();
      }
    }, MULLIGAN_FX_MS);
    notifyMulligan();

    if (canAnimate) {
      mulliganRiffleTimer = setTimeout(() => {
        mulliganRiffleTimer = null;
        triggerDeckShuffle(mul.side);
      }, 360);
      mul.newHandCardIds.forEach((cardId, idx) => {
        const handoffMs = 970 + idx * 65;
        incomingCards.set(cardId, id);
        const oldInTimer = incomingTimers.get(cardId);
        if (oldInTimer) clearTimeout(oldInTimer);
        incomingTimers.set(
          cardId,
          setTimeout(() => {
            if (incomingCards.get(cardId) === id) {
              incomingCards.delete(cardId);
              incomingTimers.delete(cardId);
              notifyIncomingCard(cardId);
            }
          }, handoffMs),
        );
        notifyIncomingCard(cardId);
      });
    }
  }

  if (fx.collapsedRemotes.length > 0) {
    const added: RemoteCollapseEvent[] = [];
    for (const serverId of fx.collapsedRemotes) {
      const id = nextId++;
      added.push({ id, serverId });
      remoteCollapseTimers.set(
        id,
        setTimeout(() => {
          remoteCollapseTimers.delete(id);
          activeRemoteCollapses = activeRemoteCollapses.filter(r => r.id !== id);
          notifyRemoteCollapses();
        }, REMOTE_COLLAPSE_MS),
      );
    }
    activeRemoteCollapses = [...activeRemoteCollapses, ...added].slice(-4);
    notifyRemoteCollapses();
  }

  for (const side of fx.shuffledDecks) {
    triggerDeckShuffle(side);
  }

  return fx;
}

/** Clear all active table FX and pending timers (e.g., on viewer switch, handoff, or unmount). */
export function clearTableFx(): void {
  const dirtySlots = Array.from(statCallouts.keys());
  for (const t of statTimers.values()) clearTimeout(t);
  for (const t of statDelayTimers.values()) clearTimeout(t);
  statTimers.clear();
  statDelayTimers.clear();
  statCallouts.clear();
  for (const slot of dirtySlots) notifySlot(slot);

  const dirtyCards = Array.from(lastActedMap.keys());
  for (const t of lastActedTimers.values()) clearTimeout(t);
  lastActedTimers.clear();
  lastActedMap.clear();
  for (const cardId of dirtyCards) notifyCard(cardId);

  for (const t of subToastTimers.values()) clearTimeout(t);
  subToastTimers.clear();
  if (subToasts.length > 0) {
    subToasts = [];
    notifySubToasts();
  }

  if (redirectTimer) {
    clearTimeout(redirectTimer);
    redirectTimer = null;
  }
  if (activeRedirect) {
    activeRedirect = null;
    notifyRedirect();
  }

  if (runInitiatedTimer) {
    clearTimeout(runInitiatedTimer);
    runInitiatedTimer = null;
  }
  if (activeRunInitiated) {
    activeRunInitiated = null;
    notifyRunInitiated();
  }

  if (runEndedTimer) {
    clearTimeout(runEndedTimer);
    runEndedTimer = null;
  }
  if (activeRunEnded) {
    activeRunEnded = null;
    notifyRunEnded();
  }

  if (runConduitClearTimer) {
    clearTimeout(runConduitClearTimer);
    runConduitClearTimer = null;
  }
  if (runConduit) {
    runConduit = null;
    notifyRunConduit();
  }

  if (conduitPlugTimer) {
    clearTimeout(conduitPlugTimer);
    conduitPlugTimer = null;
  }
  if (conduitPlugging) {
    conduitPlugging = false;
    notifyConduitPlug();
  }

  const dirtyBoosts = Array.from(boostedBreakers.keys());
  for (const t of boostedTimers.values()) clearTimeout(t);
  boostedTimers.clear();
  boostedBreakers.clear();
  for (const id of dirtyBoosts) notifyBoosted(id);

  const dirtyBroken = Array.from(brokenIceMap.keys());
  for (const t of brokenIceTimers.values()) clearTimeout(t);
  brokenIceTimers.clear();
  brokenIceMap.clear();
  for (const id of dirtyBroken) notifyBrokenIce(id);

  for (const t of cardFlightTimers.values()) clearTimeout(t);
  cardFlightTimers.clear();
  if (activeCardFlights.length > 0) {
    activeCardFlights = [];
    notifyCardFlights();
  }

  const dirtyIncoming = Array.from(incomingCards.keys());
  for (const t of incomingTimers.values()) clearTimeout(t);
  incomingTimers.clear();
  incomingCards.clear();
  for (const id of dirtyIncoming) notifyIncomingCard(id);

  for (const t of damageBoltTimers.values()) clearTimeout(t);
  damageBoltTimers.clear();
  if (activeDamageBolts.length > 0) {
    activeDamageBolts = [];
    notifyDamageBolts();
  }

  for (const t of creditStreamTimers.values()) clearTimeout(t);
  creditStreamTimers.clear();
  if (activeCreditStreams.length > 0) {
    activeCreditStreams = [];
    notifyCreditStreams();
  }

  const dirtyCreditPulses = Array.from(creditPulses.keys());
  for (const t of creditPulseTimers.values()) clearTimeout(t);
  for (const t of creditPulseDelayTimers.values()) clearTimeout(t);
  creditPulseTimers.clear();
  creditPulseDelayTimers.clear();
  creditPulses.clear();
  for (const side of dirtyCreditPulses) notifyCreditPulse(side);

  for (const t of tagBeamTimers.values()) clearTimeout(t);
  tagBeamTimers.clear();
  if (activeTagBeams.length > 0) {
    activeTagBeams = [];
    notifyTagBeams();
  }

  if (tagFxTimer) {
    clearTimeout(tagFxTimer);
    tagFxTimer = null;
  }
  if (tagFxDelayTimer) {
    clearTimeout(tagFxDelayTimer);
    tagFxDelayTimer = null;
  }
  if (activeTagFx) {
    activeTagFx = null;
    notifyTagFx();
  }

  for (const t of tokenHopTimers.values()) clearTimeout(t);
  tokenHopTimers.clear();
  if (activeTokenHops.length > 0) {
    activeTokenHops = [];
    notifyTokenHops();
  }

  if (badPubPulseTimer) {
    clearTimeout(badPubPulseTimer);
    badPubPulseTimer = null;
  }
  if (badPubPulseDelayTimer) {
    clearTimeout(badPubPulseDelayTimer);
    badPubPulseDelayTimer = null;
  }
  if (badPubPulseId !== 0) {
    badPubPulseId = 0;
    notifyBadPubPulse();
  }

  if (virusPurgeTimer) {
    clearTimeout(virusPurgeTimer);
    virusPurgeTimer = null;
  }
  if (activeVirusPurge) {
    activeVirusPurge = null;
    notifyVirusPurge();
  }

  const dirtyClicks = Array.from(clickPulseMap.keys());
  for (const t of clickPulseTimers.values()) clearTimeout(t);
  clickPulseTimers.clear();
  clickPulseMap.clear();
  for (const side of dirtyClicks) notifyClickPulse(side);

  if (mulliganTimer) {
    clearTimeout(mulliganTimer);
    mulliganTimer = null;
  }
  if (mulliganRiffleTimer) {
    clearTimeout(mulliganRiffleTimer);
    mulliganRiffleTimer = null;
  }
  if (activeMulligan) {
    activeMulligan = null;
    notifyMulligan();
  }

  for (const t of remoteCollapseTimers.values()) clearTimeout(t);
  remoteCollapseTimers.clear();
  if (activeRemoteCollapses.length > 0) {
    activeRemoteCollapses = [];
    notifyRemoteCollapses();
  }

  const dirtyShuffles = Array.from(deckShuffles.keys());
  for (const t of deckShuffleTimers.values()) clearTimeout(t);
  deckShuffleTimers.clear();
  deckShuffles.clear();
  for (const side of dirtyShuffles) notifyDeckShuffle(side);
}

export function useStatCallout(slot: StatCalloutSlot): StatCallout | null {
  const getSnapshot = () => statCallouts.get(slot) ?? null;
  return useSyncExternalStore(
    cb => {
      let set = statListeners.get(slot);
      if (!set) {
        set = new Set();
        statListeners.set(slot, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) statListeners.delete(slot);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useLastActed(cardId: string | null): LastActedEntry | null {
  const getSnapshot = () => (cardId ? lastActedMap.get(cardId) ?? null : null);
  return useSyncExternalStore(
    cb => {
      if (!cardId) return () => {};
      let set = lastActedListeners.get(cardId);
      if (!set) {
        set = new Set();
        lastActedListeners.set(cardId, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) lastActedListeners.delete(cardId);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useSubroutineToasts(): readonly SubroutineToast[] {
  const getSnapshot = () => subToasts;
  return useSyncExternalStore(
    cb => {
      subToastListeners.add(cb);
      return () => {
        subToastListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useRunRedirect(): RunRedirectEvent | null {
  const getSnapshot = () => activeRedirect;
  return useSyncExternalStore(
    cb => {
      redirectListeners.add(cb);
      return () => {
        redirectListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useRunInitiated(): RunInitiatedEvent | null {
  const getSnapshot = () => activeRunInitiated;
  return useSyncExternalStore(
    cb => {
      runInitiatedListeners.add(cb);
      return () => {
        runInitiatedListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useRunEnded(): RunEndedEvent | null {
  const getSnapshot = () => activeRunEnded;
  return useSyncExternalStore(
    cb => {
      runEndedListeners.add(cb);
      return () => {
        runEndedListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useRunConduitState(): RunConduitState | null {
  const getSnapshot = () => runConduit;
  return useSyncExternalStore(
    cb => {
      runConduitListeners.add(cb);
      return () => {
        runConduitListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useConduitPlugging(): boolean {
  const getSnapshot = () => conduitPlugging;
  return useSyncExternalStore(
    cb => {
      conduitPlugListeners.add(cb);
      return () => {
        conduitPlugListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useBreakerBoosted(cardId: string | null): number {
  const getSnapshot = () => (cardId ? boostedBreakers.get(cardId) ?? 0 : 0);
  return useSyncExternalStore(
    cb => {
      if (!cardId) return () => {};
      let set = boostedListeners.get(cardId);
      if (!set) {
        set = new Set();
        boostedListeners.set(cardId, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) boostedListeners.delete(cardId);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useIceBroken(iceId: string | null): BrokenSubsEvent | null {
  const getSnapshot = () => (iceId ? brokenIceMap.get(iceId) ?? null : null);
  return useSyncExternalStore(
    cb => {
      if (!iceId) return () => {};
      let set = brokenIceListeners.get(iceId);
      if (!set) {
        set = new Set();
        brokenIceListeners.set(iceId, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) brokenIceListeners.delete(iceId);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useCardFlights(): readonly CardFlightEvent[] {
  const getSnapshot = () => activeCardFlights;
  return useSyncExternalStore(
    cb => {
      cardFlightListeners.add(cb);
      return () => {
        cardFlightListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useIncomingCard(cardId: string | null): boolean {
  const getSnapshot = () => (cardId ? incomingCards.has(cardId) : false);
  return useSyncExternalStore(
    cb => {
      if (!cardId) return () => {};
      let set = incomingListeners.get(cardId);
      if (!set) {
        set = new Set();
        incomingListeners.set(cardId, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) incomingListeners.delete(cardId);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useDamageBolts(): readonly DamageBoltEvent[] {
  const getSnapshot = () => activeDamageBolts;
  return useSyncExternalStore(
    cb => {
      damageBoltListeners.add(cb);
      return () => {
        damageBoltListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useCreditStreams(): readonly CreditStreamEvent[] {
  const getSnapshot = () => activeCreditStreams;
  return useSyncExternalStore(
    cb => {
      creditStreamListeners.add(cb);
      return () => {
        creditStreamListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useCreditPulse(side: SideCode): number {
  const getSnapshot = () => creditPulses.get(side) ?? 0;
  return useSyncExternalStore(
    cb => {
      let set = creditPulseListeners.get(side);
      if (!set) {
        set = new Set();
        creditPulseListeners.set(side, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) creditPulseListeners.delete(side);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useTagBeams(): readonly TagBeamEvent[] {
  const getSnapshot = () => activeTagBeams;
  return useSyncExternalStore(
    cb => {
      tagBeamListeners.add(cb);
      return () => {
        tagBeamListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useTagFx(): TagPillFx | null {
  const getSnapshot = () => activeTagFx;
  return useSyncExternalStore(
    cb => {
      tagFxListeners.add(cb);
      return () => {
        tagFxListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useTokenHops(): readonly TokenHopEvent[] {
  const getSnapshot = () => activeTokenHops;
  return useSyncExternalStore(
    cb => {
      tokenHopListeners.add(cb);
      return () => {
        tokenHopListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useBadPubPulse(): number {
  const getSnapshot = () => badPubPulseId;
  return useSyncExternalStore(
    cb => {
      badPubPulseListeners.add(cb);
      return () => {
        badPubPulseListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useVirusPurge(): VirusPurgeEvent | null {
  const getSnapshot = () => activeVirusPurge;
  return useSyncExternalStore(
    cb => {
      virusPurgeListeners.add(cb);
      return () => {
        virusPurgeListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useClickPulse(side: SideCode): number {
  const getSnapshot = () => clickPulseMap.get(side) ?? 0;
  return useSyncExternalStore(
    cb => {
      let set = clickPulseListeners.get(side);
      if (!set) {
        set = new Set();
        clickPulseListeners.set(side, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) clickPulseListeners.delete(side);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useMulliganFx(): MulliganFxEvent | null {
  const getSnapshot = () => activeMulligan;
  return useSyncExternalStore(
    cb => {
      mulliganListeners.add(cb);
      return () => {
        mulliganListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useRemoteCollapses(): readonly RemoteCollapseEvent[] {
  const getSnapshot = () => activeRemoteCollapses;
  return useSyncExternalStore(
    cb => {
      remoteCollapseListeners.add(cb);
      return () => {
        remoteCollapseListeners.delete(cb);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}

export function useDeckShuffle(side: SideCode | null): DeckShuffleEvent | null {
  const getSnapshot = () => (side ? deckShuffles.get(side) ?? null : null);
  return useSyncExternalStore(
    cb => {
      if (!side) return () => {};
      let set = deckShuffleListeners.get(side);
      if (!set) {
        set = new Set();
        deckShuffleListeners.set(side, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) deckShuffleListeners.delete(side);
      };
    },
    getSnapshot,
    getSnapshot,
  );
}
