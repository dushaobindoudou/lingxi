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
  /** Bind-pose upper arm elevation in degrees (0=T-pose horizontal, -90=straight down) */
  bindArmElevDeg: number;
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
  /** Straighten asymmetric baked showcase legs (e.g. HuangQuan/JinLiu) into symmetrical neutral vertical stance for gaits/dances */
  alignLegsToNeutralStand(): void;
  /** Translate hips by a delta expressed in Character Root space (+X left, +Y up, +Z front), handling rotated Biped parents! */
  translateHipsInRoot(rootDelta: THREE.Vector3): void;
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

/** Ported from OutfitDynamics.cs::ProfileFor (complete 6-actor garment coverage) */
function dynamicProfileFor(name: string, idx: number, characterId = ''): ChainParamSpec | null {
  const prefix = name.split(' ')[0];
  // RibbonSimulation exclusively drives Keqing's 7-joint RibbonL/R strips (zero double-sim!)
  if (/^Ribbon/i.test(prefix)) return null;
  // BodiceMotionSystem exclusively drives +Breast L/R (zero double-sim!)
  if (/^\+Breast/i.test(prefix)) return null;
  // OutfitDynamics.cs line 157: On Raiden +SleeveB chains are crossed back panels (must stay rigid!)
  if (characterId === 'raiden' && /^\+SleeveB/i.test(prefix)) return null;

  const make = (frequency: number, damping: number, maxTravel: number, breeze: number, group: number): ChainParamSpec => ({
    frequency,
    damping,
    maxTravel,
    breeze,
    phase: (idx * 1.37) % (Math.PI * 2),
    group,
  });

  if (/^(\+HairB|Tail[LR]|Tip[LR]|Hair_Back)/i.test(prefix)) return make(12.0, 0.52, 0.24, 0.028, 1);
  if (/^(\+HairF|\+HairS|Hair_Side)/i.test(prefix)) return make(17.0, 0.54, 0.072, 0.009, 2);
  if (/^(\+Fringe|\+CollarF|\+HatB)/i.test(prefix)) return make(22.0, 0.64, 0.024, 0.003, 3);
  if (/^(\+Eardrop)/i.test(prefix)) return make(21.0, 0.36, 0.042, 0.004, 4);
  // Group 5: Front & side skirt / coat panels (allow up to 82° high-kick thigh deflection!)
  if (/^(\+HemF|\+SkirtF|\+SkirtS)/i.test(prefix)) return make(15.0, 0.58, 0.24, 0.012, 5);
  // Group 6: Rear trains, swallowtails & bows (up to 62° deflection!)
  if (/^(\+HemB|\+SkirtB|Skirt[LR]|\+Bowknot|\+VisionPelvisF)/i.test(prefix)) return make(14.5, 0.58, 0.20, 0.016, 6);
  // Group 7: Fitted forearm cuffs (+SleeveS on Furina / Raiden) — tightly damped so cuffs stay aligned with forearm!
  if (/^(\+SleeveS)/i.test(prefix)) return make(24.0, 0.76, 0.022, 0.003, 7);
  // Group 8: Long hanging kimono sleeves (+SleeveB on YaeMiko / HuangQuan / JinLiu)
  if (/^(\+SleeveB|Sleeve)/i.test(prefix)) return make(15.0, 0.58, 0.14, 0.014, 8);
  if (/^(\+LetF|\+LetB|\+Pendant)/i.test(prefix)) return make(20.0, 0.46, 0.045, 0.006, 9);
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

  // Auto-normalize anatomical left (+X) vs right (-X) slots BEFORE recording bindParentRootQuat!
  // (CRITICAL: swapping after recording bindParentRootQuat would pair left bone with right parent basis!)
  root.updateMatrixWorld(true);
  const rootInvInit = root.matrixWorld.clone().invert();
  const slotX = (s: HumanoidBoneSlot): number => {
    const b = bones[s];
    if (!b) return 0;
    return b.getWorldPosition(_vA).applyMatrix4(rootInvInit).x;
  };
  if (bones.leftUpperArm && bones.rightUpperArm && slotX('leftUpperArm') < slotX('rightUpperArm')) {
    const swapPairs: [HumanoidBoneSlot, HumanoidBoneSlot][] = [
      ['leftShoulder', 'rightShoulder'],
      ['leftUpperArm', 'rightUpperArm'],
      ['leftLowerArm', 'rightLowerArm'],
      ['leftHand', 'rightHand'],
    ];
    for (const [a, b] of swapPairs) {
      const tmp = bones[a];
      bones[a] = bones[b];
      bones[b] = tmp;
    }
  }
  if (bones.leftUpperLeg && bones.rightUpperLeg && slotX('leftUpperLeg') < slotX('rightUpperLeg')) {
    const swapLegs: [HumanoidBoneSlot, HumanoidBoneSlot][] = [
      ['leftUpperLeg', 'rightUpperLeg'],
      ['leftLowerLeg', 'rightLowerLeg'],
      ['leftFoot', 'rightFoot'],
      ['leftToes', 'rightToes'],
    ];
    for (const [a, b] of swapLegs) {
      const tmp = bones[a];
      bones[a] = bones[b];
      bones[b] = tmp;
    }
  }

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

  // Compute exact hips-parent root-to-local rotation & scale so translateHipsInRoot() works identically
  // on both vertical-Hips rigs (Keqing) AND 90°-rotated 3dsMax Biped rigs (YaeMiko/Raiden/Furina)!
  const hipsParentRootToLocalQ = new THREE.Quaternion();
  let hipsParentInvScale = 1.0;
  if (bones.hips?.parent) {
    const pq = bindParentRootQuat.get('hips');
    if (pq) hipsParentRootToLocalQ.copy(pq).invert();
    const pScale = new THREE.Vector3();
    bones.hips.parent.getWorldScale(pScale);
    const avgScale = (Math.abs(pScale.x) + Math.abs(pScale.y) + Math.abs(pScale.z)) / 3;
    if (avgScale > 1e-4) hipsParentInvScale = 1 / avgScale;
  }

  // Precompute leg neutralization quaternions for characters whose exported bindPose bakes an
  // asymmetric showcase stance (e.g., HuangQuan's +15° forward right thigh & JinLiu's -14° rear-splayed calves!).
  // Symmetrical rigs (Keqing, YaeMiko, Raiden, Furina) have <5° deviation and stay untouched (identity).
  const neutralLegLocalQuat = new Map<HumanoidBoneSlot, THREE.Quaternion>();
  {
    const down = new THREE.Vector3(0, -1, 0);
    const pThigh = new THREE.Vector3();
    const pCalf = new THREE.Vector3();
    const pFoot = new THREE.Vector3();
    const vCur = new THREE.Vector3();
    const vGoal = new THREE.Vector3();

    const measureLeg = (
      side: 1 | -1,
      uSlot: HumanoidBoneSlot,
      lSlot: HumanoidBoneSlot,
      fSlot: HumanoidBoneSlot,
    ) => {
      const uBone = bones[uSlot];
      const lBone = bones[lSlot];
      const fBone = bones[fSlot];
      if (!uBone || !lBone || !fBone) return;

      uBone.getWorldPosition(pThigh).applyMatrix4(rootInvInit);
      lBone.getWorldPosition(pCalf).applyMatrix4(rootInvInit);
      fBone.getWorldPosition(pFoot).applyMatrix4(rootInvInit);

      // Measure horizontal foot/knee asymmetry from plumb line under thigh socket
      const kneeDz = pCalf.z - pThigh.z;
      const footDz = pFoot.z - pThigh.z;
      const footDxOut = (pFoot.x - pThigh.x) * side;
      const asymmetric = Math.abs(kneeDz) > 0.042 || Math.abs(footDz) > 0.055 || footDxOut > 0.025;
      if (!asymmetric) return;

      // 1. Align upper leg toward natural slightly-tapered vertical stance (-0.04 inward, +0.02 forward knee)
      vCur.subVectors(pCalf, pThigh).normalize();
      vGoal.set(-side * 0.045, -0.998, 0.035).normalize();
      const qUDeltaRoot = new THREE.Quaternion().setFromUnitVectors(vCur, vGoal);
      const uParentQ = bindParentRootQuat.get(uSlot) ?? new THREE.Quaternion();
      const uLocalDelta = uParentQ.clone().invert().multiply(qUDeltaRoot).multiply(uParentQ);
      const uNewLocal = uLocalDelta.multiply(bindLocalQuat.get(uBone)!).normalize();
      neutralLegLocalQuat.set(uSlot, uNewLocal);

      // Temporarily apply to measure residual lower leg deviation!
      uBone.quaternion.copy(uNewLocal);
      root.updateMatrixWorld(true);
      lBone.getWorldPosition(pCalf).applyMatrix4(rootInvInit);
      fBone.getWorldPosition(pFoot).applyMatrix4(rootInvInit);

      // 2. Align lower leg toward natural clean plumb line (-0.04 inward, -0.04 slight backward ankle)
      vCur.subVectors(pFoot, pCalf).normalize();
      vGoal.set(-side * 0.035, -0.998, -0.045).normalize();
      const qLDeltaRoot = new THREE.Quaternion().setFromUnitVectors(vCur, vGoal);
      const lParentW = new THREE.Quaternion();
      if (lBone.parent) lBone.parent.getWorldQuaternion(lParentW);
      lParentW.premultiply(_qRootInv);
      const lLocalDelta = lParentW.clone().invert().multiply(qLDeltaRoot).multiply(lParentW);
      const lNewLocal = lLocalDelta.multiply(bindLocalQuat.get(lBone)!).normalize();
      neutralLegLocalQuat.set(lSlot, lNewLocal);

      // 3. Counter-rotate foot back to flat floor orientation!
      lBone.quaternion.copy(lNewLocal);
      root.updateMatrixWorld(true);
      const fCurRoot = fBone.getWorldQuaternion(new THREE.Quaternion()).premultiply(_qRootInv);
      const fBindRoot = bindWorldRootQuat.get(fSlot) ?? fCurRoot;
      const qFDeltaRoot = fBindRoot.clone().multiply(fCurRoot.clone().invert()).normalize();
      const fParentW = new THREE.Quaternion();
      if (fBone.parent) fBone.parent.getWorldQuaternion(fParentW);
      fParentW.premultiply(_qRootInv);
      const fLocalDelta = fParentW.clone().invert().multiply(qFDeltaRoot).multiply(fParentW);
      neutralLegLocalQuat.set(fSlot, fLocalDelta.multiply(bindLocalQuat.get(fBone)!).normalize());

      // Restore clean bindPose immediately after measuring!
      uBone.quaternion.copy(bindLocalQuat.get(uBone)!);
      lBone.quaternion.copy(bindLocalQuat.get(lBone)!);
      fBone.quaternion.copy(bindLocalQuat.get(fBone)!);
      root.updateMatrixWorld(true);
      void down;
    };

    measureLeg(1, 'leftUpperLeg', 'leftLowerLeg', 'leftFoot');
    measureLeg(-1, 'rightUpperLeg', 'rightLowerLeg', 'rightFoot');
  }

  // Measure hip height, foot rest height, and bind-pose arm elevation in root space
  let hipHeight = 0.88;
  let footRestY = 0.08;
  let bindArmElevDeg = -45;
  if (bones.hips) {
    root.worldToLocal(bones.hips.getWorldPosition(_vA));
    hipHeight = _vA.y;
  }
  if (bones.leftFoot && bones.rightFoot) {
    root.worldToLocal(bones.leftFoot.getWorldPosition(_vA));
    root.worldToLocal(bones.rightFoot.getWorldPosition(_vB));
    footRestY = 0.5 * (_vA.y + _vB.y);
  }
  if (bones.leftUpperArm && bones.leftLowerArm) {
    root.worldToLocal(bones.leftUpperArm.getWorldPosition(_vA));
    root.worldToLocal(bones.leftLowerArm.getWorldPosition(_vB));
    const dx = Math.abs(_vB.x - _vA.x);
    const dy = _vB.y - _vA.y;
    bindArmElevDeg = THREE.MathUtils.radToDeg(Math.atan2(dy, Math.max(1e-4, dx)));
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
    // GarmentLayout.cs in Silk & Shade uses exact Columns=28, Rows=7 (28 * 7 = 196)!
    const total = entries.length;
    if (total === 196) {
      skirtCols = 28;
      skirtRows = 7;
    } else if (total % 28 === 0 && total <= 256) {
      skirtCols = 28;
      skirtRows = total / 28;
    } else if (total % 16 === 0 && total <= 256) {
      skirtCols = 16;
      skirtRows = total / 16;
    } else if (total % 12 === 0 && total <= 256) {
      skirtCols = 12;
      skirtRows = total / 12;
    } else {
      skirtCols = Math.min(28, Math.max(8, Math.round(Math.sqrt(total))));
      skirtRows = Math.min(Math.floor(256 / skirtCols), Math.floor(total / skirtCols));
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

  // Collect secondary spring-chain dynamic bones (hair, skirts, sleeves, bows, tassels; Ribbons handled by RibbonSimulation!)
  const extrasAny = gltf.asset?.extras as { lingxiCharacter?: { id?: string }; character?: string } | undefined;
  const charId = String(extrasAny?.lingxiCharacter?.id ?? extrasAny?.character ?? '').toLowerCase();
  const mappedCore = new Set(Object.values(bones));
  const hemSet = new Set(hemList.map((h) => h.bone));

  // Ported from OutfitDynamics.cs L165-177: compute exact weighted vertex centroid in bone-local space
  // for every skinned bone so leaf bones (sleeves/skirt tips/pendants) swing along their REAL cloth axis!
  const boneTipSum = new Map<THREE.Object3D, THREE.Vector3>();
  const boneTipMass = new Map<THREE.Object3D, number>();
  const vBind = new THREE.Vector3();
  const vLocal = new THREE.Vector3();
  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    const pos = sm.geometry.attributes.position as THREE.BufferAttribute | undefined;
    const si = sm.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const sw = sm.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;
    if (!pos || !si || !sw) return;
    const skBones = sm.skeleton.bones;
    const skInvs = sm.skeleton.boneInverses;
    for (let vi = 0; vi < pos.count; vi++) {
      vBind.fromBufferAttribute(pos, vi);
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(vi, k);
        if (w < 0.08) continue;
        const bi = si.getComponent(vi, k);
        const bObj = skBones[bi];
        const ibm = skInvs[bi];
        if (!bObj || !ibm) continue;
        vLocal.copy(vBind).applyMatrix4(ibm);
        let acc = boneTipSum.get(bObj);
        if (!acc) {
          acc = new THREE.Vector3();
          boneTipSum.set(bObj, acc);
          boneTipMass.set(bObj, 0);
        }
        acc.addScaledVector(vLocal, w);
        boneTipMass.set(bObj, (boneTipMass.get(bObj) ?? 0) + w);
      }
    }
  });

  // Sort candidate dynamic bones in strict parent-before-child hierarchy order so parent rotations propagate cleanly!
  const depthOf = (o: THREE.Object3D): number => {
    let d = 0;
    let p = o.parent;
    while (p && p !== root) {
      d++;
      p = p.parent;
    }
    return d;
  };
  const dynamicBones: DynamicBoneBinding[] = [];
  const orderedObjects = [...allObjects].sort((a, b) => depthOf(a) - depthOf(b));
  for (const obj of orderedObjects) {
    if (obj === root || mappedCore.has(obj) || hemSet.has(obj)) continue;
    if (dynamicBones.length >= 156) break;
    const param = dynamicProfileFor(obj.name, dynamicBones.length, charId);
    if (!param) continue;
    // Prefer child bone vector; for terminal leaf bones use true skinned centroid (OutfitDynamics.cs L165)!
    let dir = new THREE.Vector3(0, -1, 0);
    let len = 0.085;
    const child = obj.children.find((c) => c.position.lengthSq() > 1e-6);
    if (child) {
      len = Math.min(0.22, Math.max(0.03, child.position.length()));
      dir = child.position.clone().normalize();
    } else {
      const sum = boneTipSum.get(obj);
      const mass = boneTipMass.get(obj) ?? 0;
      if (sum && mass > 0.5) {
        const avg = sum.clone().divideScalar(mass);
        const alen = avg.length();
        if (alen > 0.006) {
          len = Math.min(0.18, Math.max(0.032, alen * 1.35));
          dir = avg.normalize();
        }
      }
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

  // ── Runtime Hip-Thigh Smooth Skinning Stitcher ────────────────────────────
  // On rigs whose upper leg chart lacks pelvis weight blending (e.g., StarRail HuangQuan / JinLiu
  // & Furina where top-10% thigh verts are 100% rigid on Thigh bone while shorts sit 100% on Pelvis),
  // raising the thigh 45° during running or high kicks would shear the thigh away from the shorts!
  // Smoothly blend Pelvis <-> Thigh weights across the hip crease in clean bind pose (0.5ms!).
  {
    const mRootInv = root.matrixWorld.clone().invert();
    const hipRootPos = bones.hips
      ? bones.hips.getWorldPosition(new THREE.Vector3()).applyMatrix4(mRootInv)
      : new THREE.Vector3(0, hipHeight, 0);
    const lThighPos = bones.leftUpperLeg
      ? bones.leftUpperLeg.getWorldPosition(new THREE.Vector3()).applyMatrix4(mRootInv)
      : new THREE.Vector3(0.08, hipHeight - 0.04, 0);
    const rThighPos = bones.rightUpperLeg
      ? bones.rightUpperLeg.getWorldPosition(new THREE.Vector3()).applyMatrix4(mRootInv)
      : new THREE.Vector3(-0.08, hipHeight - 0.04, 0);
    const thighSocketY = 0.5 * (lThighPos.y + rThighPos.y);

    const addWeightToVertex = (
      si: THREE.BufferAttribute,
      sw: THREE.BufferAttribute,
      vi: number,
      targetBoneIdx: number,
      blendAmount: number,
    ) => {
      if (blendAmount <= 0.005 || targetBoneIdx < 0) return;
      const b = [si.getX(vi), si.getY(vi), si.getZ(vi), si.getW(vi)];
      const w = [sw.getX(vi), sw.getY(vi), sw.getZ(vi), sw.getW(vi)];
      const keepScale = 1 - blendAmount;
      for (let k = 0; k < 4; k++) w[k] *= keepScale;

      let slot = b.indexOf(targetBoneIdx);
      if (slot < 0) {
        // Replace smallest weight slot
        slot = 0;
        for (let k = 1; k < 4; k++) if (w[k] < w[slot]) slot = k;
        b[slot] = targetBoneIdx;
        w[slot] = blendAmount;
      } else {
        w[slot] += blendAmount;
      }
      const sum = w[0] + w[1] + w[2] + w[3];
      if (sum > 1e-6) {
        for (let k = 0; k < 4; k++) w[k] /= sum;
      }
      si.setXYZW(vi, b[0], b[1], b[2], b[3]);
      sw.setXYZW(vi, w[0], w[1], w[2], w[3]);
    };

    // Pass 1: Detect across ALL Body primitives whether this actor's upper leg chart lacks pelvis blending
    let actorNeedsThighStitch = charId === 'huangquan' || charId === 'jinliu' || charId === 'furina';
    let actorLegTopY = -1e9;
    root.traverse((obj) => {
      const sm = obj as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh || !/^body/i.test(sm.name) || !sm.skeleton) return;
      const geo = sm.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
      const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
      if (!pos || !si || !sw || !sc) return;
      const skBones = sm.skeleton.bones;
      const pelvisIdx = skBones.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
      if (pelvisIdx < 0) return;
      const toRoot = mRootInv.clone().multiply(sm.matrixWorld);
      const vR = new THREE.Vector3();
      let maxY = -1e9;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(sc.getW(i)) <= 0.5) continue;
        vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        if (vR.y > maxY) maxY = vR.y;
      }
      if (maxY <= 0.5) return;
      if (maxY > actorLegTopY) actorLegTopY = maxY;
      let topCnt = 0;
      let pelCnt = 0;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(sc.getW(i)) <= 0.5) continue;
        vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        if (vR.y < maxY - 0.045) continue;
        topCnt++;
        for (let k = 0; k < 4; k++) {
          if (si.getComponent(i, k) === pelvisIdx && sw.getComponent(i, k) > 0.08) {
            pelCnt++;
            break;
          }
        }
      }
      if (topCnt > 20 && pelCnt / topCnt < 0.25) actorNeedsThighStitch = true;
    });

    if (actorNeedsThighStitch) root.traverse((obj) => {
      const sm = obj as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh || !/^body/i.test(sm.name) || !sm.skeleton) return;
      const geo = sm.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
      if (!pos || !si || !sw) return;

      const skBones = sm.skeleton.bones;
      const pelvisIdx = skBones.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
      const lThighIdx = skBones.findIndex((b) => b === bones.leftUpperLeg);
      const rThighIdx = skBones.findIndex((b) => b === bones.rightUpperLeg);
      if (pelvisIdx < 0 || lThighIdx < 0 || rThighIdx < 0) return;

      const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
      const toRoot = mRootInv.clone().multiply(sm.matrixWorld);
      const vR = new THREE.Vector3();

      const legMaskArr = new Uint8Array(pos.count);
      const rootYArr = new Float32Array(pos.count);
      const rootXArr = new Float32Array(pos.count);

      for (let i = 0; i < pos.count; i++) {
        vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        rootXArr[i] = vR.x;
        rootYArr[i] = vR.y;
        if (sc && Math.abs(sc.getW(i)) > 0.5) legMaskArr[i] = 1;
      }

      let modified = false;
      const legTopY = actorLegTopY > 0.5 ? actorLegTopY : thighSocketY + 0.02;
      const bandBot = Math.min(legTopY - 0.115, thighSocketY - 0.10);
      const bandTop = legTopY;

      for (let i = 0; i < pos.count; i++) {
        const y = rootYArr[i];
        const x = rootXArr[i];
        if (legMaskArr[i]) {
          // 1. Upper thigh stocking/skin rim -> smoothly anchor top edge to Pelvis (0% -> 82%)!
          if (y > bandBot && y <= bandTop + 0.02) {
            const t = THREE.MathUtils.smoothstep(y, bandBot, bandTop - 0.004);
            if (t > 0.01) {
              addWeightToVertex(si, sw, i, pelvisIdx, t * 0.82);
              modified = true;
            }
          }
        } else {
          // 2. Fitted shorts / hip hem vertices strictly bound to Pelvis -> gently follow adjacent thigh!
          if (y >= thighSocketY - 0.14 && y <= hipRootPos.y + 0.02 && Math.abs(x) > 0.022 && Math.abs(x) < 0.175) {
            const domBone = si.getX(i);
            const domW = sw.getX(i);
            if (domBone === pelvisIdx && domW > 0.60) {
              const tLow = 1 - THREE.MathUtils.smoothstep(y, thighSocketY - 0.09, thighSocketY + 0.035);
              if (tLow > 0.02) {
                const sideThigh = x >= 0 ? lThighIdx : rThighIdx;
                addWeightToVertex(si, sw, i, sideThigh, tLow * 0.48);
                modified = true;
              }
            }
          }
        }
      }

      if (modified) {
        si.needsUpdate = true;
        sw.needsUpdate = true;
      }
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
    bindArmElevDeg,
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
    alignLegsToNeutralStand() {
      if (neutralLegLocalQuat.size === 0) return;
      for (const [slot, q] of neutralLegLocalQuat) {
        const b = bones[slot];
        if (b) b.quaternion.copy(q);
      }
      root.updateMatrixWorld(true);
    },
    translateHipsInRoot(rootDelta: THREE.Vector3) {
      const hips = bones.hips;
      if (!hips) return;
      _vA.copy(rootDelta).applyQuaternion(hipsParentRootToLocalQ).multiplyScalar(hipsParentInvScale);
      hips.position.add(_vA);
    },
    applyCanonicalDelta(slot, rootDeltaQuat, weight = 1) {
      const bone = bones[slot];
      if (!bone || !bone.parent) return;
      // CRITICAL FIX for 360° spin leg/arm twisting:
      // Express each bone's canonical delta in its BIND parent frame (which rotates WITH hips/spine!),
      // instead of fixed world root space. When hips spins 180°..360°, forward kicks & knee bends stay
      // strictly aligned with the character's facing direction (zero 360° leg flipping!).
      const bindParentQ = bindParentRootQuat.get(slot);
      if (bindParentQ) {
        _qParent.copy(bindParentQ);
      } else {
        root.getWorldQuaternion(_qRoot);
        _qRootInv.copy(_qRoot).invert();
        bone.parent.getWorldQuaternion(_qParent).premultiply(_qRootInv);
      }
      _qParentInv.copy(_qParent).invert();

      _qLocalDelta.copy(_qParentInv).multiply(rootDeltaQuat).multiply(_qParent);
      _qTmp.copy(_qLocalDelta).multiply(bone.quaternion).normalize();
      if (weight >= 0.999) {
        bone.quaternion.copy(_qTmp);
      } else {
        if (bone.quaternion.dot(_qTmp) < 0) _qTmp.set(-_qTmp.x, -_qTmp.y, -_qTmp.z, -_qTmp.w);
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
