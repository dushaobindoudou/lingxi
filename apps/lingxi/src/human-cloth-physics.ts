// Unified cloth, ribbon, skirt & wind physics engine for all 6 humanoid companions.
//
// Brings Keqing-grade physical clothing response uniformly to every rig topology:
//   - Keqing: 28x7 XPBD skirt grid (Hem0..Hem195) + 7-joint fixed-length ribbons (RibbonL/R)
//   - HuangQuan / JinLiu / YaeMiko / Raiden / Furina: full articulated cloth & hair chains
//     (+SkirtS/+SkirtB/+SkirtF/+HemB/+HemF/+SleeveB/+SleeveS/+HairB/+HairS/+Fringe/+Bowknot)
//
// Key physics guarantees (ported from Silk Studio's SkirtSimulation, RibbonSimulation & OutfitDynamics):
//   - Zero static outward flare at rest via bind-pose rest-side capsule separation.
//   - Coherent travelling wind wave + periodic gusts + gravity droop (no anti-gravity ballooning).
//   - Weighted vertex-centroid tip vectors so every cloth bone swings along its true mesh axis.
//   - Dynamic root-space leg/torso/arm capsule collision preventing thigh/arm clipping during motion.
//   - Pure TypeScript, zero WASM fetch dependency, synchronous from frame 0, safe in Node unit tests.
import * as THREE from 'three';
import { ImplicitRodStrand } from './human-biomechanics.ts';

export interface ClothBones {
  hips?: THREE.Object3D;
  spine?: THREE.Object3D;
  chest?: THREE.Object3D;
  neck?: THREE.Object3D;
  head?: THREE.Object3D;
  upperArmL?: THREE.Object3D;
  upperArmR?: THREE.Object3D;
  forearmL?: THREE.Object3D;
  forearmR?: THREE.Object3D;
  handL?: THREE.Object3D;
  handR?: THREE.Object3D;
  thighL?: THREE.Object3D;
  thighR?: THREE.Object3D;
  calfL?: THREE.Object3D;
  calfR?: THREE.Object3D;
  footL?: THREE.Object3D;
  footR?: THREE.Object3D;
}

export interface ClothStepInput {
  dt: number;
  time: number;
  windStrength: number;
  windYaw?: number;
  turnVelocity: number;
  forwardAirflow: number;
  spinBoost: number;
  thighLPitch: number;
  thighRPitch: number;
  armLeftSign: 1 | -1;
  walk: number;
  danceActive: boolean;
  squat: number;
  pullForce?: { x: number; y: number; z: number; anchor?: THREE.Vector3; zone?: 'hair' | 'skirt' | 'hosiery' };
}

function pullInfluence(p: THREE.Vector3, anchor?: THREE.Vector3) {
  return anchor ? Math.exp(-52 * p.distanceToSquared(anchor)) : 1;
}

interface Capsule {
  thigh?: boolean;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  r0: number; r1: number;
}

interface WindSample {
  dirX: number;
  dirZ: number;
  strength: number;
  gust: number;
}

interface XpbdLink {
  a: number;
  b: number;
  restLen: number;
  compliance: number;
  lambda: number;
}

interface SkirtNode {
  bone: THREE.Object3D;
  col: number;
  row: number;
  restLocalPos: THREE.Vector3;
  restLocalQuat: THREE.Quaternion;
  radialX: number;
  radialZ: number;
}

interface RibbonStrip {
  side: 1 | -1;
  phase: number;
  bones: THREE.Object3D[];
  restLocalQuats: THREE.Quaternion[];
  lengths: number[];
  pos: THREE.Vector3[];
  vel: THREE.Vector3[];
  guide: THREE.Vector3[];
  target: THREE.Vector3[];
  rodSolver: ImplicitRodStrand;
}

interface ChainProfile {
  stiffness: number;
  damping: number;
  breeze: number;
  maxCone: number;
  gravityDroop: number;
  phase: number;
  group: number; // 1=hairB, 2=hairS, 3=fringe, 4=eardrop, 5=skirtFS, 6=skirtB, 7=sleeveS, 8=sleeveB, 9=trim/bow
}

interface ChainNode {
  bone: THREE.Object3D;
  kind: 'hair' | 'skirt' | 'sleeve' | 'trim';
  depth: number;
  maxDepth: number;
  phase: number;
  restLocalQuat: THREE.Quaternion;
  restDirLocal: THREE.Vector3;
  tipLen: number;
  bindTipRoot: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  profile: ChainProfile;
  isBowknot: boolean;
  isFrontSkirtFlap: boolean;
  initialized: boolean;
}

const WORLD_X = new THREE.Vector3(1, 0, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const _mRootInv = new THREE.Matrix4();
const _qRoot = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qLift = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vBoneRoot = new THREE.Vector3();
const _vOrigTip = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vSample = new THREE.Vector3();

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Sample a coherent horizontal wind field with slow direction drift and travelling gusts. */
export function sampleClothWind(time: number, baseStrength: number, yawOverride?: number): WindSample {
  const s = clamp(baseStrength, 0, 2.5);
  if (s <= 0.001) {
    return { dirX: 1, dirZ: 0, strength: 0, gust: 0 };
  }
  const wave = (Math.sin(time * 0.79) + Math.sin(time * 0.43 + 1.4) + Math.sin(time * 0.19 + 3.8)) / 3;
  const gustRaw = Math.max(0, wave - 0.18) / 0.82;
  const gust = gustRaw * gustRaw * (3 - 2 * gustRaw);
  const yaw = yawOverride ?? (0.42 + 0.34 * Math.sin(time * 0.11) + 0.14 * Math.sin(time * 0.31));
  const eff = s * (0.72 + 0.28 * Math.sin(time * 1.15 + 0.4) + 0.65 * gust);
  return {
    dirX: Math.cos(yaw),
    dirZ: Math.sin(yaw),
    strength: eff,
    gust,
  };
}

export type GarmentCategory = 'skirt' | 'sash' | 'ribbon' | 'sleeve' | 'collar' | 'hair' | 'ornament' | 'rigid';

export interface GarmentClassification {
  category: GarmentCategory;
  isCloth: boolean;
  label: string;
}

/**
 * Classify any skeleton node into a real garment / hair / ornament / rigid-accessory role
 * across all 6 companion topologies so rigid bags, straps, breast/twist helpers, and
 * Raiden's crossed back panels never get simulated as loose floating fabric.
 */
export function classifyGarmentBone(name: string, _characterId = ''): GarmentClassification {
  const prefix = name.split(' ')[0];
  if (/^\+Breast|innerskirt|effect|obi|legbag|waistbag|pelvistwist/i.test(name)) {
    return { category: 'rigid', isCloth: false, label: '刚体/绑带/辅助骨' };
  }
  if (/^Hem\d+$|^HemGrid$/i.test(prefix)) {
    return { category: 'skirt', isCloth: true, label: 'XPBD 裙摆网格' };
  }
  if (/^Ribbon/i.test(prefix)) {
    return { category: 'ribbon', isCloth: true, label: '定长飘带' };
  }
  if (/^(\+HemF|\+SkirtF|\+SkirtS|\+HemB|\+SkirtB|Skirt[LR]|\+VisionPelvisF|Coat|Dress|Cape)/i.test(prefix)) {
    return { category: 'skirt', isCloth: true, label: '裙片/外套下摆' };
  }
  if (/^(Sash[LR]|Belt)/i.test(prefix)) {
    return { category: 'sash', isCloth: true, label: '腰封/垂带' };
  }
  if (/^(\+SleeveS|\+SleeveB|Sleeve)/i.test(prefix)) {
    return { category: 'sleeve', isCloth: true, label: '袖口/宽袖织物' };
  }
  if (/^(\+CollarF|\+HatB)/i.test(prefix)) {
    return { category: 'collar', isCloth: true, label: '领饰/帽檐' };
  }
  if (/^(\+HairB|\+HairF|\+HairS|\+Fringe|Fringe|Tail[LR]|Tip[LR]|Hair_Back|Hair_Side|SideLock|Ponytail|Ahoge)/i.test(prefix)) {
    return { category: 'hair', isCloth: false, label: '发束' };
  }
  if (/^(\+Eardrop|\+Pendant|\+Let[FB]|\+Bowknot|Bowknot)/i.test(prefix)) {
    return { category: 'ornament', isCloth: false, label: '坠饰/蝴蝶结' };
  }
  return { category: 'rigid', isCloth: false, label: '骨骼/非织物' };
}

function profileForBone(name: string, idx: number, characterId: string): ChainProfile | null {
  const prefix = name.split(' ')[0];
  // Handled by dedicated XPBD skirt grid or 7-joint ribbon solver, or rigid non-cloth bones.
  const cls = classifyGarmentBone(name, characterId);
  if (cls.category === 'rigid' || cls.category === 'ribbon') return null;
  if (/^Hem\d+$|^HemGrid$/i.test(prefix)) return null;

  const phase = (idx * 1.17) % (Math.PI * 2);
  const mk = (
    stiffness: number, damping: number, breeze: number,
    maxCone: number, gravityDroop: number, group: number,
  ): ChainProfile => ({ stiffness, damping, breeze, maxCone, gravityDroop, phase, group });

  // Group 1: long back hair / twintails
  if (/^(\+HairB|Tail[LR]|Tip[LR]|Hair_Back|Ponytail)/i.test(prefix)) {
    return mk(62, 8.2, 0.048, 0.62, 0.022, 1);
  }
  // Group 2: side locks / flowing mid hair
  if (/^(\+HairF|\+HairS|SideLock|Hair_Side)/i.test(prefix)) {
    return mk(100, 10.6, 0.020, 0.38, 0.014, 2);
  }
  // Group 3: bangs / collar / hat ribbons
  if (/^(\+Fringe|Fringe|\+CollarF|\+HatB|Ahoge)/i.test(prefix)) {
    return mk(150, 13.8, 0.012, 0.22, 0.005, 3);
  }
  // Group 4: dangling earrings / ornaments
  if (/^(\+Eardrop|\+Pendant|\+Let[FB])/i.test(prefix)) {
    return mk(126, 9.6, 0.018, 0.30, 0.018, 4);
  }
  // Group 5: front & side skirts / coat flaps / hanging sashes (full leg lift + tight rest drape)
  if (/^(\+HemF|\+SkirtF|\+SkirtS|Sash[LR])/i.test(prefix)) {
    return mk(78, 10.6, 0.036, 0.96, 0.028, 5);
  }
  // Group 6: rear trains / swallowtails / side skirt panels
  if (/^(\+HemB|\+SkirtB|Skirt[LR]|\+VisionPelvisF|Coat|Dress|Cape)/i.test(prefix)) {
    return mk(72, 9.8, 0.042, 0.82, 0.032, 6);
  }
  // Group 7: fitted forearm cuffs (tightly damped so cuffs hug forearms)
  if (/^(\+SleeveS)/i.test(prefix)) {
    return mk(170, 17.5, 0.008, 0.14, 0.004, 7);
  }
  // Group 8: hanging kimono / coat sleeves (Raiden's back obi tails droop gently instead of jutting straight out!)
  if (/^(\+SleeveB|Sleeve)/i.test(prefix)) {
    if (characterId.toLowerCase() === 'raiden' && /^\+SleeveB/i.test(prefix)) {
      return mk(66, 10.2, 0.022, 0.56, 0.36, 8);
    }
    return mk(84, 10.8, 0.028, 0.32, 0.028, 8);
  }
  // Group 9: bowknots (tiny inertia only, never puff wildly)
  if (/^(\+Bowknot|Bowknot)/i.test(prefix)) {
    return mk(195, 18.5, 0.005, 0.08, 0.004, 9);
  }
  return null;
}

function projectCapsule(pt: THREE.Vector3, c: Capsule, pad = 0): boolean {
  const sx = c.bx - c.ax;
  const sy = c.by - c.ay;
  const sz = c.bz - c.az;
  const lenSq = sx * sx + sy * sy + sz * sz;
  const t = lenSq > 1e-8
    ? clamp(((pt.x - c.ax) * sx + (pt.y - c.ay) * sy + (pt.z - c.az) * sz) / lenSq, 0, 1)
    : 0;
  const dx = pt.x - (c.ax + sx * t);
  const dy = pt.y - (c.ay + sy * t);
  const dz = pt.z - (c.az + sz * t);
  const r = c.r0 + (c.r1 - c.r0) * t + pad;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= r * r || d2 < 1e-12) return false;
  const d = Math.sqrt(d2);
  const push = (r - d) / d;
  pt.x += dx * push;
  pt.y += dy * push;
  pt.z += dz * push;
  return true;
}

function computeWeightedBoneTips(root: THREE.Object3D): Map<THREE.Object3D, THREE.Vector3> {
  const sums = new Map<THREE.Object3D, THREE.Vector3>();
  const masses = new Map<THREE.Object3D, number>();
  const vBind = new THREE.Vector3();
  const vLocal = new THREE.Vector3();

  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    const pos = sm.geometry.attributes.position as THREE.BufferAttribute | undefined;
    const si = sm.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const sw = sm.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;
    if (!pos || !si || !sw) return;
    const bones = sm.skeleton.bones;
    const invs = sm.skeleton.boneInverses;
    for (let vi = 0; vi < pos.count; vi++) {
      vBind.fromBufferAttribute(pos, vi);
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(vi, k);
        if (w < 0.08) continue;
        const bi = si.getComponent(vi, k);
        const b = bones[bi];
        const ibm = invs[bi];
        if (!b || !ibm) continue;
        vLocal.copy(vBind).applyMatrix4(ibm);
        let acc = sums.get(b);
        if (!acc) {
          acc = new THREE.Vector3();
          sums.set(b, acc);
          masses.set(b, 0);
        }
        acc.addScaledVector(vLocal, w);
        masses.set(b, (masses.get(b) ?? 0) + w);
      }
    }
  });

  const tips = new Map<THREE.Object3D, THREE.Vector3>();
  for (const [b, acc] of sums) {
    const m = masses.get(b) ?? 0;
    if (m > 1e-4) {
      tips.set(b, acc.divideScalar(m));
    }
  }
  return tips;
}

export class HumanClothPhysics {
  readonly root: THREE.Object3D;
  readonly bones: ClothBones;
  readonly characterId: string;

  // XPBD Skirt Grid (Keqing Hem0..Hem195)
  private skirtCols = 0;
  private skirtRows = 0;
  private skirtNodes: SkirtNode[] = [];
  private skirtPos: THREE.Vector3[] = [];
  private skirtPrev: THREE.Vector3[] = [];
  private skirtTarget: THREE.Vector3[] = [];
  private drape: THREE.Vector3[] = [];
  private skirtInvMass: number[] = [];
  private skirtClock = 0;
  private lastWaist = new THREE.Vector3();
  private skirtLinks: XpbdLink[] = [];

  // Fixed-length articulated ribbons (Keqing RibbonL/R)
  private ribbons: RibbonStrip[] = [];

  // Articulated hair / skirt / coat / sleeve chains (all 6 characters)
  private chains: ChainNode[] = [];
  private bindCapsules: Capsule[] = [];
  private legCapsules: Capsule[] = [];
  private bodyCapsules: Capsule[] = [];
  private measuredRadii = { thigh: 0.062, calf: 0.044, foot: 0.032, hips: 0.102, torso: 0.092, arm: 0.044 };
  private categoryCounts: Record<GarmentCategory, number> = {
    skirt: 0, sash: 0, ribbon: 0, sleeve: 0, collar: 0, hair: 0, ornament: 0, rigid: 0,
  };
  private skirtInitialized = false;
  private ribbonInitialized = false;

  readonly managedBones = new Set<THREE.Object3D>();
  private lastWindSample: WindSample = { dirX: 1, dirZ: 0, strength: 0, gust: 0 };

  constructor(root: THREE.Object3D, bones: ClothBones, characterId: string) {
    this.root = root;
    this.bones = bones;
    this.characterId = characterId.toLowerCase();

    root.updateMatrixWorld(true);
    _mRootInv.copy(root.matrixWorld).invert();
    this.measuredRadii = this.measureSlimBodyRadii(root, bones);
    this.bindCapsules = this.captureCapsules(true).body;

    const allObjects: THREE.Object3D[] = [];
    const byName = new Map<string, THREE.Object3D>();
    root.traverse((obj) => {
      allObjects.push(obj);
      if (obj.name && !byName.has(obj.name)) byName.set(obj.name, obj);
      if (obj.name && !(obj as THREE.Mesh).isMesh) {
        this.categoryCounts[classifyGarmentBone(obj.name, this.characterId).category]++;
      }
    });

    const coreSet = new Set(Object.values(bones).filter((b): b is THREE.Object3D => Boolean(b)));
    const tipMap = computeWeightedBoneTips(root);

    this.initSkirtGrid(allObjects);
    this.initRibbons(byName);
    this.initChains(allObjects, coreSet, tipMap);
  }

  get stats() {
    return {
      skirtNodes: this.skirtNodes.length,
      skirtLinks: this.skirtLinks.length,
      ribbons: this.ribbons.length,
      chains: this.chains.length,
    };
  }

  get garmentStats() {
    return { ...this.categoryCounts, radii: { ...this.measuredRadii } };
  }

  /**
   * Measure true slim anime body radii directly from skinned body vertices in root space,
   * excluding dress/hair/outline/effect meshes so collision capsules hug legs tightly
   * instead of inflating skirts into mid-air with nothing visibly touching them.
   */
  private measureSlimBodyRadii(root: THREE.Object3D, bones: ClothBones) {
    const out = { thigh: 0.062, calf: 0.044, foot: 0.032, hips: 0.102, torso: 0.092, arm: 0.044 };
    const samples: Record<'thigh' | 'calf' | 'hips' | 'arm', number[]> = { thigh: [], calf: [], hips: [], arm: [] };
    const thighSet = new Set([bones.thighL, bones.thighR].filter(Boolean));
    const calfSet = new Set([bones.calfL, bones.calfR].filter(Boolean));
    const hipSet = new Set([bones.hips].filter(Boolean));
    const armSet = new Set([bones.upperArmL, bones.upperArmR].filter(Boolean));
    const boneWorld = new Map<THREE.Object3D, THREE.Vector3>();
    for (const obj of [bones.thighL, bones.thighR, bones.calfL, bones.calfR, bones.footL, bones.footR, bones.hips, bones.upperArmL, bones.upperArmR, bones.forearmL, bones.forearmR]) {
      if (obj) boneWorld.set(obj, obj.getWorldPosition(new THREE.Vector3()).applyMatrix4(_mRootInv));
    }
    const segDist = (pt: THREE.Vector3, a?: THREE.Vector3, b?: THREE.Vector3): number => {
      if (!a || !b) return -1;
      const sx = b.x - a.x, sy = b.y - a.y, sz = b.z - a.z;
      const l2 = sx * sx + sy * sy + sz * sz;
      const t = l2 > 1e-8 ? clamp(((pt.x - a.x) * sx + (pt.y - a.y) * sy + (pt.z - a.z) * sz) / l2, 0.1, 0.9) : 0.5;
      return Math.hypot(pt.x - (a.x + sx * t), pt.y - (a.y + sy * t), pt.z - (a.z + sz * t));
    };
    const vPos = new THREE.Vector3();
    root.traverse((obj) => {
      const sm = obj as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh || !sm.skeleton) return;
      if (/dress|hair|eye|face|brow|effect|outline|knitmask|lifted|indoor-foot|innerskirt|lining/i.test(sm.name)) return;
      const pos = sm.geometry.attributes.position as THREE.BufferAttribute | undefined;
      const si = sm.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw = sm.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;
      if (!pos || !si || !sw) return;
      const stride = Math.max(1, Math.floor(pos.count / 900));
      for (let i = 0; i < pos.count; i += stride) {
        let best = 0;
        for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
        if (sw.getComponent(i, best) < 0.65) continue;
        const b = sm.skeleton.bones[si.getComponent(i, best)];
        if (!b) continue;
        const isThigh = thighSet.has(b);
        const isCalf = calfSet.has(b);
        const isHip = hipSet.has(b);
        const isArm = armSet.has(b);
        if (!isThigh && !isCalf && !isHip && !isArm) continue;
        sm.getVertexPosition(i, vPos).applyMatrix4(sm.matrixWorld).applyMatrix4(_mRootInv);
        let d = -1;
        const bw = (o?: THREE.Object3D) => (o ? boneWorld.get(o) : undefined);
        if (b === bones.thighL) d = segDist(vPos, bw(bones.thighL), bw(bones.calfL));
        else if (b === bones.thighR) d = segDist(vPos, bw(bones.thighR), bw(bones.calfR));
        else if (b === bones.calfL) d = segDist(vPos, bw(bones.calfL), bw(bones.footL));
        else if (b === bones.calfR) d = segDist(vPos, bw(bones.calfR), bw(bones.footR));
        else if (b === bones.upperArmL) d = segDist(vPos, bw(bones.upperArmL), bw(bones.forearmL));
        else if (b === bones.upperArmR) d = segDist(vPos, bw(bones.upperArmR), bw(bones.forearmR));
        else if (isHip && bw(bones.hips)) {
          const hp = bw(bones.hips)!;
          d = Math.hypot(vPos.x - hp.x, vPos.z - hp.z);
        }
        if (d > 0.015 && d < 0.14) {
          if (isThigh) samples.thigh.push(d);
          else if (isCalf) samples.calf.push(d);
          else if (isArm) samples.arm.push(d);
          else if (isHip) samples.hips.push(d);
        }
      }
    });
    const med = (arr: number[], fallback: number, lo: number, hi: number) => {
      if (arr.length < 12) return fallback;
      arr.sort((a, b) => a - b);
      // 62nd percentile hugs the true outer skin contour so thighs/calves don't poke through skirts
      return clamp(arr[Math.floor(arr.length * 0.62)], lo, hi);
    };
    out.thigh = med(samples.thigh, 0.068, 0.056, 0.080);
    out.calf = med(samples.calf, 0.048, 0.036, 0.058);
    out.foot = clamp(out.calf * 0.74, 0.026, 0.042);
    out.hips = med(samples.hips, 0.106, 0.092, 0.118);
    out.torso = clamp(out.hips * 0.90, 0.084, 0.106);
    out.arm = med(samples.arm, 0.046, 0.036, 0.054);
    return out;
  }

  get windSample(): WindSample {
    return this.lastWindSample;
  }

  private initSkirtGrid(allObjects: THREE.Object3D[]): void {
    const hemList: Array<{ idx: number; bone: THREE.Object3D }> = [];
    for (const obj of allObjects) {
      const m = /^Hem(\d+)$/.exec(obj.name);
      if (m) hemList.push({ idx: parseInt(m[1], 10), bone: obj });
    }
    if (hemList.length < 16) return;
    hemList.sort((a, b) => a.idx - b.idx);

    const total = hemList.length;
    if (total === 196) {
      this.skirtCols = 28;
      this.skirtRows = 7;
    } else if (total % 28 === 0 && total <= 256) {
      this.skirtCols = 28;
      this.skirtRows = total / 28;
    } else if (total % 16 === 0 && total <= 256) {
      this.skirtCols = 16;
      this.skirtRows = total / 16;
    } else if (total % 12 === 0 && total <= 256) {
      this.skirtCols = 12;
      this.skirtRows = total / 12;
    } else {
      this.skirtCols = Math.min(28, Math.max(8, Math.round(Math.sqrt(total))));
      this.skirtRows = Math.floor(total / this.skirtCols);
    }

    const cols = this.skirtCols;
    const rows = this.skirtRows;
    const count = cols * rows;
    if (count < 16 || rows < 2) return;

    const restPts: THREE.Vector3[] = [];
    for (let k = 0; k < count; k++) {
      const bone = hemList[k].bone;
      this.managedBones.add(bone);
      const p = bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(_mRootInv);
      restPts.push(p);
      const rad = Math.hypot(p.x, p.z - 0.026) || 1;
      this.skirtNodes.push({
        bone,
        col: k % cols,
        row: Math.floor(k / cols),
        restLocalPos: bone.position.clone(),
        restLocalQuat: bone.quaternion.clone(),
        radialX: p.x / rad,
        radialZ: (p.z - 0.026) / rad,
      });
      this.skirtPos.push(p.clone());
      this.skirtPrev.push(p.clone());
      this.skirtTarget.push(p.clone());
      this.drape.push(p.clone());
      this.skirtInvMass.push(k < cols ? 0 : 1);
    }

    const connect = (a: number, b: number, compliance: number) => {
      const d = restPts[a].distanceTo(restPts[b]);
      if (d < 1e-5) return;
      this.skirtLinks.push({ a, b, restLen: d, compliance, lambda: 0 });
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const nextC = r * cols + ((c + 1) % cols);
        // Horizontal wrap-around pleat ring
        connect(i, nextC, 0.000039);
        if (r + 1 < rows) {
          const below = (r + 1) * cols + c;
          const diagR = (r + 1) * cols + ((c + 1) % cols);
          // Structural vertical drape + shear stability
          connect(i, below, 0.000009);
          connect(i, diagR, 0.00036);
          connect(nextC, below, 0.00036);
        }
        // Skip-1 circumferential bending keeps crisp pleats in strong wind
        connect(i, r * cols + ((c + 2) % cols), 0.0032);
        if (r + 2 < rows) {
          connect(i, (r + 2) * cols + c, 0.0026);
        }
      }
    }
  }

  private initRibbons(byName: Map<string, THREE.Object3D>): void {
    const names = (side: 'L' | 'R') => [
      `Ribbon${side}`, `Ribbon1${side}`, `Ribbon2${side}`, `Ribbon3${side}`,
      `Ribbon4${side}`, `Ribbon5${side}`, `RibbonTip${side}`,
    ];
    for (const side of ['L', 'R'] as const) {
      const bones = names(side).map((n) => byName.get(n)).filter((b): b is THREE.Object3D => Boolean(b));
      if (bones.length < 3) continue;
      const pos = bones.map((b) => b.getWorldPosition(new THREE.Vector3()).applyMatrix4(_mRootInv));
      const lengths = [0];
      for (let i = 1; i < pos.length; i++) {
        lengths.push(Math.max(0.012, pos[i].distanceTo(pos[i - 1])));
      }
      for (const b of bones) this.managedBones.add(b);
      this.ribbons.push({
        side: side === 'L' ? 1 : -1,
        phase: side === 'L' ? 0.45 : 2.2,
        bones,
        restLocalQuats: bones.map((b) => b.quaternion.clone()),
        lengths,
        pos: pos.map((p) => p.clone()),
        vel: pos.map(() => new THREE.Vector3()),
        guide: pos.map((p) => p.clone()),
        target: pos.map((p) => p.clone()),
        rodSolver: new ImplicitRodStrand(bones.length),
      });
    }
  }

  private initChains(
    allObjects: THREE.Object3D[],
    coreSet: Set<THREE.Object3D>,
    tipMap: Map<THREE.Object3D, THREE.Vector3>,
  ): void {
    const candidates: Array<{ bone: THREE.Object3D; profile: ChainProfile; depth: number }> = [];
    const matchedBones = new Set<THREE.Object3D>();
    for (let i = 0; i < allObjects.length; i++) {
      const obj = allObjects[i];
      if (!obj.name || (obj as THREE.Mesh).isMesh) continue;
      if (coreSet.has(obj) || this.managedBones.has(obj)) continue;
      const profile = profileForBone(obj.name, i, this.characterId);
      if (!profile) continue;
      matchedBones.add(obj);
      candidates.push({ bone: obj, profile, depth: 0 });
    }

    // Compute real hierarchy depth inside each secondary chain and sort parent -> child
    const depthByBone = new Map<THREE.Object3D, number>();
    for (const c of candidates) {
      let d = 0;
      let cur = c.bone.parent;
      while (cur && matchedBones.has(cur)) {
        d++;
        cur = cur.parent;
      }
      c.depth = d;
      depthByBone.set(c.bone, d);
    }
    candidates.sort((a, b) => a.depth - b.depth);

    // Compute max chain depth per root branch for smooth quadratic whip along each tail/skirt
    const rootOf = (b: THREE.Object3D): THREE.Object3D => {
      let cur = b;
      while (cur.parent && matchedBones.has(cur.parent)) cur = cur.parent;
      return cur;
    };
    const maxDepthByRoot = new Map<THREE.Object3D, number>();
    for (const c of candidates) {
      const r = rootOf(c.bone);
      maxDepthByRoot.set(r, Math.max(maxDepthByRoot.get(r) ?? 0, c.depth));
    }

    for (let i = 0; i < candidates.length; i++) {
      const { bone, profile, depth } = candidates[i];
      const maxDepth = Math.max(1, maxDepthByRoot.get(rootOf(bone)) ?? 1);
      const childInChain = bone.children.find((ch) => matchedBones.has(ch) || ch.position.lengthSq() > 1e-5);
      let tipLocal = new THREE.Vector3(0, -0.08, 0);
      const weighted = tipMap.get(bone);
      if (childInChain && childInChain.position.length() > 0.015) {
        tipLocal = childInChain.position.clone();
      } else if (weighted && weighted.length() > 0.015) {
        tipLocal = weighted.clone();
      } else {
        // Fallback: world-down expressed in bone-local space
        bone.getWorldQuaternion(_qParent).invert();
        tipLocal.copy(DOWN).multiplyScalar(0.085).applyQuaternion(_qParent);
      }

      const tipLen = clamp(tipLocal.length(), 0.035, 0.24);
      const restDirLocal = tipLocal.clone().normalize();
      const bindTipRoot = restDirLocal.clone().multiplyScalar(tipLen);
      bone.localToWorld(bindTipRoot).applyMatrix4(_mRootInv);

      const kind: ChainNode['kind'] =
        profile.group <= 3 ? 'hair'
          : profile.group === 5 || profile.group === 6 ? 'skirt'
            : profile.group === 7 || profile.group === 8 ? 'sleeve'
              : 'trim';
      const isBowknot = /bowknot/i.test(bone.name);
      const isFrontSkirtFlap =
        !isBowknot &&
        profile.group === 5 &&
        depth === 0 &&
        (bindTipRoot.z > 0.015 || /^(?:\+(?:Hem|Skirt)F|Skirt[LR]$)/i.test(bone.name));

      this.managedBones.add(bone);
      this.chains.push({
        bone,
        kind,
        depth,
        maxDepth,
        phase: profile.phase + depth * 0.42,
        restLocalQuat: bone.quaternion.clone(),
        restDirLocal,
        tipLen,
        bindTipRoot,
        pos: bindTipRoot.clone(),
        vel: new THREE.Vector3(),
        profile,
        isBowknot,
        isFrontSkirtFlap,
        initialized: false,
      });
    }
  }

  private captureCapsules(skipUpdate = false): { legs: Capsule[]; body: Capsule[] } {
    if (!skipUpdate) this.root.updateMatrixWorld(true);
    _mRootInv.copy(this.root.matrixWorld).invert();
    const toRoot = (o: THREE.Object3D | undefined, out: THREE.Vector3): boolean => {
      if (!o) return false;
      o.getWorldPosition(out).applyMatrix4(_mRootInv);
      return true;
    };
    const b = this.bones;
    const legs: Capsule[] = [];
    const body: Capsule[] = [];
    const mr = this.measuredRadii;

    if (toRoot(b.thighL, _vA) && toRoot(b.calfL, _vB)) {
      legs.push({ thigh:true, ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: mr.thigh, r1: mr.calf });
      if (toRoot(b.footL, _vC)) {
        legs.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: mr.calf, r1: mr.foot });
      }
    }
    if (toRoot(b.thighR, _vA) && toRoot(b.calfR, _vB)) {
      legs.push({ thigh:true, ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: mr.thigh, r1: mr.calf });
      if (toRoot(b.footR, _vC)) {
        legs.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: mr.calf, r1: mr.foot });
      }
    }
    for (const c of legs) body.push(c);

    if (toRoot(b.hips, _vA)) {
      body.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vA.x, by: _vA.y + 0.24, bz: _vA.z, r0: mr.hips, r1: mr.torso });
    }
    if (toRoot(b.chest ?? b.spine, _vA) && toRoot(b.head, _vB)) {
      body.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: mr.torso, r1: mr.torso * 0.85 });
      body.push({ ax: _vB.x, ay: _vB.y + 0.05, az: _vB.z, bx: _vB.x, by: _vB.y + 0.14, bz: _vB.z, r0: 0.092, r1: 0.082 });
    }
    if (toRoot(b.upperArmL, _vA) && toRoot(b.forearmL, _vB)) {
      body.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: mr.arm, r1: mr.arm * 0.82 });
    }
    if (toRoot(b.upperArmR, _vA) && toRoot(b.forearmR, _vB)) {
      body.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: mr.arm, r1: mr.arm * 0.82 });
    }
    return { legs, body };
  }

  /** Reset secondary bones to authored rest pose prior to stepping. */
  resetSecondaryBones(): void {
    for (const sn of this.skirtNodes) {
      sn.bone.position.copy(sn.restLocalPos);
      sn.bone.quaternion.copy(sn.restLocalQuat);
    }
    for (const strip of this.ribbons) {
      for (let i = 0; i < strip.bones.length; i++) {
        strip.bones[i].quaternion.copy(strip.restLocalQuats[i]);
      }
    }
    for (const ch of this.chains) {
      ch.bone.quaternion.copy(ch.restLocalQuat);
    }
  }

  /** Clear simulation velocities and re-seed positions on next step (used when reusing a cached bundle). */
  reset(): void {
    this.resetSecondaryBones();
    this.skirtInitialized = false;
    this.ribbonInitialized = false;
    for (const strip of this.ribbons) {
      for (const v of strip.vel) v.set(0, 0, 0);
    }
    for (const ch of this.chains) {
      ch.initialized = false;
      ch.vel.set(0, 0, 0);
    }
  }

  step(input: ClothStepInput): void {
    const dt = clamp(input.dt, 0, 0.05);
    const wind = sampleClothWind(input.time, input.windStrength, input.windYaw);
    this.lastWindSample = wind;

    this.root.updateMatrixWorld(true);
    _mRootInv.copy(this.root.matrixWorld).invert();
    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();

    const caps = this.captureCapsules(true);
    this.legCapsules = caps.legs;
    this.bodyCapsules = caps.body;

    if (this.skirtNodes.length > 0) this.stepSkirtGrid(dt, input, wind);
    if (this.ribbons.length > 0) this.stepRibbons(dt, input, wind);
    if (this.chains.length > 0) this.stepChains(dt, input, wind);
  }

  // Closest-point projection alone can push a pleat behind a fast
  // rising knee. Carry its outward half-plane with the actual thigh axis.
  private clearThigh(p: THREE.Vector3, node: SkirtNode, thigh: Capsule) {
    const dx = thigh.bx-thigh.ax, dy = thigh.by-thigh.ay, dz = thigh.bz-thigh.az;
    const horizontal = Math.hypot(dx,dz);
    if (horizontal < 1e-6) return;
    const ux = dx/horizontal, uz = dz/horizontal;
    const alignment = node.radialX*ux + node.radialZ*uz;
    if (alignment <= 0) return;
    const length = Math.hypot(dy,horizontal);
    const ny = horizontal/length, outward = -dy/length;
    const advance = smoothstep(.42,.88,ny);
    if (!advance) return;
    const x = p.x-thigh.ax, y = p.y-thigh.ay, z = p.z-thigh.az;
    const along = x*ux+z*uz;
    const t = (dy*y+horizontal*along)/(length*length);
    if (t<0 || t>1.05) return;
    const across = x*uz-z*ux;
    const radius = THREE.MathUtils.lerp(thigh.r0,thigh.r1,t) + .014;
    if (Math.abs(across)>=radius) return;
    const height = Math.sqrt(radius*radius-across*across);
    const lift = (height-y*ny-along*outward)*advance*smoothstep(0,.42,alignment);
    if (lift>0) {
      p.x += ux*outward*lift;
      p.y += ny*lift;
      p.z += uz*outward*lift;
    }
  }

  private stepSkirtGrid(dt: number, input: ClothStepInput, wind: WindSample): void {
    const cols = this.skirtCols;
    const rows = this.skirtRows;
    const n = this.skirtNodes.length;
    const pull = input.pullForce;

    // 1. Update waist-tracked animated targets with travelling wind wave (SkirtSimulation.cs::UpdateWind)
    for (let i = 0; i < n; i++) {
      const sn = this.skirtNodes[i];
      sn.bone.getWorldPosition(_vA).applyMatrix4(_mRootInv);
      if (sn.row > 0) {
        const hFrac = sn.row / Math.max(1, rows - 1);
        // Cubic waist attenuation keeps row 1 (upper hip yoke) 100% locked to Keqing's waist
        // with zero sideways shear/dislocation under wind while letting the lower hem flow freely!
        const h2 = hFrac * hFrac * Math.pow(hFrac, 0.7);
        const along = sn.radialX * wind.dirX + sn.radialZ * wind.dirZ;
        const leeward = clamp(0.5 + 0.5 * along, 0, 1);
        const waveT = input.time - 0.18 * (along + 1);
        const ripple = Math.sin(6.2 * waveT + sn.col * ((4 * Math.PI) / cols));
        const f = wind.strength * (1 + 0.22 * ripple) * h2;
        const flareScale = smoothstep(0.32, 0.95, wind.strength);
        let dx = (wind.dirX * 0.046 + sn.radialX * 0.022 * leeward * flareScale) * f;
        let dz = (wind.dirZ * 0.046 + sn.radialZ * 0.022 * leeward * flareScale) * f;

        // Motion airflow + spin flare
        dz -= input.forwardAirflow * 0.075 * h2;
        const spinFlare = Math.abs(input.spinBoost + input.turnVelocity * 0.28) * 0.014 * h2;
        dx += sn.radialX * spinFlare;
        dz += sn.radialZ * spinFlare;

        // Only lift skirt hem when wind is genuinely strong (>0.48) or spinning fast — ZERO floating at rest!
        const dy = Math.max(0, wind.strength - 0.48) * (0.026 * leeward + 0.008 * Math.max(0, ripple)) * h2;
        _vA.x += dx;
        _vA.y += dy;
        _vA.z += dz;

        if (pull && pull.zone === 'skirt') {
          const grip = hFrac * pullInfluence(_vA,pull.anchor);
          _vA.x += pull.x * 0.55 * grip;
          _vA.y += pull.y * 0.42 * grip;
          _vA.z += pull.z * 0.45 * grip;
        }
      }
      this.skirtTarget[i].copy(_vA);
      if (!this.skirtInitialized) {
        this.skirtPos[i].copy(_vA);
        this.skirtPrev[i].copy(_vA);
      }
    }
    // Transport the simulation frame with the waist during crouches.
    // Moving both history samples preserves the relative cloth velocity.
    if (this.skirtInitialized) {
      _vA.subVectors(this.skirtTarget[0],this.lastWaist);
      for (let i=cols;i<n;i++) {
        this.skirtPos[i].add(_vA);
        this.skirtPrev[i].add(_vA);
      }
    }
    this.lastWaist.copy(this.skirtTarget[0]);
    this.skirtInitialized = true;

    // SkirtSimulation.Solve uses a fixed clock. Verlet history stores
    // displacement per tick, so changing the tick injects spurious energy.
    const h = 1 / 60;
    this.skirtClock = Math.min(this.skirtClock + dt, 5 * h);
    const hipCap = this.bones.hips ? this.bodyCapsules[this.legCapsules.length] : undefined;
    const thighs = this.legCapsules.filter(c=>c.thigh);
    const contact = (p: THREE.Vector3, i: number) => {
      const row = this.skirtNodes[i].row;
      // Row 1 is the authored hip yoke right below the waist seam: keep it centered on waist (no lateral hipCap kick)
      if (hipCap && row >= 2) projectCapsule(p, hipCap, 0.004);
      for (const c of thighs) this.clearThigh(p, this.skirtNodes[i], c);
      const legPad = row >= 2 ? 0.010 : 0.003;
      for (const c of this.legCapsules) projectCapsule(p, c, legPad);
      p.y = Math.max(p.y, 0.02);
    };
    while (this.skirtClock + 1e-10 >= h) {
      this.skirtClock -= h;
      const damp = .909;
      for (let i = 0; i < n; i++) {
        if (this.skirtInvMass[i] === 0) {
          this.skirtPos[i].copy(this.skirtTarget[i]);
          this.skirtPrev[i].copy(this.skirtPos[i]);
          continue;
        }
        const p = this.skirtPos[i];
        const prev = this.skirtPrev[i];
        const vx = clamp((p.x - prev.x) * damp, -0.8, 0.8);
        const vy = clamp((p.y - prev.y) * damp, -0.8, 0.8);
        const vz = clamp((p.z - prev.z) * damp, -0.8, 0.8);
        prev.copy(p);
        const t = this.skirtTarget[i];
        const row = this.skirtNodes[i].row;
        const hem = row / (rows - 1);
        const baseK = pull?.zone === 'skirt' ? 148 : 54;
        // Firm waist/yoke spring on row 1 prevents any Keqing waist shear/offset
        const guideK = row === 1 ? baseK * 3.6 : baseK * THREE.MathUtils.lerp(1.35, 0.72, hem);
        const grav = row === 1 ? 0.25 : 1.65 + 1.45 * hem;
        p.x += vx + (t.x - p.x) * guideK * h * h;
        p.y += vy + ((t.y - p.y) * guideK - grav) * h * h;
        p.z += vz + (t.z - p.z) * guideK * h * h;
      }

      for (const link of this.skirtLinks) link.lambda = 0;
      for (let iter = 0; iter < 5; iter++) {
        for (const link of this.skirtLinks) {
          const wa = this.skirtInvMass[link.a];
          const wb = this.skirtInvMass[link.b];
          const wSum = wa + wb;
          if (wSum <= 0) continue;
          const pa = this.skirtPos[link.a];
          const pb = this.skirtPos[link.b];
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const dz = pb.z - pa.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-6) continue;
          const c = dist - link.restLen;
          const alpha = link.compliance / (h * h);
          const dl = (-c - alpha * link.lambda) / (wSum + alpha);
          link.lambda += dl;
          const inv = dl / dist;
          if (wa > 0) {
            pa.x -= dx * inv * wa;
            pa.y -= dy * inv * wa;
            pa.z -= dz * inv * wa;
          }
          if (wb > 0) {
            pb.x += dx * inv * wb;
            pb.y += dy * inv * wb;
            pb.z += dz * inv * wb;
          }
        }
        // Alternate distance and contact constraints so tightening a
        // neighboring link cannot drag the hem back through an advancing leg.
        if (iter % 2 === 0) {
          for (let i = cols; i < n; i++) contact(this.skirtPos[i], i);
        }
      }
    }

    // Smooth displacement across adjacent pleats, then recheck clearance.
    // Keep the filtered render surface separate from Verlet history.
    for (let i = 0; i < n; i++) {
      const sn = this.skirtNodes[i];
      const p = this.drape[i].copy(this.skirtPos[i]);
      if (i < cols) { p.copy(this.skirtTarget[i]); continue; }
      const left = i + (sn.col === 0 ? cols-1 : -1);
      const right = i + (sn.col === cols-1 ? 1-cols : 1);
      _vA.subVectors(this.skirtPos[left],this.skirtTarget[left]);
      _vB.subVectors(this.skirtPos[right],this.skirtTarget[right]);
      p.lerp(_vA.add(_vB).multiplyScalar(.5).add(this.skirtTarget[i]),.24);
      contact(p,i);
      if (!sn.bone.parent) continue;
      _vA.copy(p);
      this.root.localToWorld(_vA);
      sn.bone.parent.worldToLocal(_vA);
      sn.bone.position.copy(_vA);
    }
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const above = i - cols, below = r+1<rows ? i+cols : i;
        const sn = this.skirtNodes[i];
        if (!sn.bone.parent) continue;
        _vB.subVectors(this.skirtTarget[below], this.skirtTarget[above]);
        _vC.subVectors(this.drape[below], this.drape[above]);
        if (_vB.lengthSq() > 1e-7 && _vC.lengthSq() > 1e-7) {
          _vB.normalize();
          _vC.normalize();
          _qDelta.setFromUnitVectors(_vB, _vC);
          const ang = 2 * Math.acos(clamp(Math.abs(_qDelta.w), 0, 1));
          if (ang > 0.95) _qDelta.slerp(_qId, 1 - 0.95 / ang);
          sn.bone.parent.getWorldQuaternion(_qParent).premultiply(_qRootInv);
          _qLocalDelta.copy(_qParent).invert().multiply(_qDelta).multiply(_qParent);
          sn.bone.quaternion.copy(sn.restLocalQuat).premultiply(_qLocalDelta).normalize();
        }
      }
    }
  }

  private stepRibbons(dt: number, input: ClothStepInput, wind: WindSample): void {
    const substeps = dt > 0 ? 4 : 0;
    const h = dt / 4;
    const pull = input.pullForce;

    for (const strip of this.ribbons) {
      const m = strip.bones.length;
      strip.bones[0].updateMatrixWorld(true);
      for (let i = 0; i < m; i++) {
        strip.bones[i].getWorldPosition(strip.guide[i]).applyMatrix4(_mRootInv);
      }
      strip.target[0].copy(strip.guide[0]);
      for (let i = 1; i < m; i++) {
        _vA.subVectors(strip.guide[i], strip.guide[i - 1]);
        const len = Math.max(0.012, _vA.length());
        strip.lengths[i] = len;
        _vA.divideScalar(len);
        const along = i / (m - 1);
        const droop = along * along * 0.25;
        _vA.lerp(DOWN, droop).normalize();
        strip.target[i].copy(strip.target[i - 1]).addScaledVector(_vA, len);
      }
      if (!this.ribbonInitialized) {
        for (let i = 0; i < m; i++) {
          strip.pos[i].copy(strip.target[i]);
          strip.vel[i].set(0, 0, 0);
        }
      }

      for (let s = 0; s < substeps; s++) {
        const sampleTime = input.time + h * (s + 1);
        strip.pos[0].copy(strip.target[0]);
        strip.vel[0].set(0, 0, 0);

        for (let i = 1; i < m; i++) {
          const along = i / (m - 1);
          const p = strip.pos[i];
          const old = _vD.copy(p);
          const stiffness = THREE.MathUtils.lerp(72, 24, along);
          const spatialPhase = p.x * wind.dirX + p.z * wind.dirZ;
          const gustWave =
            0.62 +
            0.38 * Math.sin(sampleTime * 3.1 - i * 0.55 - spatialPhase * 5.0 + strip.phase) +
            0.18 * Math.sin(sampleTime * 7.2 - i * 0.95 + strip.phase);
          const wMag = wind.strength * along * (0.95 * gustWave);
          const windX = wind.dirX * wMag * 1.15 - input.turnVelocity * 0.10 * along;
          const windZ = wind.dirZ * wMag * 1.15 - input.forwardAirflow * 0.95 * along;
          const liftY = Math.max(0, wind.strength - 0.55) * 0.22 * along * gustWave;

          _vA.subVectors(strip.target[i], p).multiplyScalar(stiffness);
          _vA.x += windX;
          _vA.y += liftY - Math.max(0.32, 0.96 - liftY);
          _vA.z += windZ;

          if (pull && (pull.zone === 'skirt' || pull.zone === 'hair')) {
            const grip = along * pullInfluence(p,pull.anchor);
            _vA.x += pull.x * 16 * grip;
            _vA.y += pull.y * 12 * grip;
            _vA.z += pull.z * 12 * grip;
          }

          const decay = Math.exp(-THREE.MathUtils.lerp(7.2, 4.6, along) * h);
          strip.vel[i].addScaledVector(_vA, h).multiplyScalar(decay);
          if (strip.vel[i].length() > 2.4) strip.vel[i].setLength(2.4);
          p.addScaledVector(strip.vel[i], h);

          // Fixed-length segment constraint + capsule projection
          const anchor = strip.pos[i - 1];
          const segLen = strip.lengths[i];
          for (let pass = 0; pass < 3; pass++) {
            for (const c of this.bodyCapsules) projectCapsule(p, c, 0.002);
            if (p.y < 0.025) p.y = 0.025;
            _vB.subVectors(p, anchor);
            if (_vB.lengthSq() < 1e-10) _vB.copy(DOWN);
            p.copy(anchor).addScaledVector(_vB.normalize(), segLen);
          }

          strip.vel[i].subVectors(p, old).divideScalar(h);
          if (strip.vel[i].length() > 2.4) strip.vel[i].setLength(2.4);
        }

        // O(m) pentadiagonal LDL^T implicit elastic beam smoothing + inextensible projection
        // (ported from human-in-motion.ai `Eo` solver for unconditionally stable silky ribbon waves)
        strip.rodSolver.solveBendingAndLengths(strip.pos, strip.target, strip.lengths, h, 0.00127);
        for (let i = 1; i < m; i++) {
          for (const c of this.bodyCapsules) projectCapsule(strip.pos[i], c, 0.002);
          if (strip.pos[i].y < 0.025) strip.pos[i].y = 0.025;
        }
      }

      // Write solved world segment orientations back to ribbon bones
      for (let i = 0; i < m - 1; i++) {
        const bone = strip.bones[i];
        const child = strip.bones[i + 1];
        bone.updateMatrixWorld(false);
        child.updateMatrixWorld(false);
        const bp = bone.getWorldPosition(_vA).applyMatrix4(_mRootInv);
        const cp = child.getWorldPosition(_vB).applyMatrix4(_mRootInv);
        _vC.subVectors(cp, bp);
        _vD.subVectors(strip.pos[i + 1], bp);
        if (_vC.lengthSq() > 1e-9 && _vD.lengthSq() > 1e-9) {
          _vC.normalize();
          _vD.normalize();
          _qDelta.setFromUnitVectors(_vC, _vD);
          if (bone.parent) {
            bone.parent.getWorldQuaternion(_qParent).premultiply(_qRootInv);
            _qLocalDelta.copy(_qParent).invert().multiply(_qDelta).multiply(_qParent);
            bone.quaternion.premultiply(_qLocalDelta).normalize();
            bone.updateMatrixWorld(false);
          }
        }
      }
    }
    this.ribbonInitialized = true;
  }

  private separatePointRestSide(
    pt: THREE.Vector3,
    restTip: THREE.Vector3,
    capLimit: number,
    extraPad: number,
    enforceBlend: number,
  ): boolean {
    let hit = false;
    const count = Math.min(capLimit, this.bodyCapsules.length);
    for (let k = 0; k < count; k++) {
      const c = this.bodyCapsules[k];
      const abx = c.bx - c.ax;
      const aby = c.by - c.ay;
      const abz = c.bz - c.az;
      const ab2 = abx * abx + aby * aby + abz * abz + 1e-10;
      const t = clamp(((pt.x - c.ax) * abx + (pt.y - c.ay) * aby + (pt.z - c.az) * abz) / ab2, 0, 1);
      const dx = pt.x - (c.ax + abx * t);
      const dy = pt.y - (c.ay + aby * t);
      const dz = pt.z - (c.az + abz * t);
      const r = c.r0 + (c.r1 - c.r0) * t + extraPad;
      if (dx * dx + dy * dy + dz * dz >= r * r) continue;

      const bc = this.bindCapsules[k] ?? c;
      const babx = bc.bx - bc.ax;
      const baby = bc.by - bc.ay;
      const babz = bc.bz - bc.az;
      const bab2 = babx * babx + baby * baby + babz * babz + 1e-10;
      const bt = clamp(((restTip.x - bc.ax) * babx + (restTip.y - bc.ay) * baby + (restTip.z - bc.az) * babz) / bab2, 0, 1);
      let rx = restTip.x - (bc.ax + babx * bt);
      let ry = restTip.y - (bc.ay + baby * bt);
      let rz = restTip.z - (bc.az + babz * bt);
      const rDist = Math.hypot(rx, ry, rz);
      if (rDist > 1e-5) {
        rx /= rDist;
        ry /= rDist;
        rz /= rDist;
      } else {
        const rad = Math.hypot(restTip.x, restTip.z) + 1e-5;
        rx = restTip.x / rad;
        ry = 0;
        rz = restTip.z / rad;
      }
      // At rest (enforceBlend=0), floor <= rDist keeps close-fitting coats/skirts flush (zero puffing!).
      // When a thigh actively advances forward, smoothly raise clearance to full capsule radius.
      const restFloor = Math.min(r, Math.max(0.008, rDist));
      const floor = THREE.MathUtils.lerp(restFloor, r, enforceBlend);
      const proj = dx * rx + dy * ry + dz * rz;
      if (proj < floor) {
        const push = floor - proj;
        pt.x += rx * push;
        pt.y += ry * push;
        pt.z += rz * push;
        hit = true;
      }
    }
    return hit;
  }

  private stepChains(dt: number, input: ClothStepInput, wind: WindSample): void {
    const legCapCount = this.legCapsules.length;
    const pull = input.pullForce;
    const legMotion = Math.max(input.walk, input.danceActive ? 1 : 0);

    for (const ch of this.chains) {
      // Chains are ordered shallow->deep, and root.updateMatrixWorld(true) ran at step start,
      // so refreshing only the current bone's world matrix avoids O(depth^2) recursive traversals.
      ch.bone.updateMatrixWorld(false);
      ch.bone.getWorldPosition(_vBoneRoot).applyMatrix4(_mRootInv);
      _vOrigTip.copy(ch.restDirLocal).multiplyScalar(ch.tipLen);
      ch.bone.localToWorld(_vOrigTip).applyMatrix4(_mRootInv);

      if (!ch.initialized) {
        ch.pos.copy(_vOrigTip);
        ch.vel.set(0, 0, 0);
        ch.initialized = true;
      }

      // Smooth travelling spatial wind wave across circumference & chain depth.
      // Scale amplitude by sqrt(maxDepth) so 5-link trains (Raiden/Furina/HuangQuan/JinLiu)
      // billow in a graceful silk S-curve instead of lifting horizontally like a rigid board.
      const chainFrac = (ch.depth + 0.5) / ch.maxDepth;
      const depthBoost = (0.45 + 0.55 * chainFrac) / Math.sqrt(Math.max(1, ch.maxDepth));
      const spatialCoord = ch.bindTipRoot.x * wind.dirX + ch.bindTipRoot.z * wind.dirZ;
      const ripple =
        0.60 +
        0.40 * Math.sin(input.time * 2.95 - ch.depth * 0.58 - spatialCoord * 4.5 + ch.phase) +
        0.22 * Math.sin(input.time * 5.8 - ch.depth * 0.9 + ch.phase * 1.3);

      _vTarget.copy(_vOrigTip);
      if (!ch.isBowknot) {
        const amp = ch.profile.breeze * wind.strength * ripple * depthBoost;
        _vTarget.x += wind.dirX * amp;
        _vTarget.z += wind.dirZ * amp;
        // Gravity droop at calm air; gentle leeward lift only during strong gusts (>0.72).
        const lift = Math.max(0, wind.strength - 0.72) * amp * 0.22;
        const isRaidenObiTail = this.characterId === 'raiden' && /^\+SleeveB/i.test(ch.bone.name);
        const droopMul = isRaidenObiTail ? 0.65 : ch.tipLen;
        _vTarget.y += lift - droopMul * ch.profile.gravityDroop * (1 - clamp(wind.strength * 0.28, 0, 0.75));

        // Body motion / turning / spinning airflow trailing backward
        const turnLag = -(input.turnVelocity + input.spinBoost) * 0.012 * depthBoost;
        const fwdLag = input.forwardAirflow * 0.036 * depthBoost;
        const sideSign = ch.bindTipRoot.x >= 0 ? 1 : -1;
        _vTarget.x += turnLag + sideSign * Math.abs(input.spinBoost) * 0.014 * depthBoost;
        _vTarget.z -= fwdLag;

        // Live mouse pull on matching secondary zone (clamped so rear panels never invert through thighs)
        if (pull && ((pull.zone === 'hair' && ch.kind === 'hair') || (pull.zone === 'skirt' && ch.kind === 'skirt'))) {
          const pullGain = (ch.kind === 'skirt' ? 0.20 : 0.32) * pullInfluence(ch.pos,pull.anchor);
          _vTarget.x += clamp(pull.x, -0.04, 0.04) * pullGain * depthBoost;
          _vTarget.y += clamp(pull.y, -0.03, 0.03) * (pullGain * 0.72) * depthBoost;
          _vTarget.z += clamp(pull.z, -0.03, 0.03) * (pullGain * 0.65) * depthBoost;
        }
      }

      // Second-order spring step
      const p = ch.profile;
      ch.vel.x += ((_vTarget.x - ch.pos.x) * p.stiffness - ch.vel.x * p.damping) * dt;
      ch.vel.y += ((_vTarget.y - ch.pos.y) * p.stiffness - ch.vel.y * p.damping) * dt;
      ch.vel.z += ((_vTarget.z - ch.pos.z) * p.stiffness - ch.vel.z * p.damping) * dt;
      if (ch.vel.length() > 1.8) ch.vel.setLength(1.8);
      ch.pos.addScaledVector(ch.vel, dt);

      _vB.subVectors(_vOrigTip, _vBoneRoot);
      _vC.subVectors(ch.pos, _vBoneRoot);
      if (_vB.lengthSq() < 1e-7 || _vC.lengthSq() < 1e-7) continue;
      _vB.normalize();
      _vC.normalize();

      // Proactive thigh-lift & full-circumference clearance for front, side & back kimono/skirt panels
      // (Fixes Raiden Shogun +HemF/+SkirtS/+HemB/+SleeveB thigh & hip clipping during walk/run!)
      const isLeft = (ch.bindTipRoot.x >= 0) === (input.armLeftSign > 0);
      const ipsi = isLeft ? input.thighLPitch : input.thighRPitch;
      const contra = isLeft ? input.thighRPitch : input.thighLPitch;
      const maxFwdLift = Math.max(0, -ipsi - 0.04, (-contra - 0.14) * 0.55);
      const maxBackKick = Math.max(0, ipsi - 0.04, (contra - 0.12) * 0.55);
      const activeMotion = Math.max(legMotion, input.squat);

      let collideBlend = 0;
      if (ch.isFrontSkirtFlap) {
        collideBlend = Math.max(
          smoothstep(0.0, 0.30, maxFwdLift),
          smoothstep(0.04, 0.30, input.squat),
          activeMotion * 0.55,
        );
        if (collideBlend > 0.01 && activeMotion > 0.02) {
          const liftAngle = Math.min(1.08, maxFwdLift * 1.45 + input.squat * 0.72 + activeMotion * 0.12) * collideBlend;
          _qLift.setFromAxisAngle(WORLD_X, -liftAngle);
          _vD.copy(_vB).applyQuaternion(_qLift).normalize();
          _vC.lerp(_vD, 0.90 * collideBlend).normalize();
        }
      } else if (p.group === 5 || p.group === 6) {
        // Side skirts (+SkirtS) and back kimono trains (+HemB/+SkirtB) actively clear back-kicking legs
        collideBlend = Math.max(
          smoothstep(0.0, 0.28, maxBackKick),
          smoothstep(0.04, 0.32, maxFwdLift) * 0.65,
          activeMotion * 0.65,
        );
        if (p.group === 6 && maxBackKick > 0.03 && activeMotion > 0.02) {
          // Gently push rear kimono hem backward (+X rotation tilts hanging panel away from back-kicking calf)
          const backPush = Math.min(0.68, maxBackKick * 0.95 + activeMotion * 0.10) * collideBlend;
          _qLift.setFromAxisAngle(WORLD_X, backPush);
          _vD.copy(_vB).applyQuaternion(_qLift).normalize();
          _vC.lerp(_vD, 0.72 * collideBlend).normalize();
        }
      } else if (p.group === 7 || p.group === 8 || p.group === 1) {
        // Hanging kimono sleeves (+SleeveB/+SleeveS) and long hair braids (+HairB) clear hips/torso/arms
        collideBlend = Math.max(0.45, activeMotion * 0.88);
      }

      // Rest-side capsule separation (skirt/coat vs legs+hips; hanging sleeves & long hair vs full body)
      if (!ch.isBowknot && (p.group === 5 || p.group === 6 || p.group === 7 || p.group === 8 || p.group === 1)) {
        // Include hips capsule (legCapCount + 1) for skirts so kimono hems never clip pelvis/upper thigh
        const capLimit = (p.group === 5 || p.group === 6)
          ? Math.min(this.bodyCapsules.length, legCapCount + 1)
          : this.bodyCapsules.length;
        const pad = ch.isFrontSkirtFlap
          ? 0.018 * collideBlend + 0.004
          : (p.group === 5 || p.group === 6)
            ? 0.016 * collideBlend + 0.003
            : 0.012 * collideBlend + 0.002;
        const fracs = (p.group === 5 || p.group === 6) && collideBlend > 0.10
          ? [0.45, 0.80, 1.12]
          : [0.65, 1.0];
        for (let pass = 0; pass < 3; pass++) {
          let changed = false;
          for (const frac of fracs) {
            _vSample.copy(_vBoneRoot).addScaledVector(_vC, ch.tipLen * frac);
            if (this.separatePointRestSide(_vSample, ch.bindTipRoot, capLimit, pad, collideBlend)) {
              const deflected = _vSample.sub(_vBoneRoot);
              if (deflected.lengthSq() > 1e-7) {
                _vC.copy(deflected.normalize());
                changed = true;
              }
            }
          }
          if (!changed) break;
        }
      }

      // Clamp to per-group cone cap while granting extra deflection headroom when clearing moving legs
      const baseCone =
        (p.group === 5 || p.group === 6) && !ch.isFrontSkirtFlap
          ? Math.min(p.maxCone, 0.60 / Math.pow(Math.max(1, ch.maxDepth), 0.45))
          : ch.isFrontSkirtFlap && collideBlend < 0.05
            ? Math.min(p.maxCone, 0.45)
            : p.maxCone;
      const chainConeCap = Math.min(1.15, Math.max(baseCone, collideBlend * (ch.isFrontSkirtFlap ? 1.05 : 0.72)));
      _qDelta.setFromUnitVectors(_vB, _vC);
      const ang = 2 * Math.acos(clamp(Math.abs(_qDelta.w), 0, 1));
      if (ang > chainConeCap) _qDelta.slerp(_qId, 1 - chainConeCap / ang);
      if (ch.bone.parent) {
        ch.bone.parent.getWorldQuaternion(_qParent).premultiply(_qRootInv);
        _qLocalDelta.copy(_qParent).invert().multiply(_qDelta).multiply(_qParent);
        ch.bone.quaternion.premultiply(_qLocalDelta).normalize();
        ch.bone.updateMatrixWorld(false);
      }
      // Keep position state coupled to the cone-clamped bone orientation so spring never winds up
      _vC.copy(_vB).applyQuaternion(_qDelta);
      ch.pos.copy(_vBoneRoot).addScaledVector(_vC, ch.tipLen);
    }
  }
}
