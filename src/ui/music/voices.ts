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

export function playNoiseTick(
  ac: AudioContext,
  time: number,
  destNode: AudioNode,
  vol = 0.04,
): void {
  const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.03), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const noise = ac.createBufferSource();
  noise.buffer = buffer;

  const filter = ac.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(4500, time);

  const gain = ac.createGain();
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.028);

  noise.connect(filter).connect(gain).connect(destNode);
  noise.start(time);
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

/** Gritty dark saw/square pad with mid-range bite for underground Runner tracks. */
export function playGrittyPad(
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

    osc.type = i % 2 === 0 ? 'sawtooth' : 'square';
    osc.frequency.setValueAtTime(f, time);
    osc.detune.setValueAtTime(i % 2 === 0 ? -5.5 : 5.5, time);

    filter.type = 'lowpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(580, time);
    filter.frequency.linearRampToValueAtTime(1350 + i * 90, time + dur * 0.4);
    filter.frequency.linearRampToValueAtTime(520, time + dur);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.022, time + 0.22);
    gain.gain.setValueAtTime(0.022, time + dur - 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  });
}

/** Tight percussive dark-synth stab that gives 0-0 beds rhythmic attitude on small speakers. */
export function playPunkStab(
  ac: AudioContext,
  freqs: readonly number[],
  time: number,
  dur: number,
  destNode: AudioNode,
  vol = 0.045,
): void {
  freqs.forEach((f, i) => {
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = i === 0 ? 'square' : 'sawtooth';
    osc.frequency.setValueAtTime(f, time);

    filter.type = 'lowpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(1900, time);
    filter.frequency.exponentialRampToValueAtTime(420, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(vol, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter).connect(gain).connect(destNode);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  });
}

/** Resonant 303-inspired square+saw acid bass with aggressive filter squelch. */
export function playAnarchAcidBass(
  ac: AudioContext,
  freq: number,
  time: number,
  dur: number,
  destNode: AudioNode,
  accent = false,
): void {
  const sub = ac.createOscillator();
  const bite = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  sub.type = 'square';
  sub.frequency.setValueAtTime(freq, time);

  bite.type = 'sawtooth';
  bite.frequency.setValueAtTime(freq * 2.0, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 5.2 : 3.6;
  filter.frequency.setValueAtTime(accent ? 1650 : 1150, time);
  filter.frequency.exponentialRampToValueAtTime(220, time + dur);

  const subGain = ac.createGain();
  subGain.gain.value = 0.72;
  const biteGain = ac.createGain();
  biteGain.gain.value = 0.38;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.19 : 0.16, time + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  sub.connect(subGain).connect(filter);
  bite.connect(biteGain).connect(filter);
  filter.connect(gain).connect(destNode);

  sub.start(time);
  bite.start(time);
  sub.stop(time + dur + 0.02);
  bite.stop(time + dur + 0.02);
}

/** Sharp, jagged electro-punk lead synth with slight pitch bite. */
export function playAnarchRiffLead(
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

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq * 0.985, time);
  osc.frequency.exponentialRampToValueAtTime(freq, time + 0.018);

  filter.type = 'lowpass';
  filter.Q.value = 2.6;
  filter.frequency.setValueAtTime(2900, time);
  filter.frequency.exponentialRampToValueAtTime(900, time + dur);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter).connect(gain).connect(destNode);
  osc.start(time);
  osc.stop(time + dur + 0.02);
}


