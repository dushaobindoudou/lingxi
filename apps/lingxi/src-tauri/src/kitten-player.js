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

// Anatomical 3-stage sit <-> stand transition:
// - Standing up (rising = true, u: 0 -> 1):
//     1) Weight shifts forward onto front paws + head levels slightly (u: 0.00..0.58)
//     2) Hips & hind legs rise smoothly from haunches (u: 0.14..0.92)
//     3) Tail uncurls gracefully behind (u: 0.25..1.00)
// - Sitting down (rising = false, u: 1 -> 0, s = 1 - u):
//     1) Hips lower gently onto haunches & hind legs fold first (s: 0.00..0.76)
//     2) Chest lifts & front paws gather neatly together (s: 0.16..0.88)
//     3) Tail sweeps lazily around the paws last (s: 0.38..1.00)
function blendSitStand(restPose, standPose, u, rising) {
  if (u <= 0.0005) return clonePose(restPose);
  if (u >= 0.9995) return clonePose(standPose);

  let bodyU, frontU, hindU, tailU, headU;
  if (rising) {
    frontU = span(u, 0.00, 0.58);
    hindU = span(u, 0.12, 0.90);
    bodyU = span(u, 0.14, 0.92);
    headU = span(u, 0.04, 0.68);
    tailU = span(u, 0.24, 1.00);
  } else {
    const s = 1 - u;
    bodyU = 1 - span(s, 0.00, 0.76);
    hindU = 1 - span(s, 0.04, 0.80);
    frontU = 1 - span(s, 0.16, 0.88);
    headU = 1 - span(s, 0.12, 0.82);
    tailU = 1 - span(s, 0.38, 1.00);
  }

  const out = blend(clonePose(restPose), standPose, bodyU);
  out.head = lerp(restPose.head, standPose.head, headU);
  out.crane = lerp(restPose.crane || 0, standPose.crane || 0, headU);
  out.legs[0] = blendLeg(restPose.legs[0], standPose.legs[0], frontU);
  out.legs[1] = blendLeg(restPose.legs[1], standPose.legs[1], frontU);
  out.legs[2] = blendLeg(restPose.legs[2], standPose.legs[2], hindU);
  out.legs[3] = blendLeg(restPose.legs[3], standPose.legs[3], hindU);
  out.tail = restPose.tail.map((t, k) => [
    lerp(t[0], standPose.tail[k][0], tailU),
    lerp(t[1], standPose.tail[k][1], tailU),
    lerp(t[2] || 0, standPose.tail[k][2] || 0, tailU),
  ]);

  // Gentle organic weight-shift anticipation when rising (chest leans forward slightly)
  // and soft cushion settling when sitting down.
  const midArc = Math.sin(Math.PI * u);
  if (rising) {
    out.z += 0.022 * midArc;
    out.y -= 0.012 * midArc * (1 - u);
    out.pitch += 0.05 * midArc;
  } else {
    out.z -= 0.014 * midArc;
    out.y -= 0.010 * midArc;
  }
  return out;
}

// Cozy grounded belly-rub posture: all 4 paws tucked into soft bunny paws, gentle C-curve.
function makeBellyPose() {
  const p = clonePose(TIDY.stand);
  p.y = -0.18;
  p.z = 0;
  p.pitch = -0.06;
  p.spine = [0.16, 0.22, 0.18, 0.08];
  p.bend = [0.14, 0.22, 0.16, -0.18];
  p.head = -0.22;
  p.legs[0] = { ...p.legs[0], air: 1, a: [0.05, -0.15, 0.17], foot: -0.78, toe: -0.82, sc: -0.10 };
  p.legs[1] = { ...p.legs[1], air: 1, a: [-0.04, -0.18, 0.14], foot: -0.72, toe: -0.78, sc: -0.06 };
  p.legs[2] = { ...p.legs[2], air: 1, a: [-0.03, -0.10, 0.16], foot: -0.78, toe: -0.82, sc: 0.0 };
  p.legs[3] = { ...p.legs[3], air: 1, a: [0.03, -0.10, 0.18], foot: -0.78, toe: -0.82, sc: 0.0 };
  p.tail = [[-0.95, 0.55, 0.35], [0.22, 0.48, 0.20], [0.35, 0.42, 0.12]];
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

function makeLoafPose() {
  const p = clonePose(TIDY.crouch);
  p.y = -0.14;
  p.pitch = 0.04;
  p.loaf = 1.0;
  p.spine = [0.14, 0.18, 0.14, 0.04];
  p.head = -0.06;
  p.legs[0] = { ...p.legs[0], g: [-0.03, 0, -0.06], foot: 1.25, toe: 0.1, sc: -0.12 };
  p.legs[1] = { ...p.legs[1], g: [0.03, 0, -0.06], foot: 1.25, toe: 0.1, sc: -0.12 };
  p.legs[2] = { ...p.legs[2], g: [0.01, -0.05, 0.08], foot: 1.05, toe: 0 };
  p.legs[3] = { ...p.legs[3], g: [-0.01, -0.05, 0.08], foot: 1.05, toe: 0 };
  p.tail = [[-0.65, -1.05, 0.95], [0.22, -1.25, 0.25], [0.35, -0.75, 0.08]];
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

function shiftRigBranch(rig, name, d) {
  const top = rig.index.get(name);
  if (top == null) return;
  const t = applyDir(rig.alignInv, d);
  const visit = i => {
    const m = rig.world[i];
    m[12] += t[0]; m[13] += t[1]; m[14] += t[2];
    for (const c of rig.info.nodes[i].children) visit(c);
  };
  visit(top);
}

const STAND_ACTIONS = new Set([
  'stand-alert', 'spin', 'stretch-front', 'stretch-back', 'bow', 'play-bow',
  'stalk-crouch', 'pounce', 'hop-catch', 'hiss', 'startle', 'shake-fur',
  'tail-greeting', 'tail-alert', 'potty-pee', 'pet-back', 'sniff-floor',
]);

export function drive(cat) {
  const pet = cat.pet;
  const solve = pet.body.evaluate.bind(pet.body);
  const base = { ...cat.cam };
  const isKitten = Boolean(pet.info.kitten);

  const walkRig = new Rig(pet.info);
  const restSpineSpan = sub(walkRig.position('Spine_3'), walkRig.position('Spine_0'));
  const kittenLumbarOffset = [0, 0, restSpineSpan[2] * 0.49];
  const walkBlendOut = new Float32Array(pet.info.joints.length * 16);

  const baseStride = isKitten ? 0.36 : GAIT.stride;
  const baseLift = isKitten ? 0.060 : GAIT.lift;
  const idleCamDist = base.dist * FRAME_PAD;
  const walkCamDist = (base.dist + (isKitten ? 0.88 : 0.55)) * FRAME_PAD;
  const pxPerUnitOverWidth = (2 / 3) / (2 * walkCamDist * TAN_HALF_FOV);

  const smoothOffsets = Object.create(null);

  let input = {};
  let gaitCycles = 0;
  let lastTravel = null;
  let lastOdometer = null;

  // Critically damped S-curve stance (0 = seated/resting, 1 = standing):
  // Zero jerk at takeoff & landing! Rises smoothly in ~0.72s, sits gently in ~1.05s.
  let stance = 0;
  let stanceVel = 0;
  let stanceRising = true;
  let walkMixVal = 0;

  let runBlend = 0;
  let turnBend = 0;
  let yawVel = 0;
  let dragged = 0;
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

  function solveWalkRig(cycle, stride, duty, lift, run, turn, face, offsets) {
    const all = new Map();
    const push = (name, list) => all.set(name, [...(all.get(name) ?? []), ...list]);
    const ph = cycle * Math.PI * 2;
    const w = Math.sin(ph);

    const support = LEGS.slice(0, 2).map(leg => scapulaLift((((cycle - leg.phase) % 1) + 1) % 1, duty));
    const shoulderRoll = support[0] - support[1];
    const shoulderRise = support[0] + support[1] - 0.014;
    const frontStep = 2 * (ph - LEGS[0].phase * Math.PI * 2);

    if (NEUTRAL.headYaw) {
      push('Spine_4', [[[0, 1, 0], NEUTRAL.headYaw * 0.55]]);
      push('Head_0', [[[0, 1, 0], NEUTRAL.headYaw * 0.45]]);
    }
    if (NEUTRAL.tail) push('bone_48', [[[0, 0, 1], NEUTRAL.tail]]);

    const swayX = (isKitten ? 0.010 : 0.013) * Math.sin(ph - 0.55);
    const hipRoll = 0.036 * Math.sin(ph - 0.25) - turn * 0.14;
    const chestRoll = shoulderRoll * 1.85 - hipRoll * 0.45;
    const spinePitch1 = 0.018 * Math.sin(2 * ph - 0.6) - 0.020 * run * Math.cos(ph);
    const spinePitch3 = 0.065 + 0.022 * run - shoulderRise * 1.3 - spinePitch1 * 0.5;

    push('Spine_0', [[[0, 0, 1], hipRoll]]);
    push('Spine_1', [[[0, 1, 0], 0.042 * w + turn * 0.22], [[1, 0, 0], spinePitch1]]);
    push('Spine_2', [[[0, 1, 0], turn * 0.28]]);
    push('Spine_3', [[[0, 1, 0], -0.056 * w + turn * 0.30], [[0, 0, 1], chestRoll], [[1, 0, 0], spinePitch3]]);

    const netRoll = hipRoll + chestRoll;
    const netPitch = spinePitch1 + spinePitch3;
    const headPitch = -0.016 * Math.cos(frontStep - 0.72) + (isKitten ? -0.10 : 0);
    push('Spine_4', [
      [[0, 1, 0], 0.018 * w + turn * 0.34],
      [[0, 0, 1], -netRoll * 0.55],
      [[1, 0, 0], -netPitch * 0.55 + shoulderRise * 0.6],
    ]);
    push('Head_0', [
      [[0, 1, 0], turn * 0.40],
      [[0, 0, 1], -netRoll * 0.45 + (face.symbol === 'question' ? 0.14 : 0)],
      [[1, 0, 0], -netPitch * 0.45 - shoulderRise * 0.6 + headPitch],
    ]);

    pet.ears.forEach((ear, i) => {
      const runFlatten = run * 0.15 * (i ? 1 : -1);
      const angle = (offsets[i ? 'earR.rotation.z' : 'earL.rotation.z'] || 0)
        + ({ forward: 0.09, airplane: 0.42, back: 0.55 }[face.ear] || 0) * (i ? 1 : -1)
        + runFlatten;
      if (Math.abs(angle) > 1e-4) push(ear.bones[0], [[[0, 0, 1], angle]]);
    });

    const liftRoot = -0.44 + 0.18 * run;
    const tipPitch = 0.14 - 0.04 * run;
    push('bone_48', [
      [[0, 0, 1], 0.080 * Math.sin(ph - 0.20)],
      [[0, 1, 0], 0.070 * Math.sin(ph - 0.25) - turn * 0.40],
      [[1, 0, 0], liftRoot + 0.022 * Math.sin(2 * ph - 0.5)],
    ]);
    push('Tail_0', [
      [[0, 0, 1], 0.100 * Math.sin(ph - 1.10)],
      [[0, 1, 0], 0.095 * Math.sin(ph - 1.15) - turn * 0.34],
      [[1, 0, 0], -0.06 + 0.020 * Math.sin(2 * ph - 1.25)],
    ]);
    push('bone_50', [
      [[0, 0, 1], 0.135 * Math.sin(ph - 2.00)],
      [[0, 1, 0], 0.125 * Math.sin(ph - 2.05) - turn * 0.26],
      [[1, 0, 0], tipPitch + 0.028 * Math.sin(2 * ph - 1.85)],
    ]);

    const loadPhase = 2 * ph - 0.6;
    const hipHeight = -0.018 * Math.cos(loadPhase);
    walkRig.solve(all, hipHeight + shoulderRise * 0.5 - (CROUCH + 0.012), null, swayX);

    const midHeight = 0.009 - 0.014 * Math.cos(loadPhase - 1.95);
    const shoulderHeight = -0.031 * Math.cos(loadPhase - 2.90);
    walkRig.slide('Spine_1', 0, (midHeight - hipHeight) * 0.5);
    walkRig.slide('Spine_2', 0, (midHeight - hipHeight) * 0.5);
    walkRig.slide('Spine_3', 0, shoulderHeight - midHeight);
    const headHeight = 0.0205 * Math.cos(frontStep - 4.95) + 0.0044 * Math.cos(2 * frontStep + 0.35);
    const headFwd = 0.043 + 0.0062 * Math.cos(frontStep - 1.82) + 0.0032 * Math.cos(2 * frontStep + 2.58);
    walkRig.slide('Spine_4', headFwd, -0.023 + headHeight - shoulderHeight - shoulderRise * 0.5);

    const inward = isKitten ? [-0.013, 0.013, 0.011, -0.011] : [-0.018, 0.018, 0.015, -0.015];
    LEGS.forEach((leg, i) => {
      const rest = walkRig.restPaw.get(leg.end);
      const other = walkRig.restPaw.get(leg.pair);
      const u = (((cycle - leg.phase) % 1) + 1) % 1;
      const f = footPath(u, !!leg.glide, stride, duty, lift);
      const roll = rollOff(u, duty, leg.glide ? ROLL_FRONT : ROLL_HIND);
      const baseX = rest[0] + ((NEUTRAL.paw ? NEUTRAL.paw[i] : rest[0]) - rest[0]) + inward[i];
      const goal = [baseX, rest[1] + f.y, (rest[2] + other[2]) / 2 + f.z];
      if (!leg.glide) goal[1] += 0.009 * smooth(clamp(f.z / (stride * 0.5), 0, 1));
      if (roll) {
        const tip = walkRig.restTip.get(leg.end);
        const ry = rest[1] - tip[1];
        const rz = rest[2] - tip[2];
        goal[1] += ry * Math.cos(roll) - rz * Math.sin(roll) - ry;
        goal[2] += rz * Math.cos(roll) + ry * Math.sin(roll) - rz;
      }
      if (leg.glide) {
        const [back, down] = walkRig.level.get(leg.end);
        walkRig.slide(leg.root, leg.glide * (goal[2] - rest[2]) + back, down + scapulaLift(u, duty));
      }
      const curl = 0.72 * f.curl + roll;
      walkRig.reach(leg, goal, curl);
      walkRig.aside(leg, goal[0]);
      walkRig.reach(leg, goal, curl);
      if (roll) walkRig.bend(leg.tip, -roll);
    });

    if (isKitten) {
      shiftRigBranch(walkRig, 'Root', kittenLumbarOffset);
      for (let j = 1; j <= 3; j++) {
        shiftRigBranch(walkRig, 'Spine_' + j, scale(kittenLumbarOffset, -1 / 3));
      }
    }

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
    if (loafU > 1e-4) {
      p = blend(p, LOAF_POSE, loafU);
      if (actId === 'curled-sleep') {
        p.bend[0] += 0.24 * loafU;
        p.bend[1] += 0.30 * loafU;
        p.bend[2] += 0.22 * loafU;
        p.tail[0][1] -= 0.45 * loafU;
      } else if (actId === 'side-nap') {
        p.roll += 0.65 * loafU;
        p.y -= 0.04 * loafU;
      }
    }
    if (bellyU > 1e-4) p = blend(p, BELLY_POSE, bellyU);

    // Expressive dedicated 3D posture overlays for all 61 actions!
    const nonBellyFade = clipFade * (1 - bellyU);
    let actHeadPitch = 0;
    let actHeadYaw = 0;
    let actHeadRoll = 0;
    let actEarExtra = 0;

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
          p = blend(p, TIDY.crouch, actEnv * 0.92);
          const wiggle = Math.sin(actU * Math.PI * 10) * actEnv;
          p.roll += wiggle * 0.085;
          p.tail[0][1] += wiggle * 0.28;
          p.tail[2][1] -= wiggle * 0.40;
          if (actId === 'pounce' && actU > 0.52) {
            const leap = Math.sin(clamp((actU - 0.52) / 0.40) * Math.PI);
            p.y += leap * 0.15;
            p.z += leap * 0.20;
            p.pitch -= leap * 0.20;
            p.legs[0].air = Math.max(p.legs[0].air, leap);
            p.legs[1].air = Math.max(p.legs[1].air, leap);
            p.legs[0].a = [0.04, -0.14, 0.34];
            p.legs[1].a = [-0.04, -0.14, 0.34];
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
          const swat = Math.sin(clamp(actU / 0.7) * Math.PI) * actEnv;
          p.legs[0].air = Math.max(p.legs[0].air, swat);
          p.legs[0].a = [-0.04 + swat * 0.12, -0.10, 0.34];
          p.legs[0].foot = -0.25;
          p.bend[2] -= swat * 0.22;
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
    const walkYawPull = stance * (0.0 - (gaze.yaw || 0)) * 0.85;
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

    const duty = GAIT.duty - 0.08 * runBlend;
    const stride = baseStride;
    const lift = baseLift * (1 + 0.14 * runBlend);

    let matrices;
    if (walkMix >= 0.999) {
      matrices = solveWalkRig(gaitCycles, stride, duty, lift, runBlend, turnBend, face, smoothOffsets);
    } else {
      const baseMatrices = solve(p, { ...options, gaze, extra });
      const dx = v('root.position.x') * 0.03 * nonBellyFade;
      const effRoll = bellyU > 1e-4
        ? bellySign * bellyU * 1.95
        : clamp(rawRoll, -0.55, 0.55) * clipFade;
      const floorDrop = bellyU * -0.055;
      if (Math.abs(effRoll) > 1e-4 || dx || floorDrop) {
        const pivotY = 0.22;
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
        const walkMatrices = solveWalkRig(gaitCycles, stride, duty, lift, runBlend, turnBend, face, smoothOffsets);
        matrices = blendRigidMatrices(baseMatrices, walkMatrices, walkMix, walkBlendOut);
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
  pet.update = (...args) => {
    const world = update(...args);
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
    const isSpinning = actId === 'spin';
    const wantWalk = isSpinning
      ? 1
      : typeof input.walk === 'number' ? clamp(input.walk) : (input.walk ? 1 : 0);
    const wantStandAction = STAND_ACTIONS.has(actId) && actEnv > 0.08 ? 1 : 0;
    const targetStance = clamp(Math.max(wantWalk > 0.04 ? 1 : 0, wantStandAction, input.dragged ? 1 : 0));

    if (targetStance > stance + 0.01) stanceRising = true;
    else if (targetStance < stance - 0.01) stanceRising = false;

    // Critically damped S-curve spring with velocity limit:
    // Zero jerk at takeoff & landing! Rises in ~0.72s, settles back to sit in ~1.05s.
    const stOmega = stanceRising ? 4.6 : 3.4;
    const stMaxSpeed = stanceRising ? 1.55 : 1.05;
    const stAccel = (targetStance - stance) * stOmega * stOmega - 2 * stOmega * stanceVel;
    stanceVel = clamp(stanceVel + stAccel * safeDt, -stMaxSpeed, stMaxSpeed);
    stance = clamp(stance + stanceVel * safeDt, 0, 1);
    if (Math.abs(targetStance - stance) < 0.002 && Math.abs(stanceVel) < 0.015) {
      stance = targetStance;
      stanceVel = 0;
    }

    // WalkMix only engages once the cat is solidly standing (stance >= 0.80) AND wants to walk!
    const targetWalkMix = wantWalk > 0.08 ? smooth(clamp((stance - 0.80) / 0.18)) * wantWalk : 0;
    walkMixVal += (targetWalkMix - walkMixVal) * (1 - Math.exp(-safeDt * (targetWalkMix > walkMixVal ? 10 : 7)));
    if (walkMixVal < 0.002 && targetWalkMix === 0) walkMixVal = 0;

    const targetDragged = input.dragged ? 1 : 0;
    dragged += (targetDragged - dragged) * (1 - Math.exp(-safeDt * 10));

    const targetRun = Number.isFinite(input.speed) ? clamp((input.speed - 1.35) / 1.4) : 0;
    runBlend += (targetRun - runBlend) * (1 - Math.exp(-safeDt * 6));

    // Exact 1:1 stride-to-pixel odometer driven by real screen travel.
    const duty = GAIT.duty - 0.08 * runBlend;
    const strideOverWidth = (baseStride / duty) * pxPerUnitOverWidth;
    if (Number.isFinite(input.travel)) {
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

    // Camera distance & height smoothly follow the exact same S-curve stance (zero camera jolt!).
    const standHigh = smooth(stance);
    const stretchExtra = Math.max(
      smoothOffsets['pose.stretch'] || 0,
      Math.abs(smoothOffsets['root.rotation.z'] || 0) / 2.2,
      (actId === 'belly-up' || actId === 'pounce' || actId === 'hop-catch' || actId === 'stretch-front') ? 0.72 * actEnv : 0,
    );
    const high = clamp(Math.max(
      standHigh,
      dragged * 0.85,
      (smoothOffsets['pose.stretch'] || 0) * 0.75,
    ));
    const targetDist = (idleCamDist + high * (walkCamDist - idleCamDist)) * (1 + 0.12 * clamp(stretchExtra));
    const targetPanY = high * (isKitten ? 0.20 : 0.14);
    const targetPanZ = high * (isKitten ? -0.02 : -0.10);

    const verticalWalk = walkMixVal > 0.04 && Number.isFinite(input.heading)
      ? Math.abs(Math.sin(input.heading)) * standHigh
      : 0;
    const targetPitch = base.pitch + (input.elevation || 0) + verticalWalk * 0.24;

    // 3D orbit facing with critically damped yaw spring + pivot-step + head-leads-spine!
    let targetYaw;
    if (isSpinning) {
      targetYaw = wrap(base.yaw + actU * Math.PI * 2);
      gaitCycles += safeDt * 1.45;
    } else if (Number.isFinite(input.heading) && (wantWalk > 0.04 || stance > 0.35)) {
      const rawYaw = wrap(input.heading - Math.PI / 2);
      if (Math.abs(rawYaw) < 2.52) {
        rearSide = rawYaw < 0 ? -1 : 1;
        targetYaw = rawYaw;
      } else if (Math.abs(rawYaw) <= 2.78) {
        rearSide = rawYaw < 0 ? -1 : 1;
        targetYaw = rearSide * Math.min(Math.abs(rawYaw), 2.72);
      } else {
        if (rawYaw > 0 && rawYaw < Math.PI - 0.22) rearSide = 1;
        else if (rawYaw < 0 && rawYaw > -Math.PI + 0.22) rearSide = -1;
        targetYaw = rearSide * 2.72;
      }
    } else if (Number.isFinite(input.turnHeading)) {
      targetYaw = wrap(input.turnHeading - Math.PI / 2);
    } else if (stance > 0.05 && wantWalk > 0.04) {
      targetYaw = base.yaw + stance * (isKitten ? 0.62 : 0.88);
    } else {
      const idleSide = cat.cam.yaw < 0 ? -Math.abs(base.yaw) : Math.abs(base.yaw);
      targetYaw = idleSide;
    }

    const dYaw = wrap(targetYaw - cat.cam.yaw);
    const omega = isSpinning ? 11.5 : 5.8;
    const accel = dYaw * omega * omega - 2 * omega * yawVel;
    yawVel = clamp(yawVel + accel * safeDt, -3.2, 3.2);
    const yawStep = yawVel * safeDt;
    cat.cam.yaw = wrap(cat.cam.yaw + (Math.abs(dYaw) < 0.004 && Math.abs(yawVel) < 0.02 ? dYaw : yawStep));

    if (stance > 0.45 && Math.abs(yawVel) > 0.40 && !isSpinning) {
      gaitCycles += Math.abs(yawStep) * 0.11;
    }

    const hostTurn = Number.isFinite(input.turn) ? input.turn * 0.16 : 0;
    const springTurn = -yawVel * 0.16;
    const targetTurn = clamp((hostTurn + springTurn) * (0.4 + 0.6 * stance), -0.44, 0.44);
    turnBend += (targetTurn - turnBend) * (1 - Math.exp(-safeDt * 7.5));

    const camAlpha = 1 - Math.exp(-safeDt * 5.2);
    const dDist = targetDist - cat.cam.dist;
    const dPitch = targetPitch - cat.cam.pitch;
    camMoving = Math.abs(dYaw) > 0.015 || Math.abs(yawVel) > 0.04 || Math.abs(dDist) > 0.008 || Math.abs(dPitch) > 0.008;
    cat.cam.dist += dDist * camAlpha;
    cat.cam.pitch += dPitch * camAlpha;
    cat.cam.pan = [
      0,
      cat.cam.pan[1] + (targetPanY - cat.cam.pan[1]) * camAlpha,
      cat.cam.pan[2] + (targetPanZ - cat.cam.pan[2]) * camAlpha,
    ];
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
      body = await compCanvas.convertToBlob({ type: 'image/png' });
    } else {
      body = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    }
    await done;
    if (cat.errors.length || !body) throw Error(cat.errors[0] || 'frame failed');
  }
}

if (!location.search.includes('testDriver')) {
  run().catch(e => fetch('./frame', { method: 'POST', body: String(e) }).catch(() => {}));
}
