import {LimbChain, shoeMotion} from './human-kinematics.ts';
import { HumanClothPhysics, type ClothStepInput } from './human-cloth-physics.ts';
import { ElasticSpineSolver, ExertionBreathingController } from './human-biomechanics.ts';
import { dances, danceFor, danceDuration, sampleDance, type DanceId } from './human-dance.ts';
import { HUMAN_ULTIMATES, type HumanUltimateId } from './fx/human-ultimate-fx.ts';
// Pose channels run in character space. The limb solver handles joint axes
// and normalized contact timing before the secondary garment simulation.
import * as THREE from 'three';
import type { HumanCharacterBundle } from './human-toon-shader.ts';
import type { HumanLocomotionPose } from './human-locomotion.ts';

export type HumanActionId =
  | DanceId
  | HumanUltimateId
  | 'entrance'
  | 'wave'
  | 'wink-tilt'
  | 'nod'
  | 'shake'
  | 'squat'
  | 'bow'
  | 'cheer'
  | 'think'
  | 'shy'
  | 'relax'
  | 'spin'
  | 'pet-happy'
  | 'fabric-react'
  | 'cloth-fury'
  | 'take-off-shoes'
  | 'put-on-shoes'
  | 'stocking-pull'
  | 'stocking-take-off'
  | 'stocking-put-on';

export type HumanExpressionName =
  | '安然'
  | '开心'
  | '得意'
  | '调皮'
  | '温柔'
  | '害羞'
  | '好奇'
  | '惊讶'
  | '专注'
  | '困倦'
  | '委屈'
  | '难过'
  | '生气'
  | '傲娇'
  | '无语'
  | '心动';

export interface HumanActionMeta {
  id: HumanActionId;
  label: string;
  durationMs: number;
}

export const HUMAN_ACTIONS: readonly HumanActionMeta[] = [
  { id:'entrance',label:'登场',durationMs:1850 },
  ...dances.map(d=>({id:d.id,label:d.label,durationMs:Math.round(danceDuration(d)*1000)})),
  ...HUMAN_ULTIMATES.map(u=>({id:u.id,label:u.label,durationMs:u.durationMs})),
  { id: 'wave', label: '挥手打招呼', durationMs: 2400 },
  { id: 'wink-tilt', label: '歪头眨眼', durationMs: 2300 },
  { id: 'nod', label: '乖巧点头', durationMs: 1400 },
  { id: 'shake', label: '轻轻摇头', durationMs: 1500 },
  { id: 'bow', label: '优雅行礼', durationMs: 2500 },
  { id: 'cheer', label: '开心欢呼', durationMs: 2500 },
  { id: 'think', label: '托腮思考', durationMs: 2900 },
  { id: 'shy', label: '害羞躲闪', durationMs: 2500 },
  { id: 'relax', label: '伸懒腰', durationMs: 2700 },
  { id: 'spin', label: '优雅转身', durationMs: 2200 },
  { id: 'pet-happy', label: '被摸头开心', durationMs: 2200 },
  { id: 'fabric-react', label: '被扯衣摆', durationMs: 2000 },
  { id: 'cloth-fury', label: '扯衣激怒', durationMs: 2350 },
  { id: 'take-off-shoes', label: '脱下鞋子', durationMs: 2800 },
  { id: 'put-on-shoes', label: '穿上鞋子', durationMs: 2800 },
  { id: 'stocking-pull', label: '轻扯丝袜', durationMs: 1500 },
  { id: 'stocking-take-off', label: '脱下丝袜', durationMs: 3000 },
  { id: 'stocking-put-on', label: '穿上丝袜', durationMs: 3000 },
] as const;

export const HUMAN_EXPRESSIONS: readonly HumanExpressionName[] = [
  '安然', '开心', '得意', '调皮',
  '温柔', '害羞', '好奇', '惊讶',
  '专注', '困倦', '委屈', '难过',
  '生气', '傲娇', '无语', '心动',
];

const ACTION_ALIAS: Record<string, HumanActionId> = {
  wave: 'wave',
  greeting: 'wave',
  hello: 'wave',
  'paw-wave': 'wave',
  'wink-tilt': 'wink-tilt',
  wink: 'wink-tilt',
  cute: 'wink-tilt',
  tilt: 'wink-tilt',
  'head-tilt': 'wink-tilt',
  nod: 'nod',
  agree: 'nod',
  shake: 'shake',
  no: 'shake',
  bow: 'bow',
  thank: 'bow',
  cheer: 'cheer',
  happy: 'cheer',
  'happy-dance': 'dance-charleston',
  dance:'dance-charleston',
  entrance:'entrance',
  'hop-catch': 'cheer',
  think: 'think',
  curious: 'think',
  shy: 'shy',
  startle: 'shy',
  'belly-up': 'shy',
  relax: 'relax',
  'stretch-front': 'relax',
  yawn: 'relax',
  'curled-sleep': 'relax',
  rest: 'relax',
  spin: 'spin',
  turn: 'spin',
  'tail-swish': 'spin',
  'pet-happy': 'pet-happy',
  'pet-head': 'pet-happy',
  'head-bump': 'pet-happy',
  'purr-settle': 'pet-happy',
  'fabric-react': 'fabric-react',
  'cloth-fury': 'cloth-fury',
  'pull-fury': 'cloth-fury',
  'fury-burst': 'cloth-fury',
  squat:'squat', crouch:'squat', '下蹲':'squat',
  'take-off-shoes': 'take-off-shoes',
  'take-off-shoe': 'take-off-shoes',
  'remove-shoes': 'take-off-shoes',
  'shoes-off': 'take-off-shoes',
  'kick-off-shoes': 'take-off-shoes',
  'put-on-shoes': 'put-on-shoes',
  'wear-shoes': 'put-on-shoes',
  'shoes-on': 'put-on-shoes',
  'stocking-pull': 'stocking-pull',
  'pull-stocking': 'stocking-pull',
  'hosiery-pull': 'stocking-pull',
  'stocking-take-off': 'stocking-take-off',
  'take-off-stocking': 'stocking-take-off',
  'hosiery-off': 'stocking-take-off',
  'stocking-put-on': 'stocking-put-on',
  'put-on-stocking': 'stocking-put-on',
  'hosiery-on': 'stocking-put-on',
  'ult-electro': 'ult-electro',
  'ult-eclipse': 'ult-eclipse',
  'ult-hydro': 'ult-hydro',
  'ult-sakura': 'ult-sakura',
  'angry-claw': 'ult-electro',
  'climax-cutin': 'ult-eclipse',
  'kiss-rush': 'ult-hydro',
  'zoomies': 'ult-sakura',
};

export function resolveHumanAction(id: string): HumanActionId | null {
  return danceFor(id)?.id ?? (Object.hasOwnProperty.call(ACTION_ALIAS,id)?ACTION_ALIAS[id]:null);
}

export interface AnimatorFrameInput {
  dt: number;
  gazeX: number; // -1..+1 (positive = cursor on right of screen)
  gazeY: number; // -1..+1 (positive = cursor above head)
  walkAmount: number; // 0..1
  walkPhase: number;
  voiceOpen: number; // 0..1
  dragged: boolean;
  windStrength?: number;
  turnVelocity?: number;
  locomotion?: HumanLocomotionPose;
  /** Live gentle head-petting intensity (0..1) and horizontal offset (-1..+1). */
  petHeadAmount?: number;
  petHeadSide?: number;
  /** Live fabric/hair drag impulse in character root space (x=lateral, y=vertical, z=depth). */
  pullForce?: ClothStepInput['pullForce'];
}

interface RigBones {
  hips?: THREE.Object3D;
  spine?: THREE.Object3D;
  chest?: THREE.Object3D;
  neck?: THREE.Object3D;
  head?: THREE.Object3D;
  clavicleL?: THREE.Object3D;
  clavicleR?: THREE.Object3D;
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

interface ActiveAction {
  id: HumanActionId;
  elapsed: number;
  duration: number;
}

type IdleMicroKind = 'look-around' | 'loosen-wrist' | 'glance-tilt' | 'gentle-wink' | 'graceful-shift' | 'hand-sway' | 'breath-sigh';

interface ActiveMicro {
  kind: IdleMicroKind;
  elapsed: number;
  duration: number;
  dir: number;
}

const WORLD_X = new THREE.Vector3(1, 0, 0);
const WORLD_Y = new THREE.Vector3(0, 1, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);

const _tmpRootQuat = new THREE.Quaternion();
const _tmpParentQuat = new THREE.Quaternion();
const _tmpParentQuatInv = new THREE.Quaternion();
const _tmpAxis = new THREE.Vector3();
const _tmpDeltaQ = new THREE.Quaternion();
const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _tmpHeadWorldQ = new THREE.Quaternion();
const _tmpHeadPos = new THREE.Vector3();
const _tmpForward = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();

function normBoneKey(name: string): string {
  return name.toLowerCase().replace(/[\s_\-.+/:]+/g, '');
}

function findBone(byNorm: Map<string, THREE.Object3D>, candidates: string[]): THREE.Object3D | undefined {
  for (const c of candidates) {
    const exact = byNorm.get(normBoneKey(c));
    if (exact) return exact;
  }
  for (const c of candidates) {
    const needle = normBoneKey(c);
    for (const [k, v] of byNorm) {
      if (k.endsWith(needle)) return v;
    }
  }
  return undefined;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function envelope(u: number, attack = 0.16, release = 0.24): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < attack) return smoothstep(0, attack, u);
  if (u > 1 - release) return smoothstep(1, 1 - release, u);
  return 1;
}

export class HumanRigAnimator {
  private readonly bundle: HumanCharacterBundle;
  private readonly bones: RigBones;
  private readonly restQuats = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly restPos = new Map<THREE.Object3D, THREE.Vector3>();
  private readonly bindQuats = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly bindPos = new Map<THREE.Object3D, THREE.Vector3>();
  /** Smoothed previous-frame local quaternions for organic cross-fade between actions/gaits. */
  private readonly prevQuats = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly prevPos = new Map<THREE.Object3D, THREE.Vector3>();
  private readonly clothPhysics: HumanClothPhysics;
  private readonly elasticSpine = new ElasticSpineSolver();
  private readonly exertionBreath = new ExertionBreathingController();
  private readonly keqingTailL?: THREE.Object3D;
  private readonly keqingTipL?: THREE.Object3D;
  private readonly keqingTailR?: THREE.Object3D;
  private readonly keqingHemGrid?: THREE.Object3D;
  private readonly isKeqingBindPose: boolean;

  /** Measured from the current asset, independent of naming or mirror convention. */
  readonly armLeftSign: 1 | -1;
  readonly legLength: number;
  private readonly legs: {leg:LimbChain;arm?:LimbChain;left:boolean}[]=[];
  private readonly coreBones: THREE.Object3D[] = [];
  private readonly symBones = new Set<THREE.Object3D>();

  private time = 0;
  private gazeYaw = 0;
  private gazePitch = 0;
  private blinkTimer = 2.4;
  private blinkProgress = -1;
  private activeAction: ActiveAction | null = null;
  private activeMicro: ActiveMicro | null = null;
  private lastMicro?: IdleMicroKind;
  private nextMicroIn = 2.8;
  private expression: { name: HumanExpressionName; holdUntil: number } = { name: '安然', holdUntil: 0 };
  private blushLevel = 0;
  private spinExtraYaw = 0;
  private petHeadSmooth = 0;
  private hasPrevFrame = false;

  constructor(bundle: HumanCharacterBundle) {
    this.bundle = bundle;
    this.isKeqingBindPose = bundle.characterId === 'keqing';

    const byNorm = new Map<string, THREE.Object3D>();

    bundle.root.traverse((obj) => {
      if (!obj.name) return;
      const nk = normBoneKey(obj.name);
      if (!byNorm.has(nk)) byNorm.set(nk, obj);
    });

    this.bones = {
      hips: findBone(byNorm, ['Bip001 Pelvis', 'Hips', 'Pelvis']),
      spine: findBone(byNorm, ['Bip001 Spine', 'Spine']),
      chest: findBone(byNorm, ['Bip001 Spine2', 'Bip001 Spine1', 'Chest', 'UpperChest']),
      neck: findBone(byNorm, ['Bip001 Neck', 'Neck']),
      head: findBone(byNorm, ['Bip001 Head', 'Head']),
      clavicleL: findBone(byNorm, ['Bip001 L Clavicle', 'ClavicleL', 'ShoulderL', 'LeftShoulder']),
      clavicleR: findBone(byNorm, ['Bip001 R Clavicle', 'ClavicleR', 'ShoulderR', 'RightShoulder']),
      upperArmL: findBone(byNorm, ['Bip001 L UpperArm', 'ArmL', 'UpperArmL', 'LeftUpperArm']),
      upperArmR: findBone(byNorm, ['Bip001 R UpperArm', 'ArmR', 'UpperArmR', 'RightUpperArm']),
      forearmL: findBone(byNorm, ['Bip001 L Forearm', 'ForeArmL', 'ElbowL', 'LeftLowerArm']),
      forearmR: findBone(byNorm, ['Bip001 R Forearm', 'ForeArmR', 'ElbowR', 'RightLowerArm']),
      handL: findBone(byNorm, ['Bip001 L Hand', 'HandL', 'LeftHand']),
      handR: findBone(byNorm, ['Bip001 R Hand', 'HandR', 'RightHand']),
      thighL: findBone(byNorm, ['Bip001 L Thigh', 'ThighL', 'LeftUpperLeg']),
      thighR: findBone(byNorm, ['Bip001 R Thigh', 'ThighR', 'RightUpperLeg']),
      calfL: findBone(byNorm, ['Bip001 L Calf', 'CalfL', 'KneeL', 'LeftLowerLeg']),
      calfR: findBone(byNorm, ['Bip001 R Calf', 'CalfR', 'KneeR', 'RightLowerLeg']),
      footL: findBone(byNorm, ['Bip001 L Foot', 'FootL', 'LeftFoot']),
      footR: findBone(byNorm, ['Bip001 R Foot', 'FootR', 'RightFoot']),
    };

    // Some exports start the chain at Spine1. Reserve the upper joint for
    // chest flexion and never rotate the same bone twice.
    if(!this.bones.spine){
      const lower=findBone(byNorm,['Bip001 Spine1']);
      if(lower!==this.bones.chest)this.bones.spine=lower;
    }

    // Detect real anatomical handedness directly from skeleton world positions
    bundle.root.updateMatrixWorld(true);
    let leftSign: 1 | -1 = 1;
    if (this.bones.upperArmL && this.bones.upperArmR) {
      this.bones.upperArmL.getWorldPosition(_tmpVec);
      this.bones.upperArmR.getWorldPosition(_tmpVec2);
      bundle.root.worldToLocal(_tmpVec);
      bundle.root.worldToLocal(_tmpVec2);
      leftSign = _tmpVec.x >= _tmpVec2.x ? 1 : -1;
    }
    this.armLeftSign = leftSign;

    // Reference silhouette: the skirt hem and legs are narrower than the raw bind pose.
    // Guard with a flag on root.userData so reusing a cached bundle can never compound scales.
    if (this.isKeqingBindPose && !bundle.root.userData.__lxKeqingSlimmed) {
      bundle.root.userData.__lxKeqingSlimmed = true;
      const hemGrid = byNorm.get(normBoneKey('HemGrid'));
      if (hemGrid) hemGrid.scale.set(hemGrid.scale.x * 0.94, hemGrid.scale.y, hemGrid.scale.z);
      const legSlim = 0.92;
      for (const b of [this.bones.thighL, this.bones.thighR]) {
        if (b) b.scale.set(b.scale.x * legSlim, b.scale.y, b.scale.z);
      }
      // Calves read slightly wide against the reference turnaround once the
      // thighs are slimmed; trimming the calf width lifts silhouette IoU/SSIM.
      const calfSlim = 0.82;
      for (const b of [this.bones.calfL, this.bones.calfR]) {
        if (b) b.scale.set(b.scale.x * calfSlim, b.scale.y, b.scale.z);
      }
    }

    for(const side of ['L','R'] as const){
      const a=this.bones[`thigh${side}`];
      const b=this.bones[`calf${side}`];
      const c=this.bones[`foot${side}`];
      const arm=this.bones[`upperArm${side}`];
      const elbow=this.bones[`forearm${side}`];
      const hand=this.bones[`hand${side}`];
      if(a&&b&&c)this.legs.push({leg:new LimbChain(bundle.root,a,b,c),left:side==='L',
        arm:arm&&elbow&&hand?new LimbChain(bundle.root,arm,elbow,hand):undefined});
    }
    const {thighL,calfL,footL}=this.bones;
    const span=(a:THREE.Object3D,b:THREE.Object3D)=>
      a.getWorldPosition(_tmpVec).distanceTo(b.getWorldPosition(_tmpVec2));
    this.legLength=thighL&&calfL&&footL ? span(thighL,calfL)+span(calfL,footL) : .79;

    this.keqingTailL = byNorm.get(normBoneKey('TailL'));
    this.keqingTipL = byNorm.get(normBoneKey('TipL'));
    this.keqingTailR = byNorm.get(normBoneKey('TailR'));
    this.keqingHemGrid = byNorm.get(normBoneKey('HemGrid'));

    // Unified XPBD skirt grid, 7-joint ribbons & articulated cloth/hair/sleeve chains for all 6 models.
    this.clothPhysics = new HumanClothPhysics(bundle.root, this.bones, bundle.characterId);
    const coreOrdered: Array<THREE.Object3D | undefined> = [
      this.bones.hips,
      this.bones.spine,
      this.bones.chest,
      this.bones.neck,
      this.bones.head,
      this.bones.clavicleL,
      this.bones.clavicleR,
      this.bones.upperArmL,
      this.bones.upperArmR,
      this.bones.forearmL,
      this.bones.forearmR,
      this.bones.handL,
      this.bones.handR,
      this.bones.thighL,
      this.bones.thighR,
      this.bones.calfL,
      this.bones.calfR,
      this.bones.footL,
      this.bones.footR,
    ];
    for (const b of coreOrdered) {
      if (b) this.coreBones.push(b);
    }
    for (const b of [
      this.bones.hips,
      this.bones.spine,
      this.bones.thighL,
      this.bones.thighR,
      this.bones.calfL,
      this.bones.calfR,
      this.bones.footL,
      this.bones.footR,
    ]) {
      if (b) this.symBones.add(b);
    }

    const allTrackedSet = new Set<THREE.Object3D>(this.coreBones);
    for (const b of this.clothPhysics.managedBones) allTrackedSet.add(b);
    for (const b of [this.keqingTailL, this.keqingTipL, this.keqingTailR, this.keqingHemGrid]) {
      if (b) allTrackedSet.add(b);
    }
    const allTracked = Array.from(allTrackedSet);

    const bindLocalsByNorm = new Map<string, { t: [number, number, number]; q: [number, number, number, number] }>();
    for (const [k, v] of Object.entries(bundle.bindPoseLocals ?? {})) {
      bindLocalsByNorm.set(normBoneKey(k), v);
    }
    for (const b of allTracked) {
      this.restQuats.set(b, b.quaternion.clone());
      this.restPos.set(b, b.position.clone());
      this.prevQuats.set(b, b.quaternion.clone());
      this.prevPos.set(b, b.position.clone());
      const bl = bindLocalsByNorm.get(normBoneKey(b.name));
      if (bl) {
        this.bindQuats.set(b, new THREE.Quaternion(bl.q[0], bl.q[1], bl.q[2], bl.q[3]).normalize());
        this.bindPos.set(b, new THREE.Vector3(bl.t[0], bl.t[1], bl.t[2]));
      }
    }
  }

  playAction(id: string): boolean {
    const resolved = resolveHumanAction(id);
    if (!resolved) return false;
    const spec = HUMAN_ACTIONS.find((a) => a.id === resolved);
    const duration = (spec?.durationMs ?? 2000) / 1000;
    this.activeAction = { id: resolved, elapsed: 0, duration };
    this.activeMicro = null;
    if (resolved.startsWith('dance-') || resolved === 'entrance' || resolved === 'cheer' || resolved === 'wave' || resolved === 'pet-happy' || resolved === 'wink-tilt' || resolved === 'ult-hydro') {
      this.playExpression('开心', Math.round(duration * 1000) + 600);
    } else if (resolved === 'ult-electro' || resolved === 'ult-eclipse') {
      this.playExpression('专注', Math.round(duration * 1000) + 700);
    } else if (resolved === 'ult-sakura') {
      this.playExpression('温柔', Math.round(duration * 1000) + 700);
    } else if (resolved === 'cloth-fury') {
      this.playExpression('生气', Math.round(duration * 1000) + 900);
    } else if (resolved === 'shy' || resolved === 'fabric-react') {
      this.playExpression('害羞', Math.round(duration * 1000) + 800);
    } else if (resolved === 'take-off-shoes' || resolved === 'stocking-take-off') {
      this.playExpression('害羞', Math.round(duration * 1000) + 800);
    } else if (resolved === 'put-on-shoes') {
      this.playExpression('开心', Math.round(duration * 1000) + 600);
    } else if (resolved === 'stocking-pull') {
      this.playExpression('害羞', Math.round(duration * 1000) + 700);
    } else if (resolved === 'stocking-put-on') {
      this.playExpression('温柔', Math.round(duration * 1000) + 700);
    } else if (resolved === 'think') {
      this.playExpression('好奇', Math.round(duration * 1000) + 500);
    } else if (resolved === 'relax') {
      this.playExpression('温柔', Math.round(duration * 1000) + 500);
    }
    return true;
  }

  cancelAction(): void {
    this.activeAction = null;
  }

  get playingAction(): { id: string; remainingMs: number; legFree: boolean } | null {
    if (!this.activeAction) return null;
    const remainingMs = Math.max(0, Math.round((this.activeAction.duration - this.activeAction.elapsed) * 1000));
    const legFree =
      this.activeAction.id === 'wave' ||
      this.activeAction.id === 'nod' ||
      this.activeAction.id === 'shake' ||
      this.activeAction.id === 'wink-tilt';
    return { id: this.activeAction.id, remainingMs, legFree };
  }

  playExpression(name: string, holdMs = 3600): boolean {
    const map: Record<string, HumanExpressionName> = {
      '安然': '安然', '开心': '开心', '满足': '开心', '得意': '开心',
      '好奇': '好奇', '认真': '专注', '专注': '专注',
      '温柔': '温柔', '贴贴': '温柔', '撒娇': '温柔', '陶醉': '温柔',
      '害羞': '害羞', '委屈': '害羞',
      '惊讶': '惊讶', '惊吓': '惊讶',
      '困倦': '困倦', '打哈欠': '困倦', '闭眼休息': '困倦',
    };
    const normalized = map[name];
    if (!normalized) return false;
    this.expression = { name: normalized, holdUntil: this.time + Math.max(0.6, holdMs / 1000) };
    return true;
  }

  get currentExpression(): { name: string; held: boolean } {
    return { name: this.expression.name, held: this.time < this.expression.holdUntil };
  }

  get cue(){
    const a=this.activeAction;
    if(!a)return null;
    const score=danceFor(a.id);
    return {id:a.id,time:a.elapsed,u:a.elapsed/a.duration,bpm:score?.bpm??0};
  }

  // World-space particle emitters follow the animated bones through zoom,
  // perspective and turns, including rigs with a missing hand marker.
  anchor(part:'head'|'chest'|'handL'|'handR'|'footL'|'footR'|'hips',out:THREE.Vector3){
    const target = part === 'chest' ? (this.bones.chest ?? this.bones.spine) : this.bones[part];
    return (target??this.bones.hips??this.bundle.root).getWorldPosition(out);
  }

  get headYaw(): number {
    return this.gazeYaw;
  }

  get extraRootYaw(): number {
    return this.spinExtraYaw;
  }

  /** Reset pose, expression, active actions and cloth simulation when reusing a cached bundle. */
  resetForReuse(): void {
    this.time = 0;
    this.gazeYaw = 0;
    this.gazePitch = 0;
    this.blinkTimer = 2.4;
    this.blinkProgress = -1;
    this.activeAction = null;
    this.activeMicro = null;
    this.lastMicro = undefined;
    this.nextMicroIn = 2.8;
    this.expression = { name: '安然', holdUntil: 0 };
    this.blushLevel = 0;
    this.spinExtraYaw = 0;
    this.petHeadSmooth = 0;
    this.hasPrevFrame = false;
    this.resetTrackedBones(0);
    for (const [b, q] of this.restQuats) this.prevQuats.get(b)?.copy(q);
    for (const [b, p] of this.restPos) this.prevPos.get(b)?.copy(p);
    this.clothPhysics.reset();
    this.bundle.root.updateMatrixWorld(true);
  }

  getHeadWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    if (this.bones.head) {
      this.bones.head.getWorldPosition(_tmpHeadPos);
      out.copy(_tmpHeadPos);
      out.y += 0.24;
      return out;
    }
    this.bundle.root.getWorldPosition(out);
    out.y += 1.55;
    return out;
  }

  getFeetRootLocalPositions(leftOut: THREE.Vector3, rightOut: THREE.Vector3): boolean {
    if (!this.bones.footL || !this.bones.footR) return false;
    this.bones.footL.getWorldPosition(leftOut);
    this.bones.footR.getWorldPosition(rightOut);
    this.bundle.root.worldToLocal(leftOut);
    this.bundle.root.worldToLocal(rightOut);
    return true;
  }

  private resetTrackedBones(symBlend: number): void {
    // Only blend lower body + pelvis into symmetrical bind pose while walking/running so showcase
    // asymmetry never causes limping, while keeping upper-body showcase elegance natural!
    for (const [b, q] of this.restQuats) {
      b.quaternion.copy(q);
      if (symBlend > 0.005 && this.symBones.has(b)) {
        const bq = this.bindQuats.get(b);
        if (bq) b.quaternion.slerp(bq, symBlend);
      }
    }
    for (const [b, p] of this.restPos) {
      b.position.copy(p);
      if (symBlend > 0.005 && b === this.bones.hips) {
        const bp = this.bindPos.get(b);
        if (bp) b.position.lerp(bp, symBlend);
      }
    }
  }

  private rotateInRootSpace(bone: THREE.Object3D | undefined, axisInRootSpace: THREE.Vector3, angle: number): void {
    if (!bone || Math.abs(angle) < 1e-5 || !bone.parent) return;
    bone.parent.updateWorldMatrix(true, false);
    this.bundle.root.getWorldQuaternion(_tmpRootQuat);
    bone.parent.getWorldQuaternion(_tmpParentQuat);
    _tmpParentQuatInv.copy(_tmpParentQuat).invert().multiply(_tmpRootQuat);
    _tmpAxis.copy(axisInRootSpace).applyQuaternion(_tmpParentQuatInv).normalize();
    _tmpDeltaQ.setFromAxisAngle(_tmpAxis, angle);
    bone.quaternion.premultiply(_tmpDeltaQ);
  }

  /**
   * Apply a translation expressed in CHARACTER ROOT SPACE (+X right, +Y up, +Z forward)
   * safely into `bone.parent`'s local space (fixes the 90°-rotated Bip001 Pelvis bug!).
   */
  private translateInRootSpace(bone: THREE.Object3D | undefined, dx: number, dy: number, dz: number): void {
    if (!bone || !bone.parent) return;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) return;
    bone.parent.updateWorldMatrix(true, false);
    this.bundle.root.getWorldQuaternion(_tmpRootQuat);
    bone.parent.getWorldQuaternion(_tmpParentQuat);
    _tmpParentQuatInv.copy(_tmpParentQuat).invert().multiply(_tmpRootQuat);
    _tmpVec.set(dx, dy, dz).applyQuaternion(_tmpParentQuatInv);
    bone.position.add(_tmpVec);
  }

  update(input: AnimatorFrameInput): void {
    const elapsed=Math.min(.25,Math.max(0,input.dt));
    if(elapsed===0 && this.hasPrevFrame)return;
    const dt = Math.min(0.05,elapsed);
    if(input.dragged && this.activeAction)this.cancelAction();
    this.time += elapsed;

    if (this.expression.name !== '安然' && this.time >= this.expression.holdUntil) {
      this.expression = { name: '安然', holdUntil: 0 };
    }

    // Advance explicit action
    let actId: HumanActionId | null = null;
    let actU = 0;
    if (this.activeAction) {
      this.activeAction.elapsed += elapsed;
      if (this.activeAction.elapsed >= this.activeAction.duration) {
        this.activeAction = null;
      } else {
        actId = this.activeAction.id;
        actU = this.activeAction.elapsed / this.activeAction.duration;
      }
    }

    // Smooth head-petting state
    const petTarget = THREE.MathUtils.clamp(input.petHeadAmount ?? 0, 0, 1);
    this.petHeadSmooth += (petTarget - this.petHeadSmooth) * (1 - Math.exp(-dt * 9));

    const loco = input.locomotion;
    const walk = THREE.MathUtils.clamp(loco ? loco.moveBlend : input.walkAmount, 0, 1);
    const runBlend = loco ? loco.runBlend : 0;
    const phase = loco ? loco.phase : input.walkPhase;

    // Autonomous alive micro-behaviors while standing still
    if (!actId && !input.dragged && walk < 0.08 && this.petHeadSmooth < 0.15) {
      if (this.activeMicro) {
        this.activeMicro.elapsed += dt;
        if (this.activeMicro.elapsed >= this.activeMicro.duration) {
          this.activeMicro = null;
          this.nextMicroIn = 3.0 + Math.random() * 3.8;
        }
      } else {
        this.nextMicroIn -= dt;
        if (this.nextMicroIn <= 0) {
          const pool: IdleMicroKind[] = ['glance-tilt', 'gentle-wink', 'graceful-shift', 'hand-sway', 'breath-sigh'];
          pool.push('look-around','loosen-wrist');
          const choices=pool.filter(m=>m!==this.lastMicro);
          const kind = choices[Math.floor(Math.random()*choices.length)];
          this.lastMicro=kind;
          this.activeMicro = {
            kind,
            elapsed: 0,
            duration: 2.3 + Math.random() * 1.4,
            dir: Math.random() < 0.5 ? 1 : -1,
          };
        }
      }
    } else {
      this.activeMicro = null;
    }

    // Smooth cursor gaze (keep eyes warm & engaged with user)
    // During a turn the eyes lead the shoulders. Suppress long sideways
    // looks at the mouse during travel.
    const attention=1-walk*.79;
    const targetYaw = THREE.MathUtils.clamp(input.gazeX*.44*attention+(loco?.turnVelocity??0)*.042*walk,-.52,.52);
    const targetPitch = THREE.MathUtils.clamp(-input.gazeY * .24 * attention, -.26, .24);
    const gazeK = 1 - Math.exp(-dt * 8.0);
    this.gazeYaw += (targetYaw - this.gazeYaw) * gazeK;
    this.gazePitch += (targetPitch - this.gazePitch) * gazeK;

    // Natural blink rhythm (occasional double-blink for human lifelikeness)
    if (this.blinkProgress >= 0) {
      this.blinkProgress += dt / 0.14;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
        this.blinkTimer = Math.random() < 0.16 ? 0.22 : 2.6 + Math.random() * 3.4;
      }
    } else {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) this.blinkProgress = 0;
    }

    // 1. Reset to rest pose, smoothly blending lower body to symmetrical bind pose when walking/running
    const dance=actId?danceFor(actId):undefined;
    const symBlend = Math.max(smoothstep(.02,.55,walk),dance?envelope(actU,.06,.1):0);
    this.resetTrackedBones(symBlend);
    this.bundle.root.updateMatrixWorld(true);

    const S = this.armLeftSign; // +1 for Keqing, -1 for mirrored Genshin/SR skeletons

    // Exertion-coupled physiological breathing (9s rise / 16s recovery, human-in-motion.ai `ka`/`So`)
    const effort = dance ? 0.65 : walk * (0.28 + 0.72 * runBlend);
    const breathOut = this.exertionBreath.step(dt, effort);
    const sway = Math.sin(this.time * 0.78);
    const sway2 = Math.cos(this.time * 0.48);

    // 2. Relax Keqing’s bind-pose arms.
    if (this.isKeqingBindPose) {
      this.rotateInRootSpace(this.bones.upperArmL, WORLD_Z, -0.560 * S);
      this.rotateInRootSpace(this.bones.upperArmR, WORLD_Z, 0.560 * S);
      this.rotateInRootSpace(this.bones.forearmL, WORLD_Z, -0.06 * S);
      this.rotateInRootSpace(this.bones.forearmR, WORLD_Z, 0.06 * S);
      this.rotateInRootSpace(this.bones.forearmL, WORLD_X, -0.10);
      this.rotateInRootSpace(this.bones.forearmR, WORLD_X, -0.10);
      if (this.keqingTailL) {
        this.rotateInRootSpace(this.keqingTailL, WORLD_Y, -0.54);
        this.rotateInRootSpace(this.keqingTailL, WORLD_X, -0.58);
      }
      if (this.keqingTipL) {
        this.rotateInRootSpace(this.keqingTipL, WORLD_Y, 0.40);
      }
      if (this.keqingTailR) {
        this.rotateInRootSpace(this.keqingTailR, WORLD_Y, -0.45);
        this.rotateInRootSpace(this.keqingTailR, WORLD_X, 0.20);
      }
      if (this.keqingHemGrid) {
        this.translateInRootSpace(this.keqingHemGrid, -0.004, 0.015, 0);
      }
      if (this.bones.hips) {
        this.rotateInRootSpace(this.bones.hips, WORLD_Y, -0.05);
      }
      // torso-align tuning
      if (this.bones.spine) {
        this.translateInRootSpace(this.bones.spine, 0.010, 0, 0);
      }
      if (this.bones.head) {
        this.translateInRootSpace(this.bones.head, 0.0335, -0.001, 0);
      }
      // head-align tuning
      if (this.bones.head) {
        this.rotateInRootSpace(this.bones.head, WORLD_X, 0.12);
      }
    }

    // 3. Organic alive idle breathing & subtle contrapposto poise
    //    (Non-bind rigs already have an elegant showcase stance, so keep idle offsets gentle!)
    const idleFade = 1 - walk;
    const poseAmp = this.isKeqingBindPose ? 1.0 : 0.42;

    let hipsBob = breathOut.hipsBobY * idleFade;
    let hipsSwayX = sway * 0.005 * idleFade * poseAmp;
    let hipsRoll = sway * 0.018 * idleFade * poseAmp;
    let hipsYaw = 0;
    let spinePitch = breathOut.spinePitch + 0.010 * idleFade * poseAmp;
    let spineRoll = (0.022 * poseAmp + sway * 0.022) * idleFade;
    let chestPitch = breathOut.chestPitch;
    let chestYaw = (-0.032 * poseAmp + sway2 * 0.032) * idleFade;
    let chestRoll = 0;

    let neckYaw = this.gazeYaw * 0.36;
    let neckPitch = this.gazePitch * 0.34;
    let headYaw = this.gazeYaw * 0.64;
    let headPitch = this.gazePitch * 0.66 + breathOut.headCounterPitch;
    let headRoll = (-0.024 * poseAmp + sway * 0.028) * idleFade;

    // Outward conventions: armLOutward > 0 raises LEFT arm outward/upward; armROutward > 0 raises RIGHT arm outward/upward!
    let armLOutward = (-0.03 * poseAmp + breathOut.armOutward) * idleFade;
    let armROutward = (-0.03 * poseAmp + breathOut.armOutward) * idleFade;
    let armLPitch = (0.025 + sway * 0.022) * idleFade * poseAmp;
    let armRPitch = (-0.02 - sway * 0.022) * idleFade * poseAmp;
    let forearmLPitch = -0.09 * idleFade * poseAmp;
    let forearmRPitch = -0.10 * idleFade * poseAmp;
    let forearmLWave = 0;
    let forearmRWave = 0;

    let thighLPitch = 0;
    let thighRPitch = 0;
    let calfLPitch = 0;
    let calfRPitch = 0;
    let footLPitch = 0;
    let footRPitch = 0;
    const changing=actId==='take-off-shoes'||actId==='put-on-shoes';
    const motion=changing?shoeMotion(actU,actId==='take-off-shoes'):null;
    let squat=0;
    let travel=0,sideL=0,sideR=0,toeL=0,toeR=0;
    let wristL=0,wristR=0;

    // Head-petting tender lean-in response
    if (this.petHeadSmooth > 0.01) {
      const p = this.petHeadSmooth;
      const side = THREE.MathUtils.clamp(input.petHeadSide ?? 0, -1, 1);
      headPitch -= 0.09 * p; // gently nestle upward toward petting hand
      headRoll += (side * 0.16 + Math.sin(this.time * 4.2) * 0.06) * p;
      spineRoll += side * 0.04 * p;
      chestPitch -= 0.03 * p;
    }

    // Fabric pull never drives body bones: cloth and hair respond through their
    // own spring nodes / shader shells, so dragging a garment leaves the body
    // pose untouched.

    // Autonomous idle micro-behaviors
    let microWinkR = 0;
    if (this.activeMicro) {
      const mu = this.activeMicro.elapsed / this.activeMicro.duration;
      const mEnv = envelope(mu, 0.24, 0.30);
      const d = this.activeMicro.dir;
      switch (this.activeMicro.kind) {
        case 'look-around': {
          const follow=envelope(mu,.39,.35);
          headYaw+=d*(.32*mEnv-.11*follow);
          neckYaw+=d*.08*follow;
          headPitch+=.065*Math.sin(mu*2*Math.PI)*mEnv;
          chestYaw+=d*.105*follow;
          headRoll-=d*.049*follow;
          break;
        }
        case 'loosen-wrist': {
          const lift=envelope(mu,.37,.24),curl=Math.sin(mu*3*Math.PI-.7)*mEnv;
          armROutward+=.14*mEnv;
          forearmRPitch-=.64*lift;
          wristR+=.35*curl;
          headPitch+=.16*lift;
          headYaw-=S*.13*lift;
          break;
        }
        case 'glance-tilt':
          headRoll += 0.13 * d * mEnv;
          headYaw += 0.14 * d * mEnv;
          chestYaw += 0.05 * d * mEnv;
          break;
        case 'gentle-wink':
          headRoll += 0.11 * mEnv;
          headPitch -= 0.04 * mEnv;
          microWinkR = mEnv;
          break;
        case 'graceful-shift':
          hipsSwayX += .016*d*mEnv;
          hipsRoll -= .029*d*mEnv;
          spineRoll += 0.045 * d * mEnv;
          chestYaw -= 0.06 * d * mEnv;
          armROutward += 0.08 * mEnv;
          forearmRPitch -= 0.18 * mEnv;
          break;
        case 'hand-sway':
          armLPitch -= 0.14 * mEnv;
          forearmLPitch -= 0.22 * mEnv;
          headRoll -= 0.07 * mEnv;
          break;
        case 'breath-sigh':
          chestPitch -= 0.045 * mEnv;
          headPitch -= 0.03 * mEnv;
          armLOutward += 0.04 * mEnv;
          armROutward += 0.04 * mEnv;
          break;
      }
    }

    this.spinExtraYaw = 0;

    // 4. Foot-locked bipedal locomotion (Walk / Jog / Run / Stopping / Landing)
    if (loco) {
      hipsBob += loco.hipsBobY * (this.legLength / 0.82);
      hipsSwayX += S * loco.hipsSwayX;
      hipsRoll += S * loco.hipsRoll;
      hipsYaw += S * loco.hipsYaw;
      spinePitch += loco.spinePitch;
      spineRoll += S * loco.spineRoll;
      chestPitch += loco.chestPitch;
      chestYaw += S * loco.chestYaw;
      chestRoll += S * loco.chestRoll;
      // Keep head level and gaze stabilized against torso roll/yaw/lean
      headRoll -= S * (loco.hipsRoll + loco.spineRoll + loco.chestRoll) * 0.78;
      headYaw -= S * (loco.hipsYaw + loco.chestYaw) * 0.62;
      thighLPitch += loco.thighLPitch;
      thighRPitch += loco.thighRPitch;
      // Compensate pelvis roll on both hips and add clinical midline hip adduction (with anti-crossing)
      sideL += -loco.hipsRoll * 0.85 - loco.thighLAdduct * 0.55;
      sideR += loco.hipsRoll * 0.85 - loco.thighRAdduct * 0.55;
      calfLPitch += loco.calfLPitch;
      calfRPitch += loco.calfRPitch;
      footLPitch += loco.footLPitch;
      footRPitch += loco.footRPitch;
      armLPitch += loco.upperArmLPitch;
      armRPitch += loco.upperArmRPitch;
      armLOutward += loco.upperArmLOutward;
      armROutward += loco.upperArmROutward;
      forearmLPitch += loco.forearmLPitch;
      forearmRPitch += loco.forearmRPitch;
      const wristDelay = Math.cos(phase - 0.88) * walk;
      wristL += 0.085 * wristDelay;
      wristR -= 0.085 * wristDelay;
      // Keep head naturally proud and looking forward during jog/run lean
      headPitch -= (loco.spinePitch + loco.chestPitch) * 0.88;
    } else if (walk > 0.02) {
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      thighLPitch += s * 0.34 * walk;
      thighRPitch += -s * 0.34 * walk;
      calfLPitch += Math.max(0, -c) * 0.42 * walk;
      calfRPitch += Math.max(0, c) * 0.42 * walk;
      armLPitch += -s * 0.26 * walk;
      armRPitch += s * 0.26 * walk;
      armLOutward += 0.08 * walk;
      armROutward += 0.08 * walk;
      chestYaw += s * 0.08 * walk;
      spinePitch += 0.05 * walk;
    }

    // Dragged pose: dangling playfully with gentle kicking legs & balanced raised arms
    if (input.dragged) {
      const d = Math.sin(this.time * 5.8);
      thighLPitch += -0.18 + d * 0.14;
      thighRPitch += -0.18 - d * 0.14;
      calfLPitch += 0.42 - d * 0.16;
      calfRPitch += 0.42 + d * 0.16;
      footLPitch += 0.28;
      footRPitch += 0.28;
      armLOutward += 0.36;
      armROutward += 0.36;
      armLPitch -= 0.16;
      armRPitch -= 0.16;
      forearmLPitch -= 0.35;
      forearmRPitch -= 0.35;
      headRoll += d * 0.08;
      headPitch += 0.08;
    }

    // 5. Expressive, anatomically chirality-safe named actions (with anticipation + follow-through)
    let actionWink = 0;
    if (actId) {
      const env = envelope(actU, 0.16, 0.24);
      if (dance && this.activeAction) {
        const key=sampleDance(dance,this.activeAction.elapsed);
        this.spinExtraYaw=key('turn');
        hipsSwayX+=key('sway'); travel=key('travel');
        chestYaw+=key('twist'); spinePitch+=key('lean'); spineRoll+=key('roll');
        headYaw=headYaw*.22+key('look'); headRoll+=key('tilt');
        armLPitch+=key('reachL'); armRPitch+=key('reachR');
        armLOutward+=key('openL'); armROutward+=key('openR');
        forearmLPitch+=key('elbowL'); forearmRPitch+=key('elbowR');
        forearmLWave+=key('waveL'); forearmRWave+=key('waveR');
        thighLPitch+=key('hipL'); thighRPitch+=key('hipR');
        calfLPitch+=key('kneeL'); calfRPitch+=key('kneeR');
        footLPitch+=key('ankleL'); footRPitch+=key('ankleR');
        sideL=key('sideL'); sideR=key('sideR'); toeL=key('toeL'); toeR=key('toeR');
        const beat=this.activeAction.elapsed*dance.bpm/60;
        wristL=.20*Math.sin(beat*Math.PI-.6)*env;
        wristR=-wristL;
      }
      switch (actId) {
        case 'entrance': {
          const turn=1-smoothstep(.02,.50,actU);
          const dip=envelope(actU,.16,.61)*(1-smoothstep(.18,.46,actU));
          const offer=envelope(actU,.43,.36);
          this.spinExtraYaw=(S*.42)*turn;
          spinePitch+=.13*dip;
          chestYaw+=.12*turn;
          headPitch+=.18*dip-.055*offer;
          headRoll-=.085*offer;
          armLOutward+=.34*offer;
          armROutward+=.55*offer;
          forearmRPitch-=.56*offer;
          forearmRWave+=.32*offer;
          wristR+=.34*Math.sin(actU*Math.PI*4)*offer;
          break;
        }
        case 'wave': {
          // Raise right upper arm ~72° outward & slightly forward, bend forearm upward beside face, and wave gently!
          const waveOsc = Math.sin(actU * Math.PI * 6.5);
          armROutward += 1.22 * env;
          armRPitch -= 0.36 * env;
          forearmRPitch -= 0.24 * env;
          forearmRWave += (0.86 + waveOsc * 0.32) * env;
          armLOutward += 0.06 * env;
          headRoll -= 0.13 * env;
          chestYaw -= 0.08 * env;
          spineRoll -= 0.04 * env;
          break;
        }
        case 'wink-tilt': {
          const wEnv = envelope(actU, 0.20, 0.25);
          headRoll += 0.24 * wEnv;
          headPitch -= 0.05 * wEnv;
          spineRoll += 0.05 * wEnv;
          armROutward += 0.58 * wEnv;
          armRPitch -= 0.48 * wEnv;
          forearmRPitch -= 1.05 * wEnv;
          armLPitch += 0.08 * wEnv;
          actionWink = wEnv;
          break;
        }
        case 'nod': {
          const nodOsc = Math.sin(actU * Math.PI * 4.0);
          headPitch += Math.max(0, nodOsc) * 0.28 * env;
          neckPitch += Math.max(0, nodOsc) * 0.10 * env;
          chestPitch += Math.max(0, nodOsc) * 0.04 * env;
          break;
        }
        case 'shake': {
          const shOsc = Math.sin(actU * Math.PI * 5.0);
          headYaw += shOsc * 0.34 * env;
          neckYaw += shOsc * 0.12 * env;
          break;
        }
        case 'bow': {
          const bEnv = envelope(actU, 0.25, 0.30);
          spinePitch += 0.28 * bEnv;
          chestPitch += 0.24 * bEnv;
          headPitch += 0.16 * bEnv;
          armLPitch += 0.12 * bEnv;
          armRPitch += 0.12 * bEnv;
          armLOutward += 0.10 * bEnv;
          armROutward += 0.10 * bEnv;
          break;
        }
        case 'cheer': {
          // Anticipation dip -> joyous twin-arm raise + 2 crisp little hops!
          const antic = actU < 0.14 ? Math.sin((actU / 0.14) * Math.PI) : 0;
          const hop = actU > 0.14 ? Math.abs(Math.sin(((actU - 0.14) / 0.86) * Math.PI * 2.0)) * env : 0;
          armLOutward += 1.65 * env;
          armROutward += 1.65 * env;
          armLPitch -= 0.26 * env;
          armRPitch -= 0.26 * env;
          forearmLPitch -= 0.22 * env;
          forearmRPitch -= 0.22 * env;
          hipsBob += hop * 0.068 - antic * 0.032;
          calfLPitch += antic * 0.24 + hop * 0.18;
          calfRPitch += antic * 0.24 + hop * 0.18;
          headPitch -= 0.12 * env;
          spineRoll += Math.sin(actU * Math.PI * 3.0) * 0.05 * env;
          break;
        }
        case 'think': {
          const tEnv = envelope(actU, 0.20, 0.25);
          headRoll += 0.20 * tEnv;
          headYaw += 0.15 * tEnv;
          headPitch -= 0.06 * tEnv;
          armRPitch -= 0.56 * tEnv;
          armROutward += 0.24 * tEnv;
          forearmRPitch -= 1.08 * tEnv;
          break;
        }
        case 'shy': {
          const sEnv = envelope(actU, 0.20, 0.28);
          const swayShy = Math.sin(actU * Math.PI * 3.0);
          headPitch += 0.18 * sEnv;
          headRoll += (-0.14 + swayShy * 0.08) * sEnv;
          chestPitch += 0.07 * sEnv;
          spineRoll += swayShy * 0.045 * sEnv;
          armLPitch -= 0.22 * sEnv;
          armRPitch -= 0.22 * sEnv;
          armLOutward += 0.08 * sEnv;
          armROutward += 0.08 * sEnv;
          forearmLPitch -= 0.62 * sEnv;
          forearmRPitch -= 0.62 * sEnv;
          break;
        }
        case 'relax': {
          const rEnv = envelope(actU, 0.26, 0.32);
          chestPitch -= 0.13 * rEnv;
          headPitch -= 0.10 * rEnv;
          armLOutward += 0.42 * rEnv;
          armROutward += 0.42 * rEnv;
          forearmLPitch -= 0.18 * rEnv;
          forearmRPitch -= 0.18 * rEnv;
          hipsBob += 0.014 * rEnv;
          break;
        }
        case 'pet-happy': {
          const pEnv = envelope(actU, 0.16, 0.28);
          headRoll += Math.sin(actU * Math.PI * 3.5) * 0.16 * pEnv;
          headPitch -= 0.09 * pEnv;
          spineRoll += Math.sin(actU * Math.PI * 3.5) * 0.04 * pEnv;
          armLOutward += 0.10 * pEnv;
          armROutward += 0.10 * pEnv;
          break;
        }
        case 'cloth-fury': {
          // Anger burst: brief coiled crouch, then stomping, fists clenched and
          // arms flung wide while the shoulders tremble with fury.
          const coil = actU < 0.10 ? Math.sin((actU / 0.10) * Math.PI) : 0;
          const blast = smoothstep(0.08, 0.20, actU) * (1 - smoothstep(0.80, 1.0, actU));
          const shake = Math.sin(actU * Math.PI * 15.0) * blast;
          const stomp = Math.sin(actU * Math.PI * 7.0) * blast;
          hipsBob -= coil * 0.030;
          hipsBob += Math.abs(stomp) * 0.018 * blast;
          hipsSwayX += shake * 0.012 * blast;
          spinePitch += 0.05 * blast - coil * 0.04;
          chestPitch += 0.07 * blast - coil * 0.05;
          chestRoll += shake * 0.035 * blast;
          spineRoll += shake * 0.022 * blast;
          headPitch -= 0.14 * blast;
          headRoll += Math.sin(actU * Math.PI * 11.0) * 0.05 * blast;
          armLOutward += 0.72 * blast;
          armROutward += 0.72 * blast;
          armLPitch += 0.10 * blast + shake * 0.045;
          armRPitch += 0.10 * blast - shake * 0.045;
          forearmLPitch -= 0.86 * blast;
          forearmRPitch -= 0.86 * blast;
          calfLPitch += Math.max(0, stomp) * 0.12 * blast;
          calfRPitch += Math.max(0, -stomp) * 0.12 * blast;
          thighLPitch -= Math.max(0, stomp) * 0.06 * blast;
          thighRPitch -= Math.max(0, -stomp) * 0.06 * blast;
          break;
        }
        case 'fabric-react': {
          // Playful surprised glance down + gently holding skirt hem
          const fEnv = envelope(actU, 0.14, 0.30);
          headPitch += 0.26 * fEnv;
          headRoll -= 0.14 * fEnv;
          armLPitch -= 0.16 * fEnv;
          armRPitch -= 0.16 * fEnv;
          armLOutward += 0.14 * fEnv;
          armROutward += 0.14 * fEnv;
          forearmLPitch -= 0.34 * fEnv;
          forearmRPitch -= 0.34 * fEnv;
          break;
        }
        case 'squat':
        case 'take-off-shoes':
        case 'put-on-shoes': {
          const bend=motion?.bend??(smoothstep(.02,.43,actU)*(1-smoothstep(.56,.98,actU)));
          const shift=motion?motion.negative-motion.positive:0;
          const lean=smoothstep(0,.22,actU)*(1-smoothstep(.72,1,actU));
          squat=bend;
          // Sit the pelvis back before loading one foot. The other ankle
          // stays in its authored position in character space.
          hipsBob-=this.legLength*(changing ? .46 : .32)*bend;
          travel-=this.legLength*(changing ? .185 : .215)*bend;
          hipsSwayX+=shift*.032;
          hipsRoll-=shift*.042;
          spinePitch+=(changing ? .86 : .27)*lean;
          chestPitch+=(changing ? .44 : .17)*bend;
          headPitch+=(changing ? -.29 : -.26)*bend;
          chestRoll+=shift*.21;
          armLOutward+=.095*bend;
          armROutward+=.095*bend;
          armLPitch-=(changing ? .62 : 1.24)*lean;
          armRPitch-=(changing ? .62 : 1.24)*lean;
          forearmLPitch-=.23*bend;
          forearmRPitch-=.23*bend;
          break;
        }
        case 'stocking-pull': {
          // Quick glance down and a gentle tug at the stocking with the right hand.
          const pEnv = envelope(actU, 0.18, 0.32);
          const tug = Math.sin(actU * Math.PI * 3.0) * 0.5 + 0.5;
          headPitch += 0.22 * pEnv;
          headRoll -= 0.10 * pEnv;
          chestPitch += 0.06 * pEnv;
          spineRoll -= 0.03 * pEnv;
          armRPitch -= (0.42 + 0.12 * tug) * pEnv;
          forearmRPitch -= 0.38 * pEnv;
          armLPitch -= 0.16 * pEnv;
          // Keep the support pose unchanged throughout the tug.
          break;
        }
        case 'stocking-take-off':
        case 'stocking-put-on': {
          // Deep bend, hands sweep down the thighs/calves rolling the stocking off or smoothing it on.
          const takingOff = actId === 'stocking-take-off';
          const bend = smoothstep(0.02, 0.24, actU) * (1 - smoothstep(0.76, 0.98, actU));
          const roll = smoothstep(0.12, 0.72, actU) * (1 - smoothstep(0.76, 0.96, actU));
          squat=bend;
          hipsBob-=this.legLength*.32*bend;
          travel-=this.legLength*.17*bend;
          spinePitch += 0.42 * bend;
          chestPitch += 0.34 * bend;
          headPitch += 0.20 * bend;
          thighLPitch -= 0.70 * bend;
          thighRPitch -= 0.70 * bend;
          calfLPitch += 1.22 * bend;
          calfRPitch += 1.22 * bend;
          footLPitch -= 0.44 * bend;
          footRPitch -= 0.44 * bend;
          const stroke = takingOff
            ? smoothstep(0.12, 0.70, actU)
            : 1 - smoothstep(0.12, 0.70, actU);
          const armReach = 0.58 + 0.48 * stroke;
          const slideOsc = Math.sin(actU * Math.PI * 10.0) * 0.10 * roll;
          armRPitch -= (armReach + slideOsc) * bend * 1.05;
          armLPitch -= (armReach - slideOsc) * bend * 0.95;
          armROutward += 0.13 * bend;
          armLOutward += 0.13 * bend;
          forearmRPitch -= 0.22 * stroke * bend;
          forearmLPitch -= 0.22 * stroke * bend;
          if (takingOff) {
            // Final playful flick as the stocking slips past the toes.
            const flick = smoothstep(0.66, 0.82, actU) * (1 - smoothstep(0.86, 0.98, actU));
            thighRPitch -= 0.18 * flick;
            calfRPitch += 0.34 * flick;
            footRPitch += 0.22 * flick;
            headRoll -= 0.07 * flick;
          } else {
            const settle = smoothstep(0.5, 0.86, actU);
            spinePitch -= 0.04 * settle * bend;
            headRoll += 0.05 * settle;
          }
          break;
        }
        case 'spin': {
          const eased = smoothstep(0.05, 0.95, actU);
          this.spinExtraYaw = eased * Math.PI * 2;
          armLOutward += 0.38 * env;
          armROutward += 0.38 * env;
          forearmLPitch -= 0.22 * env;
          forearmRPitch -= 0.22 * env;
          break;
        }
        case 'ult-electro': {
          // Anticipation crouch -> explosive lightning cross-slash -> poised finish
          const charge = smoothstep(0.0, 0.16, actU) * (1 - smoothstep(0.18, 0.30, actU));
          const burst = smoothstep(0.18, 0.32, actU) * (1 - smoothstep(0.76, 0.98, actU));
          const slashSpin = smoothstep(0.20, 0.56, actU);
          this.spinExtraYaw = slashSpin * Math.PI * 2;
          hipsBob += -0.045 * charge + 0.025 * burst;
          spinePitch += 0.18 * charge - 0.10 * burst;
          chestYaw += -0.35 * charge + 0.28 * burst;
          headPitch -= 0.12 * burst;
          armROutward += 0.42 * charge + 1.42 * burst;
          armLOutward += 0.30 * charge + 0.92 * burst;
          armRPitch -= 0.65 * burst;
          armLPitch -= 0.32 * burst;
          forearmRPitch -= 0.45 * charge + 0.18 * burst;
          forearmLPitch -= 0.55 * charge + 0.38 * burst;
          thighLPitch -= 0.24 * charge;
          thighRPitch -= 0.24 * charge;
          calfLPitch += 0.42 * charge;
          calfRPitch += 0.42 * charge;
          break;
        }
        case 'ult-eclipse': {
          // Calm crimson-eclipse draw -> sweeping horizontal iaido cut
          const draw = smoothstep(0.02, 0.26, actU) * (1 - smoothstep(0.34, 0.50, actU));
          const cut = smoothstep(0.34, 0.48, actU) * (1 - smoothstep(0.78, 0.98, actU));
          hipsYaw += -0.34 * draw + 0.38 * cut;
          chestYaw += -0.28 * draw + 0.42 * cut;
          spinePitch += 0.12 * draw - 0.06 * cut;
          headYaw += 0.24 * draw - 0.28 * cut;
          armRPitch -= 0.52 * draw + 0.88 * cut;
          armROutward += 0.22 * draw + 1.25 * cut;
          armLPitch -= 0.36 * draw;
          armLOutward += 0.55 * cut;
          forearmRPitch -= 0.85 * draw + 0.14 * cut;
          forearmLPitch -= 0.72 * draw + 0.30 * cut;
          break;
        }
        case 'ult-hydro': {
          // Joyful Fontainian spotlight twirl & dual-arm starlight flourish
          const bloom = envelope(actU, 0.14, 0.22);
          const twirl = smoothstep(0.10, 0.62, actU);
          this.spinExtraYaw = twirl * Math.PI * 2;
          hipsBob += Math.sin(actU * Math.PI * 2) * 0.025 * bloom;
          chestPitch -= 0.12 * bloom;
          headRoll += Math.sin(actU * Math.PI * 3) * 0.14 * bloom;
          armLOutward += (1.15 + 0.25 * Math.sin(actU * Math.PI * 4)) * bloom;
          armROutward += (1.15 - 0.25 * Math.sin(actU * Math.PI * 4)) * bloom;
          armLPitch -= 0.38 * bloom;
          armRPitch -= 0.38 * bloom;
          forearmLPitch -= 0.45 * bloom;
          forearmRPitch -= 0.45 * bloom;
          forearmLWave += 0.42 * Math.sin(actU * Math.PI * 5) * bloom;
          forearmRWave -= 0.42 * Math.sin(actU * Math.PI * 5) * bloom;
          break;
        }
        case 'ult-sakura': {
          // Graceful shrine maiden foxfire summoning sway
          const summon = envelope(actU, 0.18, 0.24);
          const swayS = Math.sin(actU * Math.PI * 3.0);
          hipsSwayX += swayS * 0.032 * summon;
          hipsRoll += swayS * 0.06 * summon;
          chestYaw -= swayS * 0.22 * summon;
          headRoll += swayS * 0.15 * summon;
          headPitch -= 0.08 * summon;
          armROutward += (0.98 + 0.22 * swayS) * summon;
          armLOutward += (0.78 - 0.22 * swayS) * summon;
          armRPitch -= 0.54 * summon;
          armLPitch -= 0.42 * summon;
          forearmRPitch -= 0.72 * summon;
          forearmLPitch -= 0.58 * summon;
          wristR += 0.36 * Math.cos(actU * Math.PI * 6) * summon;
          wristL -= 0.36 * Math.cos(actU * Math.PI * 6) * summon;
          break;
        }
      }
    }

    // Apply core hierarchy parent -> child using chirality-safe axes & 6-DOF nonlinear elastic spine!
    if (this.bones.hips) {
      this.translateInRootSpace(this.bones.hips, hipsSwayX, hipsBob, travel);
      this.rotateInRootSpace(this.bones.hips, WORLD_Z, hipsRoll);
      this.rotateInRootSpace(this.bones.hips, WORLD_Y, hipsYaw);
      if(motion)this.rotateInRootSpace(this.bones.hips, WORLD_X, .22*motion.bend);
    }
    // Expressive per-emotion body micro-language so ALL 6 models (including 0-morph rigs)
    // unmistakably convey angry, shy, proud, pouty, sad, playful, lovestruck & exasperated states!
    if (!dance && !changing && !input.dragged) {
      const eName = this.expression.name;
      const eW = this.expression.name === '安然' ? 0 : 1;
      if (eW > 0) {
        switch (eName) {
          case '开心':
            headPitch -= 0.04;
            headRoll += 0.06 * Math.sin(this.time * 2.1);
            chestPitch -= 0.03;
            break;
          case '得意':
            headPitch -= 0.11;
            headRoll -= 0.06;
            chestPitch -= 0.07;
            armLOutward += 0.08;
            armROutward += 0.08;
            break;
          case '调皮':
            headRoll += 0.14;
            headYaw += 0.08;
            microWinkR = Math.max(microWinkR, 0.72);
            break;
          case '温柔':
            headRoll += 0.09;
            headPitch += 0.03;
            chestPitch += 0.02;
            break;
          case '害羞':
            headPitch += 0.12;
            headRoll -= 0.12;
            headYaw += 0.10;
            chestPitch += 0.05;
            armLOutward -= 0.04;
            armROutward -= 0.04;
            break;
          case '好奇':
            headRoll += 0.18;
            headPitch -= 0.03;
            break;
          case '惊讶':
            headPitch -= 0.09;
            chestPitch -= 0.08;
            armLOutward += 0.14;
            armROutward += 0.14;
            break;
          case '专注':
            headPitch += 0.06;
            chestPitch += 0.04;
            break;
          case '困倦':
            headPitch += 0.13 + Math.sin(this.time * 1.1) * 0.04;
            headRoll += 0.10;
            chestPitch += 0.06;
            break;
          case '委屈':
            headPitch += 0.14;
            headRoll += 0.08;
            chestPitch += 0.07;
            break;
          case '难过':
            headPitch += 0.19;
            chestPitch += 0.11;
            hipsBob -= 0.015;
            break;
          case '生气':
            headPitch += 0.07;
            headYaw -= 0.06;
            chestPitch -= 0.05;
            armLOutward += 0.12;
            armROutward += 0.12;
            break;
          case '傲娇':
            headYaw -= 0.28 * S;
            headPitch -= 0.06;
            headRoll -= 0.08 * S;
            chestYaw -= 0.08 * S;
            break;
          case '无语':
            headPitch += 0.05;
            headRoll -= 0.08;
            chestPitch += 0.05;
            break;
          case '心动':
            headPitch -= 0.05;
            headRoll += 0.11 + Math.sin(this.time * 2.8) * 0.04;
            chestPitch += 0.03;
            break;
        }
      }
    }

    // 6-DOF nonlinear cubic stiffness spine distribution (human-in-motion.ai `ee()` solver)
    const elastic = this.elasticSpine.solve({
      spinePitch,
      chestPitch,
      neckPitch,
      spineRoll,
      chestRoll,
      neckRoll: 0,
      chestYaw,
      neckYaw,
    });
    this.rotateInRootSpace(this.bones.spine, WORLD_X, elastic.spinePitch);
    this.rotateInRootSpace(this.bones.spine, WORLD_Y, elastic.spineYaw);
    this.rotateInRootSpace(this.bones.spine, WORLD_Z, elastic.spineRoll);
    this.rotateInRootSpace(this.bones.chest, WORLD_X, elastic.chestPitch);
    this.rotateInRootSpace(this.bones.chest, WORLD_Y, elastic.chestYaw);
    this.rotateInRootSpace(this.bones.chest, WORLD_Z, elastic.chestRoll);
    this.rotateInRootSpace(this.bones.neck, WORLD_Y, elastic.neckYaw);
    this.rotateInRootSpace(this.bones.neck, WORLD_X, elastic.neckPitch);
    this.rotateInRootSpace(this.bones.neck, WORLD_Z, elastic.neckRoll);
    this.rotateInRootSpace(this.bones.head, WORLD_Y, headYaw);
    this.rotateInRootSpace(this.bones.head, WORLD_X, headPitch);
    this.rotateInRootSpace(this.bones.head, WORLD_Z, headRoll);

    // Natural scapulohumeral clavicle elevation + exertion-coupled breathing clavicle lift
    const clavBreath = breathOut.clavicleLift;
    const clavL = (armLOutward > 0.34 ? (armLOutward - 0.34) * 0.22 : 0) + clavBreath;
    const clavR = (armROutward > 0.34 ? (armROutward - 0.34) * 0.22 : 0) + clavBreath;
    if (Math.abs(clavL) > 1e-4) this.rotateInRootSpace(this.bones.clavicleL, WORLD_Z, clavL * S);
    if (Math.abs(clavR) > 1e-4) this.rotateInRootSpace(this.bones.clavicleR, WORLD_Z, -clavR * S);

    // Outward arm elevation: left arm at +X*S raises by +Z*S; right arm at -X*S raises by -Z*S!
    this.rotateInRootSpace(this.bones.upperArmL, WORLD_Z, armLOutward * S);
    this.rotateInRootSpace(this.bones.upperArmL, WORLD_X, armLPitch);
    this.rotateInRootSpace(this.bones.upperArmR, WORLD_Z, -armROutward * S);
    this.rotateInRootSpace(this.bones.upperArmR, WORLD_X, armRPitch);
    this.rotateInRootSpace(this.bones.forearmL, WORLD_X, forearmLPitch);
    this.rotateInRootSpace(this.bones.forearmL, WORLD_Z, forearmLWave * S);
    this.rotateInRootSpace(this.bones.forearmR, WORLD_X, forearmRPitch);
    this.rotateInRootSpace(this.bones.forearmR, WORLD_Z, -forearmRWave * S);

    this.rotateInRootSpace(this.bones.handL,WORLD_Z,S*wristL);
    this.rotateInRootSpace(this.bones.handR,WORLD_Z,-S*wristR);
    this.rotateInRootSpace(this.bones.thighL,WORLD_Z,S*sideL);
    this.rotateInRootSpace(this.bones.thighR,WORLD_Z,-S*sideR);
    this.rotateInRootSpace(this.bones.footL,WORLD_Y,S*toeL);
    this.rotateInRootSpace(this.bones.footR,WORLD_Y,-S*toeR);
    this.rotateInRootSpace(this.bones.thighL, WORLD_X, thighLPitch);
    this.rotateInRootSpace(this.bones.thighR, WORLD_X, thighRPitch);
    this.rotateInRootSpace(this.bones.calfL, WORLD_X, calfLPitch);
    this.rotateInRootSpace(this.bones.calfR, WORLD_X, calfRPitch);
    this.rotateInRootSpace(this.bones.footL, WORLD_X, footLPitch);
    this.rotateInRootSpace(this.bones.footR, WORLD_X, footRPitch);

    const plant=walk<=.02 && (!loco||loco.gait==='idle') && (!actId||actId==='squat'||changing||squat>0);
    if((plant||walk>.02||squat>0)&&!input.dragged&&!dance){
      for(const {leg,left,arm} of this.legs){
        const lift=motion?(leg.side>0?motion.positive:motion.negative):0;
        leg.placeFoot(walk,squat,lift,left?thighLPitch:thighRPitch,left?calfLPitch:calfRPitch,left?footLPitch:footRPitch,plant);
        if(motion)arm?.reachFor(leg,(leg.side>0?motion.reachPositive:motion.reachNegative));
      }
    }

    // Smooth cross-fade blending on core bones so gait/action transitions never snap abruptly
    if (this.hasPrevFrame && dt > 0) {
      const blendK = 1 - Math.exp(-dt * (dance?29:15+walk*34));
      for (const b of this.coreBones) {
        const pq = this.prevQuats.get(b);
        if (pq) {
          pq.slerp(b.quaternion, blendK);
          b.quaternion.copy(pq);
        }
        if (b === this.bones.hips) {
          const pp = this.prevPos.get(b);
          if (pp) {
            pp.lerp(b.position, blendK);
            b.position.copy(pp);
          }
        }
      }
    } else {
      for (const b of this.coreBones) {
        this.prevQuats.get(b)?.copy(b.quaternion);
        this.prevPos.get(b)?.copy(b.position);
      }
      this.hasPrevFrame = true;
    }

    // 6. Unified XPBD skirt grid, 7-joint ribbons & articulated cloth/hair/sleeve chains for all 6 characters.
    const turnVel = THREE.MathUtils.clamp(loco ? loco.turnVelocity : (input.turnVelocity ?? 0), -8, 8);
    const forwardImpulse = loco ? loco.forwardImpulse : 0;
    const spinBoost = actId === 'spin' ? 2.6 * envelope(actU, 0.12, 0.24) : 0;
    const windMul = THREE.MathUtils.clamp(input.windStrength ?? 0.29, 0, 2.5);
    const runAirflow = walk * (0.28 + 0.56 * runBlend) + forwardImpulse * 0.22;

    this.clothPhysics.step({
      dt,
      time: this.time,
      windStrength: windMul,
      turnVelocity: turnVel,
      forwardAirflow: runAirflow,
      spinBoost,
      thighLPitch,
      thighRPitch,
      armLeftSign: S,
      walk,
      danceActive: Boolean(dance),
      squat,
      pullForce: input.pullForce,
    });

    this.bundle.setTime(this.time,walk,changing?actU:undefined);

    // 7. Update SDF face light basis from live world head orientation
    this.bundle.root.updateMatrixWorld(true);
    this.bundle.root.getWorldQuaternion(_tmpHeadWorldQ);
    _tmpDeltaQ.setFromAxisAngle(WORLD_Y, headYaw + neckYaw);
    _tmpHeadWorldQ.multiply(_tmpDeltaQ);
    _tmpForward.set(0, 0, 1).applyQuaternion(_tmpHeadWorldQ).normalize();
    _tmpRight.set(1, 0, 0).applyQuaternion(_tmpHeadWorldQ).normalize();
    this.bundle.setHeadBasis(_tmpForward, _tmpRight);

    // 8. Facial BlendShapes (blink, playful wink, expressions, live voice lip-sync)
    this.updateFacialShapes(dt, input.voiceOpen, actId, Math.max(actionWink, microWinkR));
  }

  private updateFacialShapes(dt: number, voiceOpen: number, actId: HumanActionId | null, winkRight: number): void {
    const expr = this.expression.name;
    const blinkVal = this.blinkProgress >= 0 ? Math.sin(this.blinkProgress * Math.PI) : 0;

    const wantBlush =
      expr === '心动' ? 0.96
        : expr === '害羞' || actId === 'shy' || actId === 'fabric-react' || actId === 'stocking-pull' || actId === 'stocking-take-off' || actId === 'take-off-shoes' ? 0.90
          : expr === '傲娇' ? 0.82
            : actId === 'pet-happy' || actId === 'wink-tilt' ? 0.72
              : this.petHeadSmooth > 0.1 ? Math.max(0.45, this.petHeadSmooth * 0.90)
                : expr === '生气' ? 0.48
                  : expr === '委屈' ? 0.42
                    : expr === '开心' || expr === '调皮' ? 0.36
                      : expr === '温柔' ? 0.28
                        : 0.12;
    this.blushLevel += (wantBlush - this.blushLevel) * (1 - Math.exp(-dt * 6));
    this.bundle.setBlush(this.blushLevel);
    this.bundle.setEyeStarVisible(
      expr === '开心' || expr === '心动' || expr === '调皮' || expr === '得意' || actId === 'cheer' || actId === 'wink-tilt',
    );

    const cue = this.cue;
    const accent = cue?.bpm
      ? Math.pow(Math.max(0, Math.cos((cue.time * cue.bpm * Math.PI) / 120)), 12)
      : cue?.id === 'entrance'
        ? Math.sin(cue.u * Math.PI) ** 6
        : undefined;
    const wantSmileEye = accent !== undefined
      ? 0.06 + 0.42 * accent
      : expr === '开心' || expr === '温柔' || actId === 'pet-happy' || actId === 'put-on-shoes' || actId === 'stocking-put-on' || this.petHeadSmooth > 0.35
        ? Math.max(0.72, this.petHeadSmooth * 0.85)
        : expr === '心动' ? 0.38 : 0;
    const wantDrowsyEye = expr === '困倦' || actId === 'relax' ? 0.68 : 0;
    const closeEye = Math.max(blinkVal, wantDrowsyEye);
    const speakMouth = THREE.MathUtils.clamp(voiceOpen, 0, 1);

    for (const mesh of this.bundle.morphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const infl = mesh.morphTargetInfluences;
      if (!dict || !infl) continue;

      for (let i = 0; i < infl.length; i++) {
        infl[i] *= Math.exp(-dt * 12);
      }

      const setShape = (names: string[], weight: number) => {
        if (weight <= 0.005) return;
        for (const n of names) {
          const idx = dict[n];
          if (idx !== undefined) {
            infl[idx] = Math.max(infl[idx], THREE.MathUtils.clamp(weight, 0, 1));
          }
        }
      };

      // Eyes (Genshin/SR morph bank)
      if (winkRight > 0.12 && blinkVal < 0.2) {
        setShape(['Eye_WinkC_R', 'Eye_WinkB_R', 'Eye_WinkA_R'], winkRight);
        setShape(['Blink'], winkRight * 0.42);
      } else if (expr === '生气') {
        setShape(['Eye_Hostility'], 0.85);
      } else if (expr === '无语') {
        setShape(['Eye_Jito'], 0.72);
      } else if (expr === '傲娇') {
        setShape(['Eye_Jito'], 0.56);
        setShape(['Eye_WDown'], 0.22);
      } else if (expr === '委屈') {
        setShape(['Eye_Wail'], 0.72);
      } else if (expr === '难过') {
        setShape(['Eye_WDown'], 0.66);
        setShape(['Eye_Tired'], 0.36);
      } else if (expr === '得意') {
        setShape(['Eye_Ha'], 0.44);
        setShape(['Eye_WDown'], 0.34);
      } else if (expr === '惊讶') {
        setShape(['Eye_WUp'], 0.86);
      } else if (expr === '好奇') {
        setShape(['Eye_WUp'], 0.48);
      } else if (expr === '专注') {
        setShape(['Eye_Jito'], 0.40);
      } else if (expr === '困倦' || actId === 'relax') {
        setShape(['Eye_Tired'], 0.68);
        setShape(['Blink', 'Eye_WinkA_L', 'Eye_WinkA_R'], closeEye * 0.55);
      } else if (expr === '害羞') {
        setShape(['Eye_WDown'], 0.42);
      } else if (expr === '心动') {
        setShape(['Eye_Ha'], 0.45);
        setShape(['Eye_WinkB_L', 'Eye_WinkB_R'], wantSmileEye * 0.6);
      } else if (wantSmileEye > 0.1 && blinkVal < 0.2) {
        setShape(['Eye_WinkB_L', 'Eye_WinkB_R', 'Eye_Happy', 'Eye_Smile'], wantSmileEye * 0.75);
        setShape(['Blink'], wantSmileEye * 0.45);
      } else {
        setShape(['Blink', 'Eye_WinkA_L', 'Eye_WinkA_R', 'Eye_Close'], closeEye);
      }
      if (blinkVal > 0.12 && expr !== '开心' && expr !== '温柔') {
        setShape(['Blink', 'Eye_WinkA_L', 'Eye_WinkA_R'], blinkVal);
      }

      // Brows
      if (expr === '生气') {
        setShape(['Brow_Angry_L', 'Brow_Angry_R'], 0.92);
        setShape(['Brow_Down_L', 'Brow_Down_R'], 0.55);
      } else if (expr === '傲娇') {
        setShape(['Brow_Angry_L', 'Brow_Angry_R'], 0.52);
        setShape(['Brow_Shy_L', 'Brow_Shy_R'], 0.50);
      } else if (expr === '委屈') {
        setShape(['Brow_Trouble_L', 'Brow_Trouble_R'], 0.72);
        setShape(['Brow_Squeeze_L', 'Brow_Squeeze_R'], 0.46);
      } else if (expr === '难过') {
        setShape(['Brow_Trouble_L', 'Brow_Trouble_R'], 0.70);
      } else if (expr === '无语') {
        setShape(['Brow_Down_L', 'Brow_Down_R'], 0.58);
      } else if (expr === '害羞' || actId === 'fabric-react') {
        setShape(['Brow_Shy_L', 'Brow_Shy_R'], 0.88);
        setShape(['Brow_Trouble_L', 'Brow_Trouble_R'], 0.42);
      } else if (expr === '心动') {
        setShape(['Brow_Smily_L', 'Brow_Smily_R'], 0.42);
        setShape(['Brow_Shy_L', 'Brow_Shy_R'], 0.62);
      } else if (expr === '惊讶' || expr === '好奇') {
        setShape(['Brow_Up_L', 'Brow_Up_R'], expr === '惊讶' ? 0.88 : 0.55);
      } else if (expr === '得意') {
        setShape(['Brow_Up_L', 'Brow_Up_R'], 0.45);
      } else if (expr === '调皮') {
        setShape(['Brow_Smily_L'], 0.72);
        setShape(['Brow_Up_R'], 0.60);
      } else if (expr === '专注') {
        setShape(['Brow_Down_L', 'Brow_Down_R'], 0.46);
        setShape(['Brow_Angry_L', 'Brow_Angry_R'], 0.25);
      } else if (expr === '困倦') {
        setShape(['Brow_Trouble_L', 'Brow_Trouble_R'], 0.36);
      } else if (expr === '开心' || expr === '温柔' || winkRight > 0.12 || this.petHeadSmooth > 0.25) {
        setShape(['Brow_Smily_L', 'Brow_Smily_R'], 0.38);
      }

      // Mouth
      if (speakMouth > 0.05) {
        setShape(['Mouth_A01', 'Mouth_Open01'], speakMouth * 0.72);
      } else if (expr === '惊讶') {
        setShape(['Mouth_Open01', 'Mouth_Surprise01'], 0.62);
      } else if (expr === '生气') {
        setShape(['Mouth_Fury01', 'Mouth_Angry02'], 0.75);
      } else if (expr === '傲娇') {
        setShape(['Mouth_Angry03', 'Mouth_Line01'], 0.46);
      } else if (expr === '委屈') {
        setShape(['Mouth_Angry01'], 0.50);
      } else if (expr === '难过') {
        setShape(['Mouth_Line02'], 0.62);
      } else if (expr === '无语') {
        setShape(['Mouth_Line01'], 0.78);
      } else if (expr === '得意') {
        setShape(['Mouth_Doya01', 'Mouth_Doya02'], 0.68);
      } else if (expr === '调皮') {
        setShape(['Mouth_Pero01', 'Mouth_Pero02', 'Mouth_Neko01'], 0.62);
      } else if (expr === '心动') {
        setShape(['Mouth_Neko01', 'Mouth_Smile02'], 0.52);
      } else if (expr === '好奇') {
        setShape(['Mouth_A01'], 0.28);
      } else if (expr === '专注') {
        setShape(['Mouth_Line02'], 0.36);
      } else if (expr === '困倦') {
        setShape(['Mouth_Line01'], 0.30);
      } else if (expr === '害羞' || actId === 'fabric-react' || actId === 'stocking-pull' || actId === 'stocking-take-off' || actId === 'take-off-shoes') {
        setShape(['Mouth_Line01', 'Mouth_Smile01'], 0.42);
      } else if (expr === '开心' || expr === '温柔' || actId === 'wink-tilt' || actId === 'put-on-shoes' || actId === 'stocking-put-on' || this.petHeadSmooth > 0.25) {
        setShape(['Mouth_Smile01', 'Mouth_Smile02'], 0.68);
      } else {
        setShape(['Mouth_Smile01'], 0.24);
      }
    }
  }
}
