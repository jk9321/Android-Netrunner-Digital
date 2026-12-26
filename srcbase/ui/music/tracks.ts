import type { SideCode } from '../../core/types/card';
import type { ChordBar, MusicTrack } from './types';
import {
  playAlarmSynth,
  playAnvilPulse,
  playBass,
  playBrushedHat,
  playClockTick,
  playCorpMoogBass,
  playEvolvingChord,
  playHbCelesta,
  playHbEscapement,
  playHbHarpsichord,
  playHbIceHalo,
  playHbMechHat,
  playHbSeqBass,
  playHollowGlassPad,
  playIndustrialSlam,
  playJintekiPulseBass,
  playKick,
  playKotoPluck,
  playModularDot,
  playNbnBroadcastPad,
  playNbnClap,
  playNbnJingleLead,
  playNbnSynthBass,
  playNbnTickerBlip,
  playNoirBass,
  playNoirLead,
  playNoiseTick,
  playPluck,
  playPunkFuzzBass,
  playPunkFuzzLead,
  playPunkPowerChord,
  playPunkSnare,
  playRhodesChord,
  playRimshot,
  playShaperModBass,
  playShaperPrismPad,
  playShaperSnap,
  playShaperSparkleLead,
  playTamedAcidSaw,
  playTamedBreachLead,
  playWeylandBrassPad,
  playWeylandHornLead,
  playWeylandSubStomp,
  playZenBell,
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

// ==========================================
// CORP JINTEKI-FLAVORED: "Glass Garden" (E Hirajoshi, 8-Bar A/B @ 98 BPM)
// ==========================================
const CORP_JINTEKI_BARS: readonly ChordBar[] = [
  // Section A: serene Hirajoshi stillness hiding razor tension
  { name: 'Em(add9)', notes: [164.81, 246.94, 369.99, 392.00, 493.88], bass: 82.41 },
  { name: 'Cmaj7', notes: [130.81, 196.00, 246.94, 329.63, 392.00], bass: 65.41 },
  { name: 'Em/G', notes: [196.00, 246.94, 329.63, 369.99, 493.88], bass: 98.00 },
  { name: 'B(b9)sus', notes: [123.47, 185.00, 261.63, 329.63, 369.99], bass: 61.74 },
  // Section B: deeper bio-lab expanse -> luminous shimmer -> tense turnaround to Em
  { name: 'Am9', notes: [110.00, 164.81, 196.00, 246.94, 329.63], bass: 55.00 },
  { name: 'Cmaj7#11', notes: [130.81, 196.00, 246.94, 369.99, 392.00], bass: 65.41 },
  { name: 'Gmaj7', notes: [98.00, 146.83, 196.00, 246.94, 369.99], bass: 49.00 },
  { name: 'B7b9sus', notes: [123.47, 185.00, 261.63, 369.99, 392.00], bass: 61.74 },
];

// Featured zen singing-bowl melody across all 8 bars (audible even at 0-0)
const JINTEKI_BELL_NOTES = [
  659.25, // Bar 1: E5
  783.99, // Bar 2: G5
  739.99, // Bar 3: F#5
  523.25, // Bar 4: C5
  880.00, // Bar 5: A5
  739.99, // Bar 6: F#5
  987.77, // Bar 7: B5
  1046.50, // Bar 8: C6
] as const;

const JINTEKI_KOTO_A: Readonly<Record<number, number>> = {
  0: 4,
  3: 2,
  6: 3,
  10: 1,
  12: 2,
};

const JINTEKI_KOTO_B: Readonly<Record<number, number>> = {
  0: 4,
  2: 3,
  4: 2,
  6: 4,
  8: 3,
  10: 1,
  12: 2,
  14: 4,
};

const CORP_JINTEKI: MusicTrack = {
  id: 'corp-jinteki',
  name: 'Glass Garden',
  side: 'corp',
  factionFlavor: 'jinteki',
  bpm: 98,
  bars: CORP_JINTEKI_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Jinteki)
    // Pad: hollow mid-register glass swell + zen singing bowl so 0-0 has unmistakable identity
    if (stepInBar === 0) {
      playHollowGlassPad(ac, chord.notes, time, barDuration, buses.pad);
      playZenBell(ac, JINTEKI_BELL_NOTES[barIndex], time, 1.55, buses.pad, 0.068);
    } else if (stepInBar === 10) {
      playZenBell(ac, chord.notes[2] * 2, time, 0.85, buses.pad, 0.036);
    }

    // Bass (Corp >= 3): ceremonial hypnotic pulse (1, dotted-2, 3.5) + bar-8 turnaround
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10) {
      const freq = stepInBar === 10 ? chord.bass * 1.5 : chord.bass;
      playJintekiPulseBass(ac, freq, time, stepInBar === 0 ? 0.42 : 0.28, buses.bass);
    } else if (barIndex === 7 && stepInBar === 14) {
      playJintekiPulseBass(ac, chord.bass * 2.0, time, 0.22, buses.bass);
    }

    // Lead (Corp >= 5): sparse koto phrase in A, rippling answering figure in B
    const kotoMap = isSectionB ? JINTEKI_KOTO_B : JINTEKI_KOTO_A;
    const noteIdx = kotoMap[stepInBar];
    if (noteIdx !== undefined) {
      playKotoPluck(ac, chord.notes[noteIdx] * 2, time, isSectionB ? 0.34 : 0.46, buses.lead, 0.13);
    } else if (barIndex === 3 && stepInBar === 14) {
      // Crisp grace-note pickup into Section B
      playKotoPluck(ac, chord.notes[4] * 2, time, 0.28, buses.lead, 0.11);
    }

    // 2. Opponent Infiltration Stems (Runner invading Jinteki's E Hirajoshi space)
    if (stepInBar === 3 || stepInBar === 7 || stepInBar === 11 || stepInBar === 14) {
      playNoiseTick(ac, time, buses.oppTick, 0.035);
    }
    if (stepInBar === 6 || stepInBar === 14) {
      // Tense E-minor / tritone acid accents (E3, G3, Bb3, B3)
      const acidNotes = [164.81, 196.00, 233.08, 246.94];
      const aIdx = (barIndex + (stepInBar === 14 && isSectionB ? 1 : 0)) % acidNotes.length;
      playTamedAcidSaw(ac, acidNotes[aIdx], time, 0.18, buses.oppInfil);
    }
    if (stepInBar >= 8 && stepInBar <= 11) {
      // Urgent E-minor breach lead (E5, G5, B5, D6)
      const breachNotes = [659.25, 783.99, 987.77, 1174.66];
      playTamedBreachLead(ac, breachNotes[stepInBar - 8], time, 0.1, buses.oppAlarm);
    }

    // 3. Climax Kick (deep taiko-like pulse with double-hit heartbeat on turnaround bars)
    if (stepInBar % 4 === 0 || ((barIndex === 3 || barIndex === 7) && stepInBar === 14)) {
      playKick(ac, time, buses.climax, 118, 38);
    }
  },
};

// ==========================================
// RUNNER ANARCH-FLAVORED: "Redline" (E Minor/Phrygian Punk, 8-Bar A/B @ 140 BPM)
// ==========================================
const RUNNER_ANARCH_BARS: readonly ChordBar[] = [
  // Section A: raw power-chord grind (E5 -> F5 -> G5 -> F5)
  { name: 'E5', notes: [164.81, 246.94, 329.63, 392.00, 493.88], bass: 82.41 },
  { name: 'F5', notes: [174.61, 261.63, 349.23, 440.00, 523.25], bass: 87.31 },
  { name: 'G5', notes: [196.00, 293.66, 392.00, 493.88, 587.33], bass: 98.00 },
  { name: 'F5', notes: [174.61, 261.63, 349.23, 392.00, 523.25], bass: 87.31 },
  // Section B: defiant punk chorus lift (A5 -> C5 -> D5 -> B5) slamming back into E5
  { name: 'A5', notes: [110.00, 164.81, 220.00, 261.63, 329.63], bass: 55.00 },
  { name: 'C5', notes: [130.81, 196.00, 261.63, 329.63, 392.00], bass: 65.41 },
  { name: 'D5', notes: [146.83, 220.00, 293.66, 349.23, 440.00], bass: 73.42 },
  { name: 'B5', notes: [123.47, 185.00, 246.94, 293.66, 369.99], bass: 61.74 },
];

const ANARCH_RIFF_A: Readonly<Record<number, number>> = {
  0: 2,
  3: 3,
  4: 2,
  6: 4,
  8: 3,
  10: 2,
  12: 4,
  14: 3,
};

const ANARCH_RIFF_B: Readonly<Record<number, number>> = {
  0: 4,
  2: 4,
  4: 3,
  6: 4,
  8: 2,
  10: 3,
  12: 4,
  14: 4,
};

const RUNNER_ANARCH: MusicTrack = {
  id: 'runner-anarch',
  name: 'Redline',
  side: 'runner',
  factionFlavor: 'anarch',
  bpm: 140,
  bars: RUNNER_ANARCH_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, buses }) {
    // 1. My Home Stems (Anarch — overdriven basement punk)
    // Pad (0-0): distorted rhythm guitar power-chord chugs (open on 0, 6, 12; palm-muted in between)
    if (stepInBar % 2 === 0) {
      const openAccent = stepInBar === 0 || stepInBar === 6 || stepInBar === 12 || (barIndex === 7 && stepInBar === 14);
      const chordRoot = chord.notes[0];
      playPunkPowerChord(
        ac,
        chordRoot,
        time,
        openAccent ? 0.24 : 0.105,
        buses.pad,
        !openAccent,
        openAccent ? 0.088 : 0.064,
      );
    }

    // Bass (Runner >= 3): relentless pick-driven fuzz bass locking with the guitar accents
    if (stepInBar % 2 === 0) {
      const accent = stepInBar === 0 || stepInBar === 6 || stepInBar === 12;
      let freq = chord.bass;
      if ((barIndex === 3 || barIndex === 7) && stepInBar === 12) freq = chord.bass * 1.5;
      else if ((barIndex === 3 || barIndex === 7) && stepInBar === 14) freq = chord.bass * 2.0;
      else if (isSectionB && stepInBar === 14) freq = chord.bass * 1.5;
      playPunkFuzzBass(ac, freq, time, accent ? 0.19 : 0.14, buses.bass, accent);
    }

    // Lead (Runner >= 5): snarling fuzz-pedal punk guitar hook, rising higher in Section B
    const riffMap = isSectionB ? ANARCH_RIFF_B : ANARCH_RIFF_A;
    const riffIdx = riffMap[stepInBar];
    const leadMult = isSectionB ? 2.0 : 1.5;
    if (riffIdx !== undefined) {
      const freq = isSectionB ? chord.notes[riffIdx] * 2.0 : chord.notes[riffIdx];
      playPunkFuzzLead(ac, freq, time, 0.16, buses.lead, isSectionB ? 0.098 : 0.092);
    } else if ((barIndex === 5 || barIndex === 7) && (stepInBar === 13 || stepInBar === 15)) {
      // Raw double-time fret shred into the turnaround
      const fillFreq = (stepInBar === 13 ? chord.notes[3] : chord.notes[4]) * leadMult;
      playPunkFuzzLead(ac, fillFreq, time, 0.1, buses.lead, 0.095);
    }

    // 2. Opponent Infiltration Stems (Cold sterile Corp invading Anarch's punk space)
    if (stepInBar % 2 === 0) {
      playClockTick(ac, time, buses.oppTick, 1080, 0.06);
    }
    if (stepInBar % 4 === 0) {
      const corpGlass =
        barIndex === 4 || barIndex === 5
          ? [880.00, 987.77, 1174.66, 1318.51] // A5, B5, D6, E6
          : [659.25, 783.99, 987.77, 1174.66]; // E5, G5, B5, D6
      playPluck(ac, corpGlass[Math.floor(stepInBar / 4) % 4], time, 0.24, buses.oppInfil, 'sine', true);
    }
    if (stepInBar % 2 === 1) {
      const highAlarm = isSectionB ? 1174.66 : 987.77; // D6 in B, B5 in A
      const alarmFreq = stepInBar % 4 === 1 ? highAlarm : 659.25; // E5
      playAlarmSynth(ac, alarmFreq, time, buses.oppAlarm, 2100);
    }

    // 3. Climax Drums (driving punk kick + raw backbeat snare on 2 & 4, not EDM 4-on-the-floor)
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 10) {
      playKick(ac, time, buses.climax, 130, 40);
    }
    if (stepInBar === 4 || stepInBar === 12 || (barIndex === 7 && (stepInBar === 14 || stepInBar === 15))) {
      playPunkSnare(ac, time, buses.climax, barIndex === 7 && stepInBar >= 14 ? 0.14 : 0.18);
    }
  },
};

// ==========================================
// CORP NBN-FLAVORED: "Prime Time" (Bb Major/Lydian Broadcast Synth-Pop, 8-Bar A/B @ 118 BPM)
// ==========================================
const CORP_NBN_BARS: readonly ChordBar[] = [
  // Section A: glossy prime-time broadcast sheen (Bbmaj9 -> Gm9 -> Ebmaj9 -> F9sus4)
  { name: 'Bbmaj9', notes: [116.54, 174.61, 220.00, 261.63, 293.66], bass: 58.27 },
  { name: 'Gm9', notes: [98.00, 146.83, 174.61, 220.00, 233.08], bass: 49.00 },
  { name: 'Ebmaj9', notes: [155.56, 233.08, 293.66, 349.23, 392.00], bass: 77.78 },
  { name: 'F9sus4', notes: [174.61, 233.08, 261.63, 392.00, 440.00], bass: 87.31 },
  // Section B: breaking-news pivot -> smooth ii-V broadcast cadence back to Bbmaj9
  { name: 'Dm9', notes: [146.83, 220.00, 261.63, 329.63, 349.23], bass: 73.42 },
  { name: 'Gm11', notes: [98.00, 146.83, 174.61, 261.63, 293.66], bass: 49.00 },
  { name: 'Cm9', notes: [130.81, 196.00, 233.08, 293.66, 311.13], bass: 65.41 },
  { name: 'F13', notes: [174.61, 220.00, 311.13, 392.00, 587.33], bass: 87.31 },
];

const NBN_HOOK_A: Readonly<Record<number, number>> = {
  0: 4,
  2: 3,
  4: 4,
  7: 2,
  10: 3,
  12: 4,
};

const NBN_HOOK_B: Readonly<Record<number, number>> = {
  0: 4,
  2: 4,
  4: 3,
  6: 4,
  8: 2,
  10: 3,
  12: 4,
  14: 3,
};

const CORP_NBN: MusicTrack = {
  id: 'corp-nbn',
  name: 'Prime Time',
  side: 'corp',
  factionFlavor: 'nbn',
  bpm: 118,
  bars: CORP_NBN_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (NBN — glossy neon broadcast & telemetry)
    // Pad (0-0): airy broadcast poly-synth + crisp "breaking news" telemetry ticker
    if (stepInBar === 0) {
      playNbnBroadcastPad(ac, chord.notes, time, barDuration, buses.pad);
      playNbnTickerBlip(ac, chord.notes[4] * 2, time, 0.24, buses.pad, 0.044);
    } else if (stepInBar === 3) {
      playNbnTickerBlip(ac, chord.notes[3] * 2, time, 0.16, buses.pad, 0.032);
    } else if (stepInBar === 6) {
      playNbnTickerBlip(ac, chord.notes[4] * 2, time, 0.18, buses.pad, 0.036);
    } else if (stepInBar === 12) {
      playNbnTickerBlip(ac, chord.notes[2] * 2, time, 0.22, buses.pad, 0.038);
    }

    // Bass (Corp >= 3): infectious octave-jumping synth-pop groove + bar-8 turnaround
    if (barIndex === 7 && (stepInBar === 12 || stepInBar === 14 || stepInBar === 15)) {
      const mult = stepInBar === 12 ? 1.0 : stepInBar === 14 ? 1.5 : 2.0;
      playNbnSynthBass(ac, chord.bass * mult, time, 0.15, buses.bass, stepInBar === 15);
    } else if (stepInBar === 0 || stepInBar === 2 || stepInBar === 6 || stepInBar === 8 || stepInBar === 10 || stepInBar === 14) {
      const freq =
        stepInBar === 2 || stepInBar === 6 || stepInBar === 10
          ? chord.bass * 2.0
          : stepInBar === 14
            ? chord.bass * 1.5
            : chord.bass;
      playNbnSynthBass(ac, freq, time, 0.19, buses.bass, stepInBar === 0 || stepInBar === 6);
    }

    // Lead (Corp >= 5): glossy FM-bell broadcast jingle hook with Section B fanfare
    const hookMap = isSectionB ? NBN_HOOK_B : NBN_HOOK_A;
    const hookIdx = hookMap[stepInBar];
    if (hookIdx !== undefined) {
      playNbnJingleLead(ac, chord.notes[hookIdx] * 2, time, 0.24, buses.lead, isSectionB ? 0.12 : 0.11);
    } else if ((barIndex === 5 || barIndex === 7) && (stepInBar === 13 || stepInBar === 15)) {
      const note = (stepInBar === 13 ? chord.notes[4] : chord.notes[3]) * 2;
      playNbnJingleLead(ac, note, time, 0.15, buses.lead, 0.11);
    }

    // 2. Opponent Infiltration Stems (Runner pirate signal hijacking Bb Major with Bb Minor)
    if (stepInBar === 3 || stepInBar === 11 || stepInBar === 15) {
      playNoiseTick(ac, time, buses.oppTick, 0.038);
    }
    if (stepInBar === 6 || stepInBar === 14) {
      // Pirate Bb-minor acid accents (Db3, F3, Ab3, Bb3)
      const acidNotes = [138.59, 174.61, 207.65, 233.08];
      const aIdx = (barIndex + (stepInBar === 14 && isSectionB ? 1 : 0)) % acidNotes.length;
      playTamedAcidSaw(ac, acidNotes[aIdx], time, 0.16, buses.oppInfil);
    }
    if (stepInBar >= 8 && stepInBar <= 11) {
      // Signal-hijack breach burst (Bb4, Db5, F5, Ab5)
      const breachNotes = [466.16, 554.37, 698.46, 830.61];
      playTamedBreachLead(ac, breachNotes[stepInBar - 8], time, 0.095, buses.oppAlarm);
    }

    // 3. Climax Drums (gleaming 4-on-the-floor studio kick + crisp synth-pop clap on 2 & 4)
    if (stepInBar % 4 === 0) {
      playKick(ac, time, buses.climax, 128, 42);
    }
    if (stepInBar === 4 || stepInBar === 12 || (barIndex === 7 && stepInBar === 14)) {
      playNbnClap(ac, time, buses.climax, barIndex === 7 && stepInBar === 14 ? 0.095 : 0.125);
    }
  },
};

// ==========================================
// RUNNER CRIMINAL-FLAVORED: "Velvet Heist" (G Dorian Neo-Noir Groove, 8-Bar A/B @ 114 BPM)
// ==========================================
const RUNNER_CRIMINAL_BARS: readonly ChordBar[] = [
  // Section A: slinky Dorian lounge pocket (Gm9 -> C13 -> Gm9 -> D7#9)
  { name: 'Gm9', notes: [98.00, 146.83, 174.61, 220.00, 233.08], bass: 49.00 },
  { name: 'C13', notes: [130.81, 164.81, 233.08, 293.66, 440.00], bass: 65.41 },
  { name: 'Gm9', notes: [98.00, 174.61, 220.00, 233.08, 293.66], bass: 49.00 },
  { name: 'D7#9', notes: [146.83, 185.00, 261.63, 349.23, 440.00], bass: 73.42 },
  // Section B: cinematic vault approach -> smoky noir dominant back into Gm9
  { name: 'Ebmaj9', notes: [155.56, 233.08, 293.66, 349.23, 392.00], bass: 77.78 },
  { name: 'Dm9', notes: [146.83, 220.00, 261.63, 329.63, 349.23], bass: 73.42 },
  { name: 'Cm9', notes: [130.81, 196.00, 233.08, 293.66, 311.13], bass: 65.41 },
  { name: 'D7alt', notes: [146.83, 185.00, 261.63, 311.13, 466.16], bass: 73.42 },
];

const CRIMINAL_HOOK_A: Readonly<Record<number, number>> = {
  0: 4,
  3: 3,
  6: 2,
  10: 3,
  12: 4,
};

const CRIMINAL_HOOK_B: Readonly<Record<number, number>> = {
  0: 4,
  2: 3,
  4: 4,
  7: 2,
  10: 3,
  12: 4,
  14: 2,
};

const RUNNER_CRIMINAL: MusicTrack = {
  id: 'runner-criminal',
  name: 'Velvet Heist',
  side: 'runner',
  factionFlavor: 'criminal',
  bpm: 114,
  bars: RUNNER_CRIMINAL_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Criminal — sleek rain-slicked neo-noir heist)
    // Pad (0-0): warm Fender Rhodes jazz comping + brushed jazz hi-hat whisper
    if (stepInBar === 0) {
      playRhodesChord(ac, chord.notes, time, barDuration * 0.88, buses.pad, 0.044);
    } else if (stepInBar === 10) {
      playRhodesChord(ac, chord.notes.slice(1), time, barDuration * 0.34, buses.pad, 0.028);
    }
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
      playBrushedHat(ac, time, buses.pad, stepInBar === 6 ? 0.032 : 0.022, stepInBar === 6);
    }

    // Bass (Runner >= 3): slinky upright/fretless walking noir bassline
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 11 || stepInBar === 14) {
      let freq = chord.bass;
      if (stepInBar === 6) freq = chord.bass * 1.5;
      else if (stepInBar === 11) freq = chord.bass * 2.0;
      else if (stepInBar === 14) freq = barIndex === 3 || barIndex === 7 ? chord.bass * 1.5 : chord.bass * 1.335;
      playNoirBass(ac, freq, time, stepInBar === 0 ? 0.36 : 0.24, buses.bass, stepInBar === 0 || stepInBar === 8);
    }

    // Lead (Runner >= 5): silky vibrato spy-brass noir melody with cool lounge phrasing
    const hookMap = isSectionB ? CRIMINAL_HOOK_B : CRIMINAL_HOOK_A;
    const hookIdx = hookMap[stepInBar];
    if (hookIdx !== undefined) {
      const dur = stepInBar === 0 || stepInBar === 12 ? 0.48 : 0.3;
      playNoirLead(ac, chord.notes[hookIdx] * 2, time, dur, buses.lead, isSectionB ? 0.12 : 0.11);
    }

    // 2. Opponent Infiltration Stems (Cold Corp vault security closing in on G Dorian)
    if (stepInBar % 2 === 0) {
      playClockTick(ac, time, buses.oppTick, 1020, 0.055);
    }
    if (stepInBar % 4 === 0) {
      const corpGlass =
        barIndex === 4 || barIndex === 5
          ? [783.99, 932.33, 1046.50, 1174.66] // G5, Bb5, C6, D6
          : [783.99, 932.33, 1174.66, 1396.91]; // G5, Bb5, D6, F6
      playPluck(ac, corpGlass[Math.floor(stepInBar / 4) % 4], time, 0.26, buses.oppInfil, 'sine', true);
    }
    if (stepInBar % 2 === 1) {
      const highAlarm = isSectionB ? 932.33 : 587.33; // Bb5 in B, D5 in A
      const alarmFreq = stepInBar % 4 === 1 ? highAlarm : 783.99; // G5
      playAlarmSynth(ac, alarmFreq, time, buses.oppAlarm, 1950);
    }

    // 3. Climax Drums (sleek heist breakbeat kick + crisp woody rimshot on 2 & 4)
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10) {
      playKick(ac, time, buses.climax, 112, 38);
    }
    if (stepInBar === 4 || stepInBar === 12 || ((barIndex === 3 || barIndex === 7) && stepInBar === 15)) {
      playRimshot(ac, time, buses.climax, stepInBar === 15 ? 0.095 : 0.145);
    }
  },
};

// ==========================================
// CORP WEYLAND-FLAVORED: "Iron Monolith" (C# Minor Industrial Brass, 8-Bar A/B @ 94 BPM)
// ==========================================
const CORP_WEYLAND_BARS: readonly ChordBar[] = [
  // Section A: brutalist monolithic march (C#m -> A(add9) -> F#m7 -> G#sus(b9))
  { name: 'C#m', notes: [138.59, 207.65, 277.18, 329.63, 415.30], bass: 69.30 },
  { name: 'A(add9)', notes: [110.00, 164.81, 220.00, 246.94, 277.18], bass: 55.00 },
  { name: 'F#m7', notes: [92.50, 138.59, 185.00, 220.00, 329.63], bass: 92.50 },
  { name: 'G#sus(b9)', notes: [103.83, 155.56, 207.65, 220.00, 277.18], bass: 51.91 },
  // Section B: orbital steel power -> menacing tritone shadow -> crushing turnaround
  { name: 'E5', notes: [164.81, 246.94, 329.63, 415.30, 493.88], bass: 82.41 },
  { name: 'B(add4)', notes: [123.47, 185.00, 246.94, 311.13, 329.63], bass: 61.74 },
  { name: 'Amaj7#11', notes: [110.00, 164.81, 220.00, 311.13, 329.63], bass: 55.00 },
  { name: 'G#5(b9)', notes: [103.83, 155.56, 207.65, 220.00, 311.13], bass: 51.91 },
];

const WEYLAND_HORN_A: Readonly<Record<number, number>> = {
  0: 4,
  6: 3,
  8: 2,
  12: 4,
};

const WEYLAND_HORN_B: Readonly<Record<number, number>> = {
  0: 4,
  4: 3,
  6: 4,
  8: 2,
  12: 3,
  14: 4,
};

const CORP_WEYLAND: MusicTrack = {
  id: 'corp-weyland',
  name: 'Iron Monolith',
  side: 'corp',
  factionFlavor: 'weyland-consortium',
  bpm: 94,
  bars: CORP_WEYLAND_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Weyland — colossal brutalist steel & dark brass)
    // Pad (0-0): Blade-Runner brass swells + metallic steel-girder anvil chimes
    if (stepInBar === 0) {
      playWeylandBrassPad(ac, chord.notes, time, barDuration, buses.pad);
      playAnvilPulse(ac, chord.notes[2], time, 0.72, buses.pad, 0.056);
    } else if (stepInBar === (barIndex % 2 === 0 ? 12 : 10)) {
      playAnvilPulse(ac, chord.notes[4], time, 0.42, buses.pad, 0.038);
    }

    // Bass (Corp >= 3): seismic industrial sub-stomps with iron overdrive growl
    if (barIndex === 7 && (stepInBar === 12 || stepInBar === 14)) {
      playWeylandSubStomp(ac, stepInBar === 14 ? chord.bass * 1.5 : chord.bass, time, 0.28, buses.bass, true);
    } else if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 12) {
      const freq = stepInBar === 6 ? chord.bass * 2.0 : chord.bass;
      playWeylandSubStomp(ac, freq, time, stepInBar === 0 ? 0.52 : 0.32, buses.bass, stepInBar === 0 || stepInBar === 8);
    }

    // Lead (Corp >= 5): commanding low-mid brass horn fanfare in A, soaring villainous register in B
    const hornMap = isSectionB ? WEYLAND_HORN_B : WEYLAND_HORN_A;
    const hornIdx = hornMap[stepInBar];
    if (hornIdx !== undefined) {
      const freq = isSectionB && barIndex !== 4 ? chord.notes[hornIdx] * 2 : chord.notes[hornIdx];
      const dur = stepInBar === 0 || stepInBar === 12 ? 0.62 : 0.36;
      playWeylandHornLead(ac, freq, time, dur, buses.lead, isSectionB ? 0.1 : 0.095);
    }

    // 2. Opponent Infiltration Stems (Runner cutting torches on Weyland's C# Minor vault)
    if (stepInBar === 3 || stepInBar === 7 || stepInBar === 11 || stepInBar === 15) {
      playNoiseTick(ac, time, buses.oppTick, 0.038);
    }
    if (stepInBar === 6 || stepInBar === 14) {
      // Tense C#-minor / tritone acid accents (C#3, E3, G3, G#3)
      const acidNotes = [138.59, 164.81, 196.00, 207.65];
      const aIdx = (barIndex + (stepInBar === 14 && isSectionB ? 1 : 0)) % acidNotes.length;
      playTamedAcidSaw(ac, acidNotes[aIdx], time, 0.18, buses.oppInfil);
    }
    if (stepInBar >= 8 && stepInBar <= 11) {
      // Urgent C#-minor breach burst (C#5, E5, G#5, B5)
      const breachNotes = [554.37, 659.25, 830.61, 987.77];
      playTamedBreachLead(ac, breachNotes[stepInBar - 8], time, 0.105, buses.oppAlarm);
    }

    // 3. Climax Percussion (seismic war-drum kick + hydraulic industrial slam on 2 & 4)
    if (stepInBar % 4 === 0) {
      playKick(ac, time, buses.climax, 105, 32);
    }
    if (stepInBar === 4 || stepInBar === 12 || ((barIndex === 3 || barIndex === 7) && stepInBar === 14)) {
      playIndustrialSlam(ac, time, buses.climax, stepInBar === 14 ? 0.13 : 0.165);
    }
  },
};

// ==========================================
// RUNNER SHAPER-FLAVORED: "Prism Loom" (A Mixolydian Modular Synth, 8-Bar A/B @ 122 BPM)
// ==========================================
const RUNNER_SHAPER_BARS: readonly ChordBar[] = [
  // Section A: bright modular discovery (A(add9) -> Gmaj9 -> Dmaj9 -> Esus4)
  { name: 'A(add9)', notes: [110.00, 164.81, 246.94, 277.18, 329.63], bass: 55.00 },
  { name: 'Gmaj9', notes: [98.00, 146.83, 220.00, 246.94, 369.99], bass: 98.00 },
  { name: 'Dmaj9', notes: [146.83, 220.00, 277.18, 329.63, 369.99], bass: 73.42 },
  { name: 'Esus4', notes: [164.81, 246.94, 293.66, 329.63, 440.00], bass: 82.41 },
  // Section B: workshop flow state -> iridescent prism -> euphoric cadence back to A(add9)
  { name: 'F#m11', notes: [92.50, 138.59, 164.81, 220.00, 246.94], bass: 92.50 },
  { name: 'Dmaj7#11', notes: [146.83, 220.00, 277.18, 369.99, 415.30], bass: 73.42 },
  { name: 'Bm9', notes: [123.47, 185.00, 220.00, 277.18, 293.66], bass: 61.74 },
  { name: 'E9sus4', notes: [164.81, 246.94, 293.66, 369.99, 440.00], bass: 82.41 },
];

const SHAPER_LEAD_A: Readonly<Record<number, number>> = {
  0: 2,
  2: 3,
  4: 4,
  6: 3,
  8: 4,
  9: 2,
  12: 3,
  14: 4,
};

const SHAPER_LEAD_B: Readonly<Record<number, number>> = {
  0: 4,
  2: 3,
  3: 4,
  6: 2,
  8: 3,
  10: 4,
  12: 3,
  13: 4,
  14: 2,
  15: 4,
};

const RUNNER_SHAPER: MusicTrack = {
  id: 'runner-shaper',
  name: 'Prism Loom',
  side: 'runner',
  factionFlavor: 'shaper',
  bpm: 122,
  bars: RUNNER_SHAPER_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Shaper — sunlit modular synth & holographic workshop)
    // Pad (0-0): iridescent prism pad + 3-against-4 polyrhythmic modular sequencer dots
    if (stepInBar === 0) {
      playShaperPrismPad(ac, chord.notes, time, barDuration, buses.pad);
    }
    if (stepInBar % 3 === 0) {
      const dotCycle = [2, 4, 3, 4, 1, 3];
      const dIdx = dotCycle[(Math.floor(stepInBar / 3) + barIndex) % dotCycle.length];
      playModularDot(ac, chord.notes[dIdx] * 2, time, 0.2, buses.pad, stepInBar === 0 ? 0.046 : 0.036);
    }

    // Bass (Runner >= 3): elastic, buoyant melodic modular bassline
    if (barIndex === 7 && (stepInBar === 12 || stepInBar === 14 || stepInBar === 15)) {
      const mult = stepInBar === 12 ? 1.0 : stepInBar === 14 ? 1.5 : 2.0;
      playShaperModBass(ac, chord.bass * mult, time, 0.16, buses.bass, stepInBar === 15);
    } else if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 8 || stepInBar === 10 || stepInBar === 12 || stepInBar === 14) {
      const freq =
        stepInBar === 3 || stepInBar === 10 || stepInBar === 14
          ? chord.bass * 2.0
          : stepInBar === 6 || stepInBar === 12
            ? chord.bass * 1.5
            : chord.bass;
      playShaperModBass(ac, freq, time, 0.18, buses.bass, stepInBar === 0 || stepInBar === 8);
    }

    // Lead (Runner >= 5): crystalline modular synth cascade lifting in Section B
    const leadMap = isSectionB ? SHAPER_LEAD_B : SHAPER_LEAD_A;
    const leadIdx = leadMap[stepInBar];
    if (leadIdx !== undefined) {
      playShaperSparkleLead(ac, chord.notes[leadIdx] * 2, time, isSectionB ? 0.19 : 0.24, buses.lead, isSectionB ? 0.11 : 0.1);
    }

    // 2. Opponent Infiltration Stems (Cold sterile Corp fourths/fifths invading Shaper's A-Mixolydian light without semitone clashes)
    if (stepInBar % 2 === 0) {
      playClockTick(ac, time, buses.oppTick, 1060, 0.055);
    }
    if (stepInBar % 4 === 0) {
      const corpGlass =
        barIndex === 4 || barIndex === 5
          ? [554.37, 659.25, 880.00, 987.77] // C#5, E5, A5, B5 (clean over F#m11 / Dmaj7#11)
          : [440.00, 493.88, 659.25, 880.00]; // A4, B4, E5, A5 (sterile Corp fourths/fifths, no C/C# clash)
      playPluck(ac, corpGlass[Math.floor(stepInBar / 4) % 4], time, 0.25, buses.oppInfil, 'sine', true);
    }
    if (stepInBar % 2 === 1) {
      const highAlarm = isSectionB ? 987.77 : 880.00; // B5 in B, A5 in A (no C6/C# clash)
      const alarmFreq = stepInBar % 4 === 1 ? highAlarm : 659.25; // E5
      playAlarmSynth(ac, alarmFreq, time, buses.oppAlarm, 1750);
    }

    // 3. Climax Drums (bouncy future-bass/IDM kick + crisp futuristic snap on 2 & 4)
    if (stepInBar === 0 || stepInBar === 4 || stepInBar === 8 || stepInBar === 10 || stepInBar === 14) {
      playKick(ac, time, buses.climax, 122, 40);
    }
    if (stepInBar === 4 || stepInBar === 12) {
      playShaperSnap(ac, time, buses.climax, 0.125);
    }
  },
};

// ==========================================
// CORP HAAS-BIOROID-FLAVORED: "Clockwork Logic" (F# Minor Baroque Cybernetics, 8-Bar A/B @ 112 BPM)
// ==========================================
const CORP_HB_BARS: readonly ChordBar[] = [
  // Section A: austere neoclassical symmetry (F#m -> Dmaj7 -> Bm9 -> C#7)
  { name: 'F#m', notes: [185.00, 220.00, 277.18, 369.99, 440.00], bass: 92.50 },
  { name: 'Dmaj7', notes: [146.83, 220.00, 277.18, 369.99, 440.00], bass: 73.42 },
  { name: 'Bm9', notes: [123.47, 185.00, 220.00, 277.18, 293.66], bass: 61.74 },
  { name: 'C#7', notes: [138.59, 207.65, 246.94, 349.23, 415.30], bass: 69.30 },
  // Section B: clinical Baroque elevation -> first-inversion bass walk -> V7b9 snap back to F#m
  { name: 'A(add9)', notes: [110.00, 164.81, 246.94, 277.18, 329.63], bass: 55.00 },
  { name: 'E/G#', notes: [103.83, 164.81, 246.94, 329.63, 415.30], bass: 103.83 },
  { name: 'Bm7/D', notes: [146.83, 185.00, 246.94, 293.66, 369.99], bass: 73.42 },
  { name: 'C#7b9', notes: [138.59, 207.65, 246.94, 293.66, 349.23], bass: 69.30 },
];

// Baroque harpsichord fugue patterns (null = crisp classical rest)
const HB_HARP_A: readonly (number | null)[] = [0, 2, 4, 2, 1, 3, 4, null, 0, 2, 3, 4, 2, 3, 1, null];
const HB_HARP_B: readonly number[] = [4, 2, 3, 1, 4, 3, 2, 0, 1, 2, 3, 4, 3, 2, 4, 2];

const CORP_HB: MusicTrack = {
  id: 'corp-hb',
  name: 'Clockwork Logic',
  side: 'corp',
  factionFlavor: 'haas-bioroid',
  bpm: 112,
  bars: CORP_HB_BARS,
  scheduleStep({ ac, barIndex, stepInBar, isSectionB, chord, time, barDuration, buses }) {
    // 1. My Home Stems (Haas-Bioroid — cold Baroque clockwork & robotic precision)
    // Pad (0-0): whisper-thin icy glass halo + steady Swiss-watch escapement + crystalline Baroque celesta clockwork
    if (stepInBar === 0) {
      playHbIceHalo(ac, chord.notes, time, barDuration, buses.pad);
    }
    if (stepInBar % 2 === 0) {
      playHbEscapement(ac, time, buses.pad, stepInBar % 4 === 0);
      const celPat = [0, 2, 4, 2, 1, 3, 4, 3];
      const nIdx = celPat[Math.floor(stepInBar / 2)];
      playHbCelesta(ac, chord.notes[nIdx] * 2, time, 0.28, buses.pad, stepInBar % 4 === 0 ? 0.062 : 0.042);
    }

    // Bass (Corp >= 3): razor-tight quantized Kraftwerk-style 8th-note sequence
    if (stepInBar % 2 === 0) {
      const seqMults = [1.0, 1.0, 2.0, 1.0, 1.0, 1.5, 2.0, 1.5];
      const sIdx = Math.floor(stepInBar / 2);
      playHbSeqBass(ac, chord.bass * seqMults[sIdx], time, 0.13, buses.bass, stepInBar % 4 === 0);
    }

    // Lead (Corp >= 5): Bach-inspired cyber-harpsichord ostinato (phrased in A, relentless in B)
    const harpIdx = isSectionB ? HB_HARP_B[stepInBar] : HB_HARP_A[stepInBar];
    if (harpIdx !== null) {
      playHbHarpsichord(ac, chord.notes[harpIdx] * 2, time, isSectionB ? 0.14 : 0.18, buses.lead, isSectionB ? 0.095 : 0.088);
    }

    // 2. Opponent Infiltration Stems (Chaotic Runner static & bluesy F#-minor breach)
    if (stepInBar === 3 || stepInBar === 7 || stepInBar === 11 || stepInBar === 14) {
      playNoiseTick(ac, time, buses.oppTick, 0.036);
    }
    if (stepInBar === 6 || stepInBar === 14) {
      // Blue-note F#-minor acid accents (F#3, A3, C4, C#4)
      const acidNotes = [185.00, 220.00, 261.63, 277.18];
      const aIdx = (barIndex + (stepInBar === 14 && isSectionB ? 1 : 0)) % acidNotes.length;
      playTamedAcidSaw(ac, acidNotes[aIdx], time, 0.16, buses.oppInfil);
    }
    if (stepInBar >= 8 && stepInBar <= 11) {
      // Focused F#-minor breach lead (F#4, A4, C#5, E5)
      const breachNotes = [369.99, 440.00, 554.37, 659.25];
      playTamedBreachLead(ac, breachNotes[stepInBar - 8], time, 0.095, buses.oppAlarm);
    }

    // 3. Climax Percussion (quantized robotic 4-on-the-floor kick + crisp servo offbeat hats)
    if (stepInBar % 4 === 0) {
      playKick(ac, time, buses.climax, 125, 40);
    }
    if (stepInBar % 4 === 2 || (barIndex === 7 && stepInBar >= 12)) {
      playHbMechHat(ac, time, buses.climax, barIndex === 7 && stepInBar >= 12 ? 0.08 : 0.1);
    }
  },
};

export const RUNNER_TRACKS: readonly MusicTrack[] = [RUNNER_CLASSIC, RUNNER_ANARCH, RUNNER_CRIMINAL, RUNNER_SHAPER];
export const CORP_TRACKS: readonly MusicTrack[] = [CORP_CLASSIC, CORP_JINTEKI, CORP_NBN, CORP_WEYLAND, CORP_HB];
export const ALL_TRACKS: readonly MusicTrack[] = [...RUNNER_TRACKS, ...CORP_TRACKS];

export function getTracksForSide(side: SideCode): readonly MusicTrack[] {
  return side === 'runner' ? RUNNER_TRACKS : CORP_TRACKS;
}

export function findTrackById(id: string): MusicTrack | undefined {
  return ALL_TRACKS.find(t => t.id === id);
}
