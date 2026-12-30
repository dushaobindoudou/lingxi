import * as THREE from 'three';
import type { StandardHumanoidRig } from '../rig/humanoid.ts';
import type { HumanoidFootIK } from '../rig/ik.ts';

/**
 * 1:1 Port of StockingLegReaction.cs (Assets/Scripts/Stockings/StockingLegReaction.cs):
 * When the user pulls on a stocking or slides the cuff down, the character's hips
 * lower subtly and both knees brace slightly inward while keeping both soles planted!
 */

interface LegLoad {
  load: THREE.Vector3;
  target: THREE.Vector3;
  vel: THREE.Vector3;
  catchTime: number;
}

function makeLoad(): LegLoad {
  return {
    load: new THREE.Vector3(),
    target: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    catchTime: 0,
  };
}

function advanceLoad(l: LegLoad, dt: number): void {
  const smoothTime = l.target.lengthSq() > 0 ? 0.085 : 0.17;
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const dx = l.load.x - l.target.x;
  const dy = l.load.y - l.target.y;
  const dz = l.load.z - l.target.z;
  const tx = (l.vel.x + omega * dx) * dt;
  const ty = (l.vel.y + omega * dy) * dt;
  const tz = (l.vel.z + omega * dz) * dt;
  l.vel.set((l.vel.x - omega * tx) * exp, (l.vel.y - omega * ty) * exp, (l.vel.z - omega * tz) * exp);
  l.load.set(l.target.x + (dx + tx) * exp, l.target.y + (dy + ty) * exp, l.target.z + (dz + tz) * exp);

  if (l.catchTime > 0) {
    l.catchTime -= dt;
    if (l.catchTime <= 0) l.target.set(0, 0, 0);
  }
  if (l.target.lengthSq() === 0 && l.load.lengthSq() < 1e-6 && l.vel.lengthSq() < 1e-4) {
    l.load.set(0, 0, 0);
    l.vel.set(0, 0, 0);
  }
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _poleL = new THREE.Vector3();
const _poleR = new THREE.Vector3();
const _ankL = new THREE.Vector3();
const _ankR = new THREE.Vector3();

export class StockingLegReaction {
  readonly rig: StandardHumanoidRig;
  readonly footIK: HumanoidFootIK;
  private readonly left = makeLoad();
  private readonly right = makeLoad();
  private heldSide: -1 | 0 | 1 = 0;

  constructor(rig: StandardHumanoidRig, footIK: HumanoidFootIK) {
    this.rig = rig;
    this.footIK = footIK;
  }

  /** Called every frame while pulling stocking fabric or dragging a stocking hem */
  pull(side: -1 | 1, heightY: number, rootDragDir: THREE.Vector3, tension: number): void {
    if (this.heldSide !== 0 && this.heldSide !== side) this.release(false);
    this.heldSide = side;
    const leg = side > 0 ? this.left : this.right;
    const amt =
      THREE.MathUtils.smoothstep(THREE.MathUtils.clamp((tension - 0.06) / 0.9, 0, 1), 0, 1) *
      THREE.MathUtils.lerp(0.86, 1.0, THREE.MathUtils.clamp((heightY - 0.12) / 0.54, 0, 1));
    _vA.copy(rootDragDir);
    if (_vA.lengthSq() > 1e-6) _vA.normalize();
    leg.target.copy(_vA).multiplyScalar(amt);
    leg.catchTime = 0;
  }

  release(tore: boolean): void {
    if (this.heldSide === 0) return;
    const leg = this.heldSide > 0 ? this.left : this.right;
    if (tore) leg.catchTime = 0.085;
    else leg.target.set(0, 0, 0);
    this.heldSide = 0;
  }

  clear(): void {
    this.heldSide = 0;
    this.left.target.set(0, 0, 0);
    this.left.load.set(0, 0, 0);
    this.left.vel.set(0, 0, 0);
    this.right.target.set(0, 0, 0);
    this.right.load.set(0, 0, 0);
    this.right.vel.set(0, 0, 0);
  }

  apply(dt: number): boolean {
    advanceLoad(this.left, dt);
    advanceLoad(this.right, dt);
    const l = this.left.load.length();
    const r = this.right.load.length();
    const force = Math.max(l, r);
    if (force <= 1e-4) return false;
    if (!this.footIK.leftLeg || !this.footIK.rightLeg || !this.rig.bones.hips) return false;

    this.rig.root.updateMatrixWorld(true);
    this.footIK.leftLeg.toRoot(this.footIK.leftLeg.tip, _ankL);
    this.footIK.rightLeg.toRoot(this.footIK.rightLeg.tip, _ankR);
    const legLen = Math.min(
      this.footIK.leftLeg.upperLen + this.footIK.leftLeg.lowerLen,
      this.footIK.rightLeg.upperLen + this.footIK.rightLeg.lowerLen,
    );

    // Lower hips subtly so both knees unlock gracefully while feet stay planted
    const lift = Math.max(0, this.left.load.y, this.right.load.y);
    this.rig.bones.hips.position.y -= legLen * (0.011 + 0.004 * lift) * force * force;
    this.rig.root.updateMatrixWorld(true);

    // Both knees brace slightly inward + follow drag direction gently
    _vB.copy(this.left.load).add(this.right.load);
    if (_vB.length() > 1) _vB.normalize();
    const biasX = 0.22 * _vB.x;
    const biasZ = 0.16 * _vB.z;

    // Left leg (+X) braces inward (-X), Right leg (-X) braces inward (+X)
    _poleL.set(biasX - (0.34 * l + 0.14 * r), 0, 1 + biasZ).normalize();
    _poleR.set(biasX + (0.34 * r + 0.14 * l), 0, 1 + biasZ).normalize();

    this.footIK.leftLeg.solve(_ankL, _poleL, Math.min(1, force * 1.1));
    this.footIK.rightLeg.solve(_ankR, _poleR, Math.min(1, force * 1.1));
    return true;
  }
}
