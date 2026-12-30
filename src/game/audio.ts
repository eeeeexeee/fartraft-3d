import type { AudioClipName } from '../types';

const CLIP_FILES: Record<AudioClipName, string> = {
  fart_short: './audio/fart_short.ogg',
  fart_long: './audio/fart_long.ogg',
  sputter: './audio/sputter.ogg',
  slap: './audio/slap.ogg',
  splash: './audio/splash.ogg',
};

/**
 * Low-latency Web Audio API manager with optional `.ogg` sample overrides in `public/audio/`.
 * If a file is absent or fails to decode, it seamlessly synthesizes a comedic sound effect.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<AudioClipName, AudioBuffer>();
  private loadStarted = false;
  private unlockedSilent = false;
  private noiseBuffer: AudioBuffer | null = null;
  public muted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(1.0);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    // Play a 1-sample silent buffer once so iOS Safari reliably unlocks Web Audio output
    if (!this.unlockedSilent) {
      this.unlockedSilent = true;
      try {
        const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch {
        // Ignore if context is not yet writable
      }
    }

    if (!this.loadStarted) {
      this.loadStarted = true;
      void this.preloadOptionalSamples();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.02);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private async preloadOptionalSamples(): Promise<void> {
    if (!this.ctx) return;
    const entries = Object.entries(CLIP_FILES) as Array<[AudioClipName, string]>;
    await Promise.all(
      entries.map(async ([name, url]) => {
        try {
          const res = await fetch(url, { method: 'GET' });
          if (!res.ok) return;
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('text/html')) return;
          const arr = await res.arrayBuffer();
          if (arr.byteLength < 64 || !this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(name, decoded);
        } catch {
          // Gracefully fall back to synthesized audio
        }
      }),
    );
  }

  private createNoiseBuffer(durationSec: number): AudioBuffer | null {
    if (!this.ctx) return null;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private randomPitch(): number {
    return 0.85 + Math.random() * 0.3; // 0.85 - 1.15
  }

  public play(name: AudioClipName, volume = 1.0): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;

    const pitch = this.randomPitch();
    const buf = this.buffers.get(name);
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = pitch;
      const g = this.ctx.createGain();
      g.gain.value = volume;
      src.connect(g);
      g.connect(this.masterGain);
      src.start();
      return;
    }

    switch (name) {
      case 'fart_short':
        this.synthFart(0.18, 128 * pitch, 68 * pitch, volume * 0.68, false);
        break;
      case 'fart_long':
        this.synthFart(0.46, 118 * pitch, 46 * pitch, volume * 0.85, true);
        break;
      case 'sputter':
        this.synthSputter(pitch, volume * 0.72);
        break;
      case 'slap':
        this.synthSlap(pitch, volume * 0.82);
        break;
      case 'splash':
        this.synthSplash(pitch, volume * 0.62);
        break;
    }
  }

  private synthFart(duration: number, startFreq: number, endFreq: number, vol: number, big: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(28, endFreq), now + duration);

    // Vibrato flutter simulates flapping cheeks!
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.setValueAtTime(big ? 24 : 32, now);
    lfo.frequency.linearRampToValueAtTime(big ? 13 : 21, now + duration);
    lfoGain.gain.setValueAtTime(big ? 38 : 26, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    // Low-pass filter sweep for brassy comedic warmth
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = big ? 2.4 : 2.9;
    filter.frequency.setValueAtTime(big ? 420 : 520, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + duration);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(vol, now + 0.018);
    env.gain.setValueAtTime(vol * 0.82, now + duration * 0.55);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);

    // Subtle airy puff layer
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const nFilter = this.ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.setValueAtTime(750, now);
      nFilter.frequency.exponentialRampToValueAtTime(240, now + duration);
      nFilter.Q.value = 1.6;
      const nEnv = this.ctx.createGain();
      nEnv.gain.setValueAtTime(vol * 0.28, now);
      nEnv.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.9);
      noise.connect(nFilter);
      nFilter.connect(nEnv);
      nEnv.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + duration);
    }

    osc.start(now);
    lfo.start(now);
    osc.stop(now + duration + 0.02);
    lfo.stop(now + duration + 0.02);
  }

  private synthSputter(pitch: number, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const bursts = 4;
    for (let i = 0; i < bursts; i++) {
      const t = now + i * 0.085;
      const dur = 0.068;
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime((92 - i * 8) * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(34 * pitch, t + dur);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340 + i * 30;

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(vol * 0.65, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, t + dur);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + dur + 0.01);
    }
  }

  private synthSlap(pitch: number, vol: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Crisp hand clap/slap transient
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600 * pitch, now);
    filter.Q.value = 1.2;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(vol, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    noise.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.12);

    // Quick cartoonish sting pop
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(140 * pitch, now + 0.08);
    const oEnv = this.ctx.createGain();
    oEnv.gain.setValueAtTime(vol * 0.55, now);
    oEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(oEnv);
    oEnv.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  private synthSplash(pitch: number, vol: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.34);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(vol * 0.85, now + 0.025);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    noise.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.38);

    // Woody thud underneath
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(135 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    const tEnv = this.ctx.createGain();
    tEnv.gain.setValueAtTime(vol * 0.55, now);
    tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    thud.connect(tEnv);
    tEnv.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.16);
  }

  public playVictory(): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = this.ctx.currentTime + i * 0.11;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.32, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.35);
    });
  }
}
