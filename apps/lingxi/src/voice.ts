// 声音: the cat reads its speech bubbles aloud, meows, purrs and makes the small sounds of play.
//
// The cat's stock lines (greetings, petting, the set pieces' lines - data/voice-lines.ts) ship as audio, made ahead
// of time by scripts/build-voice-pack.mjs (public/voice/<voice>/<key>.mp3, listed in data/voice-pack.json): they play
// at once, offline, with or without edge-tts. Anything else is spoken as it comes:
// Speech is edge-tts through the host (src-tauri voice.rs: the cute zh-CN-YunxiaNeural, cached per line); without it,
// offline or on any failure, the system's own Chinese voice reads the line instead, pitched up. The sounds are made
// here with WebAudio - no audio files, nothing to license. Everything is off until 设置 / 声音 turns it on, and
// nothing plays while the cat is hidden or nobody can see the screen.

import voicePack from './data/voice-pack.json' with { type: 'json' };

export interface VoiceSettings {
  /** Speech bubbles read aloud. */
  enabled: boolean;
  /** Meows, purring and the toy sounds. */
  sfx: boolean;
  /** 0..1, speech and sounds alike. */
  volume: number;
  voice: string;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { enabled: false, sfx: false, volume: 0.7, voice: 'zh-CN-YunxiaNeural' };

/** How each voice is delivered (edge-tts --rate %, --pitch Hz): a touch brighter than its narration default. */
export const VOICE_DELIVERY: Record<string, { rate: number; pitch: number }> = {
  'zh-CN-YunxiaNeural': { rate: 5, pitch: 8 },
  'zh-CN-XiaoyiNeural': { rate: 5, pitch: 5 },
};

/** Longest line read aloud (characters): the first sentence or two, never a paragraph. */
export const SPEAK_MAX = 48;

/**
 * What of a bubble's text is worth saying aloud. Emoji, kaomoji, links, code and markdown read out as noise ("笑脸",
 * "井号"), so they go; a long line is cut at the end of a sentence (or a pause) within SPEAK_MAX.
 */
export function speakableText(text: string): string {
  let t = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️/gu, '')
    // kaomoji: a bracket with no word in it ((๑•̀ㅂ•́)و✧ - its letters are Hangul and Arabic, not words)
    .replace(/[(（][^()（）\p{Script=Han}A-Za-z0-9]*[)）]/gu, ' ')
    // and then only what reads as words: Chinese, Latin letters, digits and ordinary punctuation
    .replace(/[^\p{Script=Han}A-Za-z0-9\s，。！？、；：,.!?;:…～\-—"'“”‘’（）()%]/gu, ' ')
    .replace(/～+/g, '～')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= SPEAK_MAX) return t;
  const head = t.slice(0, SPEAK_MAX);
  const sentence = Math.max(...['。', '！', '？', '!', '?', '…', '；'].map((m) => head.lastIndexOf(m)));
  if (sentence >= 8) return head.slice(0, sentence + 1);
  const pause = Math.max(head.lastIndexOf('，'), head.lastIndexOf(','), head.lastIndexOf('、'));
  t = pause >= 8 ? head.slice(0, pause) : head;
  return `${t}…`;
}

/**
 * A line's name in the voice pack: FNV-1a (64-bit) over voice, delivery and the spoken text, so the build script and
 * the player agree on it without sharing anything but this function.
 */
export function voiceKey(voice: string, rate: number, pitch: number, text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(`${voice}|${rate}|${pitch}|${text}`)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

const PACKED: Record<string, Set<string>> = Object.fromEntries(
  Object.entries((voicePack as { voices: Record<string, string[]> }).voices).map(([voice, keys]) => [voice, new Set(keys)]),
);
/** The packed recording of `text` (already speakable) in `voice`, if the app ships one. */
export function packedLine(voice: string, text: string): string | null {
  const delivery = VOICE_DELIVERY[voice] ?? { rate: 0, pitch: 0 };
  const key = voiceKey(voice, delivery.rate, delivery.pitch, text);
  return PACKED[voice]?.has(key) ? `voice/${voice}/${key}.mp3` : null;
}

/** Real recorded feline vocalization styles (backed by curated real cat MP3 recordings in public/sfx/cat/). */
export const MEOW_STYLES = [
  'tender',      // 温柔撒娇「咪呜～」
  'trill',       // 好奇问号「嗯噜？」
  'nya',         // 元气轻叫「喵～」
  'chirp',       // 兴奋小啾「啾咪！」
  'long_coax',   // 拖长撒娇「喵——呜～」
  'tiny_peep',   // 奶猫小声「咪！」
  'purr_meow',   // 呼噜夹喵「呼噜喵～」
  'grumble',     // 轻哼傲娇「唔喵」
  'chatter',     // 捕猎咔咔「咔咔咔！」
  'yawn_squeak', // 打哈欠小奶音「啊呜～」
] as const;
export type MeowStyle = (typeof MEOW_STYLES)[number];

/** Real cat recordings shipped in public/sfx/cat/<id>.mp3 (curated Mixkit cat recordings + real purr loop). */
export const REAL_CAT_CLIPS = [
  'meow-sweet',     // Primary: Sweet kitty meow (mixkit 93)
  'meow-begging',   // Primary: Cartoon kitty begging meow (mixkit 92 full)
  'meow-beg1',      // Primary: Cartoon kitty begging meow (single call edit)
  'meow-attention', // Supporting: Little cat attention meow (mixkit 86)
  'meow-cartoon',   // Supporting: Cartoon little cat meow (mixkit 91)
  'meow-hungry',    // Supporting: Domestic cat hungry meow (mixkit 45)
  'meow-angry',     // Supporting: Angry wild cat roar (mixkit 89, hiss / startle / grumble)
  'purr-loop',      // Seamless 5.8s real cat purr loop
] as const;
export type RealCatClip = (typeof REAL_CAT_CLIPS)[number];

/** Style -> preferred real cat recording pool (weighted toward Sweet kitty & Cartoon kitty begging as primary). */
export const REAL_MEOW_MAP: Record<MeowStyle, readonly RealCatClip[]> = {
  tender:      ['meow-sweet', 'meow-beg1', 'meow-begging'],
  trill:       ['meow-beg1', 'meow-sweet'],
  nya:         ['meow-sweet', 'meow-beg1', 'meow-sweet'],
  chirp:       ['meow-attention', 'meow-sweet'],
  long_coax:   ['meow-begging', 'meow-cartoon', 'meow-sweet'],
  tiny_peep:   ['meow-attention', 'meow-beg1'],
  purr_meow:   ['meow-hungry', 'meow-beg1', 'meow-sweet'],
  grumble:     ['meow-angry', 'meow-hungry'],
  chatter:     ['meow-attention', 'meow-sweet'],
  yawn_squeak: ['meow-cartoon', 'meow-hungry'],
};

/** Weighted pool when voice.meow() is called without a specific style (~70% primary sweet/begging, ~30% supporting). */
const RANDOM_MEOW_POOL: readonly MeowStyle[] = [
  'tender', 'tender', 'nya', 'nya', 'trill', 'long_coax', 'long_coax',
  'chirp', 'tiny_peep', 'purr_meow',
];

/** Subtle per-breed playback rate tinting (keeps 100% natural feline timbre while giving each cat character). */
export const CAT_MODEL_PITCH: Record<string, number> = {
  lingxi: 1.06, // 奶猫灵犀：略显奶气清脆
  a: 0.99,      // 三花猫：自然家猫
  b: 1.04,      // 小猫：轻柔甜美
  c: 0.96,      // 长毛巴厘：温润优雅
  e: 1.01,      // 狸花加白：清亮元气
};

/** The sounds of the set pieces and of play (voice.ts makes each one; nothing is a file). */
export type SoundName =
  | 'meow' | 'whoosh' | 'tap' | 'hiss' | 'swipe' | 'patter' | 'sparkle' | 'trickle' | 'fart' | 'plop' | 'scratch'
  | 'yarn_bat' | 'yarn_bounce' | 'yarn_throw' | 'bell' | 'feather' | 'laser_click' | 'laser_pounce';

export interface Voice {
  set(settings: VoiceSettings): void;
  readonly settings: VoiceSettings;
  /** Read a bubble aloud (the newest line wins: one still loading or playing is dropped). */
  speak(text: string): void;
  /**
   * Lines the cat says again and again (petting, greetings): fetched in the background once speech is on, so they play
   * at once - and the first fetch also starts the host's edge-tts worker, the slowest line of all (~4 s).
   */
  prewarm(lines: readonly string[]): void;
  stop(): void;
  /** Hidden, or nobody can see the screen: silent, and anything playing stops. */
  setMuted(muted: boolean): void;
  /** Match the cat's vocal timbre/family to the active 3D breed model ('lingxi' | 'a' | 'b' | 'c' | 'e'). */
  setCatModel?(model: string): void;
  /** Play a natural real-acoustic cat meow; picks a fresh varied voice unless `style` is given. */
  meow(style?: MeowStyle): void;
  /** Purr while petted; off eases out. */
  purr(on: boolean): void;
  /** The rush of air of a pounce or a jump. */
  whoosh(): void;
  /** A paw landing on the toy. */
  tap(): void;
  /** One of the set pieces' sounds; `durationMs` for the ones that go on (patter, trickle, scratch). */
  sound(name: SoundName, durationMs?: number): void;
  /** Live 0..1 vocal mouth-open envelope synchronized to actual meow/hiss audio playback. */
  mouthLevel(): number;
}

export function createVoice(deps: {
  synthesize(text: string, voice: string, rate: number, pitch: number): Promise<string>;
  /** Start the host's edge-tts worker ahead of the first line (it takes ~1.3 s to come up). */
  warm?(): Promise<void>;
  log?(message: string): void;
}): Voice {
  let settings = { ...DEFAULT_VOICE_SETTINGS };
  let muted = false;
  let line = 0; // the newest line's number: an older one arriving late is dropped
  let audio: HTMLAudioElement | null = null;
  let audioUrl: string | null = null;
  let lastFailure = '';
  let warmLines: readonly string[] = [];
  const warmed = new Set<string>();
  let warming = false;
  let speaking = 0; // live lines being fetched: the warm-up waits for them

  const log = (message: string) => deps.log?.(`[voice] ${message}`);
  const speechOn = () => settings.enabled && !muted && settings.volume > 0;
  const soundOn = () => settings.sfx && !muted && settings.volume > 0;

  function stopSpeech() {
    line++;
    if (audio) { audio.pause(); audio = null; }
    if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    try { globalThis.speechSynthesis?.cancel(); } catch { /* none */ }
  }

  function decodeBase64AudioUrl(b64: string): string {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
  }

  async function speakNow(text: string, mine: number) {
    const delivery = VOICE_DELIVERY[settings.voice] ?? { rate: 0, pitch: 0 };
    try {
      let url = packedLine(settings.voice, text);
      if (!url) {
        speaking++;
        let b64: string;
        try { b64 = await deps.synthesize(text, settings.voice, delivery.rate, delivery.pitch); } finally { speaking--; }
        if (mine !== line || !speechOn()) return;
        audioUrl = url = decodeBase64AudioUrl(b64);
      }
      audio = new Audio(url);
      audio.volume = settings.volume;
      audio.onended = () => { if (audioUrl === url) { URL.revokeObjectURL(url); audioUrl = null; audio = null; } };
      await audio.play();
      lastFailure = '';
    } catch (error) {
      if (mine !== line || !speechOn()) return;
      const why = String(error);
      if (why !== lastFailure) { lastFailure = why; log(`speech synthesis unavailable (no creepy system voice fallback): ${why}`); }
      // Never fall back to pitched-up macOS system voices (Eddy/Tingting at pitch=1.6 sounds eerie & alien).
      // Instead, let the cat give a gentle soft meow if SFX is on while keeping the speech bubble readable!
      if (soundOn()) voiceApi.meow('tender');
    }
  }

  /** Fetch each stock line not yet cached for this voice, one at a time, behind any live line. */
  async function warm() {
    if (warming) return;
    warming = true;
    try {
      await deps.warm?.().catch(() => undefined);
      for (const raw of warmLines) {
        if (!speechOn()) return;
        const text = speakableText(raw), key = `${settings.voice}|${text}`;
        if (!text || warmed.has(key) || packedLine(settings.voice, text)) continue;
        while (speaking > 0) await new Promise((r) => setTimeout(r, 250));
        const delivery = VOICE_DELIVERY[settings.voice] ?? { rate: 0, pitch: 0 };
        try { await deps.synthesize(text, settings.voice, delivery.rate, delivery.pitch); warmed.add(key); }
        catch { return; } // no edge-tts, or offline: the system voice needs no warming
        await new Promise((r) => setTimeout(r, 150));
      }
    } finally { warming = false; }
  }

  // --- sounds (WebAudio) ---------------------------------------------------------------------------------------------
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  function audioContext() {
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') void context.resume();
    master!.gain.value = settings.volume;
    return { ctx: context, out: master!, noise: noise! };
  }
  function noiseSource(ctx: AudioContext, buffer: AudioBuffer, loop = false) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    return source;
  }

  let purring: { stop(): void } | null = null;
  let vocal: { startAt: number; durationMs: number; peak: number } | null = null;
  let lastMeowStyle: MeowStyle | null = null;
  let lastClipId: RealCatClip | null = null;

  // --- Genuine recorded cat meow & purr AudioBuffer bank (public/sfx/cat/*.mp3) ---
  let catModel = 'lingxi';
  const realCatBuffers = new Map<RealCatClip, AudioBuffer>();
  let realCatLoading = false;

  function clipUrl(id: RealCatClip): string {
    return `sfx/cat/${id}.mp3`;
  }

  function warmRealCatSounds() {
    if (realCatLoading || typeof fetch === 'undefined' || typeof AudioContext === 'undefined') return;
    if (realCatBuffers.size >= REAL_CAT_CLIPS.length) return;
    realCatLoading = true;
    const { ctx } = audioContext();
    void Promise.all(
      REAL_CAT_CLIPS.map(async (id) => {
        if (realCatBuffers.has(id)) return;
        try {
          const res = await fetch(clipUrl(id));
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          realCatBuffers.set(id, buf);
        } catch (err) {
          log(`failed to load real cat sound ${id}: ${String(err)}`);
        }
      }),
    ).finally(() => { realCatLoading = false; });
  }
  function markVocal(durationSec: number, peak = 1) {
    vocal = { startAt: performance.now(), durationMs: Math.max(120, durationSec * 1000), peak };
  }

  /** Synthesize one expressive multi-formant feline syllable (dual vocal-tract F1/F2 formants + glottal warmth + breath). */
  function synthMeowSyllable(
    startOffset: number,
    spec: {
      dur: number;
      baseHz: number;
      pitchPoints: readonly [number, number][]; // [normalizedTime, multiplier]
      f1: [number, number, number];             // [startHz, midHz, endHz]
      f2: [number, number, number];             // [startHz, midHz, endHz]
      vibHz: number;
      vibDepth: number;
      amHz?: number;
      amDepth?: number;
      harmMix: number;
      gain: number;
      breath: number;
    },
  ) {
    const { ctx, out, noise: buffer } = audioContext();
    const t = ctx.currentTime + startOffset;
    const len = spec.dur;

    // Warm glottal source: triangle fundamental + mellow sawtooth harmonics
    const core = ctx.createOscillator();
    core.type = 'triangle';
    const harm = ctx.createOscillator();
    harm.type = 'sawtooth';
    const harmGain = ctx.createGain();
    harmGain.gain.value = spec.harmMix;

    const applyPitch = (osc: OscillatorNode) => {
      osc.frequency.setValueAtTime(spec.baseHz * spec.pitchPoints[0][1], t);
      for (let i = 1; i < spec.pitchPoints.length; i++) {
        const [u, mult] = spec.pitchPoints[i];
        osc.frequency.exponentialRampToValueAtTime(Math.max(80, spec.baseHz * mult), t + len * u);
      }
    };
    applyPitch(core);
    applyPitch(harm);

    // Organic throat vibrato / purr-trill pitch modulation
    const vibrato = ctx.createOscillator();
    const vibDepth = ctx.createGain();
    vibrato.frequency.value = spec.vibHz;
    vibDepth.gain.value = spec.baseHz * spec.vibDepth;
    vibrato.connect(vibDepth);
    vibDepth.connect(core.frequency);
    vibDepth.connect(harm.frequency);

    const srcMix = ctx.createGain();
    srcMix.gain.value = 1;
    core.connect(srcMix);
    harm.connect(harmGain).connect(srcMix);

    // Dual parallel vocal-tract formants (F1 chest/throat + F2 mouth vowel sweep "m-i-a-o-u")
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass'; f1.Q.value = 2.6;
    f1.frequency.setValueAtTime(spec.f1[0], t);
    f1.frequency.exponentialRampToValueAtTime(spec.f1[1], t + len * 0.45);
    f1.frequency.exponentialRampToValueAtTime(spec.f1[2], t + len);
    const f1Gain = ctx.createGain(); f1Gain.gain.value = 0.72;

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass'; f2.Q.value = 3.1;
    f2.frequency.setValueAtTime(spec.f2[0], t);
    f2.frequency.exponentialRampToValueAtTime(spec.f2[1], t + len * 0.42);
    f2.frequency.exponentialRampToValueAtTime(spec.f2[2], t + len);
    const f2Gain = ctx.createGain(); f2Gain.gain.value = 0.52;

    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.value = 3200;

    const level = ctx.createGain();
    level.gain.setValueAtTime(0.0001, t);
    level.gain.linearRampToValueAtTime(spec.gain, t + Math.min(0.055, len * 0.16));
    level.gain.setValueAtTime(spec.gain * 0.92, t + len * 0.56);
    level.gain.exponentialRampToValueAtTime(0.0008, t + len);

    srcMix.connect(f1).connect(f1Gain).connect(body);
    srcMix.connect(f2).connect(f2Gain).connect(body);

    // Optional trill/purr amplitude modulation (gives real "mrrp!" / "purr-meow" throat roll)
    const nodes: AudioScheduledSourceNode[] = [core, harm, vibrato];
    if (spec.amHz && spec.amDepth) {
      const amGate = ctx.createGain();
      amGate.gain.value = 1 - spec.amDepth * 0.5;
      const amOsc = ctx.createOscillator();
      amOsc.type = 'sine';
      amOsc.frequency.value = spec.amHz;
      const amDepthGain = ctx.createGain();
      amDepthGain.gain.value = spec.amDepth * 0.5;
      amOsc.connect(amDepthGain).connect(amGate.gain);
      body.connect(amGate).connect(level).connect(out);
      nodes.push(amOsc);
    } else {
      body.connect(level).connect(out);
    }

    // Soft airy breathiness at syllable onset
    if (spec.breath > 0) {
      const air = noiseSource(ctx, buffer);
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 2500;
      airFilter.Q.value = 1.4;
      const airGain = ctx.createGain();
      airGain.gain.setValueAtTime(0, t);
      airGain.gain.linearRampToValueAtTime(spec.breath, t + 0.035);
      airGain.gain.exponentialRampToValueAtTime(0.0005, t + len * 0.68);
      air.connect(airFilter).connect(airGain).connect(out);
      nodes.push(air);
    }

    for (const n of nodes) {
      n.start(t);
      n.stop(t + len + 0.05);
    }
  }

  /** Filtered noise under an envelope: [seconds, level] points from `at`, the shape of most of these sounds. */
  function noiseBurst(type: BiquadFilterType, frequency: number | [number, number], q: number, points: [number, number][], at = 0) {
    const { ctx, out, noise: buffer } = audioContext();
    const t = ctx.currentTime + at;
    const end = points[points.length - 1][0];
    // the noise buffer is 2 s: a longer sound (the stream) loops it
    const source = noiseSource(ctx, buffer, end > 1.5);
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.Q.value = q;
    const [from, to] = Array.isArray(frequency) ? frequency : [frequency, frequency];
    filter.frequency.setValueAtTime(from, t);
    if (to !== from) filter.frequency.exponentialRampToValueAtTime(to, t + end);
    const level = ctx.createGain();
    level.gain.setValueAtTime(0, t);
    for (const [when, value] of points) level.gain.linearRampToValueAtTime(value, t + when);
    source.connect(filter).connect(level).connect(out);
    source.start(t, Math.random()); source.stop(t + end + 0.02);
  }
  /** A pitched blip: `type` wave from one frequency to another under a click-free quick decay. */
  function blip(type: OscillatorType, from: number, to: number, seconds: number, peak: number, at = 0) {
    const { ctx, out } = audioContext();
    const t = ctx.currentTime + at;
    const tone = ctx.createOscillator();
    tone.type = type;
    tone.frequency.setValueAtTime(from, t);
    tone.frequency.exponentialRampToValueAtTime(to, t + seconds);
    const attack = Math.min(0.004, seconds * 0.16);
    const level = ctx.createGain();
    level.gain.setValueAtTime(0.0001, t);
    level.gain.linearRampToValueAtTime(peak, t + attack);
    level.gain.exponentialRampToValueAtTime(0.0008, t + seconds);
    tone.connect(level).connect(out);
    tone.start(t); tone.stop(t + seconds + 0.02);
  }

  /** One ultra-soft feline paw pad landing on a wooden desk: warm damped fleshy thud + whisper pad brush. */
  function pawPadTap(at: number, weight: number, frontPaw: boolean) {
    const { ctx, out, noise: buffer } = audioContext();
    const t = ctx.currentTime + at;
    const dur = frontPaw ? 0.034 : 0.028;

    // 1. Soft low-mid fleshy toe-pad micro-thump (heavily lowpass-damped, smooth 4ms attack -> ZERO click/blip!)
    const pad = ctx.createOscillator();
    pad.type = 'triangle';
    const startHz = (frontPaw ? 116 : 134) + (Math.random() - 0.5) * 18;
    const endHz = (frontPaw ? 58 : 68) + (Math.random() - 0.5) * 8;
    pad.frequency.setValueAtTime(startHz, t);
    pad.frequency.exponentialRampToValueAtTime(endHz, t + dur);

    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.value = frontPaw ? 220 : 250;
    padLp.Q.value = 0.7;

    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, t);
    padGain.gain.linearRampToValueAtTime(0.044 * weight, t + 0.0045);
    padGain.gain.exponentialRampToValueAtTime(0.0005, t + dur);

    pad.connect(padLp).connect(padGain).connect(out);
    pad.start(t);
    pad.stop(t + dur + 0.015);

    // 2. Whisper-light fur & paw-pad surface contact texture (soft warm mid-band, zero harsh white noise)
    const brush = noiseSource(ctx, buffer);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((frontPaw ? 820 : 980) + (Math.random() - 0.5) * 160, t);
    bp.Q.value = 1.35;
    const brushGain = ctx.createGain();
    brushGain.gain.setValueAtTime(0.0001, t);
    brushGain.gain.linearRampToValueAtTime(0.016 * weight, t + 0.004);
    brushGain.gain.exponentialRampToValueAtTime(0.0004, t + 0.022);

    brush.connect(bp).connect(brushGain).connect(out);
    brush.start(t, Math.random());
    brush.stop(t + 0.03);
  }

  const SOUNDS: Record<Exclude<SoundName, 'meow' | 'whoosh' | 'tap'>, (ms: number) => void> = {
    // fur up / angry cat roar (uses real Mixkit "Angry wild cat roar" clip when loaded)
    hiss: () => {
      warmRealCatSounds();
      const angryBuf = realCatBuffers.get('meow-angry');
      if (angryBuf) {
        const { ctx, out } = audioContext();
        const t = ctx.currentTime;
        const rate = (CAT_MODEL_PITCH[catModel] ?? 1.0) * (0.98 + Math.random() * 0.04);
        const src = ctx.createBufferSource();
        src.buffer = angryBuf;
        src.playbackRate.value = rate;
        const gain = ctx.createGain();
        gain.gain.value = 0.72;
        src.connect(gain).connect(out);
        src.start(t);
        markVocal(angryBuf.duration / rate, 0.92);
        return;
      }
      if (typeof Audio !== 'undefined') {
        try {
          const el = new Audio(clipUrl('meow-angry'));
          el.volume = Math.min(1, settings.volume * 0.72);
          markVocal(0.85, 0.92);
          void el.play().catch(() => {});
          return;
        } catch { /* fallback */ }
      }
      markVocal(0.75, 0.92);
      noiseBurst('bandpass', [3800, 5200], 0.8, [[0.06, 0.3], [0.5, 0.26], [0.8, 0]]);
    },
    // a claw through the air: quicker and brighter than the jump's whoosh, then the hit
    swipe: () => { noiseBurst('bandpass', [1200, 5200], 1.4, [[0.04, 0.32], [0.16, 0]]); blip('sine', 160, 60, 0.14, 0.35, 0.13); },
    // soft fleshy cat paws bounding across a wooden desk in natural 4-beat feline gallop cadence (da-da...da-da)
    patter: (ms) => {
      const totalSec = ms / 1000;
      const cycleSec = 0.34;
      // Asymmetric rotary-gallop footfalls within each bound: [offsetSec, weight, isFrontPaw]
      const pattern: readonly [number, number, boolean][] = [
        [0.000, 0.78, false],
        [0.052, 0.68, false],
        [0.154, 1.00, true],
        [0.210, 0.86, true],
      ];
      let stepIdx = 0;
      for (let base = 0; base < totalSec - 0.02; base += cycleSec + (Math.random() - 0.5) * 0.024) {
        for (const [off, w, isFront] of pattern) {
          const at = base + off + (stepIdx === 0 ? 0 : (Math.random() - 0.5) * 0.01);
          if (at < 0 || at >= totalSec - 0.015) continue;
          // Gentle fade-in on very first pad and smooth fade-out at end of burst
          const edgeFade = Math.min(1, (totalSec - at) / 0.14);
          const envWeight = w * (stepIdx === 0 ? 0.82 : 1) * (0.45 + 0.55 * edgeFade);
          pawPadTap(at, envWeight, isFront);
          stepIdx++;
        }
      }
    },
    // a little chime of hearts: three bells rising
    sparkle: () => [1320, 1760, 2349].forEach((f, i) => { blip('sine', f, f * 0.98, 0.5, 0.12, i * 0.07); blip('sine', f * 2, f * 1.96, 0.25, 0.04, i * 0.07); }),
    // a gentle stream onto the floor: soft warm trickle + tiny rising Minnaert water-droplet bubbles
    trickle: (ms) => {
      const seconds = ms / 1000;
      noiseBurst('bandpass', [1420, 1620], 2.2, [
        [0.18, 0.095],
        [seconds * 0.48, 0.088],
        [seconds * 0.82, 0.082],
        [seconds, 0],
      ]);
      for (let at = 0.12; at < seconds - 0.22; at += 0.19 + Math.random() * 0.18) {
        const f0 = 660 + Math.random() * 260;
        blip('sine', f0, f0 * (1.35 + Math.random() * 0.22), 0.036, 0.018, at);
      }
    },
    // pfff-rrt: a low buzz that wobbles, with breath
    fart: () => {
      const { ctx, out } = audioContext();
      const t = ctx.currentTime, length = 0.32 + Math.random() * 0.12;
      const buzz = ctx.createOscillator();
      buzz.type = 'sawtooth';
      buzz.frequency.setValueAtTime(110, t);
      buzz.frequency.linearRampToValueAtTime(75, t + length);
      const wobble = ctx.createOscillator(), depth = ctx.createGain();
      wobble.frequency.value = 23; depth.gain.value = 18;
      wobble.connect(depth).connect(buzz.frequency);
      const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 520; low.Q.value = 2;
      const level = ctx.createGain();
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(0.4, t + 0.03);
      level.gain.setValueAtTime(0.36, t + length * 0.7);
      level.gain.exponentialRampToValueAtTime(0.001, t + length);
      buzz.connect(low).connect(level).connect(out);
      buzz.start(t); wobble.start(t); buzz.stop(t + length + 0.02); wobble.stop(t + length + 0.02);
      noiseBurst('lowpass', 900, 0.7, [[0.02, 0.08], [length, 0]]);
    },
    // something soft landing: a cute muffled cushioned plop
    plop: () => {
      const { ctx, out } = audioContext();
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(215 + (Math.random() - 0.5) * 24, t);
      osc.frequency.exponentialRampToValueAtTime(86, t + 0.12);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 440; lp.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.17, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.13);
      osc.connect(lp).connect(g).connect(out);
      osc.start(t); osc.stop(t + 0.15);
      blip('sine', 150, 265, 0.045, 0.032, 0.035);
    },
    // paws raking fine dry cat litter: soft alternating sand scrapes
    scratch: (ms) => {
      for (let at = 0; at < ms / 1000; at += 0.22 + Math.random() * 0.07) {
        noiseBurst('bandpass', [1750, 1020], 1.2, [[0.025, 0.10], [0.14, 0]], at);
        noiseBurst('bandpass', [2900, 2100], 1.5, [[0.02, 0.036], [0.11, 0]], at + 0.015);
      }
    },
    // plush yarn ball batted by a soft paw: warm muffled wool thwack + cozy fuzzy brush
    yarn_bat: () => {
      const { ctx, out, noise: buffer } = audioContext();
      const t = ctx.currentTime;
      const body = ctx.createOscillator();
      body.type = 'triangle';
      body.frequency.setValueAtTime(148 + Math.random() * 18, t);
      body.frequency.exponentialRampToValueAtTime(62, t + 0.095);
      const bodyLp = ctx.createBiquadFilter();
      bodyLp.type = 'lowpass';
      bodyLp.frequency.value = 340;
      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.001, t);
      bodyGain.gain.linearRampToValueAtTime(0.32, t + 0.008);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      body.connect(bodyLp).connect(bodyGain).connect(out);
      body.start(t); body.stop(t + 0.12);

      // Soft wool friction brush
      const brush = noiseSource(ctx, buffer);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(720, t);
      bp.frequency.exponentialRampToValueAtTime(1650, t + 0.07);
      bp.Q.value = 1.4;
      const brushGain = ctx.createGain();
      brushGain.gain.setValueAtTime(0.001, t);
      brushGain.gain.linearRampToValueAtTime(0.14, t + 0.012);
      brushGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      brush.connect(bp).connect(brushGain).connect(out);
      brush.start(t, Math.random()); brush.stop(t + 0.095);
    },
    // soft damped plush wool hop on desk or screen edge (durationMs encodes 0..1000 impact strength)
    yarn_bounce: (strengthMs) => {
      const s = Math.max(0.22, Math.min(1, strengthMs / 1000));
      const { ctx, out, noise: buffer } = audioContext();
      const t = ctx.currentTime;
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(165 + s * 45, t);
      thud.frequency.exponentialRampToValueAtTime(78, t + 0.065);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16 * s, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      thud.connect(gain).connect(out);
      thud.start(t); thud.stop(t + 0.085);

      const puff = noiseSource(ctx, buffer);
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass'; lp.frequency.value = 920; lp.Q.value = 1.1;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.001, t);
      pg.gain.linearRampToValueAtTime(0.055 * s, t + 0.008);
      pg.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      puff.connect(lp).connect(pg).connect(out);
      puff.start(t, Math.random()); puff.stop(t + 0.06);
    },
    // breezy flick swoosh when throwing the plush yarn ball
    yarn_throw: () => {
      noiseBurst('bandpass', [420, 1480], 1.5, [[0.04, 0.14], [0.17, 0]]);
      blip('sine', 260, 420, 0.08, 0.06);
    },
    // sparkling miniature golden cat-collar jingle bell (multi-partial shimmer + tiny double tinkle)
    bell: (intensityMs) => {
      const s = Math.max(0.3, Math.min(1, intensityMs / 1000));
      const { ctx, out } = audioContext();
      const base = 3120 + (Math.random() - 0.5) * 180;
      const partials = [
        [1.0, 0.085 * s, 0.34],
        [1.52, 0.058 * s, 0.28],
        [2.07, 0.036 * s, 0.20],
        [2.74, 0.022 * s, 0.14],
      ];
      // Two tiny rapid clapper hits (0ms and 48ms) make it unmistakably a real jingle bell!
      for (const offset of [0, 0.048]) {
        const hitScale = offset === 0 ? 1.0 : 0.62;
        const t = ctx.currentTime + offset;
        for (const [ratio, amp, dur] of partials) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(base * ratio, t);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0005, t);
          g.gain.linearRampToValueAtTime(amp * hitScale, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
          osc.connect(g).connect(out);
          osc.start(t); osc.stop(t + dur + 0.02);
        }
      }
    },
    // silky feather wand air-flutter
    feather: () => {
      noiseBurst('bandpass', [1150, 2900], 1.6, [[0.03, 0.12], [0.11, 0.07], [0.22, 0]]);
      noiseBurst('bandpass', [1800, 1200], 1.8, [[0.02, 0.08], [0.12, 0]], 0.07);
    },
    // crisp mechanical pen-click when activating the laser pointer
    laser_click: () => {
      blip('triangle', 2200, 680, 0.022, 0.14, 0);
      blip('sine', 3400, 1200, 0.016, 0.09, 0.018);
    },
    // brisk double paw-pat landing on smooth desk when pouncing onto the laser dot
    laser_pounce: () => {
      blip('sine', 240, 92, 0.055, 0.19, 0);
      blip('sine', 210, 84, 0.055, 0.15, 0.052);
      noiseBurst('bandpass', [1400, 900], 1.2, [[0.01, 0.09], [0.06, 0]], 0);
      noiseBurst('bandpass', [1300, 850], 1.2, [[0.01, 0.07], [0.055, 0]], 0.052);
    },
  };

  const voiceApi: Voice = {
    get settings() { return settings; },
    set(next) {
      settings = { ...DEFAULT_VOICE_SETTINGS, ...next };
      if (master) master.gain.value = settings.volume;
      if (!speechOn()) stopSpeech();
      if (!soundOn()) this.purr(false);
      else warmRealCatSounds();
      if (speechOn()) void warm();
    },
    setCatModel(next) {
      const normalized = next || 'lingxi';
      if (normalized === catModel) return;
      catModel = normalized;
      if (soundOn()) warmRealCatSounds();
    },
    prewarm(lines) {
      warmLines = [...lines];
      if (speechOn()) void warm();
    },
    speak(text) {
      if (!speechOn()) return;
      const said = speakableText(text);
      if (!said) return;
      stopSpeech();
      void speakNow(said, line);
    },
    stop: stopSpeech,
    setMuted(next) {
      muted = next;
      if (muted) { stopSpeech(); this.purr(false); vocal = null; }
    },
    mouthLevel() {
      if (!vocal || muted) return 0;
      const elapsed = performance.now() - vocal.startAt;
      if (elapsed < 0 || elapsed >= vocal.durationMs) {
        vocal = null;
        return 0;
      }
      const u = elapsed / vocal.durationMs;
      // Quick attack, rounded vocal hold, smooth close at the end of the meow.
      const attack = Math.min(1, u / 0.16);
      const release = Math.min(1, (1 - u) / 0.26);
      const env = attack * release * (0.75 + 0.25 * Math.sin(Math.PI * u));
      return Math.max(0, Math.min(1, env * vocal.peak));
    },

    sound(name, durationMs = 1200) {
      if (!soundOn()) return;
      if (name === 'meow') return this.meow();
      if (name === 'whoosh') return this.whoosh();
      if (name === 'tap') return this.tap();
      SOUNDS[name](Math.max(100, Math.min(8000, durationMs)));
    },

    meow(requestedStyle?: MeowStyle) {
      if (!soundOn()) return;
      warmRealCatSounds();
      let style: MeowStyle;
      if (requestedStyle && MEOW_STYLES.includes(requestedStyle)) {
        style = requestedStyle;
      } else {
        const pool = RANDOM_MEOW_POOL.filter((s) => s !== lastMeowStyle);
        style = pool[Math.floor(Math.random() * pool.length)];
      }
      lastMeowStyle = style;

      // Pick a genuine recorded cat clip matching the requested mood (avoid repeating the exact same clip twice)
      const candidates = REAL_MEOW_MAP[style];
      const fresh = candidates.filter((id) => id !== lastClipId);
      const chosen = (fresh.length > 0 ? fresh : candidates)[Math.floor(Math.random() * (fresh.length > 0 ? fresh.length : candidates.length))];
      lastClipId = chosen;

      const baseRate = CAT_MODEL_PITCH[catModel] ?? 1.0;
      const rate = baseRate * (0.975 + Math.random() * 0.05);
      const realBuf = realCatBuffers.get(chosen);
      if (realBuf) {
        const { ctx, out } = audioContext();
        const t = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = realBuf;
        src.playbackRate.value = rate;
        const gain = ctx.createGain();
        gain.gain.value = 0.85;
        src.connect(gain).connect(out);
        src.start(t);
        const peak = style === 'tiny_peep' || style === 'trill' ? 0.78 : 0.94;
        markVocal(realBuf.duration / rate, peak);
        return;
      }

      // First-frame fallback before AudioBuffer finishes decoding (~30ms): play the genuine MP3 directly!
      if (typeof Audio !== 'undefined') {
        try {
          const el = new Audio(clipUrl(chosen));
          el.volume = Math.min(1, settings.volume * 0.85);
          el.playbackRate = rate;
          markVocal(0.8 / rate, 0.88);
          void el.play().catch(() => {});
          return;
        } catch { /* fall through to synth only in headless environments */ }
      }
      // Subtle per-call pitch & tempo humanization so no two meows sound identical
      const jitter = 0.94 + Math.random() * 0.13;

      switch (style) {
        case 'trill': {
          // Curious rising closed-mouth greeting trill "嗯噜？"
          const dur = 0.34 * (0.94 + Math.random() * 0.14);
          markVocal(dur, 0.72);
          synthMeowSyllable(0, {
            dur,
            baseHz: 540 * jitter,
            pitchPoints: [[0, 0.92], [0.45, 1.24], [0.84, 1.56], [1, 1.44]],
            f1: [760, 1080, 920],
            f2: [1650, 2150, 1820],
            vibHz: 26,
            vibDepth: 0.038,
            amHz: 27,
            amDepth: 0.36,
            harmMix: 0.22,
            gain: 0.27,
            breath: 0.028,
          });
          break;
        }
        case 'nya': {
          // Bright cheerful open-mouth "喵～"
          const dur = 0.42 * (0.94 + Math.random() * 0.14);
          markVocal(dur, 0.92);
          synthMeowSyllable(0, {
            dur,
            baseHz: 630 * jitter,
            pitchPoints: [[0, 0.96], [0.28, 1.40], [0.68, 1.12], [1, 0.90]],
            f1: [900, 1280, 820],
            f2: [2250, 1650, 1180],
            vibHz: 7.2,
            vibDepth: 0.016,
            harmMix: 0.26,
            gain: 0.29,
            breath: 0.035,
          });
          break;
        }
        case 'chirp': {
          // Playful excited double bird-chirp "啾咪！"
          const d1 = 0.15;
          const d2 = 0.20;
          markVocal(d1 + 0.06 + d2, 0.85);
          synthMeowSyllable(0, {
            dur: d1,
            baseHz: 760 * jitter,
            pitchPoints: [[0, 0.95], [0.65, 1.46], [1, 1.28]],
            f1: [1050, 1380, 1120],
            f2: [2400, 2750, 2100],
            vibHz: 18,
            vibDepth: 0.024,
            harmMix: 0.18,
            gain: 0.24,
            breath: 0.025,
          });
          synthMeowSyllable(d1 + 0.065, {
            dur: d2,
            baseHz: 790 * jitter,
            pitchPoints: [[0, 1.02], [0.42, 1.52], [1, 1.15]],
            f1: [980, 1320, 900],
            f2: [2350, 2550, 1650],
            vibHz: 14,
            vibDepth: 0.02,
            harmMix: 0.2,
            gain: 0.26,
            breath: 0.026,
          });
          break;
        }
        case 'long_coax': {
          // Affectionate drawn-out pleading "喵——呜～" with upward question tail
          const dur = 0.72 * (0.94 + Math.random() * 0.12);
          markVocal(dur, 0.98);
          synthMeowSyllable(0, {
            dur,
            baseHz: 575 * jitter,
            pitchPoints: [[0, 0.92], [0.24, 1.38], [0.58, 1.10], [0.82, 0.96], [1, 1.14]],
            f1: [860, 1220, 740],
            f2: [2280, 1520, 1080],
            vibHz: 6.4,
            vibDepth: 0.020,
            harmMix: 0.27,
            gain: 0.30,
            breath: 0.036,
          });
          break;
        }
        case 'tiny_peep': {
          // Ultra-cute tiny baby-kitten squeak "咪！"
          const dur = 0.22 * (0.92 + Math.random() * 0.16);
          markVocal(dur, 0.78);
          synthMeowSyllable(0, {
            dur,
            baseHz: 860 * jitter,
            pitchPoints: [[0, 0.98], [0.35, 1.36], [1, 1.06]],
            f1: [1120, 1460, 1050],
            f2: [2550, 2200, 1780],
            vibHz: 9.0,
            vibDepth: 0.015,
            harmMix: 0.16,
            gain: 0.24,
            breath: 0.032,
          });
          break;
        }
        case 'purr_meow': {
          // Velvety throat purr rolling directly into a soft happy meow "呼噜喵～"
          const dur = 0.58 * (0.95 + Math.random() * 0.12);
          markVocal(dur, 0.88);
          synthMeowSyllable(0, {
            dur,
            baseHz: 510 * jitter,
            pitchPoints: [[0, 0.82], [0.32, 1.02], [0.64, 1.34], [1, 0.95]],
            f1: [680, 1120, 790],
            f2: [1520, 1980, 1160],
            vibHz: 25,
            vibDepth: 0.034,
            amHz: 25.5,
            amDepth: 0.42,
            harmMix: 0.24,
            gain: 0.28,
            breath: 0.034,
          });
          break;
        }
        case 'grumble': {
          // Low playful sassy pout "唔喵"
          const dur = 0.36 * (0.94 + Math.random() * 0.12);
          markVocal(dur, 0.86);
          synthMeowSyllable(0, {
            dur,
            baseHz: 445 * jitter,
            pitchPoints: [[0, 1.08], [0.32, 1.18], [0.75, 0.86], [1, 0.78]],
            f1: [720, 960, 660],
            f2: [1750, 1340, 960],
            vibHz: 31,
            vibDepth: 0.042,
            amHz: 30,
            amDepth: 0.28,
            harmMix: 0.34,
            gain: 0.29,
            breath: 0.042,
          });
          break;
        }
        case 'chatter': {
          // Hunting prey-watch ekekek rapid staccato chatter "咔咔咔！"
          const pulses = 3;
          const step = 0.095;
          markVocal(pulses * step + 0.04, 0.76);
          for (let i = 0; i < pulses; i++) {
            synthMeowSyllable(i * step, {
              dur: 0.068,
              baseHz: (720 + i * 35) * jitter,
              pitchPoints: [[0, 1.05], [0.45, 1.28], [1, 0.88]],
              f1: [1100, 1450, 950],
              f2: [2400, 2750, 1850],
              vibHz: 24,
              vibDepth: 0.03,
              harmMix: 0.26,
              gain: 0.22,
              breath: 0.04,
            });
          }
          break;
        }
        case 'yawn_squeak': {
          // Sleepy stretching kitten yawn squeak "啊呜～"
          const dur = 0.62 * (0.94 + Math.random() * 0.12);
          markVocal(dur, 0.82);
          synthMeowSyllable(0, {
            dur,
            baseHz: 660 * jitter,
            pitchPoints: [[0, 1.12], [0.3, 1.02], [0.7, 0.80], [1, 0.68]],
            f1: [1120, 920, 620],
            f2: [2100, 1520, 980],
            vibHz: 6.2,
            vibDepth: 0.015,
            harmMix: 0.18,
            gain: 0.22,
            breath: 0.052,
          });
          break;
        }
        case 'tender':
        default: {
          // Soft affectionate baby-kitten "咪呜～"
          const dur = 0.54 * (0.94 + Math.random() * 0.14);
          markVocal(dur, 0.94);
          synthMeowSyllable(0, {
            dur,
            baseHz: 600 * jitter,
            pitchPoints: [[0, 0.95], [0.32, 1.42], [0.72, 1.04], [1, 0.85]],
            f1: [840, 1180, 720],
            f2: [2200, 1480, 980],
            vibHz: 7.4,
            vibDepth: 0.017,
            harmMix: 0.24,
            gain: 0.28,
            breath: 0.034,
          });
          break;
        }
      }
    },

    purr(on) {
      if (!on || !soundOn()) {
        purring?.stop();
        purring = null;
        return;
      }
      if (purring) return;
      warmRealCatSounds();
      const { ctx, out, noise: buffer } = audioContext();
      const t = ctx.currentTime;

      // Prefer genuine recorded seamless 5.8s feline purr loop (public/sfx/cat/purr-loop.mp3)
      const realPurr = realCatBuffers.get('purr-loop');
      if (realPurr) {
        const src = ctx.createBufferSource();
        src.buffer = realPurr;
        src.loop = true;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.68, t + 0.45);
        src.connect(gain).connect(out);
        src.start(t);
        purring = {
          stop() {
            const end = ctx.currentTime;
            gain.gain.cancelScheduledValues(end);
            gain.gain.setValueAtTime(gain.gain.value, end);
            gain.gain.linearRampToValueAtTime(0, end + 0.65);
            src.stop(end + 0.72);
          },
        };
        return;
      }

      // Fallback while purr.json finishes initial ~300ms worker synthesis:
      // Velvety real-kitten purr: soft 26Hz rhythmic chest rumble layered with a warm low
      // resonant undertone, gently breathing in & out (~2.6s breath cycle).
      const source = noiseSource(ctx, buffer, true);
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass'; low.frequency.value = 185; low.Q.value = 3.2;

      // Warm resonant chest undertone (~52Hz) makes the purr feel cozy & huggable on laptop speakers
      const chest = ctx.createOscillator();
      chest.type = 'sine';
      chest.frequency.value = 54;
      const chestGain = ctx.createGain();
      chestGain.gain.value = 0.09;

      const mix = ctx.createGain();
      mix.gain.value = 1;
      source.connect(low).connect(mix);
      chest.connect(chestGain).connect(mix);

      const pulse = ctx.createGain(); pulse.gain.value = 0;
      const rate = ctx.createOscillator(); rate.type = 'sine'; rate.frequency.value = 25.5;
      const rateDepth = ctx.createGain(); rateDepth.gain.value = 0.48;
      const offset = ctx.createConstantSource(); offset.offset.value = 0.52;
      rate.connect(rateDepth).connect(pulse.gain);
      offset.connect(pulse.gain);

      const breath = ctx.createGain();
      breath.gain.setValueAtTime(0, t);
      breath.gain.linearRampToValueAtTime(0.75, t + 0.45);
      const breathing = ctx.createOscillator(); breathing.frequency.value = 0.38;
      const breathDepth = ctx.createGain(); breathDepth.gain.value = 0.28;
      breathing.connect(breathDepth).connect(breath.gain);

      mix.connect(pulse).connect(breath).connect(out);
      for (const node of [source, chest, rate, offset, breathing]) node.start(t);
      purring = {
        stop() {
          const end = ctx.currentTime;
          breath.gain.cancelScheduledValues(end);
          breath.gain.setValueAtTime(breath.gain.value, end);
          breath.gain.linearRampToValueAtTime(0, end + 0.65);
          for (const node of [source, chest, rate, offset, breathing]) node.stop(end + 0.72);
        },
      };
    },

    whoosh() {
      if (!soundOn()) return;
      const { ctx, out, noise: buffer } = audioContext();
      const t = ctx.currentTime;
      const source = noiseSource(ctx, buffer);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass'; band.Q.value = 1.3;
      band.frequency.setValueAtTime(420, t);
      band.frequency.exponentialRampToValueAtTime(1750, t + 0.20);
      band.frequency.exponentialRampToValueAtTime(760, t + 0.36);
      const level = ctx.createGain();
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(0.16, t + 0.10);
      level.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      source.connect(band).connect(level).connect(out);
      source.start(t); source.stop(t + 0.42);
    },

    tap() {
      if (!soundOn()) return;
      SOUNDS.yarn_bat(1000);
    },
  };
  return voiceApi;
}
