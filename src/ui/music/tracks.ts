import type { SideCode } from '../../core/types/card';
import type { ChordBar, MusicTrack } from './types';
import {
  playAlarmSynth,
  playBass,
  playClockTick,
  playCorpMoogBass,
  playEvolvingChord,
  playKick,
  playNoiseTick,
  playPluck,
  playTamedAcidSaw,
  playTamedBreachLead,
} from './voices';

// ==========================================
// RUNNER CLASSIC: "Night Run" (D Minor, 8-Bar A/B @ 124 BPM)
// ==========================================
const RUNNER_CLASSIC_BARS: readonly ChordBar[] = [
  // Section A (original 4-bar loop)
  { name: 'Dm9', notes: [146.83, 220.00, 261.63, 329.63, 349.23], bass: 73.42 },
  { name: 'Bbmaj7', notes: [116.54, 174.61, 220.00, 261.63, 349.23], bass: 58.27 },
  { name: 'Gm7', notes: [98.00, 146.83, 220.00, 261.63, 293.66], bass: 49.00 },
  { name: 'C9sus', notes: [130.81, 196.00, 261.63, 293.66, 392.00], bass: 65.41 },
  // Section B (relative-major lift -> moody pullback -> A7sus4 turnaround to Dm9)
  { name: 'Fmaj9', notes: [174.61, 220.00, 261.63, 329.63, 392.00], bass: 87.31 },
  { name: 'Cadd9', notes: [130.81, 196.00, 293.66, 329.63, 392.00], bass: 65.41 },
  { name: 'Gm9', notes: [98.00, 146.83, 174.61, 220.00, 293.66], bass: 49.00 },
  { name: 'A7sus4', notes: [110.00, 164.81, 196.00, 293.66, 329.63], bass: 55.00 },
];

const RUNNER_CLASSIC: MusicTrack = {
  id: 'runner-classic',
  name: 'Night Run',
  side: 'runner',
  bpm: 124,
  bars: RUNNER_CLASSIC_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Runner)
    if (stepInBar === 0) {
      playEvolvingChord(ac, chord.notes, time, barDuration, buses.pad, 'sawtooth');
    }
    if (stepInBar % 2 === 0) {
      const bassRoot = chord.bass;
      const isOffbeat = stepInBar % 4 === 2;
      // Bar 8 turnaround lift on the final two 8th notes back into Dm9
      const freq =
        barIndex === 7 && stepInBar === 14
          ? bassRoot * 2.0
          : isOffbeat
            ? bassRoot * 1.5
            : bassRoot;
      playBass(ac, freq, time, 0.16, buses.bass, 'sawtooth', isSectionB ? 470 : 420);
    }
    // Section A keeps the classic rising/falling arp; Section B answers with a lifted contour
    const arpPattern = isSectionB
      ? [
          chord.notes[0] * 2,
          chord.notes[2] * 2,
          chord.notes[4] * 2,
          chord.notes[3] * 2,
          chord.notes[4] * 2,
          chord.notes[2] * 2,
          chord.notes[3] * 2,
          chord.notes[1] * 2,
        ]
      : [
          chord.notes[0] * 2,
          chord.notes[1] * 2,
          chord.notes[2] * 2,
          chord.notes[3] * 2,
          chord.notes[4] * 2,
          chord.notes[2] * 2,
          chord.notes[1] * 2,
          chord.notes[0] * 2,
        ];
    playPluck(ac, arpPattern[stepInBar % arpPattern.length], time, 0.11, buses.lead, 'triangle');

    // 2. Opponent Infiltration Stems (Corp invading Runner audio space, in D minor)
    if (stepInBar % 2 === 0) {
      playClockTick(ac, time, buses.oppTick, 980, 0.06);
    }
    if (stepInBar % 4 === 0) {
      const corpGlassNotes =
        barIndex === 4 || barIndex === 5
          ? [698.46, 880.00, 1046.50, 1174.66] // F5, A5, C6, D6 lift during Fmaj9/Cadd9
          : [587.33, 698.46, 880.00, 1046.50]; // D5, F5, A5, C6
      const gIdx = Math.floor(stepInBar / 4) % corpGlassNotes.length;
      playPluck(ac, corpGlassNotes[gIdx], time, 0.28, buses.oppInfil, 'sine', true);
    }
    if (stepInBar % 2 === 1) {
      const alarmFreq = stepInBar % 4 === 1 ? 880.00 : 659.25;
      playAlarmSynth(ac, alarmFreq, time, buses.oppAlarm, 1900);
    }

    // 3. Climax Kick
    if (stepInBar % 4 === 0) {
      playKick(ac, time, buses.climax, 115, 38);
    }
  },
};

// ==========================================
// CORP CLASSIC: "Boardroom" (C Lydian, 8-Bar A/B @ 108 BPM)
// ==========================================
const CORP_CLASSIC_BARS: readonly ChordBar[] = [
  // Section A (original 4-bar loop)
  { name: 'Cmaj9', notes: [130.81, 196.00, 246.94, 293.66, 329.63], bass: 65.41 },
  { name: 'Em7', notes: [164.81, 196.00, 246.94, 293.66, 392.00], bass: 82.41 },
  { name: 'Fmaj7#11', notes: [174.61, 220.00, 246.94, 329.63, 369.99], bass: 87.31 },
  { name: 'Gsus4', notes: [196.00, 261.63, 293.66, 392.00, 440.00], bass: 98.00 },
  // Section B (Am9 depth -> Lydian D9 shimmer -> Fmaj7#11 -> G6/9 resolution to Cmaj9)
  { name: 'Am9', notes: [110.00, 164.81, 196.00, 246.94, 261.63], bass: 55.00 },
  { name: 'D9', notes: [146.83, 185.00, 220.00, 261.63, 329.63], bass: 73.42 },
  { name: 'Fmaj7#11', notes: [174.61, 220.00, 246.94, 329.63, 369.99], bass: 87.31 },
  { name: 'G6/9', notes: [196.00, 246.94, 293.66, 329.63, 440.00], bass: 98.00 },
];

const CORP_CLASSIC: MusicTrack = {
  id: 'corp-classic',
  name: 'Boardroom',
  side: 'corp',
  bpm: 108,
  bars: CORP_CLASSIC_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Corp)
    if (stepInBar === 0) {
      playEvolvingChord(ac, chord.notes, time, barDuration, buses.pad, 'sine');
    }
    // Moog / SH-101 Corporate Bass on quarter beats with octave bounce on beats 2 & 4
    if (stepInBar % 4 === 0) {
      const isQuarterBeat = stepInBar === 4 || stepInBar === 12;
      const noteFreq = isQuarterBeat ? chord.bass * 2.0 : chord.bass;
      playCorpMoogBass(ac, noteFreq, time, 0.28, buses.bass);
    } else if (barIndex === 7 && stepInBar === 14) {
      // Subtle turnaround pickup on the last eighth note back into Cmaj9
      playCorpMoogBass(ac, chord.bass * 1.5, time, 0.16, buses.bass);
    }
    // Pristine glass ostinato chimes: ascending in Section A, mirroring cascade in Section B
    if (stepInBar % 2 === 0) {
      const corpNotes = chord.notes.map(n => n * 2);
      const stepIdx = Math.floor(stepInBar / 2);
      const note = isSectionB
        ? corpNotes[[4, 3, 2, 1, 0, 2, 3, 4][stepIdx % 8]]
        : corpNotes[stepIdx % corpNotes.length];
      playPluck(ac, note, time, 0.25, buses.lead, 'sine', true, 0.14);
    }

    // 2. Opponent Infiltration Stems (Runner invading Corp audio space, balanced & tamed)
    if (stepInBar % 4 === 3) {
      playNoiseTick(ac, time, buses.oppTick, 0.035);
    }
    if (stepInBar === 6 || stepInBar === 14) {
      const acidNotes = [155.56, 196.00, 233.08, 261.63]; // Eb3, G3, Bb3, C4
      const aIdx = (barIndex + (stepInBar === 14 && isSectionB ? 1 : 0)) % acidNotes.length;
      playTamedAcidSaw(ac, acidNotes[aIdx], time, 0.16, buses.oppInfil);
    }
    if (stepInBar >= 8 && stepInBar <= 11) {
      const runnerBreachNotes = [523.25, 622.25, 783.99, 932.33]; // C5, Eb5, G5, Bb5
      playTamedBreachLead(ac, runnerBreachNotes[stepInBar - 8], time, 0.09, buses.oppAlarm);
    }

    // 3. Climax Kick
    if (stepInBar % 4 === 0) {
      playKick(ac, time, buses.climax, 130, 45);
    }
  },
};

export const RUNNER_TRACKS: readonly MusicTrack[] = [RUNNER_CLASSIC];
export const CORP_TRACKS: readonly MusicTrack[] = [CORP_CLASSIC];
export const ALL_TRACKS: readonly MusicTrack[] = [...RUNNER_TRACKS, ...CORP_TRACKS];

export function getTracksForSide(side: SideCode): readonly MusicTrack[] {
  return side === 'runner' ? RUNNER_TRACKS : CORP_TRACKS;
}

export function findTrackById(id: string): MusicTrack | undefined {
  return ALL_TRACKS.find(t => t.id === id);
}
