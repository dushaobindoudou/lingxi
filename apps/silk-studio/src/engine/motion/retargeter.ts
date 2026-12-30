import * as THREE from 'three';
import { ALL_HUMANOID_SLOTS, type HumanoidBoneSlot, type StandardHumanoidRig } from '../rig/humanoid.ts';
import type { HumanoidFootIK } from '../rig/ik.ts';
import type { MotionClip, QuatKeyframe, ScalarKeyframe, Vec3Keyframe } from './types.ts';
import type { StanceMode } from '../types.ts';

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();
const _qComp = new THREE.Quaternion();
const _qClav = new THREE.Quaternion();
const _qGaze = new THREE.Quaternion();
const _vOut = new THREE.Vector3();
const _vArm = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _axisZ = new THREE.Vector3(0, 0, 1);

function sampleQuat(keys: QuatKeyframe[], time: number, out: THREE.Quaternion): boolean {
  if (!keys.length) return false;
  if (time <= keys[0].time) {
    out.set(...keys[0].q);
    return true;
  }
  const last = keys[keys.length - 1];
  if (time >= last.time) {
    out.set(...last.q);
    return true;
  }
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const f = (time - a.time) / Math.max(1e-6, b.time - a.time);
  _qA.set(...a.q);
  _qB.set(...b.q);
  // Guarantee shortest-arc hemisphere slerp (prevents sudden 360° flip crossing ±180°!)
  if (_qA.dot(_qB) < 0) _qB.set(-_qB.x, -_qB.y, -_qB.z, -_qB.w);
  out.slerpQuaternions(_qA, _qB, f);
  return true;
}

function sampleVec3(keys: Vec3Keyframe[], time: number, out: THREE.Vector3): boolean {
  if (!keys.length) return false;
  if (time <= keys[0].time) {
    out.set(...keys[0].v);
    return true;
  }
  const last = keys[keys.length - 1];
  if (time >= last.time) {
    out.set(...last.v);
    return true;
  }
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const f = (time - a.time) / Math.max(1e-6, b.time - a.time);
  out.set(
    a.v[0] + (b.v[0] - a.v[0]) * f,
    a.v[1] + (b.v[1] - a.v[1]) * f,
    a.v[2] + (b.v[2] - a.v[2]) * f,
  );
  return true;
}

function sampleScalar(keys: ScalarKeyframe[] | undefined, time: number): number {
  if (!keys || !keys.length) return 0;
  if (time <= keys[0].time) return keys[0].v;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.v;
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const f = (time - a.time) / Math.max(1e-6, b.time - a.time);
  return a.v + (b.v - a.v) * f;
}

/**
 * Canonical Humanoid Motion Retargeter & Layered Animation State Machine.
 * Combines:
 *   Layer 0: Base Clip with Universal T-Pose Arm Normalization + Scapulohumeral Clavicle Coupling
 *            + Anatomical Joint Soft Clamps (zero shoulder pinching across heterogeneous Genshin/StarRail rigs!)
 *   Layer 1: YaeHover Stance Overlay (Standing / Floating / Seated)
 *   Layer 2: Real-Time Grounded CoM + Flat-Foot Leveling IK (zero floating, zero skating!)
 *   Layer 3: HeadGaze Pointer Look-At & Facial BlendShape Lip-Sync/Blink
 */
export class HumanoidMotionController {
  readonly rig: StandardHumanoidRig;
  readonly footIK: HumanoidFootIK;
  private clip: MotionClip | null = null;
  private time = 0;
  private playing = true;
  private speed = 1;
  private stance: StanceMode = 'standing';
  private stanceBlend = 0;
  private gazeX = 0;
  private gazeY = 0;
  private lastFootMetrics = { leftY: 0, rightY: 0, maxPenetration: 0 };

  constructor(rig: StandardHumanoidRig, footIK: HumanoidFootIK) {
    this.rig = rig;
    this.footIK = footIK;
  }

  setClip(clip: MotionClip | null, resetTime = true): void {
    this.clip = clip;
    if (resetTime) this.time = 0;
  }

  getClip(): MotionClip | null {
    return this.clip;
  }

  setTime(seconds: number): void {
    this.time = seconds;
  }

  getTime(): number {
    return this.time;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(0.1, Math.min(2.5, speed));
  }

  setStance(stance: StanceMode): void {
    this.stance = stance;
  }

  setGaze(nx: number, ny: number): void {
    this.gazeX = THREE.MathUtils.clamp(nx, -1, 1);
    this.gazeY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  getLastFootMetrics() {
    return this.lastFootMetrics;
  }

  /**
   * Apply upper arm track normalized from heterogeneous rig bind angle (-38° Keqing vs -70° StarRail)
   * to true 0° T-Pose reference frame, and automatically couple Clavicle (Scapulohumeral Rhythm ~28%)
   * so raising arms overhead NEVER pinches shoulders or twists deltoid/sleeve geometry!
   */
  private applyNormalizedArm(
    side: 1 | -1, // +1 left (+X), -1 right (-X)
    clipQuat: THREE.Quaternion,
    hasExplicitClavicle: boolean,
  ): void {
    const armSlot: HumanoidBoneSlot = side > 0 ? 'leftUpperArm' : 'rightUpperArm';
    const clavSlot: HumanoidBoneSlot = side > 0 ? 'leftShoulder' : 'rightShoulder';

    // 1. Measure actual T-Pose arm target vector (side*X points outward along horizontal T-Pose arm)
    _vArm.set(side, 0, 0).applyQuaternion(clipQuat).normalize();
    const elevRad = Math.asin(THREE.MathUtils.clamp(_vArm.y, -1, 1));
    const fwdRad = Math.atan2(_vArm.z, Math.max(0.15, Math.abs(_vArm.x)));

    // 2. Automatic physiological Clavicle coupling (when clip doesn't explicitly animate shoulder)
    let clavLiftRad = 0;
    if (!hasExplicitClavicle && this.rig.bones[clavSlot]) {
      // Humans smoothly elevate clavicle starting above ~-20° arm height (~28% share) and protract slightly forward
      const aboveNeutral = Math.max(0, elevRad - THREE.MathUtils.degToRad(-20));
      clavLiftRad = THREE.MathUtils.clamp(aboveNeutral * 0.28, 0, THREE.MathUtils.degToRad(24));
      const clavProtract = THREE.MathUtils.clamp(fwdRad * 0.14, THREE.MathUtils.degToRad(-10), THREE.MathUtils.degToRad(14));
      _euler.set(0, -side * clavProtract, side * clavLiftRad, 'YXZ');
      _qClav.setFromEuler(_euler);
      this.rig.applyCanonicalDelta(clavSlot, _qClav, 1.0);
    }

    // 3. Bring heterogeneous bind arm angle up to horizontal T-Pose (0°), subtract clavicle share so final hand height matches clip!
    const bindLiftToTPose = THREE.MathUtils.degToRad(-this.rig.bindArmElevDeg) - clavLiftRad;
    _qComp.setFromAxisAngle(_axisZ, side * bindLiftToTPose);

    // Final root-space delta applied to upper arm: first align to T-Pose, then apply clip's T-Pose rotation
    _qOut.copy(clipQuat).multiply(_qComp).normalize();
    this.rig.applyCanonicalDelta(armSlot, _qOut, 1.0);
  }

  /** Soft anatomical clamp for lower legs so knees never hyper-extend backwards */
  private clampKneeDelta(q: THREE.Quaternion): void {
    _euler.setFromQuaternion(q, 'YXZ');
    // +X pitch bends knee backward naturally; negative pitch hyper-extends knee forward (unnatural!)
    _euler.x = THREE.MathUtils.clamp(_euler.x, THREE.MathUtils.degToRad(-2), THREE.MathUtils.degToRad(138));
    _euler.y = THREE.MathUtils.clamp(_euler.y, THREE.MathUtils.degToRad(-12), THREE.MathUtils.degToRad(12));
    _euler.z = THREE.MathUtils.clamp(_euler.z, THREE.MathUtils.degToRad(-8), THREE.MathUtils.degToRad(8));
    q.setFromEuler(_euler);
  }

  update(dt: number, elapsed: number, heelDrop: number): void {
    const isDance = this.clip !== null && this.clip.source !== 'native-idle';
    if (this.clip && this.playing) {
      this.time += dt * this.speed;
      if (this.clip.loop && this.clip.duration > 0) {
        this.time = ((this.time % this.clip.duration) + this.clip.duration) % this.clip.duration;
      } else if (this.clip.duration > 0) {
        this.time = Math.min(this.time, this.clip.duration);
      }
    }

    // 1. Start from symmetrical clean bind pose for dances/gaits/native-idle, or showcase pose for static idle
    if (this.clip) {
      this.rig.resetToBindPose();
      // For universal T-Pose gaits/dances, straighten asymmetric baked showcase legs (HuangQuan/JinLiu) first!
      if (this.clip.armSpace === 't-pose') {
        this.rig.alignLegsToNeutralStand();
      }
    } else {
      this.rig.resetToShowcasePose();
    }
    this.rig.resetMorphs();

    // 2. Evaluate base MotionClip onto canonical humanoid bones
    if (this.clip) {
      const t = this.time;
      const useTPoseArms = this.clip.armSpace === 't-pose';
      const hasLClav = Boolean(this.clip.rotations.leftShoulder?.length);
      const hasRClav = Boolean(this.clip.rotations.rightShoulder?.length);

      if (this.rig.bones.hips && sampleVec3(this.clip.rootPos, t, _vOut)) {
        const basePos = this.rig.bindLocalPos.get(this.rig.bones.hips)!;
        this.rig.bones.hips.position.copy(basePos);
        // Scale gait/dance root translation proportionally to character leg length & transform into hips.parent local space!
        const legScale = useTPoseArms ? THREE.MathUtils.clamp(this.rig.hipHeight / 0.85, 0.85, 1.25) : 1.0;
        _vOut.multiplyScalar(legScale);
        this.rig.translateHipsInRoot(_vOut);
      }

      for (const slot of ALL_HUMANOID_SLOTS) {
        const track = this.clip.rotations[slot];
        if (!track) continue;
        if (!sampleQuat(track, t, _qOut)) continue;

        if (useTPoseArms && slot === 'leftUpperArm') {
          this.applyNormalizedArm(1, _qOut, hasLClav);
          continue;
        }
        if (useTPoseArms && slot === 'rightUpperArm') {
          this.applyNormalizedArm(-1, _qOut, hasRClav);
          continue;
        }
        if (isDance && (slot === 'leftLowerLeg' || slot === 'rightLowerLeg')) {
          this.clampKneeDelta(_qOut);
        }
        this.rig.applyCanonicalDelta(slot, _qOut, 1.0);
      }

      // Apply facial morphs
      const blink = sampleScalar(this.clip.morphs.blink, t);
      const smile = sampleScalar(this.clip.morphs.smile, t);
      const winkL = sampleScalar(this.clip.morphs.winkL, t);
      const mouthA = sampleScalar(this.clip.morphs.mouthA, t);
      if (blink > 0.01) this.rig.setMorphWeight(/blink|eye_close/i, blink);
      if (smile > 0.01) this.rig.setMorphWeight(/smile|happy/i, smile);
      if (winkL > 0.01) this.rig.setMorphWeight(/wink.*l/i, winkL);
      if (mouthA > 0.01) this.rig.setMorphWeight(/mouth_a|mouth_open/i, mouthA);
    } else {
      // Gentle showcase breathing + periodic natural blink
      const br = Math.sin(elapsed * 2.1);
      _euler.set(br * 0.025, 0, 0, 'YXZ');
      this.rig.applyCanonicalDelta('chest', _qOut.setFromEuler(_euler), 1);
      const blinkCycle = elapsed % 4.3;
      if (blinkCycle > 4.05) {
        this.rig.setMorphWeight(/blink|eye_close/i, Math.sin(((blinkCycle - 4.05) / 0.25) * Math.PI));
      }
    }

    // 3. Layer 1: YaeHover Stance Overlay (Floating / Seated when not dancing)
    const targetStanceBlend = !isDance && this.stance !== 'standing' ? 1 : 0;
    this.stanceBlend = THREE.MathUtils.lerp(this.stanceBlend, targetStanceBlend, 1 - Math.exp(-7 * dt));
    if (this.stanceBlend > 0.005) {
      const w = this.stanceBlend;
      const bob = Math.sin(elapsed * 1.9) * 0.032;
      if (this.rig.bones.hips) {
        if (this.stance === 'floating') {
          this.rig.translateHipsInRoot(_vOut.set(0, (0.24 + bob) * w, 0));
          _euler.set(-0.14, 0, 0.06, 'YXZ');
          this.rig.applyCanonicalDelta('leftUpperLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.32, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('leftLowerLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.45, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('leftFoot', _qOut.setFromEuler(_euler), w);

          _euler.set(-0.26, 0, -0.08, 'YXZ');
          this.rig.applyCanonicalDelta('rightUpperLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.55, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('rightLowerLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.52, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('rightFoot', _qOut.setFromEuler(_euler), w);
        } else if (this.stance === 'seated') {
          this.rig.translateHipsInRoot(_vOut.set(0, (-0.28 + bob * 0.3) * w, 0));
          _euler.set(-1.18, 0.14, 0.08, 'YXZ');
          this.rig.applyCanonicalDelta('leftUpperLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(1.26, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('leftLowerLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.35, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('leftFoot', _qOut.setFromEuler(_euler), w);

          _euler.set(-1.02, -0.1, -0.06, 'YXZ');
          this.rig.applyCanonicalDelta('rightUpperLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(1.12, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('rightLowerLeg', _qOut.setFromEuler(_euler), w);
          _euler.set(0.42, 0, 0, 'YXZ');
          this.rig.applyCanonicalDelta('rightFoot', _qOut.setFromEuler(_euler), w);
        }
      }
    }

    // 4. Layer 2: Grounded CoM + Flat-Foot IK Stabilization
    if (this.stanceBlend < 0.1) {
      const targetFloorY = Math.max(0.02, this.rig.footRestY - heelDrop);
      const wantFlatFoot = this.clip?.flatFoot ?? isDance;
      this.lastFootMetrics = this.footIK.stabilizeOnFloor(targetFloorY, {
        allowAirborne: this.clip?.allowAirborne ?? false,
        groundRoot: true,
        ikWeight: isDance ? 0.94 : 0.88,
        flatFootWeight: wantFlatFoot ? 0.88 : 0.0,
      });
    }

    // 5. Layer 3: HeadGaze subtle pointer tracking
    if (Math.abs(this.gazeX) > 0.005 || Math.abs(this.gazeY) > 0.005) {
      _euler.set(this.gazeY * 0.14, this.gazeX * 0.24, 0, 'YXZ');
      _qGaze.setFromEuler(_euler);
      this.rig.applyCanonicalDelta('head', _qGaze, 0.55);
      _euler.set(this.gazeY * 0.06, this.gazeX * 0.10, 0, 'YXZ');
      _qGaze.setFromEuler(_euler);
      this.rig.applyCanonicalDelta('neck', _qGaze, 0.45);
    }

    this.rig.root.updateMatrixWorld(true);
  }
}
