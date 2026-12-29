import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ChainParamSpec } from '../physics/wasm-bridge.ts';

export type HumanoidBoneSlot =
  | 'hips'
  | 'spine'
  | 'chest'
  | 'upperChest'
  | 'neck'
  | 'head'
  | 'leftShoulder'
  | 'leftUpperArm'
  | 'leftLowerArm'
  | 'leftHand'
  | 'rightShoulder'
  | 'rightUpperArm'
  | 'rightLowerArm'
  | 'rightHand'
  | 'leftUpperLeg'
  | 'leftLowerLeg'
  | 'leftFoot'
  | 'leftToes'
  | 'rightUpperLeg'
  | 'rightLowerLeg'
  | 'rightFoot'
  | 'rightToes';

export const ALL_HUMANOID_SLOTS: readonly HumanoidBoneSlot[] = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
];

export interface DynamicBoneBinding {
  bone: THREE.Object3D;
  restLocalPos: THREE.Vector3;
  restLocalQuat: THREE.Quaternion;
  restDirLocal: THREE.Vector3;
  tipLen: number;
  param: ChainParamSpec;
}

export interface SkirtNodeBinding {
  bone: THREE.Object3D;
  col: number;
  row: number;
  restRootPos: THREE.Vector3;
  restLocalPos: THREE.Vector3;
  restLocalQuat: THREE.Quaternion;
}

export interface StandardHumanoidRig {
  root: THREE.Object3D;
  bones: Partial<Record<HumanoidBoneSlot, THREE.Object3D>>;
  /** Clean symmetrical bind-pose local transforms (zero limping/cross-leg skew during dances) */
  bindLocalPos: Map<THREE.Object3D, THREE.Vector3>;
  bindLocalQuat: Map<THREE.Object3D, THREE.Quaternion>;
  /** Original showcase rest transforms */
  showcaseLocalPos: Map<THREE.Object3D, THREE.Vector3>;
  showcaseLocalQuat: Map<THREE.Object3D, THREE.Quaternion>;
  /** Bind-pose parent-world-to-root rotation for exact canonical-space delta application */
  bindParentRootQuat: Map<HumanoidBoneSlot, THREE.Quaternion>;
  /** Bind-pose bone world-to-root rotation */
  bindWorldRootQuat: Map<HumanoidBoneSlot, THREE.Quaternion>;
  /** Character height & leg metrics in root space */
  hipHeight: number;
  footRestY: number;
  /** Hem grid skirt bones (e.g. Keqing Hem0..N) */
  skirtCols: number;
  skirtRows: number;
  skirtNodes: SkirtNodeBinding[];
  /** Secondary spring-chain dynamic bones (hair/sleeves/ribbons/bows/tassels) */
  dynamicBones: DynamicBoneBinding[];
  /** Face / eye morph meshes */
  morphMeshes: THREE.Mesh[];
  /** Reset all mapped bones to clean symmetrical bind pose (for dance / locomotion) */
  resetToBindPose(): void;
  /** Reset all mapped bones to original showcase pose */
  resetToShowcasePose(): void;
  /** Apply a rotation delta expressed in Character Root space (+X right, +Y up, +Z front) to a canonical bone */
  applyCanonicalDelta(slot: HumanoidBoneSlot, rootDeltaQuat: THREE.Quaternion, weight?: number): void;
  /** Set a morph target weight across all facial meshes matching name regex */
  setMorphWeight(pattern: RegExp, weight: number): void;
  resetMorphs(): void;
}

const BONE_PATTERNS: Record<HumanoidBoneSlot, RegExp[]> = {
  hips: [/^Hips$/i, /Bip001[\s_]*Pelvis$/i, /^Pelvis$/i],
  spine: [/^Spine$/i, /Bip001[\s_]*Spine$/i, /^Spine1$/i],
  chest: [/^Chest$/i, /Bip001[\s_]*Spine1$/i, /^Spine2$/i],
  upperChest: [/^UpperChest$/i, /Bip001[\s_]*Spine2$/i],
  neck: [/^Neck$/i, /Bip001[\s_]*Neck$/i],
  head: [/^Head$/i, /Bip001[\s_]*Head$/i],
  leftShoulder: [/^ClavicleL$/i, /Bip001[\s_]*L[\s_]*Clavicle$/i],
  leftUpperArm: [/^ArmL$/i, /Bip001[\s_]*L[\s_]*UpperArm$/i, /^UpperArmL$/i],
  leftLowerArm: [/^ElbowL$/i, /Bip001[\s_]*L[\s_]*Forearm$/i, /^ForearmL$/i],
  leftHand: [/^HandL$/i, /Bip001[\s_]*L[\s_]*Hand$/i],
  rightShoulder: [/^ClavicleR$/i, /Bip001[\s_]*R[\s_]*Clavicle$/i],
  rightUpperArm: [/^ArmR$/i, /Bip001[\s_]*R[\s_]*UpperArm$/i, /^UpperArmR$/i],
  rightLowerArm: [/^ElbowR$/i, /Bip001[\s_]*R[\s_]*Forearm$/i, /^ForearmR$/i],
  rightHand: [/^HandR$/i, /Bip001[\s_]*R[\s_]*Hand$/i],
  leftUpperLeg: [/^ThighL$/i, /Bip001[\s_]*L[\s_]*Thigh$/i],
  leftLowerLeg: [/^KneeL$/i, /Bip001[\s_]*L[\s_]*Calf$/i, /^CalfL$/i],
  leftFoot: [/^FootL$/i, /Bip001[\s_]*L[\s_]*Foot$/i],
  leftToes: [/^ToeL$/i, /^ToesL$/i, /Bip001[\s_]*L[\s_]*Toe0$/i],
  rightUpperLeg: [/^ThighR$/i, /Bip001[\s_]*R[\s_]*Thigh$/i],
  rightLowerLeg: [/^KneeR$/i, /Bip001[\s_]*R[\s_]*Calf$/i, /^CalfR$/i],
  rightFoot: [/^FootR$/i, /Bip001[\s_]*R[\s_]*Foot$/i],
  rightToes: [/^ToeR$/i, /^ToesR$/i, /Bip001[\s_]*R[\s_]*Toe0$/i],
};

/** Ported from OutfitDynamics.cs::ProfileFor */
function dynamicProfileFor(name: string, idx: number): ChainParamSpec | null {
  const prefix = name.split(' ')[0];
  const make = (frequency: number, damping: number, maxTravel: number, breeze: number, group: number): ChainParamSpec => ({
    frequency,
    damping,
    maxTravel,
    breeze,
    phase: (idx * 1.37) % (Math.PI * 2),
    group,
  });

  if (/^(\+HairB|Tail[LR]|Tip[LR]|Hair_Back)/i.test(prefix)) return make(11.5, 0.48, 0.28, 0.036, 1);
  if (/^(\+HairF|\+HairS|Hair_Side)/i.test(prefix)) return make(16.5, 0.52, 0.085, 0.012, 2);
  if (/^(\+Fringe)/i.test(prefix)) return make(20.0, 0.6, 0.032, 0.004, 3);
  if (/^(\+Eardrop)/i.test(prefix)) return make(21.0, 0.34, 0.055, 0.005, 4);
  if (/^(\+HemB|\+SkirtS|Skirt[LR])/i.test(prefix)) return make(12.5, 0.54, 0.26, 0.03, 5);
  if (/^(\+SkirtB|\+Bowknot)/i.test(prefix)) return make(16.0, 0.52, 0.13, 0.014, 6);
  if (/^(\+HemF)/i.test(prefix)) return make(14.5, 0.56, 0.11, 0.01, 7);
  if (/^(\+SleeveB|Sleeve)/i.test(prefix)) return make(14.5, 0.54, 0.17, 0.018, 8);
  if (/^(\+LetF|\+LetB|\+Pendant|Ribbon)/i.test(prefix)) return make(19.0, 0.4, 0.065, 0.009, 9);
  if (/^(\+Breast)/i.test(prefix)) return make(18.0, 0.45, 0.025, 0.002, 10);
  return null;
}

const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qRoot = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

export function buildStandardHumanoidRig(root: THREE.Object3D, gltf: GLTF): StandardHumanoidRig {
  const allObjects: THREE.Object3D[] = [];
  const morphMeshes: THREE.Mesh[] = [];
  const byName = new Map<string, THREE.Object3D>();

  root.traverse((obj) => {
    allObjects.push(obj);
    if (obj.name && !byName.has(obj.name)) byName.set(obj.name, obj);
    const m = obj as THREE.Mesh;
    if (m.isMesh && m.morphTargetDictionary && m.morphTargetInfluences) {
      morphMeshes.push(m);
    }
  });

  // Match canonical humanoid slots
  const bones: Partial<Record<HumanoidBoneSlot, THREE.Object3D>> = {};
  for (const slot of ALL_HUMANOID_SLOTS) {
    for (const rx of BONE_PATTERNS[slot]) {
      const found = allObjects.find((o) => rx.test(o.name));
      if (found) {
        bones[slot] = found;
        break;
      }
    }
  }

  // Record showcase poses & reconstruct clean symmetrical bind poses from glTF extras
  const showcaseLocalPos = new Map<THREE.Object3D, THREE.Vector3>();
  const showcaseLocalQuat = new Map<THREE.Object3D, THREE.Quaternion>();
  const bindLocalPos = new Map<THREE.Object3D, THREE.Vector3>();
  const bindLocalQuat = new Map<THREE.Object3D, THREE.Quaternion>();

  const extrasMeta = gltf.asset?.extras?.lingxiCharacter as
    | { bindPoseLocals?: Record<string, { t: [number, number, number]; q: [number, number, number, number] }> }
    | undefined;
  const bindMap = extrasMeta?.bindPoseLocals ?? {};

  for (const obj of allObjects) {
    showcaseLocalPos.set(obj, obj.position.clone());
    showcaseLocalQuat.set(obj, obj.quaternion.clone());
    const bm = bindMap[obj.name];
    if (bm) {
      bindLocalPos.set(obj, new THREE.Vector3(bm.t[0], bm.t[1], bm.t[2]));
      bindLocalQuat.set(obj, new THREE.Quaternion(bm.q[0], bm.q[1], bm.q[2], bm.q[3]).normalize());
    } else {
      bindLocalPos.set(obj, obj.position.clone());
      bindLocalQuat.set(obj, obj.quaternion.clone());
    }
  }

  // Temporarily pose into clean bind pose to measure exact root-space orientation bases
  const applyPoseMap = (
    posMap: Map<THREE.Object3D, THREE.Vector3>,
    quatMap: Map<THREE.Object3D, THREE.Quaternion>,
  ) => {
    for (const [obj, p] of posMap) {
      if (obj === root) continue;
      obj.position.copy(p);
      const q = quatMap.get(obj);
      if (q) obj.quaternion.copy(q);
    }
    root.updateMatrixWorld(true);
  };

  applyPoseMap(bindLocalPos, bindLocalQuat);

  const bindParentRootQuat = new Map<HumanoidBoneSlot, THREE.Quaternion>();
  const bindWorldRootQuat = new Map<HumanoidBoneSlot, THREE.Quaternion>();
  root.getWorldQuaternion(_qRoot);
  _qRootInv.copy(_qRoot).invert();

  for (const slot of ALL_HUMANOID_SLOTS) {
    const b = bones[slot];
    if (!b) continue;
    const pq = new THREE.Quaternion();
    if (b.parent) b.parent.getWorldQuaternion(pq);
    pq.premultiply(_qRootInv);
    bindParentRootQuat.set(slot, pq);

    const wq = new THREE.Quaternion();
    b.getWorldQuaternion(wq);
    wq.premultiply(_qRootInv);
    bindWorldRootQuat.set(slot, wq);
  }

  // Measure hip height & foot rest height in root space
  let hipHeight = 0.88;
  let footRestY = 0.08;
  if (bones.hips) {
    root.worldToLocal(bones.hips.getWorldPosition(_vA));
    hipHeight = _vA.y;
  }
  if (bones.leftFoot && bones.rightFoot) {
    root.worldToLocal(bones.leftFoot.getWorldPosition(_vA));
    root.worldToLocal(bones.rightFoot.getWorldPosition(_vB));
    footRestY = 0.5 * (_vA.y + _vB.y);
  }

  // Collect Hem* skirt grid nodes (e.g. Keqing Hem0..HemN)
  const hemList: { idx: number; bone: THREE.Object3D }[] = [];
  for (const obj of allObjects) {
    const m = /^Hem(\d+)$/.exec(obj.name);
    if (m) hemList.push({ idx: parseInt(m[1], 10), bone: obj });
  }
  hemList.sort((a, b) => a.idx - b.idx);

  let skirtCols = 0;
  let skirtRows = 0;
  const skirtNodes: SkirtNodeBinding[] = [];
  if (hemList.length >= 16) {
    // Detect row/col layout by clustering Y heights (rows descend from waist to hem)
    const entries = hemList.map((h) => {
      const p = root.worldToLocal(h.bone.getWorldPosition(new THREE.Vector3()));
      return { ...h, pos: p };
    });
    // GarmentLayout in Silk & Shade uses Columns=16 or 14, Rows = N/Cols; cap to WASM limit 160
    const total = entries.length;
    if (total === 196) {
      // 14 x 14 -> downsample to 14 x 10 (140 <= 160) keeping full circumference
      skirtCols = 14;
      skirtRows = 10;
    } else if (total % 16 === 0 && total <= 160) {
      skirtCols = 16;
      skirtRows = total / 16;
    } else if (total % 12 === 0 && total <= 160) {
      skirtCols = 12;
      skirtRows = total / 12;
    } else {
      skirtCols = Math.min(16, Math.max(8, Math.round(Math.sqrt(total))));
      skirtRows = Math.min(Math.floor(160 / skirtCols), Math.floor(total / skirtCols));
    }
    const useCount = Math.min(total, skirtCols * skirtRows);
    for (let k = 0; k < useCount; k++) {
      const e = entries[k];
      skirtNodes.push({
        bone: e.bone,
        col: k % skirtCols,
        row: Math.floor(k / skirtCols),
        restRootPos: e.pos.clone(),
        restLocalPos: bindLocalPos.get(e.bone)!.clone(),
        restLocalQuat: bindLocalQuat.get(e.bone)!.clone(),
      });
    }
  }

  // Collect secondary spring-chain dynamic bones (hair, ribbons, sleeves, bows, tassels)
  const mappedCore = new Set(Object.values(bones));
  const hemSet = new Set(hemList.map((h) => h.bone));
  const dynamicBones: DynamicBoneBinding[] = [];
  for (const obj of allObjects) {
    if (obj === root || mappedCore.has(obj) || hemSet.has(obj)) continue;
    if (dynamicBones.length >= 156) break;
    const param = dynamicProfileFor(obj.name, dynamicBones.length);
    if (!param) continue;
    // Estimate tip vector from first child or default downward gravity vector
    let dir = new THREE.Vector3(0, -1, 0);
    let len = 0.09;
    const child = obj.children.find((c) => c.position.lengthSq() > 1e-6);
    if (child) {
      len = Math.min(0.22, Math.max(0.03, child.position.length()));
      dir = child.position.clone().normalize();
    }
    dynamicBones.push({
      bone: obj,
      restLocalPos: bindLocalPos.get(obj)!.clone(),
      restLocalQuat: bindLocalQuat.get(obj)!.clone(),
      restDirLocal: dir,
      tipLen: len,
      param,
    });
  }

  // Restore showcase pose initially
  applyPoseMap(showcaseLocalPos, showcaseLocalQuat);

  return {
    root,
    bones,
    bindLocalPos,
    bindLocalQuat,
    showcaseLocalPos,
    showcaseLocalQuat,
    bindParentRootQuat,
    bindWorldRootQuat,
    hipHeight,
    footRestY,
    skirtCols,
    skirtRows,
    skirtNodes,
    dynamicBones,
    morphMeshes,
    resetToBindPose() {
      applyPoseMap(bindLocalPos, bindLocalQuat);
    },
    resetToShowcasePose() {
      applyPoseMap(showcaseLocalPos, showcaseLocalQuat);
    },
    applyCanonicalDelta(slot, rootDeltaQuat, weight = 1) {
      const bone = bones[slot];
      if (!bone || !bone.parent) return;
      root.getWorldQuaternion(_qRoot);
      _qRootInv.copy(_qRoot).invert();
      bone.parent.getWorldQuaternion(_qParent);
      _qParent.premultiply(_qRootInv); // parent orientation in root space
      _qParentInv.copy(_qParent).invert();

      // Convert root-space delta rotation into parent-local frame:
      // q_local_delta = q_parent^-1 * q_root_delta * q_parent
      _qLocalDelta.copy(_qParentInv).multiply(rootDeltaQuat).multiply(_qParent);
      _qTmp.copy(_qLocalDelta).multiply(bone.quaternion).normalize();
      if (weight >= 0.999) {
        bone.quaternion.copy(_qTmp);
      } else {
        bone.quaternion.slerp(_qTmp, Math.max(0, Math.min(1, weight)));
      }
      bone.updateMatrixWorld(true);
    },
    setMorphWeight(pattern, weight) {
      const w = Math.max(0, Math.min(1, weight));
      for (const m of morphMeshes) {
        const dict = m.morphTargetDictionary!;
        const inf = m.morphTargetInfluences!;
        for (const key of Object.keys(dict)) {
          if (pattern.test(key)) inf[dict[key]] = w;
        }
      }
    },
    resetMorphs() {
      for (const m of morphMeshes) {
        m.morphTargetInfluences?.fill(0);
      }
    },
  };
}
