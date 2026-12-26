import { newSignals } from '../core';
import { GameState, LogEvent, SignalEntry } from '../core/types/state';
import { SideCode } from '../core/types/card';
import { readStorage, writeStorage } from './storage';

/**
 * Short synthesized sound effects (Web Audio, no audio files). Each action
 * plays the most important sound for what it changed, read from the game
 * state, typed engine signals, and log events (never from log wording).
 *
 * Hybrid Command Center sound design:
 * - Actor-based timbre split across the board (Corp Obsidian Glass vs Runner Rig)
 * - POV-based security alerts on Run Initiation and Server Breach when listening as Corp
 * - Shared Master Gain + soft DynamicsCompressor limiter for clean SFX volume control
 */

export type Sound =
  | 'win'
  | 'lose'
  | 'runner_win'
  | 'corp_win'
  | 'deckout'
  | 'concede'
  | 'score'
  | 'steal'
  | 'sabotage'
  | 'damage_core'
  | 'damage_meat'
  | 'damage_net'
  | 'damage'
  | 'tag'
  | 'bad_publicity'
  | 'purge'
  | 'corp_run_alert'
  | 'run'
  | 'run_redirect'
  | 'etr'
  | 'jack_out'
  | 'corp_breach_alert'
  | 'run_breach'
  | 'break_sub'
  | 'boost_strength'
  | 'rez'
  | 'access'
  | 'id_flip'
  | 'trash'
  | 'play_operation'
  | 'play_event'
  | 'corp_install'
  | 'install'
  | 'corp_advance'
  | 'charge_counter'
  | 'tag_clear'
  | 'shuffle'
  | 'credit'
  | 'draw'
  | 'turn_corp'
  | 'turn_runner'
  | 'corp_click'
  | 'click';

const loggedEvent = (event: LogEvent) => (prev: GameState, next: GameState) =>
  next.log.slice(prev.log.length).some(e => e.event === event);
const loggedEventBy = (event: LogEvent, side: SideCode) => (prev: GameState, next: GameState) =>
  next.log.slice(prev.log.length).some(e => e.event === event && e.player === side);
const handSize = (state: GameState) => state.corp.hq.length + state.runner.grip.length;
const archiveCount = (state: GameState) => state.corp.archives.faceUp.length + state.corp.archives.faceDown.length;

/** Returns the new advancement counter count (> 0) if a Corp installed card gained advancement counters, else 0. */
function advancedCounterLevel(prev: GameState, next: GameState): number {
  const prevCounts = new Map<string, number>();
  for (const server of Object.values(prev.corp.servers)) {
    for (const c of server.root) prevCounts.set(c.instanceId, c.advancementCounters);
    for (const c of server.ice) prevCounts.set(c.instanceId, c.advancementCounters);
  }
  let highest = 0;
  for (const server of Object.values(next.corp.servers)) {
    for (const c of server.root) {
      if (c.advancementCounters > (prevCounts.get(c.instanceId) ?? 0)) {
        highest = Math.max(highest, c.advancementCounters);
      }
    }
    for (const c of server.ice) {
      if (c.advancementCounters > (prevCounts.get(c.instanceId) ?? 0)) {
        highest = Math.max(highest, c.advancementCounters);
      }
    }
  }
  return highest;
}

/** Returns the new power counter total (> 0) if any installed card gained power counters, else 0. */
function powerCounterGainLevel(prev: GameState, next: GameState): number {
  const prevPower = new Map<string, number>();
  const collect = (state: GameState, out: Map<string, number>) => {
    out.set(state.corp.identity.instanceId, state.corp.identity.tokens?.power ?? 0);
    out.set(state.runner.identity.instanceId, state.runner.identity.tokens?.power ?? 0);
    for (const server of Object.values(state.corp.servers)) {
      for (const c of server.root) out.set(c.instanceId, c.tokens?.power ?? 0);
      for (const c of server.ice) out.set(c.instanceId, c.tokens?.power ?? 0);
    }
    for (const c of state.runner.rig.programs) out.set(c.instanceId, c.tokens?.power ?? 0);
    for (const c of state.runner.rig.hardware) out.set(c.instanceId, c.tokens?.power ?? 0);
    for (const c of state.runner.rig.resources) out.set(c.instanceId, c.tokens?.power ?? 0);
  };
  collect(prev, prevPower);

  const nextPower = new Map<string, number>();
  collect(next, nextPower);

  let highest = 0;
  for (const [id, val] of nextPower) {
    const before = prevPower.get(id);
    if (before !== undefined && val > before) {
      highest = Math.max(highest, val);
    }
  }
  return highest;
}

/** Number of ice subroutines newly broken in this step (> 0 if any). */
function brokenSubCount(prev: GameState, next: GameState): number {
  const prevEnc = prev.activeRun?.encounter;
  const nextEnc = next.activeRun?.encounter;
  if (!prevEnc || !nextEnc || prevEnc.iceId !== nextEnc.iceId) return 0;
  let count = 0;
  for (let i = 0; i < nextEnc.broken.length; i++) {
    if (!prevEnc.broken[i] && nextEnc.broken[i]) count += 1;
  }
  return count;
}

/** Highest new total boost level (> 0) on any icebreaker boosted during this step, else 0. */
function breakerBoostLevel(prev: GameState, next: GameState): number {
  const prevEnc = prev.activeRun?.encounter;
  const nextEnc = next.activeRun?.encounter;
  let highest = 0;

  if (nextEnc) {
    for (const [id, val] of Object.entries(nextEnc.boosts)) {
      const prevVal = prevEnc?.iceId === nextEnc.iceId ? (prevEnc.boosts[id] ?? 0) : 0;
      if (val > prevVal) {
        const total = val + (next.activeRun?.runBoosts?.[id] ?? 0);
        highest = Math.max(highest, total);
      }
    }
  }
  if (next.activeRun?.runBoosts) {
    for (const [id, val] of Object.entries(next.activeRun.runBoosts)) {
      const prevVal = prev.activeRun?.runBoosts?.[id] ?? 0;
      if (val > prevVal) {
        const total = val + (nextEnc?.boosts[id] ?? 0);
        highest = Math.max(highest, total);
      }
    }
  }
  return highest;
}

/** Worst damage type dealt this step (core > meat > net), or legacy 'damage' if log lacks a typed signal. */
function damageSoundFor(prev: GameState, next: GameState, signals: SignalEntry[]): 'damage_core' | 'damage_meat' | 'damage_net' | 'damage' | null {
  let worst: 'net' | 'meat' | 'core' | null = null;
  for (const sg of signals) {
    if (sg.type !== 'damage' || sg.amount <= 0) continue;
    if (sg.damageType === 'core') worst = 'core';
    else if (sg.damageType === 'meat' && worst !== 'core') worst = 'meat';
    else if (worst === null) worst = 'net';
  }
  if (worst === 'core') return 'damage_core';
  if (worst === 'meat') return 'damage_meat';
  if (worst === 'net') return 'damage_net';
  if (loggedEvent('damage')(prev, next)) return 'damage';
  return null;
}

function wasRunRedirected(prev: GameState, next: GameState, signals: SignalEntry[]): boolean {
  if (prev.activeRun && next.activeRun && prev.activeRun.server !== next.activeRun.server) return true;
  return signals.some(sg => sg.type === 'breach_replace' && sg.to !== 'none' && sg.to !== sg.from);
}

function wasServerBreached(prev: GameState, next: GameState): boolean {
  if (!prev.activeRun || prev.activeRun.accessOnly) return false;
  if (next.activeRun && !next.activeRun.accessOnly && !prev.activeRun.breached && next.activeRun.breached) {
    return true;
  }
  if (
    !next.activeRun &&
    !prev.activeRun.isSuccessful &&
    next.runsThisTurn.some((r, i) => r.successful && !prev.runsThisTurn[i]?.successful)
  ) {
    return true;
  }
  return false;
}

function wasIdentityFlipped(prev: GameState, next: GameState): boolean {
  return (
    Boolean(prev.corp.identity.flipped) !== Boolean(next.corp.identity.flipped) ||
    Boolean(prev.runner.identity.flipped) !== Boolean(next.runner.identity.flipped)
  );
}

function wasCardTrashed(prev: GameState, next: GameState, signals: SignalEntry[]): boolean {
  if (prev.turnNumber === 0) return false;
  // Overwriting during an install plays the install cue rather than trash
  if (loggedEvent('install')(prev, next)) return false;

  const archGrew = archiveCount(next) > archiveCount(prev);
  const heapGrew = next.runner.heap.length > prev.runner.heap.length;

  if (archGrew) {
    const nextCorpInstalled = new Set<string>();
    for (const server of Object.values(next.corp.servers)) {
      for (const c of server.root) nextCorpInstalled.add(c.instanceId);
      for (const c of server.ice) nextCorpInstalled.add(c.instanceId);
    }
    const nonTrashIds = new Set<string>([
      ...next.corp.scoreArea.map(c => c.instanceId),
      ...next.runner.scoreArea.map(c => c.instanceId),
      ...next.removedFromGame.map(c => c.instanceId),
      ...next.corp.hq.map(c => c.instanceId),
      ...next.corp.rd.map(c => c.instanceId),
    ]);
    for (const server of Object.values(prev.corp.servers)) {
      for (const c of [...server.root, ...server.ice]) {
        if (!nextCorpInstalled.has(c.instanceId) && !nonTrashIds.has(c.instanceId)) return true;
      }
    }
    // Runner trashed an accessed card from HQ/R&D during a run (exclude played operations/events)
    if (prev.activeRun && !signals.some(sg => sg.type === 'play')) return true;
  }

  if (heapGrew) {
    const nextRigIds = new Set<string>([
      ...next.runner.rig.programs.map(c => c.instanceId),
      ...next.runner.rig.hardware.map(c => c.instanceId),
      ...next.runner.rig.resources.map(c => c.instanceId),
    ]);
    const nonTrashIds = new Set<string>([
      ...next.removedFromGame.map(c => c.instanceId),
      ...next.runner.grip.map(c => c.instanceId),
      ...next.runner.stack.map(c => c.instanceId),
    ]);
    for (const c of [...prev.runner.rig.programs, ...prev.runner.rig.hardware, ...prev.runner.rig.resources]) {
      if (!nextRigIds.has(c.instanceId) && !nonTrashIds.has(c.instanceId)) return true;
    }
  }

  return false;
}

function turnStartedSide(prev: GameState, next: GameState): SideCode | null {
  if (
    (prev.turnStep?.kind !== 'corp_turn_start' && next.turnStep?.kind === 'corp_turn_start') ||
    (prev.turnNumber > 0 && next.turnNumber > prev.turnNumber && next.activePlayer === 'corp')
  ) {
    return 'corp';
  }
  if (
    (prev.turnStep?.kind !== 'runner_turn_start' && next.turnStep?.kind === 'runner_turn_start') ||
    (prev.phase !== 'runner_turn' && next.phase === 'runner_turn' && next.runner.clicks > prev.runner.clicks)
  ) {
    return 'runner';
  }
  return null;
}

/** Which side performed the action that moved prev -> next (for actor-based Corp vs Runner SFX). */
function actionActor(prev: GameState, next: GameState): SideCode {
  const newLogs = next.log.slice(prev.log.length);
  for (let i = newLogs.length - 1; i >= 0; i--) {
    const p = newLogs[i].player;
    if (p === 'corp' || p === 'runner') return p;
  }
  return prev.activePlayer;
}

function playedCardSound(signals: SignalEntry[]): 'play_operation' | 'play_event' | null {
  for (let i = signals.length - 1; i >= 0; i--) {
    const sg = signals[i];
    if (sg.type === 'play') return sg.side === 'corp' ? 'play_operation' : 'play_event';
  }
  return null;
}

function paramForSound(sound: Sound, prev: GameState, next: GameState): number {
  switch (sound) {
    case 'corp_advance':
      return Math.max(1, advancedCounterLevel(prev, next));
    case 'break_sub':
      return Math.max(1, brokenSubCount(prev, next));
    case 'boost_strength':
      return Math.max(1, breakerBoostLevel(prev, next));
    case 'charge_counter':
      return Math.max(1, powerCounterGainLevel(prev, next));
    default:
      return 1;
  }
}

const STORAGE_KEY = 'netrunner.sound';
const VOLUME_STORAGE_KEY = 'netrunner.sound.volume';
const DEFAULT_SFX_VOLUME = 0.85;

let volumeCache = DEFAULT_SFX_VOLUME;

export function soundEnabled(): boolean {
  return readStorage(STORAGE_KEY) !== 'off';
}

export function setSoundEnabled(on: boolean): void {
  writeStorage(STORAGE_KEY, on ? 'on' : 'off');
}

export function soundVolume(): number {
  const raw = readStorage(VOLUME_STORAGE_KEY);
  if (raw === null) return volumeCache;
  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed)) return volumeCache;
  volumeCache = Math.max(0, Math.min(1, parsed));
  return volumeCache;
}

export function setSoundVolume(vol: number): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : DEFAULT_SFX_VOLUME));
  volumeCache = clamped;
  writeStorage(VOLUME_STORAGE_KEY, clamped.toString());
  if (masterGain) {
    masterGain.gain.value = clamped;
  }
}

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let masterLimiter: DynamicsCompressorNode | null = null;

function audioBus(): { ac: AudioContext; out: AudioNode } | null {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      masterGain = ctx.createGain();
      masterGain.gain.value = soundVolume();
      if (typeof ctx.createDynamicsCompressor === 'function') {
        masterLimiter = ctx.createDynamicsCompressor();
        masterLimiter.threshold.value = -10;
        masterLimiter.knee.value = 12;
        masterLimiter.ratio.value = 6;
        masterLimiter.attack.value = 0.003;
        masterLimiter.release.value = 0.12;
        masterGain.connect(masterLimiter);
        masterLimiter.connect(ctx.destination);
      } else {
        masterGain.connect(ctx.destination);
      }
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return { ac: ctx, out: masterGain ?? ctx.destination };
  } catch {
    return null;
  }
}

function createNoiseBuffer(ac: AudioContext, duration: number): AudioBuffer {
  const bufferSize = Math.max(1, Math.floor(ac.sampleRate * duration));
  const buffer = ac.createBuffer(1, bufferSize, ac.sampleRate);
  const output = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    output[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function play(sound: Sound, level = 1) {
  const bus = audioBus();
  if (!bus) return;
  const { ac, out } = bus;
  const t = ac.currentTime + 0.01;
  switch (sound) {
    case 'win': {
      // Neon Surge: 4-stage polyphonic ascending cyberpunk arpeggio with shimmering resonance
      const steps = [
        { f: 523.25, time: 0 },
        { f: 587.33, time: 0.11 },
        { f: 783.99, time: 0.22 },
        { f: 1046.50, time: 0.33 },
      ];

      steps.forEach((s, idx) => {
        const start = t + s.time;
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(s.f, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2600, start);
        filter.Q.value = 1.8;

        const isLast = idx === steps.length - 1;
        const dur = isLast ? 0.65 : 0.2;
        gain.gain.setValueAtTime(isLast ? 0.12 : 0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

        osc.connect(filter).connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      });

      // Ringing high octave chime
      const chime = ac.createOscillator();
      const cGain = ac.createGain();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(1318.51, t + 0.33); // E6
      cGain.gain.setValueAtTime(0.05, t + 0.33);
      cGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
      chime.connect(cGain).connect(out);
      chime.start(t + 0.33);
      chime.stop(t + 0.87);
      break;
    }

    case 'lose': {
      // Cyber Meltdown: 4-note descending minor arpeggio C5 -> Ab4 -> F4 -> C4 with analog tape-stop glide
      const notes = [
        { f: 523.25, time: 0, sag: 523.25 },
        { f: 415.30, time: 0.13, sag: 415.30 },
        { f: 349.23, time: 0.26, sag: 349.23 },
        { f: 261.63, time: 0.39, sag: 110.0 },
      ];

      notes.forEach((n, idx) => {
        const start = t + n.time;
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();

        osc.type = idx === 3 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(n.f, start);
        if (idx === 3) {
          osc.frequency.exponentialRampToValueAtTime(n.sag, start + 0.38);
        }

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1600, start);
        filter.frequency.exponentialRampToValueAtTime(350, start + (idx === 3 ? 0.38 : 0.18));

        gain.gain.setValueAtTime(0.1, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + (idx === 3 ? 0.4 : 0.18));

        osc.connect(filter).connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + (idx === 3 ? 0.42 : 0.2));
      });
      break;
    }

    case 'runner_win': {
      // 7 syncopated heist notes for 7 agenda points: D4, F4, G4, A4, D5, G5, A5 + neon overtone
      const pattern = [
        { f: 293.66, time: 0, dur: 0.09 },
        { f: 349.23, time: 0.11, dur: 0.09 },
        { f: 392.00, time: 0.20, dur: 0.08 },
        { f: 440.00, time: 0.28, dur: 0.09 },
        { f: 587.33, time: 0.40, dur: 0.14 },
        { f: 783.99, time: 0.54, dur: 0.10 },
        { f: 880.00, time: 0.64, dur: 0.48 },
      ];
      pattern.forEach((note, idx) => {
        const start = t + note.time;
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();

        osc.type = idx >= 4 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(note.f, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(idx >= 4 ? 3200 : 1800, start);
        filter.Q.value = 1.6;

        gain.gain.setValueAtTime(0.11, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

        osc.connect(filter).connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + note.dur + 0.02);
      });

      const topChime = ac.createOscillator();
      const tcGain = ac.createGain();
      topChime.type = 'sine';
      topChime.frequency.setValueAtTime(1760, t + 0.64);
      tcGain.gain.setValueAtTime(0.06, t + 0.64);
      tcGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
      topChime.connect(tcGain).connect(out);
      topChime.start(t + 0.64);
      topChime.stop(t + 1.18);
      break;
    }

    case 'corp_win': {
      // 7 architectural corporate chimes in C Major / Lydian
      const corpNotes = [
        { f: 261.63, time: 0, dur: 0.18 },
        { f: 329.63, time: 0.10, dur: 0.18 },
        { f: 392.00, time: 0.20, dur: 0.18 },
        { f: 493.88, time: 0.32, dur: 0.20 },
        { f: 587.33, time: 0.44, dur: 0.22 },
        { f: 659.25, time: 0.58, dur: 0.24 },
        { f: 783.99, time: 0.72, dur: 0.68 },
      ];
      const sub = ac.createOscillator();
      const subG = ac.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(130.81, t);
      sub.frequency.exponentialRampToValueAtTime(65.4, t + 0.9);
      subG.gain.setValueAtTime(0.14, t);
      subG.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      sub.connect(subG).connect(out);
      sub.start(t);
      sub.stop(t + 0.92);

      corpNotes.forEach((n, idx) => {
        const start = t + n.time;
        const fundamental = ac.createOscillator();
        const overtone = ac.createOscillator();
        const gain = ac.createGain();
        const filter = ac.createBiquadFilter();

        fundamental.type = 'sine';
        fundamental.frequency.setValueAtTime(n.f, start);

        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(n.f * 2.0, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2200, start);

        const isLast = idx === corpNotes.length - 1;
        gain.gain.setValueAtTime(isLast ? 0.12 : 0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);

        fundamental.connect(filter);
        overtone.connect(filter);
        filter.connect(gain).connect(out);

        fundamental.start(start);
        overtone.start(start);
        fundamental.stop(start + n.dur + 0.02);
        overtone.stop(start + n.dur + 0.02);
      });
      break;
    }

    case 'deckout': {
      // Corporate Liquidation / Memory fault cascade (descending saw bitcrush + power-down whine)
      const notes = [659.25, 523.25, 440.0, 329.63, 261.63, 196.0, 110.0];
      notes.forEach((freq, i) => {
        const start = t + i * 0.075;
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.85, start + 0.07);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2200 - i * 260, start);

        gain.gain.setValueAtTime(0.09, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);

        osc.connect(filter).connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.14);
      });

      const shutdown = ac.createOscillator();
      const sGain = ac.createGain();
      shutdown.type = 'triangle';
      shutdown.frequency.setValueAtTime(180, t + 0.35);
      shutdown.frequency.exponentialRampToValueAtTime(35, t + 1.1);
      sGain.gain.setValueAtTime(0.001, t + 0.35);
      sGain.gain.linearRampToValueAtTime(0.16, t + 0.45);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      shutdown.connect(sGain).connect(out);
      shutdown.start(t + 0.35);
      shutdown.stop(t + 1.15);
      break;
    }

    case 'concede': {
      // Terminal disconnect switch snap + capacitor frequency discharge
      const click = ac.createOscillator();
      const clkGain = ac.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(1600, t);
      click.frequency.exponentialRampToValueAtTime(300, t + 0.02);
      clkGain.gain.setValueAtTime(0.1, t);
      clkGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
      click.connect(clkGain).connect(out);
      click.start(t);
      click.stop(t + 0.025);

      const discharge = ac.createOscillator();
      const dGain = ac.createGain();
      discharge.type = 'sine';
      discharge.frequency.setValueAtTime(480, t + 0.02);
      discharge.frequency.exponentialRampToValueAtTime(50, t + 0.35);
      dGain.gain.setValueAtTime(0.12, t + 0.02);
      dGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      discharge.connect(dGain).connect(out);
      discharge.start(t + 0.02);
      discharge.stop(t + 0.37);
      break;
    }

    case 'score': {
      // Corporate Chime Lock: 3-tone harmonic major sequence with warm body
      const notes = [440, 554, 659];
      notes.forEach((freq, i) => {
        const start = t + i * 0.09;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.22);
      });
      break;
    }

    case 'steal': {
      // Data Extraction Surge: energetic ascending chords with saw bite
      const notes = [392, 587, 880];
      notes.forEach((freq, i) => {
        const start = t + i * 0.08;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.05, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.2);
      });
      break;
    }

    case 'sabotage': {
      // Sabotage detonation: double short crisp demolition charge pop
      [0, 0.085].forEach((off, i) => {
        const start = t + off;
        const sub = ac.createOscillator();
        const sg = ac.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(190 - i * 30, start);
        sub.frequency.exponentialRampToValueAtTime(48, start + 0.12);
        sg.gain.setValueAtTime(0.18, start);
        sg.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
        sub.connect(sg).connect(out);
        sub.start(start);
        sub.stop(start + 0.14);

        const noise = ac.createBufferSource();
        noise.buffer = createNoiseBuffer(ac, 0.08);
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1600;
        const ng = ac.createGain();
        ng.gain.setValueAtTime(0.12, start);
        ng.gain.exponentialRampToValueAtTime(0.0001, start + 0.08);
        noise.connect(bp).connect(ng).connect(out);
        noise.start(start);
      });
      break;
    }

    case 'damage_net': {
      // Net Damage: High-voltage electric arc snap + rapid zap
      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.12);
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4200, t);
      bp.frequency.exponentialRampToValueAtTime(1200, t + 0.11);
      bp.Q.value = 3.5;
      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.16, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      noise.connect(bp).connect(ng).connect(out);
      noise.start(t);

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(980, t);
      osc.frequency.exponentialRampToValueAtTime(140, t + 0.11);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.13);
      break;
    }

    case 'damage_meat': {
      // Meat Damage: Heavy kinetic sub-bass thump + gritty crunch
      const sub = ac.createOscillator();
      const sg = ac.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(135, t);
      sub.frequency.exponentialRampToValueAtTime(34, t + 0.22);
      sg.gain.setValueAtTime(0.28, t);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      sub.connect(sg).connect(out);
      sub.start(t);
      sub.stop(t + 0.26);

      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.14);
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(950, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.14);
      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.15, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      noise.connect(lp).connect(ng).connect(out);
      noise.start(t);
      break;
    }

    case 'damage_core': {
      // Core Damage: Deep ominous neural sear (dissonant low tritone + resonant downward sweep)
      [110, 155.56].forEach((freq, idx) => {
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.52, t + 0.36);
        filter.type = 'lowpass';
        filter.Q.value = 3.5;
        filter.frequency.setValueAtTime(1600, t);
        filter.frequency.exponentialRampToValueAtTime(240, t + 0.34);
        gain.gain.setValueAtTime(idx === 0 ? 0.13 : 0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
        osc.connect(filter).connect(gain).connect(out);
        osc.start(t);
        osc.stop(t + 0.4);
      });
      break;
    }

    case 'damage': {
      // Legacy fallback: Filtered Saw Bite
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, t);
      osc.frequency.exponentialRampToValueAtTime(45, t + 0.22);

      filter.type = 'lowpass';
      filter.Q.value = 2.2;
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(320, t + 0.2);

      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

      osc.connect(filter).connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.23);
      break;
    }

    case 'tag': {
      // Tactical Radar Lock: crisp dual target chirp
      [1050, 1400].forEach((freq, idx) => {
        const start = t + idx * 0.07;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.05);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.06);
      });
      break;
    }

    case 'bad_publicity': {
      // Low muted corporate warning pulse (amber tritone undertone)
      [246.94, 174.61].forEach((freq, i) => {
        const start = t + i * 0.09;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.09, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.18);
      });
      break;
    }

    case 'purge': {
      // Purge Virus Counters: wide system-sanitization filter flush
      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.34);
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.8;
      bp.frequency.setValueAtTime(3600, t);
      bp.frequency.exponentialRampToValueAtTime(240, t + 0.32);
      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.14, t + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      noise.connect(bp).connect(ng).connect(out);
      noise.start(t);

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, t);
      osc.frequency.exponentialRampToValueAtTime(165, t + 0.3);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.34);
      break;
    }

    case 'corp_run_alert': {
      // Corp POV Run Alert (B · Glass Radar Warning): restrained twin tritone console chime (F4 + B4)
      [0, 0.085].forEach((off, tap) => {
        const start = t + off;
        [349.23, 493.88].forEach((freq, idx) => {
          const osc = ac.createOscillator();
          const lp = ac.createBiquadFilter();
          const gain = ac.createGain();
          osc.type = idx === 0 ? 'sine' : 'triangle';
          osc.frequency.setValueAtTime(freq, start);
          lp.type = 'lowpass';
          lp.frequency.value = 1600;
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.linearRampToValueAtTime(tap === 0 ? 0.065 : 0.05, start + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
          osc.connect(lp).connect(gain).connect(out);
          osc.start(start);
          osc.stop(start + 0.1);
        });
      });
      break;
    }

    case 'run': {
      // Coupler Latch & Sync: tactile switch snap + optical carrier sync
      const click = ac.createOscillator();
      const clkGain = ac.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(1800, t);
      click.frequency.exponentialRampToValueAtTime(420, t + 0.018);
      clkGain.gain.setValueAtTime(0.07, t);
      clkGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);
      click.connect(clkGain).connect(out);
      click.start(t);
      click.stop(t + 0.02);

      const sync = ac.createOscillator();
      const sGain = ac.createGain();
      sync.type = 'sine';
      sync.frequency.setValueAtTime(980, t + 0.015);
      sync.frequency.exponentialRampToValueAtTime(1480, t + 0.065);
      sGain.gain.setValueAtTime(0.05, t + 0.015);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
      sync.connect(sGain).connect(out);
      sync.start(t + 0.015);
      sync.stop(t + 0.07);
      break;
    }

    case 'run_redirect': {
      // Backdoor Splice: quick bent synth arc into new server
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, t);
      osc.frequency.exponentialRampToValueAtTime(1320, t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(880, t + 0.13);
      gain.gain.setValueAtTime(0.085, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.15);
      break;
    }

    case 'etr': {
      // End the Run (B · Firewall Reject): crisp descending double-deny tone
      [440, 293.66].forEach((freq, i) => {
        const start = t + i * 0.075;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.11, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.12);
      });
      break;
    }

    case 'jack_out': {
      // Clean fiber-optic unplug swoop (inverse of run latch)
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1120, t);
      osc.frequency.exponentialRampToValueAtTime(260, t + 0.12);
      gain.gain.setValueAtTime(0.085, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.14);

      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.04);
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2400;
      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.06, t + 0.08);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      noise.connect(hp).connect(ng).connect(out);
      noise.start(t + 0.08);
      break;
    }

    case 'corp_breach_alert': {
      // Corp POV Server Breached (B · Perimeter Drop): filtered downward pressure drop + twin indicator pulse
      const sw = ac.createOscillator();
      const fl = ac.createBiquadFilter();
      const sg = ac.createGain();
      sw.type = 'sawtooth';
      sw.frequency.setValueAtTime(380, t);
      sw.frequency.exponentialRampToValueAtTime(145, t + 0.19);
      fl.type = 'lowpass';
      fl.frequency.setValueAtTime(1100, t);
      fl.frequency.exponentialRampToValueAtTime(340, t + 0.19);
      sg.gain.setValueAtTime(0.08, t);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
      sw.connect(fl).connect(sg).connect(out);
      sw.start(t);
      sw.stop(t + 0.22);

      [0.02, 0.105].forEach(off => {
        const start = t + off;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, start);
        gain.gain.setValueAtTime(0.07, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.075);
      });
      break;
    }

    case 'run_breach': {
      // Runner POV Server Breached: crisp bright vault-unlock triad
      [523.25, 659.25, 1046.5].forEach((freq, i) => {
        const start = t + i * 0.045;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(i === 2 ? 0.095 : 0.075, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + (i === 2 ? 0.22 : 0.09));
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.24);
      });
      break;
    }

    case 'break_sub': {
      // Break Subroutine (B · Cyber-Slice Saw): tight electronic circuit snip, staggered per broken sub
      const count = Math.max(1, Math.min(6, level));
      for (let i = 0; i < count; i++) {
        const start = t + i * 0.05;
        const osc = ac.createOscillator();
        const filter = ac.createBiquadFilter();
        const gain = ac.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(920 + i * 160, start);
        osc.frequency.exponentialRampToValueAtTime(280, start + 0.05);
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(2400, start);
        filter.Q.value = 2.0;
        gain.gain.setValueAtTime(0.11, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.055);
        osc.connect(filter).connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.06);
      }
      break;
    }

    case 'boost_strength': {
      // Boost Breaker Strength (B · Clean Step): harmonic triangle climb scaled by total boost
      const scale = [392, 440, 523.25, 587.33, 659.25, 783.99, 880];
      const freq = scale[Math.min(scale.length - 1, Math.max(0, level - 1))];
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.25, t + 0.06);
      gain.gain.setValueAtTime(0.1, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.09);
      break;
    }

    case 'rez': {
      // Node Wakeup: gentle, glassy rising micro-chime (D5 587.3Hz -> A5 880Hz)
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.3, t);
      osc.frequency.exponentialRampToValueAtTime(880, t + 0.07);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.26);
      break;
    }

    case 'access': {
      // Optical Decrypter Lock: rapid two-stage digital chirp (1760Hz, 2640Hz)
      [1760, 2640].forEach((freq, i) => {
        const start = t + i * 0.04;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.06, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.035);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.04);
      });
      break;
    }

    case 'id_flip': {
      // Identity Flip: clean ascending phase-shift shimmer
      [523.25, 783.99, 1174.66].forEach((freq, i) => {
        const start = t + i * 0.035;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.06, start + 0.18);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.065, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.24);
      });
      break;
    }

    case 'trash': {
      // Trash Card (A · Data Shred): tight bandpass rip + downward drop
      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.11);
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, t);
      bp.frequency.exponentialRampToValueAtTime(420, t + 0.1);
      bp.Q.value = 1.6;
      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.14, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      noise.connect(bp).connect(ng).connect(out);
      noise.start(t);

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, t + 0.02);
      osc.frequency.exponentialRampToValueAtTime(85, t + 0.12);
      gain.gain.setValueAtTime(0.11, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(gain).connect(out);
      osc.start(t + 0.02);
      osc.stop(t + 0.14);
      break;
    }

    case 'play_operation': {
      // Corp Operation: sleek Obsidian Glass two-note corporate dispatch
      [392, 587.33].forEach((freq, i) => {
        const start = t + i * 0.055;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.09, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.24);
      });
      break;
    }

    case 'play_event': {
      // Runner Event: snappy cyberdeck script execute sweep
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(1080, t + 0.09);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1800, t);
      filter.Q.value = 1.8;
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(filter).connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.14);
      break;
    }

    case 'install': {
      // Server Caddy Dock: guide runner slide + spring-loaded lever latch
      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.05);
      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1800, t);
      filter.Q.value = 2.0;
      const nGain = ac.createGain();
      nGain.gain.setValueAtTime(0.1, t);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      noise.connect(filter).connect(nGain).connect(out);
      noise.start(t);

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1200, t + 0.035);
      osc.frequency.exponentialRampToValueAtTime(350, t + 0.075);
      gain.gain.setValueAtTime(0.09, t + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      osc.connect(gain).connect(out);
      osc.start(t + 0.035);
      osc.stop(t + 0.085);
      break;
    }

    case 'corp_install': {
      // Precision Double-Tap: clean two-stage glass confirmation (E4 -> B4)
      [329.63, 493.88].forEach((freq, i) => {
        const start = t + i * 0.055;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(i === 0 ? 0.075 : 0.085, start + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.12);
      });
      break;
    }

    case 'corp_advance': {
      // Vault Stepper: soft low sub-detent + climbing A-major pentatonic chime scaled by advancement counter
      const sub = ac.createOscillator();
      const sg = ac.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(160, t);
      sub.frequency.exponentialRampToValueAtTime(85, t + 0.05);
      sg.gain.setValueAtTime(0.075, t);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      sub.connect(sg).connect(out);
      sub.start(t);
      sub.stop(t + 0.06);

      const freqs = [440, 493.88, 554.37, 659.25, 880];
      const idx = Math.max(0, Math.min(freqs.length - 1, level - 1));
      const osc = ac.createOscillator();
      const lp = ac.createBiquadFilter();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[idx], t + 0.012);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2000, t);
      gain.gain.setValueAtTime(0.07, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
      osc.connect(lp).connect(gain).connect(out);
      osc.start(t + 0.012);
      osc.stop(t + 0.18);
      break;
    }

    case 'charge_counter': {
      // Flux Capacitor Charge: rising crystalline capacitor pulse scaled by power counter count
      const base = 520 + Math.min(5, Math.max(0, level - 1)) * 95;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.5, t + 0.11);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.095, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.17);
      break;
    }

    case 'tag_clear': {
      // Inverse of radar lock: descending clean signal scrub
      [1400, 920].forEach((freq, i) => {
        const start = t + i * 0.06;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.075, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.075);
      });
      break;
    }

    case 'shuffle': {
      // Soft riffle / data-stream flutter (3 crisp micro-swipes)
      for (let i = 0; i < 3; i++) {
        const start = t + i * 0.055;
        const noise = ac.createBufferSource();
        noise.buffer = createNoiseBuffer(ac, 0.045);
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1200 + i * 350, start);
        bp.Q.value = 2.2;
        const ng = ac.createGain();
        ng.gain.setValueAtTime(0.09, start);
        ng.gain.exponentialRampToValueAtTime(0.0001, start + 0.042);
        noise.connect(bp).connect(ng).connect(out);
        noise.start(start);
      }
      break;
    }

    case 'credit': {
      // Crystal Micro-Tick: 1760Hz -> 2200Hz sine sweep (48ms) + faint 3520Hz crystalline overtone (25ms)
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1760, t);
      osc.frequency.exponentialRampToValueAtTime(2200, t + 0.048);
      gain.gain.setValueAtTime(0.045, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.05);

      const ot = ac.createOscillator();
      const otG = ac.createGain();
      ot.type = 'sine';
      ot.frequency.setValueAtTime(3520, t);
      otG.gain.setValueAtTime(0.015, t);
      otG.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
      ot.connect(otG).connect(out);
      ot.start(t);
      ot.stop(t + 0.028);
      break;
    }

    case 'draw': {
      // Subtle bandpass friction slice (card drawn from stack/heap)
      const noise = ac.createBufferSource();
      noise.buffer = createNoiseBuffer(ac, 0.12);
      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(800, t);
      filter.frequency.exponentialRampToValueAtTime(2200, t + 0.1);
      filter.Q.value = 2.0;

      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);

      noise.connect(filter).connect(gain).connect(out);
      noise.start(t);
      break;
    }

    case 'turn_corp': {
      // Quiet Obsidian Glass turn-ready swell (soft fifth, non-fatiguing)
      [329.63, 493.88].forEach((freq, i) => {
        const start = t + i * 0.04;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.05, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.24);
      });
      break;
    }

    case 'turn_runner': {
      // Quiet Runner rig ready-chirp
      [587.33, 880].forEach((freq, i) => {
        const start = t + i * 0.04;
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.055, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.1);
        osc.connect(gain).connect(out);
        osc.start(start);
        osc.stop(start + 0.11);
      });
      break;
    }

    case 'corp_click': {
      // Soft Relay Pulse: quiet 480Hz -> 560Hz upward glass micro-tick
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, t);
      osc.frequency.exponentialRampToValueAtTime(560, t + 0.035);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.065, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.06);
      break;
    }

    case 'click': {
      // Cyberdeck mechanical switch snap
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2400, t);
      osc.frequency.exponentialRampToValueAtTime(300, t + 0.025);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.03);
      break;
    }
  }
}

/** Action sound ignoring game-over short-circuit (used for Beat 1 when Beat 3 win/loss fanfare is held). */
export function actionSoundFor(
  prev: GameState,
  next: GameState,
  listener: SideCode | null = null,
): Sound | null {
  if (next === prev) return null;
  const signals = newSignals(prev, next);

  if (next.corp.score > prev.corp.score) return 'score';
  if (next.runner.score > prev.runner.score) return 'steal';
  if (signals.some(sg => sg.type === 'sabotage')) return 'sabotage';

  const dmg = damageSoundFor(prev, next, signals);
  if (dmg) return dmg;

  if (next.runner.tags > prev.runner.tags) return 'tag';
  if (next.corp.badPublicity > prev.corp.badPublicity) return 'bad_publicity';
  if (prev.turnNumber > 0 && signals.some(sg => sg.type === 'purge')) return 'purge';

  if (!prev.activeRun && !!next.activeRun && !next.activeRun.accessOnly) {
    return listener === 'corp' ? 'corp_run_alert' : 'run';
  }
  if (wasRunRedirected(prev, next, signals)) return 'run_redirect';
  if (signals.some(sg => sg.type === 'run_end' && sg.kind === 'etr')) return 'etr';
  if (signals.some(sg => sg.type === 'run_end' && sg.kind === 'jack_out')) return 'jack_out';
  if (wasServerBreached(prev, next)) {
    return listener === 'corp' ? 'corp_breach_alert' : 'run_breach';
  }
  if (brokenSubCount(prev, next) > 0) return 'break_sub';
  if (breakerBoostLevel(prev, next) > 0) return 'boost_strength';
  if (loggedEvent('rez')(prev, next)) return 'rez';
  if (loggedEvent('access')(prev, next)) return 'access';
  if (wasIdentityFlipped(prev, next)) return 'id_flip';
  if (wasCardTrashed(prev, next, signals)) return 'trash';

  const played = playedCardSound(signals);
  if (played) return played;

  if (loggedEventBy('install', 'corp')(prev, next)) return 'corp_install';
  if (loggedEvent('install')(prev, next)) return 'install';
  if (advancedCounterLevel(prev, next) > 0) return 'corp_advance';
  if (powerCounterGainLevel(prev, next) > 0) return 'charge_counter';
  if (next.runner.tags < prev.runner.tags) return 'tag_clear';
  if (prev.turnNumber > 0 && signals.some(sg => sg.type === 'shuffle')) return 'shuffle';
  if (next.corp.credits > prev.corp.credits || next.runner.credits > prev.runner.credits) return 'credit';
  if (handSize(next) > handSize(prev)) return 'draw';

  const turnSide = turnStartedSide(prev, next);
  if (turnSide) return turnSide === 'corp' ? 'turn_corp' : 'turn_runner';

  return actionActor(prev, next) === 'corp' ? 'corp_click' : 'click';
}

/**
 * The sound for an action that turned `prev` into `next` (exported for tests).
 * `listener` is the side hearing it: when that side has just lost, the end of
 * the game plays the lose sound instead of the win fanfare; when listening as
 * Corp, run initiation and server breach play Corp security alert variants.
 */
export function soundFor(prev: GameState, next: GameState, listener: SideCode | null = null): Sound | null {
  if (next === prev) return null;
  // Specific victory and defeat signatures when a game concludes
  if (!prev.winner && !!next.winner) {
    const reason = next.winReason ?? '';
    if (reason.includes('conceded')) {
      return 'concede';
    }
    if (reason.includes('decked out')) {
      return 'deckout';
    }
    if (reason.includes('flatlined')) {
      return listener && next.winner !== listener ? 'lose' : 'win';
    }
    // Agenda point victory (7 notes)
    if (listener && next.winner !== listener) {
      return 'lose';
    }
    return next.winner === 'runner' ? 'runner_win' : 'corp_win';
  }
  return actionSoundFor(prev, next, listener);
}

export interface ActionSoundChoreography {
  beat2Sound?: 'damage' | 'tag' | 'sabotage' | null;
  beat2SoundDelayMs?: number;
  gameOverHoldMs?: number;
  onGameOverReveal?: (cb: () => void) => () => void;
}

const scheduledSoundTimers = new Set<ReturnType<typeof setTimeout>>();
let cancelPendingGameOverReveal: (() => void) | null = null;

export function cancelScheduledSounds(): void {
  for (const t of scheduledSoundTimers) clearTimeout(t);
  scheduledSoundTimers.clear();
  cancelPendingGameOverReveal?.();
  cancelPendingGameOverReveal = null;
}

function scheduleSound(ms: number, sound: Sound, level = 1): void {
  const t = setTimeout(() => {
    scheduledSoundTimers.delete(t);
    if (soundEnabled()) play(sound, level);
  }, ms);
  scheduledSoundTimers.add(t);
}

function resolveBeat2Sound(
  beat2: 'damage' | 'tag' | 'sabotage' | null,
  prev: GameState,
  next: GameState,
  signals: SignalEntry[],
): Sound | null {
  if (!beat2) return null;
  if (beat2 === 'damage') return damageSoundFor(prev, next, signals) ?? 'damage';
  return beat2;
}

function isSameBeat2Family(sound: Sound, beat2: 'damage' | 'tag' | 'sabotage'): boolean {
  if (beat2 === 'damage') {
    return sound === 'damage' || sound === 'damage_net' || sound === 'damage_meat' || sound === 'damage_core';
  }
  return sound === beat2;
}

export function playForAction(
  prev: GameState,
  next: GameState,
  listener: SideCode | null = null,
  choreography?: ActionSoundChoreography,
): void {
  if (!soundEnabled()) return;
  const signals = newSignals(prev, next);
  const gameEnded = !prev.winner && !!next.winner;
  const holdMs = choreography?.gameOverHoldMs ?? 0;
  const beat2 = choreography?.beat2Sound ?? null;
  const beat2Delay = choreography?.beat2SoundDelayMs ?? 0;
  const resolvedBeat2 = resolveBeat2Sound(beat2, prev, next, signals);
  const beat1Fallback: Sound = playedCardSound(signals) ?? (actionActor(prev, next) === 'corp' ? 'corp_click' : 'click');

  if (gameEnded && holdMs > 0) {
    // Beat 1: play the triggering action's sound (defer Beat 2 impact if Beat 2 handles damage/tag/sabotage,
    // and avoid a premature score/steal fanfare before the full victory/defeat fanfare lands on banner reveal)
    const beat1 = actionSoundFor(prev, next, listener);
    if (beat1 && (beat1 === 'score' || beat1 === 'steal')) {
      play(actionActor(prev, next) === 'corp' ? 'corp_click' : 'click', 1);
    } else if (beat1 && !(beat2 && beat2Delay > 0 && isSameBeat2Family(beat1, beat2))) {
      play(beat1, paramForSound(beat1, prev, next));
    } else if (beat1 && beat2 && beat2Delay > 0 && isSameBeat2Family(beat1, beat2)) {
      // Played operation/event that deals damage, tags, or sabotages: card dispatch on Beat 1, impact on Beat 2
      play(beat1Fallback, 1);
    }
    if (resolvedBeat2 && beat2Delay > 0) {
      scheduleSound(beat2Delay, resolvedBeat2);
    }
    // Beat 3: play the victory/defeat fanfare right as GameOverModal reveals (or on skip)
    const finaleSound = soundFor(prev, next, listener);
    if (finaleSound) {
      cancelPendingGameOverReveal?.();
      cancelPendingGameOverReveal = null;
      if (choreography?.onGameOverReveal) {
        cancelPendingGameOverReveal = choreography.onGameOverReveal(() => {
          cancelPendingGameOverReveal = null;
          if (soundEnabled()) play(finaleSound, 1);
        });
      } else {
        scheduleSound(holdMs, finaleSound);
      }
    }
    return;
  }

  const sound = soundFor(prev, next, listener);
  if (sound && beat2 && beat2Delay > 0 && isSameBeat2Family(sound, beat2)) {
    // Spotlight play (e.g. Neural EMP, Boom!, Sabotage): card dispatch on Beat 1, impact on Beat 2
    play(beat1Fallback, 1);
    if (resolvedBeat2) scheduleSound(beat2Delay, resolvedBeat2);
    return;
  }
  if (sound) play(sound, paramForSound(sound, prev, next));
  if (resolvedBeat2 && beat2 && beat2Delay > 0 && (!sound || !isSameBeat2Family(sound, beat2))) {
    scheduleSound(beat2Delay, resolvedBeat2);
  }
}
