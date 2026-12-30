import * as THREE from 'three';
import type { StandardHumanoidRig } from '../rig/humanoid.ts';

/**
 * 1:1 Port of RibbonSimulation.cs (Assets/Scripts/Stockings/RibbonSimulation.cs):
 * Articulated 7-joint fixed-length cloth strips (RibbonL..RibbonTipL, RibbonR..RibbonTipR)
 * with 120Hz substepping, 9 full-body capsules (torso, pelvis, thighs, calves, UPPER ARMS, head),
 * 6-pass segment length + collision projection, and direct mouse CCD ribbon grabbing!
 */

const JOINT_COUNT = 7;
const SUBSTEP_DT = 1 / 120;

interface Capsule3 {
  a: THREE.Vector3;
  b: THREE.Vector3;
  radius: number;
}

interface StripState {
  side: -1 | 1;
  phase: number;
  bones: THREE.Object3D[];
  position: THREE.Vector3[];
  speed: THREE.Vector3[];
  target: THREE.Vector3[];
  prevTarget: THREE.Vector3[];
  guide: THREE.Vector3[];
  animated: THREE.Vector3[];
  lengths: number[];
}

function ribbonBoneName(side: 'L' | 'R', index: number): string {
  if (index === 0) return `Ribbon${side}`;
  if (index === JOINT_COUNT - 1) return `RibbonTip${side}`;
  return `Ribbon${index}${side}`;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vDown = new THREE.Vector3(0, -1, 0);
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qId = new THREE.Quaternion();

function rotateTowardsDir(from: THREE.Vector3, to: THREE.Vector3, maxRadians: number, out: THREE.Vector3): THREE.Vector3 {
  const dot = THREE.MathUtils.clamp(from.dot(to), -1, 1);
  const angle = Math.acos(dot);
  if (angle <= maxRadians || angle < 1e-6) return out.copy(to);
  const t = maxRadians / angle;
  _qA.setFromUnitVectors(from, to);
  _qB.copy(_qId).slerp(_qA, t);
  return out.copy(from).applyQuaternion(_qB).normalize();
}

export class RibbonSimulation {
  readonly rig: StandardHumanoidRig;
  readonly strips: StripState[] = [];
  private capsules: Capsule3[] = [];
  private prevCapsules: Capsule3[] = [];
  private stepCapsules: Capsule3[] = [];
  private initialized = false;
  private held = false;
  private selected = -1;
  private gripJoint = 1;
  private gripWeight = 0;
  private clock = 0;
  private windGain = 0;
  private gripOrigin = new THREE.Vector3();
  private gripOffset = new THREE.Vector3();
  private dragWorld = new THREE.Vector3();
  private prevRootPos = new THREE.Vector3();
  private prevRootQuat = new THREE.Quaternion();

  /** Set of all ribbon bones managed here so OutfitDynamics does NOT double-simulate them */
  readonly managedBones = new Set<THREE.Object3D>();

  constructor(rig: StandardHumanoidRig) {
    this.rig = rig;
    const byName = new Map<string, THREE.Object3D>();
    rig.root.traverse((o) => {
      if (o.name) byName.set(o.name, o);
    });

    for (let s = 0; s < 2; s++) {
      const sideStr = s === 0 ? 'L' : 'R';
      const bones: THREE.Object3D[] = [];
      let ok = true;
      for (let j = 0; j < JOINT_COUNT; j++) {
        const b = byName.get(ribbonBoneName(sideStr, j));
        if (!b) {
          ok = false;
          break;
        }
        bones.push(b);
      }
      if (!ok) continue;
      for (const b of bones) this.managedBones.add(b);
      const mkVecs = () => Array.from({ length: JOINT_COUNT }, () => new THREE.Vector3());
      this.strips.push({
        side: s === 0 ? 1 : -1,
        phase: s === 0 ? 0.4 : 2.1,
        bones,
        position: mkVecs(),
        speed: mkVecs(),
        target: mkVecs(),
        prevTarget: mkVecs(),
        guide: mkVecs(),
        animated: mkVecs(),
        lengths: new Array(JOINT_COUNT).fill(0.08),
      });
    }

    for (let i = 0; i < 9; i++) {
      this.capsules.push({ a: new THREE.Vector3(), b: new THREE.Vector3(), radius: 0.1 });
      this.prevCapsules.push({ a: new THREE.Vector3(), b: new THREE.Vector3(), radius: 0.1 });
      this.stepCapsules.push({ a: new THREE.Vector3(), b: new THREE.Vector3(), radius: 0.1 });
    }
  }

  get ready(): boolean {
    return this.strips.length > 0;
  }

  get isHeld(): boolean {
    return this.held;
  }

  reset(): void {
    this.initialized = false;
    this.held = false;
    this.selected = -1;
    this.gripWeight = 0;
    this.clock = 0;
    this.dragWorld.set(0, 0, 0);
    for (const s of this.strips) {
      for (const v of s.speed) v.set(0, 0, 0);
    }
  }

  /** Try to grab the nearest ribbon joint from a world hit point */
  tryBeginGrab(worldPoint: THREE.Vector3, maxDist = 0.14): boolean {
    if (!this.ready) return false;
    let bestStrip = -1;
    let bestJoint = 1;
    let bestD2 = maxDist * maxDist;
    for (let si = 0; si < this.strips.length; si++) {
      const strip = this.strips[si];
      for (let j = 1; j < JOINT_COUNT; j++) {
        strip.bones[j].getWorldPosition(_vA);
        const d2 = _vA.distanceToSquared(worldPoint);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestStrip = si;
          bestJoint = j;
        }
      }
    }
    if (bestStrip < 0) return false;
    this.selected = bestStrip;
    this.gripJoint = bestJoint;
    this.gripOrigin.copy(worldPoint);
    this.strips[bestStrip].bones[bestJoint].getWorldPosition(_vA);
    this.gripOffset.copy(worldPoint).sub(_vA);
    this.dragWorld.set(0, 0, 0);
    this.gripWeight = 0;
    this.held = true;
    return true;
  }

  drag(worldDelta: THREE.Vector3): void {
    if (!this.held) return;
    this.dragWorld.copy(worldDelta);
    if (this.dragWorld.length() > 0.55) this.dragWorld.setLength(0.55);
  }

  release(): void {
    this.held = false;
  }

  private captureTargets(): void {
    for (const strip of this.strips) {
      // Reset ribbon bones to rest local pose before reading animated attachment
      for (let i = 0; i < JOINT_COUNT; i++) {
        const b = strip.bones[i];
        const rq = this.rig.bindLocalQuat.get(b);
        if (rq) b.quaternion.copy(rq);
      }
      strip.bones[0].updateMatrixWorld(true);
      for (let i = 0; i < JOINT_COUNT; i++) {
        strip.bones[i].getWorldPosition(strip.animated[i]);
      }
      strip.target[0].copy(strip.animated[0]);
      for (let i = 1; i < JOINT_COUNT; i++) {
        _vA.subVectors(strip.animated[i], strip.animated[i - 1]);
        const len = Math.max(0.01, _vA.length());
        strip.lengths[i] = len;
        _vA.divideScalar(len);
        const along = (i - 0.5) / (JOINT_COUNT - 1);
        const drapeRad = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(4, 38, along * along));
        rotateTowardsDir(_vA, _vDown, drapeRad, _vB);
        strip.target[i].copy(strip.target[i - 1]).addScaledVector(_vB, len);
      }
    }
  }

  private spreadGrip(strip: StripState, destination: THREE.Vector3): void {
    const anchor = strip.target[0];
    let reach = 0;
    for (let i = 1; i <= this.gripJoint; i++) reach += strip.lengths[i];
    _vC.subVectors(destination, anchor);
    if (_vC.length() > reach * 0.985) _vC.setLength(reach * 0.985);
    const dest = _vD.copy(anchor).add(_vC);

    // 3-pass CCD on segments above grip
    for (let pass = 0; pass < 3; pass++) {
      for (let joint = this.gripJoint - 1; joint >= 0; joint--) {
        const pivot = strip.target[joint];
        _vA.subVectors(strip.target[this.gripJoint], pivot);
        _vB.subVectors(dest, pivot);
        if (_vA.lengthSq() < 1e-9 || _vB.lengthSq() < 1e-9) continue;
        _vA.normalize();
        _vB.normalize();
        _qA.setFromUnitVectors(_vA, _vB);
        const maxAng = THREE.MathUtils.degToRad((joint === 0 ? 10 : 18) * this.gripWeight);
        const ang = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(_qA.w), 0, 1));
        if (ang > maxAng && ang > 1e-5) {
          _qB.copy(_qId).slerp(_qA, maxAng / ang);
          _qA.copy(_qB);
        }
        for (let i = joint + 1; i < JOINT_COUNT; i++) {
          strip.target[i].sub(pivot).applyQuaternion(_qA).add(pivot);
        }
      }
    }
    for (let i = this.gripJoint + 1; i < JOINT_COUNT; i++) {
      _vA.subVectors(strip.target[i], strip.target[i - 1]);
      if (_vA.lengthSq() < 1e-10) _vA.copy(_vDown);
      else _vA.normalize();
      rotateTowardsDir(_vA, _vDown, 0.14 * this.gripWeight * (i - this.gripJoint), _vB);
      strip.target[i].copy(strip.target[i - 1]).addScaledVector(_vB, strip.lengths[i]);
    }
  }

  private captureCapsules(): void {
    const b = this.rig.bones;
    const hips = b.hips;
    const chest = b.chest ?? b.spine;
    const head = b.head;
    if (!hips || !chest || !head) return;

    this.rig.root.getWorldQuaternion(_qA);
    _vUp.set(0, 1, 0).applyQuaternion(_qA).normalize();

    const setCap = (idx: number, a: THREE.Vector3, bPos: THREE.Vector3, radius: number) => {
      this.capsules[idx].a.copy(a);
      this.capsules[idx].b.copy(bPos);
      this.capsules[idx].radius = radius;
    };

    const pHips = hips.getWorldPosition(new THREE.Vector3());
    const pChest = chest.getWorldPosition(new THREE.Vector3());
    const pHead = head.getWorldPosition(new THREE.Vector3());

    // 0: Torso, 1: Pelvis/Skirt back
    setCap(0, pHips.clone().addScaledVector(_vUp, 0.065), pChest.clone().addScaledVector(_vUp, 0.045), 0.158);
    setCap(1, pHips.clone().addScaledVector(_vUp, -0.12), pHips.clone().addScaledVector(_vUp, 0.015), 0.212);

    // 2..7: Both legs (thigh + calf) AND BOTH UPPER ARMS (critical to stop ribbon/arm interpenetration!)
    const setPair = (idx: number, o1?: THREE.Object3D, o2?: THREE.Object3D, r = 0.08) => {
      if (o1 && o2) {
        o1.getWorldPosition(_vA);
        o2.getWorldPosition(_vB);
        setCap(idx, _vA, _vB, r);
      } else {
        setCap(idx, pHips, pHips, 0.01);
      }
    };
    setPair(2, b.leftUpperLeg, b.leftLowerLeg, 0.095);
    setPair(3, b.leftLowerLeg, b.leftFoot, 0.078);
    setPair(4, b.leftUpperArm, b.leftLowerArm, 0.076);
    setPair(5, b.rightUpperLeg, b.rightLowerLeg, 0.095);
    setPair(6, b.rightLowerLeg, b.rightFoot, 0.078);
    setPair(7, b.rightUpperArm, b.rightLowerArm, 0.076);

    // 8: Head
    setCap(8, pHead.clone().addScaledVector(_vUp, 0.05), pHead.clone().addScaledVector(_vUp, 0.12), 0.128);
  }

  private pushOutside(point: THREE.Vector3): THREE.Vector3 {
    for (let i = 0; i < this.stepCapsules.length; i++) {
      const c = this.stepCapsules[i];
      const ax = c.b.x - c.a.x;
      const ay = c.b.y - c.a.y;
      const az = c.b.z - c.a.z;
      const lenSq = ax * ax + ay * ay + az * az;
      const t = lenSq > 1e-10
        ? THREE.MathUtils.clamp(((point.x - c.a.x) * ax + (point.y - c.a.y) * ay + (point.z - c.a.z) * az) / lenSq, 0, 1)
        : 0;
      const ox = point.x - (c.a.x + ax * t);
      const oy = point.y - (c.a.y + ay * t);
      const oz = point.z - (c.a.z + az * t);
      const d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= c.radius * c.radius) continue;
      const d = Math.sqrt(d2);
      const push = c.radius + 0.0004 - d;
      if (d > 1e-6) {
        point.x += (ox / d) * push;
        point.y += (oy / d) * push;
        point.z += (oz / d) * push;
      } else {
        point.z -= push;
      }
    }
    if (point.y < 0.025) point.y = 0.025;
    return point;
  }

  private constrainJoint(strip: StripState, i: number): void {
    const anchor = strip.position[i - 1];
    const restDir = _vC.subVectors(strip.guide[i], strip.guide[i - 1]).normalize();
    const dir = _vA.subVectors(strip.position[i], anchor);
    if (dir.lengthSq() < 1e-10) dir.copy(restDir);
    else dir.normalize();

    const along = i / (JOINT_COUNT - 1);
    const freedom = this.held && this.selected >= 0 && this.strips[this.selected] === strip ? 1 : 0;
    const coneLimit = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(26, 46, along)) + freedom * 0.38;
    rotateTowardsDir(restDir, dir, coneLimit, dir);

    if (i > 1) {
      const refSeg = _vB.subVectors(strip.guide[i - 1], strip.guide[i - 2]).normalize();
      const prevSeg = _vD.subVectors(strip.position[i - 1], strip.position[i - 2]).normalize();
      _qA.setFromUnitVectors(refSeg, prevSeg);
      const transported = refSeg.copy(restDir).applyQuaternion(_qA).normalize();
      rotateTowardsDir(transported, dir, THREE.MathUtils.degToRad(THREE.MathUtils.lerp(18, 30, along)), dir);
    }

    const segLen = strip.lengths[i];
    const end = strip.position[i].copy(anchor).addScaledVector(dir, segLen);
    // 6-pass capsule projection back onto fixed-length sphere (RibbonSimulation.cs::Constrain)
    for (let pass = 0; pass < 6; pass++) {
      const safe = _vB.copy(end);
      this.pushOutside(safe);
      if (i > 1) {
        const mid = _vD.copy(anchor).add(end).multiplyScalar(0.5);
        const midSafe = _vC.copy(mid);
        this.pushOutside(midSafe);
        safe.addScaledVector(midSafe.sub(mid), 2);
      }
      if (safe.distanceToSquared(end) < 1e-10) break;
      const moved = safe.sub(anchor);
      if (moved.lengthSq() < 1e-12) break;
      end.copy(anchor).addScaledVector(moved.normalize(), segLen);
    }
  }

  tick(dt: number, wind = 0.5, windYawDeg = 25): void {
    if (!this.ready || dt <= 0) return;
    const rootPos = this.rig.root.getWorldPosition(new THREE.Vector3());
    const rootQuat = this.rig.root.getWorldQuaternion(new THREE.Quaternion());

    const discontinuity =
      this.initialized &&
      (dt > 0.2 || rootPos.distanceTo(this.prevRootPos) > 0.45 || this.prevRootQuat.angleTo(rootQuat) > 1.3);

    dt = Math.min(dt, 0.05);
    this.gripWeight = THREE.MathUtils.clamp(
      this.gripWeight + (this.held ? 14 : -5) * dt,
      0,
      1,
    );
    this.windGain += (THREE.MathUtils.clamp(wind, 0, 2.2) - this.windGain) * Math.min(1, dt * 3.5);
    const windRad = THREE.MathUtils.degToRad(windYawDeg);
    const wDirX = Math.cos(windRad);
    const wDirZ = Math.sin(windRad);

    this.captureTargets();
    if (this.selected >= 0 && this.gripWeight > 0.001) {
      const dest = _vA.copy(this.gripOrigin).add(this.dragWorld).sub(this.gripOffset);
      this.spreadGrip(this.strips[this.selected], dest);
    }
    this.captureCapsules();

    if (!this.initialized || discontinuity) {
      for (const strip of this.strips) {
        for (let i = 0; i < JOINT_COUNT; i++) {
          strip.position[i].copy(strip.target[i]);
          strip.prevTarget[i].copy(strip.target[i]);
          strip.speed[i].set(0, 0, 0);
        }
      }
      for (let i = 0; i < this.capsules.length; i++) {
        this.prevCapsules[i].a.copy(this.capsules[i].a);
        this.prevCapsules[i].b.copy(this.capsules[i].b);
        this.prevCapsules[i].radius = this.capsules[i].radius;
      }
      this.initialized = true;
    }

    _vRight.set(1, 0, 0).applyQuaternion(rootQuat);
    _vFwd.set(0, 0, 1).applyQuaternion(rootQuat);

    const steps = Math.max(1, Math.min(8, Math.ceil(dt / SUBSTEP_DT)));
    const h = dt / steps;

    for (let step = 0; step < steps; step++) {
      const t = (step + 1) / steps;
      const sampleTime = this.clock + h * (step + 1);
      for (let c = 0; c < this.capsules.length; c++) {
        this.stepCapsules[c].a.lerpVectors(this.prevCapsules[c].a, this.capsules[c].a, t);
        this.stepCapsules[c].b.lerpVectors(this.prevCapsules[c].b, this.capsules[c].b, t);
        this.stepCapsules[c].radius = this.capsules[c].radius;
      }

      for (const strip of this.strips) {
        for (let i = 0; i < JOINT_COUNT; i++) {
          strip.guide[i].lerpVectors(strip.prevTarget[i], strip.target[i], t);
        }
        strip.position[0].copy(strip.guide[0]);
        strip.speed[0].set(0, 0, 0);

        for (let i = 1; i < JOINT_COUNT; i++) {
          const along = i / (JOINT_COUNT - 1);
          const old = _vD.copy(strip.position[i]);
          const stiffness = THREE.MathUtils.lerp(85, 28, along);
          const gustOsc =
            0.55 +
            0.45 * Math.sin(sampleTime * 1.95 - i * 0.48 + strip.phase) +
            0.18 * Math.sin(sampleTime * 6.8 - i * 0.9 + strip.phase);
          const windMag = this.windGain * along * (0.65 * gustOsc + 0.55 * Math.max(0, this.windGain - 0.5));
          const breezeX = wDirX * windMag * 1.45 + Math.sin(sampleTime * 2.1 + strip.phase) * 0.14 * this.windGain * along;
          const breezeZ = wDirZ * windMag * 1.45 + Math.cos(sampleTime * 1.35 + strip.phase) * 0.10 * this.windGain * along;
          const liftY = Math.max(0, this.windGain - 0.35) * 0.45 * along * (0.6 + 0.4 * gustOsc);

          _vA
            .subVectors(strip.guide[i], old)
            .multiplyScalar(stiffness)
            .addScaledVector(_vDown, Math.max(0.18, 0.82 - liftY))
            .addScaledVector(_vRight, breezeX)
            .addScaledVector(_vFwd, breezeZ);

          const decay = Math.exp(-THREE.MathUtils.lerp(7.5, 4.8, along) * h);
          strip.speed[i].addScaledVector(_vA, h).multiplyScalar(decay);
          if (strip.speed[i].length() > 2.6) strip.speed[i].setLength(2.6);
          strip.position[i].addScaledVector(strip.speed[i], h);

          this.constrainJoint(strip, i);

          strip.speed[i].subVectors(strip.position[i], old).divideScalar(h);
          if (strip.speed[i].length() > 2.6) strip.speed[i].setLength(2.6);
        }
      }
    }

    this.clock += dt;

    // Write world segment orientations back to ribbon bone local quaternions
    for (const strip of this.strips) {
      strip.bones[0].getWorldPosition(strip.position[0]);
      for (let i = 0; i < JOINT_COUNT - 1; i++) {
        const bone = strip.bones[i];
        const child = strip.bones[i + 1];
        const bPos = bone.getWorldPosition(_vA);
        const cPos = child.getWorldPosition(_vB);
        const from = _vC.subVectors(cPos, bPos);
        const to = _vD.subVectors(strip.position[i + 1], bPos);
        if (from.lengthSq() > 1e-10 && to.lengthSq() > 1e-10) {
          from.normalize();
          to.normalize();
          _qA.setFromUnitVectors(from, to); // world delta rotation
          const parentW = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
          const curW = bone.getWorldQuaternion(new THREE.Quaternion());
          const newW = _qA.multiply(curW);
          bone.quaternion.copy(parentW.invert().multiply(newW)).normalize();
          bone.updateMatrixWorld(true);
        }
        child.getWorldPosition(strip.position[i + 1]);
      }
      for (let i = 0; i < JOINT_COUNT; i++) {
        strip.prevTarget[i].copy(strip.target[i]);
      }
    }

    for (let i = 0; i < this.capsules.length; i++) {
      this.prevCapsules[i].a.copy(this.capsules[i].a);
      this.prevCapsules[i].b.copy(this.capsules[i].b);
      this.prevCapsules[i].radius = this.capsules[i].radius;
    }
    this.prevRootPos.copy(rootPos);
    this.prevRootQuat.copy(rootQuat);
  }
}
