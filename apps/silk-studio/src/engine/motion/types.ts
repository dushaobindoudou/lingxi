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
  /** Allow feet to leave floor during jumps/kicks/running flight phase (still clamps below floor=0) */
  allowAirborne?: boolean;
  /**
   * 't-pose': clip's upper-arm tracks are authored relative to horizontal 0° T-Pose
   *           (automatically normalized per character using rig.bindArmElevDeg + clavicle coupling!).
   * 'bind':   clip tracks are applied directly onto the character's raw bind pose (e.g. native CSV idle).
   */
  armSpace?: 't-pose' | 'bind';
  /** Smoothly level stance foot soles flat onto the floor when within stance contact threshold */
  flatFoot?: boolean;
  /** Root pelvis translation offsets in metres (root space) */
  rootPos: Vec3Keyframe[];
  /** Canonical bone rotation delta tracks */
  rotations: Partial<Record<HumanoidBoneSlot, QuatKeyframe[]>>;
  /** Facial morph tracks ('blink', 'smile', 'mouthA', 'winkL', etc.) */
  morphs: Record<string, ScalarKeyframe[]>;
}
