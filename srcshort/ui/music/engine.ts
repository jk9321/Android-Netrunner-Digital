import type { GameState } from '../../core/types/state';
import type { SideCode } from '../../core/types/card';
import { readStorage, writeStorage } from '../storage';
import { findTrackById, getTracksForSide } from './tracks';
import type { MusicTrack, StemBuses } from './types';

const ENABLED_STORAGE_KEY = 'netrunner.music';
const VOLUME_STORAGE_KEY = 'netrunner.music.volume';
const TRACK_STORAGE_PREFIX = 'netrunner.music.track.';
/** The sound effects setting (sound.ts), which also muted everything before music was added */
const SOUND_STORAGE_KEY = 'netrunner.sound';

let enabledCache = true;
let volumeCache = 0.6;

/**
 * Last known saved settings for the 25 ms scheduler, which must not read localStorage on every tick.
 * Every public getter reads storage and refreshes these; every setter writes them.
 */
let enabledKnown: boolean | null = null;
const trackPrefKnown: Partial<Record<SideCode, string>> = {};

export function musicEnabled(): boolean {
  const val = readStorage(ENABLED_STORAGE_KEY);
  let on: boolean;
  if (val !== null) on = val !== 'off';
  // Never chosen: players who muted sound before music existed stay muted
  else if (readStorage(SOUND_STORAGE_KEY) === 'off') on = false;
  else on = enabledCache;
  enabledKnown = on;
  return on;
}

/** The enabled setting without a storage read (read once, then kept current by the getter and setter). */
function knownMusicEnabled(): boolean {
  return enabledKnown ?? musicEnabled();
}

export function setMusicEnabled(on: boolean): void {
  enabledCache = on;
  enabledKnown = on;
  writeStorage(ENABLED_STORAGE_KEY, on ? 'on' : 'off');
  applyMuteState();
}

export function musicVolume(): number {
  const v = readStorage(VOLUME_STORAGE_KEY);
  return v !== null ? Math.max(0, Math.min(1, parseFloat(v))) : volumeCache;
}

export function setMusicVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, vol));
  volumeCache = clamped;
  writeStorage(VOLUME_STORAGE_KEY, clamped.toString());
  applyVolume();
}

/** Saved track preference for a side: 'auto' (shuffle pool) or a specific track id. */
export function musicTrackPreference(side: SideCode): string {
  const saved = readStorage(`${TRACK_STORAGE_PREFIX}${side}`);
  const match = !saved || saved === 'auto' ? undefined : findTrackById(saved);
  const pref = match && match.side === side ? match.id : 'auto';
  trackPrefKnown[side] = pref;
  return pref;
}

/** The track preference without a storage read (read once, then kept current by the getter and setters). */
function knownTrackPreference(side: SideCode): string {
  return trackPrefKnown[side] ?? musicTrackPreference(side);
}

export function setMusicTrackPreference(side: SideCode, trackId: string): void {
  const valid = trackId === 'auto' || getTracksForSide(side).some(t => t.id === trackId);
  const value = valid ? trackId : 'auto';
  writeStorage(`${TRACK_STORAGE_PREFIX}${side}`, value);
  trackPrefKnown[side] = value;

  if (side === currentSide) {
    clearPendingTransition(false);
  }
  const chosen = value === 'auto' ? pickRandomTrack(side, activeTracks[side].id) : (findTrackById(value) ?? getTracksForSide(side)[0]);
  activeTracks[side] = chosen;
  hasRolledInitialTrack[side] = true;
  if (side === currentSide && isPlaying) {
    queueTrackSwitch();
  }
  notifyMusicListeners();
}

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let buses: StemBuses | null = null;

let isPlaying = false;
let timerId: number | null = null;
let suspendTimerId: number | null = null;
let transitionUnlockTimerId: number | null = null;
let nextStepTime = 0;
let currentStep = 0; // 0 .. (activeTrack.bars.length * 16 - 1)
let pendingResetAtBarBoundary = false;
let pendingNextTrack: MusicTrack | null = null;
let transitionFromTrack: MusicTrack | null = null;

let currentSide: SideCode = 'runner';
let currentCorpScore = 0;
let currentRunnerScore = 0;
let isGameOver = false;

const activeTracks: Record<SideCode, MusicTrack> = {
  runner: getTracksForSide('runner')[0],
  corp: getTracksForSide('corp')[0],
};

const hasRolledInitialTrack: Record<SideCode, boolean> = {
  runner: false,
  corp: false,
};

export interface MusicTrackSnapshot {
  track: MusicTrack;
  isTransitioning: boolean;
}

const musicListeners = new Set<() => void>();
let snapshot: MusicTrackSnapshot = {
  track: activeTracks[currentSide],
  isTransitioning: false,
};

function notifyMusicListeners(): void {
  const track = transitionFromTrack ?? resolveTrackForSide(currentSide, false);
  const isTransitioning = pendingNextTrack !== null || transitionUnlockTimerId !== null;
  if (snapshot.track === track && snapshot.isTransitioning === isTransitioning) {
    return;
  }
  snapshot = { track, isTransitioning };
  for (const listener of musicListeners) {
    listener();
  }
}

export function subscribeMusicState(listener: () => void): () => void {
  musicListeners.add(listener);
  return () => {
    musicListeners.delete(listener);
  };
}

export function getMusicTrackSnapshot(): MusicTrackSnapshot {
  const track = transitionFromTrack ?? resolveTrackForSide(currentSide, false);
  const isTransitioning = pendingNextTrack !== null || transitionUnlockTimerId !== null;
  if (snapshot.track !== track || snapshot.isTransitioning !== isTransitioning) {
    snapshot = { track, isTransitioning };
  }
  return snapshot;
}

function clearPendingTransition(commitQueuedTrack: boolean): void {
  if (commitQueuedTrack && pendingNextTrack) {
    activeTracks[currentSide] = pendingNextTrack;
    currentStep = 0;
  }
  pendingNextTrack = null;
  transitionFromTrack = null;
  if (transitionUnlockTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(transitionUnlockTimerId);
  }
  transitionUnlockTimerId = null;
}

function pickRandomTrack(side: SideCode, excludeId?: string): MusicTrack {
  const pool = getTracksForSide(side);
  if (pool.length <= 1) return pool[0];
  const candidates = excludeId ? pool.filter(t => t.id !== excludeId) : pool;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function resolveTrackForSide(side: SideCode, rerollAuto = false, fromKnown = false): MusicTrack {
  const pref = fromKnown ? knownTrackPreference(side) : musicTrackPreference(side);
  if (pref !== 'auto') {
    return findTrackById(pref) ?? getTracksForSide(side)[0];
  }
  if (rerollAuto) {
    const exclude = hasRolledInitialTrack[side] ? activeTracks[side].id : undefined;
    activeTracks[side] = pickRandomTrack(side, exclude);
    hasRolledInitialTrack[side] = true;
  }
  return activeTracks[side];
}

export function currentTrack(side: SideCode = currentSide): MusicTrack {
  return resolveTrackForSide(side, false);
}

export function nextMusicTrack(side: SideCode = currentSide): MusicTrack {
  if (side === currentSide && (pendingNextTrack !== null || transitionUnlockTimerId !== null)) {
    return pendingNextTrack ?? activeTracks[side];
  }

  const pool = getTracksForSide(side);
  const idx = pool.findIndex(t => t.id === activeTracks[side].id);
  const next = pool[(idx + 1) % pool.length];
  hasRolledInitialTrack[side] = true;

  if (musicTrackPreference(side) !== 'auto') {
    writeStorage(`${TRACK_STORAGE_PREFIX}${side}`, next.id);
    trackPrefKnown[side] = next.id;
  }

  // When audio is actively running, let the current bar finish and start the next track on the downbeat
  if (side === currentSide && shouldRunAudio() && ctx && ctx.state === 'running' && timerId !== null) {
    pendingNextTrack = next;
    notifyMusicListeners();
    return next;
  }

  activeTracks[side] = next;
  if (side === currentSide) {
    clearPendingTransition(false);
    currentStep = 0;
    pendingResetAtBarBoundary = false;
    if (shouldRunAudio() && ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  }
  notifyMusicListeners();
  return next;
}

function queueTrackSwitch(): void {
  // Align switches cleanly onto bar 0 (on the next bar boundary if mid-bar)
  if (currentStep % 16 === 0) {
    currentStep = 0;
    pendingResetAtBarBoundary = false;
  } else {
    pendingResetAtBarBoundary = true;
  }
}

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();

      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(musicEnabled() ? musicVolume() : 0.0001, ctx.currentTime);
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-10, ctx.currentTime);
        limiter.knee.setValueAtTime(12, ctx.currentTime);
        limiter.ratio.setValueAtTime(6, ctx.currentTime);
        limiter.attack.setValueAtTime(0.005, ctx.currentTime);
        limiter.release.setValueAtTime(0.12, ctx.currentTime);
        masterGain.connect(limiter).connect(ctx.destination);
      } else {
        masterGain.connect(ctx.destination);
      }

      buses = {
        pad: ctx.createGain(),
        bass: ctx.createGain(),
        lead: ctx.createGain(),
        oppTick: ctx.createGain(),
        oppInfil: ctx.createGain(),
        oppAlarm: ctx.createGain(),
        climax: ctx.createGain(),
      };

      buses.pad.connect(masterGain);
      buses.bass.connect(masterGain);
      buses.lead.connect(masterGain);
      buses.oppTick.connect(masterGain);
      buses.oppInfil.connect(masterGain);
      buses.oppAlarm.connect(masterGain);
      buses.climax.connect(masterGain);

      updateLayerGains();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function isTabVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return !document.hidden;
}

/** True only when music should actively schedule and synthesize audio. */
function shouldRunAudio(): boolean {
  return isPlaying && !isGameOver && knownMusicEnabled() && isTabVisible();
}

function haltSchedulerAndSuspend(): void {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
  }
  if (pendingNextTrack !== null || transitionUnlockTimerId !== null) {
    clearPendingTransition(true);
    notifyMusicListeners();
  }
  if (ctx && masterGain) {
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(0.0001, now, 0.05);
    if (suspendTimerId !== null) {
      window.clearTimeout(suspendTimerId);
    }
    // Let the short fade finish, then suspend the native audio render thread so idle costs 0% CPU
    suspendTimerId = window.setTimeout(() => {
      suspendTimerId = null;
      if (!shouldRunAudio() && ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        void ctx.suspend();
      }
    }, 180);
  }
}

function syncAudioLifecycle(): void {
  if (!shouldRunAudio()) {
    haltSchedulerAndSuspend();
    return;
  }

  if (suspendTimerId !== null) {
    window.clearTimeout(suspendTimerId);
    suspendTimerId = null;
  }

  const ac = audio();
  if (!ac || !masterGain) return;

  const now = ac.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.setTargetAtTime(musicVolume(), now, 0.05);
  updateLayerGains();

  if (timerId === null) {
    nextStepTime = now + 0.05;
    timerId = window.setInterval(stepScheduler, 25);
  }
}

function applyMuteState(): void {
  syncAudioLifecycle();
}

function applyVolume(): void {
  if (!ctx || !masterGain || !shouldRunAudio()) return;
  const now = ctx.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.setTargetAtTime(musicVolume(), now, 0.05);
}

function handleVisibilityChange(): void {
  if (typeof document === 'undefined') return;
  syncAudioLifecycle();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', handleVisibilityChange);
}

export interface ActiveLayers {
  pad: boolean;
  bass: boolean;
  lead: boolean;
  oppTick: boolean;
  oppInfil: boolean;
  oppAlarm: boolean;
  climax: boolean;
}

/** Which stems unlock for the current (myScore, oppScore) pair. */
export function activeLayersForScores(myScore: number, oppScore: number): ActiveLayers {
  return {
    pad: true,
    bass: myScore >= 3,
    lead: myScore >= 5,
    oppTick: oppScore >= 2,
    oppInfil: oppScore >= 4,
    // At 5 points any standard 2-point agenda wins, so opponent alarm starts at 5
    oppAlarm: oppScore >= 5,
    // Kick fires only on your own match point (6+) or a tight 5-5+ endgame showdown
    climax: myScore >= 6 || (myScore >= 5 && oppScore >= 5),
  };
}

function setBusGain(bus: GainNode, target: number, now: number, timeConstant: number): void {
  bus.gain.cancelScheduledValues(now);
  bus.gain.setTargetAtTime(target, now, timeConstant);
}

function updateLayerGains(): void {
  if (!ctx || !buses) return;
  const now = ctx.currentTime;

  if (isGameOver) {
    setBusGain(buses.pad, 0.0001, now, 0.2);
    setBusGain(buses.bass, 0.0001, now, 0.2);
    setBusGain(buses.lead, 0.0001, now, 0.2);
    setBusGain(buses.oppTick, 0.0001, now, 0.2);
    setBusGain(buses.oppInfil, 0.0001, now, 0.2);
    setBusGain(buses.oppAlarm, 0.0001, now, 0.2);
    setBusGain(buses.climax, 0.0001, now, 0.2);
    return;
  }

  const myScore = currentSide === 'runner' ? currentRunnerScore : currentCorpScore;
  const oppScore = currentSide === 'runner' ? currentCorpScore : currentRunnerScore;
  const layers = activeLayersForScores(myScore, oppScore);

  // 1. My Home Stems
  setBusGain(buses.pad, 0.26, now, 0.4);
  setBusGain(buses.bass, layers.bass ? 0.40 : 0.0001, now, 0.4);
  setBusGain(buses.lead, layers.lead ? 0.32 : 0.0001, now, 0.4);

  // 2. Opponent Infiltration Stems (Carefully balanced so host stays dominant)
  setBusGain(buses.oppTick, layers.oppTick ? 0.16 : 0.0001, now, 0.4);
  setBusGain(buses.oppInfil, layers.oppInfil ? 0.18 : 0.0001, now, 0.4);
  setBusGain(buses.oppAlarm, layers.oppAlarm ? 0.24 : 0.0001, now, 0.3);

  // 3. Shared Overdrive Climax Kick
  setBusGain(buses.climax, layers.climax ? 0.36 : 0.0001, now, 0.3);
}

function stepScheduler(): void {
  if (!shouldRunAudio()) {
    haltSchedulerAndSuspend();
    return;
  }
  const ac = audio();
  if (!ac || !buses) return;

  if (nextStepTime < ac.currentTime - 0.25) {
    nextStepTime = ac.currentTime + 0.05;
  }

  while (nextStepTime < ac.currentTime + 0.12) {
    if (pendingNextTrack && currentStep % 16 === 0) {
      const previous = activeTracks[currentSide];
      activeTracks[currentSide] = pendingNextTrack;
      pendingNextTrack = null;
      currentStep = 0;
      pendingResetAtBarBoundary = false;

      const delayMs = Math.max(0, Math.round((nextStepTime - ac.currentTime) * 1000));
      if (delayMs > 10 && typeof window !== 'undefined') {
        transitionFromTrack = previous;
        if (transitionUnlockTimerId !== null) {
          window.clearTimeout(transitionUnlockTimerId);
        }
        transitionUnlockTimerId = window.setTimeout(() => {
          transitionUnlockTimerId = null;
          transitionFromTrack = null;
          notifyMusicListeners();
        }, delayMs);
      } else {
        transitionFromTrack = null;
        notifyMusicListeners();
      }
    } else if (pendingResetAtBarBoundary && currentStep % 16 === 0) {
      currentStep = 0;
      pendingResetAtBarBoundary = false;
    }

    const active = resolveTrackForSide(currentSide, false, true);
    const activeTotalSteps = active.bars.length * 16;
    const stepDuration = 60 / active.bpm / 4;
    const barDuration = (60 / active.bpm) * 4;
    const step = currentStep % activeTotalSteps;
    const barIndex = Math.floor(step / 16);
    const stepInBar = step % 16;

    active.scheduleStep({
      ac,
      step,
      barIndex,
      stepInBar,
      isSectionB: barIndex >= active.bars.length / 2,
      chord: active.bars[barIndex],
      time: nextStepTime,
      bpm: active.bpm,
      barDuration,
      stepDuration,
      buses,
    });

    nextStepTime += stepDuration;
    currentStep = (step + 1) % activeTotalSteps;
  }
}

export function startMusic(side: SideCode = 'runner'): void {
  currentSide = side;
  isGameOver = false;
  const wasPlaying = isPlaying;
  clearPendingTransition(false);
  resolveTrackForSide(side, !wasPlaying);
  isPlaying = true;
  if (!wasPlaying) {
    currentStep = 0;
    pendingResetAtBarBoundary = false;
  }
  notifyMusicListeners();
  // If muted or hidden, stays logically playing with 0 CPU until unmuted/visible
  syncAudioLifecycle();
}

export function stopMusic(): void {
  isPlaying = false;
  pendingResetAtBarBoundary = false;
  clearPendingTransition(false);
  haltSchedulerAndSuspend();
  notifyMusicListeners();
}

export function updateMusic(state: GameState, activeSide: SideCode | null): void {
  const newSide = activeSide ?? (state.activePlayer === 'corp' ? 'corp' : 'runner');
  const sideChanged = newSide !== currentSide;
  currentSide = newSide;
  currentCorpScore = state.corp.score;
  currentRunnerScore = state.runner.score;
  isGameOver = Boolean(state.winner);

  if (isPlaying) {
    if (sideChanged) {
      clearPendingTransition(false);
      currentStep = 0;
      pendingResetAtBarBoundary = false;
      notifyMusicListeners();
    }
    syncAudioLifecycle();
  } else if (!isGameOver) {
    startMusic(currentSide);
  }
}
