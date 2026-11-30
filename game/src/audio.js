/**
 * Quarryfall — procedural WebAudio cues.
 *
 * Nothing is loaded from disk: every thud, whisper and shard chime is
 * synthesised from oscillators and a cached white-noise buffer.
 */

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.ambient = null;
    this.muted = false;
    this.stepFlip = 0;
    this.failed = false;
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  init() {
    if (this.ctx || this.failed) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      this.failed = true;
      return;
    }
    try {
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(2);
      this.startAmbient();
    } catch (err) {
      this.failed = true;
      this.ctx = null;
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.master || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(muted ? 0 : 0.5, t, 0.08);
  }

  createNoiseBuffer(seconds) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buffer = this.ctx.createBuffer(1, len, rate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.05 + white * 0.95;
      data[i] = last * 0.6;
    }
    return buffer;
  }

  noise({ dur = 0.2, f0 = 900, f1 = 220, gain = 0.18, type = 'lowpass', attack = 0.005, delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(40, f0), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    filter.Q.value = 0.9;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.03);
  }

  tone({ freq = 220, freqEnd = freq, dur = 0.2, type = 'sine', gain = 0.15, delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + dur * 0.12);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp);
    amp.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  startAmbient() {
    if (!this.ready) return;
    const ctx = this.ctx;

    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    air.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = 280;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.06;
    air.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(this.master);
    air.start();

    // Slow breathing drone, two detuned sines.
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.018;
    droneGain.connect(this.master);
    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.value = 55;
    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 82.5;
    oscB.detune.value = 6;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain);
    lfoGain.connect(droneGain.gain);
    oscA.connect(droneGain);
    oscB.connect(droneGain);
    oscA.start();
    oscB.start();
    lfo.start();

    this.ambient = { air, droneGain, oscA, oscB, lfo };
  }

  mine(footstep = 'stone') {
    const pitch = footstep === 'soil' ? 0.85 : footstep === 'wood' ? 1.25 : footstep === 'glass' ? 1.7 : 1;
    this.noise({ dur: 0.17, f0: 1100 * pitch, f1: 220, gain: 0.16, attack: 0.004 });
    this.tone({ freq: 120 * pitch, freqEnd: 62, dur: 0.15, type: 'sine', gain: 0.1 });
    if (footstep === 'glass') {
      this.tone({ freq: 1800, freqEnd: 900, dur: 0.2, type: 'triangle', gain: 0.05, delay: 0.01 });
    }
  }

  place(footstep = 'stone') {
    const pitch = footstep === 'soil' ? 0.9 : footstep === 'glass' ? 1.6 : 1;
    this.noise({ dur: 0.08, f0: 2400, f1: 500, gain: 0.1, attack: 0.002 });
    this.tone({ freq: 180 * pitch, freqEnd: 90, dur: 0.12, type: 'sine', gain: 0.12 });
  }

  jump() {
    this.noise({ dur: 0.22, f0: 320, f1: 1300, gain: 0.05, type: 'bandpass' });
  }

  land() {
    this.noise({ dur: 0.23, f0: 700, f1: 120, gain: 0.14 });
    this.tone({ freq: 85, freqEnd: 44, dur: 0.2, gain: 0.12 });
  }

  step(footstep = 'stone') {
    this.stepFlip ^= 1;
    const base = footstep === 'soil' ? 700 : footstep === 'wood' ? 1050 : footstep === 'leaf' ? 1500 : 900;
    this.noise({
      dur: 0.07,
      f0: base + (this.stepFlip ? 180 : 0),
      f1: base * 0.35,
      gain: 0.05,
      attack: 0.003,
    });
  }

  shard() {
    // Chime, inverted-gravity whoosh, and a sub drop.
    const notes = [660, 990, 1320, 1980];
    notes.forEach((f, i) => {
      this.tone({ freq: f, freqEnd: f * 1.5, dur: 0.5, type: 'triangle', gain: 0.07, delay: i * 0.07 });
    });
    this.noise({ dur: 0.9, f0: 240, f1: 5200, gain: 0.12, type: 'bandpass', attack: 0.05 });
    this.tone({ freq: 140, freqEnd: 32, dur: 1.1, type: 'sine', gain: 0.22 });
  }

  gravityReturn() {
    this.noise({ dur: 0.6, f0: 2000, f1: 180, gain: 0.08, type: 'lowpass' });
    this.tone({ freq: 50, freqEnd: 120, dur: 0.5, gain: 0.1 });
  }

  warn() {
    this.tone({ freq: 68, freqEnd: 52, dur: 0.5, type: 'sawtooth', gain: 0.04 });
  }

  ui() {
    this.tone({ freq: 520, freqEnd: 760, dur: 0.09, type: 'sine', gain: 0.05 });
  }
}
