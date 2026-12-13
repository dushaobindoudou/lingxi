import * as THREE from 'three';

/** A desktop jump owns its launch point; baked forward travel would bypass the input keep-out. */
export function stationaryJump(source: THREE.AnimationClip): THREE.AnimationClip {
  const clip = source.clone(); clip.name = 'WandJump';
  for (const track of clip.tracks) {
    if (!(track instanceof THREE.VectorKeyframeTrack) || !/(^|\b)Root\.position$/.test(track.name)) continue;
    for (let i = 0; i < track.values.length; i += 3) {
      track.values[i] = track.values[0]; track.values[i + 2] = track.values[2];
    }
  }
  return clip;
}

// --- toy play --------------------------------------------------------------------------------------------------------
// The look-dev cat has no crouch, play bow or rear-up: those actions borrowed LieDown and Stretch, so at a still wand the
// cat turned to the viewer and lay down for seven seconds ("新版的效果倒是不如现在有表现力"). Each is laid over Idle here
// instead, on the voxel cat's beats (data/actions.json), with the paws held to the floor (realistic-renderer overlayPlay).
// The pounce crouches and wiggles over Idle, then hands over to the shipped Jump, which really covers the ground to the toy.

export type PlayKind = 'stalk' | 'bow' | 'rear' | 'pounce' | 'hop';
/** Host action id -> how this cat plays it. `seconds` for the Idle-based ones; the jumps run to their clip's end. */
export const PLAY_ACTIONS: Record<string, { kind: PlayKind; base: 'Idle' | 'WandJump'; seconds: number; expression: string }> = {
  'stalk-crouch': { kind: 'stalk', base: 'Idle', seconds: 2.6, expression: '警觉' },
  'play-bow': { kind: 'bow', base: 'Idle', seconds: 3, expression: '玩心' },
  'rear-up': { kind: 'rear', base: 'Idle', seconds: 2.2, expression: '期待' },
  pounce: { kind: 'pounce', base: 'Idle', seconds: 0, expression: '警觉' },
  'hop-catch': { kind: 'hop', base: 'WandJump', seconds: 0, expression: '玩心' },
};
// Metres and radians in the unscaled GLB (standing: pelvis .30 m up, chest .35, forelegs .25 long). `drop`: how far the
// whole body sinks in a full crouch - the belly a hand's width off the floor, elbows up past the back. The wiggle is the
// rump's sway (side, m) and roll before a pounce; `bow` the pelvis pitched nose-down, chest to the floor, rump left up;
// `rear` pitched nose-up onto the hind legs.
export const PLAY = {
  drop: 0.10, stalkPitch: 0.05, stalkNeck: 0.28, stalkHead: -0.2,
  wiggleSide: 0.014, wiggleRoll: 0.09,
  bowPitch: 0.42, bowReach: 0.06,
  rearPitch: -0.9, rearBack: 0.03, rearReach: 1.15, rearBend: 0.55,
  hopReach: 1.25, hopBend: 0.6,
} as const;
// The pounce: crouched by `crouched`, wiggling from there faster and faster, a moment's freeze, and off - the shipped Jump
// from `jumpFrom` (part-way into its own crouch). It lands with its forepaws (`pawReach` m ahead of the body) on the toy. Its forward travel starts as the hind paws leave the floor (`travelFrom`),
// is even through the flight and eases out as it lands; all of it is on the floor by `landed` (Jump's own seconds).
export const POUNCE = { pawReach: 0.17, crouched: 0.4, wiggleEnd: 1.22, windup: 1.35, wiggleHz: [2.6, 4.6] as const, jumpFrom: 0.25, travelFrom: 0.42, flightEnd: 1.5, landed: 1.75 };
// A hunting cat's pupils open wide: the round face's pupil scaled this much while it plays, more in the crouch.
export const HUNT_PUPIL = { play: 1.3, stalk: 1.5 };
// The head held on the toy (radians): at most this far round and up/down, the neck taking `neckShare` of it. A play
// action turns the body to the toy first when it is more than `squareUp` off to one side.
export const AIM = { yaw: 1.0, up: 0.65, down: 0.55, neckShare: 0.45, squareUp: 0.35 };

export interface PlayPose {
  /** body sunk this far (m; negative raises) */ drop: number;
  /** pelvis pitched nose-down (rad; negative rears up) */ pitch: number;
  /** pelvis moved back (m) */ back: number;
  /** rump sway (m, toward the cat's +x) and roll with it (rad) */ wiggle: number; roll: number;
  /** the neck stretched low and forward, the head levelled back up (rad, + nose down) */ neck: number; head: number;
  /** planted forepaws set this far forward (m) */ frontForward: number;
  /** each foreleg swung forward and up (rad), its elbow bent (rad) */ reach: [number, number]; bend: [number, number];
  /** how far the fore/hind paws are held to where they stood (0..1) */ plantFront: number; plantRear: number;
}
const NONE: PlayPose = { drop: 0, pitch: 0, back: 0, wiggle: 0, roll: 0, neck: 0, head: 0, frontForward: 0, reach: [0, 0], bend: [0, 0], plantFront: 0, plantRear: 0 };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
/** A value through `keys` ([seconds, value], ascending), eased between each pair; held past either end. */
export function keyed(keys: readonly (readonly [number, number])[], t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i], [t0, v0] = keys[i - 1];
    if (t <= t1) return v0 + (v1 - v0) * smooth((t - t0) / Math.max(1e-6, t1 - t0));
  }
  return keys[keys.length - 1][1];
}
const bump = (t: number, a: number, b: number, edge: number) => smooth((t - a) / edge) * (1 - smooth((t - (b - edge)) / edge));

/** The pose `kind` adds over its base clip at `t` seconds in. Every pose starts and ends at nothing, so none of them pops. */
export function playPose(kind: PlayKind, t: number): PlayPose {
  switch (kind) {
    case 'stalk': {
      const c = keyed([[0, 0], [0.5, 0.85], [2.1, 0.85], [2.6, 0]], t);
      // the voxel cat's sway (0.9-2.1 s, a swing every 0.3 s)
      const sway = bump(t, 0.9, 2.1, 0.25) * Math.sin(2 * Math.PI * (t - 0.9) / 0.6);
      return { ...NONE, drop: PLAY.drop * c, pitch: PLAY.stalkPitch * c, neck: PLAY.stalkNeck * c, head: PLAY.stalkHead * c,
        wiggle: PLAY.wiggleSide * 0.7 * sway, roll: PLAY.wiggleRoll * 0.7 * sway, plantFront: 1, plantRear: 1 };
    }
    case 'bow': {
      const b = keyed([[0, 0], [0.6, 1], [2.25, 1], [3, 0]], t);
      return { ...NONE, drop: 0.012 * b, pitch: PLAY.bowPitch * b, frontForward: PLAY.bowReach * b, neck: -0.1 * b, head: -0.12 * b, plantFront: 1, plantRear: 1 };
    }
    case 'rear': {
      const r = keyed([[0, 0], [0.4, 1], [1.6, 0.95], [2.2, 0]], t);
      // the paws take turns batting at it, left first, each once a second
      const pawL = r * (0.65 + 0.35 * Math.max(0, Math.sin(2 * Math.PI * (t - 0.45))));
      const pawR = r * (0.65 + 0.35 * Math.max(0, Math.sin(2 * Math.PI * (t - 0.7))));
      return { ...NONE, pitch: PLAY.rearPitch * r, back: PLAY.rearBack * r, neck: -0.15 * r,
        reach: [PLAY.rearReach * pawL, PLAY.rearReach * pawR], bend: [PLAY.rearBend * pawL, PLAY.rearBend * pawR],
        plantFront: 1 - smooth(r / 0.5), plantRear: 1 };
    }
    case 'pounce': {
      if (t < POUNCE.windup) {
        const c = keyed([[0, 0], [POUNCE.crouched, 1]], t);
        const u = t - POUNCE.crouched, span = POUNCE.wiggleEnd - POUNCE.crouched;
        const [f0, f1] = POUNCE.wiggleHz;
        // quicker and wider as it gathers itself, then still
        const phase = 2 * Math.PI * (f0 * u + (f1 - f0) * u * u / (2 * span));
        const sway = u > 0 ? smooth(u / 0.15) * (0.6 + 0.4 * clamp01(u / span)) * (1 - smooth((t - (POUNCE.wiggleEnd - 0.08)) / 0.08)) * Math.sin(phase) : 0;
        return { ...NONE, drop: PLAY.drop * 1.05 * c, pitch: PLAY.stalkPitch * c, neck: PLAY.stalkNeck * c, head: PLAY.stalkHead * c,
          wiggle: PLAY.wiggleSide * sway, roll: PLAY.wiggleRoll * sway, plantFront: 1, plantRear: 1 };
      }
      // off: the crouch hands over to Jump's own as it crossfades in
      const off = 1 - smooth((t - POUNCE.windup) / 0.15);
      return { ...NONE, drop: PLAY.drop * off, neck: PLAY.stalkNeck * off, head: PLAY.stalkHead * off, plantFront: off, plantRear: off };
    }
    case 'hop': {
      // reaching up with both paws for the plume while in the air (WandJump leaves the floor at ~.5 s, lands ~1.5 s)
      const up = bump(t, 0.45, 1.4, 0.2);
      return { ...NONE, reach: [PLAY.hopReach * up, PLAY.hopReach * up * 0.85], bend: [PLAY.hopBend * up, PLAY.hopBend * up], neck: -0.15 * up };
    }
  }
}

/** How much of the pounce's forward travel is covered `jumpTime` seconds into Jump (0..1). */
export function pounceTravel(jumpTime: number): number {
  if (jumpTime <= POUNCE.travelFrom) return 0;
  if (jumpTime < POUNCE.flightEnd) return 0.9 * (jumpTime - POUNCE.travelFrom) / (POUNCE.flightEnd - POUNCE.travelFrom);
  return 0.9 + 0.1 * smooth((jumpTime - POUNCE.flightEnd) / (POUNCE.landed - POUNCE.flightEnd));
}

/** The turn (yaw about up, + toward the cat's +x) and nod (+ nose down) that point the head along `local`, the toy as
 * seen from the head in the cat's own frame (+z forward, +y up), within what a neck can do. */
export function aimAngles(local: { x: number; y: number; z: number }): { yaw: number; pitch: number } {
  const flat = Math.hypot(local.x, local.z);
  if (flat < 1e-6 && Math.abs(local.y) < 1e-6) return { yaw: 0, pitch: 0 };
  const yaw = Math.max(-AIM.yaw, Math.min(AIM.yaw, Math.atan2(local.x, local.z)));
  const pitch = Math.max(-AIM.up, Math.min(AIM.down, Math.atan2(-local.y, Math.max(flat, 1e-6))));
  return { yaw: yaw || 0, pitch: pitch || 0 }; // never -0
}

/** Hold a fully rolled pose long enough to move from the management button to the cat. */
export function holdBellyPose(source: THREE.AnimationClip, at = 0.95, seconds = 6): THREE.AnimationClip {
  const clip = source.clone(); clip.name = 'PetBelly';
  clip.tracks = source.tracks.map(track => {
    const size = track.getValueSize();
    const sample = Array.from(track.InterpolantFactoryMethodLinear().evaluate(at));
    const times: number[] = [], values: number[] = [];
    for (let i = 0; i < track.times.length; i++) {
      if (track.times[i] >= at) break;
      times.push(track.times[i]); values.push(...track.values.slice(i * size, (i + 1) * size));
    }
    times.push(at, at + seconds); values.push(...sample, ...sample);
    for (let i = 0; i < track.times.length; i++) {
      if (track.times[i] <= at) continue;
      times.push(track.times[i] + seconds); values.push(...track.values.slice(i * size, (i + 1) * size));
    }
    const result = track.clone();
    result.times = new Float32Array(times); result.values = new Float32Array(values);
    return result;
  });
  clip.duration = source.duration + seconds;
  return clip;
}
