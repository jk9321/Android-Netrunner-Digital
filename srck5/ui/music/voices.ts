// Shared Web Audio API synth voices used by BGM tracks.

export function playEvolvingChord(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
  type: OscillatorType = 'sawtooth',
): void {
  freqs.forEach((f, i) => {
    [-3.5, 3.5].forEach(detune => {
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(f, time);
      osc.detune.setValueAtTime(detune, time);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(450, time);
      filter.frequency.linearRampToValueAtTime(1100 + i * 80, time + dur * 0.5);
      filter.frequency.linearRampToValueAtTime(450, time + dur);

      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.025, time + 0.6);
      gain.gain.setValueAtTime(0.025, time + dur - 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(filter).connect(gain).connect(destNode);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    });
  });
}

export function playBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  type: OscillatorType = 'sawtooth',
  cutoff = 350,
): void {
  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, time);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, time);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.14, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + dur + 0.02);
}

export function playCorpMoogBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  // Dual oscillator: Triangle fundamental + subtle Sawtooth 2nd harmonic (audible on laptop speakers)
  const sub = ac.createOscillator();
  const grit = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  sub.type = 'triangle';
  sub.frequency.setValueAtTime(freq, time);

  grit.type = 'sawtooth';
  grit.frequency.setValueAtTime(freq * 2.0, time); // One octave up for speaker presence

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(550, time);
  filter.frequency.exponentialRampToValueAtTime(220, time + dur);
  filter.Q.value = 2.0;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.22, time + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  const subGain = ac.createGain();
  subGain.gain.value = 0.8;
  const gritGain = ac.createGain();
  gritGain.gain.value = 0.25;

  sub.connect(subGain).connect(filter);
  grit.connect(gritGain).connect(filter);
  filter.connect(gain).connect(destNode);

  sub.start(time);
  grit.start(time);
  sub.stop(time + dur + 0.02);
  grit.stop(time + dur + 0.02);
}

export function playTamedAcidSaw(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, time);

  filter.type = 'bandpass';
  filter.Q.value = 2.2;
  filter.frequency.setValueAtTime(700, time);
  filter.frequency.exponentialRampToValueAtTime(320, time + dur);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.08, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + dur + 0.02);
}

export function playTamedBreachLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = 'triangle'; // Smoother than raw saw, cuts cleanly without masking
  osc.frequency.setValueAtTime(freq, time);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1400, time);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.065, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + dur + 0.02);
}

export function playPluck(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  type: OscillatorType = 'triangle',
  harmonic = false,
  customGain = 0.09,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, time);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(customGain, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + dur + 0.02);

  if (harmonic) {
    const overtone = ac.createOscillator();
    const otGain = ac.createGain();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2.0, time);
    otGain.gain.setValueAtTime(customGain * 0.4, time);
    otGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.7);
    overtone.connect(otGain).connect(destNode);
    overtone.start(time);
    overtone.stop(time + dur + 0.02);
  }
}

export function playAlarmSynth(
  ac: AudioContext,
  freq: number,
  time: number,
  destNode: AudioNode,
  cutoff = 1800,
): void {
  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, time);

  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(cutoff, time);
  filter.Q.value = 2.5;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.12, time + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.095);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + 0.1);
}

export function playKick(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  startFreq = 110,
  endFreq = 35,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(startFreq, time);
  osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.12);

  gain.gain.setValueAtTime(0.28, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.15);

  osc.connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + 0.16);
}

export function playClockTick(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  freq = 800,
  vol = 0.06,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, time);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.5, time + 0.02);

  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);

  osc.connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + 0.025);
}

const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

function getNoiseBuffer(ac: AudioContext): AudioBuffer {
  const cached = noiseBuffers.get(ac);
  if (cached) return cached;
  const len = Math.max(1, Math.floor(ac.sampleRate * 0.25));
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(ac, buffer);
  return buffer;
}

export function playNoiseTick(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.04,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const filter = ac.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(4500, time);

  const gain = ac.createGain();
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.028);

  noise.connect(filter).connect(gain).connect(destNode);
  noise.onended = () => gain.disconnect();
  noise.start(time, 0, 0.035);
}

/** Airy, clear mid-register glass pad designed to read cleanly on laptop speakers. */
export function playHollowGlassPad(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  freqs.forEach((f, i) => {
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = i % 2 === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(f, time);
    osc.detune.setValueAtTime(i % 2 === 0 ? -2.5 : 2.5, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(850, time);
    filter.frequency.linearRampToValueAtTime(1650 + i * 110, time + dur * 0.45);
    filter.frequency.linearRampToValueAtTime(850, time + dur);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.032, time + 0.35);
    gain.gain.setValueAtTime(0.032, time + dur - 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  });
}

/** Delicate singing-bowl / metallic zen bell chime with subtle inharmonic shimmer. */
export function playZenBell(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.065,
): void {
  const fundamental = ac.createOscillator();
  const fGain = ac.createGain();
  fundamental.type = 'sine';
  fundamental.frequency.setValueAtTime(freq, time);
  fGain.gain.setValueAtTime(0.0001, time);
  fGain.gain.linearRampToValueAtTime(vol, time + 0.012);
  fGain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  fundamental.connect(fGain).connect(destNode);
  fundamental.start(time);
  fundamental.stop(time + dur + 0.04);

  const partial = ac.createOscillator();
  const pGain = ac.createGain();
  partial.type = 'sine';
  partial.frequency.setValueAtTime(freq * 2.756, time);
  pGain.gain.setValueAtTime(0.0001, time);
  pGain.gain.linearRampToValueAtTime(vol * 0.18, time + 0.008);
  pGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.45);
  partial.connect(pGain).connect(destNode);
  partial.start(time);
  partial.stop(time + dur * 0.5 + 0.04);
}

/** Ceremonial low pulse bass with warm 2nd-harmonic body for small-speaker clarity. */
export function playJintekiPulseBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  const sub = ac.createOscillator();
  const body = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  sub.type = 'sine';
  sub.frequency.setValueAtTime(freq * 1.03, time);
  sub.frequency.exponentialRampToValueAtTime(freq, time + 0.035);

  body.type = 'triangle';
  body.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(520, time);
  filter.frequency.exponentialRampToValueAtTime(190, time + dur);
  filter.Q.value = 1.4;

  const subGain = ac.createGain();
  subGain.gain.value = 0.85;
  const bodyGain = ac.createGain();
  bodyGain.gain.value = 0.32;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(0.22, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  sub.connect(subGain).connect(filter);
  body.connect(bodyGain).connect(filter);
  filter.connect(gain).connect(destNode);

  sub.start(time);
  body.start(time);
  sub.stop(time + dur + 0.03);
  body.stop(time + dur + 0.03);
}

/** Expressive koto-like plucked string with brief attack twang and bright transient. */
export function playKotoPluck(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.13,
): void {
  const stringOsc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  stringOsc.type = 'triangle';
  stringOsc.frequency.setValueAtTime(freq * 1.018, time);
  stringOsc.frequency.exponentialRampToValueAtTime(freq, time + 0.028);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3200, time);
  filter.frequency.exponentialRampToValueAtTime(950, time + dur);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  stringOsc.connect(filter).connect(gain).connect(destNode);
  stringOsc.start(time);
  stringOsc.stop(time + dur + 0.03);

  // Brief bright plectrum transient
  const pick = ac.createOscillator();
  const pFilter = ac.createBiquadFilter();
  const pGain = ac.createGain();
  pick.type = 'sawtooth';
  pick.frequency.setValueAtTime(freq * 2.0, time);
  pFilter.type = 'bandpass';
  pFilter.frequency.setValueAtTime(2400, time);
  pFilter.Q.value = 1.6;
  pGain.gain.setValueAtTime(0.001, time);
  pGain.gain.linearRampToValueAtTime(vol * 0.35, time + 0.004);
  pGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
  pick.connect(pFilter).connect(pGain).connect(destNode);
  pick.start(time);
  pick.stop(time + 0.065);
}

const distortionCurves = new Map<number, Float32Array<ArrayBuffer>>();

function getDistortionCurve(drive: number): Float32Array<ArrayBuffer> {
  const cached = distortionCurves.get(drive);
  if (cached) return cached;
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive);
  }
  distortionCurves.set(drive, curve);
  return curve;
}

/**
 * Overdriven punk power chord (root + 5th + octave summed BEFORE WaveShaper
 * so real intermodulation crunch happens), shaped through a guitar-cab filter.
 */
export function playPunkPowerChord(
  ac: AudioContext,
  rootFreq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  palmMuted = false,
  vol = 0.085,
): void {
  const preMix = ac.createGain();
  preMix.gain.value = palmMuted ? 0.55 : 0.72;

  const shaper = ac.createWaveShaper();
  shaper.curve = getDistortionCurve(palmMuted ? 7 : 12);
  shaper.oversample = 'none';

  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(130, time);

  const cab = ac.createBiquadFilter();
  cab.type = 'lowpass';
  cab.Q.value = palmMuted ? 2.2 : 1.1;
  cab.frequency.setValueAtTime(palmMuted ? 1150 : 2550, time);
  cab.frequency.exponentialRampToValueAtTime(palmMuted ? 380 : 1450, time + dur);

  const out = ac.createGain();
  out.gain.setValueAtTime(0.001, time);
  out.gain.linearRampToValueAtTime(vol, time + 0.006);
  out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  preMix.connect(shaper).connect(hp).connect(cab).connect(out).connect(destNode);

  const partials = [
    { mult: 1.0, detune: -5, type: 'sawtooth' as OscillatorType, level: 0.55 },
    { mult: 1.498, detune: 6, type: 'sawtooth' as OscillatorType, level: 0.45 },
    { mult: 2.0, detune: -8, type: 'sawtooth' as OscillatorType, level: 0.35 },
  ];

  partials.forEach((p, idx) => {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(rootFreq * p.mult, time);
    osc.detune.setValueAtTime(p.detune, time);
    g.gain.value = p.level;
    osc.connect(g).connect(preMix);
    if (idx === 0) osc.onended = () => out.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.025);
  });
}

/** Pick-driven overdriven punk bass with gnarly midrange amp crunch. */
export function playPunkFuzzBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const preMix = ac.createGain();
  preMix.gain.value = accent ? 0.95 : 0.75;

  const sub = ac.createOscillator();
  sub.type = 'sawtooth';
  sub.frequency.setValueAtTime(freq, time);

  const grit = ac.createOscillator();
  grit.type = 'triangle';
  grit.frequency.setValueAtTime(freq * 2.0, time);

  const shaper = ac.createWaveShaper();
  shaper.curve = getDistortionCurve(accent ? 8 : 5);
  shaper.oversample = 'none';

  const cab = ac.createBiquadFilter();
  cab.type = 'lowpass';
  cab.Q.value = 1.6;
  cab.frequency.setValueAtTime(accent ? 1450 : 1050, time);
  cab.frequency.exponentialRampToValueAtTime(280, time + dur);

  const out = ac.createGain();
  out.gain.setValueAtTime(0.001, time);
  out.gain.linearRampToValueAtTime(accent ? 0.165 : 0.14, time + 0.007);
  out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  const sGain = ac.createGain();
  sGain.gain.value = 0.8;
  const gGain = ac.createGain();
  gGain.gain.value = 0.45;

  sub.connect(sGain).connect(preMix);
  grit.connect(gGain).connect(preMix);
  preMix.connect(shaper).connect(cab).connect(out).connect(destNode);

  sub.onended = () => out.disconnect();
  sub.start(time);
  grit.start(time);
  sub.stop(time + dur + 0.025);
  grit.stop(time + dur + 0.025);
}

/** Raw fuzz-pedal punk guitar lead with fret-bend attack and amp cab filter. */
export function playPunkFuzzLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.095,
): void {
  const preMix = ac.createGain();
  preMix.gain.value = 0.85;

  const shaper = ac.createWaveShaper();
  shaper.curve = getDistortionCurve(14);
  shaper.oversample = 'none';

  const mid = ac.createBiquadFilter();
  mid.type = 'bandpass';
  mid.frequency.setValueAtTime(1550, time);
  mid.Q.value = 0.85;

  const out = ac.createGain();
  out.gain.setValueAtTime(0.001, time);
  out.gain.linearRampToValueAtTime(vol, time + 0.008);
  out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  preMix.connect(shaper).connect(mid).connect(out).connect(destNode);

  [-7, 7].forEach((detune, idx) => {
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq * 0.972, time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.022);
    osc.detune.setValueAtTime(detune, time);
    osc.connect(preMix);
    if (idx === 0) osc.onended = () => out.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.025);
  });
}

/** Snappy garage-punk snare (filtered noise crack + punchy drum shell thump). */
export function playPunkSnare(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.17,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(1900, time);
  bp.Q.value = 0.9;

  const nGain = ac.createGain();
  nGain.gain.setValueAtTime(vol, time);
  nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);

  noise.connect(bp).connect(nGain).connect(destNode);
  noise.onended = () => nGain.disconnect();
  noise.start(time, 0, 0.12);

  const shell = ac.createOscillator();
  const sGain = ac.createGain();
  shell.type = 'triangle';
  shell.frequency.setValueAtTime(210, time);
  shell.frequency.exponentialRampToValueAtTime(115, time + 0.055);
  sGain.gain.setValueAtTime(vol * 0.7, time);
  sGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.065);
  shell.connect(sGain).connect(destNode);
  shell.onended = () => sGain.disconnect();
  shell.start(time);
  shell.stop(time + 0.075);
}

/** Glossy prime-time broadcast poly-synth pad with airy upper-mid sheen. */
export function playNbnBroadcastPad(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  freqs.forEach((f, i) => {
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = i < 2 ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(f, time);
    osc.detune.setValueAtTime(i % 2 === 0 ? -4 : 4, time);

    filter.type = 'lowpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(950, time);
    filter.frequency.linearRampToValueAtTime(2150 + i * 120, time + dur * 0.45);
    filter.frequency.linearRampToValueAtTime(950, time + dur);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(i < 2 ? 0.032 : 0.02, time + 0.25);
    gain.gain.setValueAtTime(i < 2 ? 0.032 : 0.02, time + dur - 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.onended = () => gain.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.04);
  });
}

/** Crisp glass-telemetry "breaking news ticker" blip for NBN's 0-0 bed. */
export function playNbnTickerBlip(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.042,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, time);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  osc.connect(gain).connect(destNode);
  osc.onended = () => gain.disconnect();
  osc.start(time);
  osc.stop(time + dur + 0.02);

  const sparkle = ac.createOscillator();
  const sGain = ac.createGain();
  sparkle.type = 'triangle';
  sparkle.frequency.setValueAtTime(freq * 2.0, time);
  sGain.gain.setValueAtTime(0.0001, time);
  sGain.gain.linearRampToValueAtTime(vol * 0.28, time + 0.004);
  sGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.55);
  sparkle.connect(sGain).connect(destNode);
  sparkle.onended = () => sGain.disconnect();
  sparkle.start(time);
  sparkle.stop(time + dur * 0.6 + 0.02);
}

/** Rubbery Juno/Prophet-style octave synth-pop bass with snappy filter pluck. */
export function playNbnSynthBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const sub = ac.createOscillator();
  const saw = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  sub.type = 'triangle';
  sub.frequency.setValueAtTime(freq, time);

  saw.type = 'sawtooth';
  saw.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 3.2 : 2.2;
  filter.frequency.setValueAtTime(accent ? 1500 : 1050, time);
  filter.frequency.exponentialRampToValueAtTime(240, time + dur);

  const sGain = ac.createGain();
  sGain.gain.value = 0.78;
  const sawGain = ac.createGain();
  sawGain.gain.value = 0.34;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.21 : 0.175, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  sub.connect(sGain).connect(filter);
  saw.connect(sawGain).connect(filter);
  filter.connect(gain).connect(destNode);

  sub.onended = () => gain.disconnect();
  sub.start(time);
  saw.start(time);
  sub.stop(time + dur + 0.025);
  saw.stop(time + dur + 0.025);
}

/** Bright glossy FM-bell broadcast jingle lead. */
export function playNbnJingleLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.115,
): void {
  const carrier = ac.createOscillator();
  const gain = ac.createGain();
  carrier.type = 'triangle';
  carrier.frequency.setValueAtTime(freq, time);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  carrier.connect(gain).connect(destNode);
  carrier.onended = () => gain.disconnect();
  carrier.start(time);
  carrier.stop(time + dur + 0.025);

  const chime = ac.createOscillator();
  const cGain = ac.createGain();
  chime.type = 'sine';
  chime.frequency.setValueAtTime(freq * 3.0, time);
  cGain.gain.setValueAtTime(0.0001, time);
  cGain.gain.linearRampToValueAtTime(vol * 0.24, time + 0.005);
  cGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.45);
  chime.connect(cGain).connect(destNode);
  chime.onended = () => cGain.disconnect();
  chime.start(time);
  chime.stop(time + dur * 0.5 + 0.02);
}

/** Crisp electronic studio handclap for NBN's synth-pop climax. */
export function playNbnClap(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.12,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(2600, time);
  bp.Q.value = 1.4;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.085);

  noise.connect(bp).connect(gain).connect(destNode);
  noise.onended = () => gain.disconnect();
  noise.start(time, 0, 0.09);
}

/** Warm Fender Rhodes electric-piano chord with gentle bell-tine transient. */
export function playRhodesChord(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.042,
): void {
  freqs.forEach((f, i) => {
    const body = ac.createOscillator();
    const bGain = ac.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(f, time);
    body.detune.setValueAtTime(i % 2 === 0 ? -3 : 3, time);

    bGain.gain.setValueAtTime(0.0001, time);
    bGain.gain.linearRampToValueAtTime(vol, time + 0.014);
    bGain.gain.exponentialRampToValueAtTime(vol * 0.42, time + dur * 0.45);
    bGain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    body.connect(bGain).connect(destNode);
    body.onended = () => bGain.disconnect();
    body.start(time);
    body.stop(time + dur + 0.04);

    // Classic Rhodes metallic tine attack on upper voicings
    if (i >= 1) {
      const tine = ac.createOscillator();
      const tGain = ac.createGain();
      tine.type = 'triangle';
      tine.frequency.setValueAtTime(f * 3.0, time);
      tGain.gain.setValueAtTime(0.0001, time);
      tGain.gain.linearRampToValueAtTime(vol * 0.22, time + 0.006);
      tGain.gain.exponentialRampToValueAtTime(0.0001, time + Math.min(0.16, dur * 0.35));
      tine.connect(tGain).connect(destNode);
      tine.onended = () => tGain.disconnect();
      tine.start(time);
      tine.stop(time + 0.18);
    }
  });
}

/** Soft brushed jazz hi-hat whisper for noir groove texture. */
export function playBrushedHat(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.028,
  open = false,
): void {
  const dur = open ? 0.13 : 0.045;
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(open ? 6200 : 7600, time);

  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  noise.connect(hp).connect(gain).connect(destNode);
  noise.onended = () => gain.disconnect();
  noise.start(time, 0, dur + 0.01);
}

/** Woody, slinky fretless/upright noir bass with warm midrange pluck. */
export function playNoirBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const fund = ac.createOscillator();
  const wood = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  fund.type = 'triangle';
  fund.frequency.setValueAtTime(freq, time);

  wood.type = 'sine';
  wood.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.Q.value = 1.5;
  filter.frequency.setValueAtTime(accent ? 760 : 540, time);
  filter.frequency.exponentialRampToValueAtTime(190, time + dur);

  const fGain = ac.createGain();
  fGain.gain.value = 0.88;
  const wGain = ac.createGain();
  wGain.gain.value = 0.42;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.2, time + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  fund.connect(fGain).connect(filter);
  wood.connect(wGain).connect(filter);
  filter.connect(gain).connect(destNode);

  fund.onended = () => gain.disconnect();
  fund.start(time);
  wood.start(time);
  fund.stop(time + dur + 0.025);
  wood.stop(time + dur + 0.025);
}

/** Silky muted-brass / noir spy lead with subtle expressive vibrato. */
export function playNoirLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.115,
): void {
  const osc = ac.createOscillator();
  const lfo = ac.createOscillator();
  const lfoDepth = ac.createGain();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq * 0.992, time);
  osc.frequency.exponentialRampToValueAtTime(freq, time + 0.035);

  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(5.4, time);
  lfoDepth.gain.setValueAtTime(0, time);
  lfoDepth.gain.linearRampToValueAtTime(freq * 0.007, time + Math.min(0.16, dur * 0.5));
  lfo.connect(lfoDepth).connect(osc.frequency);

  filter.type = 'lowpass';
  filter.Q.value = 1.6;
  filter.frequency.setValueAtTime(1100, time);
  filter.frequency.linearRampToValueAtTime(2100, time + Math.min(0.12, dur * 0.35));
  filter.frequency.exponentialRampToValueAtTime(850, time + dur);

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.028);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.onended = () => gain.disconnect();
  osc.start(time);
  lfo.start(time);
  osc.stop(time + dur + 0.03);
  lfo.stop(time + dur + 0.03);
}

/** Crisp woody rimshot click for slick noir heist breakbeat climax. */
export function playRimshot(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.14,
): void {
  const click = ac.createOscillator();
  const cGain = ac.createGain();
  click.type = 'triangle';
  click.frequency.setValueAtTime(920, time);
  click.frequency.exponentialRampToValueAtTime(340, time + 0.025);
  cGain.gain.setValueAtTime(vol, time);
  cGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
  click.connect(cGain).connect(destNode);
  click.onended = () => cGain.disconnect();
  click.start(time);
  click.stop(time + 0.04);

  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(2800, time);
  bp.Q.value = 1.8;
  const nGain = ac.createGain();
  nGain.gain.setValueAtTime(vol * 0.55, time);
  nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
  noise.connect(bp).connect(nGain).connect(destNode);
  noise.onended = () => nGain.disconnect();
  noise.start(time, 0, 0.05);
}

/** Dark Blade-Runner style detuned brass pad swell for Weyland's monolithic opening. */
export function playWeylandBrassPad(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  freqs.forEach((f, i) => {
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f, time);
    osc.detune.setValueAtTime(i % 2 === 0 ? -6 : 6, time);

    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(300, time);
    filter.frequency.linearRampToValueAtTime(1320 + i * 75, time + dur * 0.42);
    filter.frequency.exponentialRampToValueAtTime(360, time + dur);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.026, time + 0.38);
    gain.gain.setValueAtTime(0.026, time + dur - 0.5);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.onended = () => gain.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.05);
  });
}

/** Resonant metallic steel-girder / anvil chime giving Weyland's 0-0 bed industrial bite. */
export function playAnvilPulse(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.052,
): void {
  const ratios = [1.0, 2.41, 3.83];
  ratios.forEach((r, idx) => {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = idx === 0 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq * r, time);
    const lv = idx === 0 ? vol : idx === 1 ? vol * 0.34 : vol * 0.16;
    const d = idx === 0 ? dur : dur * 0.45;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(lv, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, time + d);
    osc.connect(g).connect(destNode);
    osc.onended = () => g.disconnect();
    osc.start(time);
    osc.stop(time + d + 0.03);
  });

  // Brief metallic clank transient
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(3100, time);
  bp.Q.value = 3.2;
  const ng = ac.createGain();
  ng.gain.setValueAtTime(vol * 0.5, time);
  ng.gain.exponentialRampToValueAtTime(0.0001, time + 0.04);
  noise.connect(bp).connect(ng).connect(destNode);
  noise.onended = () => ng.disconnect();
  noise.start(time, 0, 0.045);
}

/** Seismic industrial sub-stomp bass with warm iron overdrive growl. */
export function playWeylandSubStomp(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const preMix = ac.createGain();
  preMix.gain.value = accent ? 0.92 : 0.72;

  const sub = ac.createOscillator();
  sub.type = 'triangle';
  sub.frequency.setValueAtTime(freq * 1.02, time);
  sub.frequency.exponentialRampToValueAtTime(freq, time + 0.03);

  const growl = ac.createOscillator();
  growl.type = 'sawtooth';
  growl.frequency.setValueAtTime(freq * 2.0, time);

  const shaper = ac.createWaveShaper();
  shaper.curve = getDistortionCurve(accent ? 5 : 3.5);
  shaper.oversample = 'none';

  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 1.9;
  filter.frequency.setValueAtTime(accent ? 680 : 480, time);
  filter.frequency.exponentialRampToValueAtTime(165, time + dur);

  const out = ac.createGain();
  out.gain.setValueAtTime(0.001, time);
  out.gain.linearRampToValueAtTime(accent ? 0.21 : 0.175, time + 0.015);
  out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  const sGain = ac.createGain();
  sGain.gain.value = 0.85;
  const gGain = ac.createGain();
  gGain.gain.value = 0.36;

  sub.connect(sGain).connect(preMix);
  growl.connect(gGain).connect(preMix);
  preMix.connect(shaper).connect(filter).connect(out).connect(destNode);

  sub.onended = () => out.disconnect();
  sub.start(time);
  growl.start(time);
  sub.stop(time + dur + 0.03);
  growl.stop(time + dur + 0.03);
}

/** Imperious cinematic synth-brass fanfare horn for Weyland's late-game dominance. */
export function playWeylandHornLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.095,
): void {
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  filter.type = 'lowpass';
  filter.Q.value = 1.5;
  filter.frequency.setValueAtTime(460, time);
  filter.frequency.linearRampToValueAtTime(2150, time + Math.min(0.11, dur * 0.3));
  filter.frequency.exponentialRampToValueAtTime(720, time + dur);

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.045);
  gain.gain.setValueAtTime(vol * 0.82, time + dur * 0.65);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  filter.connect(gain).connect(destNode);

  [-6, 6].forEach((detune, idx) => {
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    osc.detune.setValueAtTime(detune, time);
    osc.connect(filter);
    if (idx === 0) osc.onended = () => gain.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.03);
  });
}

/** Heavy metallic industrial slam (hydraulic press percussion) for Weyland's climax. */
export function playIndustrialSlam(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.16,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(1150, time);
  bp.Q.value = 1.2;
  const ng = ac.createGain();
  ng.gain.setValueAtTime(vol, time);
  ng.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
  noise.connect(bp).connect(ng).connect(destNode);
  noise.onended = () => ng.disconnect();
  noise.start(time, 0, 0.17);

  const clang = ac.createOscillator();
  const cg = ac.createGain();
  clang.type = 'square';
  clang.frequency.setValueAtTime(175, time);
  clang.frequency.exponentialRampToValueAtTime(68, time + 0.09);
  cg.gain.setValueAtTime(vol * 0.55, time);
  cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);
  clang.connect(cg).connect(destNode);
  clang.onended = () => cg.disconnect();
  clang.start(time);
  clang.stop(time + 0.12);
}

/** Luminous, airy modular-synth shimmer pad for Shaper's optimistic workshop mood. */
export function playShaperPrismPad(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  freqs.forEach((f, i) => {
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(f, time);
    osc.detune.setValueAtTime(i % 2 === 0 ? -4.5 : 4.5, time);

    filter.type = 'lowpass';
    filter.Q.value = 1.0;
    filter.frequency.setValueAtTime(1050, time);
    filter.frequency.linearRampToValueAtTime(2450 + i * 130, time + dur * 0.45);
    filter.frequency.linearRampToValueAtTime(1050, time + dur);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.032, time + 0.28);
    gain.gain.setValueAtTime(0.032, time + dur - 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.onended = () => gain.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.04);
  });
}

/** Delicate crystalline modular-marimba dot for Shaper's polyrhythmic 0-0 sequencer bed. */
export function playModularDot(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.04,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, time);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  osc.connect(gain).connect(destNode);
  osc.onended = () => gain.disconnect();
  osc.start(time);
  osc.stop(time + dur + 0.02);

  const ping = ac.createOscillator();
  const pGain = ac.createGain();
  ping.type = 'triangle';
  ping.frequency.setValueAtTime(freq * 2.0, time);
  pGain.gain.setValueAtTime(0.0001, time);
  pGain.gain.linearRampToValueAtTime(vol * 0.25, time + 0.003);
  pGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.38);
  ping.connect(pGain).connect(destNode);
  ping.onended = () => pGain.disconnect();
  ping.start(time);
  ping.stop(time + dur * 0.42 + 0.02);
}

/** Elastic, buoyant melodic modular bass with clean resonant bounce. */
export function playShaperModBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const fund = ac.createOscillator();
  const over = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  fund.type = 'triangle';
  fund.frequency.setValueAtTime(freq, time);

  over.type = 'sine';
  over.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 2.8 : 1.8;
  filter.frequency.setValueAtTime(accent ? 1250 : 860, time);
  filter.frequency.exponentialRampToValueAtTime(220, time + dur);

  const fGain = ac.createGain();
  fGain.gain.value = 0.85;
  const oGain = ac.createGain();
  oGain.gain.value = 0.45;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.23 : 0.19, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  fund.connect(fGain).connect(filter);
  over.connect(oGain).connect(filter);
  filter.connect(gain).connect(destNode);

  fund.onended = () => gain.disconnect();
  fund.start(time);
  over.start(time);
  fund.stop(time + dur + 0.025);
  over.stop(time + dur + 0.025);
}

/** Sparkling modular synth lead with bright harmonic bloom. */
export function playShaperSparkleLead(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.105,
): void {
  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, time);

  filter.type = 'lowpass';
  filter.Q.value = 1.8;
  filter.frequency.setValueAtTime(3400, time);
  filter.frequency.exponentialRampToValueAtTime(1100, time + dur);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.onended = () => gain.disconnect();
  osc.start(time);
  osc.stop(time + dur + 0.025);

  const shimmer = ac.createOscillator();
  const sGain = ac.createGain();
  shimmer.type = 'sine';
  shimmer.frequency.setValueAtTime(freq * 2.0, time);
  sGain.gain.setValueAtTime(0.0001, time);
  sGain.gain.linearRampToValueAtTime(vol * 0.3, time + 0.006);
  sGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.55);
  shimmer.connect(sGain).connect(destNode);
  shimmer.onended = () => sGain.disconnect();
  shimmer.start(time);
  shimmer.stop(time + dur * 0.6 + 0.02);
}

/** Crisp futuristic snap/shaker accent for Shaper's buoyant climax. */
export function playShaperSnap(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.12,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);
  const hp = ac.createBiquadFilter();
  hp.type = 'bandpass';
  hp.frequency.setValueAtTime(3600, time);
  hp.Q.value = 1.5;
  const ng = ac.createGain();
  ng.gain.setValueAtTime(vol, time);
  ng.gain.exponentialRampToValueAtTime(0.0001, time + 0.07);
  noise.connect(hp).connect(ng).connect(destNode);
  noise.onended = () => ng.disconnect();
  noise.start(time, 0, 0.075);

  const pop = ac.createOscillator();
  const pg = ac.createGain();
  pop.type = 'sine';
  pop.frequency.setValueAtTime(640, time);
  pop.frequency.exponentialRampToValueAtTime(220, time + 0.03);
  pg.gain.setValueAtTime(vol * 0.5, time);
  pg.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
  pop.connect(pg).connect(destNode);
  pop.onended = () => pg.disconnect();
  pop.start(time);
  pop.stop(time + 0.04);
}

/** Whisper-thin high-register sine glass halo for Haas-Bioroid's 0-0 bed (no dark sawtooth overlap with Weyland). */
export function playHbIceHalo(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
): void {
  freqs.slice(2).forEach((f, i) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(f * 2, time);

    const level = 0.014 - i * 0.002;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.25);
    gain.gain.setValueAtTime(level, time + dur - 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(gain).connect(destNode);
    osc.onended = () => gain.disconnect();
    osc.start(time);
    osc.stop(time + dur + 0.03);
  });
}

/** Crystalline Baroque celesta / music-box tine for Haas-Bioroid's rhythmic 0-0 clockwork arpeggio. */
export function playHbCelesta(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.055,
): void {
  const fund = ac.createOscillator();
  const fGain = ac.createGain();
  fund.type = 'sine';
  fund.frequency.setValueAtTime(freq, time);
  fGain.gain.setValueAtTime(0.0001, time);
  fGain.gain.linearRampToValueAtTime(vol, time + 0.004);
  fGain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  fund.connect(fGain).connect(destNode);
  fund.onended = () => fGain.disconnect();
  fund.start(time);
  fund.stop(time + dur + 0.02);

  const bell = ac.createOscillator();
  const bGain = ac.createGain();
  bell.type = 'sine';
  bell.frequency.setValueAtTime(freq * 3.0, time);
  bGain.gain.setValueAtTime(0.0001, time);
  bGain.gain.linearRampToValueAtTime(vol * 0.22, time + 0.002);
  bGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.35);
  bell.connect(bGain).connect(destNode);
  bell.onended = () => bGain.disconnect();
  bell.start(time);
  bell.stop(time + dur * 0.4 + 0.02);
}

/** Crisp Swiss-watch mechanical escapement tick/tock for Haas-Bioroid's 0-0 bed. */
export function playHbEscapement(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  accent: boolean,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(accent ? 4400 : 3100, time);
  bp.Q.value = 5.0;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(accent ? 0.052 : 0.03, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.024);

  noise.connect(bp).connect(gain).connect(destNode);
  noise.onended = () => gain.disconnect();
  noise.start(time, 0, 0.028);
}

/** Razor-tight Kraftwerk-style quantized step-sequencer bass for Haas-Bioroid. */
export function playHbSeqBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const sq = ac.createOscillator();
  const tri = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  sq.type = 'square';
  sq.frequency.setValueAtTime(freq, time);

  tri.type = 'triangle';
  tri.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 2.6 : 1.6;
  filter.frequency.setValueAtTime(accent ? 1180 : 760, time);
  filter.frequency.exponentialRampToValueAtTime(210, time + dur);

  const sqGain = ac.createGain();
  sqGain.gain.value = 0.62;
  const triGain = ac.createGain();
  triGain.gain.value = 0.36;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.2 : 0.16, time + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  sq.connect(sqGain).connect(filter);
  tri.connect(triGain).connect(filter);
  filter.connect(gain).connect(destNode);

  sq.onended = () => gain.disconnect();
  sq.start(time);
  tri.start(time);
  sq.stop(time + dur + 0.02);
  tri.stop(time + dur + 0.02);
}

/** Crisp Baroque cyber-harpsichord pluck for Haas-Bioroid's neoclassical ostinato. */
export function playHbHarpsichord(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.092,
): void {
  const saw = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  saw.type = 'sawtooth';
  saw.frequency.setValueAtTime(freq, time);

  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(Math.min(3400, freq * 2.4), time);
  filter.Q.value = 1.3;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  saw.connect(filter).connect(gain).connect(destNode);
  saw.onended = () => gain.disconnect();
  saw.start(time);
  saw.stop(time + dur + 0.02);

  // Subtle fundamental body so it stays rich on small speakers
  const body = ac.createOscillator();
  const bGain = ac.createGain();
  body.type = 'triangle';
  body.frequency.setValueAtTime(freq, time);
  bGain.gain.setValueAtTime(0.001, time);
  bGain.gain.linearRampToValueAtTime(vol * 0.52, time + 0.005);
  bGain.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.85);
  body.connect(bGain).connect(destNode);
  body.onended = () => bGain.disconnect();
  body.start(time);
  body.stop(time + dur + 0.02);
}

/** Tight metallic servo hi-hat click for Haas-Bioroid's climax drive. */
export function playHbMechHat(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.095,
): void {
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);
  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(6800, time);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.042);
  noise.connect(hp).connect(gain).connect(destNode);
  noise.onended = () => gain.disconnect();
  noise.start(time, 0, 0.048);
}


