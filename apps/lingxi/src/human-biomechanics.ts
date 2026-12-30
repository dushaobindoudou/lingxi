// Biomechanical motion systems modeled on human-in-motion.ai algorithms and open clinical
// gait biomechanics datasets (Van Criekinge et al. 2023 CC0 walking; Fukuchi et al. 2017 /
// Carter et al. 2024 CC BY 4.0 running):
//   1. BiomechanicalGaitAtlas       — 32-keyframe periodic cubic Hermite gait curves + 2D foot anti-crossing
//   2. ElasticSpineSolver           — 6-DOF nonlinear cubic stiffness (a*x + b*x^3) Gauss-Newton spine distributor
//   3. ExertionBreathingController  — 9s rise / 16s recovery exertion-coupled thoracic/clavicle/arm breathing
//   4. ImplicitRodStrand            — O(m) pentadiagonal LDL^T Cholesky implicit beam solver for hair & ribbons
import * as THREE from 'three';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * C1-continuous periodic Catmull-Rom / cubic Hermite evaluator over a uniform N-sample
 * gait cycle table (u in [0, 1), wraps seamlessly at 0 and 1 so heel-strike has zero kink).
 */
export function evalPeriodicCubic(table: readonly number[], u: number): number {
  const n = table.length;
  const w = ((u % 1) + 1) % 1;
  const x = w * n;
  const i1 = Math.floor(x) % n;
  const t = x - Math.floor(x);
  const i0 = (i1 - 1 + n) % n;
  const i2 = (i1 + 1) % n;
  const i3 = (i1 + 2) % n;

  const p0 = table[i0];
  const p1 = table[i1];
  const p2 = table[i2];
  const p3 = table[i3];

  const m1 = 0.5 * (p2 - p0);
  const m2 = 0.5 * (p3 - p1);

  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
}

/** Minimum-acceleration C2 quintic Hermite blend for phase-matched gait transitions. */
export function minAccelBlend(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// ============================================================================
// 1. BIOMECHANICAL GAIT ATLAS (Van Criekinge 2023 CC0 walk + Fukuchi/Carter run)
// ============================================================================
// 32 uniform phase samples per full gait cycle (u = 0 at Left Heel Strike, u = 0.5 at Right Heel Strike).
// Angles in radians matching Lingxi root-space conventions:
//   - thigh: negative = forward flexion (reach), positive = hip extension (back push)
//   - calf:  positive = knee flexion
//   - foot:  ankle pitch relative to shin (negative = dorsiflexion, positive = plantarflexion)
//   - adduct: positive = midline inward adduction

const DEG = Math.PI / 180;

// Walking knee flexion (deg): loading peak ~17° at u=0.14, midstance extension ~5° at u=0.40,
// pre-swing ~36° at u=0.60, peak swing clearance ~63° at u=0.75, terminal extension ~6° at u=0.97
const WALK_KNEE_DEG: readonly number[] = [
  5.5, 8.2, 12.6, 16.4, 17.5, 16.1, 13.4, 10.4,
  7.8, 6.0, 5.1, 5.2, 6.4, 8.8, 12.8, 18.4,
  25.6, 33.8, 42.6, 51.2, 58.2, 62.6, 63.4, 60.4,
  53.8, 44.2, 32.8, 21.4, 12.4, 7.2, 5.4, 5.1,
];

// Running knee flexion (deg): contact ~18°, absorption peak ~42° at u=0.14, push-off ~24° at u=0.38,
// explosive heel recovery peak ~98° at u=0.69, terminal swing ~20° at u=0.96
const RUN_KNEE_DEG: readonly number[] = [
  17.5, 24.5, 32.8, 39.2, 42.2, 41.0, 36.8, 31.2,
  26.2, 23.2, 23.8, 28.4, 36.8, 48.2, 61.4, 74.2,
  85.2, 93.4, 98.2, 99.0, 95.6, 88.0, 77.2, 64.4,
  51.0, 38.6, 28.4, 21.6, 17.8, 16.4, 16.4, 16.9,
];

// Walking ankle 3-rocker angle (deg, + = plantarflexion, - = dorsiflexion):
// 1st rocker plantar drop (-1 -> +5), 2nd rocker tibial progression (-11 at u=0.45),
// 3rd rocker push-off (+16 at u=0.63), swing dorsiflexion clearance (-2 -> 0)
const WALK_ANKLE_DEG: readonly number[] = [
  -1.2, 2.4, 4.8, 4.2, 2.0, -0.8, -3.5, -5.8,
  -7.6, -9.2, -10.5, -11.4, -11.8, -11.2, -9.4, -5.8,
  -0.4, 6.2, 12.4, 15.8, 14.2, 9.2, 3.8, 0.2,
  -1.6, -2.2, -2.0, -1.5, -1.1, -0.9, -1.0, -1.2,
];

// Running ankle angle (deg): forefoot/midfoot absorption (-16° peak dorsi), explosive plantar push (+22°)
const RUN_ANKLE_DEG: readonly number[] = [
  -3.0, -7.8, -12.6, -15.6, -16.4, -15.0, -11.8, -6.8,
  0.4, 9.2, 17.4, 22.0, 21.6, 16.8, 10.2, 4.4,
  0.2, -2.4, -3.8, -4.4, -4.5, -4.3, -4.0, -3.8,
  -3.5, -3.2, -2.8, -2.5, -2.2, -2.2, -2.4, -2.7,
];

// Walking hip adduction (deg, + = inward toward midline during stance, - = outward clearance in swing)
const WALK_ADDUCT_DEG: readonly number[] = [
  1.2, 2.8, 4.4, 5.5, 5.9, 5.6, 4.9, 4.1,
  3.4, 2.8, 2.4, 2.1, 1.8, 1.5, 1.1, 0.5,
  -0.3, -1.1, -1.7, -2.0, -2.1, -1.9, -1.6, -1.2,
  -0.9, -0.6, -0.4, -0.2, 0.0, 0.3, 0.6, 0.9,
];

// Running hip adduction (deg)
const RUN_ADDUCT_DEG: readonly number[] = [
  1.8, 3.6, 5.2, 6.2, 6.1, 5.2, 3.8, 2.4,
  1.2, 0.3, -0.5, -1.1, -1.5, -1.7, -1.7, -1.5,
  -1.3, -1.1, -0.9, -0.8, -0.7, -0.6, -0.5, -0.3,
  -0.1, 0.1, 0.3, 0.5, 0.7, 0.9, 1.2, 1.5,
];

// Pelvis obliquity (Trendelenburg hip drop, deg, single full cycle)
const WALK_PELVIS_ROLL_DEG: readonly number[] = [
  0.0, 0.9, 1.8, 2.5, 2.9, 2.8, 2.4, 1.8,
  1.2, 0.8, 0.6, 0.6, 0.5, 0.3, 0.1, -0.1,
  -0.0, -0.9, -1.8, -2.5, -2.9, -2.8, -2.4, -1.8,
  -1.2, -0.8, -0.6, -0.6, -0.5, -0.3, -0.1, 0.1,
];

// Pelvis transverse rotation (deg, + = left hip forward at left heel strike)
const WALK_PELVIS_YAW_DEG: readonly number[] = [
  4.2, 4.0, 3.6, 3.0, 2.3, 1.5, 0.7, -0.1,
  -0.9, -1.7, -2.4, -3.0, -3.5, -3.9, -4.1, -4.2,
  -4.2, -4.0, -3.6, -3.0, -2.3, -1.5, -0.7, 0.1,
  0.9, 1.7, 2.4, 3.0, 3.5, 3.9, 4.1, 4.2,
];

// Thorax counter-rotation (deg, out of phase with pelvis for angular momentum balance)
const WALK_THORAX_YAW_DEG: readonly number[] = [
  -3.6, -3.8, -3.7, -3.3, -2.7, -1.9, -1.0, -0.1,
  0.8, 1.7, 2.5, 3.1, 3.5, 3.8, 3.8, 3.7,
  3.6, 3.8, 3.7, 3.3, 2.7, 1.9, 1.0, 0.1,
  -0.8, -1.7, -2.5, -3.1, -3.5, -3.8, -3.8, -3.7,
];

export interface GaitAtlasSample {
  thighL: number;
  thighR: number;
  adductL: number;
  adductR: number;
  calfL: number;
  calfR: number;
  footL: number;
  footR: number;
  toeL: number;
  toeR: number;
  pelvisBobY: number;
  pelvisSwayX: number;
  pelvisPitch: number;
  pelvisRoll: number;
  pelvisYaw: number;
  thoraxYaw: number;
  thoraxRoll: number;
  airborneHeight: number;
  stanceFrac: number;
}

export function gaitReachParams(runBlend: number): { frontReach: number; backPush: number; stanceFrac: number } {
  return {
    frontReach: lerp(0.295, 0.312, runBlend),
    backPush: lerp(0.252, 0.275, runBlend),
    stanceFrac: lerp(0.575, 0.395, runBlend),
  };
}

/**
 * 6-iteration 2D footprint anti-crossing projection (modeled on human-in-motion.ai `Rc()`).
 * Ensures the left and right feet maintain minimum anatomical mediolateral clearance
 * so swinging knees/ankles never clip even at high feminine hip-sway settings.
 */
export function separateFootprints(
  adductL: number,
  adductR: number,
  thighL: number,
  thighR: number,
  minClearance = 0.048,
): { adductL: number; adductR: number } {
  // Approximate mediolateral ankle X separation (meters) from hip width (0.175m) & adduction
  const halfHip = 0.088;
  const legLen = 0.82;
  let aL = adductL;
  let aR = adductR;
  // Sagittal proximity factor: strongest when both legs pass each other near mid-swing
  const zDiff = Math.abs(Math.sin(thighL) - Math.sin(thighR)) * legLen;
  const passWeight = clamp(1 - zDiff / 0.24, 0, 1);
  if (passWeight <= 0.01) return { adductL: aL, adductR: aR };

  for (let iter = 0; iter < 6; iter++) {
    const xL = halfHip - Math.sin(aL) * legLen;
    const xR = -halfHip + Math.sin(aR) * legLen;
    const sep = xL - xR;
    if (sep >= minClearance) break;
    const push = ((minClearance - sep) * 0.5 / legLen) * passWeight;
    aL -= push;
    aR -= push;
  }
  return { adductL: aL, adductR: aR };
}

function evalAtlasLeg(u: number, runBlend: number, hipSway: number): {
  thigh: number;
  adduct: number;
  calf: number;
  foot: number;
  toe: number;
  stanceCos: number;
} {
  const w = ((u % 1) + 1) % 1;
  const { frontReach, backPush, stanceFrac } = gaitReachParams(runBlend);
  const isStance = w < stanceFrac;
  const s = isStance ? w / stanceFrac : (w - stanceFrac) / (1 - stanceFrac);

  // Horizontal foot sweep matches ground odometer speed identically during stance
  // and matches entry/exit tangents across swing so foot contact velocity = 0.
  const a = -Math.sin(frontReach);
  const b = Math.sin(backPush);
  const smoothS = s * s * (3 - 2 * s);
  const tangent = ((b - a) * (1 - stanceFrac)) / stanceFrac;
  const sweep = isStance
    ? lerp(a, b, s)
    : lerp(b, a, smoothS) + tangent * s * (1 - s) * (1 - 2 * s);

  // Clinical double-peak knee & 3-rocker ankle splines blended smoothly across walk -> jog -> run
  const walkKnee = evalPeriodicCubic(WALK_KNEE_DEG, w) * DEG;
  const runKnee = evalPeriodicCubic(RUN_KNEE_DEG, w) * DEG;
  const calf = lerp(walkKnee, runKnee, runBlend);

  const walkAnkle = evalPeriodicCubic(WALK_ANKLE_DEG, w) * DEG;
  const runAnkle = evalPeriodicCubic(RUN_ANKLE_DEG, w) * DEG;
  const ankleTarget = lerp(walkAnkle, runAnkle, runBlend);

  // Solve thigh angle so foot lands directly on the sweep trajectory while preserving clinical knee curve
  const mid = Math.asin(clamp(sweep / Math.max(0.35, Math.cos(calf * 0.5)), -0.94, 0.94));
  const thigh = mid - calf * 0.5;
  // Blend clinical ankle curve with ground-level clearance so sole rolls heel -> flat -> toe
  const foot = lerp(ankleTarget, ankleTarget - thigh - calf * 0.52, 0.42);

  // Metatarsal toe-off dorsiflexion during terminal stance heel rise
  const toeOn = clamp((w - stanceFrac * 0.62) / (stanceFrac * 0.36), 0, 1);
  const toeOff = clamp((w - stanceFrac) / ((1 - stanceFrac) * 0.28), 0, 1);
  const toeEnv = isStance ? toeOn * toeOn * (3 - 2 * toeOn) : 1 - toeOff * toeOff * (3 - 2 * toeOff);
  const toe = lerp(0.30, 0.46, runBlend) * toeEnv;

  // Clinical hip adduction modulated by expressive Sway parameter (walk_lo .. walk_hi)
  const swayMul = lerp(0.45, 1.28, hipSway);
  const adduct = lerp(
    evalPeriodicCubic(WALK_ADDUCT_DEG, w),
    evalPeriodicCubic(RUN_ADDUCT_DEG, w),
    runBlend,
  ) * DEG * swayMul;

  const stanceCos = Math.cos(mid) * Math.cos(calf * 0.5);
  return { thigh, adduct, calf, foot, toe, stanceCos };
}

/**
 * Sample full biomechanical lower-body + pelvis + thorax curves at phase `phase` (radians).
 */
export function sampleBiomechanicalGaitAtlas(
  phase: number,
  runBlend: number,
  hipSway = 0.64,
): GaitAtlasSample {
  const r = clamp(runBlend, 0, 1);
  const sway = clamp(hipSway, 0, 1);
  const u = (((phase / (Math.PI * 2)) % 1) + 1) % 1;
  const { stanceFrac } = gaitReachParams(r);

  const left = evalAtlasLeg(u, r, sway);
  const right = evalAtlasLeg((u + 0.5) % 1, r, sway);

  // Anti-crossing footprint clearance
  const sep = separateFootprints(left.adduct, right.adduct, left.thigh, right.thigh);

  // CoM vertical trajectory: geometric chord drop + loading absorption + genuine double flight at run
  const legLen = 0.82;
  const activeCos = Math.max(left.stanceCos, right.stanceCos);
  const geoDrop = -(1.0 - activeCos) * legLen * 0.80;
  const half = u % 0.5;
  const loadWave = half < 0.22
    ? -Math.sin((half / 0.22) * Math.PI) * lerp(0.011, 0.020, r)
    : 0;
  const flight =
    stanceFrac < 0.5 && half > stanceFrac
      ? Math.sin((Math.PI * (half - stanceFrac)) / (0.5 - stanceFrac)) ** 2
      : 0;
  const airborneHeight = flight * r * 0.65;
  const pelvisBobY = geoDrop + loadWave + airborneHeight * 0.036;

  // Clinical pelvis 3-axis kinematics (composed & stable — zero drunk lateral wobble)
  const swayMul = lerp(0.45, 1.22, sway);
  const pelvisRoll = evalPeriodicCubic(WALK_PELVIS_ROLL_DEG, u) * DEG * lerp(1.0, 0.58, r) * swayMul;
  const pelvisYaw = evalPeriodicCubic(WALK_PELVIS_YAW_DEG, u) * DEG * lerp(0.85, 1.55, r) * lerp(0.75, 1.15, sway);
  const pelvisSwayX = Math.sin(phase - 0.10) * lerp(0.010, 0.0045, r) * swayMul;
  const pelvisPitch = lerp(0.012, 0.032, r) + 0.009 * Math.sin(phase * 2 - 0.35);

  // Counter-rotating thorax for natural angular momentum cancellation
  const thoraxYaw = evalPeriodicCubic(WALK_THORAX_YAW_DEG, u) * DEG * lerp(1.0, 1.75, r);
  const thoraxRoll = -pelvisRoll * 0.78;

  return {
    thighL: left.thigh,
    thighR: right.thigh,
    adductL: sep.adductL,
    adductR: sep.adductR,
    calfL: left.calf,
    calfR: right.calf,
    footL: left.foot,
    footR: right.foot,
    toeL: left.toe,
    toeR: right.toe,
    pelvisBobY,
    pelvisSwayX,
    pelvisPitch,
    pelvisRoll,
    pelvisYaw,
    thoraxYaw,
    thoraxRoll,
    airborneHeight,
    stanceFrac,
  };
}

// ============================================================================
// 2. 6-DOF NONLINEAR ELASTIC SPINE SOLVER (Cubic Energy Gauss-Newton)
// ============================================================================
// Minimizes sum_i (0.5 * a_i * x_i^2 + 0.25 * b_i * x_i^4) subject to sum_i x_i = totalAngle
// across the spinal segments [spine, chest, neck], preventing any single joint from kinking
// while distributing large bends smoothly into adjacent vertebrae (human-in-motion.ai `ee()`).

export interface ElasticSpineDistribution {
  spinePitch: number;
  chestPitch: number;
  neckPitch: number;
  spineRoll: number;
  chestRoll: number;
  neckRoll: number;
  spineYaw: number;
  chestYaw: number;
  neckYaw: number;
}

/**
 * Solve minimum cubic elastic energy split of `total` across 3 segments with linear stiffness `a`
 * and cubic hardening `b` via 4 Newton iterations on the Lagrange multiplier lambda:
 *   a_i * x_i + b_i * x_i^3 = lambda,   sum(x_i) = total
 */
function solveCubicSplit3(
  total: number,
  a0: number, b0: number,
  a1: number, b1: number,
  a2: number, b2: number,
): [number, number, number] {
  if (Math.abs(total) < 1e-6) return [0, 0, 0];
  // Initial linear elastic guess
  const invSum = 1 / a0 + 1 / a1 + 1 / a2;
  let lam = total / invSum;
  let x0 = lam / a0;
  let x1 = lam / a1;
  let x2 = lam / a2;

  const solveOne = (targetLam: number, a: number, b: number, xInit: number): { x: number; dxDlam: number } => {
    let x = xInit;
    for (let k = 0; k < 3; k++) {
      const f = a * x + b * x * x * x - targetLam;
      const df = a + 3 * b * x * x;
      x -= f / df;
    }
    return { x, dxDlam: 1 / (a + 3 * b * x * x) };
  };

  for (let it = 0; it < 4; it++) {
    const r0 = solveOne(lam, a0, b0, x0);
    const r1 = solveOne(lam, a1, b1, x1);
    const r2 = solveOne(lam, a2, b2, x2);
    x0 = r0.x;
    x1 = r1.x;
    x2 = r2.x;
    const err = x0 + x1 + x2 - total;
    if (Math.abs(err) < 1e-5) break;
    lam -= err / (r0.dxDlam + r1.dxDlam + r2.dxDlam);
  }
  return [x0, x1, x2];
}

export class ElasticSpineSolver {
  /**
   * Redistribute combined torso+neck pitch, roll, and yaw smoothly using nonlinear
   * cubic vertebral stiffness (lumbar stiffer in yaw, thoracic supple in yaw/roll,
   * cervical supple with hardening limit so neck never over-rotates).
   */
  solve(input: {
    spinePitch: number;
    chestPitch: number;
    neckPitch: number;
    spineRoll: number;
    chestRoll: number;
    neckRoll: number;
    chestYaw: number;
    neckYaw: number;
  }): ElasticSpineDistribution {
    // Pitch (sagittal): lumbar & thoracic share primary lean, neck stabilizes gently
    const totalTorsoPitch = input.spinePitch + input.chestPitch;
    const [spP, chP, nkPAdd] = solveCubicSplit3(
      totalTorsoPitch,
      1.15, 16.0,   // lumbar spine: firm base, hardens quickly to prevent waist kink
      1.00, 12.0,   // thoracic chest: smooth primary bend
      6.50, 48.0,   // neck receives minor passive carry-through (head stabilizes separately)
    );

    // Roll (coronal): lumbar/thoracic share graceful S-curve
    const totalTorsoRoll = input.spineRoll + input.chestRoll;
    const [spR, chR, nkRAdd] = solveCubicSplit3(
      totalTorsoRoll,
      1.08, 18.0,
      1.22, 16.0,
      5.20, 42.0,
    );

    // Yaw (axial): thoracic rotates freely while lumbar stays anatomically protected (~18% share)
    const totalYaw = input.chestYaw;
    const [spY, chY, nkYAdd] = solveCubicSplit3(
      totalYaw,
      3.80, 32.0,   // lumbar spine naturally resists axial twist
      0.85, 8.0,    // thoracic cage carries majority of counter-rotation
      4.50, 36.0,
    );

    return {
      spinePitch: spP,
      chestPitch: chP,
      neckPitch: input.neckPitch + nkPAdd * 0.35,
      spineRoll: spR,
      chestRoll: chR,
      neckRoll: input.neckRoll + nkRAdd * 0.35,
      spineYaw: spY,
      chestYaw: chY,
      neckYaw: input.neckYaw + nkYAdd * 0.25,
    };
  }
}

// ============================================================================
// 3. EXERTION-COUPLED BREATHING CONTROLLER (human-in-motion.ai `ka` + `So`)
// ============================================================================
// Tracks physiological exertion `hard` in [0, 1] with 9s rise / 16s recovery constants.
// Couples thoracic ribcage rise, clavicle elevation, shoulder clearance, and gaze stabilization.

export interface BreathingOutput {
  exertion: number;
  breathWave: number;
  phaseLaggedWave: number;
  chestPitch: number;
  spinePitch: number;
  clavicleLift: number;
  armOutward: number;
  headCounterPitch: number;
  hipsBobY: number;
}

export class ExertionBreathingController {
  private exertion = 0;
  private phase = 0;

  reset(): void {
    this.exertion = 0;
    this.phase = 0;
  }

  step(dt: number, activityEffort: number): BreathingOutput {
    const safeDt = clamp(dt, 0, 0.1);
    const targetEffort = clamp(activityEffort, 0, 1);

    // Physiological time constants matching human-in-motion.ai: 9s rise, 16s recovery
    const tau = targetEffort > this.exertion ? 9.0 : 16.0;
    this.exertion += (targetEffort - this.exertion) * (1 - Math.exp(-safeDt / tau));

    // Respiratory cycle: T = 4.1s at calm rest -> 1.55s at peak post-sprint exertion
    const period = lerp(4.1, 1.55, this.exertion);
    this.phase = (this.phase + (Math.PI * 2 * safeDt) / period) % (Math.PI * 2);

    // Asymmetric inhale (slightly brisker) / exhale (relaxed sigh) waveform
    const raw = Math.sin(this.phase - 0.18 * Math.sin(this.phase));
    const lagged = Math.sin(this.phase - 0.58 - 0.15 * Math.sin(this.phase - 0.58));

    const amp = lerp(1.0, 2.35, this.exertion);
    return {
      exertion: this.exertion,
      breathWave: raw,
      phaseLaggedWave: lagged,
      chestPitch: raw * 0.022 * amp,
      spinePitch: raw * 0.011 * amp,
      clavicleLift: Math.max(0, lagged * 0.5 + 0.5) * (0.012 + 0.028 * this.exertion),
      armOutward: lagged * 0.016 * amp,
      headCounterPitch: -raw * 0.012 * amp,
      hipsBobY: raw * 0.0038 * lerp(1.0, 0.45, this.exertion),
    };
  }
}

// ============================================================================
// 4. PENTADIAGONAL LDL^T IMPLICIT ELASTIC ROD SOLVER (human-in-motion.ai `Eo`)
// ============================================================================
// Solves (I + s * B^T B) x_next = x_pred in O(m) per frame via pre-factored banded LDL^T
// Cholesky factorization, followed by inextensible segment length projection.
// Unconditionally stable for long ribbons, ponytails, and hair strands even under rapid spins!

export class ImplicitRodStrand {
  readonly count: number;
  readonly d: Float64Array;
  readonly l1: Float64Array;
  readonly l2: Float64Array;
  private readonly tmpX: Float64Array;
  private readonly tmpY: Float64Array;
  private readonly tmpZ: Float64Array;
  private factoredS = -1;

  constructor(count: number) {
    this.count = Math.max(2, count);
    const n = this.count;
    this.d = new Float64Array(n);
    this.l1 = new Float64Array(n);
    this.l2 = new Float64Array(n);
    this.tmpX = new Float64Array(n);
    this.tmpY = new Float64Array(n);
    this.tmpZ = new Float64Array(n);
  }

  /**
   * Factor the symmetric positive-definite pentadiagonal matrix A = I + s * B^T B
   * where B is the discrete 2nd-difference curvature operator (row k has [1, -2, 1]).
   * Particle 0 is pinned (row 0 = [1, 0, ...]).
   */
  private ensureFactored(s: number): void {
    if (Math.abs(s - this.factoredS) < 1e-7) return;
    this.factoredS = s;
    const n = this.count;
    // Build diagonals a0[i], a1[i] = A[i, i+1], a2[i] = A[i, i+2]
    const a0 = new Float64Array(n);
    const a1 = new Float64Array(n);
    const a2 = new Float64Array(n);
    for (let i = 0; i < n; i++) a0[i] = 1.0;

    // Accumulate s * B^T B for interior bending triplets (k-1, k, k+1), k = 1..n-2
    for (let k = 1; k <= n - 2; k++) {
      // [1, -2, 1]^T * [1, -2, 1]
      if (k - 1 > 0) a0[k - 1] += s * 1;
      a0[k] += s * 4;
      a0[k + 1] += s * 1;
      if (k - 1 > 0) a1[k - 1] += s * -2;
      a1[k] += s * -2;
      if (k - 1 > 0) a2[k - 1] += s * 1;
    }

    // Banded LDL^T factorization in O(n)
    this.d.fill(1);
    this.l1.fill(0);
    this.l2.fill(0);
    for (let i = 0; i < n; i++) {
      let di = a0[i];
      if (i >= 1) di -= this.l1[i - 1] * this.l1[i - 1] * this.d[i - 1];
      if (i >= 2) di -= this.l2[i - 2] * this.l2[i - 2] * this.d[i - 2];
      this.d[i] = Math.max(1e-8, di);

      if (i + 1 < n) {
        let s1 = a1[i];
        if (i >= 1) s1 -= this.l1[i - 1] * this.l2[i - 1] * this.d[i - 1];
        this.l1[i] = s1 / this.d[i];
      }
      if (i + 2 < n) {
        this.l2[i] = a2[i] / this.d[i];
      }
    }
  }

  private solve1D(rhs: Float64Array): void {
    const n = this.count;
    // Forward solve L y = rhs
    for (let i = 1; i < n; i++) {
      let v = rhs[i] - this.l1[i - 1] * rhs[i - 1];
      if (i >= 2) v -= this.l2[i - 2] * rhs[i - 2];
      rhs[i] = v;
    }
    // Diagonal solve D z = y
    for (let i = 0; i < n; i++) {
      rhs[i] /= this.d[i];
    }
    // Back solve L^T x = z
    for (let i = n - 2; i >= 0; i--) {
      let v = rhs[i] - this.l1[i] * rhs[i + 1];
      if (i + 2 < n) v -= this.l2[i] * rhs[i + 2];
      rhs[i] = v;
    }
  }

  /**
   * Apply implicit bending smoothing + inextensible segment length projection onto `pos`
   * toward `restTarget` (preserving authored curvature while damping high-frequency jitter).
   */
  solveBendingAndLengths(
    pos: THREE.Vector3[],
    restTarget: THREE.Vector3[],
    lengths: number[],
    dt: number,
    bendRigidity = 0.00127,
  ): void {
    const n = Math.min(this.count, pos.length);
    if (n < 3 || dt <= 0) return;

    let avgLen = 0;
    for (let i = 1; i < n; i++) avgLen += Math.max(0.015, lengths[i] || 0.06);
    avgLen /= Math.max(1, n - 1);
    const L4 = avgLen * avgLen * avgLen * avgLen;
    // Bounded bending parameter matching human-in-motion.ai `s = dt^2 * 0.00127 / L^4`
    const s = clamp((dt * dt * bendRigidity) / Math.max(1e-7, L4), 0.01, 2.4);
    this.ensureFactored(s);

    // Solve in displacement coordinates relative to authored restTarget so natural curve is preserved!
    this.tmpX[0] = 0;
    this.tmpY[0] = 0;
    this.tmpZ[0] = 0;
    for (let i = 1; i < n; i++) {
      this.tmpX[i] = pos[i].x - restTarget[i].x;
      this.tmpY[i] = pos[i].y - restTarget[i].y;
      this.tmpZ[i] = pos[i].z - restTarget[i].z;
    }
    this.solve1D(this.tmpX);
    this.solve1D(this.tmpY);
    this.solve1D(this.tmpZ);

    for (let i = 1; i < n; i++) {
      pos[i].set(
        restTarget[i].x + this.tmpX[i],
        restTarget[i].y + this.tmpY[i],
        restTarget[i].z + this.tmpZ[i],
      );
    }

    // Inextensible forward chain projection from pinned root (2 passes for crisp tension)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n; i++) {
        const prev = pos[i - 1];
        const cur = pos[i];
        const dx = cur.x - prev.x;
        const dy = cur.y - prev.y;
        const dz = cur.z - prev.z;
        const d = Math.hypot(dx, dy, dz);
        const len = Math.max(0.012, lengths[i] || avgLen);
        if (d > 1e-6) {
          const scale = len / d;
          cur.set(prev.x + dx * scale, prev.y + dy * scale, prev.z + dz * scale);
        }
      }
    }
  }
}
