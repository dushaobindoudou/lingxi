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
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qRoot = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();

/**
 * Two-bone analytical IK chain solved in character-root space.
 * Handles arbitrary heterogeneous Genshin / StarRail bone pre-rotations
 * and prevents foot skating / floor penetration during high-energy dances.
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

    // Knee natural bend plane from bind pose
    const axis = c.clone().sub(a).normalize();
    const pole = b.clone().sub(a);
    pole.addScaledVector(axis, -pole.dot(axis));
    this.restPoleRoot = pole.lengthSq() > 1e-6 ? pole.normalize() : new THREE.Vector3(0, 0, 1);

    root.getWorldQuaternion(_qRoot);
    this.restFootRootQuat = _qRoot.clone().invert().multiply(tip.getWorldQuaternion(new THREE.Quaternion()));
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
    const maxReach = this.upperLen + this.lowerLen - 1e-4;
    const minReach = Math.abs(this.upperLen - this.lowerLen) + 1e-4;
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

  /** Keep foot sole above floorY without sinking into floor during squats/dances */
  clampToFloor(floorY: number, lockWeight = 0.85): { clamped: boolean; penetration: number } {
    this.toRoot(this.tip, _vEnd);
    const penetration = floorY - _vEnd.y;
    if (penetration <= 0.0005) return { clamped: false, penetration: 0 };
    _vEnd.y = floorY;
    this.solve(_vEnd, this.restPoleRoot, lockWeight);
    return { clamped: true, penetration };
  }
}

export class HumanoidFootIK {
  readonly leftLeg: TwoBoneIK | null = null;
  readonly rightLeg: TwoBoneIK | null = null;
  readonly rig: StandardHumanoidRig;

  constructor(rig: StandardHumanoidRig) {
    this.rig = rig;
    // Measure bind-pose limb lengths cleanly
    rig.resetToBindPose();
    const b = rig.bones;
    if (b.leftUpperLeg && b.leftLowerLeg && b.leftFoot) {
      this.leftLeg = new TwoBoneIK(rig.root, b.leftUpperLeg, b.leftLowerLeg, b.leftFoot);
    }
    if (b.rightUpperLeg && b.rightLowerLeg && b.rightFoot) {
      this.rightLeg = new TwoBoneIK(rig.root, b.rightUpperLeg, b.rightLowerLeg, b.rightFoot);
    }
    rig.resetToShowcasePose();
  }

  /**
   * Stabilize both feet against the stage floor during dances or squats:
   * lowers/lifts root so lowest foot touches ground cleanly and solves IK
   * to eliminate floor sinking or air-floating.
   */
  stabilizeOnFloor(
    floorAnkleY: number,
    opts: { allowAirborne?: boolean; groundRoot?: boolean; ikWeight?: number } = {},
  ): { leftY: number; rightY: number; maxPenetration: number } {
    const { allowAirborne = false, groundRoot = true, ikWeight = 0.9 } = opts;
    this.rig.root.updateMatrixWorld(true);

    let leftY = floorAnkleY;
    let rightY = floorAnkleY;
    if (this.leftLeg) leftY = this.leftLeg.toRoot(this.leftLeg.tip, _vMid).y;
    if (this.rightLeg) rightY = this.rightLeg.toRoot(this.rightLeg.tip, _vEnd).y;

    const minY = Math.min(leftY, rightY);
    if (groundRoot && (!allowAirborne || minY < floorAnkleY)) {
      const shift = floorAnkleY - minY;
      if (this.rig.bones.hips) {
        this.rig.bones.hips.position.y += shift;
        this.rig.root.updateMatrixWorld(true);
      }
    }

    let maxPen = 0;
    if (this.leftLeg) {
      const r = this.leftLeg.clampToFloor(floorAnkleY, ikWeight);
      maxPen = Math.max(maxPen, r.penetration);
      leftY = this.leftLeg.toRoot(this.leftLeg.tip, _vMid).y;
    }
    if (this.rightLeg) {
      const r = this.rightLeg.clampToFloor(floorAnkleY, ikWeight);
      maxPen = Math.max(maxPen, r.penetration);
      rightY = this.rightLeg.toRoot(this.rightLeg.tip, _vEnd).y;
    }
    return { leftY, rightY, maxPenetration: maxPen };
  }
}
