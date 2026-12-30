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

function smooth(a: number, b: number, t: number): number {
  const u = Math.max(0, Math.min(1, (t - a) / Math.max(1e-5, b - a)));
  return u * u * (3 - 2 * u);
}

function pulse(t: number, a: number, b: number, c: number, d: number): number {
  return smooth(a, b, t) * (1 - smooth(c, d, t));
}

/**
 * High-Complexity 32-Beat Idol Dance Showcase (128 BPM, 15.0s loop)
 * ================================================================
 * Specifically engineered to stress-test EVERY aspect of our 100% pure-native engine
 * across all 6 heterogeneous Genshin & StarRail rigs:
 *   Section A (beats 0..8):  Cross-Step Groove, Torso Wave, Swing Arms & Wink
 *   Section B (beats 8..16): 75° Alternating High Kicks & Attitude Balance
 *                            -> Stress-tests XPBD Skirt leg collision + real 3D Footwear attachment
 *   Section C (beats 16..24): Full 360° Pirouette Spin + Deep Squat Drop (-0.34m) & Pop-Up
 *                            -> Stress-tests Foot IK anti-penetration + OutfitDynamics hair/ribbon whip
 *   Section D (beats 24..32): Syncopated Toe-Tap Shuffle, Lyric Lip-Sync & Grand Finale Pose
 */
export function buildComplexIdolDance(): MotionClip {
  const bpm = 128;
  const beatsTotal = 32;
  const duration = (beatsTotal * 60) / bpm; // 15.0s
  const fps = 30;
  const frames = Math.round(duration * fps);

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = {
    blink: [],
    smile: [],
    winkL: [],
    mouthA: [],
  };

  for (let f = 0; f <= frames; f++) {
    const time = (f / frames) * duration;
    const beat = (time * bpm) / 60;
    const bar = Math.floor(beat / 4);
    const bPhase = beat * Math.PI * 2;
    const halfBeat = beat * Math.PI;

    let hipX = 0;
    let hipY = 0;
    let hipZ = 0;
    let hipPitch = 0;
    let hipYaw = 0;
    let hipRoll = 0;

    let spinePitch = 0;
    let spineYaw = 0;
    let spineRoll = 0;
    let chestPitch = 0;
    let chestYaw = 0;
    let chestRoll = 0;
    let headPitch = 0;
    let headYaw = 0;
    let headRoll = 0;

    // Arms (relax down slightly from T/A bind pose: z ≈ ±48° drops arms toward sides)
    let lArmX = 0, lArmY = 0, lArmZ = -48;
    let rArmX = 0, rArmY = 0, rArmZ = 48;
    let lElbowX = -18, lElbowY = 0, lElbowZ = 0;
    let rElbowX = -18, rElbowY = 0, rElbowZ = 0;
    let lHandZ = 0, rHandZ = 0;

    // Legs (in root space: -X pitches thigh forward/up, +X bends knee back)
    let lThighX = 0, lThighY = 0, lThighZ = 0;
    let rThighX = 0, rThighY = 0, rThighZ = 0;
    let lKneeX = 4, rKneeX = 4;
    let lFootX = -4, rFootX = -4;

    let smile = 0.35;
    let winkL = 0;
    let mouthA = 0;
    let blink = 0;

    if (beat < 8) {
      // ── Section A: Cross-Step Groove + Torso Wave + Expressive Arms ────
      const groove = Math.sin(halfBeat);
      const bounce = Math.abs(Math.sin(halfBeat));
      hipX = groove * 0.14;
      hipY = -0.045 * bounce;
      hipZ = Math.sin(beat * Math.PI * 0.5) * 0.06;
      hipYaw = groove * 18;
      hipRoll = -groove * 9;

      spinePitch = 5 + 6 * Math.sin(bPhase);
      spineYaw = -groove * 14;
      spineRoll = groove * 8;
      chestPitch = 6 * Math.sin(bPhase - 0.8);
      chestYaw = -groove * 12;
      headYaw = groove * 16;
      headRoll = groove * 10;
      headPitch = -4 + 6 * Math.sin(bPhase);

      // Rhythmic alternating arm sweeps
      lArmZ = -24 + 42 * Math.sin(halfBeat);
      rArmZ = 24 + 42 * Math.sin(halfBeat);
      lArmX = -38 * Math.max(0, Math.sin(halfBeat)) - 12;
      rArmX = -38 * Math.max(0, -Math.sin(halfBeat)) - 12;
      lElbowX = -45 - 32 * Math.max(0, Math.sin(halfBeat));
      rElbowX = -45 - 32 * Math.max(0, -Math.sin(halfBeat));

      // Crisp bouncy step legs
      const stepL = Math.max(0, Math.sin(halfBeat));
      const stepR = Math.max(0, -Math.sin(halfBeat));
      lThighX = -26 * stepL - 8 * bounce;
      rThighX = -26 * stepR - 8 * bounce;
      lThighZ = 8 * stepL;
      rThighZ = -8 * stepR;
      lKneeX = 42 * stepL + 16 * bounce;
      rKneeX = 42 * stepR + 16 * bounce;
      lFootX = -14 * stepL;
      rFootX = -14 * stepR;

      winkL = pulse(beat, 3.2, 3.5, 4.1, 4.5);
      mouthA = 0.25 * Math.max(0, Math.sin(bPhase * 2));
    } else if (beat < 16) {
      // ── Section B: Alternating 75° High Kicks & Fan-Kick Extension ─────
      // Right leg high kick (beats 8.5..11.5), Left leg high kick (beats 12.5..15.5)
      const kickR = pulse(beat, 8.6, 9.6, 10.4, 11.4);
      const kickL = pulse(beat, 12.6, 13.6, 14.4, 15.4);
      const prep = Math.abs(Math.sin(halfBeat)) * (1 - Math.max(kickR, kickL));

      hipX = -0.09 * kickR + 0.09 * kickL;
      hipY = -0.05 * prep - 0.02 * Math.max(kickR, kickL);
      hipRoll = 12 * kickR - 12 * kickL;
      hipYaw = -16 * kickR + 16 * kickL;
      hipPitch = -10 * Math.max(kickR, kickL);

      spinePitch = -8 * Math.max(kickR, kickL) + 6 * prep;
      chestYaw = 20 * kickR - 20 * kickL;
      headYaw = 14 * kickR - 14 * kickL;
      headRoll = -10 * kickR + 10 * kickL;

      // Wide dramatic counter-balance arms during high kicks
      lArmZ = 18 * kickR + 48 * kickL - 36 * (1 - Math.max(kickR, kickL));
      rArmZ = -48 * kickR - 18 * kickL + 36 * (1 - Math.max(kickR, kickL));
      lArmX = -46 * kickR - 22 * kickL;
      rArmX = -22 * kickR - 46 * kickL;
      lElbowX = -28 * (1 - kickR) - 10 * kickR;
      rElbowX = -28 * (1 - kickL) - 10 * kickL;

      // 75° high kick thigh pitch + slight outward sweep (forces Skirt XPBD capsule collision!)
      rThighX = -76 * kickR - 12 * prep;
      rThighZ = -16 * kickR;
      rKneeX = 12 * kickR + 24 * prep;
      rFootX = 34 * kickR; // pointed ballet toe!

      lThighX = -76 * kickL - 12 * prep;
      lThighZ = 16 * kickL;
      lKneeX = 12 * kickL + 24 * prep;
      lFootX = 34 * kickL;

      smile = 0.65;
      mouthA = 0.4 * Math.max(kickR, kickL);
    } else if (beat < 24) {
      // ── Section C: High-Speed 360° Pirouette Spin + Deep Squat Drop ────
      const spinT = smooth(16.2, 19.6, beat);
      const squat = pulse(beat, 20.1, 21.3, 22.2, 23.6);
      const spinActive = pulse(beat, 16.0, 16.5, 19.3, 19.9);

      // Full 360° root rotation whips hair, ribbons, and skirt via WASM spring inertia!
      hipYaw = spinT * 360;
      hipY = 0.035 * spinActive - 0.31 * squat;
      hipPitch = 16 * squat;

      spinePitch = 18 * squat - 6 * spinActive;
      chestPitch = 10 * squat;
      headPitch = -22 * squat; // keep eyes looking forward at camera during deep squat!
      headYaw = 15 * Math.sin(spinT * Math.PI * 2); // ballet spotting head turn

      // Raised overhead ballet arms during spin -> sharp V-drop on squat
      lArmZ = 56 * spinActive - 32 * (1 - spinActive) + 22 * squat;
      rArmZ = -56 * spinActive + 32 * (1 - spinActive) - 22 * squat;
      lArmX = -58 * spinActive - 44 * squat;
      rArmX = -58 * spinActive - 44 * squat;
      lElbowX = -54 * spinActive - 62 * squat;
      rElbowX = -54 * spinActive - 62 * squat;

      // Passé raised right knee during pirouette -> deep symmetric 98° knee squat!
      rThighX = -52 * spinActive - 68 * squat;
      rThighZ = -22 * spinActive - 14 * squat;
      rKneeX = 92 * spinActive + 106 * squat;
      rFootX = 28 * spinActive - 38 * squat;

      lThighX = -68 * squat;
      lThighZ = 14 * squat;
      lKneeX = 106 * squat;
      lFootX = -38 * squat;

      smile = 0.72;
      mouthA = 0.5 * squat;
    } else {
      // ── Section D: Syncopated Shuffle, Lyric Bounce & Grand Finale Pose ─
      const shuffleZone = 1 - smooth(28.4, 29.4, beat);
      const finale = smooth(28.8, 30.2, beat);
      const fast = Math.sin(bPhase);
      const hop = Math.abs(Math.sin(bPhase));

      hipX = (fast * 0.11) * shuffleZone + 0.05 * finale;
      hipY = -0.04 * hop * shuffleZone - 0.02 * finale;
      hipYaw = (fast * 22) * shuffleZone - 18 * finale;
      hipRoll = (-fast * 8) * shuffleZone + 7 * finale;

      spineYaw = (-fast * 16) * shuffleZone + 14 * finale;
      chestYaw = (-fast * 12) * shuffleZone + 10 * finale;
      chestPitch = -5 * finale;
      headYaw = (fast * 12) * shuffleZone + 8 * finale;
      headRoll = (fast * 7) * shuffleZone - 11 * finale;
      headPitch = -4 * finale;

      // Shuffle waves -> Grand Finale heart/salute flourish
      lArmZ = (-16 + 38 * fast) * shuffleZone + 54 * finale;
      rArmZ = (16 + 38 * fast) * shuffleZone + 24 * finale;
      lArmX = (-32 * Math.max(0, fast)) * shuffleZone - 42 * finale;
      rArmX = (-32 * Math.max(0, -fast)) * shuffleZone - 30 * finale;
      lElbowX = (-56 * hop) * shuffleZone - 34 * finale;
      rElbowX = (-56 * (1 - hop)) * shuffleZone - 72 * finale;
      lHandZ = 18 * finale;
      rHandZ = -22 * finale;

      const tapL = Math.max(0, fast) * shuffleZone;
      const tapR = Math.max(0, -fast) * shuffleZone;
      lThighX = -32 * tapL - 14 * finale;
      rThighX = -32 * tapR + 6 * finale;
      lThighZ = 10 * tapL + 8 * finale;
      rThighZ = -10 * tapR - 6 * finale;
      lKneeX = 52 * tapL + 22 * finale;
      rKneeX = 52 * tapR + 6 * finale;
      lFootX = 14 * tapL + 12 * finale;
      rFootX = 14 * tapR - 6 * finale;

      smile = 0.45 + 0.5 * finale;
      winkL = pulse(beat, 29.8, 30.2, 31.4, 31.9);
      mouthA = 0.42 * Math.max(0, Math.sin(bPhase * 1.5)) * shuffleZone;
    }

    // Natural periodic blinks
    if (bar % 2 === 1 && beat % 4 > 2.4 && beat % 4 < 2.65) {
      blink = Math.sin(((beat % 4 - 2.4) / 0.25) * Math.PI);
    }

    rootPos.push({ time, v: [hipX, hipY, hipZ] });
    addSample(rotations, 'hips', time, hipPitch, hipYaw, hipRoll);
    addSample(rotations, 'spine', time, spinePitch, spineYaw, spineRoll);
    addSample(rotations, 'chest', time, chestPitch, chestYaw, chestRoll);
    addSample(rotations, 'head', time, headPitch, headYaw, headRoll);

    addSample(rotations, 'leftUpperArm', time, lArmX, lArmY, lArmZ);
    addSample(rotations, 'rightUpperArm', time, rArmX, rArmY, rArmZ);
    addSample(rotations, 'leftLowerArm', time, lElbowX, lElbowY, lElbowZ);
    addSample(rotations, 'rightLowerArm', time, rElbowX, rElbowY, rElbowZ);
    addSample(rotations, 'leftHand', time, 0, 0, lHandZ);
    addSample(rotations, 'rightHand', time, 0, 0, rHandZ);

    addSample(rotations, 'leftUpperLeg', time, lThighX, lThighY, lThighZ);
    addSample(rotations, 'rightUpperLeg', time, rThighX, rThighY, rThighZ);
    addSample(rotations, 'leftLowerLeg', time, lKneeX, 0, 0);
    addSample(rotations, 'rightLowerLeg', time, rKneeX, 0, 0);
    addSample(rotations, 'leftFoot', time, lFootX, 0, 0);
    addSample(rotations, 'rightFoot', time, rFootX, 0, 0);

    morphs.blink.push({ time, v: blink });
    morphs.smile.push({ time, v: smile });
    morphs.winkL.push({ time, v: winkL });
    morphs.mouthA.push({ time, v: mouthA });
  }

  return {
    id: 'idol-complex-showcase',
    label: '全能复杂编舞（踢腿/360°旋转/深蹲/舞步）',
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
 * Ported 1:1 from Assets/Editor/KeqingIdleBake.cs + Tools/keqing-idle/{subtle,listening}.csv
 * Authentic 14-second AttentiveIdle clip without any hardcoded per-frame hacks.
 */
export interface KeqingIdleCsv {
  subtle: { frames: number[][] };
  listening: { frames: number[][] };
}

export function buildAuthenticKeqingIdle(csv?: KeqingIdleCsv | null): MotionClip {
  const seconds = 14;
  const fps = 24;
  const frames = seconds * fps;
  const tau = Math.PI * 2;

  const ease = (a: number, b: number, t: number) => smooth(a, b, t);
  const hold = (t: number, a: number, b: number, c: number, d: number) => ease(a, b, t) * (1 - ease(c, d, t));
  const shift = (t: number) => {
    const r = ((t % seconds) + seconds) % seconds;
    return -1 + 1.85 * hold(r, 1.1, 3.55, 5.1, 7.15) + 1.04 * hold(r, 10.05, 11.77, 12.08, 13.96);
  };
  const lift = (t: number) => hold(t, 6.25, 7.83, 9.06, 10.62);
  const look = (t: number) => hold(t, 6.45, 7.65, 8.98, 10.03);
  const glance = (t: number) => hold(t, 1.54, 2.45, 3.04, 4.69);
  const breath = (t: number) => Math.sin(tau * ((4 * t) / seconds + 0.082 * Math.sin((tau * t) / seconds)));
  const blinkAt = (t: number) =>
    hold(t, 1.47, 1.54, 1.57, 1.69) +
    hold(t, 5.27, 5.34, 5.36, 5.48) +
    hold(t, 9.12, 9.19, 9.22, 9.36) +
    hold(t, 12.38, 12.45, 12.47, 12.6);

  const sampleCsv = (rows: number[][] | undefined, joint: number, phase: number): [number, number, number] => {
    if (!rows || rows.length === 0) return [0, 0, 0];
    const n = rows.length;
    const x = (((phase % 1) + 1) % 1) * n;
    const i0 = Math.floor(x) % n;
    const i1 = (i0 + 1) % n;
    const f = x - Math.floor(x);
    const r0 = rows[i0];
    const r1 = rows[i1];
    const base = joint * 3;
    return [
      (r0[base] ?? 0) * (1 - f) + (r1[base] ?? 0) * f,
      (r0[base + 1] ?? 0) * (1 - f) + (r1[base + 1] ?? 0) * f,
      (r0[base + 2] ?? 0) * (1 - f) + (r1[base + 2] ?? 0) * f,
    ];
  };

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [] };

  for (let i = 0; i <= frames; i++) {
    const t = i / fps;
    const sh = shift(t);
    const br = breath(t);
    const lk = look(t);
    const gl = glance(t);
    const lf = lift(t);
    const phase = (3 * t) / seconds + 0.06 * Math.sin((tau * t) / seconds);
    const other = (4 * t) / seconds + 0.18;

    rootPos.push({ time: t, v: [0.005 * sh, 0, 0.0005 * lk] });
    addSample(rotations, 'hips', t, 0.12 * br, -0.55 * sh, 0.16 * sh);
    addSample(rotations, 'spine', t, -1.1 * br + 1.4 * lk, 2 * (sh + 1) - 3 * lk, -2.7 * (sh + 1));
    addSample(rotations, 'chest', t, -1.4 * breath(t - 0.1), 2 * gl - 4 * lk, -1.9 * sh - 2);
    addSample(rotations, 'neck', t, 5 * lk - 0.5 * br, -3 + 5 * gl - 6 * lk, -2 + 1.8 * sh);
    addSample(rotations, 'head', t, 2 + 14 * lk - 2 * gl + 0.8 * br, 2 + 14 * gl - 16 * lk + 2 * sh, -2 + 4 * gl + 6 * lk);

    // Authentic subtle.csv + listening.csv arm trajectories from KeqingIdleBake.cs
    const sL = sampleCsv(csv?.subtle?.frames, 0, phase);
    const lL = sampleCsv(csv?.listening?.frames, 0, other);
    const sLE = sampleCsv(csv?.subtle?.frames, 1, phase);
    const lLE = sampleCsv(csv?.listening?.frames, 1, other);
    const sR = sampleCsv(csv?.subtle?.frames, 3, phase);
    const lR = sampleCsv(csv?.listening?.frames, 3, other);
    const sRE = sampleCsv(csv?.subtle?.frames, 4, phase);
    const lRE = sampleCsv(csv?.listening?.frames, 4, other);

    // After RH normalization, leftUpperArm is strictly +X (negative Z drops down, positive Z raises).
    // Keqing bind pose is -37 deg; adding -30 deg drops arms gracefully to -67 deg beside dress!
    addSample(
      rotations,
      'leftUpperArm',
      t,
      0.48 * sL[0] + 0.38 * lL[0] + 2.7 * shift(t - 0.23),
      0.48 * sL[1] + 0.38 * lL[1],
      -30 + 0.48 * sL[2] + 0.38 * lL[2] - 1.8 + 1.4 * sh,
    );
    addSample(
      rotations,
      'leftLowerArm',
      t,
      -9 + 2 * sh + 0.48 * sLE[0] + 0.38 * lLE[0] - 2.5 * breath(t - 0.2),
      0.48 * sLE[1] + 0.38 * lLE[1],
      0.48 * sLE[2] + 0.38 * lLE[2] + 0.9 * sh,
    );
    addSample(
      rotations,
      'rightUpperArm',
      t,
      0.48 * sR[0] + 0.38 * lR[0] - 2.7 * shift(t - 0.23) - 18 * lf,
      0.48 * sR[1] + 0.38 * lR[1],
      30 + 0.48 * sR[2] + 0.38 * lR[2] + 1.8 - 1.4 * sh + 8 * lf,
    );
    addSample(
      rotations,
      'rightLowerArm',
      t,
      -9 - 2 * sh + 0.48 * sRE[0] + 0.38 * lRE[0] - 2.5 * breath(t - 0.2) - 52 * lf,
      0.48 * sRE[1] + 0.38 * lRE[1] + 18 * lf,
      0.48 * sRE[2] + 0.38 * lRE[2] - 0.9 * sh,
    );

    morphs.blink.push({ time: t, v: Math.min(1, blinkAt(t)) });
  }

  return {
    id: 'keqing-native-idle',
    label: '原版刻晴 AttentiveIdle (CSV 烘焙)',
    source: 'native-idle',
    duration: seconds,
    bpm: 60,
    loop: true,
    allowAirborne: false,
    rootPos,
    rotations,
    morphs,
  };
}

/**
 * Natural relaxed showcase standing idle for non-Keqing characters.
 * Computes exact arm delta from the rig's measured bindArmElevDeg to reach the authentic
 * graceful standing angle (-65 deg, matching reference screenshots 02..06 without clipping hips!).
 */
export function buildNaturalShowcaseIdle(bindArmElevDeg: number, targetElevDeg = -65): MotionClip {
  // For +X left arm, negative Z rotates downward; delta = targetElevDeg - bindArmElevDeg
  const armDeltaZ = THREE.MathUtils.clamp(targetElevDeg - bindArmElevDeg, -24, 18);
  const duration = 6.0;
  const fps = 30;
  const frames = Math.round(duration * fps);
  const tau = Math.PI * 2;
  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const morphs: Record<string, ScalarKeyframe[]> = { blink: [], smile: [] };

  for (let i = 0; i <= frames; i++) {
    const t = (i / frames) * duration;
    const br = Math.sin((tau * t) / 3.0);
    const sway = Math.sin((tau * t) / 6.0);
    const blink = t > 2.4 && t < 2.62 ? Math.sin(((t - 2.4) / 0.22) * Math.PI) : 0;

    rootPos.push({ time: t, v: [0.004 * sway, 0, 0] });
    addSample(rotations, 'hips', t, 0, -0.8 * sway, 0.4 * sway);
    addSample(rotations, 'spine', t, -0.8 * br, 0.8 * sway, -0.5 * sway);
    addSample(rotations, 'chest', t, -1.0 * br, 0.6 * sway, -0.4 * sway);
    addSample(rotations, 'head', t, 1.0 + 0.7 * br, 1.8 * sway, 1.0 * sway);

    // Graceful relaxed arms floating slightly clear of hips/coat (matching 02..06 reference shots)
    addSample(rotations, 'leftUpperArm', t, 2.0 + 0.7 * br, 1.5, armDeltaZ - 1.0 * br);
    addSample(rotations, 'leftLowerArm', t, -7.0 - 1.0 * br, 0, 2.5);
    addSample(rotations, 'rightUpperArm', t, 2.0 + 0.7 * br, -1.5, -armDeltaZ + 1.0 * br);
    addSample(rotations, 'rightLowerArm', t, -7.0 - 1.0 * br, 0, -2.5);

    morphs.blink.push({ time: t, v: Math.min(1, Math.max(0, blink)) });
    morphs.smile.push({ time: t, v: 0.12 });
  }

  return {
    id: `natural-stand-idle`,
    label: '自然站姿待机',
    source: 'native-idle',
    duration,
    bpm: 60,
    loop: true,
    allowAirborne: false,
    rootPos,
    rotations,
    morphs,
  };
}
