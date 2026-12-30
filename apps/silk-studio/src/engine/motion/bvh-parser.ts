import * as THREE from 'three';
import type { HumanoidBoneSlot } from '../rig/humanoid.ts';
import type { MotionClip, QuatKeyframe, Vec3Keyframe } from './types.ts';

interface BvhJoint {
  name: string;
  slot: HumanoidBoneSlot | null;
  channels: string[];
  channelOffset: number;
}

const BVH_PATTERNS: [HumanoidBoneSlot, RegExp][] = [
  ['hips', /^(hips|root|pelvis|mixamorig:hips)$/i],
  ['spine', /^(spine|spine1|mixamorig:spine)$/i],
  ['chest', /^(chest|spine2|mixamorig:spine1)$/i],
  ['upperChest', /^(upperchest|spine3|mixamorig:spine2)$/i],
  ['neck', /^(neck|mixamorig:neck)$/i],
  ['head', /^(head|mixamorig:head)$/i],
  ['leftShoulder', /^(leftshoulder|l_shoulder|clavicle_l|mixamorig:leftshoulder)$/i],
  ['leftUpperArm', /^(leftarm|leftupperarm|l_upperarm|mixamorig:leftarm)$/i],
  ['leftLowerArm', /^(leftforearm|leftlowerarm|l_forearm|mixamorig:leftforearm)$/i],
  ['leftHand', /^(lefthand|l_hand|mixamorig:lefthand)$/i],
  ['rightShoulder', /^(rightshoulder|r_shoulder|clavicle_r|mixamorig:rightshoulder)$/i],
  ['rightUpperArm', /^(rightarm|rightupperarm|r_upperarm|mixamorig:rightarm)$/i],
  ['rightLowerArm', /^(rightforearm|rightlowerarm|r_forearm|mixamorig:rightforearm)$/i],
  ['rightHand', /^(righthand|r_hand|mixamorig:righthand)$/i],
  ['leftUpperLeg', /^(leftupleg|leftthigh|leftupperleg|l_thigh|mixamorig:leftupleg)$/i],
  ['leftLowerLeg', /^(leftleg|leftcalf|leftlowerleg|leftshin|l_calf|mixamorig:leftleg)$/i],
  ['leftFoot', /^(leftfoot|l_foot|mixamorig:leftfoot)$/i],
  ['leftToes', /^(lefttoebase|lefttoe|l_toe|mixamorig:lefttoebase)$/i],
  ['rightUpperLeg', /^(rightupleg|rightthigh|rightupperleg|r_thigh|mixamorig:rightupleg)$/i],
  ['rightLowerLeg', /^(rightleg|rightcalf|rightlowerleg|rightshin|r_calf|mixamorig:rightleg)$/i],
  ['rightFoot', /^(rightfoot|r_foot|mixamorig:rightfoot)$/i],
  ['rightToes', /^(righttoebase|righttoe|r_toe|mixamorig:righttoebase)$/i],
];

function matchBvhSlot(name: string): HumanoidBoneSlot | null {
  for (const [slot, rx] of BVH_PATTERNS) {
    if (rx.test(name)) return slot;
  }
  return null;
}

/**
 * Pure TypeScript Biovision Hierarchy (.bvh) Motion Capture Parser.
 * Maps arbitrary Mixamo / CMU / Rokoko BVH skeletons into canonical .lxanim clips.
 */
export function parseBvh(text: string, label = 'Imported BVH Dance', bpm = 120): MotionClip {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const joints: BvhJoint[] = [];
  let totalChannels = 0;
  let currentJoint: BvhJoint | null = null;
  let motionIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === 'MOTION') {
      motionIdx = i;
      break;
    }
    const jm = /^(ROOT|JOINT)\s+(\S+)/.exec(line);
    if (jm) {
      currentJoint = {
        name: jm[2],
        slot: matchBvhSlot(jm[2]),
        channels: [],
        channelOffset: totalChannels,
      };
      joints.push(currentJoint);
      continue;
    }
    const cm = /^CHANNELS\s+(\d+)\s+(.+)$/.exec(line);
    if (cm && currentJoint) {
      const chs = cm[2].trim().split(/\s+/);
      currentJoint.channels = chs;
      totalChannels += chs.length;
    }
  }

  if (motionIdx < 0) throw new Error('BVH missing MOTION section');

  let frameTime = 1 / 30;
  let dataStart = motionIdx + 1;
  for (let i = motionIdx + 1; i < Math.min(lines.length, motionIdx + 6); i++) {
    const ft = /^Frame Time:\s*([0-9.eE+-]+)/i.exec(lines[i]);
    if (ft) {
      frameTime = Math.max(0.004, parseFloat(ft[1]));
      dataStart = i + 1;
      break;
    }
  }

  const rootPos: Vec3Keyframe[] = [];
  const rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  let firstHipPos: [number, number, number] | null = null;
  const qAxis = new THREE.Quaternion();
  const qTotal = new THREE.Quaternion();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);

  let frameIdx = 0;
  for (let i = dataStart; i < lines.length; i++) {
    const vals = lines[i].split(/\s+/).map(Number);
    if (vals.length < totalChannels || Number.isNaN(vals[0])) continue;
    const time = frameIdx * frameTime;
    frameIdx++;

    for (const j of joints) {
      if (!j.slot || j.channels.length === 0) continue;
      let px = 0;
      let py = 0;
      let pz = 0;
      let hasPos = false;
      qTotal.identity();

      for (let c = 0; c < j.channels.length; c++) {
        const ch = j.channels[c];
        const v = vals[j.channelOffset + c] ?? 0;
        if (ch === 'Xposition') { px = v * 0.01; hasPos = true; }
        else if (ch === 'Yposition') { py = v * 0.01; hasPos = true; }
        else if (ch === 'Zposition') { pz = v * 0.01; hasPos = true; }
        else if (ch === 'Xrotation') {
          qAxis.setFromAxisAngle(xAxis, THREE.MathUtils.degToRad(v));
          qTotal.multiply(qAxis);
        } else if (ch === 'Yrotation') {
          qAxis.setFromAxisAngle(yAxis, THREE.MathUtils.degToRad(v));
          qTotal.multiply(qAxis);
        } else if (ch === 'Zrotation') {
          qAxis.setFromAxisAngle(zAxis, THREE.MathUtils.degToRad(v));
          qTotal.multiply(qAxis);
        }
      }

      if (j.slot === 'hips' && hasPos) {
        if (!firstHipPos) firstHipPos = [px, py, pz];
        rootPos.push({ time, v: [px - firstHipPos[0], py - firstHipPos[1], pz - firstHipPos[2]] });
      }
      qTotal.normalize();
      if (!rotations[j.slot]) rotations[j.slot] = [];
      rotations[j.slot]!.push({ time, q: [qTotal.x, qTotal.y, qTotal.z, qTotal.w] });
    }
  }

  return {
    id: `bvh-${Date.now()}`,
    label,
    source: 'bvh',
    duration: Math.max(0.1, (frameIdx - 1) * frameTime),
    bpm,
    loop: true,
    allowAirborne: true,
    rootPos,
    rotations,
    morphs: {},
  };
}
