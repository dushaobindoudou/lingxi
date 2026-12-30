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

function sharpSin(phase: number): number {
  const s = Math.sin(phase);
  return Math.sign(s) * Math.pow(Math.abs(s), 0.72);
}

/**
 * K-Pop Choreography #1: NewJeans "Super Shy" Chorus Recreation (150 BPM · 32 Beats · 12.8s loop)
 * ===============================================================================================
 * Signature Jersey Club & Waacking K-Pop viral choreography:
 *   Beats  0..8:  Signature Overhead Waacking Alternating Arm Waves ("I'm super shy, super shy~")
 *                 + fast Jersey Club criss-cross step bounce & playful hip sway
 *   Beats  8..16: Crisp Horizontal Side-to-Side Arm Whip & Chest Pop ("But wait a minute while I...")
 *                 + knee-pop double bounce & bright Wink
 *   Beats 16..24: Light 360° Pivot Turn -> Shy Hugging-Shoulders Pop ("make you mine, make you mine")
 *                 + syncopated toe-tap hop
 *   Beats 24..32: Iconic Forward Alternating Wave-Goodbye Step -> One-Legged Cheek-Rest Wink Finale!
 */
export function buildKpopSuperShy(): MotionClip {
  const bpm = 150;
  const beatsTotal = 32;
  const duration = (beatsTotal * 60) / bpm; // 12.8s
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
    const bPhase = beat * Math.PI * 2;
    const halfBeat = beat * Math.PI;
    const jerseyBounce = Math.pow(Math.abs(Math.sin(bPhase * 0.5)), 1.6);

    let hipX = 0, hipY = 0, hipZ = 0;
    let hipPitch = 0, hipYaw = 0, hipRoll = 0;
    let spinePitch = 0, spineYaw = 0, spineRoll = 0;
    let chestPitch = 0, chestYaw = 0, chestRoll = 0;
    let headPitch = 0, headYaw = 0, headRoll = 0;

    let lArmX = 0, lArmY = 0, lArmZ = -48;
    let lElbowX = -20, lElbowY = 0, lElbowZ = 0;
    let lHandX = 0, lHandY = 0, lHandZ = 0;

    let rArmX = 0, rArmY = 0, rArmZ = 48;
    let rElbowX = -20, rElbowY = 0, rElbowZ = 0;
    let rHandX = 0, rHandY = 0, rHandZ = 0;

    let lThighX = 0, lThighY = 0, lThighZ = 0, lKneeX = 0, lFootX = 0;
    let rThighX = 0, rThighY = 0, rThighZ = 0, rKneeX = 0, rFootX = 0;

    let blink = 0, smile = 0.72, winkL = 0, mouthA = 0.16;

    if (beat < 8) {
      // ── Bar 1-2: Signature Overhead Waacking Arm Waves ("Super shy, super shy!") ──
      const sway = sharpSin(halfBeat);
      const alt = Math.sin(bPhase); // rapid 150 BPM alternating hand chops overhead!
      const altCos = Math.cos(bPhase);

      hipX = sway * 0.14;
      hipY = -0.055 * jerseyBounce;
      hipZ = 0.025 * Math.cos(halfBeat);
      hipRoll = sway * 11;
      hipYaw = sway * 14;
      hipPitch = 5 + 4 * jerseyBounce;

      spineRoll = -sway * 7;
      chestYaw = -sway * 16;
      chestPitch = -4 + 6 * jerseyBounce;
      headYaw = sway * 14;
      headRoll = sway * 12;
      headPitch = -5 + 5 * Math.sin(bPhase);

      // Iconic overhead Waacking frames: arms sweep high above head & snap down to ears alternately!
      const lHigh = 0.5 + 0.5 * alt;
      const rHigh = 0.5 - 0.5 * alt;
      lArmZ = 56 + 34 * lHigh;
      rArmZ = -56 - 34 * rHigh;
      lArmX = -32 - 36 * lHigh;
      rArmX = -32 - 36 * rHigh;
      lArmY = 18 * altCos;
      rArmY = -18 * altCos;
      lElbowX = -48 - 54 * (1 - lHigh);
      rElbowX = -48 - 54 * (1 - rHigh);
      lHandZ = 24 * alt;
      rHandZ = -24 * alt;

      // Fast Jersey Club criss-cross step bounce
      const stepL = Math.max(0, Math.sin(halfBeat));
      const stepR = Math.max(0, -Math.sin(halfBeat));
      lThighX = -30 * stepL - 10 * jerseyBounce;
      rThighX = -30 * stepR - 10 * jerseyBounce;
      lThighZ = 10 * stepL - 4 * stepR;
      rThighZ = -10 * stepR + 4 * stepL;
      lKneeX = 48 * stepL + 18 * jerseyBounce;
      rKneeX = 48 * stepR + 18 * jerseyBounce;
      lFootX = 16 * stepL;
      rFootX = 16 * stepR;

      winkL = pulse(beat, 3.2, 3.5, 4.1, 4.4);
      mouthA = 0.30 * Math.max(0, Math.sin(bPhase));
    } else if (beat < 16) {
      // ── Bar 3-4: Crisp Side-to-Side Horizontal Arm Whip & Chest Pop ──
      const dir = sharpSin(halfBeat);
      const pop = Math.pow(Math.max(0, Math.sin(bPhase)), 2);

      hipX = dir * 0.16;
      hipY = -0.075 * jerseyBounce - 0.02 * pop;
      hipRoll = dir * 13;
      hipYaw = -dir * 18;
      hipPitch = 7;

      spineYaw = dir * 14;
      chestPitch = -7 * pop + 5;
      chestYaw = dir * 24;
      chestRoll = -dir * 8;
      headYaw = -dir * 16;
      headRoll = dir * 11;

      // Both arms swing crisply left-to-right at shoulder height like "wait a minute"!
      lArmZ = 14 + 34 * dir;
      rArmZ = -14 + 34 * dir;
      lArmX = -56 - 24 * Math.max(0, -dir);
      rArmX = -56 - 24 * Math.max(0, dir);
      lArmY = dir * 34;
      rArmY = dir * 34;
      lElbowX = -46 - 44 * Math.max(0, -dir);
      rElbowX = -46 - 44 * Math.max(0, dir);
      lHandX = -18 * pop;
      rHandX = -18 * pop;

      // Quick knee-in / knee-out Charleston-Jersey bounce
      const out = Math.sin(bPhase);
      lThighX = -22 * jerseyBounce - 14 * Math.max(0, dir);
      rThighX = -22 * jerseyBounce - 14 * Math.max(0, -dir);
      lThighZ = 12 + 8 * out;
      rThighZ = -12 - 8 * out;
      lKneeX = 36 * jerseyBounce + 24 * Math.max(0, dir);
      rKneeX = 36 * jerseyBounce + 24 * Math.max(0, -dir);

      smile = 0.85;
      winkL = pulse(beat, 11.2, 11.5, 12.1, 12.5);
      mouthA = 0.28 * pop;
    } else if (beat < 24) {
      // ── Bar 5-6: Light 360° Pivot Turn -> Shy Shoulder Hug & Chest Pop ──
      const spinT = smooth(16.2, 19.4, beat);
      const spinOn = pulse(beat, 16.0, 16.5, 19.1, 19.7);
      const shy = smooth(19.6, 20.4, beat) * (1 - smooth(23.5, 24.0, beat));
      const shyRock = sharpSin((beat - 20) * Math.PI);

      hipYaw = spinT * 360 + shyRock * 14 * shy;
      hipX = shyRock * 0.10 * shy;
      hipY = 0.025 * spinOn - 0.065 * jerseyBounce * shy;
      hipRoll = shyRock * 9 * shy;

      spinePitch = 8 * shy - 4 * spinOn;
      chestYaw = -shyRock * 16 * shy;
      headRoll = shyRock * 14 * shy;
      headYaw = 18 * Math.sin(spinT * Math.PI * 2) + shyRock * 12 * shy;
      headPitch = 7 * shy;

      // Spin arms graceful high arc -> Shy crossed-elbow shoulder-hug bounce!
      lArmZ = 42 * spinOn - 16 * shy + 10 * shyRock * shy;
      rArmZ = -42 * spinOn + 16 * shy + 10 * shyRock * shy;
      lArmX = -48 * spinOn - 68 * shy;
      rArmX = -48 * spinOn - 68 * shy;
      lArmY = -28 * shy;
      rArmY = 28 * shy;
      lElbowX = -42 * spinOn - 96 * shy;
      rElbowX = -42 * spinOn - 96 * shy;

      // Passé step on spin -> rhythmic alternating heel-toe bounce during shy hug
      const hopL = Math.max(0, Math.sin(halfBeat)) * shy;
      const hopR = Math.max(0, -Math.sin(halfBeat)) * shy;
      rThighX = -46 * spinOn - 26 * hopR - 10 * jerseyBounce * shy;
      lThighX = -26 * hopL - 10 * jerseyBounce * shy;
      rKneeX = 76 * spinOn + 44 * hopR + 18 * jerseyBounce * shy;
      lKneeX = 44 * hopL + 18 * jerseyBounce * shy;
      rFootX = 24 * spinOn + 14 * hopR;
      lFootX = 14 * hopL;

      smile = 0.88;
      mouthA = 0.25 * Math.abs(shyRock);
    } else {
      // ── Bar 7-8: Iconic Alternating Forward Wave-Goodbye -> Cheek-Rest Wink Finale! ──
      const finale = smooth(28.5, 29.8, beat);
      const wavePhase = (beat - 24) * Math.PI * 2;
      const wave = 1 - finale;

      hipX = Math.sin(halfBeat) * 0.11 * wave - 0.08 * finale;
      hipY = -0.05 * jerseyBounce * wave - 0.025 * finale;
      hipRoll = Math.sin(halfBeat) * 10 * wave + 11 * finale;
      hipYaw = -16 * finale + Math.sin(halfBeat) * 12 * wave;

      spineRoll = -7 * finale;
      chestYaw = 20 * finale;
      headYaw = 14 * finale;
      headRoll = -13 * finale + Math.sin(halfBeat) * 9 * wave;
      headPitch = -5 * finale;

      // Forward alternating wrist-wave -> iconic right-hand cheek-rest & left-hand hip/V pose!
      lArmZ = (28 + 26 * Math.sin(wavePhase)) * wave - 28 * finale;
      rArmZ = (-28 + 26 * Math.sin(wavePhase)) * wave - 44 * finale;
      lArmX = (-62 - 18 * Math.sin(wavePhase)) * wave - 24 * finale;
      rArmX = (-62 + 18 * Math.sin(wavePhase)) * wave - 78 * finale;
      lElbowX = -48 * wave - 52 * finale;
      rElbowX = -48 * wave - 104 * finale;
      lHandZ = 22 * Math.cos(wavePhase) * wave;
      rHandZ = -22 * Math.cos(wavePhase) * wave;

      // Playful kick-back heel pop on finale pose!
      const tapL = Math.max(0, Math.sin(halfBeat)) * wave;
      const tapR = Math.max(0, -Math.sin(halfBeat)) * wave;
      lThighX = -24 * tapL - 8 * finale;
      rThighX = -24 * tapR + 14 * finale;
      lKneeX = 38 * tapL + 10 * finale;
      rKneeX = 38 * tapR + 74 * finale;
      rFootX = 28 * finale;

      smile = 0.96;
      winkL = smooth(29.0, 29.6, beat);
      mouthA = 0.22 * (1 - finale);
    }

    if (winkL < 0.1 && (beat % 8 > 7.45 && beat % 8 < 7.8)) {
      blink = Math.sin(((beat % 8) - 7.45) / 0.35 * Math.PI);
    }

    rootPos.push({ time, v: [hipX, hipY, hipZ] });
    addSample(rotations, 'hips', time, hipPitch, hipYaw, hipRoll);
    addSample(rotations, 'spine', time, spinePitch, spineYaw, spineRoll);
    addSample(rotations, 'chest', time, chestPitch, chestYaw, chestRoll);
    addSample(rotations, 'head', time, headPitch, headYaw, headRoll);
    addSample(rotations, 'leftUpperArm', time, lArmX, lArmY, lArmZ);
    addSample(rotations, 'leftLowerArm', time, lElbowX, lElbowY, lElbowZ);
    addSample(rotations, 'leftHand', time, lHandX, lHandY, lHandZ);
    addSample(rotations, 'rightUpperArm', time, rArmX, rArmY, rArmZ);
    addSample(rotations, 'rightLowerArm', time, rElbowX, rElbowY, rElbowZ);
    addSample(rotations, 'rightHand', time, rHandX, rHandY, rHandZ);
    addSample(rotations, 'leftUpperLeg', time, lThighX, lThighY, lThighZ);
    addSample(rotations, 'leftLowerLeg', time, lKneeX, 0, 0);
    addSample(rotations, 'leftFoot', time, lFootX, 0, 0);
    addSample(rotations, 'rightUpperLeg', time, rThighX, rThighY, rThighZ);
    addSample(rotations, 'rightLowerLeg', time, rKneeX, 0, 0);
    addSample(rotations, 'rightFoot', time, rFootX, 0, 0);

    morphs.blink.push({ time, v: blink });
    morphs.smile.push({ time, v: smile });
    morphs.winkL.push({ time, v: winkL });
    morphs.mouthA.push({ time, v: mouthA });
  }

  return {
    id: 'kpop-super-shy',
    label: '韩团复刻：Super Shy (150 BPM 女团快舞)',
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
 * K-Pop Choreography #2: aespa "Whiplash" / BLACKPINK "FLOWER" Girl-Crush Routine (126 BPM · 32 Beats)
 * ====================================================================================================
 * Fierce, sharp girl-crush choreography testing wide arm extensions, dramatic body waves,
 * 75° power kicks, and snap-stop 360° turns:
 *   Beats  0..8:  "Whiplash" Signature Neck-Hold Lean-Back Body Roll & Heavy Hip Isolation
 *   Beats  8..16: "FLOWER" Iconic Blooming Wrist-Spin Catwalk Cross-Steps
 *   Beats 16..24: Power 75° Side-Front Kick -> Snap 360° Turn & Low Fierce Squat Pop
 *   Beats 24..32: Wide Diagonal Slash Arm Choreography -> Confident Hair-Flip & Hip-Cock Finale
 */
export function buildKpopWhiplash(): MotionClip {
  const bpm = 126;
  const beatsTotal = 32;
  const duration = (beatsTotal * 60) / bpm; // 15.24s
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
    const bPhase = beat * Math.PI * 2;
    const halfBeat = beat * Math.PI;
    const snap = Math.pow(Math.max(0, Math.sin(bPhase)), 2.2);

    let hipX = 0, hipY = 0, hipZ = 0;
    let hipPitch = 0, hipYaw = 0, hipRoll = 0;
    let spinePitch = 0, spineYaw = 0, spineRoll = 0;
    let chestPitch = 0, chestYaw = 0, chestRoll = 0;
    let headPitch = 0, headYaw = 0, headRoll = 0;

    let lArmX = 0, lArmY = 0, lArmZ = -48;
    let lElbowX = -18, lElbowY = 0, lElbowZ = 0;
    let lHandX = 0, lHandY = 0, lHandZ = 0;

    let rArmX = 0, rArmY = 0, rArmZ = 48;
    let rElbowX = -18, rElbowY = 0, rElbowZ = 0;
    let rHandX = 0, rHandY = 0, rHandZ = 0;

    let lThighX = 0, lThighY = 0, lThighZ = 0, lKneeX = 0, lFootX = 0;
    let rThighX = 0, rThighY = 0, rThighZ = 0, rKneeX = 0, rFootX = 0;

    let blink = 0, smile = 0.25, winkL = 0, mouthA = 0.1;

    if (beat < 8) {
      // ── Bar 1-2: "Whiplash" Signature Neck-Hold Back-Tilt & Heavy Hip Isolation ──
      const side = beat < 4 ? 1 : -1;
      const hit = Math.pow(Math.max(0, Math.sin(bPhase)), 1.8);
      const wave = Math.sin(bPhase - 0.6);

      hipX = side * (0.09 + 0.05 * hit);
      hipY = -0.06 - 0.045 * hit;
      hipRoll = -side * (12 + 8 * hit);
      hipYaw = side * 22;
      hipPitch = -10 * hit;

      spinePitch = -9 * hit + 6 * wave;
      chestPitch = -14 * hit;
      chestYaw = -side * 18;
      chestRoll = side * 9;
      // Iconic sharp head whip backward & sideways on beat!
      headPitch = -18 * hit;
      headYaw = side * 16;
      headRoll = side * (16 + 10 * hit);

      if (side > 0) {
        // Right hand holds back of neck, left arm cuts sharp downward-outward!
        rArmZ = -46;
        rArmX = -76;
        rElbowX = -114;
        lArmZ = -18 + 26 * hit;
        lArmX = -22 * hit;
        lElbowX = -18;
      } else {
        // Mirror: Left hand holds back of neck, right arm slashes out!
        lArmZ = 46;
        lArmX = -76;
        lElbowX = -114;
        rArmZ = 18 - 26 * hit;
        rArmX = -22 * hit;
        rElbowX = -18;
      }

      // Wide grounded power stance with rhythmic knee drop
      lThighZ = 14;
      rThighZ = -14;
      lThighX = -18 - 14 * hit;
      rThighX = -18 - 14 * hit;
      lKneeX = 32 + 22 * hit;
      rKneeX = 32 + 22 * hit;
      mouthA = 0.18 * hit;
    } else if (beat < 16) {
      // ── Bar 3-4: "FLOWER" Blooming Wrist-Spin & Runway Catwalk Cross-Step ──
      const step = sharpSin(halfBeat);
      const bloom = Math.sin(bPhase);

      hipX = step * 0.13;
      hipY = -0.045 * Math.abs(Math.sin(halfBeat));
      hipRoll = step * 15;
      hipYaw = -step * 24;

      spineYaw = step * 16;
      chestYaw = step * 28;
      chestRoll = -step * 8;
      headYaw = -step * 18;
      headRoll = step * 9;
      headPitch = -5;

      // Extended blooming arms framing face/chest with twisting wrists!
      lArmZ = 22 + 28 * bloom;
      rArmZ = -22 + 28 * bloom;
      lArmX = -68 - 14 * step;
      rArmX = -68 + 14 * step;
      lArmY = -20 * step;
      rArmY = -20 * step;
      lElbowX = -52 + 22 * bloom;
      rElbowX = -52 - 22 * bloom;
      lHandY = 48 * Math.sin(bPhase);
      rHandY = -48 * Math.sin(bPhase);
      lHandZ = 24 * Math.cos(bPhase);
      rHandZ = -24 * Math.cos(bPhase);

      // Runway cross-over catwalk steps
      const lStep = Math.max(0, Math.sin(halfBeat));
      const rStep = Math.max(0, -Math.sin(halfBeat));
      lThighX = -32 * lStep + 8 * rStep;
      rThighX = -32 * rStep + 8 * lStep;
      lThighZ = -10 * lStep + 6 * rStep;
      rThighZ = 10 * rStep - 6 * lStep;
      lKneeX = 40 * lStep + 8 * rStep;
      rKneeX = 40 * rStep + 8 * lStep;
      lFootX = 18 * lStep;
      rFootX = 18 * rStep;

      smile = 0.45;
      winkL = pulse(beat, 11.4, 11.7, 12.2, 12.6);
    } else if (beat < 24) {
      // ── Bar 5-6: Fierce 75° Power High Kick -> Snap 360° Turn & Low Squat Drop ──
      const kickR = pulse(beat, 16.2, 17.0, 17.6, 18.4);
      const spinT = smooth(18.5, 20.8, beat);
      const spinOn = pulse(beat, 18.4, 18.8, 20.6, 21.0);
      const drop = pulse(beat, 21.2, 22.0, 22.8, 23.8);

      hipYaw = -18 * kickR + spinT * 360;
      hipX = -0.09 * kickR;
      hipY = -0.02 * kickR + 0.03 * spinOn - 0.30 * drop;
      hipRoll = 12 * kickR;
      hipPitch = -10 * kickR + 18 * drop;

      spinePitch = -8 * kickR + 16 * drop;
      chestYaw = 22 * kickR;
      headYaw = 16 * kickR + 20 * Math.sin(spinT * Math.PI * 2);
      headPitch = -22 * drop;

      // Sharp V-slash arms on kick -> tight cross on spin -> powerful low diamond on drop!
      lArmZ = 42 * kickR + 36 * spinOn - 22 * drop - 32 * (1 - Math.max(kickR, spinOn, drop));
      rArmZ = -58 * kickR - 36 * spinOn + 22 * drop + 32 * (1 - Math.max(kickR, spinOn, drop));
      lArmX = -42 * kickR - 54 * spinOn - 56 * drop;
      rArmX = -28 * kickR - 54 * spinOn - 56 * drop;
      lElbowX = -20 * kickR - 72 * spinOn - 48 * drop;
      rElbowX = -16 * kickR - 72 * spinOn - 48 * drop;

      // 75° right high kick -> passé spin -> deep symmetrical drop squat
      rThighX = -76 * kickR - 48 * spinOn - 68 * drop;
      rThighZ = -18 * kickR - 14 * drop;
      rKneeX = 12 * kickR + 80 * spinOn + 96 * drop;
      rFootX = 32 * kickR + 24 * spinOn - 26 * drop;

      lThighX = -68 * drop;
      lThighZ = 14 * drop;
      lKneeX = 96 * drop;
      lFootX = -26 * drop;

      smile = 0.35;
      mouthA = 0.25 * Math.max(kickR, drop);
    } else {
      // ── Bar 7-8: Wide Diagonal Arm Slashes -> Fierce Hip-Cock & Hair-Flip Finale ──
      const finale = smooth(28.2, 29.5, beat);
      const slash = sharpSin((beat - 24) * Math.PI) * (1 - finale);

      hipX = slash * 0.10 + 0.11 * finale;
      hipY = -0.05 * snap * (1 - finale) - 0.02 * finale;
      hipRoll = slash * 11 - 14 * finale;
      hipYaw = -22 * finale + slash * 18;

      spineRoll = 9 * finale;
      chestYaw = 26 * finale - slash * 16;
      headYaw = 18 * finale;
      headRoll = -10 * finale;
      headPitch = -6 * finale;

      // Diagonal arm slash -> Right hand on hip, left arm lifted coolly beside hair!
      lArmZ = (44 * slash + 12) * (1 - finale) + 52 * finale;
      rArmZ = (44 * slash - 12) * (1 - finale) + 28 * finale;
      lArmX = (-48 - 22 * Math.abs(slash)) * (1 - finale) - 52 * finale;
      rArmX = (-48 - 22 * Math.abs(slash)) * (1 - finale) - 18 * finale;
      lElbowX = -32 * (1 - finale) - 96 * finale;
      rElbowX = -32 * (1 - finale) - 78 * finale;

      // Weight shifted onto right leg, left leg pointed sharply out!
      lThighX = -14 * Math.max(0, slash) - 16 * finale;
      lThighZ = 16 * finale;
      lKneeX = 24 * Math.max(0, slash) + 22 * finale;
      lFootX = 22 * finale;
      rThighX = -14 * Math.max(0, -slash);
      rKneeX = 24 * Math.max(0, -slash);

      smile = 0.55;
      winkL = smooth(29.2, 29.8, beat);
    }

    if (winkL < 0.1 && (beat % 8 > 7.5 && beat % 8 < 7.85)) {
      blink = Math.sin(((beat % 8) - 7.5) / 0.35 * Math.PI);
    }

    rootPos.push({ time, v: [hipX, hipY, hipZ] });
    addSample(rotations, 'hips', time, hipPitch, hipYaw, hipRoll);
    addSample(rotations, 'spine', time, spinePitch, spineYaw, spineRoll);
    addSample(rotations, 'chest', time, chestPitch, chestYaw, chestRoll);
    addSample(rotations, 'head', time, headPitch, headYaw, headRoll);
    addSample(rotations, 'leftUpperArm', time, lArmX, lArmY, lArmZ);
    addSample(rotations, 'leftLowerArm', time, lElbowX, lElbowY, lElbowZ);
    addSample(rotations, 'leftHand', time, lHandX, lHandY, lHandZ);
    addSample(rotations, 'rightUpperArm', time, rArmX, rArmY, rArmZ);
    addSample(rotations, 'rightLowerArm', time, rElbowX, rElbowY, rElbowZ);
    addSample(rotations, 'rightHand', time, rHandX, rHandY, rHandZ);
    addSample(rotations, 'leftUpperLeg', time, lThighX, lThighY, lThighZ);
    addSample(rotations, 'leftLowerLeg', time, lKneeX, 0, 0);
    addSample(rotations, 'leftFoot', time, lFootX, 0, 0);
    addSample(rotations, 'rightUpperLeg', time, rThighX, rThighY, rThighZ);
    addSample(rotations, 'rightLowerLeg', time, rKneeX, 0, 0);
    addSample(rotations, 'rightFoot', time, rFootX, 0, 0);

    morphs.blink.push({ time, v: blink });
    morphs.smile.push({ time, v: smile });
    morphs.winkL.push({ time, v: winkL });
    morphs.mouthA.push({ time, v: mouthA });
  }

  return {
    id: 'kpop-whiplash',
    label: '韩团复刻：Whiplash / FLOWER (126 BPM 酷飒舞)',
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
