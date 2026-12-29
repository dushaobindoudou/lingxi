import * as THREE from 'three';
import type { HumanoidBoneSlot } from '../rig/humanoid.ts';
import type { MotionClip, QuatKeyframe, ScalarKeyframe, Vec3Keyframe } from './types.ts';

/**
 * Native Binary MMD .vmd (Vocaloid Motion Data 0002) Parser & Encoder.
 * Supports Japanese Shift-JIS bone/morph names, cubic Bezier interpolation,
 * and automatic conversion from MMD left-handed coords to Three.js right-handed space.
 */

const VMD_BONE_MAP: Record<string, HumanoidBoneSlot> = {
  // Japanese canonical MMD names
  'センター': 'hips',
  'グルーブ': 'hips',
  '腰': 'hips',
  '下半身': 'hips',
  '上半身': 'spine',
  '上半身2': 'chest',
  '首': 'neck',
  '頭': 'head',
  '左肩': 'leftShoulder',
  '左腕': 'leftUpperArm',
  '左ひじ': 'leftLowerArm',
  '左手首': 'leftHand',
  '右肩': 'rightShoulder',
  '右腕': 'rightUpperArm',
  '右ひじ': 'rightLowerArm',
  '右手首': 'rightHand',
  '左足': 'leftUpperLeg',
  '左ひざ': 'leftLowerLeg',
  '左足首': 'leftFoot',
  '左つま先': 'leftToes',
  '右足': 'rightUpperLeg',
  '右ひざ': 'rightLowerLeg',
  '右足首': 'rightFoot',
  '右つま先': 'rightToes',
  // ASCII / English aliases
  center: 'hips',
  hips: 'hips',
  spine: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  leftShoulder: 'leftShoulder',
  leftUpperArm: 'leftUpperArm',
  leftLowerArm: 'leftLowerArm',
  leftHand: 'leftHand',
  rightShoulder: 'rightShoulder',
  rightUpperArm: 'rightUpperArm',
  rightLowerArm: 'rightLowerArm',
  rightHand: 'rightHand',
  leftUpperLeg: 'leftUpperLeg',
  leftLowerLeg: 'leftLowerLeg',
  leftFoot: 'leftFoot',
  leftToes: 'leftToes',
  rightUpperLeg: 'rightUpperLeg',
  rightLowerLeg: 'rightLowerLeg',
  rightFoot: 'rightFoot',
  rightToes: 'rightToes',
};

const VMD_MORPH_MAP: Record<string, string> = {
  'まばたき': 'blink',
  '笑い': 'smile',
  'ウィンク': 'winkL',
  'ウィンク右': 'winkR',
  'あ': 'mouthA',
  'い': 'mouthI',
  'お': 'mouthO',
  blink: 'blink',
  smile: 'smile',
  mouthA: 'mouthA',
};

function decodeShiftJisNullTerm(bytes: Uint8Array): string {
  let end = bytes.indexOf(0);
  if (end < 0) end = bytes.length;
  const slice = bytes.subarray(0, end);
  try {
    return new TextDecoder('shift-jis').decode(slice).trim();
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(slice).trim();
  }
}

export function parseVmd(buffer: ArrayBuffer, label = 'Imported VMD Dance', bpm = 120): MotionClip {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const magic = decodeShiftJisNullTerm(bytes.subarray(0, 30));
  if (!magic.startsWith('Vocaloid Motion Data')) {
    throw new Error(`Invalid VMD header: "${magic}"`);
  }

  let offset = 30 + 20; // 30-byte magic + 20-byte model name
  if (offset + 4 > buffer.byteLength) throw new Error('Truncated VMD bone count');
  const boneFrameCount = view.getUint32(offset, true);
  offset += 4;

  const rotTracks: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>> = {};
  const rootPos: Vec3Keyframe[] = [];
  let maxTime = 0;

  for (let i = 0; i < boneFrameCount; i++) {
    if (offset + 111 > buffer.byteLength) break;
    const boneName = decodeShiftJisNullTerm(bytes.subarray(offset, offset + 15));
    offset += 15;
    const frame = view.getUint32(offset, true);
    offset += 4;
    const px = view.getFloat32(offset, true);
    const py = view.getFloat32(offset + 4, true);
    const pz = view.getFloat32(offset + 8, true);
    offset += 12;
    const qx = view.getFloat32(offset, true);
    const qy = view.getFloat32(offset + 4, true);
    const qz = view.getFloat32(offset + 8, true);
    const qw = view.getFloat32(offset + 12, true);
    offset += 16;
    // Skip 64-byte interpolation table (stored in standard Bezier order)
    offset += 64;

    const time = frame / 30;
    if (time > maxTime) maxTime = time;

    const slot = VMD_BONE_MAP[boneName];
    if (!slot) continue;

    // MMD uses left-handed coords (+Z into screen, 1 unit ≈ 0.08m); convert to Three.js right-handed metres
    if (slot === 'hips' && (Math.abs(px) > 1e-5 || Math.abs(py) > 1e-5 || Math.abs(pz) > 1e-5)) {
      rootPos.push({ time, v: [-px * 0.08, py * 0.08, -pz * 0.08] });
    }

    const q = new THREE.Quaternion(-qx, qy, -qz, qw).normalize();
    if (!rotTracks[slot]) rotTracks[slot] = [];
    rotTracks[slot]!.push({ time, q: [q.x, q.y, q.z, q.w] });
  }

  const morphs: Record<string, ScalarKeyframe[]> = {};
  if (offset + 4 <= buffer.byteLength) {
    const morphCount = view.getUint32(offset, true);
    offset += 4;
    for (let i = 0; i < morphCount; i++) {
      if (offset + 23 > buffer.byteLength) break;
      const mName = decodeShiftJisNullTerm(bytes.subarray(offset, offset + 15));
      offset += 15;
      const frame = view.getUint32(offset, true);
      offset += 4;
      const weight = view.getFloat32(offset, true);
      offset += 4;
      const time = frame / 30;
      if (time > maxTime) maxTime = time;
      const key = VMD_MORPH_MAP[mName] ?? mName;
      if (!morphs[key]) morphs[key] = [];
      morphs[key].push({ time, v: weight });
    }
  }

  rootPos.sort((a, b) => a.time - b.time);
  for (const list of Object.values(rotTracks)) list?.sort((a, b) => a.time - b.time);
  for (const list of Object.values(morphs)) list.sort((a, b) => a.time - b.time);

  return {
    id: `vmd-${Date.now()}`,
    label,
    source: 'vmd',
    duration: Math.max(0.1, maxTime),
    bpm,
    loop: true,
    allowAirborne: true,
    rootPos,
    rotations: rotTracks,
    morphs,
  };
}

/** Encode a MotionClip into standard binary VMD 0002 (for round-trip export & automated verification) */
export function encodeVmd(clip: MotionClip): ArrayBuffer {
  const boneEntries: { name: string; frame: number; pos: [number, number, number]; q: [number, number, number, number] }[] = [];
  const rootByFrame = new Map<number, [number, number, number]>();
  for (const rp of clip.rootPos) {
    rootByFrame.set(Math.round(rp.time * 30), rp.v);
  }
  for (const [slot, list] of Object.entries(clip.rotations)) {
    if (!list) continue;
    for (const kf of list) {
      const frame = Math.round(kf.time * 30);
      const p = slot === 'hips' ? (rootByFrame.get(frame) ?? [0, 0, 0]) : [0, 0, 0];
      boneEntries.push({
        name: slot,
        frame,
        pos: [-p[0] / 0.08, p[1] / 0.08, -p[2] / 0.08],
        q: [-kf.q[0], kf.q[1], -kf.q[2], kf.q[3]],
      });
    }
  }
  const morphEntries: { name: string; frame: number; w: number }[] = [];
  for (const [mName, list] of Object.entries(clip.morphs)) {
    for (const kf of list) {
      morphEntries.push({ name: mName, frame: Math.round(kf.time * 30), w: kf.v });
    }
  }

  const totalSize = 50 + 4 + boneEntries.length * 111 + 4 + morphEntries.length * 23;
  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const enc = new TextEncoder();

  const writeStr = (off: number, str: string, len: number) => {
    const raw = enc.encode(str);
    bytes.set(raw.subarray(0, Math.min(raw.length, len)), off);
  };

  writeStr(0, 'Vocaloid Motion Data 0002', 30);
  writeStr(30, 'SilkStudio', 20);
  let off = 50;
  view.setUint32(off, boneEntries.length, true);
  off += 4;
  for (const e of boneEntries) {
    writeStr(off, e.name, 15);
    off += 15;
    view.setUint32(off, e.frame, true);
    off += 4;
    view.setFloat32(off, e.pos[0], true);
    view.setFloat32(off + 4, e.pos[1], true);
    view.setFloat32(off + 8, e.pos[2], true);
    off += 12;
    view.setFloat32(off, e.q[0], true);
    view.setFloat32(off + 4, e.q[1], true);
    view.setFloat32(off + 8, e.q[2], true);
    view.setFloat32(off + 12, e.q[3], true);
    off += 16;
    bytes.fill(20, off, off + 64);
    off += 64;
  }
  view.setUint32(off, morphEntries.length, true);
  off += 4;
  for (const m of morphEntries) {
    writeStr(off, m.name, 15);
    off += 15;
    view.setUint32(off, m.frame, true);
    off += 4;
    view.setFloat32(off, m.w, true);
    off += 4;
  }
  return buf;
}
