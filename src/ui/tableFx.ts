import { useSyncExternalStore } from 'react';
import type { CardInstance, GameState, SideCode } from '../core';
import { cardDef, encounteredIce, getCardDefinition, iceSubroutines, isHidden } from '../core';

/** Anchor slots for board-matched Slim HUD Tags on SideStrip, HandRow, and ScoreBoard. */
export type StatCalloutSlot =
  | 'corp-credits'
  | 'runner-credits'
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
  | `server:${string}`;

export type CardFlightKind = 'draw' | 'install' | 'trash' | 'play';

export interface CardFlightEvent {
  id: number;
  kind: CardFlightKind;
  side: SideCode;
  from: CardFlightAnchor;
  to: CardFlightAnchor;
  /** Public card code when the viewer may see the face; null renders the official card back. */
  cardCode: string | null;
  title?: string;
  badge?: string;
  /** Optional small stagger delay (ms) when multiple cards fly on the same action. */
  delayMs?: number;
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
}

export const STAT_CALLOUT_MS = 1250;
export const SCORE_CALLOUT_MS = 1500;
export const LAST_ACTED_MS = 1350;
export const SUBROUTINE_TOAST_MS = 1900;
export const RUN_REDIRECT_MS = 1400;
export const RUN_INITIATED_MS = 480;
export const RUN_ENDED_MS = 380;
export const BREAKER_BOOST_MS = 440;
export const ICE_BROKEN_MS = 420;
export const CARD_FLIGHT_MS: Record<CardFlightKind, number> = {
  draw: 340,
  install: 340,
  trash: 400,
  play: 800,
};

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
  const seenLog = new Set(prev.log.map(e => e.id));
  const newLogs = next.log.filter(e => !seenLog.has(e.id));
  const hadDamage = newLogs.some(e => e.event === 'damage');
  const isSetup = prev.turnNumber === 0 || next.turnNumber === 0;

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

  // 4. Credits & Draws (suppressed on Turn 0 setup/mulligan)
  let corpDrawnCount = 0;
  let runnerDrawnCount = 0;
  if (!isSetup) {
    const corpCredDelta = next.corp.credits - prev.corp.credits;
    if (corpCredDelta !== 0) {
      callouts.push({
        slot: 'corp-credits',
        label: `${corpCredDelta > 0 ? '+' : '−'}${Math.abs(corpCredDelta)}`,
        tone: corpCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'corp',
      });
    }
    const runnerCredDelta = next.runner.credits - prev.runner.credits;
    if (runnerCredDelta !== 0) {
      callouts.push({
        slot: 'runner-credits',
        label: `${runnerCredDelta > 0 ? '+' : '−'}${Math.abs(runnerCredDelta)}`,
        tone: runnerCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'runner',
      });
    }

    const corpHandDelta = next.corp.hq.length - prev.corp.hq.length;
    const corpRdDelta = prev.corp.rd.length - next.corp.rd.length;
    if (corpHandDelta > 0 && corpRdDelta > 0) {
      const playedOp = next.corp.archives.faceUp.length === prev.corp.archives.faceUp.length + 1 && corpRdDelta === corpHandDelta + 1;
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
      const playedEvent = next.runner.heap.length === prev.runner.heap.length + 1 && runnerStackDelta === gripDelta + 1;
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

  // 6. Opponent "Last Acted" card highlights (strictly viewer-safe: public fields only)
  const prevCorpCards = installedCorpMap(prev);
  const nextCorpCards = installedCorpMap(next);
  const prevRunnerCards = installedRunnerMap(prev);
  const nextRunnerCards = installedRunnerMap(next);

  const lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[] = [];
  if (opponentSide === 'corp') {
    for (const [id, { card }] of nextCorpCards) {
      const before = prevCorpCards.get(id)?.card;
      if (!before) {
        lastActed.push({ cardId: id, side: 'corp', label: 'Installed' });
      } else if (!before.isRezzed && card.isRezzed) {
        lastActed.push({ cardId: id, side: 'corp', label: 'Rezzed' });
      } else if (card.advancementCounters > before.advancementCounters) {
        lastActed.push({ cardId: id, side: 'corp', label: 'Advanced' });
      } else if (card.isRezzed && countersSignature(card) !== countersSignature(before)) {
        lastActed.push({ cardId: id, side: 'corp', label: 'Activated' });
      }
    }
  } else if (opponentSide === 'runner') {
    for (const [id, { card }] of nextRunnerCards) {
      const before = prevRunnerCards.get(id)?.card;
      if (!before) {
        lastActed.push({ cardId: id, side: 'runner', label: 'Installed' });
      } else if (countersSignature(card) !== countersSignature(before)) {
        lastActed.push({ cardId: id, side: 'runner', label: 'Activated' });
      }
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

  // 9. Tabletop Card Flights (Draw, Install, Trash/Discard, Played Operation/Event — suppressed on Turn 0)
  if (!isSetup) {
    const playedIds = new Set<string>();
    const setAsideIds = new Set((prev.setAside ?? []).map(c => c.instanceId));

    // 9a. Played Operation / Event (Hand -> Center Resolve Spotlight -> Archives/Heap)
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
          cardFlights.push({
            kind: 'play',
            side: 'corp',
            from: 'hand-corp',
            to: 'pile-archives',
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
          cardFlights.push({
            kind: 'play',
            side: 'runner',
            from: 'hand-runner',
            to: 'pile-heap',
            cardCode: def.code,
            title: def.title,
          });
          break;
        }
      }
    }

    // 9b. Draw Flights (R&D -> HQ, Stack -> Grip)
    const corpDrawCapped = Math.min(corpDrawnCount, 3);
    for (let i = 0; i < corpDrawCapped; i++) {
      cardFlights.push({
        kind: 'draw',
        side: 'corp',
        from: 'pile-rd',
        to: 'hand-corp',
        cardCode: null,
        delayMs: i * 55,
      });
    }
    const runnerDrawCapped = Math.min(runnerDrawnCount, 3);
    for (let i = 0; i < runnerDrawCapped; i++) {
      cardFlights.push({
        kind: 'draw',
        side: 'runner',
        from: 'pile-stack',
        to: 'hand-runner',
        cardCode: null,
        delayMs: i * 55,
      });
    }

    // 9c. Install Flights (Hand -> Server / Rig)
    for (const [id, { card, serverId }] of nextCorpCards) {
      if (!prevCorpCards.has(id)) {
        const visibleFace = !isHidden(card) && (card.isRezzed || card.faceUp);
        cardFlights.push({
          kind: 'install',
          side: 'corp',
          from: 'hand-corp',
          to: `server:${serverId}`,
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
          to: `rig-${bucket}`,
          cardCode: isHidden(card) ? null : card.cardCode,
        });
      }
    }

    // 9d. Trash & Discard Flights (Server/Rig/Hand -> Archives/Heap)
    const scoreIds = new Set([...next.corp.scoreArea, ...next.runner.scoreArea].map(c => c.instanceId));
    const nextArchFaceUpMap = new Map(next.corp.archives.faceUp.map(c => [c.instanceId, c]));
    let corpServerTrashes = 0;
    for (const [id, { serverId }] of prevCorpCards) {
      if (nextCorpCards.has(id) || scoreIds.has(id)) continue;
      corpServerTrashes += 1;
      const inFaceUp = nextArchFaceUpMap.get(id);
      cardFlights.push({
        kind: 'trash',
        side: 'corp',
        from: `server:${serverId}`,
        to: 'pile-archives',
        cardCode: inFaceUp && !isHidden(inFaceUp) ? inFaceUp.cardCode : null,
        badge: 'Trashed',
      });
    }

    // Corp HQ discard (hand shrunk + archives grew beyond server trashes and played ops)
    const prevArchTotal = prev.corp.archives.faceUp.length + prev.corp.archives.faceDown.length;
    const nextArchTotal = next.corp.archives.faceUp.length + next.corp.archives.faceDown.length;
    const hqShrink = prev.corp.hq.length - next.corp.hq.length;
    const archGain = nextArchTotal - prevArchTotal;
    const corpHandDiscards =
      hqShrink > 0 && archGain > corpServerTrashes + playedIds.size
        ? Math.min(2, hqShrink, archGain - corpServerTrashes - playedIds.size)
        : 0;
    for (let i = 0; i < corpHandDiscards; i++) {
      cardFlights.push({
        kind: 'trash',
        side: 'corp',
        from: 'hand-corp',
        to: 'pile-archives',
        cardCode: null,
        badge: 'Discard',
        delayMs: i * 60,
      });
    }

    // Runner Rig trashes
    const nextHeapMap = new Map(next.runner.heap.map(c => [c.instanceId, c]));
    const runnerRigTrashedIds = new Set<string>();
    for (const [id, { bucket }] of prevRunnerCards) {
      if (nextRunnerCards.has(id)) continue;
      const inHeap = nextHeapMap.get(id);
      if (inHeap) {
        runnerRigTrashedIds.add(id);
        cardFlights.push({
          kind: 'trash',
          side: 'runner',
          from: `rig-${bucket}`,
          to: 'pile-heap',
          cardCode: isHidden(inHeap) ? null : inHeap.cardCode,
          badge: 'Trashed',
        });
      }
    }

    // Runner Grip discards / damage into Heap
    const prevHeapOnlyIds = new Set(prev.runner.heap.map(c => c.instanceId));
    if (next.runner.grip.length < prev.runner.grip.length || hadDamage) {
      let runnerDiscards = 0;
      for (const c of next.runner.heap) {
        if (prevHeapOnlyIds.has(c.instanceId) || playedIds.has(c.instanceId) || runnerRigTrashedIds.has(c.instanceId)) continue;
        if (runnerDiscards >= 3) break;
        cardFlights.push({
          kind: 'trash',
          side: 'runner',
          from: 'hand-runner',
          to: 'pile-heap',
          cardCode: isHidden(c) ? null : c.cardCode,
          badge: hadDamage ? 'Damage' : 'Discard',
          delayMs: runnerDiscards * 60,
        });
        runnerDiscards += 1;
      }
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
  };
}

// ---------------------------------------------------------------------------
// Lightweight per-channel external store (useSyncExternalStore)
// ---------------------------------------------------------------------------

let nextId = 1;

const statCallouts = new Map<StatCalloutSlot, StatCallout>();
const statTimers = new Map<StatCalloutSlot, ReturnType<typeof setTimeout>>();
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

const boostedBreakers = new Map<string, number>();
const boostedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const boostedListeners = new Map<string, Set<() => void>>();

const brokenIceMap = new Map<string, BrokenSubsEvent>();
const brokenIceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const brokenIceListeners = new Map<string, Set<() => void>>();

let activeCardFlights: CardFlightEvent[] = [];
const cardFlightTimers = new Map<number, ReturnType<typeof setTimeout>>();
const cardFlightListeners = new Set<() => void>();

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

/** Commit detected table FX into the UI store; each channel manages its own expiry timers. */
export function emitTableFx(
  prev: GameState,
  next: GameState,
  opponentSide: SideCode | null = null,
): DetectedTableFx {
  const fx = detectTableFx(prev, next, opponentSide);

  for (const c of fx.callouts) {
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
    // Keep at most 3 concurrent subroutine toasts so rapid encounters never clutter the corner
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
  }

  if (fx.runEnded) {
    const id = nextId++;
    activeRunEnded = { id, ...fx.runEnded };
    if (runEndedTimer) clearTimeout(runEndedTimer);
    runEndedTimer = setTimeout(() => {
      if (activeRunEnded?.id === id) {
        activeRunEnded = null;
        runEndedTimer = null;
        notifyRunEnded();
      }
    }, RUN_ENDED_MS);
    notifyRunEnded();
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
      const ttl = CARD_FLIGHT_MS[flight.kind] + (flight.delayMs ?? 0);
      cardFlightTimers.set(
        id,
        setTimeout(() => {
          cardFlightTimers.delete(id);
          activeCardFlights = activeCardFlights.filter(f => f.id !== id);
          notifyCardFlights();
        }, ttl),
      );
    }
    activeCardFlights = [...activeCardFlights, ...added].slice(-8);
    notifyCardFlights();
  }

  return fx;
}

/** Clear all active table FX and pending timers (e.g., on viewer switch, handoff, or unmount). */
export function clearTableFx(): void {
  const dirtySlots = Array.from(statCallouts.keys());
  for (const t of statTimers.values()) clearTimeout(t);
  statTimers.clear();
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
