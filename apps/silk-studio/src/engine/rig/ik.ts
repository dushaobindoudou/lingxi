import * as THREE from 'three';
import type { StandardHumanoidRig } from './humanoid.ts';

const _vStart = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vEnd = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vKnee = new THREE.Vector3();
const _vFrom = new THREE.Vector3();
const _vTo = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qRoot = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();

/**
 * Two-bone analytical IK chain solved in character-root space.
 * Handles arbitrary heterogeneous Genshin / StarRail bone pre-rotations,
 * prevents foot skating / floor penetration, and levels planted stance feet flat on the floor.
 */
export class TwoBoneIK {
  readonly root: THREE.Object3D;
  readonly proximal: THREE.Object3D;
  readonly middle: THREE.Object3D;
  readonly tip: THREE.Object3D;
  readonly upperLen: number;
  readonly lowerLen: number;
  readonly restTipRoot: THREE.Vector3;
  readonly restPoleRoot: THREE.Vector3;
  readonly restFootRootQuat: THREE.Quaternion;
  readonly restFootRootQuatInv: THREE.Quaternion;

  constructor(
    root: THREE.Object3D,
    proximal: THREE.Object3D,
    middle: THREE.Object3D,
    tip: THREE.Object3D,
  ) {
    this.root = root;
    this.proximal = proximal;
    this.middle = middle;
    this.tip = tip;

    root.updateMatrixWorld(true);
    const a = this.toRoot(proximal, new THREE.Vector3());
    const b = this.toRoot(middle, new THREE.Vector3());
    const c = this.toRoot(tip, new THREE.Vector3());
    this.upperLen = Math.max(0.05, a.distanceTo(b));
    this.lowerLen = Math.max(0.05, b.distanceTo(c));
    this.restTipRoot = c.clone();

    // Knee natural bend plane from bind pose (always biased forward +Z so knees never bend backwards!)
    const axis = c.clone().sub(a).normalize();
    const pole = b.clone().sub(a);
    pole.addScaledVector(axis, -pole.dot(axis));
    if (pole.lengthSq() > 1e-6 && pole.z >= -0.05) {
      this.restPoleRoot = pole.normalize();
    } else {
      this.restPoleRoot = new THREE.Vector3(0, 0, 1);
    }

    root.getWorldQuaternion(_qRoot);
    this.restFootRootQuat = _qRoot.clone().invert().multiply(tip.getWorldQuaternion(new THREE.Quaternion()));
    this.restFootRootQuatInv = this.restFootRootQuat.clone().invert();
  }

  toRoot(obj: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    obj.getWorldPosition(out);
    return this.root.worldToLocal(out);
  }

  private aimBone(parentBone: THREE.Object3D, childBone: THREE.Object3D, targetRoot: THREE.Vector3): void {
    this.toRoot(parentBone, _vStart);
    this.toRoot(childBone, _vFrom).sub(_vStart).normalize();
    _vTo.copy(targetRoot).sub(_vStart).normalize();
    _qA.setFromUnitVectors(_vFrom, _vTo);

    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();
    parentBone.parent!.getWorldQuaternion(_qParent);
    _qParent.premultiply(_qRootInv);
    _qParentInv.copy(_qParent).invert();

    // Convert root delta into parentBone's parent space
    _qB.copy(_qParentInv).multiply(_qA).multiply(_qParent).multiply(parentBone.quaternion).normalize();
    parentBone.quaternion.copy(_qB);
    parentBone.updateMatrixWorld(true);
  }

  solve(targetRoot: THREE.Vector3, poleDirRoot: THREE.Vector3, weight = 1): void {
    if (weight <= 1e-4) return;
    this.toRoot(this.proximal, _vStart);
    _vAxis.subVectors(targetRoot, _vStart);
    // Keep 0.8mm physiological micro-flex cushion so knees never hyper-extend/snap straight!
    const maxReach = this.upperLen + this.lowerLen - 0.0008;
    const minReach = Math.abs(this.upperLen - this.lowerLen) + 0.004;
    const d = THREE.MathUtils.clamp(_vAxis.length(), minReach, maxReach);
    _vAxis.normalize();

    _vPole.copy(poleDirRoot).addScaledVector(_vAxis, -_vAxis.dot(poleDirRoot));
    if (_vPole.lengthSq() < 1e-6) _vPole.copy(this.restPoleRoot);
    else _vPole.normalize();

    const along = (this.upperLen * this.upperLen - this.lowerLen * this.lowerLen + d * d) / (2 * d);
    const perp = Math.sqrt(Math.max(0, this.upperLen * this.upperLen - along * along));
    _vKnee.copy(_vStart).addScaledVector(_vAxis, along).addScaledVector(_vPole, perp);

    const savedA = this.proximal.quaternion.clone();
    const savedB = this.middle.quaternion.clone();

    this.aimBone(this.proximal, this.middle, _vKnee);
    this.aimBone(this.middle, this.tip, targetRoot);

    if (weight < 0.999) {
      this.proximal.quaternion.slerp(savedA, 1 - weight);
      this.middle.quaternion.slerp(savedB, 1 - weight);
      this.proximal.updateMatrixWorld(true);
    }
  }

  /**
   * Level the planted foot flat against the stage floor while preserving its horizontal heading (yaw).
   * Eliminates toe-poking, floating heels, and awkward ankle twist during stance phase!
   */
  levelFootToFloor(weight: number): void {
    if (weight <= 1e-3 || !this.tip.parent) return;
    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();

    // Current foot orientation in character root space
    const curRootQ = this.tip.getWorldQuaternion(_qA).premultiply(_qRootInv);
    // Relative rotation from bind flat-foot stance
    const relQ = _qB.copy(curRootQ).multiply(this.restFootRootQuatInv).normalize();
    // Extract pure horizontal yaw (heading) around +Y
    _vFwd.set(0, 0, 1).applyQuaternion(relQ);
    const yaw = Math.atan2(_vFwd.x, _vFwd.z);
    const flatRootQ = _qC
      .setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      .multiply(this.restFootRootQuat)
      .normalize();

    // Blend current root orientation toward flat floor-aligned orientation
    const targetRootQ = curRootQ.clone().slerp(flatRootQ, THREE.MathUtils.clamp(weight, 0, 1));

    this.tip.parent.getWorldQuaternion(_qParent);
    _qParent.premultiply(_qRootInv);
    _qParentInv.copy(_qParent).invert();

    this.tip.quaternion.copy(_qParentInv).multiply(targetRootQ).normalize();
    this.tip.updateMatrixWorld(true);
  }

  /** Keep foot sole above floorY without sinking into floor during squats/dances.
   *  CRITICAL: pass current hip-rotated pole vector so knees NEVER flip 180°/360° during spins! */
  clampToFloor(floorY: number, lockWeight = 0.88, dynamicPoleRoot?: THREE.Vector3): { clamped: boolean; penetration: number } {
    this.toRoot(this.tip, _vEnd);
    const penetration = floorY - _vEnd.y;
    if (penetration <= 0.0004) return { clamped: false, penetration: 0 };
    _vEnd.y = floorY;
    this.solve(_vEnd, dynamicPoleRoot ?? this.restPoleRoot, lockWeight);
    return { clamped: true, penetration };
  }
}

export class HumanoidFootIK {
  readonly leftLeg: TwoBoneIK | null = null;
  readonly rightLeg: TwoBoneIK | null = null;
  readonly rig: StandardHumanoidRig;
  private readonly bindHipRootQuatInv = new THREE.Quaternion();

  constructor(rig: StandardHumanoidRig) {
    this.rig = rig;
    // Measure bind-pose limb lengths cleanly
    rig.resetToBindPose();
    const b = rig.bones;
    if (b.hips) {
      const rq = rig.root.getWorldQuaternion(new THREE.Quaternion()).invert();
      this.bindHipRootQuatInv.copy(rq.multiply(b.hips.getWorldQuaternion(new THREE.Quaternion()))).invert();
    }
    if (b.leftUpperLeg && b.leftLowerLeg && b.leftFoot) {
      this.leftLeg = new TwoBoneIK(rig.root, b.leftUpperLeg, b.leftLowerLeg, b.leftFoot);
    }
    if (b.rightUpperLeg && b.rightLowerLeg && b.rightFoot) {
      this.rightLeg = new TwoBoneIK(rig.root, b.rightUpperLeg, b.rightLowerLeg, b.rightFoot);
    }
    rig.resetToShowcasePose();
  }

  private currentHipDelta(): THREE.Quaternion {
    if (!this.rig.bones.hips) return _qA.identity();
    this.rig.root.getWorldQuaternion(_qRootInv).invert();
    this.rig.bones.hips.getWorldQuaternion(_qA).premultiply(_qRootInv);
    return _qA.multiply(this.bindHipRootQuatInv).normalize();
  }

  /**
   * Grounded CoM + Flat-Foot Stabilizer:
   *   1. Grounds root vertically so stance foot rests cleanly on floorAnkleY (allows real airborne
   *      flight phase only when allowAirborne=true and both feet lift above floor!).
   *   2. Solves Two-Bone IK with hip-rotated knee poles (zero 360° spin leg flipping!).
   *   3. Smoothly levels stance feet flat onto the floor when within stance contact threshold
   *      (preserves heel-strike dorsiflexion & toe-off plantarflexion when swinging!).
   */
  stabilizeOnFloor(
    floorAnkleY: number,
    opts: {
      allowAirborne?: boolean;
      groundRoot?: boolean;
      ikWeight?: number;
      flatFootWeight?: number;
    } = {},
  ): { leftY: number; rightY: number; maxPenetration: number } {
    const {
      allowAirborne = false,
      groundRoot = true,
      ikWeight = 0.92,
      flatFootWeight = 0.0,
    } = opts;
    this.rig.root.updateMatrixWorld(true);

    let leftY = floorAnkleY;
    let rightY = floorAnkleY;
    if (this.leftLeg) leftY = this.leftLeg.toRoot(this.leftLeg.tip, _vMid).y;
    if (this.rightLeg) rightY = this.rightLeg.toRoot(this.rightLeg.tip, _vEnd).y;

    const minY = Math.min(leftY, rightY);
    if (groundRoot && (!allowAirborne || minY < floorAnkleY)) {
      const shift = floorAnkleY - minY;
      if (this.rig.bones.hips && Math.abs(shift) > 1e-5) {
        // CRITICAL: use translateHipsInRoot() so 90°-rotated Biped parents (YaeMiko/Raiden/Furina)
        // move vertically along WORLD +Y instead of sideways along local Y!
        this.rig.translateHipsInRoot(_vFrom.set(0, shift, 0));
        this.rig.root.updateMatrixWorld(true);
      }
    }

    const hipDelta = this.currentHipDelta();
    let maxPen = 0;
    if (this.leftLeg) {
      const dynPoleL = _vPole.copy(this.leftLeg.restPoleRoot).applyQuaternion(hipDelta).normalize();
      const r = this.leftLeg.clampToFloor(floorAnkleY, ikWeight, dynPoleL);
      maxPen = Math.max(maxPen, r.penetration);
      leftY = this.leftLeg.toRoot(this.leftLeg.tip, _vMid).y;
      if (flatFootWeight > 0.01) {
        // Engage flat-foot sole alignment smoothly when ankle is within 18mm of floor stance contact
        const contact = 1 - THREE.MathUtils.smoothstep(leftY - floorAnkleY, 0.002, 0.022);
        if (contact > 0.02) this.leftLeg.levelFootToFloor(contact * flatFootWeight);
      }
    }
    if (this.rightLeg) {
      const dynPoleR = _vPole.copy(this.rightLeg.restPoleRoot).applyQuaternion(hipDelta).normalize();
      const r = this.rightLeg.clampToFloor(floorAnkleY, ikWeight, dynPoleR);
      maxPen = Math.max(maxPen, r.penetration);
      rightY = this.rightLeg.toRoot(this.rightLeg.tip, _vEnd).y;
      if (flatFootWeight > 0.01) {
        const contact = 1 - THREE.MathUtils.smoothstep(rightY - floorAnkleY, 0.002, 0.022);
        if (contact > 0.02) this.rightLeg.levelFootToFloor(contact * flatFootWeight);
      }
    }
    return { leftY, rightY, maxPenetration: maxPen };
  }
}
