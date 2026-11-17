/**
 * Sound effects, synthesised with the Web Audio API. There are no audio files:
 * every sound is a few oscillators and a burst of noise shaped by envelopes and
 * filters, so nothing extra is downloaded and nothing needs licensing.
 *
 * Browsers only start audio after the player has clicked or pressed a key on
 * the page, so the context is created on the first sound after such a gesture.
 */

export type SoundName =
  | 'shot'
  | 'shotFar'
  | 'hitMarker'
  | 'hurt'
  | 'shieldHit'
  | 'explode'
  | 'explodeFar'
  | 'pickup'
  | 'countdown'
  | 'go'
  | 'respawn'
  | 'win'
  | 'lose';

const STORAGE_KEY = 'neon-arena.muted';
/** Never play more than this many copies of one sound in this window; eight tanks firing would otherwise clip. */
const VOICE_WINDOW_MS = 45;

interface PlayOptions {
  /** -1 (left) to 1 (right). */
  pan?: number;
  volume?: number;
}

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastPlayed = new Map<SoundName, number>();
  private listeners = new Set<() => void>();
  private mutedValue: boolean;

  constructor() {
    let stored: string | null = null;
    try {
      stored = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
    } catch {
      // Storage can be blocked; sound simply starts on.
    }
    this.mutedValue = stored === '1';
  }

  get muted(): boolean {
    return this.mutedValue;
  }

  setMuted(muted: boolean): void {
    this.mutedValue = muted;
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Not saved, but still applied for this visit.
    }
    if (this.master) this.master.gain.value = muted ? 0 : 0.6;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getMuted = (): boolean => this.mutedValue;

  /** Call from a click or key handler: browsers only allow audio to start from one. */
  unlock(): void {
    const ctx = this.context();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  play(name: SoundName, options: PlayOptions = {}): void {
    if (this.mutedValue) return;
    const ctx = this.context();
    if (!ctx || ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(name) ?? -Infinity) < VOICE_WINDOW_MS) return;
    this.lastPlayed.set(name, now);

    const out = this.output(ctx, options);
    const t = ctx.currentTime;
    switch (name) {
      case 'shot':
        this.burst(ctx, out, t, { duration: 0.16, from: 2400, to: 300, gain: 0.55, q: 0.8 });
        this.tone(ctx, out, t, { type: 'sine', from: 150, to: 45, duration: 0.18, gain: 0.7 });
        break;
      case 'shotFar':
        this.burst(ctx, out, t, { duration: 0.12, from: 1600, to: 250, gain: 0.18, q: 0.7 });
        this.tone(ctx, out, t, { type: 'sine', from: 120, to: 50, duration: 0.12, gain: 0.2 });
        break;
      case 'hitMarker':
        this.tone(ctx, out, t, { type: 'square', from: 1400, to: 900, duration: 0.06, gain: 0.12 });
        this.tone(ctx, out, t + 0.05, { type: 'square', from: 1800, to: 1300, duration: 0.05, gain: 0.08 });
        break;
      case 'hurt':
        this.tone(ctx, out, t, { type: 'triangle', from: 220, to: 70, duration: 0.22, gain: 0.5 });
        this.burst(ctx, out, t, { duration: 0.1, from: 900, to: 200, gain: 0.3, q: 1 });
        break;
      case 'shieldHit':
        this.tone(ctx, out, t, { type: 'sine', from: 1800, to: 2600, duration: 0.14, gain: 0.14 });
        this.tone(ctx, out, t, { type: 'sine', from: 900, to: 1300, duration: 0.18, gain: 0.12 });
        break;
      case 'explode':
        this.burst(ctx, out, t, { duration: 0.9, from: 1800, to: 60, gain: 0.9, q: 0.6 });
        this.tone(ctx, out, t, { type: 'sine', from: 90, to: 28, duration: 0.7, gain: 0.9 });
        break;
      case 'explodeFar':
        this.burst(ctx, out, t, { duration: 0.6, from: 900, to: 60, gain: 0.35, q: 0.6 });
        this.tone(ctx, out, t, { type: 'sine', from: 70, to: 30, duration: 0.5, gain: 0.35 });
        break;
      case 'pickup':
        [660, 880, 1320].forEach((freq, i) =>
          this.tone(ctx, out, t + i * 0.06, { type: 'triangle', from: freq, to: freq, duration: 0.12, gain: 0.22 }),
        );
        break;
      case 'countdown':
        this.tone(ctx, out, t, { type: 'square', from: 520, to: 520, duration: 0.12, gain: 0.12 });
        break;
      case 'go':
        this.tone(ctx, out, t, { type: 'square', from: 1040, to: 1040, duration: 0.35, gain: 0.14 });
        this.tone(ctx, out, t, { type: 'sawtooth', from: 520, to: 520, duration: 0.35, gain: 0.06 });
        break;
      case 'respawn':
        this.tone(ctx, out, t, { type: 'sine', from: 200, to: 900, duration: 0.35, gain: 0.25 });
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((freq, i) =>
          this.tone(ctx, out, t + i * 0.12, { type: 'triangle', from: freq, to: freq, duration: 0.3, gain: 0.25 }),
        );
        break;
      case 'lose':
        [392, 311, 262].forEach((freq, i) =>
          this.tone(ctx, out, t + i * 0.16, { type: 'triangle', from: freq, to: freq * 0.97, duration: 0.32, gain: 0.22 }),
        );
        break;
    }
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.mutedValue ? 0 : 0.6;
    // A gentle limiter so overlapping explosions do not distort.
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(this.ctx.destination);

    const length = this.ctx.sampleRate; // one second of white noise, reused by every burst
    this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return this.ctx;
  }

  private output(ctx: AudioContext, { pan = 0, volume = 1 }: PlayOptions): AudioNode {
    const gain = ctx.createGain();
    gain.gain.value = volume;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(panner).connect(this.master!);
    } else {
      gain.connect(this.master!);
    }
    return gain;
  }

  private tone(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    { type, from, to, duration, gain }: { type: OscillatorType; from: number; to: number; duration: number; gain: number },
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + duration);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(env).connect(out);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  private burst(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    { duration, from, to, gain, q }: { duration: number; from: number; to: number; gain: number; q: number },
  ): void {
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(env).connect(out);
    source.start(start, Math.random() * 0.5);
    source.stop(start + duration + 0.02);
  }
}

export const sfx = new Sfx();
