import { describe, expect, it, vi } from 'vitest';
import {
  ALL_TRACKS,
  activeLayersForScores,
  currentTrack,
  getTracksForSide,
  musicEnabled,
  musicTrackPreference,
  musicVolume,
  nextMusicTrack,
  setMusicEnabled,
  setMusicTrackPreference,
  setMusicVolume,
  startMusic,
  stopMusic,
  updateMusic,
} from '../src/ui/music';
import type { StemBuses } from '../src/ui/music';
import { newGame } from './helpers';

function mockAudioContext(): { ac: AudioContext; buses: StemBuses; scheduledOscs: number } {
  let scheduledOscs = 0;
  const noop = () => {};
  const param = () => ({
    value: 0,
    setValueAtTime: noop,
    linearRampToValueAtTime: noop,
    exponentialRampToValueAtTime: noop,
    setTargetAtTime: noop,
    cancelScheduledValues: noop,
  });
  const node = () => {
    const n: Record<string, unknown> = {
      type: 'sine',
      frequency: param(),
      detune: param(),
      Q: param(),
      gain: param(),
      buffer: null,
      connect: (dest: unknown) => dest,
      disconnect: noop,
      start: () => {
        scheduledOscs += 1;
      },
      stop: noop,
    };
    return n;
  };
  const ac = {
    currentTime: 0,
    sampleRate: 44100,
    state: 'running',
    destination: node(),
    resume: noop,
    createGain: () => node(),
    createOscillator: () => node(),
    createBiquadFilter: () => node(),
    createWaveShaper: () => node(),
    createBuffer: (_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createBufferSource: () => node(),
  } as unknown as AudioContext;

  const buses: StemBuses = {
    pad: ac.createGain(),
    bass: ac.createGain(),
    lead: ac.createGain(),
    oppTick: ac.createGain(),
    oppInfil: ac.createGain(),
    oppAlarm: ac.createGain(),
    climax: ac.createGain(),
  };
  return { ac, buses, get scheduledOscs() { return scheduledOscs; } };
}

describe('music settings and lifecycle', () => {
  it('toggles music enabled state in localStorage', () => {
    setMusicEnabled(true);
    expect(musicEnabled()).toBe(true);

    setMusicEnabled(false);
    expect(musicEnabled()).toBe(false);

    setMusicEnabled(true);
    expect(musicEnabled()).toBe(true);
  });

  it('starts muted for players who had muted sound before music existed', () => {
    const store = new Map<string, string>([['netrunner.sound', 'off']]);
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    });
    try {
      expect(musicEnabled()).toBe(false);
      store.set('netrunner.sound', 'on');
      expect(musicEnabled()).toBe(true);
      // An explicit music choice wins over the sound setting
      store.set('netrunner.sound', 'off');
      store.set('netrunner.music', 'on');
      expect(musicEnabled()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('clamps and persists volume between 0 and 1', () => {
    setMusicVolume(0.75);
    expect(musicVolume()).toBeCloseTo(0.75);

    setMusicVolume(-0.5);
    expect(musicVolume()).toBe(0);

    setMusicVolume(1.5);
    expect(musicVolume()).toBe(1);

    setMusicVolume(0.5);
    expect(musicVolume()).toBeCloseTo(0.5);
  });

  it('runs updateMusic and stopMusic safely without throwing in headless test runner', () => {
    const state = newGame();
    expect(() => updateMusic(state, 'runner')).not.toThrow();
    expect(() => updateMusic(state, 'corp')).not.toThrow();
    expect(() => startMusic('runner')).not.toThrow();
    expect(() => stopMusic()).not.toThrow();
  });

  it('handles asymmetric score updates and game-over transitions safely', () => {
    const state = newGame();

    // Opening
    updateMusic(state, 'runner');

    // Runner dominance (5-0)
    const domState = { ...state, runner: { ...state.runner, score: 5 }, corp: { ...state.corp, score: 0 } };
    expect(() => updateMusic(domState, 'runner')).not.toThrow();

    // Corp infiltration (Runner 1, Corp 5)
    const infilState = { ...state, runner: { ...state.runner, score: 1 }, corp: { ...state.corp, score: 5 } };
    expect(() => updateMusic(infilState, 'runner')).not.toThrow();

    // 6-6 Climax Clash
    const clashState = { ...state, runner: { ...state.runner, score: 6 }, corp: { ...state.corp, score: 6 } };
    expect(() => updateMusic(clashState, 'runner')).not.toThrow();

    // Corp perspective duel
    expect(() => updateMusic(clashState, 'corp')).not.toThrow();

    // Game over handoff
    const overState = { ...clashState, winner: 'corp' as const, winReason: 'Corp scored 7 agenda points!' };
    expect(() => updateMusic(overState, 'corp')).not.toThrow();
  });

  it('handles tab visibility transitions safely', () => {
    if (typeof document !== 'undefined') {
      const event = new Event('visibilitychange');
      expect(() => document.dispatchEvent(event)).not.toThrow();
    }
  });
});

describe('music tracks and 8-bar progressions', () => {
  it('exposes 8-bar tracks for both sides with valid chords and schedules all 128 steps cleanly', () => {
    expect(getTracksForSide('runner')).toHaveLength(4);
    expect(getTracksForSide('corp')).toHaveLength(5);
    expect(ALL_TRACKS).toHaveLength(9);

    const flavors = new Set(ALL_TRACKS.map(t => t.factionFlavor).filter(Boolean));
    expect(flavors).toEqual(new Set(['anarch', 'criminal', 'shaper', 'haas-bioroid', 'jinteki', 'nbn', 'weyland-consortium']));

    for (const track of ALL_TRACKS) {
      expect(track.bars.length).toBe(8);
      expect(track.bpm).toBeGreaterThanOrEqual(80);
      expect(track.bpm).toBeLessThanOrEqual(160);

      const mock = mockAudioContext();
      const stepDuration = 60 / track.bpm / 4;
      const barDuration = (60 / track.bpm) * 4;

      for (let step = 0; step < track.bars.length * 16; step++) {
        const barIndex = Math.floor(step / 16);
        const chord = track.bars[barIndex];
        expect(chord.notes.length).toBeGreaterThanOrEqual(3);
        expect(chord.bass).toBeGreaterThan(20);
        expect(() =>
          track.scheduleStep({
            ac: mock.ac,
            step,
            barIndex,
            stepInBar: step % 16,
            isSectionB: barIndex >= track.bars.length / 2,
            chord,
            time: step * stepDuration,
            bpm: track.bpm,
            barDuration,
            stepDuration,
            buses: mock.buses,
          }),
        ).not.toThrow();
      }
      expect(mock.scheduledOscs).toBeGreaterThan(0);
    }
  });

  it('persists per-side track preferences and falls back to auto for invalid ids', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    });
    try {
      expect(musicTrackPreference('runner')).toBe('auto');
      setMusicTrackPreference('runner', 'runner-classic');
      expect(musicTrackPreference('runner')).toBe('runner-classic');
      expect(currentTrack('runner').id).toBe('runner-classic');

      // Mismatched side or unknown id falls back to auto
      setMusicTrackPreference('runner', 'corp-classic');
      expect(musicTrackPreference('runner')).toBe('auto');

      setMusicTrackPreference('corp', 'nonexistent');
      expect(musicTrackPreference('corp')).toBe('auto');

      expect(nextMusicTrack('corp').side).toBe('corp');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('unlocks opponent alarm at 5+ and climax kick only on own match point or 5-5 showdown', () => {
    // 0-5 / 2-6 behind: opponent alarm warns you, but climax kick stays off
    expect(activeLayersForScores(0, 5)).toMatchObject({ oppAlarm: true, climax: false });
    expect(activeLayersForScores(2, 6)).toMatchObject({ oppAlarm: true, climax: false });

    // 6-2 ahead: triumphant climax kick without opponent alarm
    expect(activeLayersForScores(6, 2)).toMatchObject({ oppAlarm: false, climax: true });

    // 5-5 tight endgame: both alarm and climax kick engage
    expect(activeLayersForScores(5, 5)).toMatchObject({ oppAlarm: true, climax: true });
  });

  it('does not create an AudioContext or start a scheduler timer while muted', () => {
    const store = new Map<string, string>([['netrunner.music', 'off']]);
    const audioCtor = vi.fn();
    const setIntervalSpy = vi.fn();
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
      AudioContext: audioCtor,
      setInterval: setIntervalSpy,
      clearInterval: vi.fn(),
      setTimeout: vi.fn(),
      clearTimeout: vi.fn(),
    });
    try {
      stopMusic();
      setMusicEnabled(false);
      startMusic('runner');
      expect(audioCtor).not.toHaveBeenCalled();
      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      stopMusic();
      vi.unstubAllGlobals();
    }
  });
});

