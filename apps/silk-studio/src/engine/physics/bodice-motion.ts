import * as THREE from 'three';
import type { StandardHumanoidRig } from '../rig/humanoid.ts';
import type { CharacterId } from '../types.ts';

/**
 * 1:1 Port of BodiceMotion.cs (Assets/Scripts/Stockings/BodiceMotion.cs):
 * Interactive 120Hz spring bodice/clothing pull & press + passive chest inertia.
 * Works on both bone-driven characters (+Breast L/R on HuangQuan/JinLiu/YaeMiko/Raiden/Furina)
 * AND mesh-morph characters (Keqing chest bodice region via injected BufferAttribute weights).
 */

const FREE_LIMIT = 0.016;
export const BODICE_LIMIT = 0.036;

interface Spring3 {
  offset: THREE.Vector3;
  velocity: THREE.Vector3;
  anchor: THREE.Vector3;
}

function makeSpring(): Spring3 {
  return {
    offset: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    anchor: new THREE.Vector3(),
  };
}

function pressSpring(s: Spring3, gain: number): void {
  s.anchor.copy(s.offset).addScaledVector(new THREE.Vector3(0, -0.002, -0.006), gain);
  s.velocity.addScaledVector(new THREE.Vector3(0, -0.18, -0.32), gain);
}

const _target = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

function stepSpring(
  s: Spring3,
  impulse: THREE.Vector3,
  drag: THREE.Vector3,
  gain: number,
  frequency: number,
  steps: number,
  h: number,
): void {
  if (gain > 0) {
    _target.copy(s.anchor).addScaledVector(drag, gain);
    if (_target.length() > BODICE_LIMIT) _target.setLength(BODICE_LIMIT);
  } else {
    _target.set(0, 0, 0);
  }
  const rate = gain > 0 ? 48 : frequency;
  const damping = (gain > 0 ? 1.65 : 1.05) * rate;
  const range = gain > 0 || s.offset.lengthSq() > FREE_LIMIT * FREE_LIMIT ? BODICE_LIMIT : FREE_LIMIT;

  s.velocity.add(impulse);
  for (let i = 0; i < steps; i++) {
    _diff.subVectors(_target, s.offset).multiplyScalar(rate * rate).addScaledVector(s.velocity, -damping);
    s.velocity.addScaledVector(_diff, h);
    s.offset.addScaledVector(s.velocity, h);
    if (s.offset.length() > range) s.offset.setLength(range);
  }
  if (s.offset.distanceToSquared(_target) < 1e-10 && s.velocity.lengthSq() < 1e-7) {
    s.offset.copy(_target);
    s.velocity.set(0, 0, 0);
  }
}

export class BodiceMotionSystem {
  readonly rig: StandardHumanoidRig;
  readonly chest: THREE.Object3D | null;
  readonly leftBone: THREE.Object3D | null;
  readonly rightBone: THREE.Object3D | null;
  private readonly leftRestPos = new THREE.Vector3();
  private readonly rightRestPos = new THREE.Vector3();
  private readonly height: number;
  private readonly depth: number;
  private readonly frequency: number;

  private readonly a = makeSpring();
  private readonly b = makeSpring();
  private influence = new THREE.Vector2(0, 0);
  private travel = new THREE.Vector3();
  private prevChestWorld = new THREE.Vector3();
  private prevSpeed = new THREE.Vector3();
  private initialized = false;

  /** Shader uniforms updated every frame so mesh-based bodice (Keqing) deforms smoothly on GPU */
  readonly uBodiceOffsetL = { value: new THREE.Vector3() };
  readonly uBodiceOffsetR = { value: new THREE.Vector3() };

  constructor(rig: StandardHumanoidRig, characterId: CharacterId, bodyMeshes: THREE.SkinnedMesh[]) {
    this.rig = rig;
    this.chest = rig.bones.chest ?? rig.bones.upperChest ?? rig.bones.spine ?? null;
    this.height = characterId === 'huangquan' ? 1.24 : characterId === 'jinliu' ? 1.20 : 1.15;
    this.depth = characterId === 'huangquan' ? 0.096 : characterId === 'jinliu' ? 0.080 : 0.112;
    this.frequency = characterId === 'keqing' ? 27 : 23;

    let lb: THREE.Object3D | null = null;
    let rb: THREE.Object3D | null = null;
    rig.root.traverse((o) => {
      if (/^\+Breast[\s_]*L[\s_]*A01$/i.test(o.name)) lb = o;
      if (/^\+Breast[\s_]*R[\s_]*A01$/i.test(o.name)) rb = o;
    });
    // Account for RH mirror: ensure leftBone is +X, rightBone is -X
    if (lb && rb) {
      rig.root.updateMatrixWorld(true);
      const lx = rig.root.worldToLocal((lb as THREE.Object3D).getWorldPosition(_vA)).x;
      const rx = rig.root.worldToLocal((rb as THREE.Object3D).getWorldPosition(_vB)).x;
      if (lx < rx) [lb, rb] = [rb, lb];
    }
    this.leftBone = lb as THREE.Object3D | null;
    this.rightBone = rb as THREE.Object3D | null;
    if (this.leftBone) this.leftRestPos.copy(this.leftBone.position);
    if (this.rightBone) this.rightRestPos.copy(this.rightBone.position);

    // Inject per-vertex bodice influence attribute `_bodice` (vec2: x=left, y=right) on body meshes
    // so Keqing (and any actor without +Breast bones) gets authentic 120Hz bodice pull & elastic recoil!
    for (const mesh of bodyMeshes) {
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos) continue;
      const bw = new Float32Array(pos.count * 2);
      if (!this.leftBone) {
        for (let i = 0; i < pos.count; i++) {
          const px = pos.getX(i);
          const py = pos.getY(i);
          const pz = pos.getZ(i);
          const y = (py - this.height) / 0.118;
          if (Math.abs(y) >= 1 || pz <= 0.018) continue;
          const x = (Math.abs(px) - 0.052) / 0.115;
          const radial = Math.max(0, 1 - THREE.MathUtils.smoothstep(x * x + y * y, 0, 1));
          const front = THREE.MathUtils.smoothstep((pz - 0.018) / Math.max(0.02, this.depth - 0.018), 0, 1);
          const w = radial * front;
          const side = THREE.MathUtils.clamp((px + 0.065) / 0.13, 0, 1);
          bw[i * 2] = w * side;         // +X left
          bw[i * 2 + 1] = w * (1 - side); // -X right
        }
      }
      mesh.geometry.setAttribute('_bodice', new THREE.BufferAttribute(bw, 2));
    }
  }

  get held(): boolean {
    return this.influence.lengthSq() > 0;
  }

  /** Check if a root-space hit point lies in the interactive chest/bodice clothing zone */
  computeGrip(rootPoint: THREE.Vector3): THREE.Vector2 {
    const y = (rootPoint.y - this.height) / 0.095;
    if (Math.abs(y) >= 1 || rootPoint.z <= 0.025) return new THREE.Vector2(0, 0);
    const x = (Math.abs(rootPoint.x) - 0.048) / 0.098;
    const radial = Math.max(0, 1 - THREE.MathUtils.smoothstep(x * x + y * y, 0, 1));
    const front = THREE.MathUtils.smoothstep((rootPoint.z - 0.025) / 0.068, 0, 1);
    const w = radial * front;
    if (w < 0.28) return new THREE.Vector2(0, 0);
    const side = THREE.MathUtils.clamp((rootPoint.x + 0.062) / 0.124, 0, 1);
    const wl = w * side;
    const wr = w * (1 - side);
    const mx = Math.max(wl, wr, 1e-4);
    return new THREE.Vector2(wl / mx, wr / mx);
  }

  tryBegin(rootPoint: THREE.Vector3): boolean {
    const g = this.computeGrip(rootPoint);
    if (g.lengthSq() < 0.01) return false;
    this.influence.copy(g);
    this.travel.set(0, 0, 0);
    pressSpring(this.a, g.x);
    pressSpring(this.b, g.y);
    return true;
  }

  drag(rootDelta: THREE.Vector3): void {
    if (!this.held) return;
    _vA.copy(rootDelta);
    _vA.z *= 0.72;
    const denom = Math.sqrt(1 + _vA.lengthSq() / (BODICE_LIMIT * BODICE_LIMIT));
    this.travel.copy(_vA).divideScalar(denom);
  }

  release(): void {
    this.influence.set(0, 0);
  }

  reset(): void {
    this.release();
    this.initialized = false;
    this.prevSpeed.set(0, 0, 0);
    this.a.offset.set(0, 0, 0);
    this.a.velocity.set(0, 0, 0);
    this.b.offset.set(0, 0, 0);
    this.b.velocity.set(0, 0, 0);
    this.uBodiceOffsetL.value.set(0, 0, 0);
    this.uBodiceOffsetR.value.set(0, 0, 0);
  }

  tick(dt: number): void {
    if (dt <= 0 || !this.chest) return;
    const chestWorld = this.chest.getWorldPosition(_vA);
    let impX = 0;
    let impY = 0;
    if (!this.initialized || dt > 0.12) {
      this.prevChestWorld.copy(chestWorld);
      this.prevSpeed.set(0, 0, 0);
      this.initialized = true;
    } else {
      const motion = _vB.subVectors(chestWorld, this.prevChestWorld);
      this.prevChestWorld.copy(chestWorld);
      if (motion.lengthSq() < 0.12 * 0.12) {
        const curSpeed = motion.divideScalar(dt);
        const dv = curSpeed.clone().sub(this.prevSpeed).multiplyScalar(-1);
        this.prevSpeed.copy(curSpeed);
        const mag = Math.hypot(dv.x, dv.y + 0.32 * dv.z);
        const cap = mag > 1.25 ? 1.25 / mag : 1;
        impX = dv.x * cap * 0.55;
        impY = (dv.y + 0.32 * dv.z) * cap * 0.55;
      } else {
        this.prevSpeed.set(0, 0, 0);
      }
    }

    const clampedDt = Math.min(dt, 0.05);
    const steps = Math.max(1, Math.ceil(clampedDt * 120));
    const h = clampedDt / steps;

    stepSpring(
      this.a,
      new THREE.Vector3(impX, impY + 0.22 * impX, 0.24 * impY),
      this.travel,
      this.influence.x,
      this.frequency,
      steps,
      h,
    );
    stepSpring(
      this.b,
      new THREE.Vector3(impX, impY - 0.22 * impX, 0.24 * impY),
      this.travel,
      this.influence.y,
      this.frequency,
      steps,
      h,
    );

    if (this.leftBone && this.rightBone) {
      // Apply spring shift directly to +Breast L/R bones in parent local frame
      this.leftBone.position.copy(this.leftRestPos);
      this.rightBone.position.copy(this.rightRestPos);
      if (this.a.offset.lengthSq() > 1e-9 && this.leftBone.parent) {
        const pW = this.leftBone.getWorldPosition(new THREE.Vector3());
        pW.add(this.a.offset.clone().applyQuaternion(this.rig.root.getWorldQuaternion(new THREE.Quaternion())));
        this.leftBone.parent.worldToLocal(pW);
        this.leftBone.position.copy(pW);
      }
      if (this.b.offset.lengthSq() > 1e-9 && this.rightBone.parent) {
        const pW = this.rightBone.getWorldPosition(new THREE.Vector3());
        pW.add(this.b.offset.clone().applyQuaternion(this.rig.root.getWorldQuaternion(new THREE.Quaternion())));
        this.rightBone.parent.worldToLocal(pW);
        this.rightBone.position.copy(pW);
      }
      this.uBodiceOffsetL.value.set(0, 0, 0);
      this.uBodiceOffsetR.value.set(0, 0, 0);
    } else {
      this.uBodiceOffsetL.value.copy(this.a.offset);
      this.uBodiceOffsetR.value.copy(this.b.offset);
    }
  }
}
