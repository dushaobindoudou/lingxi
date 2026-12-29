import type { HumanoidBoneSlot } from '../rig/humanoid.ts';

/**
 * Unified .lxanim canonical motion clip format.
 * Every rotation track stores relative delta quaternions expressed in
 * Character Root space (+X right, +Y up, +Z front), so a single clip plays
 * cleanly on Genshin, StarRail, VRM, or any future humanoid rig with zero skew.
 */
export interface QuatKeyframe {
  time: number;
  q: [number, number, number, number]; // [x, y, z, w]
}

export interface Vec3Keyframe {
  time: number;
  v: [number, number, number];
}

export interface ScalarKeyframe {
  time: number;
  v: number;
}

export interface MotionClip {
  id: string;
  label: string;
  source: 'builtin' | 'vmd' | 'bvh' | 'native-idle';
  duration: number;
  bpm: number;
  loop: boolean;
  /** Allow feet to leave floor during jumps/kicks (still clamps below floor=0) */
  allowAirborne?: boolean;
  /** Root pelvis translation offsets in metres (root space) */
  rootPos: Vec3Keyframe[];
  /** Canonical bone rotation delta tracks */
  rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>>;
  /** Facial morph tracks ('blink', 'smile', 'mouthA', 'winkL', etc.) */
  morphs: Record<string, ScalarKeyframe[]>;
}
