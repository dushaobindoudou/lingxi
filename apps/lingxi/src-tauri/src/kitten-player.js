// Runs inside the isolated local model page. The host sends sampled joint
// channels, never code.
// - Walking uses math.js's native Rig (3-bone hind CCD IK, planted-toe rollOff).
// - Smooth spring-damped turning with head-leads-spine & pivot stepping.
// - Anatomical, unhurried 3-stage sit <-> stand transitions (ease-in-ease-out, zero jerk).
// - Complete handcrafted 3D action library covering all 61 actions.
// - Native 3D CatToyGame when wand enters close interactive range.
import { TIDY, blend } from './play.js?v=21';
import {
  GAIT, LEGS, NEUTRAL, Rig,
  add, apply, applyDir, axisQuat, compose, cross, dot, mul, norm, scale, sub,
} from './math.js?v=21';

const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = u => {
  const v = clamp(u);
  return v * v * (3 - 2 * v);
};
const span = (u, a, b) => smooth((u - a) / Math.max(1e-5, b - a));
const envelope = (u, a = 0.16, b = 0.84) => smooth(u / a) * (1 - smooth((u - b) / (1 - b)));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const lerp = (a, b, u) => a + (b - a) * u;
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const FOV = (28 * Math.PI) / 180;
const TAN_HALF_FOV = Math.tan(FOV / 2);
const FRAME_PAD = 1.16;

const ROLL_FRONT = { angle: 0.48, start: 0.39, back: 0.40 };
const ROLL_HIND = { angle: 0.29, start: 0.43, back: 0.35 };
const CROUCH = 0.018;

// Fast specialized pose clone (avoids per-frame structuredClone GC churn).
function clonePose(p) {
  return {
    y: p.y,
    z: p.z,
    pitch: p.pitch,
    loaf: p.loaf || 0,
    roll: p.roll || 0,
    yaw: p.yaw || 0,
    pivot: [p.pivot[0], p.pivot[1], p.pivot[2]],
    spine: [p.spine[0], p.spine[1], p.spine[2], p.spine[3]],
    bend: [p.bend[0], p.bend[1], p.bend[2], p.bend[3]],
    head: p.head,
    neck: p.neck,
    crane: p.crane || 0,
    legs: p.legs.map(l => ({
      g: [l.g[0], l.g[1], l.g[2]],
      a: [l.a[0], l.a[1], l.a[2]],
      air: l.air,
      foot: l.foot,
      toe: l.toe,
      sc: l.sc,
      sq: l.sq,
    })),
    tail: p.tail.map(t => [t[0], t[1], t[2] || 0]),
  };
}

function blendLeg(a, b, u) {
  return {
    g: [lerp(a.g[0], b.g[0], u), lerp(a.g[1], b.g[1], u), lerp(a.g[2], b.g[2], u)],
    a: [lerp(a.a[0], b.a[0], u), lerp(a.a[1], b.a[1], u), lerp(a.a[2], b.a[2], u)],
    air: lerp(a.air, b.air, u),
    foot: lerp(a.foot, b.foot, u),
    toe: lerp(a.toe, b.toe, u),
    sc: lerp(a.sc, b.sc, u),
    sq: lerp(a.sq, b.sq, u),
  };
}

// Synchronized, anatomically coherent sit <-> stand transition:
// Keeps torso, hips, and all 4 paws on one unified S-curve (matching main.js's lift blend)
// so legs never hyper-extend or clip through the floor/chest, while head leads slightly
// and tail trails naturally.
function blendSitStand(restPose, standPose, u, rising) {
  if (u <= 0.0005) return clonePose(restPose);
  if (u >= 0.9995) return clonePose(standPose);

  const bodyU = smooth(u);
  const headU = rising ? span(u, 0.00, 0.86) : 1 - span(1 - u, 0.08, 0.94);
  const tailU = rising ? span(u, 0.14, 1.00) : 1 - span(1 - u, 0.22, 1.00);

  const out = blend(clonePose(restPose), standPose, bodyU);
  out.head = lerp(restPose.head, standPose.head, headU);
  out.crane = lerp(restPose.crane || 0, standPose.crane || 0, headU);
  out.tail = restPose.tail.map((t, k) => [
    lerp(t[0], standPose.tail[k][0], tailU),
    lerp(t[1], standPose.tail[k][1], tailU),
    lerp(t[2] || 0, standPose.tail[k][2] || 0, tailU),
  ]);

  // Subtle organic weight shift during rise/settle without lifting planted paws off floor.
  const midArc = Math.sin(Math.PI * bodyU);
  if (rising) {
    out.z += 0.010 * midArc;
    out.pitch += 0.025 * midArc;
  } else {
    out.z -= 0.008 * midArc;
    out.y -= 0.006 * midArc;
  }
  return out;
}

// Cozy grounded belly-expose posture: compact curled torso resting on the floor with soft tucked bunny paws.
function makeBellyPose() {
  const p = clonePose(TIDY.crouch);
  p.y = -0.34;
  p.z = 0.0;
  p.pitch = -0.04;
  p.loaf = 0.65;
  p.crane = 0.025;
  p.spine = [0.10, 0.14, 0.12, 0.06];
  p.bend = [0.12, 0.18, 0.14, 0.06];
  p.head = -0.26;
  p.legs[0] = { ...p.legs[0], air: 1, a: [0.038, -0.065, 0.15], foot: -0.95, toe: -0.95, sc: 0.10 };
  p.legs[1] = { ...p.legs[1], air: 1, a: [-0.032, -0.085, 0.13], foot: -0.92, toe: -0.90, sc: 0.12 };
  p.legs[2] = { ...p.legs[2], air: 1, a: [-0.028, -0.045, 0.09], foot: -0.90, toe: -0.85, sc: 0.0 };
  p.legs[3] = { ...p.legs[3], air: 1, a: [0.028, -0.045, 0.10], foot: -0.90, toe: -0.85, sc: 0.0 };
  p.tail = [[-1.35, 0.42, 0.28], [-0.12, 0.52, 0.18], [0.28, 0.48, 0.10]];
  return p;
}
const BELLY_POSE = makeBellyPose();

function makePlayBowPose() {
  const p = clonePose(TIDY.stand);
  p.y = -0.075;
  p.pitch = 0.28;
  p.spine = [-0.06, 0.12, 0.22, 0.20];
  p.head = -0.34;
  p.legs[0] = { ...p.legs[0], g: [0.02, 0, 0.14], foot: 0.65, sc: -0.22 };
  p.legs[1] = { ...p.legs[1], g: [-0.02, 0, 0.14], foot: 0.65, sc: -0.22 };
  p.tail = [[-0.65, 0, 0], [-0.15, 0, 0], [0.18, 0, 0]];
  return p;
}
const BOW_POSE = makePlayBowPose();

function makeStretchFrontPose() {
  const p = clonePose(TIDY.stand);
  p.y = -0.095;
  p.z = 0.05;
  p.pitch = 0.34;
  p.spine = [-0.14, 0.08, 0.26, 0.26];
  p.head = -0.40;
  p.legs[0] = { ...p.legs[0], g: [0.015, 0, 0.20], foot: 0.85, toe: 0.15, sc: -0.28 };
  p.legs[1] = { ...p.legs[1], g: [-0.015, 0, 0.20], foot: 0.85, toe: 0.15, sc: -0.28 };
  p.legs[2] = { ...p.legs[2], g: [0, 0, -0.04] };
  p.legs[3] = { ...p.legs[3], g: [0, 0, -0.04] };
  p.tail = [[-0.88, 0, 0], [-0.28, 0, 0], [0.32, 0, 0]];
  return p;
}
const STRETCH_FRONT_POSE = makeStretchFrontPose();

// Anatomically floor-grounded cat loaf calibrated directly to kitten-v2's native kittenPose(TIDY.crouch):
// chest & haunches rest solidly on the floor (y = -0.365), front paws tucked neatly under chest,
// hind thighs folded flush, and tail wrapped cozily around the side.
function makeLoafPose() {
  const p = clonePose(TIDY.crouch);
  p.y = -0.365;
  p.z = 0;
  p.pitch = -0.015;
  p.loaf = 1.0;
  p.crane = 0.032;
  p.spine = [0.06, 0.045, 0.04, 0.10];
  p.head = -0.38;
  p.legs[0] = { ...p.legs[0], g: [0.013, -0.010, 0.245], foot: 0.82, toe: 0.12, sc: 0.25 };
  p.legs[1] = { ...p.legs[1], g: [-0.013, -0.010, 0.245], foot: 0.82, toe: 0.12, sc: 0.25 };
  p.legs[2] = { ...p.legs[2], g: [-0.012, -0.093, 0.132], foot: 1.0, toe: 0.0, sc: 0 };
  p.legs[3] = { ...p.legs[3], g: [0.012, -0.093, 0.132], foot: 1.0, toe: 0.0, sc: 0 };
  p.tail = [[-1.84, -0.45, 0], [-0.37, -1.05, 0], [0.32, -1.02, 0]];
  return p;
}
const LOAF_POSE = makeLoafPose();

function footPath(u, isFront, stride, duty, lift) {
  if (u < duty) {
    return { z: stride * (0.5 - u / duty), y: 0, curl: 0 };
  }
  const s = (u - duty) / (1 - duty);
  const travel = smooth(s) - ((1 - duty) / duty) * s * (1 - s) * (1 - 2 * s);
  const sLift = Math.pow(s, isFront ? 0.76 : 0.88);
  return {
    z: stride * (travel - 0.5),
    y: lift * (isFront ? 1 : 0.86) * Math.pow(Math.sin(Math.PI * sLift), 1.4),
    curl: Math.sin(Math.PI * Math.pow(s, 0.75)),
  };
}

function rollOff(u, duty, cfg) {
  if (u >= duty) return cfg.angle * (1 - smooth(Math.min(1, (u - duty) / (1 - duty) / cfg.back)));
  return u > cfg.start ? cfg.angle * smooth((u - cfg.start) / (duty - cfg.start)) : 0;
}

function scapulaLift(u, duty) {
  if (u < duty) return 0.015 * Math.pow(Math.sin(Math.PI * (u / duty)), 0.8);
  const s = (u - duty) / (1 - duty);
  return -0.005 * Math.sin(Math.PI * s);
}

function rotAbout(p, axis, angle) {
  const m = compose([0, 0, 0], axisQuat(axis, angle), [1, 1, 1]);
  const q = applyDir(m, p);
  m[12] = p[0] - q[0];
  m[13] = p[1] - q[1];
  m[14] = p[2] - q[2];
  return m;
}

function fromTo(a, b) {
  const axis = cross(a, b);
  const s = Math.hypot(...axis);
  const c = dot(a, b);
  if (s < 1e-6) {
    if (c < -0.999) {
      const ortho = Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
      return [norm(cross(a, ortho)), Math.PI];
    }
    return null;
  }
  return [scale(axis, 1 / s), Math.atan2(s, c)];
}

function matToQuat(m, off) {
  const m00 = m[off], m10 = m[off + 1], m20 = m[off + 2];
  const m01 = m[off + 4], m11 = m[off + 5], m21 = m[off + 6];
  const m02 = m[off + 8], m12 = m[off + 9], m22 = m[off + 10];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

function blendRigidMatrices(a, b, u, out) {
  const n = a.length / 16;
  for (let k = 0; k < n; k++) {
    const off = k * 16;
    const qa = matToQuat(a, off);
    const qb = matToQuat(b, off);
    const sign = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1;
    let qx = qa[0] + (qb[0] * sign - qa[0]) * u;
    let qy = qa[1] + (qb[1] * sign - qa[1]) * u;
    let qz = qa[2] + (qb[2] * sign - qa[2]) * u;
    let qw = qa[3] + (qb[3] * sign - qa[3]) * u;
    const ql = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= ql; qy /= ql; qz /= ql; qw /= ql;
    const tx = a[off + 12] + (b[off + 12] - a[off + 12]) * u;
    const ty = a[off + 13] + (b[off + 13] - a[off + 13]) * u;
    const tz = a[off + 14] + (b[off + 14] - a[off + 14]) * u;
    out[off] = 1 - 2 * (qy * qy + qz * qz);
    out[off + 1] = 2 * (qx * qy + qz * qw);
    out[off + 2] = 2 * (qx * qz - qy * qw);
    out[off + 3] = 0;
    out[off + 4] = 2 * (qx * qy - qz * qw);
    out[off + 5] = 1 - 2 * (qx * qx + qz * qz);
    out[off + 6] = 2 * (qy * qz + qx * qw);
    out[off + 7] = 0;
    out[off + 8] = 2 * (qx * qz + qy * qw);
    out[off + 9] = 2 * (qy * qz - qx * qw);
    out[off + 10] = 1 - 2 * (qx * qx + qy * qy);
    out[off + 11] = 0;
    out[off + 12] = tx;
    out[off + 13] = ty;
    out[off + 14] = tz;
    out[off + 15] = 1;
  }
  return out;
}

// Left-multiply every 4x4 column-major joint matrix in `arr` by Y-rotation around `pivot`.
// Rotates the cat itself in world space while keeping the studio camera and lighting fixed!
function rotateMatricesY(arr, yaw, pivot) {
  if (!arr || Math.abs(yaw) < 1e-6) return;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const px = pivot[0];
  const pz = pivot[2];
  for (let off = 0; off < arr.length; off += 16) {
    for (let col = 0; col < 3; col++) {
      const i = off + col * 4;
      const x = arr[i];
      const z = arr[i + 2];
      arr[i] = c * x + s * z;
      arr[i + 2] = -s * x + c * z;
    }
    const rx = arr[off + 12] - px;
    const rz = arr[off + 14] - pz;
    arr[off + 12] = px + c * rx + s * rz;
    arr[off + 14] = pz - s * rx + c * rz;
  }
}

function inverseRotateRayY(ray, yaw, pivot) {
  if (!ray || Math.abs(yaw) < 1e-6) return ray;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const px = pivot[0];
  const pz = pivot[2];
  const rx = ray.origin[0] - px;
  const rz = ray.origin[2] - pz;
  const origin = [px + c * rx - s * rz, ray.origin[1], pz + s * rx + c * rz];
  const dir = [c * ray.dir[0] - s * ray.dir[2], ray.dir[1], s * ray.dir[0] + c * ray.dir[2]];
  const forward = ray.forward
    ? [c * ray.forward[0] - s * ray.forward[2], ray.forward[1], s * ray.forward[0] + c * ray.forward[2]]
    : undefined;
  return { origin, dir, forward };
}

const STAND_ACTIONS = new Set([
  'stand-alert', 'spin', 'stretch-front', 'stretch-back', 'bow', 'play-bow',
  'stalk-crouch', 'pounce', 'hop-catch', 'toy-swat', 'paw-reach', 'hiss',
  'startle', 'shake-fur', 'tail-greeting', 'tail-alert', 'potty-pee', 'pet-back', 'sniff-floor',
]);
const STRIKE_ACTIONS = new Set(['toy-swat', 'pounce', 'hop-catch', 'paw-reach', 'stalk-crouch']);

export function drive(cat) {
  const pet = cat.pet;
  const solve = pet.body.evaluate.bind(pet.body);
  const base = { ...cat.cam };
  const isKitten = Boolean(pet.info.kitten);

  // Neutralize initial off-axis watch bias so world-space bodyYaw controls facing cleanly.
  if (isKitten && typeof pet.watch === 'number') {
    pet.watch = 0;
  }

  const walkRig = new Rig(pet.info);
  const walkBlendOut = new Float32Array(pet.info.joints.length * 16);
  const rotPivot = [0, 0, isKitten ? 0.04 : 0.0];

  // Calibrated stride & lift on the intact anatomical skeleton (no post-IK spine telescoping!).
  const baseStride = isKitten ? 0.42 : GAIT.stride;
  const baseLift = isKitten ? 0.064 : GAIT.lift;

  // Constant studio camera distance & pitch across sit/stand/walk:
  // eliminates jarring zoom-in/zoom-out pumping and keeps paws glued to the same floor pixel.
  const fixedCamDist = isKitten ? 2.46 * FRAME_PAD : (base.dist + 0.22) * FRAME_PAD;
  const fixedCamPitch = isKitten ? 0.14 : Math.max(0.12, base.pitch);
  const fixedPanY = isKitten ? 0.08 : 0.05;
  const fixedPanZ = isKitten ? 0.00 : -0.04;
  cat.cam.yaw = 0;
  cat.cam.pitch = fixedCamPitch;
  cat.cam.dist = fixedCamDist;
  cat.cam.pan = [0, fixedPanY, fixedPanZ];

  const smoothOffsets = Object.create(null);

  let input = {};
  let gaitCycles = 0;
  let lastTravel = null;
  let lastTravelX = null;
  let lastTravelY = null;
  let lastOdometer = null;

  // Critically damped S-curve stance (0 = seated/resting, 1 = standing):
  // Responsive rise (~0.40s) and soft cozy sit-down (~0.68s).
  let stance = 0;
  let stanceVel = 0;
  let stanceRising = true;
  let walkMixVal = 0;

  let runBlend = 0;
  let turnBend = 0;
  // World-space body rotation (0 = facing viewer/+Z, +PI/2 = screen right/+X, -PI/2 = screen left/-X).
  let bodyYaw = -0.38;
  let yawVel = 0;
  let dragged = 0;
  let swatSide = 0;
  let lastActionKey = '';
  let open = 0;
  let actLidOverride = 0;
  let camMoving = false;
  let rearSide = 1;
  let kinTailBases = null;
  let kinTailPts = null;

  // Native 3D toy mode tracking
  let toyModeActive = false;
  let lastToyX = 0.5;
  let lastToyY = 0.68;
  let toySwipeAccum = 0;
  let lastToyTapSeq = 0;
  let toyCanvasReady = false;

  cat.meows.update = () => open;

  // Leg phase coupling: smoothly morphs from 4-beat walk -> energetic feline rotary gallop/bound as `run` -> 1!
  // LEGS order in math.js: [0: FL, 1: FR, 2: HR, 3: HL]
  const RUN_PHASES = [0.00, 0.14, 0.50, 0.64];
  function legPhaseFor(i, run) {
    const walkP = LEGS[i].phase;
    const runP = RUN_PHASES[i];
    // Shortest modular phase interpolation on [0, 1)
    let diff = runP - walkP;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    return (((walkP + diff * run) % 1) + 1) % 1;
  }

  function solveWalkRig(cycle, stride, duty, lift, run, turn, face, offsets, walkAmp = 1) {
    const amp = clamp(walkAmp);
    const all = new Map();
    const push = (name, list) => all.set(name, [...(all.get(name) ?? []), ...list]);
    const ph = cycle * Math.PI * 2;
    const w = Math.sin(ph);

    const pFL = legPhaseFor(0, run);
    const pFR = legPhaseFor(1, run);
    const support = [
      scapulaLift((((cycle - pFL) % 1) + 1) % 1, duty),
      scapulaLift((((cycle - pFR) % 1) + 1) % 1, duty),
    ];
    const shoulderRoll = amp * (support[0] - support[1]);
    const shoulderRise = amp * (support[0] + support[1] - 0.014);
    const frontStep = 2 * (ph - pFL * Math.PI * 2);

    if (NEUTRAL.headYaw) {
      push('Spine_4', [[[0, 1, 0], NEUTRAL.headYaw * 0.55]]);
      push('Head_0', [[[0, 1, 0], NEUTRAL.headYaw * 0.45]]);
    }
    if (NEUTRAL.tail) push('bone_48', [[[0, 0, 1], NEUTRAL.tail]]);

    // Feline gallop/bound spine wave: gathers legs under belly then extends full-out!
    const boundWave = Math.sin(ph - 0.35);
    const bobScale = isKitten ? 0.86 : 1.0;
    const swayX = amp * bobScale * (isKitten ? 0.010 : 0.013) * Math.sin(ph - 0.55) * (1 - 0.35 * run);
    const hipRoll = amp * bobScale * 0.034 * Math.sin(ph - 0.25) * (1 - 0.3 * run) - turn * 0.14;
    const chestRoll = shoulderRoll * 1.75 - hipRoll * 0.45;
    const spinePitch1 = amp * bobScale * (0.016 * Math.sin(2 * ph - 0.6) * (1 - 0.5 * run) + 0.135 * run * boundWave);
    const spinePitch2 = amp * bobScale * (0.115 * run * Math.sin(ph - 0.65));
    const spinePitch3 = amp * (0.058 + 0.045 * run - 0.085 * run * boundWave) - shoulderRise * 1.25 - spinePitch1 * 0.45;

    push('Spine_0', [[[0, 0, 1], hipRoll], [[1, 0, 0], amp * -0.09 * run * boundWave]]);
    push('Spine_1', [[[0, 1, 0], amp * 0.038 * w * (1 - 0.4 * run) + turn * 0.20], [[1, 0, 0], spinePitch1]]);
    push('Spine_2', [[[0, 1, 0], turn * 0.26], [[1, 0, 0], spinePitch2]]);
    push('Spine_3', [[[0, 1, 0], amp * -0.050 * w * (1 - 0.4 * run) + turn * 0.28], [[0, 0, 1], chestRoll], [[1, 0, 0], spinePitch3]]);

    const netRoll = hipRoll + chestRoll;
    const netPitch = spinePitch1 + spinePitch2 + spinePitch3;
    const headPitch = amp * (-0.014 * Math.cos(frontStep - 0.72) - 0.05 * run) + (isKitten ? -0.07 : 0);
    push('Spine_4', [
      [[0, 1, 0], amp * 0.016 * w + turn * 0.34],
      [[0, 0, 1], -netRoll * 0.55],
      [[1, 0, 0], -netPitch * 0.55 + shoulderRise * 0.6],
    ]);
    push('Head_0', [
      [[0, 1, 0], turn * 0.42],
      [[0, 0, 1], -netRoll * 0.45 + (face.symbol === 'question' ? 0.14 : 0)],
      [[1, 0, 0], -netPitch * 0.45 - shoulderRise * 0.6 + headPitch],
    ]);

    pet.ears.forEach((ear, i) => {
      const runFlatten = run * 0.20 * (i ? 1 : -1);
      const angle = (offsets[i ? 'earR.rotation.z' : 'earL.rotation.z'] || 0)
        + ({ forward: 0.09, airplane: 0.42, back: 0.55 }[face.ear] || 0) * (i ? 1 : -1)
        + runFlatten;
      if (Math.abs(angle) > 1e-4) push(ear.bones[0], [[[0, 0, 1], angle]]);
    });

    // Tail streams back dynamically for balance during a run!
    const liftRoot = (-0.42 + 0.34 * run) * (0.4 + 0.6 * amp);
    const tipPitch = (0.14 - 0.08 * run) * (0.4 + 0.6 * amp);
    push('bone_48', [
      [[0, 0, 1], amp * 0.075 * Math.sin(ph - 0.20)],
      [[0, 1, 0], amp * 0.065 * Math.sin(ph - 0.25) - turn * 0.38],
      [[1, 0, 0], liftRoot + amp * (0.020 * Math.sin(2 * ph - 0.5) + 0.12 * run * Math.sin(ph - 0.9))],
    ]);
    push('Tail_0', [
      [[0, 0, 1], amp * 0.095 * Math.sin(ph - 1.10)],
      [[0, 1, 0], amp * 0.085 * Math.sin(ph - 1.15) - turn * 0.32],
      [[1, 0, 0], -0.05 * amp + amp * (0.018 * Math.sin(2 * ph - 1.25) + 0.10 * run * Math.sin(ph - 1.5))],
    ]);
    push('bone_50', [
      [[0, 0, 1], amp * 0.125 * Math.sin(ph - 2.00)],
      [[0, 1, 0], amp * 0.115 * Math.sin(ph - 2.05) - turn * 0.24],
      [[1, 0, 0], tipPitch + amp * 0.024 * Math.sin(2 * ph - 1.85)],
    ]);

    const loadPhase = 2 * ph - 0.6;
    // Clear vertical suspension bound when running (cat pushes off and floats mid-stride!)
    const runFlight = run * (0.028 + 0.036 * Math.sin(ph - 1.1));
    const hipHeight = amp * bobScale * (-0.016 * Math.cos(loadPhase) * (1 - 0.5 * run) + runFlight);
    walkRig.solve(all, hipHeight + shoulderRise * 0.5 - amp * (CROUCH + 0.010 + 0.018 * run), null, swayX);

    if (amp > 1e-4) {
      const midHeight = amp * bobScale * ((0.008 - 0.012 * Math.cos(loadPhase - 1.95)) * (1 - 0.5 * run) + run * 0.030 * Math.sin(ph - 0.6));
      const shoulderHeight = amp * bobScale * (-0.026 * Math.cos(loadPhase - 2.90) * (1 - 0.5 * run) + run * 0.040 * Math.sin(ph + 0.3));
      walkRig.slide('Spine_1', 0, (midHeight - hipHeight) * 0.5);
      walkRig.slide('Spine_2', 0, (midHeight - hipHeight) * 0.5);
      walkRig.slide('Spine_3', 0, shoulderHeight - midHeight);
      const headHeight = amp * bobScale * (0.018 * Math.cos(frontStep - 4.95) + 0.004 * Math.cos(2 * frontStep + 0.35));
      const headFwd = amp * (0.036 + 0.024 * run + 0.0055 * Math.cos(frontStep - 1.82) + 0.0028 * Math.cos(2 * frontStep + 2.58));
      walkRig.slide('Spine_4', headFwd, -amp * 0.018 + headHeight - shoulderHeight - shoulderRise * 0.5);
    }

    const inward = isKitten ? [-0.011, 0.011, 0.009, -0.009] : [-0.018, 0.018, 0.015, -0.015];
    LEGS.forEach((leg, i) => {
      const rest = walkRig.restPaw.get(leg.end);
      const other = walkRig.restPaw.get(leg.pair);
      const phase = legPhaseFor(i, run);
      const u = (((cycle - phase) % 1) + 1) % 1;
      const f = footPath(u, !!leg.glide, stride, duty, lift);
      const roll = rollOff(u, duty, leg.glide ? ROLL_FRONT : ROLL_HIND) * amp;
      const baseX = rest[0] + ((NEUTRAL.paw ? NEUTRAL.paw[i] : rest[0]) - rest[0]) + amp * inward[i];
      const goal = [baseX, rest[1] + f.y * amp, (rest[2] + other[2]) / 2 + f.z * amp];
      if (!leg.glide) goal[1] += amp * 0.008 * smooth(clamp(f.z / (stride * 0.5), 0, 1));
      if (roll > 1e-4) {
        const tip = walkRig.restTip.get(leg.end);
        const ry = rest[1] - tip[1];
        const rz = rest[2] - tip[2];
        goal[1] += ry * Math.cos(roll) - rz * Math.sin(roll) - ry;
        goal[2] += rz * Math.cos(roll) + ry * Math.sin(roll) - rz;
      }
      if (leg.glide) {
        const [back, down] = walkRig.level.get(leg.end);
        walkRig.slide(leg.root, leg.glide * (goal[2] - rest[2]) + back, down + amp * scapulaLift(u, duty));
      }
      const curl = amp * (0.72 + 0.25 * run) * f.curl + roll;
      walkRig.reach(leg, goal, curl);
      walkRig.aside(leg, goal[0]);
      walkRig.reach(leg, goal, curl);
      if (roll > 1e-4) walkRig.bend(leg.tip, -roll);
    });

    walkRig.info.joints.forEach((node, k) => {
      walkRig.matrices.set(
        mul(walkRig.align, mul(walkRig.world[node], mul(walkRig.ibm[k], walkRig.alignInv))),
        k * 16,
      );
    });
    return walkRig.matrices;
  }

  pet.body.evaluate = (pose, options = {}) => {
    const v = name => smoothOffsets[name] || 0;
    const face = input.face || {};
    const act = input.action || null;
    const actId = act?.id || '';
    const actU = Number.isFinite(act?.progress) ? clamp(act.progress) : 0;
    const actEnv = actId ? envelope(actU, 0.16, 0.84) : 0;

    const sit = v('pose.sit');
    const curl = v('pose.curl');
    const stretch = v('pose.stretch');
    const tuck = v('pose.tuck');
    const rawRoll = v('root.rotation.z');

    // WalkMix only engages AFTER the cat has finished rising onto all 4 feet (stance >= 0.82).
    const walkMix = walkMixVal;
    const clipFade = 1 - walkMix;

    const isBellyAct = actId === 'belly-up' || actId === 'roll-left' || actId === 'roll-right';
    const bellyU = Math.max(smooth(clamp(Math.abs(rawRoll) / 1.8)), isBellyAct ? actEnv : 0) * clipFade;
    const bellySign = actId === 'roll-left' ? -1 : rawRoll < 0 ? -1 : 1;

    const isLoafAct = actId === 'loaf' || actId === 'curled-sleep' || actId === 'side-nap' || actId === 'purr-settle';
    const loafU = Math.max(v('pose.loaf'), isLoafAct ? actEnv : 0) * clipFade * (1 - bellyU);

    // Anatomical 3-stage sit <-> stand blend (zero sudden snapping!)
    const standFactor = clamp(Math.max(stance, dragged * 0.85)) * (1 - bellyU) * (1 - loafU * 0.9);
    let p = blendSitStand(pose, TIDY.stand, standFactor, stanceRising);

    // Base pose channel blends
    if (sit > 1e-4 && standFactor < 0.95) {
      p = blend(p, TIDY.sit, sit * clipFade * (1 - standFactor) * (1 - bellyU) * (1 - loafU));
    }
    if (tuck > 1e-4) p = blend(p, TIDY.tuck, tuck * 0.55 * clipFade * (1 - bellyU) * (1 - loafU));
    // Expressive dedicated 3D posture overlays for all 61 actions!
    const nonBellyFade = clipFade * (1 - bellyU);
    let actHeadPitch = 0;
    let actHeadYaw = 0;
    let actHeadRoll = 0;
    let actEarExtra = 0;

    if (loafU > 1e-4) {
      p = blend(p, LOAF_POSE, loafU);
      const breathe = Math.sin(actU * Math.PI * 4) * 0.005 * loafU;
      p.y += breathe;
      if (actId === 'curled-sleep') {
        // Warm cinnamon-roll curl on the floor: spine curves gently, chin tucks onto front paws, tail wraps nose.
        p.bend[0] += 0.16 * loafU;
        p.bend[1] += 0.22 * loafU;
        p.bend[2] += 0.20 * loafU;
        p.bend[3] += 0.12 * loafU;
        p.tail[0][1] -= 0.34 * loafU;
        p.tail[1][1] -= 0.40 * loafU;
        p.tail[2][1] -= 0.32 * loafU;
        actHeadPitch += 0.30 * loafU;
        actHeadYaw -= 0.36 * loafU;
        actHeadRoll -= 0.18 * loafU;
      } else if (actId === 'side-nap') {
        // Relaxed grounded sphinx/lounge rest (gentle hip settle + front paws stretched slightly forward, no goofy tipping!).
        p.roll += 0.16 * loafU;
        p.bend[0] += 0.10 * loafU;
        p.bend[1] += 0.15 * loafU;
        p.bend[2] += 0.12 * loafU;
        p.legs[0].g[2] += 0.045 * loafU;
        p.legs[1].g[2] += 0.035 * loafU;
        actHeadPitch += 0.24 * loafU;
        actHeadRoll += 0.20 * loafU;
      } else if (actId === 'purr-settle') {
        actHeadPitch += 0.12 * loafU;
      }
    }
    if (bellyU > 1e-4) {
      p = blend(p, BELLY_POSE, bellyU);
      // Gentle happy air-knead wiggle of the tucked front paws while showing belly
      const pawWiggle = Math.sin(actU * Math.PI * 6) * 0.018 * bellyU;
      p.legs[0].a[1] += pawWiggle;
      p.legs[1].a[1] -= pawWiggle;
    }

    if (actEnv > 1e-4 && clipFade > 0.05) {
      switch (actId) {
        case 'bow':
        case 'play-bow': {
          p = blend(p, BOW_POSE, actEnv);
          const wag = Math.sin(actU * Math.PI * 6) * actEnv;
          p.tail[1][1] += wag * 0.35;
          p.tail[2][1] += wag * 0.48;
          break;
        }
        case 'stretch-front': {
          p = blend(p, STRETCH_FRONT_POSE, actEnv);
          actHeadPitch = -0.22 * actEnv;
          break;
        }
        case 'stretch-back': {
          // Graceful standing hind-leg yoga stretch!
          const ext = actEnv;
          p.pitch += 0.08 * ext;
          p.spine[0] -= 0.14 * ext;
          p.legs[2].air = Math.max(p.legs[2].air, ext);
          p.legs[2].a = [-0.02, -0.22, -0.34];
          p.legs[2].foot = -1.15;
          p.legs[2].toe = -0.95;
          p.tail[0][0] -= 0.45 * ext;
          break;
        }
        case 'stalk-crouch':
        case 'pounce': {
          const crouchEnv = actId === 'pounce'
            ? smooth(clamp(actU / 0.24)) * (1 - smooth(clamp((actU - 0.36) / 0.14)))
            : actEnv;
          p = blend(p, TIDY.crouch, crouchEnv * 0.90);
          const wiggle = Math.sin(actU * Math.PI * 10) * crouchEnv;
          p.roll += wiggle * 0.075;
          p.tail[0][1] += wiggle * 0.30;
          p.tail[2][1] -= wiggle * 0.42;
          actHeadPitch = -0.16 * crouchEnv;
          if (actId === 'pounce' && actU > 0.36) {
            const leap = Math.sin(clamp((actU - 0.36) / 0.48) * Math.PI);
            const pin = smooth(clamp((actU - 0.76) / 0.12)) * (1 - smooth(clamp((actU - 0.90) / 0.10)));
            p.y += leap * 0.17 - pin * 0.05;
            p.z += (leap * 0.22 + pin * 0.10);
            p.pitch -= leap * 0.22 - pin * 0.16;
            p.legs[0].air = Math.max(p.legs[0].air, leap);
            p.legs[1].air = Math.max(p.legs[1].air, leap);
            p.legs[0].a = [0.045, -0.10, 0.36];
            p.legs[1].a = [-0.045, -0.10, 0.36];
            p.legs[0].foot = -0.20;
            p.legs[1].foot = -0.20;
            actHeadPitch = 0.20 * pin - 0.18 * leap;
          }
          break;
        }
        case 'hop-catch': {
          // Crisp vertical catch leap with reaching front paws!
          const crouchPhase = smooth(clamp(actU / 0.25)) * (1 - smooth(clamp((actU - 0.25) / 0.14)));
          const airPhase = actU > 0.26 && actU < 0.84 ? Math.sin(clamp((actU - 0.26) / 0.58) * Math.PI) : 0;
          p = blend(p, TIDY.crouch, crouchPhase * 0.75);
          p.y += airPhase * 0.24;
          p.pitch -= airPhase * 0.28;
          for (let i = 0; i < 2; i++) {
            const s = i === 0 ? 1 : -1;
            p.legs[i].air = Math.max(p.legs[i].air, airPhase);
            p.legs[i].a = [s * 0.05, -0.02, 0.30];
            p.legs[i].foot = -0.35;
          }
          for (let i = 2; i < 4; i++) {
            p.legs[i].air = Math.max(p.legs[i].air, airPhase * 0.85);
            p.legs[i].a = [0, -0.26, -0.16];
          }
          actHeadPitch = -0.26 * airPhase;
          break;
        }
        case 'paw-wave':
        case 'paw-reach': {
          const wave = Math.sin(actU * Math.PI * 5) * actEnv;
          p.legs[1].air = Math.max(p.legs[1].air, actEnv);
          p.legs[1].a = [
            -0.04 + (actId === 'paw-wave' ? wave * 0.075 : 0.01),
            -0.02 + Math.abs(wave) * 0.03,
            actId === 'paw-reach' ? 0.34 : 0.26,
          ];
          p.legs[1].foot = -0.35 + wave * 0.28;
          p.legs[1].toe = -0.40;
          p.bend[2] += actEnv * 0.12;
          actHeadRoll = 0.14 * actEnv;
          break;
        }
        case 'cheer':
        case 'rear-up': {
          const bounce = Math.sin(actU * Math.PI * 4) * actEnv;
          p.pitch -= actEnv * 0.28;
          p.y += actEnv * 0.055;
          for (let i = 0; i < 2; i++) {
            const s = i === 0 ? 1 : -1;
            p.legs[i].air = Math.max(p.legs[i].air, actEnv);
            p.legs[i].a = [s * 0.06, -0.02 + bounce * 0.045, 0.26];
            p.legs[i].foot = -0.55;
          }
          actHeadPitch = -0.20 * actEnv;
          break;
        }
        case 'claw-screen': {
          // Rears chest slightly and swipes alternating front claws toward viewer!
          p.pitch -= actEnv * 0.22;
          p.z += actEnv * 0.12;
          const s1 = Math.max(0, Math.sin(actU * Math.PI * 4)) * actEnv;
          const s2 = Math.max(0, -Math.sin(actU * Math.PI * 4)) * actEnv;
          p.legs[0].air = Math.max(p.legs[0].air, s1);
          p.legs[0].a = [0.06 - s1 * 0.10, -0.04 - s1 * 0.08, 0.34];
          p.legs[1].air = Math.max(p.legs[1].air, s2);
          p.legs[1].a = [-0.06 + s2 * 0.10, -0.04 - s2 * 0.08, 0.34];
          actEarExtra = 0.38 * actEnv;
          break;
        }
        case 'knead': {
          const kL = Math.max(0, Math.sin(actU * Math.PI * 8)) * actEnv;
          const kR = Math.max(0, -Math.sin(actU * Math.PI * 8)) * actEnv;
          p.legs[0].g[1] += kL * 0.065;
          p.legs[0].foot -= kL * 0.48;
          p.legs[1].g[1] += kR * 0.065;
          p.legs[1].foot -= kR * 0.48;
          p.spine[2] += (kL + kR) * 0.07;
          break;
        }
        case 'toy-swat': {
          // Crisp playful cat bat: brief paw windup (0..0.28) -> fast downward/across strike (0.28..0.70) -> settle!
          const pawIdx = swatSide;
          const s = pawIdx === 0 ? 1 : -1;
          const windup = smooth(clamp(actU / 0.24)) * (1 - smooth(clamp((actU - 0.24) / 0.12)));
          const strike = smooth(clamp((actU - 0.22) / 0.18)) * (1 - smooth(clamp((actU - 0.54) / 0.32)));
          const active = Math.max(windup, strike);
          p.z += strike * 0.075 - windup * 0.025;
          p.pitch += strike * 0.10 - windup * 0.12;
          p.roll += s * (windup * 0.10 - strike * 0.09);
          p.bend[2] += s * (windup * 0.14 - strike * 0.26);
          p.legs[pawIdx].air = Math.max(p.legs[pawIdx].air, active);
          p.legs[pawIdx].a = [
            s * (0.08 * windup - 0.10 * strike),
            0.05 * windup - 0.18 * strike,
            0.22 * windup + 0.38 * strike,
          ];
          p.legs[pawIdx].foot = -0.52 * windup - 0.18 * strike;
          p.legs[pawIdx].toe = -0.35 * windup;
          p.tail[0][0] -= 0.42 * active;
          p.tail[2][1] += s * 0.35 * strike;
          actHeadPitch = 0.22 * strike - 0.08 * windup;
          actHeadYaw = -s * 0.16 * strike;
          break;
        }
        case 'lick-paw':
        case 'wash-face': {
          // Lift left front paw smoothly to muzzle/cheek and wash rhythmically!
          const rub = Math.sin(actU * Math.PI * 6) * actEnv;
          p.legs[0].air = Math.max(p.legs[0].air, actEnv);
          p.legs[0].a = [
            0.01 + rub * 0.025,
            actId === 'wash-face' ? 0.06 + rub * 0.045 : -0.02 + rub * 0.025,
            0.22,
          ];
          p.legs[0].foot = -0.68;
          p.legs[0].toe = -0.55;
          actHeadPitch = (actId === 'wash-face' ? 0.18 : 0.30) * actEnv + rub * 0.08;
          actHeadRoll = -0.16 * actEnv + rub * 0.07;
          break;
        }
        case 'scratch-ear': {
          // Tilt head sideways while left hind paw scratches rapidly near ear!
          const scr = Math.sin(actU * Math.PI * 16) * actEnv;
          p.legs[3].air = Math.max(p.legs[3].air, actEnv);
          p.legs[3].a = [0.06, 0.02 + scr * 0.035, 0.22];
          p.legs[3].foot = -0.45;
          actHeadRoll = -0.34 * actEnv + scr * 0.04;
          actHeadYaw = 0.22 * actEnv;
          actEarExtra = 0.32 * actEnv;
          break;
        }
        case 'groom-chest': {
          const bob = Math.sin(actU * Math.PI * 7) * actEnv;
          actHeadPitch = 0.42 * actEnv + bob * 0.10;
          p.spine[2] += 0.10 * actEnv;
          break;
        }
        case 'groom-side': {
          const bob = Math.sin(actU * Math.PI * 6) * actEnv;
          actHeadYaw = 0.72 * actEnv;
          actHeadPitch = 0.28 * actEnv + bob * 0.10;
          p.bend[1] += 0.22 * actEnv;
          p.bend[2] += 0.26 * actEnv;
          break;
        }
        case 'shake-fur': {
          // High-frequency head & torso dry-off shake wave!
          const w1 = Math.sin(actU * Math.PI * 18) * actEnv;
          const w2 = Math.sin(actU * Math.PI * 18 - 0.8) * actEnv;
          p.roll += w1 * 0.18;
          p.bend[1] += w1 * 0.14;
          p.bend[2] -= w2 * 0.16;
          actHeadRoll = w1 * 0.38;
          actHeadYaw = w2 * 0.22;
          p.tail[1][1] += w2 * 0.45;
          p.tail[2][1] -= w1 * 0.55;
          break;
        }
        case 'yawn': {
          // Deep relaxed stretch-yawn: tilt head slightly up/back, chest inhales!
          actHeadPitch = -0.24 * actEnv;
          p.spine[1] -= 0.06 * actEnv;
          p.y += 0.016 * actEnv;
          break;
        }
        case 'meow': {
          actHeadPitch = -0.22 * actEnv;
          p.tail[0][0] -= 0.32 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4) * 0.30 * actEnv;
          break;
        }
        case 'hiss': {
          // Arched Halloween-cat back + flattened ears + slight defensive recoil!
          p.spine[0] += 0.22 * actEnv;
          p.spine[1] += 0.30 * actEnv;
          p.spine[2] -= 0.18 * actEnv;
          p.z -= 0.06 * actEnv;
          p.tail[0][0] -= 0.65 * actEnv;
          p.tail[1][0] += 0.20 * actEnv;
          actHeadPitch = 0.14 * actEnv;
          actEarExtra = 0.58 * actEnv;
          break;
        }
        case 'startle': {
          // Quick crisp flinch hop + ears pinned back!
          const flinch = Math.sin(clamp(actU / 0.55) * Math.PI);
          p.y += flinch * 0.11;
          p.z -= flinch * 0.06;
          p.spine[1] += flinch * 0.24;
          p.tail[0][0] -= flinch * 0.72;
          actEarExtra = 0.56 * actEnv;
          break;
        }
        case 'nod-yes': {
          actHeadPitch = Math.max(0, Math.sin(actU * Math.PI * 4)) * 0.38 * actEnv;
          break;
        }
        case 'sleepy-nod': {
          // Slow heavy drowsy head droop, then gentle wake-up jerk!
          const droop = actU < 0.72 ? smooth(actU / 0.72) : 1 - smooth((actU - 0.72) / 0.18);
          actHeadPitch = droop * 0.42;
          break;
        }
        case 'shake-head': {
          actHeadYaw = Math.sin(actU * Math.PI * 5) * 0.48 * actEnv;
          break;
        }
        case 'play-peek': {
          actHeadYaw = Math.sin(actU * Math.PI * 2) * 0.52 * actEnv;
          actHeadRoll = Math.sin(actU * Math.PI * 2) * 0.16 * actEnv;
          p.bend[2] += Math.sin(actU * Math.PI * 2) * 0.14 * actEnv;
          break;
        }
        case 'peek-curious':
        case 'curious-tilt': {
          actHeadRoll = 0.30 * actEnv;
          actHeadYaw = 0.22 * actEnv;
          p.bend[2] += 0.14 * actEnv;
          break;
        }
        case 'ear-listen': {
          actHeadRoll = -0.18 * actEnv;
          actHeadYaw = 0.16 * actEnv;
          break;
        }
        case 'sniff-floor': {
          const sniff = Math.sin(actU * Math.PI * 8) * actEnv;
          p = blend(p, TIDY.crouch, actEnv * 0.45);
          actHeadPitch = 0.46 * actEnv + sniff * 0.06;
          p.z += 0.05 * actEnv;
          break;
        }
        case 'sniff-air': {
          const sniff = Math.sin(actU * Math.PI * 8) * actEnv;
          actHeadPitch = -0.34 * actEnv + sniff * 0.05;
          actHeadYaw = Math.sin(actU * Math.PI * 2) * 0.24 * actEnv;
          break;
        }
        case 'head-bump':
        case 'affection':
        case 'pet-head':
        case 'kiss-nuzzle': {
          const lean = Math.sin(actU * Math.PI) * actEnv;
          p.z += lean * 0.09;
          actHeadRoll = 0.24 * lean;
          actHeadPitch = -0.14 * lean;
          break;
        }
        case 'pet-back': {
          // Happy arched-back lean into petting!
          p.spine[1] += 0.24 * actEnv;
          p.spine[2] += 0.16 * actEnv;
          p.y += 0.025 * actEnv;
          p.tail[0][0] -= 0.55 * actEnv;
          actHeadPitch = -0.14 * actEnv;
          break;
        }
        case 'greeting':
        case 'notice-you':
        case 'look-at-you': {
          actHeadPitch = -0.20 * actEnv;
          p.tail[0][0] -= 0.35 * actEnv;
          break;
        }
        case 'stand-alert': {
          p.y += 0.02 * actEnv;
          p.tail[0][0] -= 0.65 * actEnv;
          p.tail[1][0] -= 0.18 * actEnv;
          actHeadPitch = -0.14 * actEnv;
          break;
        }
        case 'tail-greeting': {
          // Tall friendly question-mark tail!
          p.tail[0][0] -= 0.78 * actEnv;
          p.tail[1][0] -= 0.22 * actEnv;
          p.tail[2][0] += 0.48 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4) * 0.25 * actEnv;
          break;
        }
        case 'tail-sweep': {
          const sw = Math.sin(actU * Math.PI * 4) * actEnv;
          p.tail[0][1] += sw * 0.48;
          p.tail[1][1] += Math.sin(actU * Math.PI * 4 - 0.7) * 0.65 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4 - 1.4) * 0.85 * actEnv;
          break;
        }
        case 'tail-tip': {
          const flick = Math.sin(actU * Math.PI * 8) * actEnv;
          p.tail[2][1] += flick * 0.78;
          p.tail[2][0] += Math.abs(flick) * 0.22;
          break;
        }
        case 'tail-wrap': {
          p.tail[0][1] -= 0.72 * actEnv;
          p.tail[1][1] -= 0.85 * actEnv;
          p.tail[2][1] -= 0.65 * actEnv;
          break;
        }
        case 'tail-alert': {
          p.tail[0][0] -= 0.85 * actEnv;
          p.tail[1][1] += Math.sin(actU * Math.PI * 6) * 0.18 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 6 - 0.5) * 0.28 * actEnv;
          break;
        }
        case 'potty-dig': {
          const dL = Math.max(0, Math.sin(actU * Math.PI * 8)) * actEnv;
          const dR = Math.max(0, -Math.sin(actU * Math.PI * 8)) * actEnv;
          p = blend(p, TIDY.crouch, actEnv * 0.55);
          p.legs[0].g[1] += dL * 0.08;
          p.legs[0].g[2] += (dL - 0.3) * 0.10;
          p.legs[1].g[1] += dR * 0.08;
          p.legs[1].g[2] += (dR - 0.3) * 0.10;
          actHeadPitch = 0.30 * actEnv;
          break;
        }
        case 'potty-squat':
        case 'potty-poop': {
          p = blend(p, TIDY.crouch, actEnv * 0.72);
          p.y -= 0.04 * actEnv;
          p.spine[0] += 0.22 * actEnv;
          p.tail[0][0] -= 0.45 * actEnv;
          break;
        }
        case 'potty-pee': {
          p.roll += 0.14 * actEnv;
          p.legs[3].air = Math.max(p.legs[3].air, actEnv);
          p.legs[3].a = [0.14, -0.14, 0.02];
          p.tail[0][0] -= 0.50 * actEnv;
          break;
        }
        default:
          break;
      }
    }

    p.y += v('root.position.y') * 0.032 * nonBellyFade - v('pose.loaf') * 0.02 * nonBellyFade + dragged * 0.05;
    p.z += v('root.position.z') * 0.028 * nonBellyFade;
    p.pitch -= dragged * 0.12;
    p.roll += v('hipC.rotation.z') * 0.65 * nonBellyFade;
    p.bend[1] += (v('spine1.rotation.y') + curl * 0.55) * nonBellyFade;
    p.spine[0] += (v('spine1.rotation.x') - stretch * 0.24) * nonBellyFade;
    p.spine[1] += (v('spine2.rotation.x') + stretch * 0.32) * nonBellyFade;

    for (let j = 0; j <= 6; j++) {
      const segment = p.tail[Math.min(2, Math.floor(j / 2.5))];
      segment[0] += v('tail' + j + '.rotation.x') * 0.48 * nonBellyFade;
      segment[1] += v('tail' + j + '.rotation.y') * 0.48 * nonBellyFade;
    }

    for (let i = 0; i < 4; i++) {
      const leg = p.legs[i];
      const isFront = i < 2;
      const side = (isFront ? i % 2 : i === 2 ? 1 : 0) ? 'R' : 'L';
      const upper = v(isFront ? 'upperF' + side + '.rotation.x' : 'thigh' + side + '.rotation.x');
      const lower = v(isFront ? 'lowerF' + side + '.rotation.x' : 'shin' + side + '.rotation.x');
      const grooming = i === 0 ? Math.max(v('groom.paw'), v('groom.wash')) * nonBellyFade : 0;

      leg.g[0] += v(isFront ? 'pawF' + side + '.rotation.z' : 'thigh' + side + '.rotation.z') * 0.10 * nonBellyFade;
      leg.g[1] += Math.abs(upper) * 0.13 * nonBellyFade + grooming * 0.24 + dragged * (isFront ? 0.04 : -0.02);
      leg.g[2] += (-upper * 0.081 - lower * 0.045) * nonBellyFade;
      leg.foot += (v(isFront ? 'pawF' + side + '.rotation.x' : 'foot' + side + '.rotation.x') * 0.65 + lower * 0.42) * nonBellyFade + grooming * 0.62 - dragged * 0.35;
    }

    const extra = [...(options.extra || [])];
    const gaze = { ...options.gaze };
    gaze.pitch -= clamp(
      (v('head.rotation.x') + v('neck1.rotation.x') + v('neck2.rotation.x') + v('groom.paw') * 0.36 - v('nose.position.y') * 0.08) * nonBellyFade
      + actHeadPitch
      + (isKitten ? stance * 0.10 : 0),
      -0.85,
      0.85,
    );
    const walkYawPull = walkMix * (0.0 - (gaze.yaw || 0)) * 0.82;
    gaze.yaw += clamp(
      (v('head.rotation.y') + v('neck1.rotation.y') + v('groom.wash') * 0.3) * nonBellyFade
      + walkYawPull
      + actHeadYaw
      + turnBend * 0.45 * (1 - walkMix)
      + bellyU * -0.28 * bellySign,
      -1,
      1,
    );
    extra.push(['Head_0', [0, 0, 1], v('head.rotation.z') * nonBellyFade + actHeadRoll + (face.symbol === 'question' ? 0.16 : 0) - bellyU * 0.32 * bellySign]);
    pet.ears.forEach((ear, i) => {
      const sign = i ? 1 : -1;
      const earListenBias = actId === 'ear-listen' ? (i === 0 ? -0.28 : 0.14) * actEnv : 0;
      const angle = v(i ? 'earR.rotation.z' : 'earL.rotation.z')
        + ({ forward: 0.09, airplane: 0.42, back: 0.55 }[face.ear] || 0) * sign
        + actEarExtra * sign
        + earListenBias;
      extra.push([ear.bones[0], [0, 0, 1], angle]);
    });

    const duty = GAIT.duty - 0.22 * runBlend;
    const stride = baseStride * (1 + 0.44 * runBlend);
    const lift = baseLift * (1 + 0.52 * runBlend);

    let matrices;
    if (walkMix >= 0.999) {
      matrices = solveWalkRig(gaitCycles, stride, duty, lift, runBlend, turnBend, face, smoothOffsets, 1);
    } else {
      const baseMatrices = solve(p, { ...options, gaze, extra });
      const dx = v('root.position.x') * 0.03 * nonBellyFade;
      // Playful grounded side-belly expose (~85 deg around low floor pivot y=0.13) instead of stiff upside-down tipping!
      const effRoll = bellyU > 1e-4
        ? bellySign * bellyU * 1.48
        : clamp(rawRoll, -0.35, 0.35) * clipFade;
      const floorDrop = bellyU * 0.012;
      if (Math.abs(effRoll) > 1e-4 || dx || floorDrop) {
        const pivotY = bellyU > 1e-4 ? 0.13 : 0.20;
        const c = Math.cos(effRoll);
        const s = Math.sin(effRoll);
        for (let i = 0; i < baseMatrices.length; i += 4) {
          const pos = i % 16 === 12;
          const x = baseMatrices[i];
          const y = baseMatrices[i + 1] - (pos ? pivotY : 0);
          baseMatrices[i] = x * c - y * s + (pos ? dx : 0);
          baseMatrices[i + 1] = x * s + y * c + (pos ? pivotY + floorDrop : 0);
        }
      }
      if (walkMix > 0.001) {
        // Scale stride amplitude with walkMix so paws lift cleanly from neutral stance without floating!
        const walkMatrices = solveWalkRig(gaitCycles, stride, duty, lift, runBlend, turnBend, face, smoothOffsets, walkMix);
        matrices = blendRigidMatrices(baseMatrices, walkMatrices, smooth(clamp(walkMix * 1.35)), walkBlendOut);
      } else {
        matrices = baseMatrices;
      }
    }

    const ph = gaitCycles * Math.PI * 2;
    const T = pet.tail;
    kinTailBases = [0, 1, 2].map(k => matrices.slice(T.joints[k] * 16, T.joints[k] * 16 + 16));
    const pts = [
      apply(kinTailBases[0], T.r[0]),
      apply(kinTailBases[1], T.r[1]),
      apply(kinTailBases[2], T.r[2]),
      apply(kinTailBases[2], T.r[3]),
    ];
    let M = kinTailBases[2];
    const tipCount = T.r.length - 4;
    for (let k = 3; k < T.r.length - 1; k++) {
      const along = (k - 2) / Math.max(1, tipCount);
      const pivot = apply(M, T.r[k]);
      const axisX = norm(applyDir(M, [1, 0, 0]));
      const axisY = norm(applyDir(M, [0, 1, 0]));
      const curlAngle = (0.30 - 0.14 * runBlend) * along + 0.036 * Math.sin(2 * ph - 2.35 - 0.45 * (k - 2));
      const swayAngle = (0.12 + 0.05 * along) * Math.sin(ph - 2.45 - 0.55 * (k - 2)) - turnBend * 0.18;
      M = mul(rotAbout(pivot, axisX, curlAngle), M);
      M = mul(rotAbout(pivot, axisY, swayAngle), M);
      pts.push(apply(M, T.r[k + 1]));
    }
    kinTailPts = pts;
    return matrices;
  };

  const update = pet.update.bind(pet);
  pet.update = (dtArg, pointerArg, ...rest) => {
    // Inverse-rotate incoming pointer ray into the cat's local unrotated space so petting
    // hit-tests and eye/head gaze remain 100% accurate at every world-space bodyYaw!
    const localPointer = pointerArg && pointerArg.ray
      ? { ...pointerArg, ray: inverseRotateRayY(pointerArg.ray, bodyYaw, rotPivot) }
      : pointerArg;
    const world = update(dtArg, localPointer, ...rest);
    const eye = input.face?.eye;
    world.lid = clamp(Math.max(
      world.lid,
      input.blink ? 1 : 0,
      smoothOffsets['face.blink'] || 0,
      actLidOverride,
      ({ closed: 1, happy: 0.75, half: 0.50, soft: 0.22, 'wink-left': 0.55, 'wink-right': 0.55 })[eye] || 0,
    ));

    if (
      stance > 0.01
      || Math.abs(stanceVel) > 0.01
      || dragged > 0.01
      || camMoving
      || Boolean(input.action?.id)
      || Math.abs(smoothOffsets['root.rotation.z'] || 0) > 0.05
    ) {
      world.busy = true;
    }

    if (walkMixVal > 0.005 && kinTailBases && kinTailPts) {
      const T = pet.tail;
      const blendW = smooth(clamp(walkMixVal * 1.4));
      const n = T.x.length;
      const blended = [kinTailPts[0].slice()];
      for (let i = 0; i < n - 1; i++) {
        const physDir = norm(sub(T.x[i + 1], T.x[i]));
        const kinDir = norm(sub(kinTailPts[i + 1], kinTailPts[i]));
        const mixed = norm([
          physDir[0] + (kinDir[0] - physDir[0]) * blendW,
          physDir[1] + (kinDir[1] - physDir[1]) * blendW,
          physDir[2] + (kinDir[2] - physDir[2]) * blendW,
        ]);
        blended.push(add(blended[i], scale(mixed, T.seg[i])));
      }
      for (let i = 0; i < n; i++) {
        T.x[i] = blended[i];
        T.v[i] = scale(T.v[i], 1 - blendW);
      }
      let A = IDENT;
      for (let k = 0; k < n - 1; k++) {
        const B = kinTailBases[Math.min(k, 2)];
        const p = apply(A, apply(B, T.r[k]));
        const now = norm(sub(apply(A, apply(B, T.r[k + 1])), p));
        const want = norm(sub(blended[k + 1], blended[k]));
        const turn = fromTo(now, want);
        if (turn) A = mul(rotAbout(p, turn[0], turn[1]), A);
        const out = mul(A, B);
        if (k < 3) world.matrices.set(out, T.joints[k] * 16);
        else pet.tailM.set(out, (k - 3) * 16);
      }
    }

    // Rotate the cat's entire skeleton & flexible tail in world space around Y!
    // Camera & studio lighting stay fixed so turning looks like the cat turning, never a spinning camera.
    if (Math.abs(bodyYaw) > 1e-5) {
      rotateMatricesY(world.matrices, bodyYaw, rotPivot);
      if (pet.tailM) rotateMatricesY(pet.tailM, bodyYaw, rotPivot);
      if (world.cat && world.cat.length >= 3) {
        world.cat = [world.cat[0], world.cat[1], wrap(Math.PI + bodyYaw), world.cat[3] ?? 1];
      }
    }

    return world;
  };

  function ensureToyCanvas() {
    if (toyCanvasReady) return;
    const toyCanvas = document.getElementById('toy');
    if (toyCanvas) {
      toyCanvas.style.setProperty('display', 'block', 'important');
      toyCanvas.style.position = 'fixed';
      toyCanvas.style.left = '0';
      toyCanvas.style.top = '0';
      toyCanvas.style.width = '576px';
      toyCanvas.style.height = '384px';
      toyCanvas.style.opacity = '0';
      toyCanvas.style.pointerEvents = 'none';
      toyCanvasReady = true;
    }
  }

  return next => {
    input = next;
    const { x, y, dt, coat, offsets = {}, face = {} } = input;
    const safeDt = Math.max(0.008, Math.min(0.12, dt || 1 / 60));

    const select = document.getElementById('coat');
    if (coat && select && select.value !== coat) {
      select.value = coat;
      select.dispatchEvent(new Event('change'));
    }

    // Native 3D CatToyGame when global wand is inside interactive reach!
    const wantToy = Boolean(input.toyMode);
    if (wantToy !== toyModeActive) {
      toyModeActive = wantToy;
      if (wantToy) {
        ensureToyCanvas();
        cat.setTool('toy');
        toySwipeAccum = 0;
        lastToyX = clamp(Number.isFinite(x) ? x : 0.5, 0.08, 0.92);
        lastToyY = clamp(Number.isFinite(y) ? y : 0.68, 0.36, 0.86);
      } else {
        cat.setTool('hand');
      }
    }

    if (toyModeActive) {
      const T = cat.toy;
      const hasPtr = Number.isFinite(x) && Number.isFinite(y);
      const tx = hasPtr ? clamp(x, 0.06, 0.94) : lastToyX;
      const ty = hasPtr ? clamp(y, 0.36, 0.86) : lastToyY;
      if (hasPtr && input.toyActive) {
        const dx = tx - lastToyX;
        const dy = ty - lastToyY;
        lastToyX = tx;
        lastToyY = ty;
        T.down = true;
        T.targetX = tx;
        T.targetY = ty;
        const dist = Math.hypot(dx, dy * 0.65);
        toySwipeAccum += dist;
        T.activity = Math.min(1, T.activity + dist * 3.8);
        if (toySwipeAccum > 0.14) {
          toySwipeAccum = 0;
          T._fireStimulus();
        }
      } else {
        T.down = false;
      }
      if (Number.isFinite(input.toyTap) && input.toyTap > lastToyTapSeq) {
        lastToyTapSeq = input.toyTap;
        T.triggerTap(tx);
      }
      return;
    }

    // Smooth incoming clip offsets (tau = 0.065s)
    const alphaOff = 1 - Math.exp(-safeDt / 0.065);
    const seen = new Set(Object.keys(offsets));
    for (const k of seen) {
      const prev = smoothOffsets[k] || 0;
      smoothOffsets[k] = prev + (offsets[k] - prev) * alphaOff;
    }
    for (const k of Object.keys(smoothOffsets)) {
      if (!seen.has(k)) {
        smoothOffsets[k] *= Math.exp(-safeDt / 0.08);
        if (Math.abs(smoothOffsets[k]) < 1e-4) delete smoothOffsets[k];
      }
    }

    Object.assign(cat.mouse, { x, y, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 });
    pet.napping = !!input.nap;

    const actId = input.action?.id || '';
    const actU = Number.isFinite(input.action?.progress) ? clamp(input.action.progress) : 0;
    const actEnv = actId ? envelope(actU, 0.16, 0.84) : 0;
    if (actId === 'toy-swat' && lastActionKey !== `${actId}:${actU < 0.15 ? 'start' : 'run'}`) {
      if (actU < 0.15) swatSide = 1 - swatSide;
      lastActionKey = `${actId}:${actU < 0.15 ? 'start' : 'run'}`;
    } else if (!actId) {
      lastActionKey = '';
    }
    const isSpinning = actId === 'spin';
    const isStrikeAct = STRIKE_ACTIONS.has(actId) && actU < 0.94;
    const wantWalk = isSpinning
      ? 1
      : isStrikeAct
        ? 0
        : typeof input.walk === 'number' ? clamp(input.walk) : (input.walk ? 1 : 0);
    const wantStandAction = STAND_ACTIONS.has(actId) && actU < 0.96 ? 1 : 0;
    const targetStance = clamp(Math.max(wantWalk > 0.04 ? 1 : 0, input.stand ? 1 : 0, wantStandAction, input.dragged ? 1 : 0));

    if (targetStance > stance + 0.01) stanceRising = true;
    else if (targetStance < stance - 0.01) stanceRising = false;

    // Critically damped S-curve spring: responsive rise (~0.44s), unhurried cozy sit (~0.95s).
    const stOmega = stanceRising ? 6.8 : 3.8;
    const stMaxSpeed = stanceRising ? 2.4 : 1.15;
    const stAccel = (targetStance - stance) * stOmega * stOmega - 2 * stOmega * stanceVel;
    stanceVel = clamp(stanceVel + stAccel * safeDt, -stMaxSpeed, stMaxSpeed);
    stance = clamp(stance + stanceVel * safeDt, 0, 1);
    if (Math.abs(targetStance - stance) < 0.002 && Math.abs(stanceVel) < 0.015) {
      stance = targetStance;
      stanceVel = 0;
    }

    // WalkMix starts smoothly once feet are planted and rising (stance >= 0.42),
    // and drops immediately when a strike/pounce toy action fires!
    const targetWalkMix = wantWalk > 0.06 ? smooth(clamp((stance - 0.42) / 0.36)) * wantWalk : 0;
    const mixRate = isStrikeAct ? 26 : (targetWalkMix > walkMixVal ? 12 : 9);
    walkMixVal += (targetWalkMix - walkMixVal) * (1 - Math.exp(-safeDt * mixRate));
    if (walkMixVal < 0.002 && targetWalkMix === 0) walkMixVal = 0;

    const targetDragged = input.dragged ? 1 : 0;
    dragged += (targetDragged - dragged) * (1 - Math.exp(-safeDt * 10));

    const speedRun = Number.isFinite(input.speed) ? clamp((input.speed - 1.35) / 1.15) : 0;
    const explicitRun = Number.isFinite(input.run) ? clamp(input.run) : 0;
    const targetRun = wantWalk > 0.08 ? Math.max(speedRun, explicitRun) : 0;
    runBlend += (targetRun - runBlend) * (1 - Math.exp(-safeDt * 8));

    // Fixed studio camera yaw = 0 & constant distance (no zoom pumping or camera orbiting!).
    // Smoothly lift camera pitch into a crisp 3/4 tabletop view while walking (~16 deg horizontal, ~41 deg vertical)
    // and KEEP IT LOCKED during brief mid-walk pauses (`input.stand`) so resuming vertical walk has ZERO foot slip!
    const standHigh = smooth(stance);
    const stretchExtra = Math.max(
      smoothOffsets['pose.stretch'] || 0,
      Math.abs(smoothOffsets['root.rotation.z'] || 0) / 2.2,
      (actId === 'belly-up' || actId === 'pounce' || actId === 'hop-catch' || actId === 'stretch-front') ? 0.55 * actEnv : 0,
    );
    const high = clamp(Math.max(
      standHigh,
      dragged * 0.85,
      (smoothOffsets['pose.stretch'] || 0) * 0.65,
    ));
    const targetDist = fixedCamDist * (1 + 0.045 * clamp(stretchExtra));
    const targetPanY = fixedPanY + high * 0.04;
    const targetPanZ = fixedPanZ;
    const standMix = smooth(clamp((stance - 0.42) / 0.36));
    const pitchMix = Math.max(walkMixVal, input.stand ? standMix : 0);
    const vertFrac = Number.isFinite(input.heading) ? Math.abs(Math.sin(input.heading)) : 0;
    const walkPitchBoost = pitchMix * (0.14 + 0.44 * vertFrac);
    const targetPitch = fixedCamPitch + (input.elevation || 0) + walkPitchBoost;

    const camAlpha = 1 - Math.exp(-safeDt * 6.0);
    const camPitchAlpha = 1 - Math.exp(-safeDt * 9.0);
    const dDist = targetDist - cat.cam.dist;
    const dPitch = targetPitch - cat.cam.pitch;
    cat.cam.yaw = 0;
    cat.cam.dist += dDist * camAlpha;
    cat.cam.pitch += dPitch * camPitchAlpha;
    cat.cam.pan = [
      0,
      cat.cam.pan[1] + (targetPanY - cat.cam.pan[1]) * camAlpha,
      cat.cam.pan[2] + (targetPanZ - cat.cam.pan[2]) * camAlpha,
    ];

    // Exact 1:1 stride-to-pixel odometer driven by real screen (travelX, travelY) and THIS frame's
    // ACTUAL live `cat.cam.pitch` & `cat.cam.dist` — guarantees zero vertical/diagonal foot slip!
    const duty = GAIT.duty - 0.22 * runBlend;
    const stride = baseStride * (1 + 0.44 * runBlend);
    const livePxPerUnitOverWidth = (2 / 3) / (2 * cat.cam.dist * TAN_HALF_FOV);
    const strideOverWidth = (stride / duty) * livePxPerUnitOverWidth;
    if (Number.isFinite(input.travelX) && Number.isFinite(input.travelY)) {
      if (lastTravelX !== null && lastTravelY !== null) {
        const dxNorm = input.travelX - lastTravelX;
        const dyNorm = input.travelY - lastTravelY;
        const sinPitch = Math.max(0.32, Math.sin(cat.cam.pitch));
        const deltaGround = Math.hypot(dxNorm, dyNorm / sinPitch);
        if (deltaGround > 0 && deltaGround < 4) {
          gaitCycles += deltaGround / strideOverWidth;
        }
      }
      lastTravelX = input.travelX;
      lastTravelY = input.travelY;
    } else if (Number.isFinite(input.travel)) {
      if (lastTravel !== null) {
        const deltaTravel = input.travel - lastTravel;
        if (deltaTravel > 0 && deltaTravel < 4) {
          gaitCycles += deltaTravel / strideOverWidth;
        }
      }
      lastTravel = input.travel;
    } else if (Number.isFinite(input.gait)) {
      if (lastOdometer !== null) {
        const delta = input.gait - lastOdometer;
        if (delta >= 0 && delta < 3) {
          gaitCycles += delta;
        }
      }
      lastOdometer = input.gait;
    } else if (walkMixVal > 0.05) {
      gaitCycles += safeDt / (GAIT.period - 0.55 * runBlend);
    }

    // Strict audio-synced + expressive action mouth & eyelid openings.
    const audioMouth = Number.isFinite(input.voiceOpen) ? clamp(input.voiceOpen) * 0.58 : 0;
    const clipMouth = (smoothOffsets['face.open'] || 0) * 0.52 + (smoothOffsets['face.tongue'] || 0) * 0.48;
    const actMouth = actId === 'yawn'
      ? Math.sin(clamp((actU - 0.12) / 0.72) * Math.PI) * 0.72
      : actId === 'meow'
        ? Math.max(0, Math.sin(actU * Math.PI * 3)) * 0.52 * actEnv
        : actId === 'hiss'
          ? 0.58 * actEnv
          : 0;
    const hissMouth = face.mouth === 'hiss' ? 0.56 : face.mouth === 'tongue' ? 0.34 : 0;
    open = clamp(Math.max(audioMouth, clipMouth, actMouth, hissMouth));

    actLidOverride = actId === 'yawn'
      ? Math.sin(clamp((actU - 0.14) / 0.72) * Math.PI) * 0.88
      : (actId === 'curled-sleep' || actId === 'side-nap' || actId === 'purr-settle')
        ? 0.92 * actEnv
        : actId === 'sleepy-nod'
          ? 0.65 * actEnv
          : actId === 'slow-blink'
            ? Math.sin(actU * Math.PI) * 1.0
            : (actId === 'knead' || actId === 'pet-head' || actId === 'pet-back' || actId === 'affection')
              ? 0.62 * actEnv
              : 0;

    // True 360-degree world-space bodyYaw turning: rotates the cat itself with a crisp critically damped spring,
    // head-leads-spine, and stays locked to travel heading during brief mid-walk pauses (`input.stand`).
    let targetBodyYaw;
    if (isSpinning) {
      targetBodyYaw = wrap(bodyYaw + safeDt * 6.0);
      gaitCycles += safeDt * 1.45;
    } else if (Number.isFinite(input.heading) && (wantWalk > 0.04 || (input.stand && !Number.isFinite(input.turnHeading)))) {
      // Walking & brief mid-walk pauses lock body orientation to exact travel direction (full 360 deg).
      targetBodyYaw = wrap(Math.PI / 2 - input.heading);
      if (Math.abs(Math.sin(targetBodyYaw)) > 0.16) rearSide = Math.sin(targetBodyYaw) >= 0 ? 1 : -1;
    } else if (Number.isFinite(input.turnHeading)) {
      targetBodyYaw = wrap(Math.PI / 2 - input.turnHeading);
      if (Math.abs(Math.sin(targetBodyYaw)) > 0.18) rearSide = Math.sin(targetBodyYaw) >= 0 ? 1 : -1;
    } else {
      // Cozy 3/4 front-facing idle angle on whichever side the cat was already facing.
      const idleSide = Math.abs(bodyYaw) > 0.08 && Math.abs(bodyYaw) < Math.PI - 0.08
        ? (bodyYaw < 0 ? -1 : 1)
        : rearSide;
      targetBodyYaw = idleSide * 0.38;
    }

    // Shortest turn arc on S^1, with a subtle front-facing preference on near-180 left <-> right reversals.
    const rawDeltaYaw = wrap(targetBodyYaw - bodyYaw);
    const dYaw = (
      Math.abs(Math.abs(rawDeltaYaw) - Math.PI) < 0.22
      && Math.abs(bodyYaw) < 2.2
      && Math.abs(targetBodyYaw) < 2.2
    )
      ? (targetBodyYaw - bodyYaw)
      : rawDeltaYaw;
    const omega = isSpinning ? 11.5 : 8.6;
    const accel = dYaw * omega * omega - 2 * omega * yawVel;
    yawVel = clamp(yawVel + accel * safeDt, -6.2, 6.2);
    const yawStep = yawVel * safeDt;
    bodyYaw = wrap(bodyYaw + (Math.abs(dYaw) < 0.004 && Math.abs(yawVel) < 0.02 ? dYaw : yawStep));

    // Subtle pivot stepping while standing and turning so feet step crisply during 90/180-deg turns.
    if (stance > 0.40 && Math.abs(yawVel) > 0.30 && !isSpinning && !isStrikeAct) {
      gaitCycles += Math.abs(yawStep) * 0.24;
    }

    // Head-leads-body bend: positive yawVel turns toward +bodyYaw, so positive turnBend leads into it!
    const hostTurn = Number.isFinite(input.turn) ? input.turn * 0.14 : 0;
    const springTurn = yawVel * 0.18;
    const targetTurn = clamp((hostTurn + springTurn) * (0.35 + 0.65 * stance), -0.42, 0.42);
    turnBend += (targetTurn - turnBend) * (1 - Math.exp(-safeDt * 8.0));

    camMoving = Math.abs(dYaw) > 0.015 || Math.abs(yawVel) > 0.04 || Math.abs(dDist) > 0.008 || Math.abs(dPitch) > 0.008;
  };
}

async function run() {
  while (!window.__catToy?.ready) {
    const error = document.querySelector('#error');
    if (error && !error.hidden) throw Error(error.textContent);
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  const cat = window.__catToy;
  const apply = drive(cat);
  const canvas = document.querySelector('#view');
  const toyCanvas = document.querySelector('#toy');
  canvas.style.width = '576px';
  canvas.style.height = '384px';
  const compCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(576, 384) : null;
  const compCtx = compCanvas ? compCanvas.getContext('2d') : null;
  await cat.frames(4);
  let body = new Uint8Array();
  for (;;) {
    const response = await fetch('./frame', { method: 'POST', body });
    if (!response.ok) return;
    const input = await response.json();
    if (typeof input.navigate === 'string' && input.navigate.startsWith('?')) {
      location.replace(input.navigate);
      return;
    }
    apply(input);
    const done = cat.frames(1, input.dt);
    if (cat.tool === 'toy' && input.toyDrawLocal !== false && toyCanvas && compCanvas && compCtx) {
      compCtx.clearRect(0, 0, 576, 384);
      compCtx.drawImage(canvas, 0, 0, 576, 384);
      cat.toy.render();
      compCtx.drawImage(toyCanvas, 0, 0, 576, 384);
      body = await compCanvas.convertToBlob({ type: 'image/webp', quality: 0.90 }).catch(() => compCanvas.convertToBlob({ type: 'image/png' }));
    } else {
      body = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.90));
      if (!body || !body.size) {
        body = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      }
    }
    await done;
    if (cat.errors.length || !body) throw Error(cat.errors[0] || 'frame failed');
  }
}

if (!location.search.includes('testDriver')) {
  run().catch(e => fetch('./frame', { method: 'POST', body: String(e) }).catch(() => {}));
}
