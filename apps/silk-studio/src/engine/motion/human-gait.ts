import * as THREE from 'three';
import type { HumanoidBoneSlot } from '../rig/humanoid.ts';
import type { MotionClip, QuatKeyframe, ScalarKeyframe, Vec3Keyframe } from './types.ts';

const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _q = new THREE.Quaternion();

function qDeg(xDeg: number, yDeg: number, zDeg: number): [number, number, number, number] {
  _e.set(
    THREE.MathUtils.degToRad(xDeg),
    THREE.MathUtils.degToRad(yDeg),
    THREE.MathUtils.degToRad(zDeg),
    'YXZ',
  );
  _q.setFromEuler(_e).normalize();
  return [_q.x, _q.y, _q.z, _q.w];
}

function addSample(
  rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>>,
  slot: HumanoidBoneSlot,
  time: number,
  xDeg: number,
  yDeg: number,
  zDeg: number,
): void {
  if (!rotations[slot]) rotations[slot] = [];
  rotations[slot]!.push({ time, q: qDeg(xDeg, yDeg, zDeg) });
}

/**
 * Smooth periodic Catmull-Rom spline evaluator over phase p in [0, 1).
 * Keys must be sorted by p in [0, 1) (wrapping cleanly across 0 and 1 with C1 continuity).
 */
function samplePeriodicSpline(keys: readonly [number, number][], phase: number): number {
  const n = keys.length;
  const p = ((phase % 1) + 1) % 1;
  let i = n - 1;
  for (let k = 0; k < n; k++) {
    const nextP = k + 1 < n ? keys[k + 1][0] : keys[0][0] + 1;
    const curP = keys[k][0];
    if (p >= curP && p <= nextP) {
      i = k;
      break;
    }
    if (k === 0 && p < curP) {
      i = n - 1;
      break;
    }
  }
  const i0 = (i - 1 + n) % n;
  const i1 = i;
  const i2 = (i + 1) % n;
  const i3 = (i + 2) % n;

  const p1 = keys[i1][0];
  let p2 = keys[i2][0];
  if (p2 <= p1) p2 += 1;
  let pe = p;
  if (pe < p1) pe += 1;

  const t = THREE.MathUtils.clamp((pe - p1) / Math.max(1e-5, p2 - p1), 0, 1);
  const y0 = keys[i0][1];
  const y1 = keys[i1][1];
  const y2 = keys[i2][1];
  const y3 = keys[i3][1];

  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * y1 +
      (-y0 + y2) * t +
      (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 +
      (-y0 + 3 * y1 - 3 * y2 + y3) * t3)
  );
}

/**
 * 1. Natural Contrapposto Human Stand (6.0s breathing loop)
 *    - Authentic asymmetric human weight shift onto the right stance leg (+hipShift, pelvic drop,
 *      counter-tilted thorax & level shoulders, softly unlocked left knee, relaxed arms at -77°).
 */
export function buildHumanStand(): MotionClip {
  const duration = 6.0;
  const fps = 30;
  const frames = Math.round(duration * fps);
  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [], smile: [] };

  for (let f = 0; f <= frames; f++) {
    const time = (f / frames) * duration;
    const p = (time / duration) * Math.PI * 2;
    const breath = Math.sin(p * 2); // 2 calm breaths per 6s
    const microShift = Math.sin(p); // subtle weight sway

    // Weight rests primarily over right leg (-X), left leg softly unloaded forward/outward
    rootPos.push({
      time,
      v: [-0.026 + 0.006 * microShift, -0.008 + 0.003 * breath, 0.004 * Math.cos(p)],
    });

    // Pelvis tilts down gently on unloaded left side (-Z roll drops +X hip)
    addSample(rotations, 'hips', time, 2.0, 5.0 + 1.5 * microShift, -3.8 + 0.7 * microShift);
    // Spine & chest counter-balance so shoulders stay poised & horizontal
    addSample(rotations, 'spine', time, -1.2 + 0.8 * breath, -2.5 - 0.8 * microShift, 2.4 - 0.4 * microShift);
    addSample(rotations, 'chest', time, -1.5 + 1.4 * breath, -3.0 - 0.7 * microShift, 2.0 - 0.3 * microShift);
    addSample(rotations, 'neck', time, 0.8 - 0.5 * breath, 1.0, -0.6);
    addSample(rotations, 'head', time, 1.5 - 0.8 * breath, -2.5 + 2.2 * Math.sin(p * 0.5), 1.8 * Math.cos(p));

    // T-Pose normalized natural relaxed hanging arms (-77° from horizontal, gentle elbow curve)
    addSample(rotations, 'leftUpperArm', time, 4 + 1.5 * breath, 4, -76.5 - 1.2 * breath);
    addSample(rotations, 'leftLowerArm', time, -13 - 1.5 * breath, 0, -4);
    addSample(rotations, 'leftHand', time, 0, 0, -5);

    addSample(rotations, 'rightUpperArm', time, 3 + 1.5 * breath, -4, 77.5 + 1.2 * breath);
    addSample(rotations, 'rightLowerArm', time, -14 - 1.5 * breath, 0, 4);
    addSample(rotations, 'rightHand', time, 0, 0, 5);

    // Right stance leg grounded cleanly; left leg gently relaxed slightly forward & unlocked knee
    addSample(rotations, 'rightUpperLeg', time, 1.5, -2.5, -2.2);
    addSample(rotations, 'rightLowerLeg', time, 4.0, 0, 0);
    addSample(rotations, 'rightFoot', time, -4.5, 0, 0);

    addSample(rotations, 'leftUpperLeg', time, -7.5, 5.5, 4.2);
    addSample(rotations, 'leftLowerLeg', time, 11.5, 0, 0);
    addSample(rotations, 'leftFoot', time, -3.5, 0, 0);

    // Natural blink every ~3s
    const bt = time % 3.0;
    const blink = bt > 2.78 && bt < 2.96 ? Math.sin(((bt - 2.78) / 0.18) * Math.PI) : 0;
    morphs.blink.push({ time, v: blink });
    morphs.smile.push({ time, v: 0.22 });
  }

  return {
    id: 'gait-stand',
    label: '步态基准：真人自然站立 (重心平衡)',
    source: 'builtin',
    duration,
    bpm: 60,
    loop: true,
    allowAirborne: false,
    armSpace: 't-pose',
    flatFoot: true,
    rootPos,
    rotations,
    morphs,
  };
}

/**
 * 2. Biomechanical Natural Human Walk (112 BPM · Perry & Burnfield 8-Phase Gait Cycle)
 *    - Full physiological gait: Heel Strike (-9° dorsiflexion) -> Loading Response (16° shock knee flex)
 *      -> Mid-Stance inverted pendulum crest -> Toe-Off (+17° plantarflexion push-off) -> Swing (58° knee lift)
 *    - Authentic lateral CoM shift over stance foot, Trendelenburg pelvic drop, counter-rotating thorax,
 *      anti-phase natural arm swing & stabilized gaze!
 */
export function buildHumanWalk(): MotionClip {
  const bpm = 112;
  const cycles = 2; // 4 steps = 4 beats
  const stepDur = 60 / bpm;
  const duration = stepDur * 2 * cycles; // ~2.143s seamless loop
  const fps = 40;
  const frames = Math.round(duration * fps);

  // Biomechanical gait curves over single stride phase s in [0, 1) (s=0: Heel Strike, s=0.5: Toe-Off)
  // Remember root-space signs: -X thigh = forward flexion, +X knee = flexion, -X foot = dorsiflexion (toes up)
  const THIGH_X: [number, number][] = [
    [0.0, -24],   // Initial Contact (Heel Strike)
    [0.12, -17],  // Loading Response
    [0.30, 1],    // Mid-Stance (leg passes vertical)
    [0.50, 15],   // Terminal Stance / Pre-Swing (hip extension behind body)
    [0.64, 5],    // Initial Swing
    [0.78, -17],  // Mid-Swing (thigh accelerates forward)
    [0.92, -26],  // Terminal Swing (slight deceleration before heel strike)
  ];
  const KNEE_X: [number, number][] = [
    [0.0, 5],     // Nearly extended at Heel Strike (soft 5° cushion)
    [0.13, 16],   // Loading Response shock-absorption wave!
    [0.32, 6],    // Mid-Stance vault over stance leg
    [0.50, 24],   // Pre-Swing knee unlock
    [0.68, 56],   // Mid-Swing ground clearance peak!
    [0.86, 18],   // Terminal Swing extension
    [0.96, 6],
  ];
  const FOOT_X: [number, number][] = [
    [0.0, -9],    // Heel Strike: toes lifted cleanly so heel hits first!
    [0.10, 2],    // Foot Flat
    [0.32, -5],   // Mid-Stance tibial progression
    [0.52, 17],   // Push-Off plantarflexion (heel rises, toes push off!)
    [0.70, -4],   // Swing dorsiflexion (toes clear floor!)
    [0.90, -8],   // Prepare for next Heel Strike
  ];
  // Arm swing is anti-phase with ipsilateral leg (when leg is at s=0 forward, same-side arm is back!)
  const ARM_X: [number, number][] = [
    [0.0, 17],    // Back swing peak when same-side heel strikes forward
    [0.25, -2],   // Passing neutral side
    [0.50, -21],  // Forward swing peak when opposite heel strikes
    [0.75, 1],
  ];
  const ELBOW_X: [number, number][] = [
    [0.0, -10],   // Relaxed extension on backswing
    [0.25, -17],
    [0.50, -27],  // Natural gentle bend on forward swing
    [0.75, -15],
  ];

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [], smile: [] };

  for (let f = 0; f <= frames; f++) {
    const time = (f / frames) * duration;
    const stridePhase = (time / (stepDur * 2)) % 1;
    const pL = stridePhase;               // Left leg phase (0 = L Heel Strike)
    const pR = (stridePhase + 0.5) % 1;   // Right leg 180° out of phase
    const rad = stridePhase * Math.PI * 2;

    // CoM lateral transfer over stance leg (+X during L mid-stance pL≈0.25, -X during R mid-stance pL≈0.75)
    const hipX = 0.030 * Math.sin(rad);
    // Double-frequency inverted pendulum vertical excursion (crests at mid-stance 0.30 & 0.80, troughs at double-support)
    const hipY = -0.018 + 0.020 * Math.sin(rad * 2 - Math.PI * 0.62);
    const hipZ = 0.008 * Math.cos(rad * 2);
    rootPos.push({ time, v: [hipX, hipY, hipZ] });

    // Pelvic obliquity (Trendelenburg drop on swing side) + axial yaw (forward hip leads)
    const hipRoll = 3.6 * Math.sin(rad);       // +Roll lifts L hip during L stance, drops R swing hip
    const hipYaw = -6.8 * Math.cos(rad);       // -Yaw advances L hip (+X -> +Z) at L Heel Strike (pL=0)
    const hipPitch = 3.2 + 1.4 * Math.cos(rad * 2);
    addSample(rotations, 'hips', time, hipPitch, hipYaw, hipRoll);

    // Thoracic counter-rotation cancels pelvic angular momentum & stabilizes shoulders!
    const spineRoll = -2.2 * Math.sin(rad);
    const chestRoll = -1.6 * Math.sin(rad);
    const spineYaw = 3.6 * Math.cos(rad);
    const chestYaw = 4.6 * Math.cos(rad);
    addSample(rotations, 'spine', time, -0.8, spineYaw, spineRoll);
    addSample(rotations, 'chest', time, -1.2 + 1.0 * Math.cos(rad * 2), chestYaw, chestRoll);

    // Stabilized gaze: head counters chest yaw smoothly to look ahead
    addSample(rotations, 'neck', time, 0.5, -1.8 * Math.cos(rad), 0.4 * Math.sin(rad));
    addSample(rotations, 'head', time, 1.0 - 0.8 * Math.cos(rad * 2), -2.4 * Math.cos(rad), 0.6 * Math.sin(rad));

    // Left & Right Legs (subtle natural abduction keeps thighs clean & prevents inner-leg brush on tall rigs!)
    const lThighX = samplePeriodicSpline(THIGH_X, pL);
    const lKneeX = samplePeriodicSpline(KNEE_X, pL);
    const lFootX = samplePeriodicSpline(FOOT_X, pL);
    addSample(rotations, 'leftUpperLeg', time, lThighX, 2.5, 2.4 - 1.0 * Math.sin(rad));
    addSample(rotations, 'leftLowerLeg', time, lKneeX, 0, 0);
    addSample(rotations, 'leftFoot', time, lFootX, 0, 0);

    const rThighX = samplePeriodicSpline(THIGH_X, pR);
    const rKneeX = samplePeriodicSpline(KNEE_X, pR);
    const rFootX = samplePeriodicSpline(FOOT_X, pR);
    addSample(rotations, 'rightUpperLeg', time, rThighX, -2.5, -2.4 - 1.0 * Math.sin(rad));
    addSample(rotations, 'rightLowerLeg', time, rKneeX, 0, 0);
    addSample(rotations, 'rightFoot', time, rFootX, 0, 0);

    // Left & Right Arms (T-Pose normalized, graceful -71° drop gives wide kimono sleeves & coats clean breathing clearance!)
    const lArmX = samplePeriodicSpline(ARM_X, pL);
    const lElbowX = samplePeriodicSpline(ELBOW_X, pL);
    addSample(rotations, 'leftUpperArm', time, lArmX, 5, -71);
    addSample(rotations, 'leftLowerArm', time, lElbowX, 0, -5);
    addSample(rotations, 'leftHand', time, -3, 0, -4);

    const rArmX = samplePeriodicSpline(ARM_X, pR);
    const rElbowX = samplePeriodicSpline(ELBOW_X, pR);
    addSample(rotations, 'rightUpperArm', time, rArmX, -5, 71);
    addSample(rotations, 'rightLowerArm', time, rElbowX, 0, 5);
    addSample(rotations, 'rightHand', time, -3, 0, 4);

    const blink = time > 1.72 && time < 1.88 ? Math.sin(((time - 1.72) / 0.16) * Math.PI) : 0;
    morphs.blink.push({ time, v: blink });
    morphs.smile.push({ time, v: 0.25 });
  }

  return {
    id: 'gait-walk',
    label: '步态基准：真人自然走路 (112 BPM)',
    source: 'builtin',
    duration,
    bpm,
    loop: true,
    allowAirborne: false,
    armSpace: 't-pose',
    flatFoot: true,
    rootPos,
    rotations,
    morphs,
  };
}

/**
 * 3. Biomechanical Natural Human Jog / Run (164 BPM · Real Flight Phase!)
 *    - Authentic airborne flight phase (allowAirborne=true), 11° forward athletic lean,
 *      midfoot impact shock absorption (35° stance knee flex), 94° recovery heel kick,
 *      86° bent-elbow pumping arm drive & energetic spring bounce!
 */
export function buildHumanRun(): MotionClip {
  const bpm = 164;
  const cycles = 2;
  const stepDur = 60 / bpm;
  const duration = stepDur * 2 * cycles; // ~1.463s seamless loop
  const fps = 45;
  const frames = Math.round(duration * fps);

  // Single-leg running gait (s=0: Midfoot Strike, s=0.14: Max Absorption, s=0.32: Toe-Off -> Flight!)
  const THIGH_X: [number, number][] = [
    [0.0, -29],   // Midfoot Contact
    [0.14, -12],  // Max Stance Absorption
    [0.32, 20],   // Explosive Toe-Off extension
    [0.48, 18],   // Early Flight Follow-Through
    [0.64, -16],  // Swing Recovery
    [0.80, -41],  // Natural Athletic High Knee Drive Peak!
    [0.92, -35],  // Descent toward Contact
  ];
  const KNEE_X: [number, number][] = [
    [0.0, 16],    // Bent knee at contact (never straight-legged!)
    [0.14, 34],   // Deep elastic shock absorption!
    [0.32, 15],   // Extension push-off
    [0.52, 86],   // Athletic heel-kick fold in early swing!
    [0.68, 78],   // Compact swing lever
    [0.84, 32],   // Unfolding lower leg
    [0.95, 18],
  ];
  const FOOT_X: [number, number][] = [
    [0.0, -4],    // Midfoot strike
    [0.14, -10],  // Ankle dorsiflexion load
    [0.33, 24],   // Explosive plantarflexion push-off!
    [0.55, 8],
    [0.78, -8],   // Dorsiflexed recovery
  ];
  const ARM_X: [number, number][] = [
    [0.0, 34],    // Back drive peak
    [0.25, -4],
    [0.50, -42],  // Forward punch peak
    [0.75, 2],
  ];
  const ELBOW_X: [number, number][] = [
    [0.0, -76],   // Athletic bent elbow opens slightly on backswing
    [0.25, -86],
    [0.50, -96],  // Tighter 96° pump on forward drive
    [0.75, -84],
  ];

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [], smile: [] };

  for (let f = 0; f <= frames; f++) {
    const time = (f / frames) * duration;
    const stridePhase = (time / (stepDur * 2)) % 1;
    const pL = stridePhase;
    const pR = (stridePhase + 0.5) % 1;
    const rad = stridePhase * Math.PI * 2;

    // Spring-mass vertical CoM oscillation: low at mid-stance absorption (0.14 & 0.64), airborne peak at flight (0.40 & 0.90)!
    const springWave = Math.sin(rad * 2 - Math.PI * 0.85);
    const hipY = 0.008 + 0.062 * springWave;
    const hipX = 0.022 * Math.sin(rad);
    const hipZ = 0.014 * Math.cos(rad * 2);
    rootPos.push({ time, v: [hipX, hipY, hipZ] });

    // Athletic forward lean (~11° combined across pelvis + spine + chest)
    const hipRoll = 4.4 * Math.sin(rad);
    const hipYaw = -9.5 * Math.cos(rad);
    addSample(rotations, 'hips', time, 7.5 + 2.0 * springWave, hipYaw, hipRoll);
    addSample(rotations, 'spine', time, 4.5, 5.5 * Math.cos(rad), -2.8 * Math.sin(rad));
    addSample(rotations, 'chest', time, 4.0 - 1.5 * springWave, 7.5 * Math.cos(rad), -2.0 * Math.sin(rad));
    addSample(rotations, 'neck', time, -5.0, -3.5 * Math.cos(rad), 0.5 * Math.sin(rad));
    addSample(rotations, 'head', time, -6.5 + 1.2 * springWave, -4.5 * Math.cos(rad), 0.6 * Math.sin(rad));

    addSample(rotations, 'leftUpperLeg', time, samplePeriodicSpline(THIGH_X, pL), 2, 1.5);
    addSample(rotations, 'leftLowerLeg', time, samplePeriodicSpline(KNEE_X, pL), 0, 0);
    addSample(rotations, 'leftFoot', time, samplePeriodicSpline(FOOT_X, pL), 0, 0);

    addSample(rotations, 'rightUpperLeg', time, samplePeriodicSpline(THIGH_X, pR), -2, -1.5);
    addSample(rotations, 'rightLowerLeg', time, samplePeriodicSpline(KNEE_X, pR), 0, 0);
    addSample(rotations, 'rightFoot', time, samplePeriodicSpline(FOOT_X, pR), 0, 0);

    // Pumping runner arms (T-Pose normalized, ~73° down with elbows tucked slightly near ribcage)
    addSample(rotations, 'leftUpperArm', time, samplePeriodicSpline(ARM_X, pL), 8, -73);
    addSample(rotations, 'leftLowerArm', time, samplePeriodicSpline(ELBOW_X, pL), -10, -4);
    addSample(rotations, 'leftHand', time, -6, 0, -6);

    addSample(rotations, 'rightUpperArm', time, samplePeriodicSpline(ARM_X, pR), -8, 73);
    addSample(rotations, 'rightLowerArm', time, samplePeriodicSpline(ELBOW_X, pR), 10, 4);
    addSample(rotations, 'rightHand', time, -6, 0, 6);

    morphs.blink.push({ time, v: 0 });
    morphs.smile.push({ time, v: 0.35 });
  }

  return {
    id: 'gait-run',
    label: '步态基准：真人自然跑步 (164 BPM · 含腾空相)',
    source: 'builtin',
    duration,
    bpm,
    loop: true,
    allowAirborne: true,
    armSpace: 't-pose',
    flatFoot: true,
    rootPos,
    rotations,
    morphs,
  };
}

/**
 * 4. Poised Runway Model Catwalk (108 BPM)
 *    - Narrow centerline foot placement (adduction), graceful figure-8 hip sway,
 *      tall poised chest & head stability, crisp soft arm trail.
 */
export function buildHumanCatwalk(): MotionClip {
  const bpm = 108;
  const stepDur = 60 / bpm;
  const duration = stepDur * 4; // 2 full strides
  const fps = 40;
  const frames = Math.round(duration * fps);

  const THIGH_X: [number, number][] = [
    [0.0, -25],
    [0.15, -14],
    [0.35, 3],
    [0.52, 16],
    [0.72, -16],
    [0.90, -27],
  ];
  const KNEE_X: [number, number][] = [
    [0.0, 4],
    [0.14, 11],
    [0.34, 4],
    [0.52, 22],
    [0.70, 48],
    [0.88, 12],
  ];
  const FOOT_X: [number, number][] = [
    [0.0, -6],
    [0.12, 2],
    [0.34, -3],
    [0.54, 18],
    [0.74, -4],
  ];

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [], smile: [] };

  for (let f = 0; f <= frames; f++) {
    const time = (f / frames) * duration;
    const stridePhase = (time / (stepDur * 2)) % 1;
    const pL = stridePhase;
    const pR = (stridePhase + 0.5) % 1;
    const rad = stridePhase * Math.PI * 2;

    // Runway hip sway + graceful vertical glide
    rootPos.push({
      time,
      v: [0.044 * Math.sin(rad), -0.012 + 0.016 * Math.sin(rad * 2 - Math.PI * 0.55), 0],
    });

    const hipRoll = 6.2 * Math.sin(rad);
    const hipYaw = -10.5 * Math.cos(rad);
    addSample(rotations, 'hips', time, 2.0, hipYaw, hipRoll);
    addSample(rotations, 'spine', time, -1.5, 5.5 * Math.cos(rad), -3.8 * Math.sin(rad));
    addSample(rotations, 'chest', time, -2.0, 6.0 * Math.cos(rad), -2.6 * Math.sin(rad));
    addSample(rotations, 'neck', time, 0.5, -1.2 * Math.cos(rad), 0.3 * Math.sin(rad));
    addSample(rotations, 'head', time, 0.5, -2.0 * Math.cos(rad), 0.5 * Math.sin(rad));

    // Slight thigh adduction (z inward) puts feet elegantly along runway centerline
    addSample(rotations, 'leftUpperLeg', time, samplePeriodicSpline(THIGH_X, pL), 2.0, -3.5 - 1.5 * Math.sin(rad));
    addSample(rotations, 'leftLowerLeg', time, samplePeriodicSpline(KNEE_X, pL), 0, 0);
    addSample(rotations, 'leftFoot', time, samplePeriodicSpline(FOOT_X, pL), 0, 0);

    addSample(rotations, 'rightUpperLeg', time, samplePeriodicSpline(THIGH_X, pR), -2.0, 3.5 - 1.5 * Math.sin(rad));
    addSample(rotations, 'rightLowerLeg', time, samplePeriodicSpline(KNEE_X, pR), 0, 0);
    addSample(rotations, 'rightFoot', time, samplePeriodicSpline(FOOT_X, pR), 0, 0);

    addSample(rotations, 'leftUpperArm', time, 11 * Math.cos(rad), 4, -77);
    addSample(rotations, 'leftLowerArm', time, -12 - 5 * Math.max(0, -Math.cos(rad)), 0, -4);
    addSample(rotations, 'leftHand', time, 0, 0, -5);

    addSample(rotations, 'rightUpperArm', time, -11 * Math.cos(rad), -4, 77);
    addSample(rotations, 'rightLowerArm', time, -12 - 5 * Math.max(0, Math.cos(rad)), 0, 4);
    addSample(rotations, 'rightHand', time, 0, 0, 5);

    morphs.blink.push({ time, v: 0 });
    morphs.smile.push({ time, v: 0.38 });
  }

  return {
    id: 'gait-catwalk',
    label: '步态基准：T台模特猫步 (108 BPM)',
    source: 'builtin',
    duration,
    bpm,
    loop: true,
    allowAirborne: false,
    armSpace: 't-pose',
    flatFoot: true,
    rootPos,
    rotations,
    morphs,
  };
}
