import type { FactionCode, SideCode } from '../../core/types/card';

export interface ChordBar {
  name: string;
  notes: readonly number[];
  bass: number;
}

export interface StemBuses {
  pad: GainNode;
  bass: GainNode;
  lead: GainNode;
  oppTick: GainNode;
  oppInfil: GainNode;
  oppAlarm: GainNode;
  climax: GainNode;
}

export interface StepContext {
  ac: AudioContext;
  /** Global step within the loop: 0 .. (bars.length * 16 - 1). */
  step: number;
  /** Current bar index: 0 .. (bars.length - 1). */
  barIndex: number;
  /** 16th-note step within the current bar: 0 .. 15. */
  stepInBar: number;
  /** True during the second half (B-section) of the progression. */
  isSectionB: boolean;
  chord: ChordBar;
  time: number;
  bpm: number;
  barDuration: number;
  stepDuration: number;
  buses: StemBuses;
}

export interface MusicTrack {
  id: string;
  name: string;
  side: SideCode;
  /** Optional faction flavor tag; keeps tracks in the side pool while allowing future faction matching. */
  factionFlavor?: FactionCode;
  bpm: number;
  bars: readonly ChordBar[];
  scheduleStep: (ctx: StepContext) => void;
}
