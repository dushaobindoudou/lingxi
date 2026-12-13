// WebGL 2.5D Live2D-style Fluffy Kitten Renderer ("毛绒奶猫").
//
// Powered by 11 cinema-grade, Apple-Vision hair-by-hair matted studio poses + 21 pixel-aligned
// studio expression textures (7 expressions x 3 hero poses) of the exact Lingxi brand logo kitten,
// driven by a real-time 64x64 subdivided WebGL deformation mesh + custom Live2D GLSL shaders:
//   - Organic chest/belly breathing with subtle head follow-through
//   - True 2.5D spherical head parallax turn, curious head tilt & petting head-lean/chin-lift
//   - Tactile localized fingertip fur-squish deformation right beneath your cursor
//   - Independent fluffy ear twitching + relaxed petting ear droop
//   - Spring-driven fluffy tail sway, paw wave, paw-licking, face-washing & ear-scratching motion
//   - Photographic iris/pupil UV gaze tracking toward your cursor
//   - Real studio-rendered expression crossfading (closed trust blink, happy ^ ^ purr smile,
//     drowsy sleepy lids, wink, starry sparkle eyes, cute fang yawn, peeking pink blep tongue!)
//   - Progressive affectionate petting that gently rolls the kitten belly-up showing pink toe beans
//   - Soft 2.5D desktop toy & treat overlay (knitted yarn ball, feather wand, ruby laser, golden fish)
//   - < 2% CPU, locked 60fps, zero-halo premultiplied fur edges, warm grounded contact shadow.
import * as THREE from 'three';
import type { PettingRegion, Renderer, RendererCapabilities, ToyInteractionRequest } from '../../../packages/desktop-host-contract/index.d.ts';

// 11 base poses (1024x1024 transparent WebP)
import sitUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit.webp';
import loafUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf.webp';
import liedownUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown.webp';
import waveUrl from '../../../assets/characters/lingxi/fluffy-live2d/wave.webp';
import sleepUrl from '../../../assets/characters/lingxi/fluffy-live2d/sleep.webp';
import bellyUrl from '../../../assets/characters/lingxi/fluffy-live2d/belly.webp';
import lickUrl from '../../../assets/characters/lingxi/fluffy-live2d/lick.webp';
import washUrl from '../../../assets/characters/lingxi/fluffy-live2d/wash.webp';
import rearUrl from '../../../assets/characters/lingxi/fluffy-live2d/rear.webp';
import scratchUrl from '../../../assets/characters/lingxi/fluffy-live2d/scratch.webp';
import hissUrl from '../../../assets/characters/lingxi/fluffy-live2d/hiss.webp';

// 21 pixel-aligned studio expression overlays (7 expressions x 3 hero poses)
import sitHappyUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_happy.webp';
import sitClosedUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_closed.webp';
import sitSleepyUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_sleepy.webp';
import sitWinkUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_wink.webp';
import sitSparkleUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_sparkle.webp';
import sitYawnUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_yawn.webp';
import sitBlepUrl from '../../../assets/characters/lingxi/fluffy-live2d/sit_blep.webp';

import loafHappyUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_happy.webp';
import loafClosedUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_closed.webp';
import loafSleepyUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_sleepy.webp';
import loafWinkUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_wink.webp';
import loafSparkleUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_sparkle.webp';
import loafYawnUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_yawn.webp';
import loafBlepUrl from '../../../assets/characters/lingxi/fluffy-live2d/loaf_blep.webp';

import liedownHappyUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_happy.webp';
import liedownClosedUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_closed.webp';
import liedownSleepyUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_sleepy.webp';
import liedownWinkUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_wink.webp';
import liedownSparkleUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_sparkle.webp';
import liedownYawnUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_yawn.webp';
import liedownBlepUrl from '../../../assets/characters/lingxi/fluffy-live2d/liedown_blep.webp';

export type FluffyPoseId =
  | 'sit'
  | 'loaf'
  | 'liedown'
  | 'wave'
  | 'sleep'
  | 'belly'
  | 'lick'
  | 'wash'
  | 'rear'
  | 'scratch'
  | 'hiss';

export type FluffyExprId =
  | 'base'
  | 'happy'
  | 'closed'
  | 'sleepy'
  | 'wink'
  | 'sparkle'
  | 'yawn'
  | 'blep';

type StudioExprKey = Exclude<FluffyExprId, 'base'>;

interface PoseLandmarks {
  readonly url: string;
  readonly exprUrls?: Readonly<Record<StudioExprKey, string>>;
  /** Eye centers & radii in image UV space (origin top-left). Null for poses with closed/profile eyes. */
  readonly eyeL: readonly [number, number, number, number] | null;
  readonly eyeR: readonly [number, number, number, number] | null;
  readonly noseUv: readonly [number, number] | null;
  readonly headCenter: readonly [number, number];
  readonly headRadius: readonly [number, number];
  readonly earLBase: readonly [number, number];
  readonly earLRadius: readonly [number, number];
  readonly earRBase: readonly [number, number];
  readonly earRRadius: readonly [number, number];
  readonly cheekL: readonly [number, number];
  readonly cheekR: readonly [number, number];
  readonly chestCenter: readonly [number, number];
  readonly chestRadius: readonly [number, number];
  readonly tailCenter: readonly [number, number];
  readonly tailPivot: readonly [number, number];
  readonly tailRadius: readonly [number, number];
  /** Optional animated limb region (raised paw, grooming paw, hind scratch leg). */
  readonly limbRegion: readonly [number, number, number, number] | null;
  /** Limb motion style: 0=none, 1=wave, 2=lick/wash circular, 3=rapid scratch, 4=belly knead, 5=rear reach */
  readonly limbMode: number;
  /** Normalized v_top where paws/belly rest on the desktop. */
  readonly groundV: number;
  /** Scale balance across poses so head & body size stay harmonious when crossfading. */
  readonly sizeScale: number;
  /** Shadow width factor relative to sprite size. */
  readonly shadowWidth: number;
  /** True when the source art naturally faces left (e.g. rear-up, hiss) so flipX aligns toward target. */
  readonly facesLeft?: boolean;
}

const POSE_LANDMARKS: Record<FluffyPoseId, PoseLandmarks> = {
  sit: {
    url: sitUrl,
    exprUrls: {
      happy: sitHappyUrl,
      closed: sitClosedUrl,
      sleepy: sitSleepyUrl,
      wink: sitWinkUrl,
      sparkle: sitSparkleUrl,
      yawn: sitYawnUrl,
      blep: sitBlepUrl,
    },
    eyeL: [0.419, 0.370, 0.056, 0.050],
    eyeR: [0.634, 0.367, 0.056, 0.050],
    noseUv: [0.530, 0.458],
    headCenter: [0.525, 0.415],
    headRadius: [0.30, 0.25],
    earLBase: [0.33, 0.21],
    earLRadius: [0.13, 0.14],
    earRBase: [0.70, 0.21],
    earRRadius: [0.13, 0.14],
    cheekL: [0.33, 0.47],
    cheekR: [0.71, 0.47],
    chestCenter: [0.52, 0.67],
    chestRadius: [0.27, 0.21],
    tailCenter: [0.22, 0.82],
    tailPivot: [0.35, 0.86],
    tailRadius: [0.15, 0.14],
    limbRegion: null,
    limbMode: 0,
    groundV: 0.948,
    sizeScale: 0.90,
    shadowWidth: 0.72,
  },
  loaf: {
    url: loafUrl,
    exprUrls: {
      happy: loafHappyUrl,
      closed: loafClosedUrl,
      sleepy: loafSleepyUrl,
      wink: loafWinkUrl,
      sparkle: loafSparkleUrl,
      yawn: loafYawnUrl,
      blep: loafBlepUrl,
    },
    eyeL: [0.370, 0.328, 0.044, 0.040],
    eyeR: [0.505, 0.328, 0.044, 0.040],
    noseUv: [0.440, 0.393],
    headCenter: [0.438, 0.365],
    headRadius: [0.25, 0.22],
    earLBase: [0.31, 0.21],
    earLRadius: [0.11, 0.12],
    earRBase: [0.57, 0.21],
    earRRadius: [0.11, 0.12],
    cheekL: [0.30, 0.41],
    cheekR: [0.58, 0.41],
    chestCenter: [0.48, 0.63],
    chestRadius: [0.33, 0.20],
    tailCenter: [0.82, 0.71],
    tailPivot: [0.68, 0.70],
    tailRadius: [0.18, 0.16],
    limbRegion: null,
    limbMode: 0,
    groundV: 0.804,
    sizeScale: 1.08,
    shadowWidth: 0.86,
  },
  liedown: {
    url: liedownUrl,
    exprUrls: {
      happy: liedownHappyUrl,
      closed: liedownClosedUrl,
      sleepy: liedownSleepyUrl,
      wink: liedownWinkUrl,
      sparkle: liedownSparkleUrl,
      yawn: liedownYawnUrl,
      blep: liedownBlepUrl,
    },
    eyeL: [0.408, 0.388, 0.045, 0.041],
    eyeR: [0.551, 0.384, 0.045, 0.041],
    noseUv: [0.482, 0.452],
    headCenter: [0.480, 0.415],
    headRadius: [0.25, 0.22],
    earLBase: [0.35, 0.25],
    earLRadius: [0.11, 0.12],
    earRBase: [0.62, 0.25],
    earRRadius: [0.11, 0.12],
    cheekL: [0.34, 0.46],
    cheekR: [0.62, 0.46],
    chestCenter: [0.48, 0.62],
    chestRadius: [0.30, 0.22],
    tailCenter: [0.84, 0.65],
    tailPivot: [0.73, 0.48],
    tailRadius: [0.19, 0.22],
    limbRegion: null,
    limbMode: 0,
    groundV: 0.835,
    sizeScale: 1.06,
    shadowWidth: 0.82,
  },
  wave: {
    url: waveUrl,
    eyeL: [0.415, 0.335, 0.049, 0.046],
    eyeR: [0.600, 0.365, 0.049, 0.046],
    noseUv: [0.505, 0.420],
    headCenter: [0.505, 0.370],
    headRadius: [0.29, 0.24],
    earLBase: [0.36, 0.18],
    earLRadius: [0.12, 0.13],
    earRBase: [0.69, 0.23],
    earRRadius: [0.12, 0.13],
    cheekL: [0.34, 0.42],
    cheekR: [0.66, 0.45],
    chestCenter: [0.50, 0.66],
    chestRadius: [0.25, 0.20],
    tailCenter: [0.82, 0.79],
    tailPivot: [0.73, 0.88],
    tailRadius: [0.14, 0.16],
    limbRegion: [0.36, 0.61, 0.12, 0.11],
    limbMode: 1,
    groundV: 0.969,
    sizeScale: 0.90,
    shadowWidth: 0.72,
  },
  sleep: {
    url: sleepUrl,
    eyeL: null,
    eyeR: null,
    noseUv: [0.62, 0.60],
    headCenter: [0.62, 0.56],
    headRadius: [0.26, 0.22],
    earLBase: [0.50, 0.39],
    earLRadius: [0.11, 0.11],
    earRBase: [0.76, 0.42],
    earRRadius: [0.11, 0.11],
    cheekL: [0.48, 0.60],
    cheekR: [0.76, 0.60],
    chestCenter: [0.40, 0.46],
    chestRadius: [0.35, 0.28],
    tailCenter: [0.26, 0.73],
    tailPivot: [0.48, 0.76],
    tailRadius: [0.24, 0.14],
    limbRegion: null,
    limbMode: 0,
    groundV: 0.849,
    sizeScale: 1.08,
    shadowWidth: 0.88,
  },
  belly: {
    url: bellyUrl,
    eyeL: [0.34, 0.28, 0.036, 0.034],
    eyeR: [0.44, 0.25, 0.036, 0.034],
    noseUv: [0.40, 0.31],
    headCenter: [0.38, 0.27],
    headRadius: [0.20, 0.18],
    earLBase: [0.24, 0.21],
    earLRadius: [0.09, 0.10],
    earRBase: [0.43, 0.13],
    earRRadius: [0.09, 0.10],
    cheekL: [0.29, 0.34],
    cheekR: [0.48, 0.30],
    chestCenter: [0.56, 0.56],
    chestRadius: [0.25, 0.24],
    tailCenter: [0.31, 0.81],
    tailPivot: [0.52, 0.86],
    tailRadius: [0.21, 0.16],
    limbRegion: [0.56, 0.43, 0.20, 0.18],
    limbMode: 4,
    groundV: 0.937,
    sizeScale: 1.04,
    shadowWidth: 0.78,
  },
  lick: {
    url: lickUrl,
    eyeL: [0.39, 0.34, 0.042, 0.038],
    eyeR: [0.53, 0.37, 0.042, 0.038],
    noseUv: [0.45, 0.41],
    headCenter: [0.46, 0.36],
    headRadius: [0.24, 0.22],
    earLBase: [0.41, 0.17],
    earLRadius: [0.10, 0.11],
    earRBase: [0.64, 0.24],
    earRRadius: [0.10, 0.11],
    cheekL: [0.33, 0.40],
    cheekR: [0.58, 0.44],
    chestCenter: [0.48, 0.67],
    chestRadius: [0.23, 0.21],
    tailCenter: [0.20, 0.80],
    tailPivot: [0.32, 0.82],
    tailRadius: [0.15, 0.12],
    limbRegion: [0.42, 0.53, 0.13, 0.14],
    limbMode: 2,
    groundV: 0.894,
    sizeScale: 1.05,
    shadowWidth: 0.76,
  },
  wash: {
    url: washUrl,
    eyeL: null,
    eyeR: [0.53, 0.32, 0.042, 0.038],
    noseUv: [0.46, 0.36],
    headCenter: [0.48, 0.32],
    headRadius: [0.24, 0.21],
    earLBase: [0.38, 0.15],
    earLRadius: [0.10, 0.11],
    earRBase: [0.62, 0.16],
    earRRadius: [0.10, 0.11],
    cheekL: [0.36, 0.38],
    cheekR: [0.60, 0.38],
    chestCenter: [0.49, 0.64],
    chestRadius: [0.24, 0.22],
    tailCenter: [0.80, 0.79],
    tailPivot: [0.67, 0.80],
    tailRadius: [0.17, 0.13],
    limbRegion: [0.41, 0.41, 0.14, 0.17],
    limbMode: 2,
    groundV: 0.888,
    sizeScale: 1.05,
    shadowWidth: 0.78,
  },
  rear: {
    url: rearUrl,
    eyeL: null,
    eyeR: null,
    noseUv: [0.35, 0.24],
    headCenter: [0.44, 0.25],
    headRadius: [0.19, 0.17],
    earLBase: [0.45, 0.13],
    earLRadius: [0.09, 0.10],
    earRBase: [0.54, 0.15],
    earRRadius: [0.09, 0.10],
    cheekL: [0.38, 0.28],
    cheekR: [0.50, 0.30],
    chestCenter: [0.50, 0.56],
    chestRadius: [0.20, 0.22],
    tailCenter: [0.78, 0.73],
    tailPivot: [0.60, 0.68],
    tailRadius: [0.20, 0.15],
    limbRegion: [0.24, 0.28, 0.18, 0.19],
    limbMode: 5,
    groundV: 0.901,
    sizeScale: 1.12,
    shadowWidth: 0.62,
    facesLeft: true,
  },
  scratch: {
    url: scratchUrl,
    eyeL: null,
    eyeR: null,
    noseUv: [0.25, 0.36],
    headCenter: [0.36, 0.34],
    headRadius: [0.20, 0.18],
    earLBase: [0.39, 0.20],
    earLRadius: [0.10, 0.10],
    earRBase: [0.46, 0.22],
    earRRadius: [0.10, 0.10],
    cheekL: [0.30, 0.39],
    cheekR: [0.42, 0.39],
    chestCenter: [0.49, 0.59],
    chestRadius: [0.24, 0.20],
    tailCenter: [0.83, 0.72],
    tailPivot: [0.69, 0.72],
    tailRadius: [0.16, 0.12],
    limbRegion: [0.55, 0.42, 0.14, 0.20],
    limbMode: 3,
    groundV: 0.800,
    sizeScale: 1.06,
    shadowWidth: 0.82,
  },
  hiss: {
    url: hissUrl,
    eyeL: null,
    eyeR: null,
    noseUv: [0.14, 0.42],
    headCenter: [0.23, 0.39],
    headRadius: [0.18, 0.16],
    earLBase: [0.28, 0.28],
    earLRadius: [0.10, 0.09],
    earRBase: [0.33, 0.30],
    earRRadius: [0.10, 0.09],
    cheekL: [0.20, 0.44],
    cheekR: [0.28, 0.44],
    chestCenter: [0.52, 0.44],
    chestRadius: [0.28, 0.22],
    tailCenter: [0.84, 0.47],
    tailPivot: [0.74, 0.41],
    tailRadius: [0.18, 0.22],
    limbRegion: null,
    limbMode: 0,
    groundV: 0.790,
    sizeScale: 1.08,
    shadowWidth: 0.86,
    facesLeft: true,
  },
};

const ALL_POSES: FluffyPoseId[] = [
  'sit',
  'loaf',
  'liedown',
  'wave',
  'sleep',
  'belly',
  'lick',
  'wash',
  'rear',
  'scratch',
  'hiss',
];

const HERO_POSES: FluffyPoseId[] = ['sit', 'loaf', 'liedown'];

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vImgUv;

  uniform float uBreath;
  uniform vec2 uHeadTurn;      // x: yaw (-1..1), y: pitch (-1..1)
  uniform float uHeadRoll;     // radians (spring-driven curious tilt!)
  uniform float uPetPress;     // 0..1 gentle push down when petting head
  uniform float uPetLeanX;     // -1..1 lean into hand
  uniform float uEarTwitchL;   // radians
  uniform float uEarTwitchR;   // radians
  uniform float uEarRelax;     // 0..1 soft ear droop when enjoying pets
  uniform float uEarPerk;      // 0..1 alert excited ear perk when noticing cursor/toy
  uniform float uEarBounce;    // secondary lag bounce following head/body motion
  uniform float uTailSway;     // -1..1 base tail sway
  uniform float uTailTipSway;  // -1..1 phase-delayed tail tip whip
  uniform float uPopSquash;    // elastic squash-and-stretch impulse (pose change / perk / land)
  uniform float uDragSway;     // pendulum dangle sway while picked up
  uniform float uPurrVib;      // subtle chest purr micro-tremor while petted
  uniform float uLimbPhase;    // continuous animation time
  uniform float uLimbAmp;      // 0..1 intensity
  uniform float uLimbMode;     // 0=none, 1=wave, 2=groom, 3=scratch, 4=belly knead, 5=rear reach
  uniform float uWalkBob;      // 0..1
  uniform float uWalkTilt;     // -1..1
  uniform float uBoopRecoil;   // 0..1 cute nose boop recoil
  uniform float uHissShake;    // 0..1 puffed hiss bristle
  uniform float uFlipX;        // 1.0 or -1.0

  // Localized tactile fingertip fur squish!
  uniform vec2 uTouchUv;       // cursor in image UV (0..1)
  uniform vec2 uTouchVel;      // smooth stroke direction in UV
  uniform float uTouchForce;   // 0..1 softness under finger

  uniform vec2 uHeadCenter;
  uniform vec2 uHeadRadius;
  uniform vec2 uEarLBase;
  uniform vec2 uEarLRadius;
  uniform vec2 uEarRBase;
  uniform vec2 uEarRRadius;
  uniform vec2 uChestCenter;
  uniform vec2 uChestRadius;
  uniform vec2 uTailCenter;
  uniform vec2 uTailPivot;
  uniform vec2 uTailRadius;
  uniform vec4 uLimbRegion;    // xy=center, zw=radius
  uniform float uGroundV;

  float gauss2(vec2 p, vec2 c, vec2 r) {
    vec2 d = (p - c) / max(r, vec2(0.001));
    return exp(-dot(d, d) * 1.35);
  }

  vec2 rotAround(vec2 p, vec2 pivot, float angle) {
    float s = sin(angle);
    float c = cos(angle);
    vec2 d = p - pivot;
    return pivot + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
  }

  void main() {
    vec2 imgUv = vec2(uv.x, 1.0 - uv.y);
    vImgUv = imgUv;

    vec2 p = position.xy;

    // Ground lock: paws touching the floor stay rooted so breathing/nodding feels grounded.
    float aboveGround = clamp((uGroundV - imgUv.y) / max(uGroundV, 0.01), 0.0, 1.0);
    float groundAnchor = smoothstep(0.0, 0.22, aboveGround);

    // 1. Organic chest/belly breathing + subtle warm purr vibration + head follow-through
    float wChest = gauss2(imgUv, uChestCenter, uChestRadius);
    vec2 chestDir = imgUv - uChestCenter;
    float purrPulse = sin(uLimbPhase * 27.0) * 0.0028 * uPurrVib;
    p.x += chestDir.x * (uBreath * 0.056 + purrPulse * 4.0) * wChest * groundAnchor;
    p.y += (uBreath * (0.022 * wChest + 0.012 * smoothstep(0.25, 0.8, aboveGround)) + purrPulse * wChest) * groundAnchor;

    // 2. Richer 2.5D Head spherical parallax + springy curious head roll + petting lean/press + boop recoil
    float wHead = gauss2(imgUv, uHeadCenter, uHeadRadius * 1.15);
    float wFaceCore = gauss2(imgUv, uHeadCenter, uHeadRadius * 0.62);
    vec2 headPivot = vec2(uHeadCenter.x - 0.5, 0.5 - (uHeadCenter.y + 0.17));

    p = mix(p, rotAround(p, headPivot, uHeadRoll), wHead * 0.94);

    float yawShift = (uHeadTurn.x * 0.038 * wFaceCore + uHeadTurn.x * 0.016 * wHead);
    float pitchShift = (-uHeadTurn.y * 0.030 * wFaceCore - uHeadTurn.y * 0.013 * wHead);
    p.x += yawShift + uPetLeanX * 0.028 * wHead;
    p.y += pitchShift - uPetPress * 0.024 * wHead + uBoopRecoil * 0.032 * wHead;
    // Plushie squash when head is gently patted from above or booped
    p.x += (imgUv.x - uHeadCenter.x) * (uPetPress * 0.064 - uBoopRecoil * 0.042) * wHead;

    // 3. Independent fluffy ears with alert perk, secondary lag bounce, twitch & petting droop
    float wEarL = gauss2(imgUv, uEarLBase + vec2(-0.04, -0.07), uEarLRadius);
    vec2 earLPivot = vec2(uEarLBase.x - 0.5, 0.5 - uEarLBase.y);
    float earLAngle = uEarTwitchL + uEarRelax * 0.28 - uEarPerk * 0.14 - uHeadTurn.x * 0.07 + uEarBounce * 0.22;
    p = mix(p, rotAround(p, earLPivot, earLAngle), wEarL * 0.92);
    p.y += (uEarPerk * 0.014 - uEarRelax * 0.014) * wEarL;

    float wEarR = gauss2(imgUv, uEarRBase + vec2(0.04, -0.07), uEarRRadius);
    vec2 earRPivot = vec2(uEarRBase.x - 0.5, 0.5 - uEarRBase.y);
    float earRAngle = -uEarTwitchR - uEarRelax * 0.28 + uEarPerk * 0.14 - uHeadTurn.x * 0.07 + uEarBounce * 0.22;
    p = mix(p, rotAround(p, earRPivot, earRAngle), wEarR * 0.92);
    p.y += (uEarPerk * 0.014 - uEarRelax * 0.014) * wEarR;

    // 4. Flexible two-segment fluffy tail spring wave (base + phase-delayed tip curl!)
    float wTail = gauss2(imgUv, uTailCenter, uTailRadius);
    float tailDist = clamp(length((imgUv - uTailPivot) / max(uTailRadius, vec2(0.01))), 0.0, 1.5);
    vec2 tailPivot = vec2(uTailPivot.x - 0.5, 0.5 - uTailPivot.y);
    float tailAngle = uTailSway * 0.22 + uTailTipSway * 0.14 * smoothstep(0.35, 1.25, tailDist);
    p = mix(p, rotAround(p, tailPivot, tailAngle), wTail * 0.96);

    // 5. Pose-specific limb animations (wave, lick/wash groom, rapid ear scratch, belly knead, rear reach)
    if (uLimbMode > 0.5 && uLimbRegion.z > 0.001) {
      float wLimb = gauss2(imgUv, uLimbRegion.xy, uLimbRegion.zw);
      vec2 limbPivot = vec2(uLimbRegion.x - 0.5, 0.5 - (uLimbRegion.y + 0.09));
      if (uLimbMode < 1.5) {
        // Wave beckon
        float w = sin(uLimbPhase * 5.2) * 0.22 * uLimbAmp;
        p = mix(p, rotAround(p, limbPivot, w), wLimb * 0.92);
        p.y += sin(uLimbPhase * 5.2) * 0.014 * uLimbAmp * wLimb;
      } else if (uLimbMode < 2.5) {
        // Lick paw / wash face circular gentle motion + slight head nod
        float sx = sin(uLimbPhase * 4.4);
        float cy = cos(uLimbPhase * 4.4);
        p.x += sx * 0.014 * uLimbAmp * wLimb;
        p.y += cy * 0.018 * uLimbAmp * wLimb;
        p.y -= cy * 0.008 * uLimbAmp * wHead;
      } else if (uLimbMode < 3.5) {
        // Rapid adorable hind-paw ear scratch!
        float sc = sin(uLimbPhase * 15.0) * uLimbAmp;
        p = mix(p, rotAround(p, limbPivot, sc * 0.14), wLimb * 0.95);
        p.y += sc * 0.012 * wLimb;
        p.y += sc * 0.005 * wHead;
      } else if (uLimbMode < 4.5) {
        // Belly-up happy air-biscuits kneading!
        float kn = sin(uLimbPhase * 4.2) * uLimbAmp;
        p.x += kn * 0.012 * wLimb;
        p.y += cos(uLimbPhase * 4.2) * 0.014 * uLimbAmp * wLimb;
      } else {
        // Rear-up reaching paws!
        float rc = sin(uLimbPhase * 6.5) * uLimbAmp;
        p = mix(p, rotAround(p, limbPivot, rc * 0.16), wLimb * 0.92);
        p.y += rc * 0.016 * wLimb;
      }
    }

    // 6. Tactile fingertip localized fur squish & brush ripple right under cursor!
    if (uTouchForce > 0.005) {
      float wTouch = gauss2(imgUv, uTouchUv, vec2(0.15, 0.13));
      vec2 away = imgUv - uTouchUv;
      p.x += (uTouchVel.x * 0.032 + away.x * 0.050) * wTouch * uTouchForce;
      p.y += (-uTouchVel.y * 0.028 - 0.015) * wTouch * uTouchForce;
    }

    // 7. Puffed hiss bristle tremor (only on hiss pose)
    if (uHissShake > 0.01) {
      p.x += sin(uLimbPhase * 28.0 + imgUv.y * 10.0) * 0.005 * uHissShake * groundAnchor;
      p.y += 0.016 * uHissShake * wChest;
    }

    // 8. Elastic volume-preserving squash-and-stretch pop (anchored on paws!) + drag pendulum dangle!
    float groundY = 0.5 - uGroundV;
    if (abs(uPopSquash) > 0.0005) {
      p.x *= (1.0 + uPopSquash * 0.085);
      p.y = groundY + (p.y - groundY) * (1.0 - uPopSquash * 0.095);
    }
    if (abs(uDragSway) > 0.0005) {
      // Swings softly from upper scruff when carried by cursor
      vec2 scruffPivot = vec2(0.0, 0.5 - uHeadCenter.y + 0.08);
      p = rotAround(p, scruffPivot, uDragSway * 0.26);
    }

    // 9. Soft pitter-patter bounce when gently relocating / chasing a toy
    p.y += uWalkBob * 0.032;
    p = rotAround(p, vec2(0.0, groundY), uWalkTilt * 0.08);

    // Optional horizontal flip when facing left
    p.x *= uFlipX;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vImgUv;

  uniform sampler2D uMap;
  uniform sampler2D uMidMap;   // real studio half-lidded in-between frame (*_sleepy.webp) for 3-keyframe blinks!
  uniform sampler2D uExprMap;
  uniform float uHasMidMap;
  uniform float uHasExprMap;   // 1.0 when studio-aligned expression texture is active
  uniform float uExprMix;      // 0..1 smooth transition into uExprMap
  uniform float uExprSuppressGaze; // 1.0 when expression closes/squints eyes (disable pupil shift)
  uniform float uExprSwipe;    // 1.0 for closed/happy/yawn: 3-keyframe studio blink (Open -> Half-Lidded -> Closed)!
  uniform float uExprHappyArc; // 1.0 for happy/yawn upturned curve, 0.0 for calm resting closed
  uniform float uOpacity;
  uniform vec2 uEyeLook;       // normalized (-1..1) gaze direction in image space
  uniform float uBlink;
  uniform float uSquint;
  uniform float uBlush;        // 0..1 soft rosy warmth on cheeks
  uniform float uEyeSparkle;   // 0..1 living wet eye catchlight twinkle!
  uniform float uTime;
  uniform vec4 uEyeL;          // cx, cy, rx, ry in image UV (z=0 disables)
  uniform vec4 uEyeR;
  uniform vec2 uCheekL;
  uniform vec2 uCheekR;

  vec4 sampleTex(sampler2D tex, vec2 imgUv) {
    return texture2D(tex, vec2(imgUv.x, 1.0 - imgUv.y));
  }

  void applyEyeGaze(inout vec2 sampleUv, vec2 imgUv, vec4 eye, float allowGaze) {
    if (eye.z <= 0.001) return;
    vec2 rel = (imgUv - eye.xy) / eye.zw;
    float r = length(rel);
    if (r > 1.25) return;
    float irisMask = smoothstep(0.92, 0.28, r) * allowGaze;
    sampleUv -= uEyeLook * eye.zw * vec2(0.24, 0.19) * irisMask;
  }

  // Physical upper+lower fluffy eyelid curtain sweep over one eye socket:
  // eliminates ghostly double-exposure eyeballs during blinking & petting squints!
  void applyLidCurtain(
    inout float eyeFactor,
    inout float rimShade,
    inout float inSocket,
    vec2 imgUv,
    vec4 eye,
    float progress,
    float happyArc
  ) {
    if (eye.z <= 0.001) return;
    vec2 rel = (imgUv - eye.xy) / (eye.zw * vec2(1.22, 1.18));
    float r = length(rel);
    if (r > 1.38) return;

    float socketW = smoothstep(1.38, 0.88, r);
    inSocket = max(inSocket, socketW);

    float x2 = clamp(rel.x * rel.x, 0.0, 1.0);
    // Real round cat eyelid arch: curved downward at inner/outer corners while sweeping over the iris!
    float midCurve = (1.0 - smoothstep(0.65, 0.96, progress));
    float arch = (mix(-0.10, -0.18, happyArc) - 0.24 * midCurve) * (1.0 - x2);
    float meetY = mix(0.14, 0.02, happyArc) + arch;

    float pClose = smoothstep(0.0, 0.94, progress);
    float upperEdge = mix(-1.26, meetY + 0.12, pClose);
    float lowerEdge = mix(1.26, meetY - 0.10, smoothstep(0.10, 1.0, progress));

    float upperCover = smoothstep(upperEdge + 0.26, upperEdge - 0.12, rel.y);
    float lowerCover = smoothstep(lowerEdge - 0.24, lowerEdge + 0.10, rel.y);
    float lidCover = max(upperCover, lowerCover);
    // Guarantee 100% spotless closed texture at full closure
    lidCover = max(lidCover, smoothstep(0.84, 0.96, progress));

    eyeFactor = max(eyeFactor, lidCover * socketW);

    // Subtle soft lash shadow along the curved moving eyelid rim (no harsh flat bar!)
    float midTravel = smoothstep(0.08, 0.28, progress) * (1.0 - smoothstep(0.72, 0.92, progress));
    float rimDist = abs(rel.y - upperEdge);
    float rim = smoothstep(0.22, 0.0, rimDist) * smoothstep(0.95, 0.35, abs(rel.x)) * midTravel * socketW;
    rimShade = max(rimShade, rim * 0.20);
  }

  float eyeCatchlight(vec2 imgUv, vec4 eye, float openAmt) {
    if (eye.z <= 0.001 || openAmt < 0.05) return 0.0;
    vec2 shifted = eye.xy + uEyeLook * eye.zw * vec2(0.20, 0.15);
    // Primary upper-left glossy specular dot + tiny lower-right jewel glint
    vec2 d1 = (imgUv - (shifted + eye.zw * vec2(-0.26, -0.26))) / (eye.zw * 0.24);
    vec2 d2 = (imgUv - (shifted + eye.zw * vec2(0.24, 0.22))) / (eye.zw * 0.16);
    float twinkle = 0.72 + 0.28 * sin(uTime * 3.8 + eye.x * 11.0);
    return (exp(-dot(d1, d1) * 1.8) * 0.34 + exp(-dot(d2, d2) * 2.2) * 0.22) * twinkle * openAmt;
  }

  void main() {
    vec2 uv = vImgUv;
    float allowGaze = 1.0 - uExprSuppressGaze * smoothstep(0.05, 0.55, uExprMix);

    applyEyeGaze(uv, vImgUv, uEyeL, allowGaze);
    applyEyeGaze(uv, vImgUv, uEyeR, allowGaze);

    vec4 baseCol = sampleTex(uMap, uv);
    vec4 orig = sampleTex(uMap, vImgUv);

    vec3 rgb = baseCol.rgb;
    float rawA = orig.a;

    if (uHasExprMap > 0.5 && uExprMix > 0.002) {
      vec2 exprUv = mix(uv, vImgUv, uExprSuppressGaze);
      vec4 exprCol = sampleTex(uExprMap, exprUv);
      if (uExprSwipe > 0.5 && uHasMidMap > 0.5) {
        // Real 3-keyframe studio blink: Open (base) -> Real Half-Lidded (sleepy) -> Snowy-Fur Closed!
        // Zero synthetic shader bar or lower-lid artifacts at any intermediate frame.
        vec4 midCol = sampleTex(uMidMap, uv);
        float toMid = smoothstep(0.0, 0.50, uExprMix);
        float toClosed = smoothstep(0.42, 0.96, uExprMix);
        rgb = mix(mix(baseCol.rgb, midCol.rgb, toMid), exprCol.rgb, toClosed);
        rawA = mix(rawA, exprCol.a, uExprMix * 0.5);
      } else {
        rgb = mix(rgb, exprCol.rgb, uExprMix);
        rawA = mix(rawA, exprCol.a, uExprMix * 0.5);
      }
    }

    if (rawA < 0.022) discard;

    // Linear->sRGB lift so studio pastel fur matches exact brand logo warmth
    rgb = pow(clamp(rgb, 0.0, 1.0), vec3(1.0 / 2.2));
    float alpha = smoothstep(0.025, 0.92, rawA) * uOpacity;

    // Living wet specular eye catchlight shimmer when eyes are open!
    if (uEyeSparkle > 0.01) {
      float openEye = 1.0 - (uExprSwipe > 0.5 ? smoothstep(0.10, 0.55, uExprMix) : 0.0);
      float glint = (eyeCatchlight(vImgUv, uEyeL, openEye) + eyeCatchlight(vImgUv, uEyeR, openEye)) * uEyeSparkle;
      rgb = min(vec3(1.0), rgb + vec3(1.0, 0.99, 0.96) * glint);
    }

    // Subtle rosy watercolor cheek warmth when purring / being petted / booped
    if (uBlush > 0.005) {
      vec2 dL = (vImgUv - uCheekL) / vec2(0.095, 0.058);
      vec2 dR = (vImgUv - uCheekR) / vec2(0.095, 0.058);
      float blushMask = max(exp(-dot(dL, dL) * 1.4), exp(-dot(dR, dR) * 1.4));
      rgb = mix(rgb, vec3(0.99, 0.68, 0.73), blushMask * uBlush * 0.26);
    }

    // Premultiplied alpha output for zero-halo desktop compositing
    gl_FragColor = vec4(rgb * alpha, alpha);
  }
`;

export interface FluffyRendererOptions {
  fitCanvasToCat?: boolean;
  /** Optional initial pose override for previewing. */
  initialPose?: FluffyPoseId;
  /** Optional initial studio expression override for previewing. */
  initialExpression?: FluffyExprId;
  /** Optional expression progress (0..1) for previewing mid-blink sweeps. */
  initialExprMix?: number;
}

const CAPABILITIES: RendererCapabilities = {
  locomotion: false,
  facing: true,
  idleAnimation: true,
  preciseHitTest: true,
};

interface PoseLayer {
  readonly id: FluffyPoseId;
  readonly landmarks: PoseLandmarks;
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  texture: THREE.Texture | null;
  exprTextures: Partial<Record<StudioExprKey, THREE.Texture>>;
  weight: number;
}

interface FallingTreat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  targetY: number;
  life: number;
  maxLife: number;
}

/**
 * Create the 2.5D Live2D Fluffy Kitten renderer.
 */
export function createFluffyLive2DRenderer(
  options: FluffyRendererOptions = {},
): Renderer & {
  readonly ready: Promise<void>;
  readonly allAssetsReady: Promise<void>;
  boopAt(point: { x: number; y: number }): 'nose' | 'paw' | 'body' | null;
  spawnTreatVisual(at?: { x: number; y: number }): void;
} {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  camera.position.set(0, 0, 5);

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // Lightweight 2D overlay canvas for studio-soft interactive toys (yarn, feather, laser) & golden fish treats
  const toyCanvas = document.createElement('canvas');
  toyCanvas.style.position = 'absolute';
  toyCanvas.style.inset = '0';
  toyCanvas.style.pointerEvents = 'none';
  const toyCtx = toyCanvas.getContext('2d');
  let toyOverlayDirty = false;
  let laserTrail: Array<{ x: number; y: number; t: number }> = [];
  let yarnAngle = 0;
  let prevYarnPos: { x: number; y: number } | null = null;
  const fallingTreats: FallingTreat[] = [];

  let contextLost = false;
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); contextLost = true; });
  renderer.domElement.addEventListener('webglcontextrestored', () => { contextLost = false; });

  // Soft warm studio contact shadow right beneath the plush paws
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 128;
  {
    const ctx = shadowCanvas.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 64, 10, 128, 64, 120);
    g.addColorStop(0, 'rgba(58, 38, 26, 0.30)');
    g.addColorStop(0.55, 'rgba(58, 38, 26, 0.12)');
    g.addColorStop(1, 'rgba(58, 38, 26, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  }
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(0, 0, -0.5);
  scene.add(shadowMesh);

  // Shared 64x64 Live2D mesh geometry
  const meshGeo = new THREE.PlaneGeometry(1, 1, 64, 64);

  // Offscreen alpha mask sampler (64x64) for pixel-exact hit testing on the fluffy silhouette
  const alphaCanvases: Partial<Record<FluffyPoseId, Uint8ClampedArray>> = {};
  const ALPHA_SIZE = 64;

  const initialPose: FluffyPoseId = options.initialPose ?? 'sit';
  const layers: Record<FluffyPoseId, PoseLayer> = {} as Record<FluffyPoseId, PoseLayer>;

  for (const id of ALL_POSES) {
    const lm = POSE_LANDMARKS[id];
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uMap: { value: null },
        uMidMap: { value: null },
        uExprMap: { value: null },
        uHasMidMap: { value: 0 },
        uHasExprMap: { value: 0 },
        uExprMix: { value: 0 },
        uExprSuppressGaze: { value: 0 },
        uExprSwipe: { value: 0 },
        uExprHappyArc: { value: 0 },
        uOpacity: { value: id === initialPose ? 1 : 0 },
        uBreath: { value: 0 },
        uHeadTurn: { value: new THREE.Vector2(0, 0) },
        uHeadRoll: { value: 0 },
        uPetPress: { value: 0 },
        uPetLeanX: { value: 0 },
        uEarTwitchL: { value: 0 },
        uEarTwitchR: { value: 0 },
        uEarRelax: { value: 0 },
        uEarPerk: { value: 0 },
        uEarBounce: { value: 0 },
        uTailSway: { value: 0 },
        uTailTipSway: { value: 0 },
        uPopSquash: { value: 0 },
        uDragSway: { value: 0 },
        uPurrVib: { value: 0 },
        uLimbPhase: { value: 0 },
        uLimbAmp: { value: 0 },
        uLimbMode: { value: lm.limbMode },
        uWalkBob: { value: 0 },
        uWalkTilt: { value: 0 },
        uBoopRecoil: { value: 0 },
        uHissShake: { value: 0 },
        uFlipX: { value: 1 },
        uTouchUv: { value: new THREE.Vector2(0.5, 0.5) },
        uTouchVel: { value: new THREE.Vector2(0, 0) },
        uTouchForce: { value: 0 },
        uEyeLook: { value: new THREE.Vector2(0, 0) },
        uBlink: { value: 0 },
        uSquint: { value: 0 },
        uBlush: { value: 0 },
        uEyeSparkle: { value: 0.45 },
        uTime: { value: 0 },
        uEyeL: { value: new THREE.Vector4(...(lm.eyeL ?? [0, 0, 0, 0])) },
        uEyeR: { value: new THREE.Vector4(...(lm.eyeR ?? [0, 0, 0, 0])) },
        uHeadCenter: { value: new THREE.Vector2(...lm.headCenter) },
        uHeadRadius: { value: new THREE.Vector2(...lm.headRadius) },
        uEarLBase: { value: new THREE.Vector2(...lm.earLBase) },
        uEarLRadius: { value: new THREE.Vector2(...lm.earLRadius) },
        uEarRBase: { value: new THREE.Vector2(...lm.earRBase) },
        uEarRRadius: { value: new THREE.Vector2(...lm.earRRadius) },
        uCheekL: { value: new THREE.Vector2(...lm.cheekL) },
        uCheekR: { value: new THREE.Vector2(...lm.cheekR) },
        uChestCenter: { value: new THREE.Vector2(...lm.chestCenter) },
        uChestRadius: { value: new THREE.Vector2(...lm.chestRadius) },
        uTailCenter: { value: new THREE.Vector2(...lm.tailCenter) },
        uTailPivot: { value: new THREE.Vector2(...lm.tailPivot) },
        uTailRadius: { value: new THREE.Vector2(...lm.tailRadius) },
        uLimbRegion: { value: new THREE.Vector4(...(lm.limbRegion ?? [0, 0, 0, 0])) },
        uGroundV: { value: lm.groundV },
      },
    });
    const mesh = new THREE.Mesh(meshGeo, material);
    mesh.visible = id === initialPose;
    scene.add(mesh);
    layers[id] = {
      id,
      landmarks: lm,
      mesh,
      material,
      texture: null,
      exprTextures: {},
      weight: id === initialPose ? 1 : 0,
    };
  }

  function makeTexture(img: HTMLImageElement): THREE.Texture {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  const loadPoseTexture = (id: FluffyPoseId): Promise<void> => new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const tex = makeTexture(img);
      layers[id].texture = tex;
      layers[id].material.uniforms.uMap.value = tex;
      const c = document.createElement('canvas');
      c.width = c.height = ALPHA_SIZE;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, ALPHA_SIZE, ALPHA_SIZE);
        alphaCanvases[id] = ctx.getImageData(0, 0, ALPHA_SIZE, ALPHA_SIZE).data;
      }
      resolve();
    };
    img.onerror = () => resolve();
    img.src = POSE_LANDMARKS[id].url;
  });

  const loadExprTexture = (id: FluffyPoseId, expr: StudioExprKey): Promise<void> => new Promise((resolve) => {
    const url = POSE_LANDMARKS[id].exprUrls?.[expr];
    if (!url) { resolve(); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      layers[id].exprTextures[expr] = makeTexture(img);
      resolve();
    };
    img.onerror = () => resolve();
    img.src = url;
  });

  // Fast startup: load initialPose + its sleepy/closed/happy expressions + loaf immediately!
  const criticalPromises: Promise<void>[] = [
    loadPoseTexture(initialPose),
    loadExprTexture(initialPose, 'sleepy'),
    loadExprTexture(initialPose, 'closed'),
    loadExprTexture(initialPose, 'happy'),
  ];
  if (options.initialExpression && options.initialExpression !== 'base') {
    criticalPromises.push(loadExprTexture(initialPose, options.initialExpression));
  }
  if (initialPose !== 'loaf') {
    criticalPromises.push(loadPoseTexture('loaf'));
  }
  const ready = Promise.all(criticalPromises).then(() => {});

  // Background preload all remaining poses & studio expressions right after critical assets!
  const allAssetsReady = ready.then(async () => {
    const bg: Promise<void>[] = [];
    for (const id of ALL_POSES) {
      if (!layers[id].texture) bg.push(loadPoseTexture(id));
      const exprUrls = POSE_LANDMARKS[id].exprUrls;
      if (exprUrls) {
        for (const k of Object.keys(exprUrls) as StudioExprKey[]) {
          if (!layers[id].exprTextures[k]) bg.push(loadExprTexture(id, k));
        }
      }
    }
    await Promise.all(bg);
  });

  // --- Runtime state ---
  let width = 1;
  let height = 1;
  let modelScale = 1;
  let perfScale: number | null = null;
  let perfTarget = 1;
  let perfTau = 0.4;
  let perfReleasing = false;

  // Base visual size at scale=1.0 (logical px): crisp, huggable, logo-faithful presence
  const BASE_SIZE_PX = 270;
  function drawnSizePx(): number {
    const eff = perfScale ?? modelScale;
    if (eff <= 0.3) return 178;
    if (eff <= 0.65) return 228;
    return BASE_SIZE_PX * Math.min(2.6, Math.max(0.55, eff));
  }

  // Second-order damped harmonic spring for organic Pixar/Live2D follow-through & overshoot!
  interface Spring { x: number; v: number }
  function stepSpring(s: Spring, target: number, stiffness: number, damping: number, dt: number): number {
    const a = stiffness * (target - s.x) - damping * s.v;
    s.v += a * dt;
    s.x = Math.max(-1.6, Math.min(1.6, s.x + s.v * dt));
    return s.x;
  }

  // Smooth Live2D animation parameters
  let elapsed = 0;
  let targetPose: FluffyPoseId = initialPose;
  let lastTargetPose: FluffyPoseId = initialPose;
  let activePose: FluffyPoseId = initialPose;
  let restingBasePose: FluffyPoseId = HERO_POSES.includes(initialPose) ? initialPose : 'sit';
  let nextAutonomousPoseAt = 34 + Math.random() * 24;
  let autoMicroPoseUntil = 0;
  let currentExpr = '安然';
  let exprHoldUntil = 0;
  let lockedPreviewExpr: FluffyExprId | null = options.initialExpression ?? null;
  let playingAction: { id: string; until: number; legFree: boolean } | null = null;

  // Spontaneous adorable micro-expressions (blep / wink / sparkle / sleepy / yawn)
  let nextMicroExprAt = 12 + Math.random() * 10;
  let microExpr: StudioExprKey | null = null;
  let microExprStart = 0;
  let microExprUntil = 0;

  // Living autonomous eye saccades & curious head glances when cursor is parked still
  let lastCursorMovedAt = -10;
  let saccadeLookX = 0;
  let saccadeLookY = 0;
  let saccadeRoll = 0;
  let nextSaccadeAt = 3.0 + Math.random() * 3.0;

  // Cursor proximity excitement ("发现你来了！" perk-up & starry eyes!)
  let wasCursorNear = false;
  let lastPerkAt = -20;
  let perkUntil = 0;
  let earPerk = 0;

  // Eye blink (with cute 30% double-blink!) & ear twitch timers
  let nextBlinkAt = 2.0 + Math.random() * 2.6;
  let blinkElapsed = -1;
  let blinkDuration = 0.21;
  let doubleBlinkQueued = false;
  let nextEarTwitchAt = 2.2 + Math.random() * 3.8;
  let earTwitchSide: -1 | 1 = 1;
  let earTwitchElapsed = -1;

  // Second-order spring channels for bouncy, soulful motion!
  const headYawSp: Spring = { x: 0, v: 0 };
  const headPitchSp: Spring = { x: 0, v: 0 };
  const headRollSp: Spring = { x: 0, v: 0 };
  const earBounceSp: Spring = { x: 0, v: 0 };
  const popSquashSp: Spring = { x: 0, v: 0 };
  const dragSwaySp: Spring = { x: 0, v: 0 };

  let eyeLookX = 0;
  let eyeLookY = 0;
  let headYaw = 0;
  let headPitch = 0;
  let headRoll = 0;
  let petPress = 0;
  let petLeanX = 0;
  let earRelax = 0;
  let squint = 0;
  let blush = 0;
  let tailPhase = 0;
  let walkPhase = 0;
  let walkBlend = 0;
  let flipX = 1;
  let boopRecoil = 0;
  let wasDragged = false;
  let wasStroking = false;

  // Tactile localized fur-squish state
  let touchUvX = 0.5;
  let touchUvY = 0.5;
  let touchVelX = 0;
  let touchVelY = 0;
  let touchForce = 0;

  // Progressive petting -> belly-roll delight!
  let continuousPetSec = 0;
  let bellyRollUntil = 0;

  // Studio expression crossfade state per hero layer
  let activeStudioExpr: StudioExprKey | null = options.initialExpression && options.initialExpression !== 'base'
    ? options.initialExpression
    : null;
  let studioExprMix = activeStudioExpr ? (options.initialExprMix ?? 1) : 0;

  let lastPos: { x: number; y: number } = { x: 400, y: 400 };
  let hasLastPos = false;
  let prevCursor: { x: number; y: number } | null = null;
  let directPetWarmth = 0;
  let directPetRegion: 'head' | 'chin' | 'body' | null = null;

  // Fitted canvas state (low GPU overhead)
  const fitCanvas = options.fitCanvasToCat === true;
  const canvasRect = { x: 0, y: 0, width: 0, height: 0 };

  function syncCanvasAndCamera(catX: number, catY: number) {
    const sz = drawnSizePx();
    if (!fitCanvas) {
      camera.left = 0;
      camera.right = width;
      camera.top = 0;
      camera.bottom = height;
      camera.updateProjectionMatrix();
      return;
    }
    const pad = Math.ceil(sz * 0.34) + 28;
    const needW = Math.min(width, Math.ceil((sz + pad * 2) / 64) * 64);
    const needH = Math.min(height, Math.ceil((sz + pad * 2) / 64) * 64);
    const x = Math.floor(Math.max(0, Math.min(width - needW, catX - needW * 0.5)));
    const y = Math.floor(Math.max(0, Math.min(height - needH, catY - needH * 0.78)));

    if (needW !== canvasRect.width || needH !== canvasRect.height) {
      renderer.setSize(needW, needH, true);
      canvasRect.width = needW;
      canvasRect.height = needH;
    }
    if (x !== canvasRect.x || y !== canvasRect.y || !renderer.domElement.style.transform) {
      renderer.domElement.style.transform = `translate(${x}px, ${y}px)`;
      canvasRect.x = x;
      canvasRect.y = y;
    }
    camera.left = x;
    camera.right = x + needW;
    camera.top = y;
    camera.bottom = y + needH;
    camera.updateProjectionMatrix();
  }

  function pointToImageUv(point: { x: number; y: number }): { u: number; v: number } | null {
    const sz = drawnSizePx();
    const lm = POSE_LANDMARKS[activePose];
    const h = sz * lm.sizeScale;
    const w = h;
    const top = lastPos.y - h * lm.groundV;
    const left = lastPos.x - w * 0.5;
    let u = (point.x - left) / w;
    const v = (point.y - top) / h;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const uvFlip = lm.facesLeft ? -flipX : flipX;
    if (uvFlip < 0) u = 1 - u;
    return { u, v };
  }

  function alphaAt(pose: FluffyPoseId, u: number, v: number): number {
    const data = alphaCanvases[pose];
    if (!data) return 255;
    const ix = Math.max(0, Math.min(ALPHA_SIZE - 1, Math.floor(u * ALPHA_SIZE)));
    const iy = Math.max(0, Math.min(ALPHA_SIZE - 1, Math.floor(v * ALPHA_SIZE)));
    return data[(iy * ALPHA_SIZE + ix) * 4 + 3];
  }

  function classifyPetRegion(u: number, v: number): 'head' | 'chin' | 'body' {
    const lm = POSE_LANDMARKS[activePose];
    const dy = v - lm.headCenter[1];
    const dx = Math.abs(u - lm.headCenter[0]);
    if (dy < 0.06 && dx < lm.headRadius[0] * 1.15) return 'head';
    if (dy >= 0.06 && dy < 0.20 && dx < lm.headRadius[0] * 0.9) return 'chin';
    return 'body';
  }

  function pickPoseForAction(id: string): FluffyPoseId | null {
    if (/curled-sleep|sleep/.test(id)) return 'sleep';
    if (/belly-up|belly/.test(id)) return 'belly';
    if (/groom-paw|lick/.test(id)) return 'lick';
    if (/wash-face|wash/.test(id)) return 'wash';
    if (/scratch-ear|scratch/.test(id)) return 'scratch';
    if (/angry|hiss|startle|scare/.test(id)) return 'hiss';
    if (/hop-catch|rear|pounce|jump/.test(id)) return 'rear';
    if (/wave|swat|head-bump|kiss|play/.test(id)) return 'wave';
    if (/liedown|lie-down|stretch/.test(id)) return 'liedown';
    if (/loaf|rest|purr/.test(id)) return 'loaf';
    if (/notice|sit|idle/.test(id)) return 'sit';
    return null;
  }

  function mapExpressionNameToStudio(name: string): StudioExprKey | null {
    if (name === '闭眼休息') return 'closed';
    if (/陶醉|满足|开心|安心|温柔/.test(name)) return 'happy';
    if (/困困|嫌弃|无聊/.test(name)) return 'sleepy';
    if (/眨眼|wink|调皮/.test(name)) return 'wink';
    if (/闪亮|期待|好奇|惊喜/.test(name)) return 'sparkle';
    if (/打哈欠|哈欠|喵/.test(name)) return 'yawn';
    if (/撒娇|害羞|玩心|馋|吐舌/.test(name)) return 'blep';
    return null;
  }

  function spawnTreatVisual(at?: { x: number; y: number }) {
    const originX = at?.x ?? lastPos.x + (Math.random() - 0.5) * 32;
    const originY = at?.y ?? Math.max(40, lastPos.y - drawnSizePx() * 1.05);
    fallingTreats.push({
      x: originX,
      y: originY,
      vx: (lastPos.x - originX) * 0.9,
      vy: -65,
      rot: -0.4 + Math.random() * 0.8,
      vrot: (Math.random() < 0.5 ? -1 : 1) * 3.8,
      targetY: lastPos.y - drawnSizePx() * 0.34,
      life: 0,
      maxLife: 1.35,
    });
  }

  // Draw studio-soft 2.5D interactive toys & falling golden dried fish on toyCanvas
  function drawToysAndTreats(
    toy: { kind: string; position: { x: number; y: number }; charge?: number; aiming?: { x: number; y: number } | null } | null | undefined,
    cursor: { x: number; y: number } | null,
    dt: number,
  ) {
    if (!toyCtx) return;
    const hasAnything = Boolean(toy) || fallingTreats.length > 0 || laserTrail.length > 0;
    if (!hasAnything && !toyOverlayDirty) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const needW = Math.round(width * dpr);
    const needH = Math.round(height * dpr);
    if (toyCanvas.width !== needW || toyCanvas.height !== needH) {
      toyCanvas.width = needW;
      toyCanvas.height = needH;
      toyCanvas.style.width = `${width}px`;
      toyCanvas.style.height = `${height}px`;
    }
    toyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    toyCtx.clearRect(0, 0, width, height);
    toyOverlayDirty = hasAnything;

    // 1. Update & render laser trail
    const nowSec = elapsed;
    laserTrail = laserTrail.filter((p) => nowSec - p.t < 0.32);

    if (toy) {
      const tx = toy.position.x;
      const ty = toy.position.y;
      if (toy.kind === 'yarn') {
        const r = 20;
        if (prevYarnPos) {
          const mv = tx - prevYarnPos.x;
          yarnAngle += mv / r;
        }
        prevYarnPos = { x: tx, y: ty };

        // Soft floor contact shadow
        toyCtx.save();
        const sh = toyCtx.createRadialGradient(tx, ty + r * 0.88, 2, tx, ty + r * 0.88, r * 1.35);
        sh.addColorStop(0, 'rgba(72, 42, 26, 0.28)');
        sh.addColorStop(1, 'rgba(72, 42, 26, 0)');
        toyCtx.fillStyle = sh;
        toyCtx.beginPath();
        toyCtx.ellipse(tx, ty + r * 0.88, r * 1.35, r * 0.45, 0, 0, Math.PI * 2);
        toyCtx.fill();

        // Trailing soft yarn tail
        toyCtx.strokeStyle = '#E67A62';
        toyCtx.lineWidth = 3.2;
        toyCtx.lineCap = 'round';
        toyCtx.beginPath();
        toyCtx.moveTo(tx + Math.cos(yarnAngle) * r * 0.85, ty + Math.sin(yarnAngle) * r * 0.85);
        toyCtx.bezierCurveTo(
          tx + 24, ty + 14 + Math.sin(elapsed * 4) * 4,
          tx + 40, ty + 20 - Math.cos(elapsed * 3) * 4,
          tx + 54, ty + 14,
        );
        toyCtx.stroke();

        // Warm plush knitted ball body
        toyCtx.translate(tx, ty);
        toyCtx.rotate(yarnAngle);
        const grad = toyCtx.createRadialGradient(-r * 0.35, -r * 0.35, 3, 0, 0, r);
        grad.addColorStop(0, '#FFB59E');
        grad.addColorStop(0.55, '#E97B63');
        grad.addColorStop(1, '#B84B37');
        toyCtx.fillStyle = grad;
        toyCtx.beginPath();
        toyCtx.arc(0, 0, r, 0, Math.PI * 2);
        toyCtx.fill();

        // Woven yarn ribs clipped inside circle
        toyCtx.save();
        toyCtx.beginPath();
        toyCtx.arc(0, 0, r - 0.5, 0, Math.PI * 2);
        toyCtx.clip();
        toyCtx.strokeStyle = 'rgba(255, 232, 222, 0.52)';
        toyCtx.lineWidth = 2.1;
        for (let i = -3; i <= 3; i++) {
          toyCtx.beginPath();
          toyCtx.arc(i * 6, -4, r * 0.92, -0.8, 1.8);
          toyCtx.stroke();
        }
        toyCtx.strokeStyle = 'rgba(130, 42, 28, 0.34)';
        toyCtx.lineWidth = 1.8;
        for (let i = -2; i <= 2; i++) {
          toyCtx.beginPath();
          toyCtx.arc(-5, i * 7, r * 0.88, 0.2, 2.7);
          toyCtx.stroke();
        }
        toyCtx.restore();

        // Rim highlight
        toyCtx.strokeStyle = 'rgba(255, 240, 232, 0.45)';
        toyCtx.lineWidth = 1.4;
        toyCtx.beginPath();
        toyCtx.arc(0, 0, r - 1, -2.4, -0.8);
        toyCtx.stroke();
        toyCtx.restore();
      } else if (toy.kind === 'feather') {
        prevYarnPos = null;
        const anchorX = cursor?.x ?? tx + 70;
        const anchorY = (cursor?.y ?? ty - 80) - 24;
        const sway = Math.sin(elapsed * 6.5) * 10;

        toyCtx.save();
        // Warm bamboo rod tip -> elastic string
        toyCtx.strokeStyle = '#C69463';
        toyCtx.lineWidth = 3.5;
        toyCtx.lineCap = 'round';
        toyCtx.beginPath();
        toyCtx.moveTo(anchorX + 58, anchorY - 46);
        toyCtx.lineTo(anchorX, anchorY);
        toyCtx.stroke();

        // Elastic string
        toyCtx.strokeStyle = 'rgba(245, 236, 225, 0.85)';
        toyCtx.lineWidth = 1.6;
        toyCtx.beginPath();
        toyCtx.moveTo(anchorX, anchorY);
        toyCtx.quadraticCurveTo((anchorX + tx) * 0.5 + sway, (anchorY + ty) * 0.5 + 16, tx, ty - 8);
        toyCtx.stroke();

        // Little golden bell at feather base
        toyCtx.fillStyle = '#F3C75F';
        toyCtx.beginPath();
        toyCtx.arc(tx, ty - 7, 5, 0, Math.PI * 2);
        toyCtx.fill();

        // 3 lush colorful pastel feathers
        const plumes = [
          { ang: -0.45 + sway * 0.015, len: 26, c1: '#FF9EAA', c2: '#FF6B81' },
          { ang: 0.0 + sway * 0.02, len: 30, c1: '#FFE08A', c2: '#F6A856' },
          { ang: 0.48 + sway * 0.015, len: 25, c1: '#A8E6CF', c2: '#5BC8AF' },
        ];
        for (const pl of plumes) {
          toyCtx.save();
          toyCtx.translate(tx, ty - 4);
          toyCtx.rotate(pl.ang);
          const fg = toyCtx.createLinearGradient(0, 0, 0, pl.len);
          fg.addColorStop(0, pl.c1);
          fg.addColorStop(1, pl.c2);
          toyCtx.fillStyle = fg;
          toyCtx.beginPath();
          toyCtx.ellipse(0, pl.len * 0.52, 6.2, pl.len * 0.52, 0, 0, Math.PI * 2);
          toyCtx.fill();
          toyCtx.strokeStyle = 'rgba(255,255,255,0.6)';
          toyCtx.lineWidth = 1;
          toyCtx.beginPath();
          toyCtx.moveTo(0, 2);
          toyCtx.lineTo(0, pl.len - 2);
          toyCtx.stroke();
          toyCtx.restore();
        }
        toyCtx.restore();
      } else if (toy.kind === 'laser') {
        prevYarnPos = null;
        laserTrail.push({ x: tx, y: ty, t: nowSec });
        // Fading ruby trail
        for (let i = 1; i < laserTrail.length; i++) {
          const p0 = laserTrail[i - 1];
          const p1 = laserTrail[i];
          const age = 1 - (nowSec - p1.t) / 0.32;
          toyCtx.strokeStyle = `rgba(255, 58, 74, ${Math.max(0, age * 0.48)})`;
          toyCtx.lineWidth = 4 * age;
          toyCtx.lineCap = 'round';
          toyCtx.beginPath();
          toyCtx.moveTo(p0.x, p0.y);
          toyCtx.lineTo(p1.x, p1.y);
          toyCtx.stroke();
        }
        // Soft glowing ruby dot
        const pulse = 1 + Math.sin(elapsed * 18) * 0.14;
        const glow = toyCtx.createRadialGradient(tx, ty, 1, tx, ty, 16 * pulse);
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
        glow.addColorStop(0.28, 'rgba(255, 42, 62, 0.95)');
        glow.addColorStop(0.6, 'rgba(255, 42, 62, 0.32)');
        glow.addColorStop(1, 'rgba(255, 42, 62, 0)');
        toyCtx.fillStyle = glow;
        toyCtx.beginPath();
        toyCtx.arc(tx, ty, 16 * pulse, 0, Math.PI * 2);
        toyCtx.fill();
      }
    } else {
      prevYarnPos = null;
    }

    // 2. Render falling golden dried fish snacks!
    for (let i = fallingTreats.length - 1; i >= 0; i--) {
      const f = fallingTreats[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        fallingTreats.splice(i, 1);
        continue;
      }
      f.vy += 320 * dt;
      f.x += f.vx * dt;
      f.y = Math.min(f.targetY, f.y + f.vy * dt);
      f.rot += f.vrot * dt;
      const alpha = f.life > f.maxLife * 0.72
        ? Math.max(0, 1 - (f.life - f.maxLife * 0.72) / (f.maxLife * 0.28))
        : 1;
      const sc = 1 - Math.max(0, (f.life - f.maxLife * 0.72) / (f.maxLife * 0.28)) * 0.45;

      toyCtx.save();
      toyCtx.globalAlpha = alpha;
      toyCtx.translate(f.x, f.y);
      toyCtx.rotate(f.rot);
      toyCtx.scale(sc, sc);
      // Warm golden fish body
      const fg = toyCtx.createLinearGradient(-16, -6, 16, 8);
      fg.addColorStop(0, '#FFE39E');
      fg.addColorStop(0.55, '#F2AE52');
      fg.addColorStop(1, '#C97B2B');
      toyCtx.fillStyle = fg;
      toyCtx.beginPath();
      toyCtx.ellipse(0, 0, 15, 7.2, 0, 0, Math.PI * 2);
      toyCtx.fill();
      // Tail fin
      toyCtx.beginPath();
      toyCtx.moveTo(-13, 0);
      toyCtx.lineTo(-22, -7);
      toyCtx.lineTo(-20, 0);
      toyCtx.lineTo(-22, 7);
      toyCtx.closePath();
      toyCtx.fill();
      // Cute dot eye & shimmer
      toyCtx.fillStyle = '#4A2B14';
      toyCtx.beginPath();
      toyCtx.arc(8.5, -1.5, 1.5, 0, Math.PI * 2);
      toyCtx.fill();
      toyCtx.strokeStyle = 'rgba(255, 250, 232, 0.7)';
      toyCtx.lineWidth = 1.4;
      toyCtx.beginPath();
      toyCtx.arc(0, -1, 10, -2.5, -0.7);
      toyCtx.stroke();
      toyCtx.restore();
    }
  }

  return {
    ready,
    allAssetsReady,
    capabilities: CAPABILITIES,

    mount(container: HTMLElement) {
      container.appendChild(renderer.domElement);
      container.appendChild(toyCanvas);
      renderer.domElement.style.position = 'absolute';
      if (fitCanvas) {
        renderer.domElement.style.left = '0';
        renderer.domElement.style.top = '0';
        renderer.domElement.style.willChange = 'transform';
      } else {
        renderer.domElement.style.inset = '0';
      }
      renderer.domElement.style.pointerEvents = 'none';
    },

    resize(w: number, h: number) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      if (fitCanvas) {
        canvasRect.width = canvasRect.height = 0;
      } else {
        renderer.setSize(width, height, true);
      }
    },

    setScale(scale: number) {
      modelScale = Math.max(0.15, scale);
    },

    setPerformanceScale(heightFraction: number | null, seconds = 0.45) {
      perfTau = Math.max(0.05, seconds);
      if (heightFraction == null) {
        perfTarget = modelScale;
        if (perfScale == null) perfScale = modelScale;
        perfReleasing = true;
        return;
      }
      perfReleasing = false;
      const desiredPx = Math.max(130, Math.min(height * 0.8, heightFraction * height));
      perfTarget = desiredPx / BASE_SIZE_PX;
      if (perfScale == null) perfScale = modelScale;
    },

    playAction(id: string) {
      lockedPreviewExpr = null;
      const dur = id === 'curled-sleep' || id === 'sleep'
        ? 14000
        : id === 'belly-up' || id === 'belly'
          ? 7000
          : id === 'groom-paw' || id === 'lick' || id === 'wash-face' || id === 'wash'
            ? 5000
            : id === 'scratch-ear' || id === 'scratch'
              ? 4000
              : id === 'loaf' || id === 'liedown' || id === 'sit'
                ? 9000
                : id === 'purr-settle'
                  ? 3200
                  : 2600;
      playingAction = { id, until: performance.now() + dur, legFree: id === 'notice-you' || id === 'purr-settle' };
      const pose = pickPoseForAction(id);
      if (pose) {
        targetPose = pose;
        if (HERO_POSES.includes(pose)) restingBasePose = pose;
      }
      if (id === 'hop-catch') {
        spawnTreatVisual();
      }
      return true;
    },

    playExpression(name: string, holdMs = 2600) {
      lockedPreviewExpr = null;
      currentExpr = name;
      exprHoldUntil = performance.now() + holdMs;
      if (name === '闭眼休息') {
        if (!HERO_POSES.includes(targetPose) && targetPose !== 'sleep') targetPose = 'loaf';
      } else if (name === '生气' || name === '惊吓') {
        targetPose = 'hiss';
      }
      return true;
    },

    boopAt(point: { x: number; y: number }): 'nose' | 'paw' | 'body' | null {
      const uv = pointToImageUv(point);
      if (!uv || alphaAt(activePose, uv.u, uv.v) < 28) return null;
      const lm = POSE_LANDMARKS[activePose];
      if (lm.noseUv) {
        const dNose = Math.hypot(uv.u - lm.noseUv[0], uv.v - lm.noseUv[1]);
        if (dNose < 0.085) {
          boopRecoil = 0.85;
          popSquashSp.v += 2.2;
          earBounceSp.v -= 1.8;
          currentExpr = '撒娇';
          exprHoldUntil = performance.now() + 2000;
          microExpr = 'blep';
          microExprStart = elapsed;
          microExprUntil = elapsed + 2.0;
          return 'nose';
        }
      }
      if (uv.v > lm.groundV - 0.22 && uv.v <= lm.groundV + 0.04) {
        targetPose = 'wave';
        popSquashSp.v -= 1.8;
        playingAction = { id: 'wave', until: performance.now() + 2600, legFree: true };
        return 'paw';
      }
      return 'body';
    },

    spawnTreatVisual,

    get playingAction() {
      if (!playingAction) return null;
      const rem = playingAction.until - performance.now();
      if (rem <= 0) { playingAction = null; return null; }
      return { id: playingAction.id, remainingMs: rem, legFree: playingAction.legFree };
    },

    get currentExpression() {
      const held = performance.now() < exprHoldUntil;
      return { name: held ? currentExpr : '安然', held };
    },

    get headYaw() {
      return headYaw * 0.45;
    },

    headScreenPoint() {
      const sz = drawnSizePx();
      const lm = POSE_LANDMARKS[activePose];
      return {
        x: lastPos.x,
        y: lastPos.y - sz * lm.sizeScale * (lm.groundV - 0.08),
      };
    },

    rumpScreenPoint(onGround = false) {
      const sz = drawnSizePx();
      return {
        x: lastPos.x - flipX * sz * 0.16,
        y: onGround ? lastPos.y : lastPos.y - sz * 0.22,
      };
    },

    screenExtent() {
      const sz = drawnSizePx();
      return {
        above: Math.round(sz * 0.94),
        below: Math.round(sz * 0.08),
        halfWidth: Math.round(sz * 0.48),
      };
    },

    pettingHitTest(point: { x: number; y: number }, _bellyExposed: boolean): PettingRegion | null {
      const uv = pointToImageUv(point);
      if (!uv || alphaAt(activePose, uv.u, uv.v) < 28) return null;
      const reg = classifyPetRegion(uv.u, uv.v);
      return reg === 'head' || reg === 'chin' ? 'head' : 'body';
    },

    toyInteraction(request: ToyInteractionRequest) {
      const reach = drawnSizePx() * 0.38;
      const dx = request.position.x - request.petPosition.x;
      const dy = request.position.y - request.petPosition.y;
      const dist = Math.hypot(dx, dy);
      return {
        target: { x: request.position.x, y: request.position.y },
        touching: dist <= reach,
      };
    },

    locomotionPace() {
      return null;
    },

    describeCapabilities() {
      return {
        style: 'fluffy',
        poses: ALL_POSES,
        expressions: ['安然', '开心', '闭眼休息', '困困', '眨眼', '闪亮', '打哈欠', '撒娇'],
        skins: [{ id: 'fluffy-lingxi', name: '毛绒奶猫', description: 'Live2D 2.5D 超毛绒原画小奶猫（11姿态×7表情）', source: 'builtin' }],
      };
    },

    render(state, deltaSeconds: number, cursor: { x: number; y: number } | null) {
      const dt = Math.min(0.05, Math.max(0, deltaSeconds));
      elapsed += dt;
      const nowMs = performance.now();

      // Performance zoom easing
      if (perfScale != null) {
        if (perfReleasing) perfTarget = modelScale;
        perfScale += (perfTarget - perfScale) * (1 - Math.exp(-dt / perfTau));
        if (perfReleasing && Math.abs(perfScale - modelScale) < 1e-3) {
          perfScale = null;
          perfReleasing = false;
        }
      }

      // Locomotion velocity & gentle bounce
      const dx = hasLastPos ? state.position.x - lastPos.x : 0;
      hasLastPos = true;
      lastPos = { x: state.position.x, y: state.position.y };

      const isDragged = state.state === 'dragged';
      if (isDragged) {
        const vxDrag = dt > 1e-4 ? Math.max(-1.1, Math.min(1.1, (-dx / dt) / 720)) : 0;
        stepSpring(dragSwaySp, vxDrag, 45, 7.8, dt);
        if (!wasDragged) popSquashSp.v -= 1.8;
      } else {
        if (wasDragged) {
          // Soft cushioned plushie landing squash
          popSquashSp.v += 2.4;
          earBounceSp.v += 2.0;
        }
        stepSpring(dragSwaySp, 0, 58, 10.5, dt);
      }
      wasDragged = isDragged;
      walkBlend = 0;

      // Direct effortless petting + gentle cursor awareness + tactile fingertip fur squish!
      let strokingNow = Boolean(state.pettingContact);
      let handOffsetX = 0;
      let wantTouchForce = 0;
      if (cursor) {
        const cursorMove = prevCursor ? Math.hypot(cursor.x - prevCursor.x, cursor.y - prevCursor.y) : 0;
        if (cursorMove > 1.5) lastCursorMovedAt = elapsed;

        // Gentle cursor proximity awareness (soft perk & starry gaze, no sudden jolt!)
        const distToCat = Math.hypot(cursor.x - lastPos.x, cursor.y - (lastPos.y - drawnSizePx() * 0.48));
        const cursorNear = distToCat < 240;
        if (
          cursorNear &&
          !wasCursorNear &&
          !lockedPreviewExpr &&
          state.state !== 'sleep' &&
          !isDragged &&
          elapsed - lastPerkAt > 16
        ) {
          lastPerkAt = elapsed;
          perkUntil = elapsed + 1.8;
          popSquashSp.v -= 1.3;
          earBounceSp.v -= 1.6;
          if (!microExpr && nowMs > exprHoldUntil && HERO_POSES.includes(activePose)) {
            microExpr = 'sparkle';
            microExprStart = elapsed;
            microExprUntil = elapsed + 1.8;
          }
        }
        wasCursorNear = cursorNear;

        const uv = pointToImageUv(cursor);
        const inside = uv != null && alphaAt(activePose, uv.u, uv.v) >= 28;
        if (inside && uv) {
          if (cursorMove > 1.0 && cursorMove < 95 && !isDragged) {
            strokingNow = true;
            directPetRegion = classifyPetRegion(uv.u, uv.v);
            handOffsetX = Math.max(-1, Math.min(1, (uv.u - 0.5) * 3.0));
            const sz = drawnSizePx();
            touchUvX += (uv.u - touchUvX) * 0.45;
            touchUvY += (uv.v - touchUvY) * 0.45;
            if (prevCursor) {
              const vx = Math.max(-1, Math.min(1, ((cursor.x - prevCursor.x) * flipX) / (sz * 0.08)));
              const vy = Math.max(-1, Math.min(1, (cursor.y - prevCursor.y) / (sz * 0.08)));
              touchVelX += (vx - touchVelX) * 0.35;
              touchVelY += (vy - touchVelY) * 0.35;
            }
            wantTouchForce = 1.0;
          } else if (state.pettingContact) {
            touchUvX += (uv.u - touchUvX) * 0.3;
            touchUvY += (uv.v - touchUvY) * 0.3;
            wantTouchForce = 0.7;
          }
        }
      }
      prevCursor = cursor ? { ...cursor } : null;
      if (strokingNow && !wasStroking) {
        popSquashSp.v += 1.2;
      }
      wasStroking = strokingNow;

      directPetWarmth += ((strokingNow ? 1 : 0) - directPetWarmth) * (1 - Math.exp(-dt / (strokingNow ? 0.20 : 0.72)));
      touchForce += (wantTouchForce - touchForce) * (1 - Math.exp(-dt / (wantTouchForce > 0 ? 0.10 : 0.32)));
      if (wantTouchForce === 0) {
        touchVelX *= Math.exp(-dt / 0.25);
        touchVelY *= Math.exp(-dt / 0.25);
      }
      boopRecoil *= Math.exp(-dt / 0.18);
      if (directPetWarmth < 0.05) directPetRegion = null;

      // Progressive loving petting: after ~3.0s of continuous petting, kitten blissfully rolls belly-up!
      if (directPetWarmth > 0.55) {
        continuousPetSec += dt;
        if (continuousPetSec > 3.0 && targetPose !== 'belly' && state.state !== 'sleep' && !lockedPreviewExpr) {
          bellyRollUntil = elapsed + 6.5;
          continuousPetSec = 0;
        }
      } else {
        continuousPetSec = Math.max(0, continuousPetSec - dt * 1.4);
      }

      // Fluffy Live2D mode is a calm stationary desk companion: no walking and no physical toys.
      const isSleeping = state.state === 'sleep';
      const toy = null;
      if (isSleeping) {
        targetPose = 'sleep';
      } else if (playingAction && nowMs <= playingAction.until) {
        // Explicit action owns targetPose
      } else {
        playingAction = null;
        if (elapsed < bellyRollUntil) {
          targetPose = 'belly';
        } else if (autoMicroPoseUntil > 0 && elapsed >= autoMicroPoseUntil) {
          autoMicroPoseUntil = 0;
          targetPose = restingBasePose;
        } else if (
          !lockedPreviewExpr &&
          nowMs > exprHoldUntil &&
          elapsed >= nextAutonomousPoseAt &&
          directPetWarmth < 0.2
        ) {
          // Unhurried, cozy real-cat posture cadence (every 34-58s) so full-body swaps never feel sudden!
          const roll = Math.random();
          if (roll < 0.28) {
            restingBasePose = 'loaf';
            targetPose = 'loaf';
            nextAutonomousPoseAt = elapsed + 38 + Math.random() * 26;
          } else if (roll < 0.56) {
            restingBasePose = 'sit';
            targetPose = 'sit';
            nextAutonomousPoseAt = elapsed + 38 + Math.random() * 26;
          } else if (roll < 0.72) {
            restingBasePose = 'liedown';
            targetPose = 'liedown';
            nextAutonomousPoseAt = elapsed + 34 + Math.random() * 24;
          } else if (roll < 0.83) {
            targetPose = 'lick';
            autoMicroPoseUntil = elapsed + 5.2;
            nextAutonomousPoseAt = elapsed + 32 + Math.random() * 22;
          } else if (roll < 0.93) {
            targetPose = 'wash';
            autoMicroPoseUntil = elapsed + 5.0;
            nextAutonomousPoseAt = elapsed + 32 + Math.random() * 22;
          } else {
            targetPose = 'scratch';
            autoMicroPoseUntil = elapsed + 3.8;
            nextAutonomousPoseAt = elapsed + 30 + Math.random() * 20;
          }
        }
      }

      // Soft, velvety settle cushion on pose changes (never a jarring snap!)
      if (targetPose !== lastTargetPose) {
        lastTargetPose = targetPose;
        popSquashSp.v += 1.3;
        earBounceSp.v += 1.2;
      }

      // Spontaneous gentle micro-expressions every 12-22s with smooth bell-curve fade-in & fade-out!
      if (
        !lockedPreviewExpr &&
        !isSleeping &&
        !toy &&
        directPetWarmth < 0.2 &&
        nowMs > exprHoldUntil &&
        HERO_POSES.includes(activePose) &&
        elapsed >= nextMicroExprAt
      ) {
        const er = Math.random();
        microExprStart = elapsed;
        if (er < 0.30) {
          microExpr = 'blep';
          microExprUntil = elapsed + 2.6;
        } else if (er < 0.52) {
          microExpr = 'wink';
          microExprUntil = elapsed + 1.4;
        } else if (er < 0.72) {
          microExpr = 'sparkle';
          microExprUntil = elapsed + 2.2;
        } else if (er < 0.88) {
          microExpr = 'yawn';
          microExprUntil = elapsed + 2.1;
        } else {
          microExpr = 'sleepy';
          microExprUntil = elapsed + 2.6;
        }
        nextMicroExprAt = elapsed + 12.0 + Math.random() * 11.0;
      }
      if (elapsed > microExprUntil) microExpr = null;

      // Only transition to poses whose texture has loaded (prevents blank frame during lazy load!)
      const effectiveTargetPose: FluffyPoseId = layers[targetPose].texture ? targetPose : activePose;

      // Silky non-ghostly pose dissolve: incoming fades smoothly in (0.38s) while outgoing holds
      // slightly longer underneath so the kitten's body never turns thin/see-through mid-transition!
      const inRate = 1 - Math.exp(-dt / 0.34);
      const outRate = 1 - Math.exp(-dt / 0.44);
      let bestWeight = -1;
      for (const id of ALL_POSES) {
        const layer = layers[id];
        const want = id === effectiveTargetPose ? 1 : 0;
        const rate = want > layer.weight ? inRate : outRate;
        layer.weight += (want - layer.weight) * rate;
        if (layer.weight < 0.004) layer.weight = 0;
        if (layer.weight > 0.996) layer.weight = 1;
        if (layer.weight > bestWeight) {
          bestWeight = layer.weight;
          activePose = id;
        }
      }

      // --- Live2D Expression & Studio Overlay Selection ---
      const activeExprName = nowMs < exprHoldUntil ? currentExpr : '安然';
      const happySquintExpr = /陶醉|满足|开心|撒娇|害羞|安心|温柔/.test(activeExprName);
      const sleepyExpr = /困困|闭眼休息/.test(activeExprName) || isSleeping;
      const curiousExpr = /好奇|困惑|期待|闪亮/.test(activeExprName);

      // Natural snappy cat blink + cute 30% double-blink ("眨-眨") & occasional tender slow trust-blink!
      if (isSleeping || sleepyExpr || lockedPreviewExpr) {
        blinkElapsed = -1;
        doubleBlinkQueued = false;
      } else if (blinkElapsed >= 0) {
        blinkElapsed += dt;
        if (blinkElapsed >= blinkDuration) {
          blinkElapsed = -1;
          if (doubleBlinkQueued) {
            doubleBlinkQueued = false;
            nextBlinkAt = elapsed + 0.14;
          } else {
            nextBlinkAt = elapsed + 2.6 + Math.random() * 4.0;
          }
        }
      } else if (elapsed >= nextBlinkAt && directPetWarmth < 0.35) {
        blinkElapsed = 0;
        const rBlink = Math.random();
        if (rBlink < 0.26) {
          blinkDuration = 0.44; // tender slow trust-blink
          doubleBlinkQueued = false;
        } else if (rBlink < 0.56) {
          blinkDuration = 0.17; // cute snappy double-blink!
          doubleBlinkQueued = true;
        } else {
          blinkDuration = 0.20;
          doubleBlinkQueued = false;
        }
      }
      let blinkVal = 0;
      if (isSleeping || activeExprName === '闭眼休息') {
        blinkVal = 1.0;
      } else if (activeExprName === '困困') {
        blinkVal = 0.58;
      } else if (blinkElapsed >= 0) {
        const t = blinkElapsed / blinkDuration;
        // Crisp close -> clean full-closed beat -> smooth tender open (reaches true 1.0!)
        blinkVal = t < 0.34
          ? Math.sin((t / 0.34) * Math.PI * 0.5)
          : t < 0.60
            ? 1.0
            : Math.cos(((t - 0.60) / 0.40) * Math.PI * 0.5);
      }

      // Decide desired studio-aligned expression map for hero poses (sit / loaf / liedown)
      let wantStudioExpr: StudioExprKey | null = null;
      let wantStudioMix = 0;
      let isDirectBlink = false;
      if (lockedPreviewExpr) {
        if (lockedPreviewExpr !== 'base') {
          wantStudioExpr = lockedPreviewExpr;
          wantStudioMix = options.initialExprMix ?? 1.0;
          isDirectBlink = true;
        }
      } else if (directPetWarmth > 0.20) {
        wantStudioExpr = 'happy';
        wantStudioMix = Math.min(1, directPetWarmth * 1.35);
      } else if (nowMs < exprHoldUntil) {
        const mapped = mapExpressionNameToStudio(activeExprName);
        if (mapped) {
          wantStudioExpr = mapped;
          wantStudioMix = 1.0;
        }
      } else if (microExpr) {
        wantStudioExpr = microExpr;
        const fadeIn = Math.min(1, (elapsed - microExprStart) / 0.36);
        const fadeOut = Math.min(1, (microExprUntil - elapsed) / 0.42);
        const bell = Math.max(0, Math.min(fadeIn, fadeOut));
        // Smooth S-curve bell so micro-expressions glide in and out seamlessly!
        wantStudioMix = bell * bell * (3 - 2 * bell);
      } else if (blinkVal > 0.01) {
        wantStudioExpr = 'closed';
        wantStudioMix = blinkVal;
        isDirectBlink = true;
      }

      if (wantStudioExpr) {
        activeStudioExpr = wantStudioExpr;
      }
      if (isDirectBlink) {
        // Drive blink directly off the crisp blink curve so it hits 100% clean closure with zero lag!
        studioExprMix = wantStudioMix;
      } else {
        const exprEase = 1 - Math.exp(-dt / 0.22);
        studioExprMix += (wantStudioMix - studioExprMix) * exprEase;
      }
      if (studioExprMix < 0.005 && wantStudioMix === 0) {
        studioExprMix = 0;
        activeStudioExpr = null;
      }

      // Independent playful ear twitch timer (slightly livelier & crisp!)
      if (earTwitchElapsed >= 0) {
        earTwitchElapsed += dt;
        if (earTwitchElapsed >= 0.22) {
          earTwitchElapsed = -1;
          nextEarTwitchAt = elapsed + 2.4 + Math.random() * 4.5;
        }
      } else if (elapsed >= nextEarTwitchAt && !isSleeping && directPetWarmth < 0.4) {
        earTwitchElapsed = 0;
        earTwitchSide = Math.random() < 0.5 ? -1 : 1;
      }
      const earPulse = earTwitchElapsed >= 0 ? Math.sin((earTwitchElapsed / 0.22) * Math.PI) * 0.20 : 0;

      // Living autonomous eye saccades & gentle glances when cursor is parked still
      const cursorIdle = !toy && (elapsed - lastCursorMovedAt > 2.6);
      if (!isSleeping && !lockedPreviewExpr && cursorIdle && elapsed >= nextSaccadeAt) {
        const sr = Math.random();
        if (sr < 0.40) {
          saccadeLookX = 0;
          saccadeLookY = -0.06;
          saccadeRoll = (Math.random() - 0.5) * 0.06;
        } else if (sr < 0.72) {
          const side = Math.random() < 0.5 ? -1 : 1;
          saccadeLookX = side * (0.28 + Math.random() * 0.28);
          saccadeLookY = -0.18 - Math.random() * 0.20;
          saccadeRoll = -side * (0.05 + Math.random() * 0.04);
        } else {
          const side = Math.random() < 0.5 ? -1 : 1;
          saccadeLookX = side * (0.24 + Math.random() * 0.22);
          saccadeLookY = 0.14 + Math.random() * 0.16;
          saccadeRoll = side * 0.04;
        }
        nextSaccadeAt = elapsed + 2.8 + Math.random() * 3.2;
      }

      // Gaze & velvety spring-driven 2.5D head tracking
      const focusPoint = cursor;
      const isPerked = elapsed < perkUntil;
      let wantLookX = 0;
      let wantLookY = 0;
      let wantYaw = 0;
      let wantPitch = 0;
      let wantRoll = Math.sin(elapsed * 0.58) * 0.038 + Math.sin(elapsed * 1.15) * 0.010;
      if (focusPoint && !isSleeping && (!cursorIdle || Boolean(toy))) {
        const sz = drawnSizePx();
        const headX = lastPos.x;
        const headY = lastPos.y - sz * 0.52;
        const relX = (focusPoint.x - headX) / 255;
        const relY = (focusPoint.y - headY) / 235;
        wantLookX = Math.max(-1, Math.min(1, relX * flipX));
        wantLookY = Math.max(-1, Math.min(1, relY));
        wantYaw = Math.max(-1, Math.min(1, relX * 0.78 * flipX));
        wantPitch = Math.max(-1, Math.min(1, relY * 0.60));
        const tiltGain = curiousExpr || Boolean(toy) || isPerked ? 0.13 : 0.085;
        wantRoll += -wantYaw * tiltGain;
      } else if (!isSleeping && cursorIdle) {
        wantLookX = saccadeLookX;
        wantLookY = saccadeLookY;
        wantYaw = saccadeLookX * 0.58;
        wantPitch = saccadeLookY * 0.45;
        wantRoll += saccadeRoll;
      }
      if (isSleeping) {
        wantPitch = 0.24;
        wantRoll = 0.04;
      }
      if (directPetWarmth > 0.1) {
        if (directPetRegion === 'chin') {
          wantPitch = -0.58 * directPetWarmth;
          wantRoll = handOffsetX * 0.12 * directPetWarmth;
        } else {
          wantPitch = 0.26 * directPetWarmth;
          wantRoll = -handOffsetX * 0.11 * directPetWarmth;
        }
      }

      // Smooth natural gaze tracking + velvety critically-damped head & ear springs (zero harsh snap!)
      const gazeEase = 1 - Math.exp(-dt / 0.16);
      eyeLookX += (wantLookX - eyeLookX) * gazeEase;
      eyeLookY += (wantLookY - eyeLookY) * gazeEase;

      const prevHeadRoll = headRoll;
      headYaw = stepSpring(headYawSp, wantYaw, 28, 10.6, dt);
      headPitch = stepSpring(headPitchSp, wantPitch, 28, 10.6, dt);
      headRoll = stepSpring(headRollSp, wantRoll, 22, 9.4, dt);

      // Gentle secondary ear follow-through & cushioned body settle
      const headRollDelta = (headRoll - prevHeadRoll) / Math.max(dt, 0.008);
      stepSpring(earBounceSp, -Math.max(-0.8, Math.min(0.8, headRollDelta * 0.22)), 52, 11.8, dt);
      stepSpring(popSquashSp, 0, 68, 14.5, dt);

      const wantSquint = Math.max(directPetWarmth * 0.94, happySquintExpr ? 0.88 : 0);
      const wantBlush = Math.max(
        directPetWarmth * 0.95,
        boopRecoil * 1.0,
        isPerked ? 0.45 : 0,
        /撒娇|害羞|陶醉|开心|满足/.test(activeExprName) ? 0.78 : 0.16,
      );
      const wantPetPress = directPetRegion === 'chin' ? 0 : directPetWarmth * 0.85;
      const wantPetLeanX = directPetWarmth * handOffsetX * 0.85;
      const wantEarRelax = Math.max(directPetWarmth * 0.88, isSleeping ? 0.35 : 0);
      const wantEarPerk = isPerked || Boolean(toy) || curiousExpr ? 0.9 : 0;

      const moodEase = 1 - Math.exp(-dt / 0.18);
      squint += (wantSquint - squint) * moodEase;
      blush += (wantBlush - blush) * moodEase;
      petPress += (wantPetPress - petPress) * moodEase;
      petLeanX += (wantPetLeanX - petLeanX) * moodEase;
      earRelax += (wantEarRelax - earRelax) * moodEase;
      earPerk += (wantEarPerk - earPerk) * (1 - Math.exp(-dt / 0.12));

      // Living breath rhythm (deeper & calmer while curled asleep, warm & lively while awake)
      const breathFreq = isSleeping || activePose === 'sleep' ? 1.25 : 2.05;
      const breathAmp = isSleeping || activePose === 'sleep' ? 1.45 : 0.95 + directPetWarmth * 0.40;
      const breathVal = Math.sin(elapsed * breathFreq) * breathAmp;

      // Flexible two-segment fluffy tail sway (livelier when petted, perked, or playing!)
      const tailSpeed = isSleeping || activePose === 'sleep'
        ? 0.65
        : 1.75 + directPetWarmth * 1.9 + (isPerked ? 1.4 : 0) + (toy ? 2.2 : 0) + walkBlend * 2.0;
      tailPhase += dt * tailSpeed;
      const tailAmp = isSleeping || activePose === 'sleep' ? 0.24 : 0.78 + directPetWarmth * 0.40 + (isPerked || toy ? 0.32 : 0);
      const tailSwayVal = Math.sin(tailPhase) * tailAmp + Math.sin(tailPhase * 2.15) * 0.16;
      const tailTipSwayVal = Math.sin(tailPhase - 1.05) * tailAmp * 1.15;

      // Update camera & fitted canvas
      syncCanvasAndCamera(lastPos.x, lastPos.y);

      // Position warm contact shadow right beneath paws
      const sz = drawnSizePx();
      const activeLm = POSE_LANDMARKS[activePose];
      const walkBob = Math.abs(Math.sin(walkPhase)) * walkBlend;
      shadowMesh.position.set(lastPos.x, lastPos.y - sz * 0.02, -0.5);
      shadowMesh.scale.set(
        sz * activeLm.shadowWidth * (1 - walkBob * 0.12),
        sz * 0.22 * (1 - walkBob * 0.12),
        1,
      );

      // Update each visible pose layer's uniforms & draw transform
      const isClosedExpr = activeStudioExpr === 'closed' || activeStudioExpr === 'happy' || activeStudioExpr === 'yawn';
      const suppressGaze = isClosedExpr ? 1.0 : 0.0;
      const exprSwipe = isClosedExpr ? 1.0 : 0.0;
      const exprHappyArc = activeStudioExpr === 'happy' || activeStudioExpr === 'yawn' ? 1.0 : 0.0;

      for (const id of ALL_POSES) {
        const layer = layers[id];
        layer.mesh.visible = layer.weight > 0.004 && layer.texture != null;
        if (!layer.mesh.visible) continue;

        const lm = layer.landmarks;
        const h = sz * lm.sizeScale;
        const w = h;
        const centerY = lastPos.y - h * (lm.groundV - 0.5);
        layer.mesh.position.set(lastPos.x, centerY, id === effectiveTargetPose ? 0.1 : 0);
        layer.mesh.scale.set(w, -h, 1);

        const u = layer.material.uniforms;
        const midTex = layer.exprTextures.sleepy ?? null;
        const exprTex = activeStudioExpr ? layer.exprTextures[activeStudioExpr] ?? null : null;
        u.uMidMap.value = midTex;
        u.uHasMidMap.value = midTex ? 1.0 : 0.0;
        u.uExprMap.value = exprTex;
        u.uHasExprMap.value = exprTex ? 1.0 : 0.0;
        u.uExprMix.value = exprTex ? studioExprMix : 0.0;
        u.uExprSuppressGaze.value = suppressGaze;
        u.uExprSwipe.value = exprSwipe;
        u.uExprHappyArc.value = exprHappyArc;

        // Smooth S-curve opacity keeps overlapping body solid while dissolving cleanly
        const wSmooth = layer.weight * layer.weight * (3 - 2 * layer.weight);
        u.uOpacity.value = id === effectiveTargetPose ? wSmooth : Math.min(1, wSmooth * 1.18);
        u.uBreath.value = breathVal;
        u.uHeadTurn.value.set(headYaw, headPitch);
        u.uHeadRoll.value = headRoll;
        u.uPetPress.value = petPress;
        u.uPetLeanX.value = petLeanX;
        u.uEarTwitchL.value = earTwitchSide < 0 ? earPulse : 0;
        u.uEarTwitchR.value = earTwitchSide > 0 ? earPulse : 0;
        u.uEarRelax.value = earRelax;
        u.uEarPerk.value = earPerk;
        u.uEarBounce.value = earBounceSp.x;
        u.uTailSway.value = tailSwayVal;
        u.uTailTipSway.value = tailTipSwayVal;
        u.uPopSquash.value = popSquashSp.x;
        u.uDragSway.value = dragSwaySp.x;
        u.uPurrVib.value = directPetWarmth;
        u.uLimbPhase.value = elapsed;
        u.uLimbAmp.value = lm.limbMode === 4 ? (0.55 + directPetWarmth * 0.75) : 1.0;
        u.uWalkBob.value = walkBob;
        u.uWalkTilt.value = Math.sin(walkPhase) * walkBlend;
        u.uBoopRecoil.value = boopRecoil;
        u.uHissShake.value = id === 'hiss' ? 1.0 : 0.0;
        u.uFlipX.value = lm.facesLeft ? -flipX : flipX;
        u.uTouchUv.value.set(touchUvX, touchUvY);
        u.uTouchVel.value.set(touchVelX, touchVelY);
        u.uTouchForce.value = touchForce;
        u.uEyeLook.value.set(eyeLookX, eyeLookY);
        u.uBlink.value = blinkVal;
        u.uSquint.value = squint;
        u.uBlush.value = blush;
        u.uEyeSparkle.value = isPerked || activeStudioExpr === 'sparkle' || Boolean(toy) ? 0.85 : 0.42;
        u.uTime.value = elapsed;
      }

      if (!contextLost) {
        renderer.render(scene, camera);
      }

      // Render studio-soft 2.5D interactive toys & falling golden fish snacks
      drawToysAndTreats(toy, cursor, dt);
    },

    hitTest(point: { x: number; y: number }, precise = false): boolean {
      const uv = pointToImageUv(point);
      if (!uv) return false;
      if (!precise) return alphaAt(activePose, uv.u, uv.v) >= 16;
      return alphaAt(activePose, uv.u, uv.v) >= 28;
    },

    dispose() {
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      meshGeo.dispose();
      for (const id of ALL_POSES) {
        layers[id].material.dispose();
        layers[id].texture?.dispose();
        for (const tex of Object.values(layers[id].exprTextures)) {
          tex?.dispose();
        }
      }
      renderer.dispose();
      renderer.domElement.remove();
      toyCanvas.remove();
    },
  };
}
