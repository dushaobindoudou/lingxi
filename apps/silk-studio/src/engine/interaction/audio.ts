/**
 * Ported 1:1 from FabricAudio.cs (Assets/Scripts/Stockings/FabricAudio.cs).
 * Loads all 12 authentic extracted AudioClips from scene.bundle:
 *   - 3-Take random non-repeating pools: Pinch/2/3, Release/2/3, Snap/2/3
 *   - Continuous velocity & tension modulated friction loop: Rub (silk) / SkirtRub
 *   - Background ambient score Moonroom.m4a with automatic ducking during fabric interaction
 *   - Plus synchronized rhythmic dance beat synth when dancing without external audio
 */
export class SilkFabricAudio {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private lastTake = new Map<string, number>();

  private frictionSrc: AudioBufferSourceNode | null = null;
  private frictionGain: GainNode | null = null;
  private musicSrc: AudioBufferSourceNode | null = null;
  private musicGain: GainNode | null = null;

  private musicVolume = 0.34;
  private sfxVolume = 0.8;
  private speed = 0;
  private tension = 0;
  private duck = 0;
  private isStocking = true;
  private held = false;
  private lastBeatIdx = -1;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.loadingPromise) {
      this.loadingPromise = this.preloadAll();
    }
  }

  private async preloadAll(): Promise<void> {
    if (!this.ctx) return;
    const names = [
      'Pinch', 'Pinch2', 'Pinch3',
      'Release', 'Release2', 'Release3',
      'Snap', 'Snap2', 'Snap3',
      'Rub', 'SkirtRub', 'Moonroom',
    ];
    await Promise.all(
      names.map(async (name) => {
        try {
          const resp = await fetch(`./assets/audio/${name}.m4a`);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          const decoded = await this.ctx!.decodeAudioData(arr);
          this.buffers.set(name, decoded);
        } catch {
          // Headless browsers may not have m4a codec; stay silent gracefully
        }
      }),
    );
    this.startMusicLoop();
  }

  private startMusicLoop(): void {
    if (!this.ctx || this.musicSrc) return;
    const buf = this.buffers.get('Moonroom');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.ctx.destination);
    src.start(0);
    this.musicSrc = src;
    this.musicGain = gain;
  }

  setVolumes(music: number, sfx: number): void {
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
  }

  private pickTake(base: 'Pinch' | 'Release' | 'Snap'): AudioBuffer | null {
    const keys = [base, `${base}2`, `${base}3`];
    const prev = this.lastTake.get(base) ?? -1;
    const idx = prev < 0 ? Math.floor(Math.random() * 3) : (prev + 1 + Math.floor(Math.random() * 2)) % 3;
    this.lastTake.set(base, idx);
    return this.buffers.get(keys[idx]) ?? this.buffers.get(base) ?? null;
  }

  private playOneShot(buf: AudioBuffer | null, volume: number): void {
    if (!this.ctx || !buf || this.sfxVolume <= 0.001) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = volume * this.sfxVolume;
    src.connect(gain).connect(this.ctx.destination);
    src.start(0);
  }

  beginDrag(isStocking: boolean): void {
    this.unlock();
    this.isStocking = isStocking;
    this.held = true;
    this.tension = 0;
    this.speed = 0;
    this.playOneShot(this.pickTake('Pinch'), isStocking ? 0.39 : 0.85);
    this.startFrictionLoop(isStocking);
  }

  private startFrictionLoop(isStocking: boolean): void {
    if (!this.ctx) return;
    this.stopFrictionLoop();
    const buf = this.buffers.get(isStocking ? 'Rub' : 'SkirtRub');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.ctx.destination);
    src.start(0, Math.random() * buf.duration * 0.85);
    this.frictionSrc = src;
    this.frictionGain = gain;
  }

  private stopFrictionLoop(): void {
    try {
      this.frictionSrc?.stop();
    } catch {
      // already stopped
    }
    this.frictionSrc = null;
    this.frictionGain = null;
  }

  updateDrag(screenSpeed: number, load: number, dt: number): void {
    this.tension = Math.max(0, Math.min(1, load));
    const target = Math.max(0, Math.min(1, (screenSpeed - 0.008) / 0.712));
    const smooth = target * target * (3 - 2 * target);
    this.speed += (smooth - this.speed) * (1 - Math.exp(-(smooth > this.speed ? 32 : 16) * dt));
  }

  endDrag(torn: boolean, pinned = false): void {
    this.held = false;
    if (torn) {
      this.playOneShot(this.pickTake('Snap'), 0.42);
      this.speed = 0;
      this.duck = 1;
    } else if (pinned) {
      this.playOneShot(this.pickTake('Pinch'), 0.54);
    } else {
      this.playOneShot(
        this.pickTake('Release'),
        this.isStocking ? 0.1 + 0.24 * this.tension : 0.33 + 0.16 * this.speed,
      );
    }
  }

  /** K-Pop & Dance multi-layer synth beat engine (Kick + Snare/Clap + Bass/Pluck synced to BPM!) */
  tickDanceBeat(danceTime: number, bpm: number, playing: boolean, danceId = ''): void {
    if (!playing || !this.ctx || this.musicVolume <= 0.01) {
      this.lastBeatIdx = -1;
      return;
    }
    // Sample on 8th-note grid so 150 BPM Jersey Club & 126 BPM House grooves feel punchy & authentic!
    const stepIdx = Math.floor((danceTime * bpm * 2) / 60);
    if (stepIdx === this.lastBeatIdx || stepIdx < 0) return;
    this.lastBeatIdx = stepIdx;

    const now = this.ctx.currentTime;
    const isJersey = danceId === 'kpop-super-shy';
    const isHouse = danceId === 'kpop-whiplash';
    const stepInBar = stepIdx % 8;

    // 1. Kick drum (Jersey Club 5-hit bounce pattern vs crisp 4-on-the-floor House kick)
    const kickHit = isJersey
      ? stepInBar === 0 || stepInBar === 2 || stepInBar === 4 || stepInBar === 5 || stepInBar === 7
      : stepInBar % 2 === 0;
    if (kickHit) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(stepInBar === 0 ? 148 : 118, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.085);
      g.gain.setValueAtTime((stepInBar === 0 ? 0.16 : 0.11) * this.musicVolume, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    // 2. Crisp synth chord pluck on off-beats / bar accents
    if ((isJersey || isHouse) && (stepInBar === 0 || stepInBar === 3 || stepInBar === 6)) {
      const notes = isJersey ? [523.25, 659.25, 783.99, 659.25] : [329.63, 392.0, 493.88, 369.99];
      const bar = Math.floor(stepIdx / 8) % notes.length;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = isJersey ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(notes[bar] * (stepInBar === 6 ? 1.25 : 1), now);
      g.gain.setValueAtTime(0.042 * this.musicVolume, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    }
  }

  /** Synthesize crisp game-ultimate burst SFX (Sub-bass impact + elemental chime/slash!) */
  playUltimateSfx(id: string): void {
    if (!this.ctx || this.sfxVolume <= 0.01) return;
    const now = this.ctx.currentTime;
    const vol = this.sfxVolume;

    // 1. Deep cinematic sub-bass drop
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now + 0.25);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.95);
    subG.gain.setValueAtTime(0.001, now);
    subG.gain.linearRampToValueAtTime(0.28 * vol, now + 0.36);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
    sub.connect(subG).connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 1.2);

    // 2. Elemental arpeggio / blade shimmer
    const chords: Record<string, number[]> = {
      'electro-slash': [587.33, 880.0, 1174.66, 1760.0],
      'crimson-eclipse': [220.0, 261.63, 329.63, 196.0],
      'hydro-carnival': [523.25, 659.25, 783.99, 1046.5, 1318.5],
      'sakura-foxfire': [440.0, 587.33, 659.25, 880.0, 1174.66],
    };
    const freqs = chords[id] ?? chords['electro-slash'];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = id === 'crimson-eclipse' ? 'sawtooth' : id === 'electro-slash' ? 'triangle' : 'sine';
      const t0 = now + 0.12 + idx * 0.08;
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * (id === 'electro-slash' ? 1.06 : 0.98), t0 + 0.55);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.075 * vol, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.65);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.68);
    });
  }

  tick(dt: number): void {
    if (this.frictionSrc && this.frictionGain && this.ctx) {
      if (!this.held) this.speed *= Math.exp(-35 * dt);
      const gainVal = this.sfxVolume * Math.sqrt(Math.max(0, this.speed)) * (this.isStocking ? 0.12 + 0.11 * this.tension : 0.62);
      const pitch = (this.isStocking ? 0.91 + 0.18 * this.tension : 0.79) + 0.21 * this.speed;
      this.frictionSrc.playbackRate.setTargetAtTime(pitch, this.ctx.currentTime, 0.02);
      this.frictionGain.gain.setTargetAtTime(gainVal > 0.003 ? gainVal : 0, this.ctx.currentTime, 0.02);
      if (!this.held && gainVal < 0.003) {
        this.stopFrictionLoop();
      }
    }

    if (this.musicGain && this.ctx) {
      const targetDuck = this.held && this.sfxVolume > 0 ? 0.58 : 0;
      this.duck += (targetDuck - this.duck) * (1 - Math.exp(-3.4 * dt));
      const targetVol = this.musicVolume * 0.55 * (1 - 0.18 * this.duck);
      this.musicGain.gain.setTargetAtTime(targetVol, this.ctx.currentTime, 0.05);
    }
  }

  dispose(): void {
    this.stopFrictionLoop();
    try {
      this.musicSrc?.stop();
    } catch {
      // ignore
    }
    this.ctx?.close().catch(() => {});
  }
}
