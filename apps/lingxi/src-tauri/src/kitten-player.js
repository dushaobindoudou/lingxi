// Runs inside the isolated local model page. The host sends sampled joint
// channels, never code.
// - Walking uses math.js's native Rig (3-bone hind CCD IK, planted-toe rollOff).
// - Smooth spring-damped turning with head-leads-spine & pivot stepping.
// - Anatomical, unhurried 3-stage sit <-> stand transitions (ease-in-ease-out, zero jerk).
// - Complete handcrafted 3D action library covering all 61 actions.
// - Native 3D CatToyGame when wand enters close interactive range.
import { TIDY, blend } from './play.js?v=21';
import * as mathMod from './math.js?v=21';
const {
  CAT_B, GAIT, LEGS, NEUTRAL, Rig,
  add, apply, applyDir, axisQuat, compose, cross, dot, mul, norm, scale, sub,
} = mathMod;
// Older verified kitten-v2 packs do not export CAT_E; default safely to false so models lingxi/a/b/c render.
const CAT_E = Boolean(mathMod.CAT_E);

const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = u => {
  const v = clamp(u);
  return v * v * (3 - 2 * v);
};
const span = (u, a, b) => smooth((u - a) / Math.max(1e-5, b - a));
const envelope = (u, a = 0.16, b = 0.84) => smooth(u / a) * (1 - smooth((u - b) / (1 - b)));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const lerp = (a, b, u) => a + (b - a) * u;
// Exact analytical critically-damped spring: unconditionally stable at any dt (never oscillates on slow GPU frames!).
function stepCriticallyDamped(deltaToTarget, vel, omega, dt, maxSpeed) {
  const safeDt = Math.max(1e-4, dt);
  const e0 = -deltaToTarget;
  const exp = Math.exp(-omega * safeDt);
  const c = vel + omega * e0;
  const e1 = (e0 + c * safeDt) * exp;
  let v1 = (vel - omega * c * safeDt) * exp;
  let step = e1 - e0;
  const maxStep = Math.max(0, maxSpeed) * safeDt;
  if (Math.abs(step) > maxStep) {
    step = Math.sign(step) * maxStep;
    v1 = clamp(step / safeDt, -maxSpeed, maxSpeed);
  } else {
    v1 = clamp(v1, -maxSpeed, maxSpeed);
  }
  return { step, vel: v1 };
}
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const FOV = (28 * Math.PI) / 180;
const TAN_HALF_FOV = Math.tan(FOV / 2);
const FRAME_PAD = 1.16;

const ROLL_FRONT = { angle: 0.32, start: 0.42, back: 0.42 };
const ROLL_HIND = { angle: 0.18, start: 0.46, back: 0.38 };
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
      yaw: l.yaw || 0,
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
    yaw: lerp(a.yaw || 0, b.yaw || 0, u),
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
  p.y = -0.31;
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

function footPath(u, isFront, stride, duty, lift, trail = 0) {
  if (u < duty) {
    return { z: stride * (0.5 - u / duty), y: 0, curl: 0 };
  }
  const s = (u - duty) / (1 - duty);
  let travel = smooth(s) - ((1 - duty) / duty) * s * (1 - s) * (1 - 2 * s);
  // Upstream cat.megyo.jp (v25) hind-leg gallop trail: lets the hind leg extend straight back after liftoff!
  if (!isFront && trail > 0) {
    travel -= trail * Math.sin(Math.PI * Math.pow(s, 0.65)) * (1 - s);
  }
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
  'startle', 'shake-fur', 'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig', 'sniff-floor',
  'claw-screen', 'kiss-nuzzle',
]);
const STRIKE_ACTIONS = new Set(['toy-swat', 'pounce', 'hop-catch', 'paw-reach', 'stalk-crouch']);
const LYING_ACTIONS = new Set([
  'loaf', 'curled-sleep', 'side-nap', 'purr-settle', 'belly-up', 'roll-left', 'roll-right', 'sit',
]);
const GROUNDED_PIN_ACTIONS = new Set([
  ...LYING_ACTIONS,
  'stalk-crouch', 'pounce', 'hop-catch', 'toy-swat', 'paw-reach', 'play-bow', 'bow',
  'stretch-front', 'stretch-back', 'rear-up', 'cheer', 'knead', 'claw-screen', 'kiss-nuzzle',
  'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig', 'shake-fur',
  'lick-paw', 'wash-face', 'scratch-ear', 'groom-chest', 'groom-side',
  'sniff-floor', 'hiss', 'startle', 'stand-alert', 'paw-wave',
]);

// Mirrored identically from kitten-toy-contact.ts actionCameraFraming() so desktop canvas top anchor
// and WebGPU camera pan stay 100% locked with generous ear/head headroom on every jump & rear-up!
function actionCameraFraming(actionId, progress) {
  if (!actionId) return { panY: 0, distBoost: 0 };
  const u = clamp(progress);
  const env = envelope(u, 0.08, 0.90);
  switch (actionId) {
    case 'hop-catch': {
      const air = u > 0.10 && u < 0.92 ? Math.sin(clamp((u - 0.10) / 0.82) * Math.PI) : 0;
      const lift = Math.max(air, env * 0.50);
      return { panY: 0.21 * lift, distBoost: 0.20 * lift };
    }
    case 'pounce': {
      const leap = u > 0.20 && u < 0.94 ? Math.sin(clamp((u - 0.20) / 0.74) * Math.PI) : 0;
      const lift = Math.max(leap, env * 0.35);
      return { panY: 0.16 * lift, distBoost: 0.18 * lift };
    }
    case 'rear-up':
    case 'cheer':
      return { panY: 0.15 * env, distBoost: 0.18 * env };
    case 'startle': {
      const flinch = u < 0.76 ? Math.sin(clamp(u / 0.76) * Math.PI) : 0;
      return { panY: 0.13 * Math.max(flinch, env * 0.4), distBoost: 0.16 * Math.max(flinch, env * 0.4) };
    }
    case 'claw-screen':
      return { panY: 0.09 * env, distBoost: 0.15 * env };
    case 'play-bow':
    case 'stretch-front':
    case 'stretch-back':
    case 'potty-pee':
    case 'potty-poop':
    case 'potty-squat':
      return { panY: 0.03 * env, distBoost: 0.10 * env };
    default:
      return { panY: 0, distBoost: 0 };
  }
}
// Built-in actions with dedicated 3D poses below: suppress redundant raw voxel offset stacking
// (root.position, hipC.rotation.z, spine, legs) so seated/idle poses never rock or wobble!
const HANDCRAFTED_3D_ACTIONS = new Set([
  'loaf', 'curled-sleep', 'side-nap', 'purr-settle', 'belly-up', 'roll-left', 'roll-right',
  'bow', 'play-bow', 'stretch-front', 'stretch-back', 'stalk-crouch', 'pounce', 'hop-catch',
  'paw-wave', 'paw-reach', 'cheer', 'rear-up', 'claw-screen', 'knead', 'toy-swat',
  'lick-paw', 'wash-face', 'scratch-ear', 'groom-chest', 'groom-side', 'shake-fur',
  'yawn', 'meow', 'hiss', 'startle', 'nod-yes', 'sleepy-nod', 'shake-head', 'play-peek',
  'peek-curious', 'curious-tilt', 'ear-listen', 'sniff-floor', 'sniff-air', 'head-bump',
  'affection', 'pet-head', 'kiss-nuzzle', 'pet-back', 'greeting', 'notice-you', 'look-at-you',
  'stand-alert', 'tail-greeting', 'tail-sweep', 'tail-tip', 'tail-wrap', 'tail-alert',
  'potty-dig', 'potty-squat', 'potty-poop', 'potty-pee', 'slow-blink', 'sit', 'spin',
]);

export function drive(cat) {
  const pet = cat.pet;
  const solve = pet.body.evaluate.bind(pet.body);
  const base = { ...cat.cam };
  const isKitten = Boolean(pet.info.kitten);

  // Neutralize initial off-axis watch bias so world-space bodyYaw controls facing cleanly.
  if (isKitten && typeof pet.watch === 'number') {
    pet.watch = 0;
  }

  // Switch lingxi kitten from its default belly-flat crouch (POSE.crouch) to alert upright sitting (TIDY.sit)
  // so it matches models a/b/c instead of always lying flat when idle, and widen its thick fluffy leg stance
  // so all four paws sit and stand clearly separated.
  const standBase = clonePose(TIDY.stand);
  // Relax the default upright standing tail slightly back so tall vertical tails never graze
  // the top canvas edge on model a/b/c/lingxi during standing transitions or play-bow!
  standBase.tail[0][0] -= isKitten ? 0.22 : CAT_E ? 0.14 : CAT_B ? 0.30 : 0.56;
  standBase.tail[1][0] += (isKitten || CAT_B || CAT_E) ? 0.12 : 0.04;
  if (isKitten) {
    if (typeof pet.stance === 'function') {
      pet.stance(true, true);
    }
    if (pet.base?.legs?.length >= 4) {
      pet.base.legs[0].g[0] += 0.022;
      pet.base.legs[1].g[0] -= 0.022;
      pet.base.legs[2].g[0] -= 0.014;
      pet.base.legs[3].g[0] += 0.014;
      pet.P = clonePose(pet.base);
      pet.restM = solve(pet.P).slice();
    }
    standBase.legs[0].g[0] += 0.024;
    standBase.legs[1].g[0] -= 0.024;
    standBase.legs[2].g[0] -= 0.018;
    standBase.legs[3].g[0] += 0.018;
  }

  const walkRig = new Rig(pet.info);
  const walkBlendOut = new Float32Array(pet.info.joints.length * 16);
  // Pivot around the exact centroid of the 4 standing paws so turns never swing eccentrically!
  const pawHomes = pet.body?.home;
  const rotPivot = pawHomes && pawHomes.length >= 4
    ? [
        (pawHomes[0][0] + pawHomes[1][0] + pawHomes[2][0] + pawHomes[3][0]) * 0.25,
        0,
        (pawHomes[0][2] + pawHomes[1][2] + pawHomes[2][2] + pawHomes[3][2]) * 0.25,
      ]
    : [0, 0, isKitten ? 0.04 : 0.0];
  const isCatB = isKitten || CAT_B || CAT_E;
  // Upstream cat.megyo.jp (v25) walk hind-leg refinement calibrated against 97 real cat walk clips.
  const HIND_GLIDE = 0.10;
  const HIND_SHIFT = isCatB ? 0 : 0.06;
  const RUN_TRAIL = isCatB ? 0.10 : 0;

  // Per-model biomechanically calibrated stride, lift & stance crouch matching each skeleton's real
  // limb reach (`sqrt((upper+lower)^2 - dy^2)`): guarantees planted paws NEVER hit IK reach limits
  // during walk OR full gallop across all 5 models (lingxi, a, b, c, e)!
  const baseStride = isKitten ? 0.36 : CAT_E ? 0.35 : 0.38;
  const baseLift = isKitten ? 0.060 : CAT_E ? 0.054 : (CAT_B ? 0.064 : 0.062);
  const modelCrouch = isKitten ? 0.030 : CAT_E ? 0.022 : (CAT_B ? 0.032 : 0.026);
  const frontGlideGain = CAT_E ? 0.18 : 0.24;

  // World-pinned per-leg stance state: while planted on the floor, each paw's local Z advances by
  // exact `-deltaWorld` every frame — mathematically ZERO foot slip across steady walk, agile gallop,
  // acceleration (0 -> 1), deceleration (1 -> 0), and start/stop transitions!
  const walkLegState = [0, 1, 2, 3].map(() => ({
    swing: false,
    swingU: 0,
    z: 0,
    swingStartZ: 0,
    swingStartY: 0,
    inited: false,
  }));
  let walkPendingWorld = 0;
  let walkPendingCycle = 0;
  let walkWasActive = false;

  // Exact world-space camera targeting: compensates for kitten-v2/main.js's seated handTarget()
  // so the camera frames the true center of mass (never aiming high/back at the seated head while walking,
  // which previously pushed front/hind paws off the bottom edge of the 3:2 canvas during vertical walks!).
  const urlPosePreset = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('pose') || '') : '';
  function currentHandTarget() {
    const at = pet.restHead?.at || [0, 0.64, 0];
    if (isKitten) {
      const seated = urlPosePreset === 'sit';
      const centre = seated ? at[1] - 0.18 : at[1] + (urlPosePreset === 'face' ? 0.012 : -0.003);
      const back = seated ? 0.10 : urlPosePreset === 'face' ? 0 : 0.19;
      return [at[0], centre, at[2] - back];
    }
    const sz = at[1] / 0.640;
    return [at[0], at[1] - 0.20 * sz, at[2]];
  }
  const fixedCamDist = isKitten ? 3.00 : CAT_E ? 2.74 : (CAT_B ? 2.88 : 2.66);
  const fixedCamPitch = isKitten ? 0.14 : Math.max(0.12, base.pitch);
  const sitWorldTargetY = isKitten ? 0.34 : 0.38;
  const standWorldTargetY = isKitten ? 0.30 : (CAT_B || CAT_E) ? 0.32 : 0.36;
  const sitWorldTargetZ = rotPivot[2] - 0.02;
  const standWorldTargetZ = rotPivot[2];
  const initBaseTarget = currentHandTarget();
  let liveTargetY = sitWorldTargetY;
  let liveTargetZ = sitWorldTargetZ;
  cat.cam.yaw = 0;
  cat.cam.pitch = fixedCamPitch;
  cat.cam.dist = fixedCamDist;
  cat.cam.pan = [
    rotPivot[0] - initBaseTarget[0],
    sitWorldTargetY - initBaseTarget[1],
    sitWorldTargetZ - initBaseTarget[2],
  ];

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
  let pivotMixVal = 0;
  let localHeadM = null;

  // World-space pinned 4-beat foot stepping during standing turns (adapted from kitten-v2/game.js `step()`):
  // Uses phase-crossing detection (never misses triggers even at 10-14 FPS WebGPU frame rates!) and scales
  // stepping cadence directly to |yawVel| so every paw visibly lifts, curls, and plants in sync with body rotation.
  const TURN_STEP_PHASE = [0.0, 0.5, 0.75, 0.25];
  const TURN_STEP_SWING = 0.44;
  let turnFeet = null;
  let turnStepCycle = 0;
  let turnLeadSmooth = 0;
  let lastDeltaYaw = 0;
  let frameDt = 1 / 60;

  function toWorldXZ(lx, lz, yaw) {
    const rx = lx - rotPivot[0];
    const rz = lz - rotPivot[2];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return [rotPivot[0] + rx * c + rz * s, rotPivot[2] - rx * s + rz * c];
  }
  function toLocalXZ(wx, wz, yaw) {
    const rx = wx - rotPivot[0];
    const rz = wz - rotPivot[2];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return [rotPivot[0] + rx * c - rz * s, rotPivot[2] + rx * s + rz * c];
  }

  function stepTurnFeet(dt, P, maxReach = 0.125) {
    const homes = P.legs.map((L, i) => [pet.body.home[i][0] + L.g[0], pet.body.home[i][2] + L.g[2]]);
    if (!turnFeet) {
      turnFeet = homes.map(h => ({ at: toWorldXZ(h[0], h[1], bodyYaw), swing: null }));
    }
    const yawSpeed = Math.abs(yawVel);
    const turning = yawSpeed > 0.14;
    const off = turnFeet.map((f, i) => {
      const l = toLocalXZ(f.at[0], f.at[1], bodyYaw);
      return Math.hypot(l[0] - homes[i][0], l[1] - homes[i][1]);
    });
    const need = turning || off.some(d => d > 0.016) || turnFeet.some(f => f.swing);
    if (!need) {
      turnFeet = null;
      return null;
    }
    // Lock 4-beat cadence directly to angular turning speed (~1 full cycle per ~1.55 rad of turn).
    const stepRate = turning ? clamp(yawSpeed / 1.55, 1.35, 3.2) : 2.5;
    const period = 1 / stepRate;
    const prevCycle = turnStepCycle;
    turnStepCycle += dt * stepRate;

    let airborneCount = turnFeet.reduce((acc, f) => acc + (f.swing ? 1 : 0), 0);
    return turnFeet.map((f, i) => {
      const phase = TURN_STEP_PHASE[i];
      const kPrev = Math.floor(prevCycle - phase);
      const kNow = Math.floor(turnStepCycle - phase);
      const phaseCrossed = kNow > kPrev;
      const stretched = off[i] > 0.048 && airborneCount < 2;
      if (!f.swing && ((phaseCrossed && (turning || off[i] > 0.012)) || stretched)) {
        f.swing = { from: [f.at[0], f.at[1]], start: phaseCrossed ? (kNow + phase) : turnStepCycle };
        airborneCount++;
      }
      let lift = 0;
      if (f.swing) {
        const v = clamp((turnStepCycle - f.swing.start) / TURN_STEP_SWING);
        const leadTime = period * (TURN_STEP_SWING * (1 - v) + (1 - TURN_STEP_SWING) * 0.45);
        const aheadYaw = wrap(bodyYaw + yawVel * leadTime);
        const to = toWorldXZ(homes[i][0], homes[i][1], aheadYaw);
        const stepDist = Math.hypot(to[0] - f.swing.from[0], to[1] - f.swing.from[1]);
        f.at = [lerp(f.swing.from[0], to[0], smooth(v)), lerp(f.swing.from[1], to[1], smooth(v))];
        lift = Math.sin(Math.PI * v) * clamp(0.028 + stepDist * 0.36, 0.032, 0.068);
        if (v >= 1) {
          f.at = to;
          f.swing = null;
        }
      }
      const l = toLocalXZ(f.at[0], f.at[1], bodyYaw);
      const far = Math.hypot(l[0] - homes[i][0], l[1] - homes[i][1]);
      if (far > maxReach) {
        l[0] = homes[i][0] + ((l[0] - homes[i][0]) * maxReach) / far;
        l[1] = homes[i][1] + ((l[1] - homes[i][1]) * maxReach) / far;
        f.at = toWorldXZ(l[0], l[1], bodyYaw);
      }
      return [l[0], lift, l[1], lift * 8.8];
    });
  }

  let runBlend = 0;
  let turnBend = 0;
  // World-space body rotation (0 = facing viewer/+Z, +PI/2 = screen right/+X, -PI/2 = screen left/-X).
  let bodyYaw = -0.38;
  let spinOriginYaw = null;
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

  // Leg phase coupling aligned with upstream cat.megyo.jp (v25):
  // - 4-beat walk: [0.12, 0.62, 0.50, 0.00] (FL, FR, HR, HL)
  // - Rotary gallop/bound: [0.355, 0.18, 0.855, 0.68] (measured from real feline gallop footage)
  const WALK_PHASES = [0.12, 0.62, 0.50, 0.00];
  const RUN_PHASES = [0.355, 0.18, 0.855, 0.68];
  function legPhaseFor(i, run) {
    const walkP = WALK_PHASES[i];
    const runP = RUN_PHASES[i];
    // Shortest modular phase interpolation on [0, 1)
    let diff = runP - walkP;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    return (((walkP + diff * run) % 1) + 1) % 1;
  }

  function stepWalkLegStates(deltaWorld, deltaCycle, dt, stride, duty, run, turn, active) {
    if (!active) {
      walkWasActive = false;
      for (const st of walkLegState) {
        st.inited = false;
        st.swing = false;
        st.swingU = 0;
        st.z = 0;
      }
      return;
    }
    const frontRunBias = (CAT_E ? 0.036 : 0.040) * run;
    const hindRunBias = (CAT_E ? -0.032 : -0.036) * run;
    const yawArc = clamp(turn * 0.85, -0.35, 0.35);

    if (!walkWasActive) {
      walkWasActive = true;
      // Initialize every paw cleanly at its current phase position (or neutral z=0 if starting from rest)
      // so the very first step begins cleanly without teleporting legs.
      LEGS.forEach((leg, i) => {
        const st = walkLegState[i];
        const phase = legPhaseFor(i, run);
        const u = (((gaitCycles - phase) % 1) + 1) % 1;
        const bias = leg.glide ? frontRunBias : hindRunBias;
        st.inited = true;
        if (u < duty) {
          st.swing = false;
          st.swingU = 0;
          st.z = bias + stride * (0.5 - u / duty);
        } else {
          st.swing = true;
          st.swingU = clamp((u - duty) / Math.max(0.18, 1 - duty));
          st.swingStartZ = bias - 0.5 * stride;
          st.z = st.swingStartZ + stride * smooth(st.swingU);
        }
      });
      return;
    }

    const swingSpan = Math.max(0.18, 1 - duty);
    // Expand safe half-reach smoothly during bounding gallop (matched by deeper shoulder/hip glide & athletic crouch)
    // so long expressive strides never clamp flat or induce stance-phase sliding!
    const maxSafeHalf = (isKitten ? 0.23 : CAT_E ? 0.22 : 0.24) + 0.058 * run;

    LEGS.forEach((leg, i) => {
      const st = walkLegState[i];
      const rest = walkRig.restPaw.get(leg.end);
      const baseX = rest[0] + ((NEUTRAL.paw ? NEUTRAL.paw[i] : rest[0]) - rest[0]);
      const legScale = clamp(1 - yawArc * baseX * 0.75, 0.86, 1.14);
      const legStride = stride * legScale;
      const legDeltaWorld = deltaWorld * legScale;
      const bias = leg.glide ? frontRunBias : hindRunBias;
      const frontTouchZ = bias + 0.5 * legStride;
      const rearLiftZ = bias - 0.5 * legStride;
      const phase = legPhaseFor(i, run);
      const u = (((gaitCycles - phase) % 1) + 1) % 1;

      if (!st.swing) {
        // World-pinned stance: move planted foot backward by EXACT floor displacement (-legDeltaWorld)!
        st.z -= legDeltaWorld;
        // Lift off into swing when reaching rear stance edge OR when master phase enters swing after mid-stance.
        // Guarding phase liftoff to `st.z <= bias + 0.08 * legStride` guarantees runBlend phase shifts NEVER
        // slide or double-lift a freshly planted foot!
        const phaseWantsLift = u >= duty && st.z <= bias + 0.08 * legStride;
        const reachWantsLift = st.z <= rearLiftZ + 1e-4;
        if (phaseWantsLift || reachWantsLift) {
          const overshoot = Math.max(0, rearLiftZ - st.z);
          st.swing = true;
          st.swingStartZ = clamp(st.z, -maxSafeHalf, maxSafeHalf);
          st.swingU = clamp(overshoot / Math.max(0.08, legStride), 0, 0.45);
        } else {
          st.z = clamp(st.z, -maxSafeHalf, maxSafeHalf);
        }
      } else {
        // Advance swing phase in lockstep with ground cycles (plus smooth settle if cat just braked mid-air).
        const swingStep = deltaCycle > 1e-5 ? (deltaCycle / swingSpan) : (dt * 2.8);
        st.swingU += swingStep;
        if (st.swingU >= 1) {
          // Carry sub-frame landing overshoot directly into pinned stance so touchdown frame has ZERO slip!
          const landOvershootCycle = (st.swingU - 1) * swingSpan;
          const landOvershootWorld = landOvershootCycle * (legStride / duty);
          st.swing = false;
          st.swingU = 0;
          st.z = clamp(frontTouchZ - landOvershootWorld, -maxSafeHalf, maxSafeHalf);
        } else {
          const s = clamp(st.swingU);
          const travel = smooth(s) - ((1 - duty) / duty) * s * (1 - s) * (1 - 2 * s);
          st.z = lerp(st.swingStartZ, frontTouchZ, travel);
        }
      }
    });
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

    // Athletic feline gallop/bound spine wave:
    // - At gathered phase: pronounced convex cat arch UP as front & hind paws collect underneath.
    // - At extended flight: sleek stretched feline suspension with buoyant vertical rhythm & corner banking!
    const archWave = -Math.sin(ph - 0.35);
    const bobScale = isKitten ? 0.88 : 1.0;
    const swayX = amp * bobScale * (isKitten ? 0.010 : 0.013) * Math.sin(ph - 0.55) * (1 - 0.45 * run);
    const hipRoll = amp * bobScale * 0.032 * Math.sin(ph - 0.25) * (1 - 0.4 * run) - turn * (0.14 + 0.14 * run);
    const chestRoll = shoulderRoll * 1.65 - hipRoll * 0.45;
    const spinePitch1 = amp * bobScale * (0.016 * Math.sin(2 * ph - 0.6) * (1 - 0.6 * run) + 0.155 * run * archWave);
    const spinePitch2 = amp * bobScale * (0.142 * run * archWave);
    const spinePitch3 = amp * (0.048 - 0.055 * run - 0.125 * run * archWave) - shoulderRise * 1.15 - spinePitch1 * 0.40;

    push('Spine_0', [[[0, 0, 1], hipRoll], [[1, 0, 0], amp * -0.095 * run * archWave]]);
    push('Spine_1', [[[0, 1, 0], amp * 0.036 * w * (1 - 0.45 * run) + turn * 0.20], [[1, 0, 0], spinePitch1]]);
    push('Spine_2', [[[0, 1, 0], turn * 0.26], [[1, 0, 0], spinePitch2]]);
    push('Spine_3', [[[0, 1, 0], amp * -0.046 * w * (1 - 0.45 * run) + turn * 0.28], [[0, 0, 1], chestRoll], [[1, 0, 0], spinePitch3]]);

    const netRoll = hipRoll + chestRoll;
    const netPitch = spinePitch1 + spinePitch2 + spinePitch3;
    const headPitch = amp * (-0.014 * Math.cos(frontStep - 0.72) - 0.045 * run) + (isKitten ? -0.07 : 0);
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

    const walkEarFold = clamp(
      ({ airplane: 0.34, back: 0.52 }[face.ear] || 0) + run * 0.26,
      0,
      0.85,
    );
    if (walkEarFold > 1e-4) {
      pet.ears.forEach((ear) => {
        if (!ear.fold || !ear.share) return;
        ear.bones.forEach((b, bi) => {
          push(b, [[ear.fold, walkEarFold * ear.share[bi], bi ? undefined : ear.pivot]]);
        });
      });
    }

    // Tail streams back horizontally and whips dynamically as a rudder during a high-speed gallop!
    const liftRoot = (-0.42 + 0.44 * run) * (0.4 + 0.6 * amp);
    const tipPitch = (0.14 - 0.10 * run) * (0.4 + 0.6 * amp);
    push('bone_48', [
      [[0, 0, 1], amp * 0.075 * Math.sin(ph - 0.20)],
      [[0, 1, 0], amp * 0.065 * Math.sin(ph - 0.25) - turn * (0.38 + 0.18 * run)],
      [[1, 0, 0], liftRoot + amp * (0.020 * Math.sin(2 * ph - 0.5) + 0.18 * run * Math.sin(ph - 0.85))],
    ]);
    push('Tail_0', [
      [[0, 0, 1], amp * 0.095 * Math.sin(ph - 1.10)],
      [[0, 1, 0], amp * 0.085 * Math.sin(ph - 1.15) - turn * (0.32 + 0.16 * run)],
      [[1, 0, 0], -0.05 * amp + amp * (0.018 * Math.sin(2 * ph - 1.25) + 0.16 * run * Math.sin(ph - 1.45))],
    ]);
    push('bone_50', [
      [[0, 0, 1], amp * 0.125 * Math.sin(ph - 2.00)],
      [[0, 1, 0], amp * 0.115 * Math.sin(ph - 2.05) - turn * (0.24 + 0.12 * run)],
      [[1, 0, 0], tipPitch + amp * (0.024 * Math.sin(2 * ph - 1.85) + 0.10 * run * Math.sin(ph - 2.0))],
    ]);

    const loadPhase = 2 * ph - 0.6;
    // Athletic gallop bounce: buoyant suspension rise at push-off, dropping slightly lower into crouch during stance
    // so long bounding strides retain generous limb reach and look truly springy!
    const runWave = run * (-0.010 + 0.032 * Math.sin(ph - 0.72));
    const hipHeight = amp * bobScale * (-0.012 * Math.cos(loadPhase) * (1 - 0.55 * run) + runWave);
    const effCrouch = modelCrouch + 0.012 * run;
    walkRig.solve(all, hipHeight + shoulderRise * 0.45 - amp * (effCrouch + 0.006), null, swayX);

    if (amp > 1e-4) {
      const midHeight = amp * bobScale * ((0.006 - 0.010 * Math.cos(loadPhase - 1.95)) * (1 - 0.55 * run) + run * (0.014 + 0.024 * archWave));
      const shoulderHeight = amp * bobScale * (-0.020 * Math.cos(loadPhase - 2.90) * (1 - 0.60 * run) + run * (0.008 - 0.024 * archWave));
      walkRig.slide('Spine_1', 0, (midHeight - hipHeight) * 0.5);
      walkRig.slide('Spine_2', 0, (midHeight - hipHeight) * 0.5);
      walkRig.slide('Spine_3', 0, shoulderHeight - midHeight);
      const headHeight = amp * bobScale * (0.015 * Math.cos(frontStep - 4.95) + 0.004 * Math.cos(2 * frontStep + 0.35));
      const headFwd = amp * (0.030 + 0.034 * run + 0.005 * Math.cos(frontStep - 1.82) + 0.0025 * Math.cos(2 * frontStep + 2.58));
      walkRig.slide('Spine_4', headFwd, -amp * 0.014 * (1 - 0.5 * run) + headHeight - shoulderHeight - shoulderRise * 0.45);
    }

    // Widen kitten's thick fluffy legs outward so all 4 limbs step cleanly apart.
    const lateral = isKitten ? [0.024, -0.024, -0.020, 0.020] : [-0.018, 0.018, 0.015, -0.015];
    const trail = RUN_TRAIL * run;
    const yawArc = clamp(turn * 0.85, -0.35, 0.35) * amp;
    const frontRunBias = (CAT_E ? 0.036 : 0.040) * run;
    const hindRunBias = (CAT_E ? -0.032 : -0.036) * run;

    LEGS.forEach((leg, i) => {
      const rest = walkRig.restPaw.get(leg.end);
      const other = walkRig.restPaw.get(leg.pair);
      const st = walkLegState[i];
      const baseX = rest[0] + ((NEUTRAL.paw ? NEUTRAL.paw[i] : rest[0]) - rest[0]) + (isKitten ? lateral[i] : amp * lateral[i]);
      const midZ = (rest[2] + other[2]) / 2;
      const legStride = stride * clamp(1 - yawArc * baseX * 0.75, 0.86, 1.14);
      const bias = leg.glide ? frontRunBias : hindRunBias;

      let footZ = st.inited ? st.z : 0;
      let footY = 0;
      let footCurl = 0;
      let uEff = 0;
      if (st.inited && st.swing) {
        const s = clamp(st.swingU);
        if (!leg.glide && trail > 0) {
          footZ -= legStride * trail * Math.sin(Math.PI * Math.pow(s, 0.65)) * (1 - s);
        }
        const sLift = Math.pow(s, leg.glide ? 0.76 : 0.88);
        footY = lift * (leg.glide ? 1 : 0.86) * Math.pow(Math.sin(Math.PI * sLift), 1.4);
        footCurl = Math.sin(Math.PI * Math.pow(s, 0.75));
        uEff = duty + s * (1 - duty);
      } else {
        // Planted stance: exact world-pinned Z, zero lift!
        const stanceFrac = clamp(((bias + 0.5 * legStride) - footZ) / Math.max(0.1, legStride));
        uEff = stanceFrac * duty;
      }

      const roll = rollOff(uEff, duty, leg.glide ? ROLL_FRONT : ROLL_HIND) * amp;
      const zRelPivot = midZ - rotPivot[2];
      const turnArcX = clamp(yawArc * zRelPivot * (footZ / Math.max(0.22, legStride)) * 0.55, -0.032, 0.032);
      const goal = [
        baseX + turnArcX,
        rest[1] + footY * amp,
        midZ + footZ * amp + (leg.walk ? HIND_SHIFT * amp * (1 - 0.6 * run) : 0),
      ];
      if (!leg.glide) goal[1] += amp * 0.008 * smooth(clamp((goal[2] - midZ) / (legStride * 0.5), 0, 1));
      if (roll > 1e-4) {
        const tip = walkRig.restTip.get(leg.end);
        const ry = rest[1] - tip[1];
        const rz = rest[2] - tip[2];
        goal[1] += ry * Math.cos(roll) - rz * Math.sin(roll) - ry;
        goal[2] += rz * Math.cos(roll) + ry * Math.sin(roll) - rz;
      }
      if (leg.hip) {
        const dzHind = goal[2] - midZ - HIND_SHIFT * amp * (1 - 0.6 * run);
        walkRig.slide(leg.hip, (HIND_GLIDE + 0.09 * run) * dzHind * 0.82, 0);
        walkRig.bend(leg.hip, clamp(-dzHind * (0.52 + 0.16 * run), -0.28, 0.28));
      }
      if (leg.glide) {
        const [back, down] = walkRig.level.get(leg.end);
        const effFrontGlide = frontGlideGain + 0.14 * run;
        const shoulderDz = clamp(effFrontGlide * (goal[2] - rest[2]), -0.056 - 0.016 * run, 0.056 + 0.020 * run);
        walkRig.slide(leg.root, shoulderDz + back, down + amp * scapulaLift(uEff, duty));
        // Anti-cave-in guard ONLY during lifted swing — NEVER clamp a floor-planted stance paw!
        if (footY > 0.022) {
          const sh = walkRig.position(leg.root);
          const maxWristY = sh[1] - (CAT_E ? 0.165 : isKitten ? 0.165 : 0.195);
          if (goal[1] > maxWristY) goal[1] = maxWristY;
          const minFrontZ = sh[2] - (CAT_E ? 0.18 : 0.22);
          if (goal[2] < minFrontZ) goal[2] = minFrontZ;
        }
      }
      const curl = amp * (0.48 + 0.44 * run) * footCurl + roll;
      for (let pass = 0; pass < 2; pass++) {
        walkRig.twoBone(leg.root, leg.mid, leg.end, goal, leg.bend);
        if (pass === 0) walkRig.aside(leg, goal[0]);
      }
      walkRig.point(leg, walkRig.restFoot.get(leg.end) - curl);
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

    const isLoafAct = actId === 'loaf' || actId === 'curled-sleep' || actId === 'side-nap' || actId === 'purr-settle';
    const isBellyAct = actId === 'belly-up' || actId === 'roll-left' || actId === 'roll-right';
    // Never let side-nap's voxel root.rotation.z (1.40 rad) accidentally trigger BELLY_POSE rolling!
    const bellyU = (isBellyAct
      ? actEnv
      : (!isLoafAct && Math.abs(rawRoll) > 2.2 ? smooth(clamp((Math.abs(rawRoll) - 1.6) / 1.2)) : 0)) * clipFade;
    const bellySign = actId === 'roll-left' ? -1 : rawRoll < 0 ? -1 : 1;

    const loafU = Math.max(isLoafAct ? actEnv : 0, !isBellyAct ? v('pose.loaf') : 0) * clipFade * (1 - bellyU);
    const hasCustom3D = HANDCRAFTED_3D_ACTIONS.has(actId);

    // Anatomical 3-stage sit <-> stand blend (zero sudden snapping!)
    const standFactor = clamp(Math.max(stance, dragged * 0.85)) * (1 - bellyU) * (1 - loafU * 0.9);
    let p = blendSitStand(pose, standBase, standFactor, stanceRising);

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
      const breathe = Math.sin(actU * Math.PI * 2) * 0.003 * loafU;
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
        // Relaxed grounded sphinx/lounge rest (steady, firmly planted — zero sideways wobble!).
        p.roll += 0.06 * loafU;
        p.bend[0] += 0.09 * loafU;
        p.bend[1] += 0.13 * loafU;
        p.bend[2] += 0.10 * loafU;
        p.legs[0].g[2] += 0.045 * loafU;
        p.legs[1].g[2] += 0.035 * loafU;
        actHeadPitch += 0.22 * loafU;
        actHeadRoll += 0.14 * loafU;
      } else if (actId === 'purr-settle') {
        actHeadPitch += 0.12 * loafU;
      }
    }
    if (bellyU > 1e-4) {
      p = blend(p, BELLY_POSE, bellyU);
      // Gentle happy air-knead wiggle of the tucked front paws while showing belly;
      // roll-left / roll-right add an extra playful barrel wiggle & tail swish so rolling reads distinct!
      const isRoll = actId === 'roll-left' || actId === 'roll-right';
      const pawWiggle = Math.sin(actU * Math.PI * (isRoll ? 8 : 6)) * (isRoll ? 0.028 : 0.018) * bellyU;
      p.legs[0].a[1] += pawWiggle;
      p.legs[1].a[1] -= pawWiggle;
      if (isRoll) {
        const rock = Math.sin(actU * Math.PI * 4) * bellyU;
        p.bend[1] += rock * 0.16;
        p.tail[1][1] += rock * 0.42;
        p.tail[2][1] -= rock * 0.52;
      }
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
            const leap = Math.sin(clamp((actU - 0.36) / 0.46) * Math.PI);
            const pin = smooth(clamp((actU - 0.76) / 0.12)) * (1 - smooth(clamp((actU - 0.90) / 0.10)));
            p.y += leap * 0.125 - pin * 0.045;
            p.z += (leap * 0.15 + pin * 0.08);
            p.pitch -= leap * 0.16 - pin * 0.14;
            p.legs[0].air = Math.max(p.legs[0].air, leap);
            p.legs[1].air = Math.max(p.legs[1].air, leap);
            p.legs[0].a = [0.048, -0.14, 0.33];
            p.legs[1].a = [-0.048, -0.14, 0.33];
            p.legs[0].foot = -0.22;
            p.legs[1].foot = -0.22;
            // Aerodynamic streaming tail (keeps tail tip gracefully inside canvas top!)
            p.tail[0][0] -= leap * 0.65;
            p.tail[1][0] -= leap * 0.18;
            actHeadPitch = 0.20 * pin - 0.12 * leap;
          }
          break;
        }
        case 'hop-catch': {
          // Agile, cute feline catch leap with expressive forward-reaching paws & generous head headroom!
          const crouchPhase = smooth(clamp(actU / 0.24)) * (1 - smooth(clamp((actU - 0.24) / 0.14)));
          const airPhase = actU > 0.24 && actU < 0.84 ? Math.sin(clamp((actU - 0.24) / 0.60) * Math.PI) : 0;
          p = blend(p, TIDY.crouch, crouchPhase * 0.78);
          p.y += airPhase * 0.175;
          p.pitch -= airPhase * 0.21;
          for (let i = 0; i < 2; i++) {
            const s = i === 0 ? 1 : -1;
            p.legs[i].air = Math.max(p.legs[i].air, airPhase);
            p.legs[i].a = [s * 0.055, -0.105, 0.30];
            p.legs[i].foot = -0.24;
            p.legs[i].toe = -0.18;
          }
          for (let i = 2; i < 4; i++) {
            const s = i === 2 ? -1 : 1;
            p.legs[i].air = Math.max(p.legs[i].air, airPhase * 0.85);
            p.legs[i].a = [s * 0.02, -0.24, -0.14];
            p.legs[i].foot = -0.52;
          }
          p.tail[0][0] -= airPhase * 0.58;
          p.tail[1][0] -= airPhase * 0.16;
          actHeadPitch = -0.18 * airPhase;
          break;
        }
        case 'paw-wave':
        case 'paw-reach': {
          const wave = Math.sin(actU * Math.PI * 5) * actEnv;
          p.legs[1].air = Math.max(p.legs[1].air, actEnv);
          p.legs[1].a = [
            -0.04 + (actId === 'paw-wave' ? wave * 0.075 : 0.01),
            -0.05 + Math.abs(wave) * 0.03,
            actId === 'paw-reach' ? 0.32 : 0.26,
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
          p.pitch -= actEnv * 0.22;
          p.y += actEnv * 0.035;
          for (let i = 0; i < 2; i++) {
            const s = i === 0 ? 1 : -1;
            p.legs[i].air = Math.max(p.legs[i].air, actEnv);
            p.legs[i].a = [s * 0.062, -0.085 + bounce * 0.04, 0.26];
            p.legs[i].foot = -0.42;
          }
          p.tail[0][0] -= actEnv * 0.35;
          actHeadPitch = -0.14 * actEnv;
          break;
        }
        case 'claw-screen': {
          // Two-beat theatrical claw swipe synced to performances.ts impacts (left ~35%, right ~70%)!
          p.pitch -= actEnv * 0.24;
          p.z += actEnv * 0.14;
          const s1 = smooth(clamp((actU - 0.18) / 0.16)) * (1 - smooth(clamp((actU - 0.36) / 0.16)));
          const s2 = smooth(clamp((actU - 0.52) / 0.16)) * (1 - smooth(clamp((actU - 0.72) / 0.18)));
          p.roll += (s1 - s2) * 0.14;
          p.bend[2] += (s2 - s1) * 0.22;
          p.legs[0].air = Math.max(p.legs[0].air, s1);
          p.legs[0].a = [0.08 - s1 * 0.14, 0.04 - s1 * 0.16, 0.38];
          p.legs[0].foot = -0.24;
          p.legs[1].air = Math.max(p.legs[1].air, s2);
          p.legs[1].a = [-0.08 + s2 * 0.14, 0.04 - s2 * 0.16, 0.38];
          p.legs[1].foot = -0.24;
          actEarExtra = 0.45 * actEnv;
          break;
        }
        case 'knead': {
          // Expressive rhythmic alternating front-paw biscuit-making + gentle chest sway & blissful lean!
          const kL = Math.max(0, Math.sin(actU * Math.PI * 8)) * actEnv;
          const kR = Math.max(0, -Math.sin(actU * Math.PI * 8)) * actEnv;
          const sway = Math.sin(actU * Math.PI * 4) * actEnv;
          p.legs[0].g[1] += kL * 0.095;
          p.legs[0].g[2] += kL * 0.045;
          p.legs[0].foot -= kL * 0.62;
          p.legs[1].g[1] += kR * 0.095;
          p.legs[1].g[2] += kR * 0.045;
          p.legs[1].foot -= kR * 0.62;
          p.spine[2] += (kL + kR) * 0.11;
          p.roll += sway * 0.06;
          p.y -= (kL + kR) * 0.012;
          actHeadPitch = 0.16 * actEnv + (kL + kR) * 0.05;
          actHeadRoll = sway * 0.14;
          break;
        }
        case 'toy-swat': {
          // Expressive, unmistakable 3-phase feline paw-bat synced 1:1 to life-engine's 180-200ms impact:
          //   1. Coiled wind-up (0..0.24): weight shifts back, head tilts eagerly, nearest paw lifts HIGH & curled!
          //   2. Explosive whip-swat (0.24..0.44): shoulder leans in, paw whips down & across the yarn ball!
          //   3. Cute follow-through (0.44..1.0): paw lingers slightly raised as head tracks the bouncing ball!
          const pawIdx = swatSide;
          const s = pawIdx === 0 ? 1 : -1; // 0 = Left front (+X), 1 = Right front (-X)
          const windup = smooth(clamp(actU / 0.18)) * (1 - smooth(clamp((actU - 0.18) / 0.10)));
          const strike = smooth(clamp((actU - 0.17) / 0.11)) * (1 - smooth(clamp((actU - 0.34) / 0.32)));
          const follow = smooth(clamp((actU - 0.28) / 0.16)) * (1 - smooth(clamp((actU - 0.56) / 0.36)));
          const active = Math.max(windup, strike, follow * 0.72);
          const hasAim = input.toyAim && Number.isFinite(input.toyAim.x) && Number.isFinite(input.toyAim.z);
          const aimX = hasAim ? clamp(input.toyAim.x, -0.24, 0.24) : 0;
          const aimZ = hasAim ? clamp(input.toyAim.z, 0.22, 0.52) : 0.38;
          const shoulderX = s * 0.055;
          const hitX = clamp(aimX - shoulderX, -0.20, 0.20);
          const hitZ = clamp(aimZ - 0.18, 0.18, 0.38);

          // Coiled rock back on windup -> athletic lunge forward on strike
          p.y += windup * 0.024 - strike * 0.022;
          p.z += strike * 0.068 - windup * 0.032;
          p.pitch += strike * 0.15 - windup * 0.14;
          p.roll += s * (windup * 0.14 - strike * 0.10);
          p.spine[1] += windup * 0.08 - strike * 0.06;
          p.bend[1] += s * (windup * 0.12 - strike * 0.18);
          p.bend[2] += s * (windup * 0.16 - strike * 0.26) + clamp(aimX * 0.45, -0.18, 0.18) * active;

          // Raised curled paw windup -> crisp downward-and-across whip swipe -> lingering cute hook!
          const pawY = windup > strike
            ? lerp(-0.22, -0.115, windup)
            : lerp(-0.115, -0.325, strike) + follow * 0.10;
          const pawX = windup > strike
            ? lerp(s * 0.05, s * 0.085 + hitX * 0.25, windup)
            : lerp(s * 0.085 + hitX * 0.25, hitX - s * 0.125 * Math.max(strike, follow), Math.max(strike, follow));
          const pawZ = windup > strike
            ? lerp(0.14, 0.21, windup)
            : lerp(0.21, hitZ, strike) - follow * 0.04;

          p.legs[pawIdx].air = Math.max(p.legs[pawIdx].air, active);
          p.legs[pawIdx].a = [pawX, pawY, pawZ];
          p.legs[pawIdx].foot = -0.78 * windup - 0.22 * strike - 0.45 * follow;
          p.legs[pawIdx].toe = -0.62 * windup - 0.30 * follow;
          p.legs[pawIdx].sc = -0.06 * windup + 0.12 * strike;

          p.tail[0][0] -= 0.42 * active;
          p.tail[1][1] += s * (0.28 * windup - 0.36 * strike);
          p.tail[2][1] += s * (0.42 * strike - 0.24 * windup);
          actHeadPitch = 0.26 * strike + 0.06 * windup + 0.14 * follow;
          actHeadRoll = s * (0.14 * windup - 0.12 * strike);
          actHeadYaw = clamp(aimX * 1.45 - s * 0.14 * follow, -0.58, 0.58) * active;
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
          // Tilt head sideways down toward the raised hind paw scratching rapidly beside the ear!
          const scr = Math.sin(actU * Math.PI * 16) * actEnv;
          p.legs[3].air = Math.max(p.legs[3].air, actEnv);
          p.legs[3].a = [0.085, 0.14 + scr * 0.055, 0.25];
          p.legs[3].foot = -0.62;
          p.bend[2] += 0.22 * actEnv;
          p.roll -= 0.14 * actEnv;
          actHeadRoll = -0.52 * actEnv + scr * 0.07;
          actHeadYaw = 0.36 * actEnv;
          actHeadPitch = 0.22 * actEnv;
          actEarExtra = 0.46 * actEnv;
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
          // Deep relaxed stretch-yawn: tilt head clearly up & back, chest inhales!
          const yw = Math.sin(clamp((actU - 0.10) / 0.78) * Math.PI);
          actHeadPitch = -0.42 * yw;
          p.spine[1] -= 0.10 * yw;
          p.spine[2] -= 0.08 * yw;
          p.y += 0.024 * yw;
          break;
        }
        case 'meow': {
          const mw = Math.sin(actU * Math.PI);
          actHeadPitch = -0.34 * mw;
          actHeadRoll = 0.12 * Math.sin(actU * Math.PI * 2) * actEnv;
          p.y += 0.014 * mw;
          p.tail[0][0] -= 0.45 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4) * 0.42 * actEnv;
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
          // Quick crisp flinch hop + ears pinned back (head stays well inside canvas top!)
          const flinch = Math.sin(clamp(actU / 0.55) * Math.PI);
          p.y += flinch * 0.075;
          p.z -= flinch * 0.05;
          p.spine[1] += flinch * 0.22;
          p.tail[0][0] -= flinch * 0.48;
          actEarExtra = 0.56 * actEnv;
          break;
        }
        case 'nod-yes': {
          // Unmistakable enthusiastic 2-beat cat nod: slight chin-lift -> deep crisp nod -> lift -> second nod!
          const env = envelope(actU, 0.08, 0.90);
          const wave = -Math.sin(actU * Math.PI * 4); // -1 (lift) -> +1 (deep nod) x 2 cycles
          actHeadPitch = (0.20 + wave * 0.50) * env;
          p.spine[2] += Math.max(0, wave) * 0.12 * env;
          p.spine[3] += wave * 0.10 * env;
          p.y -= Math.max(0, wave) * 0.016 * env;
          break;
        }
        case 'sleepy-nod': {
          // Slow heavy drowsy head droop, then crisp wake-up snap upward!
          const droop = actU < 0.68 ? smooth(actU / 0.68) : 1 - smooth((actU - 0.68) / 0.14);
          const snapUp = actU >= 0.78 ? Math.sin(clamp((actU - 0.78) / 0.20) * Math.PI) : 0;
          actHeadPitch = droop * 0.68 - snapUp * 0.28;
          p.spine[2] += droop * 0.14;
          p.y -= droop * 0.014;
          break;
        }
        case 'shake-head': {
          // Clear, expressive side-to-side refusal head shake (~±45 deg) with neck follow-through & ear tuck!
          const env = envelope(actU, 0.10, 0.90);
          const sw = Math.sin(actU * Math.PI * 6) * env; // 3 full crisp left-right shakes
          actHeadYaw = sw * 0.84;
          actHeadRoll = -sw * 0.16;
          p.bend[3] += sw * 0.22;
          p.bend[2] += sw * 0.10;
          actEarExtra = 0.24 * env;
          break;
        }
        case 'play-peek': {
          actHeadYaw = Math.sin(actU * Math.PI * 2) * 0.68 * actEnv;
          actHeadRoll = Math.sin(actU * Math.PI * 2) * 0.26 * actEnv;
          p.bend[2] += Math.sin(actU * Math.PI * 2) * 0.20 * actEnv;
          p.z += 0.04 * actEnv;
          break;
        }
        case 'peek-curious':
        case 'curious-tilt': {
          const tiltWave = actId === 'peek-curious' ? Math.sin(actU * Math.PI) : actEnv;
          actHeadRoll = 0.52 * tiltWave;
          actHeadYaw = 0.38 * tiltWave;
          actHeadPitch = -0.10 * tiltWave;
          p.bend[2] += 0.18 * tiltWave;
          p.z += (actId === 'peek-curious' ? 0.065 : 0.025) * tiltWave;
          break;
        }
        case 'ear-listen': {
          // Alert head-cock & forward lean listening intently, with asymmetric ear perk/swivel!
          const env = envelope(actU, 0.12, 0.86);
          const scan = Math.sin(actU * Math.PI * 2) * 0.16 * env;
          actHeadRoll = -0.44 * env;
          actHeadYaw = 0.36 * env + scan;
          actHeadPitch = -0.14 * env;
          p.bend[2] += 0.14 * env;
          p.y += 0.015 * env;
          break;
        }
        case 'slow-blink': {
          // Warm trusting slow blink with soft breath & tiny affectionate head tilt
          const bl = Math.sin(actU * Math.PI);
          actHeadPitch = 0.10 * bl;
          actHeadRoll = 0.12 * bl;
          p.y -= 0.006 * bl;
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
        case 'sit': {
          // Neat, alert upright sit ("乖乖坐下"): settled posture, soft chest breath, tail tucked gently.
          p = blend(p, TIDY.sit, actEnv * 0.92);
          p.y += Math.sin(actU * Math.PI * 2) * 0.004 * actEnv;
          p.tail[0][1] -= 0.28 * actEnv;
          p.tail[1][1] -= 0.36 * actEnv;
          actHeadPitch = -0.06 * actEnv;
          break;
        }
        case 'head-bump':
        case 'affection':
        case 'pet-head': {
          // When native pet.js is already directly tracking the user's hand on chin/crown,
          // keep clip head offsets subtle so they harmonize instead of fighting finger-follow!
          const petScale = pet.touch ? 0.32 : 1.0;
          const lean = Math.sin(actU * Math.PI) * actEnv * petScale;
          const rub = Math.sin(actU * Math.PI * 3) * actEnv * petScale;
          p.z += lean * 0.10;
          p.roll += lean * 0.08;
          actHeadRoll = 0.38 * lean + rub * 0.10;
          actHeadPitch = -0.22 * lean;
          actHeadYaw = rub * 0.22;
          break;
        }
        case 'kiss-nuzzle': {
          // Warm close-up nuzzle synced to performances.ts kiss beat (~50% progress): leans close & tilts affectionately!
          const petScale = pet.touch ? 0.35 : 1.0;
          const kissPeak = Math.sin(clamp((actU - 0.10) / 0.78) * Math.PI) * actEnv * petScale;
          p.z += kissPeak * 0.16;
          p.pitch += kissPeak * 0.07;
          actHeadRoll = 0.34 * kissPeak;
          actHeadPitch = -0.18 * kissPeak;
          p.tail[0][0] -= 0.42 * kissPeak;
          break;
        }
        case 'pet-back': {
          // Cozy bliss lean into back-petting — works naturally whether seated OR standing
          // without forcing a seated cat to pop up onto all four paws!
          const gentle = Math.sin(actU * Math.PI) * actEnv;
          p.spine[1] += (stance > 0.5 ? 0.24 : 0.16) * gentle;
          p.spine[2] += (stance > 0.5 ? 0.18 : 0.12) * gentle;
          p.y += (stance > 0.5 ? 0.024 : 0.014) * gentle;
          p.tail[0][0] -= 0.46 * gentle;
          p.tail[2][1] += Math.sin(actU * Math.PI * 3) * 0.28 * gentle;
          if (!pet.touch) {
            actHeadPitch = -0.18 * gentle;
            actHeadRoll = 0.16 * gentle;
          }
          break;
        }
        case 'greeting':
        case 'notice-you':
        case 'look-at-you': {
          const lift = Math.sin(actU * Math.PI);
          actHeadPitch = -0.34 * lift;
          actHeadRoll = (actId === 'notice-you' ? -0.22 : 0.24) * lift;
          actHeadYaw = (actId === 'look-at-you' ? Math.sin(actU * Math.PI * 2) * 0.18 : 0.14 * lift);
          p.y += 0.018 * lift;
          p.z += 0.03 * lift;
          p.tail[0][0] -= 0.55 * actEnv;
          p.tail[1][1] += Math.sin(actU * Math.PI * 4) * 0.42 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4 - 0.6) * 0.55 * actEnv;
          if (actId === 'greeting') {
            p.legs[0].air = Math.max(p.legs[0].air, lift * 0.65);
            p.legs[0].a = [0.04, -0.14, 0.24];
            p.legs[0].foot = -0.36;
          }
          break;
        }
        case 'stand-alert': {
          p.y += 0.028 * actEnv;
          p.tail[0][0] -= 0.72 * actEnv;
          p.tail[1][0] -= 0.22 * actEnv;
          actHeadPitch = -0.24 * actEnv;
          break;
        }
        case 'tail-greeting': {
          // Tall friendly question-mark tail swaying happily + bright greeting look!
          const sw = Math.sin(actU * Math.PI * 4) * actEnv;
          p.tail[0][0] -= 0.92 * actEnv;
          p.tail[0][1] += sw * 0.55;
          p.tail[1][0] -= 0.35 * actEnv;
          p.tail[1][1] += Math.sin(actU * Math.PI * 4 - 0.6) * 0.78 * actEnv;
          p.tail[2][0] += 0.62 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4 - 1.2) * 0.95 * actEnv;
          actHeadPitch = -0.14 * actEnv;
          actHeadRoll = 0.14 * actEnv;
          break;
        }
        case 'tail-sweep': {
          const sw = Math.sin(actU * Math.PI * 4) * actEnv;
          p.tail[0][1] += sw * 0.65;
          p.tail[1][1] += Math.sin(actU * Math.PI * 4 - 0.7) * 0.85 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 4 - 1.4) * 1.05 * actEnv;
          break;
        }
        case 'tail-tip': {
          const flick = Math.sin(actU * Math.PI * 8) * actEnv;
          p.tail[0][1] += flick * 0.28;
          p.tail[1][1] += Math.sin(actU * Math.PI * 8 - 0.5) * 0.62 * actEnv;
          p.tail[2][1] += flick * 1.15;
          p.tail[2][0] += Math.abs(flick) * 0.42;
          break;
        }
        case 'tail-wrap': {
          p.tail[0][1] -= 0.92 * actEnv;
          p.tail[1][1] -= 1.05 * actEnv;
          p.tail[2][1] -= 0.95 * actEnv;
          p.tail[2][0] += 0.25 * actEnv;
          actHeadRoll = -0.10 * actEnv;
          break;
        }
        case 'tail-alert': {
          const vib = Math.sin(actU * Math.PI * 8) * actEnv;
          p.tail[0][0] -= 1.05 * actEnv;
          p.tail[0][1] += vib * 0.34;
          p.tail[1][0] -= 0.25 * actEnv;
          p.tail[1][1] += Math.sin(actU * Math.PI * 8 - 0.5) * 0.55 * actEnv;
          p.tail[2][1] += Math.sin(actU * Math.PI * 8 - 1.0) * 0.72 * actEnv;
          actHeadPitch = -0.16 * actEnv;
          break;
        }
        case 'potty-dig': {
          // Authentic litter-burying front-paw raking right along the floor (ground coords `g`, never floating in mid-air!)
          const cyc = actU * Math.PI * 6;
          const rakeL = Math.max(0, Math.sin(cyc)) * actEnv;
          const liftL = Math.max(0, Math.cos(cyc)) * actEnv * 0.50;
          const rakeR = Math.max(0, -Math.sin(cyc)) * actEnv;
          const liftR = Math.max(0, -Math.cos(cyc)) * actEnv * 0.50;
          p.y -= (CAT_E ? 0.015 : 0.026) * actEnv;
          p.pitch += (CAT_E ? 0.06 : 0.10) * actEnv;
          p.spine[1] += 0.06 * actEnv;
          p.legs[0].g[0] += 0.014 * actEnv;
          p.legs[0].g[1] += liftL * 0.036;
          p.legs[0].g[2] += (0.065 - rakeL * 0.135) * actEnv;
          p.legs[0].foot -= liftL * 0.45;
          p.legs[1].g[0] -= 0.014 * actEnv;
          p.legs[1].g[1] += liftR * 0.036;
          p.legs[1].g[2] += (0.065 - rakeR * 0.135) * actEnv;
          p.legs[1].foot -= liftR * 0.45;
          p.tail[0][0] -= 0.12 * actEnv;
          actHeadPitch = 0.34 * actEnv;
          break;
        }
        case 'potty-squat':
        case 'potty-poop': {
          // Authentic arched-back feline deep poop squat:
          // Keep net pitch at shoulders negative (-0.70 + 0.50 = -0.20) so shoulders stay HIGH at standing height
          // and front legs stand STRAIGHT & solidly planted on the floor (zero T-Rex folding!), while hips drop deep,
          // lumbar back arches cleanly UP, hind heels drop low & wide, and tail lifts clearly high away from rump!
          const sq = envelope(actU, 0.14, 0.88);
          const strainWin = smooth(clamp((actU - 0.40) / 0.12)) * (1 - smooth(clamp((actU - 0.76) / 0.12)));
          const strain = Math.sin(actU * Math.PI * 8) * 0.007 * strainWin;
          const hipDrop = CAT_E ? 0.19 : isKitten ? 0.21 : 0.22;
          p.y -= hipDrop * sq + strain;
          p.pitch -= (CAT_E ? 0.66 : 0.72) * sq;
          p.spine[0] += 0.18 * sq;
          p.spine[1] += 0.20 * sq + strain * 1.4;
          p.spine[2] += 0.12 * sq;
          p.spine[3] -= 0.16 * sq;
          // Front paws positioned directly underneath the upright shoulders -> straight vertical braced front legs!
          p.legs[0].g[0] += 0.016 * sq;
          p.legs[1].g[0] -= 0.016 * sq;
          p.legs[0].g[2] -= (CAT_E ? 0.085 : 0.105) * sq;
          p.legs[1].g[2] -= (CAT_E ? 0.085 : 0.105) * sq;
          // Hind legs drop heels low & step forward-and-wide into a stable deep squat
          p.legs[2].g[0] -= 0.042 * sq;
          p.legs[3].g[0] += 0.042 * sq;
          p.legs[2].g[1] -= (CAT_E ? 0.062 : 0.072) * sq;
          p.legs[3].g[1] -= (CAT_E ? 0.062 : 0.072) * sq;
          p.legs[2].g[2] += (CAT_E ? 0.105 : 0.125) * sq;
          p.legs[3].g[2] += (CAT_E ? 0.105 : 0.125) * sq;
          p.legs[2].foot += 0.72 * sq;
          p.legs[3].foot += 0.72 * sq;
          p.legs[2].toe -= 0.12 * sq;
          p.legs[3].toe -= 0.12 * sq;
          // Lift tail clearly UP & clear away from rump (compensating for negative pelvis pitch!)
          p.tail[0][0] += 0.46 * sq;
          p.tail[1][0] += 0.26 * sq;
          p.tail[2][0] += 0.18 * sq;
          if (actId === 'potty-poop') {
            const lookBack = smooth(clamp((actU - 0.16) / 0.18)) * (1 - smooth(clamp((actU - 0.84) / 0.14)));
            p.bend[1] -= 0.12 * lookBack;
            p.bend[2] -= 0.18 * lookBack;
            p.bend[3] -= 0.20 * lookBack;
            actHeadYaw = -0.88 * lookBack;
            actHeadPitch = 0.16 * sq;
            actHeadRoll = -0.09 * lookBack;
            actEarExtra = 0.24 * sq + 0.12 * strainWin;
          }
          break;
        }
        case 'potty-pee': {
          // Authentic feline low-hip flat pee squat (BOTH hind paws planted wide & deep, front paws braced
          // straight upright, sleek flat back sloping down toward lowered rump, tail lifted gently clear of stream!).
          const sq = envelope(actU, 0.14, 0.88);
          const quiver = Math.sin(actU * Math.PI * 10) * 0.08 * sq;
          const hipDrop = CAT_E ? 0.16 : isKitten ? 0.175 : 0.185;
          p.y -= hipDrop * sq;
          p.pitch -= (CAT_E ? 0.40 : 0.44) * sq;
          p.spine[0] += 0.08 * sq;
          p.spine[1] += 0.07 * sq;
          p.spine[2] += 0.04 * sq;
          p.spine[3] -= 0.06 * sq;
          // Straight vertical planted front legs beneath shoulders
          p.legs[0].g[0] += 0.015 * sq;
          p.legs[1].g[0] -= 0.015 * sq;
          p.legs[0].g[2] -= (CAT_E ? 0.048 : 0.060) * sq;
          p.legs[1].g[2] -= (CAT_E ? 0.048 : 0.060) * sq;
          // Both hind heels drop low & wide
          p.legs[2].g[0] -= 0.038 * sq;
          p.legs[3].g[0] += 0.038 * sq;
          p.legs[2].g[1] -= (CAT_E ? 0.050 : 0.060) * sq;
          p.legs[3].g[1] -= (CAT_E ? 0.050 : 0.060) * sq;
          p.legs[2].g[2] += (CAT_E ? 0.082 : 0.102) * sq;
          p.legs[3].g[2] += (CAT_E ? 0.082 : 0.102) * sq;
          p.legs[2].foot += 0.60 * sq;
          p.legs[3].foot += 0.60 * sq;
          p.legs[2].toe -= 0.10 * sq;
          p.legs[3].toe -= 0.10 * sq;
          // Tail raised gently backward/upward clear of the pee stream
          p.tail[0][0] += 0.12 * sq;
          p.tail[1][0] += 0.18 * sq;
          p.tail[2][0] += 0.16 * sq;
          p.tail[2][1] += quiver;
          const lookBack = smooth(clamp((actU - 0.16) / 0.18)) * (1 - smooth(clamp((actU - 0.84) / 0.14)));
          p.bend[2] -= 0.14 * lookBack;
          p.bend[3] -= 0.18 * lookBack;
          actHeadYaw = -0.78 * lookBack;
          actHeadPitch = 0.12 * sq;
          actHeadRoll = -0.08 * lookBack;
          actEarExtra = 0.20 * sq;
          break;
        }
        default:
          break;
      }
    }

    // Only apply raw voxel clip offsets when the current action does NOT have a dedicated 3D pose,
    // avoiding double-stacked sway/wobble on built-in seated & idle animations.
    const voxelBlend = hasCustom3D ? 0 : nonBellyFade;

    p.y += v('root.position.y') * 0.032 * voxelBlend - v('pose.loaf') * 0.02 * voxelBlend + dragged * 0.05;
    p.z += v('root.position.z') * 0.028 * voxelBlend;
    p.pitch -= dragged * 0.12;
    p.roll += v('hipC.rotation.z') * 0.65 * voxelBlend;
    p.bend[1] += (v('spine1.rotation.y') + curl * 0.55) * voxelBlend;
    p.spine[0] += (v('spine1.rotation.x') - stretch * 0.24) * voxelBlend;
    p.spine[1] += (v('spine2.rotation.x') + stretch * 0.32) * voxelBlend;

    for (let j = 0; j <= 6; j++) {
      const segment = p.tail[Math.min(2, Math.floor(j / 2.5))];
      segment[0] += v('tail' + j + '.rotation.x') * 0.48 * voxelBlend;
      segment[1] += v('tail' + j + '.rotation.y') * 0.48 * voxelBlend;
    }

    for (let i = 0; i < 4; i++) {
      const leg = p.legs[i];
      const isFront = i < 2;
      const side = (isFront ? i % 2 : i === 2 ? 1 : 0) ? 'R' : 'L';
      const upper = v(isFront ? 'upperF' + side + '.rotation.x' : 'thigh' + side + '.rotation.x');
      const lower = v(isFront ? 'lowerF' + side + '.rotation.x' : 'shin' + side + '.rotation.x');
      const grooming = i === 0 ? Math.max(v('groom.paw'), v('groom.wash')) * voxelBlend : 0;

      leg.g[0] += v(isFront ? 'pawF' + side + '.rotation.z' : 'thigh' + side + '.rotation.z') * 0.10 * voxelBlend;
      leg.g[1] += Math.abs(upper) * 0.13 * voxelBlend + grooming * 0.24 + dragged * (isFront ? 0.04 : -0.02);
      leg.g[2] += (-upper * 0.081 - lower * 0.045) * voxelBlend;
      leg.foot += (v(isFront ? 'pawF' + side + '.rotation.x' : 'foot' + side + '.rotation.x') * 0.65 + lower * 0.42) * voxelBlend + grooming * 0.62 - dragged * 0.35;
    }

    // Real world-space pinned 4-beat foot stepping + weight shift + head-leads-spine C-curve during standing turns!
    // Only run stepTurnFeet when walkMix is low (< 0.45) so pivot stepping and walkRig never double-step together.
    const canTurnStep = standFactor > 0.46 && walkMix < 0.45 && dragged < 0.1 && bellyU < 0.05 && loafU < 0.05 && !STRIKE_ACTIONS.has(actId);
    let activeFeet = options.feet || null;
    if (canTurnStep) {
      const turnStepping = stepTurnFeet(frameDt, p, 0.125);
      if (turnStepping) {
        activeFeet = turnStepping;
        // Shift shoulder & hip weight onto the supporting legs as each paw lifts (exact game.js biomechanics).
        const fore = turnStepping[0][1] - turnStepping[1][1];
        const hind = turnStepping[3][1] - turnStepping[2][1];
        p.roll -= 0.48 * fore;
        p.bend[0] += 0.50 * hind;
        p.bend[2] -= 0.45 * fore;
        const dip = turnStepping[0][1] + turnStepping[1][1];
        p.spine[2] += 0.34 * dip;
        p.spine[3] -= 0.25 * dip;
        p.legs[0].sc -= 1.6 * fore;
        p.legs[1].sc += 1.6 * fore;
      }
    } else if (turnFeet) {
      turnFeet = null;
    }

    // Head-leads-body anticipation (engages immediately even while rising from sit!) & graceful spine C-curve + tail counter-balance!
    const headLeadGain = (1 - walkMix) * (1 - bellyU) * (1 - loafU);
    const turnBodyGain = smooth(clamp((standFactor - 0.28) / 0.36)) * headLeadGain;
    if (Math.abs(turnLeadSmooth) > 1e-4 && turnBodyGain > 1e-4) {
      const lead = turnLeadSmooth * turnBodyGain;
      p.bend[1] += lead * 0.18;
      p.bend[2] += lead * 0.24;
      p.bend[3] += lead * 0.26;
      p.tail[0][1] -= lead * 0.28;
      p.tail[1][1] -= lead * 0.34;
      p.tail[2][1] -= lead * 0.26;
    }

    const extra = [...(options.extra || [])];
    const gaze = { ...options.gaze };
    // Map all 30 built-in expression face layers (eye, ear, symbol) into subtle, alive 3D attitude!
    const exprPitch = (face.eye === 'tearful' ? 0.12 : 0)
      + (face.symbol === 'exclaim' ? -0.12 : face.symbol === 'sleep' ? 0.16 : 0);
    const exprYaw = face.eye === 'side' ? 0.34 : 0;
    const exprRoll = (face.symbol === 'question' ? 0.18 : face.symbol === 'heart' ? 0.10 : 0)
      + (face.eye === 'wink-left' ? 0.14 : face.eye === 'wink-right' ? -0.14 : 0)
      + (face.eye === 'happy' || face.eye === 'heart' ? 0.07 : 0);
    const exprEar = (face.symbol === 'anger' ? 0.38 : face.symbol === 'sweat' ? 0.16 : 0)
      + (face.eye === 'tearful' ? 0.24 : 0);

    gaze.pitch -= clamp(
      (v('head.rotation.x') + v('neck1.rotation.x') + v('neck2.rotation.x') + v('groom.paw') * 0.36 - v('nose.position.y') * 0.08) * voxelBlend
      + actHeadPitch
      + exprPitch
      + (isKitten ? stance * 0.10 : 0),
      -0.85,
      0.85,
    );
    const walkYawPull = walkMix * (0.0 - (gaze.yaw || 0)) * 0.82;
    const headLeadYaw = clamp(turnLeadSmooth * 0.78 * headLeadGain, -0.82, 0.82);
    gaze.yaw += clamp(
      (v('head.rotation.y') + v('neck1.rotation.y') + v('groom.wash') * 0.3) * voxelBlend
      + walkYawPull
      + actHeadYaw
      + exprYaw
      + headLeadYaw
      + turnBend * 0.28 * (1 - walkMix)
      + bellyU * -0.28 * bellySign,
      -1.18,
      1.18,
    );
    extra.push(['Head_0', [0, 0, 1], v('head.rotation.z') * voxelBlend + actHeadRoll + exprRoll - bellyU * 0.32 * bellySign]);
    // Anatomically calibrated ear folding: ALWAYS uses pet.js's exact ear.fold axis, ear.pivot & ear.share
    // across all ear bones with non-negative angles, and caps combined fold with native petting (ear.f)
    // so catB/catC/lingxi ears NEVER kink, invert inward, or bulge the crown skin!
    const faceEarFold = { airplane: 0.38, back: 0.56 }[face.ear] || 0;
    pet.ears.forEach((ear, i) => {
      if (!ear.fold || !ear.share) return;
      const voxelEar = hasCustom3D ? 0 : Math.abs(v(i ? 'earR.rotation.z' : 'earL.rotation.z')) * 0.45;
      const earListenFold = actId === 'ear-listen' ? (i === 0 ? 0.08 * actEnv : 0.44 * actEnv) : 0;
      const desiredFold = clamp(
        faceEarFold + Math.max(0, actEarExtra) + Math.max(0, exprEar) + earListenFold + voxelEar,
        0,
        0.95,
      );
      const alreadyFolded = (ear.f || 0) * 1.35;
      const addFold = Math.max(0, Math.min(1.05, desiredFold) - alreadyFolded);
      if (addFold > 1e-4) {
        const axis = localHeadM ? norm(applyDir(localHeadM, ear.fold)) : ear.fold;
        ear.bones.forEach((b, bi) => {
          extra.push([b, axis, addFold * ear.share[bi], bi ? undefined : ear.pivot]);
        });
      }
    });

    const duty = GAIT.duty - 0.24 * runBlend;
    const stride = baseStride * (1 + 0.34 * runBlend);
    const lift = baseLift * (1 + 0.62 * runBlend);

    let matrices;
    if (walkMix >= 0.999) {
      matrices = solveWalkRig(gaitCycles, stride, duty, lift, runBlend, turnBend, face, smoothOffsets, 1);
    } else {
      const baseMatrices = solve(p, { ...options, feet: activeFeet, gaze, extra });
      const dx = v('root.position.x') * 0.03 * voxelBlend;
      // Playful grounded side-belly expose (~85 deg around low floor pivot y=0.13) instead of stiff upside-down tipping!
      const effRoll = bellyU > 1e-4
        ? bellySign * bellyU * 1.48
        : isLoafAct || hasCustom3D
          ? 0
          : clamp(rawRoll, -0.22, 0.22) * clipFade;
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

    const isTailClip = actId === 'tail-greeting' || actId === 'tail-alert' || actId === 'tail-tip' || actId === 'tail-wrap' || actId === 'tail-sweep';
    const ph = isTailClip ? actU * Math.PI * 4 : gaitCycles * Math.PI * 2;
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
      const tailWaveGain = isTailClip ? (actId === 'tail-tip' ? 2.4 : actId === 'tail-wrap' ? 0.4 : 1.9) * actEnv : 1;
      const tailCurlBase = isTailClip
        ? (actId === 'tail-greeting' ? 0.55 * along * actEnv : actId === 'tail-wrap' ? -0.35 * along * actEnv : 0.18 * along * actEnv)
        : (0.30 - 0.14 * runBlend) * along;
      const curlAngle = tailCurlBase + 0.042 * tailWaveGain * Math.sin(2 * ph - 2.35 - 0.45 * (k - 2));
      const wrapBias = actId === 'tail-wrap' ? -0.45 * along * actEnv : 0;
      const swayAngle = wrapBias + (0.14 + 0.06 * along) * tailWaveGain * Math.sin(ph - 2.45 - 0.55 * (k - 2)) - turnBend * 0.18;
      M = mul(rotAbout(pivot, axisX, curlAngle), M);
      M = mul(rotAbout(pivot, axisY, swayAngle), M);
      pts.push(apply(M, T.r[k + 1]));
    }
    kinTailPts = pts;
    return matrices;
  };

  const update = pet.update.bind(pet);
  pet.update = (dtArg, pointerArg, ...rest) => {
    // Restore pet.headM to unrotated local space before pet.update() runs pet.over() ray hits,
    // because we rotate pet.headM into world space after update() for kitten-v2's fur-combing shader!
    if (localHeadM && pet.headM && pet.headM.length === localHeadM.length) {
      pet.headM.set(localHeadM);
    }
    const allowPointerTouch = stance < 0.25 && walkMixVal < 0.05 && dragged < 0.1 && !STRIKE_ACTIONS.has(input.action?.id || '');
    // Inverse-rotate incoming pointer ray into the cat's local unrotated space so petting
    // hit-tests and eye/head gaze remain 100% accurate at every world-space bodyYaw!
    const localPointer = pointerArg && pointerArg.ray
      ? {
          ...pointerArg,
          present: Boolean(pointerArg.present) && allowPointerTouch,
          ray: inverseRotateRayY(pointerArg.ray, bodyYaw, rotPivot),
        }
      : pointerArg;
    // Prevent casual pass-through mouseovers from accidentally triggering paw-yank annoyance
    // while moving the cursor toward the head/chin; active petting mode still allows full tactile play.
    if (!input.petting && pet.paw) {
      for (const pw of pet.paw) {
        if (!pw.up) pw.dwell = Math.min(pw.dwell, 0.03);
      }
    }
    const world = update(dtArg, localPointer, ...rest);
    if (!input.petting && pet.annoy > 0 && (pet.part === 'paw' || pet.part === 'tail')) {
      pet.annoy *= Math.exp(-dtArg * 6.0);
    }
    const eye = input.face?.eye;
    const brow = input.face?.brow;
    const sym = input.face?.symbol;
    world.lid = clamp(Math.max(
      world.lid,
      input.blink ? 1 : 0,
      smoothOffsets['face.blink'] || 0,
      actLidOverride,
      sym === 'sleep' ? 0.78 : 0,
      brow === 'furrow' ? 0.28 : 0,
      ({
        closed: 1,
        happy: 0.74,
        heart: 0.70,
        half: 0.50,
        tearful: 0.38,
        soft: 0.24,
        side: 0.12,
        slit: 0,
        round: 0,
        wide: 0,
        sparkle: 0,
        'wink-left': 0.54,
        'wink-right': 0.54,
      })[eye] || 0,
    ));

    if (
      stance > 0.01
      || Math.abs(stanceVel) > 0.01
      || dragged > 0.01
      || camMoving
      || pivotMixVal > 0.01
      || Boolean(turnFeet)
      || Boolean(input.action?.id)
      || Math.abs(smoothOffsets['root.rotation.z'] || 0) > 0.05
    ) {
      world.busy = true;
    }

    // Also drive the flexible tail chain kinematically during dedicated tail-expression clips
    // so tail-greeting / tail-alert / tail-tip / tail-wrap / tail-sweep read clearly even while seated!
    const actTailId = input.action?.id || '';
    const isTailAction = actTailId === 'tail-greeting' || actTailId === 'tail-alert' || actTailId === 'tail-tip' || actTailId === 'tail-wrap' || actTailId === 'tail-sweep';
    const tailKinWeight = Math.max(walkMixVal > 0.005 ? smooth(clamp(walkMixVal * 1.4)) : 0, isTailAction ? 0.92 : 0);
    if (tailKinWeight > 0.005 && kinTailBases && kinTailPts) {
      const T = pet.tail;
      const blendW = tailKinWeight;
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

    // Keep pet.headM synchronized even when walkRig drove world.matrices directly (walkMix >= 0.999),
    // and snapshot unrotated localHeadM before applying world-space bodyYaw rotation so fur-combing
    // and ear.fold axes stay 100% accurate at every bodyYaw angle!
    if (walkMixVal >= 0.999 && pet.headM && world.matrices && pet.info?.head) {
      const hj = pet.info.head.joint * 16;
      pet.headM.set(world.matrices.subarray(hj, hj + 16));
      if (isKitten) {
        const at = apply(pet.headM, pet.info.head.centre);
        for (let j = 0; j < 3; j++) {
          for (let k = 0; k < 12; k += 4) pet.headM[k + j] *= 1.42;
          pet.headM[12 + j] = at[j] + (pet.headM[12 + j] - at[j]) * 1.42;
        }
      }
    }
    if (pet.headM) localHeadM = pet.headM.slice();

    // Rotate the cat's entire skeleton, headM & flexible tail in world space around Y!
    // Camera & studio lighting stay fixed so turning looks like the cat turning, never a spinning camera.
    if (Math.abs(bodyYaw) > 1e-5) {
      rotateMatricesY(world.matrices, bodyYaw, rotPivot);
      if (pet.tailM) rotateMatricesY(pet.tailM, bodyYaw, rotPivot);
      if (pet.headM) rotateMatricesY(pet.headM, bodyYaw, rotPivot);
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
    const safeDt = Math.max(0.008, Math.min(0.18, dt || 1 / 60));
    frameDt = safeDt;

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
      if (actU < 0.15) {
        if (input.toyAim && Number.isFinite(input.toyAim.x) && Math.abs(input.toyAim.x) > 0.025) {
          // Pick the front paw on the same side as the yarn ball (+X = Left paw 0, -X = Right paw 1)!
          swatSide = input.toyAim.x >= 0 ? 0 : 1;
        } else {
          swatSide = 1 - swatSide;
        }
      }
      lastActionKey = `${actId}:${actU < 0.15 ? 'start' : 'run'}`;
    } else if (!actId) {
      lastActionKey = '';
    }
    const isSpinning = actId === 'spin';
    const isLyingAct = LYING_ACTIONS.has(actId) || Boolean(input.nap);
    const isGroundedPin = GROUNDED_PIN_ACTIONS.has(actId) && actU < (actId === 'toy-swat' ? 0.72 : 0.96);
    const isStrikeAct = STRIKE_ACTIONS.has(actId) && actU < (actId === 'toy-swat' ? 0.72 : 0.94);
    const wantWalk = isSpinning
      ? 1
      : (isStrikeAct || isGroundedPin || isLyingAct)
        ? 0
        : typeof input.walk === 'number' ? clamp(input.walk) : (input.walk ? 1 : 0);
    const wantStandAction = STAND_ACTIONS.has(actId) && actU < 0.96 ? 1 : 0;
    const targetStance = isLyingAct && !input.dragged
      ? 0
      : clamp(Math.max(wantWalk > 0.04 ? 1 : 0, input.stand ? 1 : 0, wantStandAction, input.dragged ? 1 : 0));

    if (targetStance > stance + 0.01) stanceRising = true;
    else if (targetStance < stance - 0.01) stanceRising = false;

    // Analytical critically-damped S-curve spring: responsive rise (~0.44s), unhurried cozy sit (~0.95s),
    // unconditionally stable even at 180-400ms frame stalls.
    const stOmega = stanceRising ? 6.8 : 3.8;
    const stMaxSpeed = stanceRising ? 2.4 : 1.15;
    const stStep = stepCriticallyDamped(targetStance - stance, stanceVel, stOmega, safeDt, stMaxSpeed);
    stanceVel = stStep.vel;
    stance = clamp(stance + stStep.step, 0, 1);
    if (Math.abs(targetStance - stance) < 0.002 && Math.abs(stanceVel) < 0.015) {
      stance = targetStance;
      stanceVel = 0;
    }

    // WalkMix engages crisply as stance passes 0.62 -> 0.78 (matching kitten-renderer's 0.78 translation gate!)
    // so from the very first translated pixel, walkRig is at 100% with world-pinned paws (ZERO start skating!).
    const targetWalkMix = wantWalk > 0.06 ? smooth(clamp((stance - 0.62) / 0.16)) * wantWalk : 0;
    const mixRate = (isStrikeAct || isGroundedPin) ? 32 : (targetWalkMix > walkMixVal ? 28 : 18);
    walkMixVal += (targetWalkMix - walkMixVal) * (1 - Math.exp(-safeDt * mixRate));
    if (walkMixVal < 0.002 && targetWalkMix === 0) walkMixVal = 0;

    const targetDragged = input.dragged ? 1 : 0;
    dragged += (targetDragged - dragged) * (1 - Math.exp(-safeDt * 10));

    const speedRun = Number.isFinite(input.speed) ? clamp((input.speed - 1.35) / 1.15) : 0;
    const explicitRun = Number.isFinite(input.run) ? clamp(input.run) : 0;
    const targetRun = wantWalk > 0.08 ? Math.max(speedRun, explicitRun) : 0;
    runBlend += (targetRun - runBlend) * (1 - Math.exp(-safeDt * 8));

    // 1. Update world-space bodyYaw FIRST so camera framing and gait odometer react in exact single-frame lockstep!
    // Never spin a lying/sleeping cat in place, and never spin while rising (`stance < 0.35`).
    const prevBodyYaw = bodyYaw;
    let targetBodyYaw;
    if (isSpinning) {
      if (spinOriginYaw === null) spinOriginYaw = bodyYaw;
      targetBodyYaw = wrap(spinOriginYaw + smooth(actU) * Math.PI * 2);
      gaitCycles += safeDt * 1.45;
    } else if (isLyingAct && !input.dragged) {
      spinOriginYaw = null;
      targetBodyYaw = bodyYaw;
    } else if (Number.isFinite(input.heading) && (wantWalk > 0.04 || (input.stand && !Number.isFinite(input.turnHeading)))) {
      spinOriginYaw = null;
      // Walking & brief mid-walk pauses lock body orientation to exact travel direction (full 360 deg).
      targetBodyYaw = wrap(Math.PI / 2 - input.heading);
      if (Math.abs(Math.sin(targetBodyYaw)) > 0.16) rearSide = Math.sin(targetBodyYaw) >= 0 ? 1 : -1;
    } else if (Number.isFinite(input.turnHeading)) {
      spinOriginYaw = null;
      targetBodyYaw = wrap(Math.PI / 2 - input.turnHeading);
      if (Math.abs(Math.sin(targetBodyYaw)) > 0.18) rearSide = Math.sin(targetBodyYaw) >= 0 ? 1 : -1;
    } else {
      spinOriginYaw = null;
      // Cozy 3/4 front-facing idle angle on whichever side the cat was already facing.
      const idleSide = Math.abs(bodyYaw) > 0.08 && Math.abs(bodyYaw) < Math.PI - 0.08
        ? (bodyYaw < 0 ? -1 : 1)
        : rearSide;
      targetBodyYaw = idleSide * 0.38;
    }

    // Shortest turn arc on S^1, with a front-facing preference on near-180 left <-> right reversals.
    const rawDeltaYaw = wrap(targetBodyYaw - bodyYaw);
    const dYaw = (
      Math.abs(Math.abs(rawDeltaYaw) - Math.PI) < 0.38
      && Math.abs(bodyYaw) < 2.05
      && Math.abs(targetBodyYaw) < 2.05
    )
      ? (targetBodyYaw - bodyYaw)
      : rawDeltaYaw;
    lastDeltaYaw = dYaw;

    // Smooth stance gate: while rising from a sit (stance < 0.55), let the head turn immediately toward targetBodyYaw
    // while holding bodyYaw nearly steady until paws are planted enough to step around naturally.
    const stanceYawGate = isSpinning || input.dragged ? 1 : smooth(clamp((stance - 0.28) / 0.34));
    const inPlaceTurn = wantWalk <= 0.06 && !isSpinning;
    const omega = isSpinning ? 11.5 : inPlaceTurn ? 4.4 : 6.0;
    const maxYawSpeed = isLyingAct && !input.dragged ? 0 : (isSpinning ? 6.5 : inPlaceTurn ? 2.55 : 3.6) * (0.12 + 0.88 * stanceYawGate);
    if (!isSpinning && Number.isFinite(input.syncBodyYaw)) {
      // Lock 1:1 to kitten-renderer's exact analytical spring so screen translation and rendered 3D facing NEVER drift!
      const syncDelta = wrap(input.syncBodyYaw - bodyYaw);
      bodyYaw = wrap(input.syncBodyYaw);
      yawVel = Number.isFinite(input.syncYawVel) ? input.syncYawVel : clamp(syncDelta / safeDt, -Math.max(0.01, maxYawSpeed), Math.max(0.01, maxYawSpeed));
    } else if (maxYawSpeed <= 0) {
      yawVel = 0;
    } else {
      const yStep = stepCriticallyDamped(dYaw, yawVel, omega, safeDt, maxYawSpeed);
      yawVel = yStep.vel;
      bodyYaw = wrap(bodyYaw + (Math.abs(dYaw) < 0.004 && Math.abs(yawVel) < 0.02 ? dYaw : yStep.step));
    }
    const deltaBodyYaw = wrap(bodyYaw - prevBodyYaw);

    // Smooth head-leads-body anticipation signal (engages IMMEDIATELY while rising or pivoting,
    // so the cat looks toward its destination BEFORE its torso finishes turning!).
    const targetLead = isSpinning || isLyingAct ? 0 : clamp(dYaw * 0.68 + yawVel * 0.22, -0.85, 0.85);
    turnLeadSmooth += (targetLead - turnLeadSmooth) * (1 - Math.exp(-safeDt * 11.0));
    if (Math.abs(turnLeadSmooth) < 0.003 && Math.abs(targetLead) < 0.003) turnLeadSmooth = 0;

    // Track in-place pivot turn activity (real world-pinned foot stepping runs inside stepTurnFeet).
    const pivotTurning = wantWalk < 0.06 && stance > 0.46 && (Math.abs(yawVel) > 0.14 || Boolean(turnFeet)) && !isSpinning && !isStrikeAct && !isGroundedPin;
    const targetPivotMix = pivotTurning ? 1 : 0;
    pivotMixVal += (targetPivotMix - pivotMixVal) * (1 - Math.exp(-safeDt * 12));
    if (pivotMixVal < 0.004 && targetPivotMix === 0) pivotMixVal = 0;

    // Spine curve + head lead during curved walking and standing turns.
    const hostTurn = Number.isFinite(input.turn) ? input.turn * 0.10 : 0;
    const springTurn = yawVel * 0.22;
    const stanceTurnGain = stance < 0.35 && wantWalk < 0.04 ? stance * stance : (0.25 + 0.75 * stance);
    const targetTurn = isLyingAct ? 0 : clamp((hostTurn + springTurn) * stanceTurnGain, -0.46, 0.46);
    turnBend += (targetTurn - turnBend) * (1 - Math.exp(-safeDt * 8.5));

    // 2. Camera framing: fixed studio yaw = 0, centered on standing support center, with fast-tracking
    // synchronized vertical jump/rear-up headroom (`actionCameraFraming`) so ears & head NEVER clip!
    const standHigh = smooth(stance);
    const actFrame = actionCameraFraming(actId, actU);
    const stretchExtra = Math.max(
      smoothOffsets['pose.stretch'] || 0,
      Math.abs(smoothOffsets['root.rotation.z'] || 0) / 2.2,
    );
    const standMix = smooth(clamp((stance - 0.55) / 0.30));
    const pitchMix = Math.max(walkMixVal, input.stand ? standMix : 0);
    const vertFacing = Math.abs(Math.cos(bodyYaw));
    const elev = Number.isFinite(input.elevation) ? input.elevation : 0;
    const walkPitchBoost = pitchMix * (0.16 + 0.14 * vertFacing);
    const targetPitch = fixedCamPitch + elev + walkPitchBoost;
    const elevDistMargin = elev > 0.12 ? 0.10 * clamp((elev - 0.12) / 0.24) : 0;
    const vertDistBoost = standMix * (0.10 * vertFacing + 0.06 * runBlend);
    const targetDist = fixedCamDist * (1 + vertDistBoost + elevDistMargin + actFrame.distBoost + 0.08 * clamp(stretchExtra));

    const wantWorldY = lerp(sitWorldTargetY, standWorldTargetY, standHigh) + dragged * 0.03 + actFrame.panY;
    const wantWorldZ = lerp(sitWorldTargetZ, standWorldTargetZ, standHigh);
    const baseTarget = currentHandTarget();
    const targetPanX = rotPivot[0] - baseTarget[0];
    const targetPanY = wantWorldY - baseTarget[1];
    const targetPanZ = wantWorldZ - baseTarget[2];

    // Fast camera tracking during vertical jumps so headroom is ALWAYS ready before apex!
    const framingActive = actFrame.panY > 0.01 || actFrame.distBoost > 0.01;
    const camAlpha = 1 - Math.exp(-safeDt * (framingActive ? 18.0 : 6.5));
    const camPitchAlpha = 1 - Math.exp(-safeDt * 7.5);
    const dDist = targetDist - cat.cam.dist;
    const dPitch = targetPitch - cat.cam.pitch;
    cat.cam.yaw = 0;
    cat.cam.dist += dDist * camAlpha;
    cat.cam.pitch += dPitch * camPitchAlpha;
    cat.cam.pan = [
      cat.cam.pan[0] + (targetPanX - cat.cam.pan[0]) * camAlpha,
      cat.cam.pan[1] + (targetPanY - cat.cam.pan[1]) * camAlpha,
      cat.cam.pan[2] + (targetPanZ - cat.cam.pan[2]) * camAlpha,
    ];
    liveTargetY = baseTarget[1] + cat.cam.pan[1];
    liveTargetZ = baseTarget[2] + cat.cam.pan[2];

    // 3. Exact 1:1 world-pinned odometer driven by real screen (travelX, travelY) and THIS frame's
    // exact perspective floor projection ratio `sin(p) + targetY * cos^2(p) / pawDepth` — ZERO skating!
    const duty = GAIT.duty - 0.24 * runBlend;
    const stride = baseStride * (1 + 0.34 * runBlend);
    const sinP = Math.sin(cat.cam.pitch);
    const cosP = Math.cos(cat.cam.pitch);
    const pawDepth = cat.cam.dist + Math.max(0, liveTargetY) * sinP;
    const livePxPerUnitOverWidth = (2 / 3) / (2 * pawDepth * TAN_HALF_FOV);
    const strideOverWidth = (stride / duty) * livePxPerUnitOverWidth;
    let deltaWorld = 0;
    let deltaCycle = 0;
    if (Number.isFinite(input.travelX) && Number.isFinite(input.travelY)) {
      if (lastTravelX !== null && lastTravelY !== null) {
        const dxNorm = input.travelX - lastTravelX;
        const dyNorm = input.travelY - lastTravelY;
        const floorProjY = clamp(sinP + (Math.max(0, liveTargetY) * cosP * cosP) / Math.max(0.5, pawDepth), 0.30, 0.88);
        const deltaGround = Math.hypot(dxNorm, dyNorm / floorProjY);
        if (deltaGround > 0 && deltaGround < 4) {
          deltaWorld = deltaGround / livePxPerUnitOverWidth;
          deltaCycle = deltaGround / strideOverWidth;
          gaitCycles += deltaCycle;
        }
      }
      lastTravelX = input.travelX;
      lastTravelY = input.travelY;
    } else if (Number.isFinite(input.travel)) {
      if (lastTravel !== null) {
        const deltaTravel = input.travel - lastTravel;
        if (deltaTravel > 0 && deltaTravel < 4) {
          deltaWorld = deltaTravel / livePxPerUnitOverWidth;
          deltaCycle = deltaTravel / strideOverWidth;
          gaitCycles += deltaCycle;
        }
      }
      lastTravel = input.travel;
    } else if (Number.isFinite(input.gait)) {
      if (lastOdometer !== null) {
        const delta = input.gait - lastOdometer;
        if (delta >= 0 && delta < 3) {
          deltaCycle = delta;
          deltaWorld = delta * (stride / duty);
          gaitCycles += deltaCycle;
        }
      }
      lastOdometer = input.gait;
    } else if (walkMixVal > 0.05) {
      deltaCycle = safeDt / (GAIT.period - 0.55 * runBlend);
      deltaWorld = deltaCycle * (stride / duty);
      gaitCycles += deltaCycle;
    }
    walkPendingWorld = deltaWorld;
    walkPendingCycle = deltaCycle;
    stepWalkLegStates(deltaWorld, deltaCycle, safeDt, stride, duty, runBlend, turnBend, walkMixVal > 0.005);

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
    const faceMouth = face.mouth === 'hiss' ? 0.56 : face.mouth === 'open' ? 0.38 : face.mouth === 'tongue' ? 0.34 : 0;
    open = clamp(Math.max(audioMouth, clipMouth, actMouth, faceMouth));

    actLidOverride = actId === 'yawn'
      ? Math.sin(clamp((actU - 0.14) / 0.72) * Math.PI) * 0.88
      : (actId === 'curled-sleep' || actId === 'side-nap' || actId === 'purr-settle')
        ? 0.92 * actEnv
        : actId === 'kiss-nuzzle'
          ? Math.sin(clamp((actU - 0.24) / 0.56) * Math.PI) * 0.92
          : actId === 'sleepy-nod'
          ? 0.65 * actEnv
          : actId === 'slow-blink'
            ? Math.sin(actU * Math.PI) * 1.0
            : (actId === 'knead' || actId === 'pet-head' || actId === 'pet-back' || actId === 'affection')
              ? 0.62 * actEnv
              : 0;

    camMoving = Math.abs(dYaw) > 0.015 || Math.abs(yawVel) > 0.04 || Math.abs(dDist) > 0.008 || Math.abs(dPitch) > 0.008 || Boolean(turnFeet);
  };
}

async function run() {
  while (!window.__catToy?.ready) {
    const error = document.querySelector('#error');
    if (error && !error.hidden) throw Error(error.textContent);
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  const cat = window.__catToy;
  const apply = drive(cat);
  const canvas = document.querySelector('#view');
  const toyCanvas = document.querySelector('#toy');
  let renderW = 576;
  let renderH = 384;
  canvas.style.width = `${renderW}px`;
  canvas.style.height = `${renderH}px`;
  const compCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(renderW, renderH) : null;
  const compCtx = compCanvas ? compCanvas.getContext('2d') : null;
  // main.js already rendered frame 0; one warm-up frame is enough before handshake.
  await cat.frames(1);
  let body = new Uint8Array();
  for (;;) {
    const response = await fetch('./frame', { method: 'POST', body });
    if (!response.ok) return;
    const input = await response.json();
    if (typeof input.navigate === 'string' && input.navigate.startsWith('?')) {
      location.replace(input.navigate);
      return;
    }
    const wantW = Number.isFinite(input.renderW) ? Math.max(240, Math.min(input.preview ? 1296 : 672, Math.round(input.renderW))) : 576;
    const wantH = Number.isFinite(input.renderH) ? Math.max(160, Math.min(input.preview ? 864 : 448, Math.round(input.renderH))) : 384;
    if (wantW !== renderW || wantH !== renderH) {
      renderW = wantW;
      renderH = wantH;
      canvas.style.width = `${renderW}px`;
      canvas.style.height = `${renderH}px`;
      if (compCanvas) {
        compCanvas.width = renderW;
        compCanvas.height = renderH;
      }
    }
    apply(input);
    const done = cat.frames(1, input.dt);
    if (cat.tool === 'toy' && input.toyDrawLocal !== false && toyCanvas && compCanvas && compCtx) {
      compCtx.clearRect(0, 0, renderW, renderH);
      compCtx.drawImage(canvas, 0, 0, renderW, renderH);
      cat.toy.render();
      compCtx.drawImage(toyCanvas, 0, 0, renderW, renderH);
      body = await compCanvas.convertToBlob({ type: 'image/png' }).catch(() => null);
    } else {
      // PNG lossless encode is ~3-8x faster than WebP on the main thread here; the frame is
      // read locally over loopback (a few tens of KB), so encode time, not bytes, sets the FPS.
      body = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!body || !body.size) {
        body = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.78));
      }
    }
    await done;
    if (cat.errors.length || !body) throw Error(cat.errors[0] || 'frame failed');
  }
}

if (!location.search.includes('testDriver')) {
  run().catch(e => fetch('./frame', { method: 'POST', body: String(e) }).catch(() => {}));
}
