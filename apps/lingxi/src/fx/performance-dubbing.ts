// The set pieces' voice and sound (fx/performances.ts): what the cat says, and what is heard, on which beat. Kept apart
// from the staging so either can be retimed without reading the other; the times are the beats' own (performances.ts
// comments say what happens on each). Lines are spoken only, never put in a bubble - a bubble would sit over the shot -
// and only when 设置 / 声音 has them on (voice.ts). Every line here ships recorded (data/voice-lines.ts, the voice pack).
import type { SoundName } from '../voice.ts';

export interface DubbingCue {
  atMs: number;
  /** Spoken (packed: plays at once). */
  say?: string;
  sound?: SoundName;
  /** For the sounds that go on (patter, trickle, scratch). */
  durationMs?: number;
}

export const PERFORMANCE_DUBBING: Record<string, DubbingCue[]> = {
  'angry-claw': [
    { atMs: 1200, sound: 'hiss' },
    { atMs: 1350, say: '哈——！不许动我的东西！' },
    { atMs: 1950, sound: 'patter', durationMs: 1500 },
    // the two claws land at 5.3 s and 6.6 s; the swing starts a beat before each
    { atMs: 5180, sound: 'swipe' },
    { atMs: 6480, sound: 'swipe' },
    { atMs: 7850, say: '哼，记住了没！' },
  ],
  'kiss-rush': [
    { atMs: 1200, say: '等等我～我来啦！' },
    { atMs: 1950, sound: 'patter', durationMs: 1600 },
    // the kiss: eyes shut at 5.75 s
    { atMs: 5550, say: 'mua～最喜欢你啦！' },
    { atMs: 5750, sound: 'sparkle' },
    { atMs: 6550, sound: 'sparkle' },
  ],
  zoomies: [
    { atMs: 0, say: '冲冲冲——！' },
    { atMs: 1700, sound: 'whoosh' },
    { atMs: 1750, sound: 'patter', durationMs: 1700 },
    { atMs: 3600, sound: 'whoosh' },
    { atMs: 3650, sound: 'patter', durationMs: 1500 },
    { atMs: 5300, sound: 'whoosh' },
    { atMs: 5350, sound: 'patter', durationMs: 1800 },
    { atMs: 7600, say: '呼……跑累了。' },
  ],
  'pee-at-you': [
    { atMs: 1500, say: '嘿嘿，看好了哦～' },
    // the stream runs 3.5 s from 3.2 s
    { atMs: 3200, sound: 'trickle', durationMs: 3500 },
    { atMs: 7550, say: '舒服～' },
  ],
  'poop-at-you': [
    { atMs: 1600, say: '嗯……别盯着我看嘛。' },
    { atMs: 3900, sound: 'fart' },
    // the soft serve comes down from 4.7 s for 1.5 s, in coils
    { atMs: 4800, sound: 'plop' },
    { atMs: 5350, sound: 'plop' },
    { atMs: 5900, sound: 'plop' },
    // up and digging at 7.9 s
    { atMs: 7950, sound: 'scratch', durationMs: 1300 },
    { atMs: 9300, say: '搞定！埋得好好的～' },
  ],
  'little-toot': [
    { atMs: 1300, sound: 'fart' },
    // it looks back over its shoulder at 2.1 s
    { atMs: 2150, say: '噗……不、不是我！' },
  ],
};

/** Every line the set pieces say (the voice pack records them). */
export function dubbingLines(): string[] {
  return Object.values(PERFORMANCE_DUBBING).flatMap((cues) => cues.flatMap((cue) => (cue.say ? [cue.say] : [])));
}
