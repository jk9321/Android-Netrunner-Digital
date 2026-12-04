import { useSyncExternalStore } from 'react';
import type { CardInstance, GameState, SideCode } from '../core';
import { cardDef, encounteredIce, iceSubroutines, isHidden } from '../core';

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

export interface DetectedTableFx {
  callouts: Omit<StatCallout, 'id'>[];
  subroutineToast: Omit<SubroutineToast, 'id'> | null;
  lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[];
  redirect: Omit<RunRedirectEvent, 'id'> | null;
}

export const STAT_CALLOUT_MS = 1250;
export const SCORE_CALLOUT_MS = 1500;
export const LAST_ACTED_MS = 1350;
export const SUBROUTINE_TOAST_MS = 1900;
export const RUN_REDIRECT_MS = 1400;

function formatServerShort(state: GameState, serverId: string): string {
  const name = state.corp.servers[serverId]?.name;
  if (name) return name.replace(/^Remote Server\b/, 'Remote');
  if (serverId === 'hq') return 'HQ';
  if (serverId === 'rd') return 'R&D';
  if (serverId === 'archives') return 'Archives';
  return serverId;
}

function installedCorpMap(state: GameState): Map<string, CardInstance> {
  const map = new Map<string, CardInstance>();
  for (const server of Object.values(state.corp.servers)) {
    for (const c of server.root) map.set(c.instanceId, c);
    for (const c of server.ice) map.set(c.instanceId, c);
  }
  return map;
}

function installedRunnerMap(state: GameState): Map<string, CardInstance> {
  const map = new Map<string, CardInstance>();
  for (const c of state.runner.rig.programs) map.set(c.instanceId, c);
  for (const c of state.runner.rig.hardware) map.set(c.instanceId, c);
  for (const c of state.runner.rig.resources) map.set(c.instanceId, c);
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
  if (!isSetup) {
    const corpCredDelta = next.corp.credits - prev.corp.credits;
    if (corpCredDelta !== 0) {
      callouts.push({
        slot: 'corp-credits',
        label: `${corpCredDelta > 0 ? '+' : '−'}${Math.abs(corpCredDelta)}₡`,
        tone: corpCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'corp',
      });
    }
    const runnerCredDelta = next.runner.credits - prev.runner.credits;
    if (runnerCredDelta !== 0) {
      callouts.push({
        slot: 'runner-credits',
        label: `${runnerCredDelta > 0 ? '+' : '−'}${Math.abs(runnerCredDelta)}₡`,
        tone: runnerCredDelta > 0 ? 'credit-up' : 'credit-down',
        side: 'runner',
      });
    }

    const corpHandDelta = next.corp.hq.length - prev.corp.hq.length;
    const corpRdDelta = prev.corp.rd.length - next.corp.rd.length;
    if (corpHandDelta > 0 && corpRdDelta > 0) {
      const playedOp = next.corp.archives.faceUp.length === prev.corp.archives.faceUp.length + 1 && corpRdDelta === corpHandDelta + 1;
      const drawn = playedOp ? corpRdDelta : Math.min(corpHandDelta, corpRdDelta);
      callouts.push({
        slot: 'corp-hand',
        label: `+${drawn} Card${drawn === 1 ? '' : 's'}`,
        tone: 'draw',
        side: 'corp',
      });
    }

    const runnerStackDelta = prev.runner.stack.length - next.runner.stack.length;
    if (!runnerHandClaimed && gripDelta > 0 && runnerStackDelta > 0) {
      const playedEvent = next.runner.heap.length === prev.runner.heap.length + 1 && runnerStackDelta === gripDelta + 1;
      const drawn = playedEvent ? runnerStackDelta : Math.min(gripDelta, runnerStackDelta);
      callouts.push({
        slot: 'runner-hand',
        label: `+${drawn} Card${drawn === 1 ? '' : 's'}`,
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
  const lastActed: { cardId: string; side: SideCode; label: LastActedLabel }[] = [];
  if (opponentSide === 'corp') {
    const prevCards = installedCorpMap(prev);
    const nextCards = installedCorpMap(next);
    for (const [id, card] of nextCards) {
      const before = prevCards.get(id);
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
    const prevCards = installedRunnerMap(prev);
    const nextCards = installedRunnerMap(next);
    for (const [id, card] of nextCards) {
      const before = prevCards.get(id);
      if (!before) {
        lastActed.push({ cardId: id, side: 'runner', label: 'Installed' });
      } else if (countersSignature(card) !== countersSignature(before)) {
        lastActed.push({ cardId: id, side: 'runner', label: 'Activated' });
      }
    }
  }

  // 7. Cross-server Run Redirect (e.g., Maintenance Access, Baker)
  let redirect: Omit<RunRedirectEvent, 'id'> | null = null;
  if (prev.activeRun && next.activeRun && prev.activeRun.server !== next.activeRun.server) {
    redirect = {
      fromServer: prev.activeRun.server,
      toServer: next.activeRun.server,
      toLabel: formatServerShort(next, next.activeRun.server),
    };
  }

  return { callouts, subroutineToast, lastActed, redirect };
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
