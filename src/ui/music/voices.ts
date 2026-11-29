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
