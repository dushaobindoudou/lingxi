// Procedural Web Audio musical accompaniment for Lingxi FX, ultimates, dances & companion games.
// Zero external audio dependencies; respects global SFX mute & volume and cleans up cleanly on stop().

type ActiveVoice = { stop: () => void };

class FxMusicPlayer {
  private ctx: AudioContext | null = null;
  private active: ActiveVoice[] = [];
  private timerIds: number[] = [];
  public enabled = true;
  public volume = 0.72;
  private unlockBound = false;

  private bindUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const unlock = () => {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || this.volume <= 0.01) return null;
    if (typeof window === 'undefined') return null;
    this.bindUnlock();
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public stop(): void {
    for (const id of this.timerIds) window.clearTimeout(id);
    this.timerIds = [];
    for (const v of this.active) {
      try { v.stop(); } catch { /* ignore */ }
    }
    this.active = [];
  }

  private masterGain(ctx: AudioContext, level = 1): GainNode {
    const g = ctx.createGain();
    g.gain.value = Math.max(0.02, Math.min(0.68, this.volume * 0.44 * level));
    g.connect(ctx.destination);
    // Warm short-tail shimmer echo so every FX soundtrack sounds lush instead of dry beeps.
    try {
      const delay = ctx.createDelay(0.6);
      delay.delayTime.value = 0.19;
      const wet = ctx.createGain();
      wet.gain.value = 0.24;
      const fb = ctx.createGain();
      fb.gain.value = 0.26;
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 2600;
      g.connect(delay);
      delay.connect(damp);
      damp.connect(wet);
      wet.connect(ctx.destination);
      damp.connect(fb);
      fb.connect(delay);
    } catch {
      // Fallback cleanly to dry output if delay node is unavailable.
    }
    return g;
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    opts: {
      freq: number;
      endFreq?: number;
      start: number;
      dur: number;
      type?: OscillatorType;
      gain?: number;
      attack?: number;
      detune?: number;
      filterHz?: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = opts.type ?? 'triangle';
    osc.frequency.setValueAtTime(opts.freq, opts.start);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, opts.endFreq), opts.start + opts.dur);
    }
    if (opts.detune) osc.detune.setValueAtTime(opts.detune, opts.start);

    const peak = opts.gain ?? 0.22;
    const atk = Math.min(opts.attack ?? 0.015, opts.dur * 0.45);
    amp.gain.setValueAtTime(0.0001, opts.start);
    amp.gain.linearRampToValueAtTime(peak, opts.start + atk);
    amp.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);

    if (opts.filterHz) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(opts.filterHz, opts.start);
      osc.connect(flt);
      flt.connect(amp);
    } else {
      osc.connect(amp);
    }
    amp.connect(dest);
    osc.start(opts.start);
    osc.stop(opts.start + opts.dur + 0.03);
    this.active.push({
      stop: () => {
        try {
          amp.gain.cancelScheduledValues(ctx.currentTime);
          amp.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02);
          osc.stop(ctx.currentTime + 0.06);
        } catch { /* ignore */ }
      },
    });
  }

  private noiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    opts: { start: number; dur: number; filterType?: BiquadFilterType; freq: number; q?: number; gain: number },
  ): void {
    const length = Math.max(1, Math.floor(ctx.sampleRate * opts.dur));
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < length; i++) ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.45));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = opts.filterType ?? 'bandpass';
    flt.frequency.setValueAtTime(opts.freq, opts.start);
    flt.Q.setValueAtTime(opts.q ?? 1.2, opts.start);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(opts.gain, opts.start);
    amp.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);
    src.connect(flt);
    flt.connect(amp);
    amp.connect(dest);
    src.start(opts.start);
    src.stop(opts.start + opts.dur + 0.02);
    this.active.push({ stop: () => { try { src.stop(); } catch { /* ignore */ } } });
  }

  public playForAction(id: string): void {
    if (!this.enabled) return;
    if (id === 'ult-electro') { this.playUltElectro(); return; }
    if (id === 'ult-eclipse') { this.playUltEclipse(); return; }
    if (id === 'ult-hydro') { this.playUltHydro(); return; }
    if (id === 'ult-sakura') { this.playUltSakura(); return; }
    if (id === 'cloth-fury') { this.playClothFury(); return; }
    if (id === 'entrance') { this.playEntrance(); return; }
    if (id.startsWith('dance-')) { this.playDanceBeat(id); return; }
    if (id === 'cheer' || id === 'spin') { this.playSparkleCue(); }
  }

  public playForGame(mode: string): void {
    if (!this.enabled) return;
    if (mode === 'butterfly') this.playButterflyCue();
    else if (mode === 'stargaze') this.playStargazeCue();
    else if (mode === 'breeze') this.playBreezeCue();
    else if (mode === 'rain') this.playRainCue();
  }

  public playForPerformance(id: string): void {
    if (!this.enabled) return;
    if (id === 'angry-claw') { this.playPerfAngryClaw(); return; }
    if (id === 'kiss-rush') { this.playPerfKissRush(); return; }
    if (id === 'zoomies') { this.playPerfZoomies(); return; }
    if (id === 'little-toot' || id === 'pee-at-you' || id === 'poop-at-you') {
      this.playPerfMischief();
      return;
    }
    this.playSparkleCue();
  }

  private playUltElectro(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 1.0);
    const t0 = ctx.currentTime + 0.02;
    // Rising electric charge sweep
    this.tone(ctx, dest, { freq: 146.8, endFreq: 587.3, start: t0, dur: 0.72, type: 'sawtooth', gain: 0.14, filterHz: 1400 });
    this.tone(ctx, dest, { freq: 220, endFreq: 880, start: t0 + 0.05, dur: 0.68, type: 'triangle', gain: 0.12 });
    // Thunder impact hit at burst (0.78s)
    const hit = t0 + 0.76;
    this.tone(ctx, dest, { freq: 130, endFreq: 38, start: hit, dur: 0.62, type: 'sine', gain: 0.44, attack: 0.005 });
    this.noiseBurst(ctx, dest, { start: hit, dur: 0.45, filterType: 'bandpass', freq: 1850, q: 0.9, gain: 0.24 });
    // Crystalline electro pentatonic star-slash cascade (E minor pentatonic)
    const notes = [659.25, 783.99, 987.77, 1318.5, 1567.98, 1975.53];
    notes.forEach((f, idx) => {
      const st = hit + 0.08 + idx * 0.12;
      this.tone(ctx, dest, { freq: f, start: st, dur: 0.85, type: 'triangle', gain: 0.18, attack: 0.008 });
      this.tone(ctx, dest, { freq: f * 2, start: st, dur: 0.55, type: 'sine', gain: 0.07, attack: 0.008 });
    });
    // Ethereal chord tail
    [329.63, 493.88, 659.25].forEach((f) => {
      this.tone(ctx, dest, { freq: f, start: hit + 0.45, dur: 1.9, type: 'sine', gain: 0.11, attack: 0.18 });
    });
  }

  private playUltEclipse(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 1.0);
    const t0 = ctx.currentTime + 0.02;
    // Deep crimson void swell (D minor 9)
    [73.42, 110.0, 174.61, 220.0].forEach((f) => {
      this.tone(ctx, dest, { freq: f, start: t0, dur: 1.45, type: 'sawtooth', gain: 0.10, attack: 0.35, filterHz: 620 });
    });
    // Void slash impact at 1.40s
    const hit = t0 + 1.38;
    this.tone(ctx, dest, { freq: 98, endFreq: 32, start: hit, dur: 0.95, type: 'sine', gain: 0.48, attack: 0.006 });
    this.noiseBurst(ctx, dest, { start: hit, dur: 0.65, filterType: 'lowpass', freq: 900, q: 1.1, gain: 0.28 });
    // Haunting crimson bell overtones
    [587.33, 659.25, 880.0, 1046.5].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: hit + 0.06 + i * 0.22, dur: 1.6, type: 'sine', gain: 0.14, attack: 0.012, detune: i % 2 ? 4 : -4 });
    });
  }

  private playUltHydro(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.96);
    const t0 = ctx.currentTime + 0.02;
    // Flowing water harp arpeggio (C maj9)
    const arp = [261.63, 329.63, 392.0, 493.88, 587.33, 659.25, 783.99, 987.77, 1174.66];
    arp.forEach((f, idx) => {
      const st = t0 + idx * 0.095;
      this.tone(ctx, dest, { freq: f, start: st, dur: 1.15, type: 'sine', gain: 0.16, attack: 0.01 });
      this.tone(ctx, dest, { freq: f * 2, start: st + 0.02, dur: 0.7, type: 'triangle', gain: 0.05 });
    });
    // Splash shimmer at peak
    this.noiseBurst(ctx, dest, { start: t0 + 0.75, dur: 0.7, filterType: 'highpass', freq: 2400, q: 0.8, gain: 0.12 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f) => {
      this.tone(ctx, dest, { freq: f, start: t0 + 0.88, dur: 2.1, type: 'triangle', gain: 0.10, attack: 0.2, filterHz: 2600 });
    });
  }

  private playUltSakura(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.96);
    const t0 = ctx.currentTime + 0.02;
    // Guzheng / koto pentatonic cascade (D-E-F#-A-B-D5-E5-A5)
    const koto = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 880.0, 1174.66];
    koto.forEach((f, idx) => {
      const st = t0 + idx * 0.13;
      this.tone(ctx, dest, { freq: f, start: st, dur: 1.1, type: 'triangle', gain: 0.20, attack: 0.006, filterHz: 3200 });
      this.tone(ctx, dest, { freq: f * 2, start: st, dur: 0.45, type: 'sine', gain: 0.07, attack: 0.005 });
    });
    // Warm sakura shrine bell & flute pad
    [440.0, 587.33, 739.99].forEach((f) => {
      this.tone(ctx, dest, { freq: f, start: t0 + 0.95, dur: 2.2, type: 'sine', gain: 0.10, attack: 0.26 });
    });
  }

  private playClothFury(): void {
    // Prism Shockwave: 0.27s charge swell -> ignition blast -> plasma beam +
    // crystalline prism chord + ground rumble and debris crackle (~2.3s).
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 1.0);
    const t0 = ctx.currentTime + 0.01;
    const hit = t0 + 0.27;

    // Charge: rising reactive rumble + reverse intake whoosh.
    this.tone(ctx, dest, { freq: 52, endFreq: 215, start: t0, dur: 0.30, type: 'sawtooth', gain: 0.22, attack: 0.03, filterHz: 560 });
    this.tone(ctx, dest, { freq: 110, endFreq: 440, start: t0 + 0.03, dur: 0.27, type: 'triangle', gain: 0.12, attack: 0.05 });
    this.noiseBurst(ctx, dest, { start: t0, dur: 0.28, filterType: 'bandpass', freq: 520, q: 1.1, gain: 0.16 });

    // Ignition: sub drop + crack + wide shockwave whoosh + bright snap.
    this.tone(ctx, dest, { freq: 132, endFreq: 30, start: hit, dur: 0.95, type: 'sine', gain: 0.60, attack: 0.004 });
    this.noiseBurst(ctx, dest, { start: hit, dur: 0.85, filterType: 'lowpass', freq: 1200, q: 0.9, gain: 0.34 });
    this.noiseBurst(ctx, dest, { start: hit, dur: 0.52, filterType: 'bandpass', freq: 760, q: 1.6, gain: 0.22 });
    this.noiseBurst(ctx, dest, { start: hit + 0.01, dur: 0.32, filterType: 'highpass', freq: 3200, q: 0.8, gain: 0.16 });

    // Plasma stream racing across the screen.
    this.tone(ctx, dest, { freq: 196, endFreq: 92, start: hit, dur: 1.15, type: 'sawtooth', gain: 0.14, attack: 0.012, filterHz: 900, detune: 7 });
    this.tone(ctx, dest, { freq: 294, endFreq: 147, start: hit + 0.02, dur: 1.0, type: 'triangle', gain: 0.10, attack: 0.02 });

    // Ground rumble under the crater.
    this.tone(ctx, dest, { freq: 44, endFreq: 34, start: hit, dur: 1.5, type: 'sawtooth', gain: 0.16, attack: 0.03, filterHz: 140 });

    // Prismatic crystalline chord sparkles around the crescent.
    [369.99, 554.37, 739.99, 880.0, 1108.73, 1479.98].forEach((f, i) => {
      this.tone(ctx, dest, {
        freq: f, start: hit + 0.04 + i * 0.035, dur: 1.45 - i * 0.08,
        type: i % 2 ? 'sine' : 'triangle', gain: 0.085, attack: 0.008, detune: i % 2 ? 5 : -5,
      });
    });

    // Rock debris crackling off the rim.
    for (let i = 0; i < 5; i++) {
      this.noiseBurst(ctx, dest, {
        start: hit + 0.16 + i * 0.13, dur: 0.09, filterType: 'bandpass',
        freq: 1400 + i * 380, q: 3.2, gain: 0.055,
      });
    }

    // Airy prism tail fading out.
    [587.33, 739.99, 1108.73].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: hit + 1.0 + i * 0.03, dur: 1.0, type: 'sine', gain: 0.05, attack: 0.2 });
    });
  }

  private playEntrance(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.85);
    const t0 = ctx.currentTime + 0.02;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + i * 0.08, dur: 0.9, type: 'sine', gain: 0.16, attack: 0.01 });
    });
  }

  private playSparkleCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.72);
    const t0 = ctx.currentTime + 0.01;
    [783.99, 987.77, 1318.51].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + i * 0.07, dur: 0.45, type: 'sine', gain: 0.14 });
    });
  }

  private playDanceBeat(id: string): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.88);
    const bpm = id.includes('idol') || id.includes('charleston') ? 128 : 118;
    const beat = 60 / bpm;
    const bars = 2; // 8 beats (~3.8-4.1s pleasant musical loop matching the dance clip)
    const totalBeats = bars * 4;
    const melody = [523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880.0, 783.99];
    const bass = [130.81, 130.81, 164.81, 164.81, 146.83, 146.83, 196.0, 196.0];
    const t0 = ctx.currentTime + 0.02;
    for (let b = 0; b < totalBeats; b++) {
      const st = t0 + b * beat;
      // Soft pop kick on every beat
      this.tone(ctx, dest, { freq: 118, endFreq: 42, start: st, dur: 0.16, type: 'sine', gain: 0.28, attack: 0.004 });
      // Light hi-hat on offbeat
      this.noiseBurst(ctx, dest, { start: st + beat * 0.5, dur: 0.055, filterType: 'highpass', freq: 5200, q: 1.5, gain: 0.07 });
      // Warm pluck bass + sparkle melody
      this.tone(ctx, dest, { freq: bass[b % bass.length], start: st, dur: beat * 0.82, type: 'triangle', gain: 0.16, filterHz: 900 });
      this.tone(ctx, dest, { freq: melody[b % melody.length], start: st, dur: beat * 0.72, type: 'sine', gain: 0.15, attack: 0.01 });
      this.tone(ctx, dest, { freq: melody[(b + 2) % melody.length], start: st + beat * 0.5, dur: beat * 0.42, type: 'triangle', gain: 0.09, attack: 0.008 });
    }
  }

  private playButterflyCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.72);
    const t0 = ctx.currentTime + 0.02;
    [880, 1046.5, 1318.5, 1567.98, 1318.5].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + i * 0.085, dur: 0.52, type: 'sine', gain: 0.12 });
    });
  }

  private playStargazeCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.76);
    const t0 = ctx.currentTime + 0.02;
    [523.25, 783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + i * 0.11, dur: 0.85, type: 'sine', gain: 0.13, attack: 0.008 });
    });
  }

  private playBreezeCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.72);
    const t0 = ctx.currentTime + 0.02;
    this.noiseBurst(ctx, dest, { start: t0, dur: 0.9, filterType: 'bandpass', freq: 1100, q: 1.8, gain: 0.10 });
    [587.33, 739.99, 880, 1174.66].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + 0.08 + i * 0.12, dur: 0.75, type: 'sine', gain: 0.10 });
    });
  }

  private playRainCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.68);
    const t0 = ctx.currentTime + 0.02;
    this.noiseBurst(ctx, dest, { start: t0, dur: 1.0, filterType: 'highpass', freq: 2600, q: 0.9, gain: 0.07 });
    [440, 523.25, 659.25, 783.99].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + i * 0.16, dur: 0.7, type: 'sine', gain: 0.10 });
    });
  }

  private playPerfAngryClaw(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.92);
    const t0 = ctx.currentTime + 0.02;
    // Dramatic taiko tension pulse during anticipation & charge
    [0.0, 0.48, 0.96, 1.44, 1.86, 2.22, 2.54, 2.82].forEach((off, i) => {
      const f = i >= 4 ? 110 : 88;
      this.tone(ctx, dest, { freq: f, endFreq: 42, start: t0 + off, dur: 0.24, type: 'sine', gain: 0.26, attack: 0.005 });
    });
    // Rising dramatic fifths before impact
    this.tone(ctx, dest, { freq: 220, endFreq: 440, start: t0 + 1.9, dur: 1.5, type: 'sawtooth', gain: 0.10, filterHz: 950 });
    // Dual claw slash stings aligned with beats at 5.30s and 6.60s
    [5.28, 6.58].forEach((hit) => {
      this.tone(ctx, dest, { freq: 146, endFreq: 38, start: t0 + hit, dur: 0.45, type: 'sine', gain: 0.42, attack: 0.004 });
      this.noiseBurst(ctx, dest, { start: t0 + hit, dur: 0.34, filterType: 'bandpass', freq: 2100, q: 1.0, gain: 0.24 });
      [587.33, 880.0].forEach((f) => {
        this.tone(ctx, dest, { freq: f, start: t0 + hit + 0.03, dur: 0.52, type: 'triangle', gain: 0.14 });
      });
    });
  }

  private playPerfKissRush(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.88);
    const t0 = ctx.currentTime + 0.02;
    // Sweet celesta / music-box Fmaj9 arpeggio
    const notes = [349.23, 440.0, 523.25, 659.25, 783.99, 880.0, 1046.5, 1318.51];
    notes.forEach((f, idx) => {
      const st = t0 + 0.35 + idx * 0.26;
      this.tone(ctx, dest, { freq: f, start: st, dur: 1.05, type: 'sine', gain: 0.15, attack: 0.01 });
      this.tone(ctx, dest, { freq: f * 2, start: st + 0.02, dur: 0.55, type: 'triangle', gain: 0.05, attack: 0.008 });
    });
    // Warm heart chord bloom at nuzzle climax (~4.8s)
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(ctx, dest, { freq: f, start: t0 + 4.4 + i * 0.07, dur: 2.0, type: 'sine', gain: 0.12, attack: 0.06 });
    });
  }

  private playPerfZoomies(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.86);
    const t0 = ctx.currentTime + 0.02;
    // Playful pizzicato gallop motif (G major pentatonic)
    const motif = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 659.25, 587.33, 783.99, 880.0, 987.77, 1174.66];
    motif.forEach((f, idx) => {
      const st = t0 + idx * 0.22;
      this.tone(ctx, dest, { freq: f, start: st, dur: 0.24, type: 'triangle', gain: 0.17, attack: 0.005, filterHz: 2400 });
      if (idx % 2 === 0) {
        this.tone(ctx, dest, { freq: 146.8, endFreq: 73.4, start: st, dur: 0.12, type: 'sine', gain: 0.18, attack: 0.004 });
      }
    });
  }

  private playPerfMischief(): void {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const dest = this.masterGain(ctx, 0.82);
    const t0 = ctx.currentTime + 0.02;
    // Sneaky comic pizzicato tiptoe
    const tiptoe = [261.63, 311.13, 293.66, 349.23, 329.63, 392.0];
    tiptoe.forEach((f, idx) => {
      this.tone(ctx, dest, { freq: f, start: t0 + idx * 0.19, dur: 0.16, type: 'triangle', gain: 0.15, attack: 0.005, filterHz: 1400 });
    });
    // Cheeky downward comic slide
    this.tone(ctx, dest, { freq: 392.0, endFreq: 196.0, start: t0 + 1.25, dur: 0.42, type: 'sine', gain: 0.18, attack: 0.01 });
  }
}

export const fxMusic = new FxMusicPlayer();
