// Phase comes from screen travel. The same sweep drives stance, swing and cadence.
// Horizontal planting is refined from projected ankles in human-renderer.
import {
  gaitReachParams,
  sampleBiomechanicalGaitAtlas,
} from './human-biomechanics.ts';

export type LocomotionGait = 'idle' | 'walk' | 'jog' | 'run' | 'stopping' | 'dragged' | 'landing';

export interface LocomotionStepInput {
  dt: number;
  /** Current logical screen position (CSS px). */
  position: { x: number; y: number };
  /** Life-engine state string ('idle', 'wander', 'dragged', etc.). */
  engineState: string;
  /** Facing hint (+1 right, -1 left). */
  facing: 1 | -1;
  /** Authoritative speed from life-engine (CSS px/s), optional. */
  engineSpeed?: number;
  /** Authoritative 2D heading angle from life-engine (radians, 0=+X, PI/2=+Y), optional. */
  engineHeading?: number;
  /** Current drawn character height in CSS px (head-to-sole). */
  characterHeightPx: number;
  /** Hip to knee plus knee to ankle, projected in CSS pixels. */
  legLengthPx?: number;
  /** Bounded screen-space correction left by the last supporting foot. */
  plantOffsetPx?: number;
  /** Optional cursor point in CSS px (subtle viewer orientation when standing). */
  cursor: { x: number; y: number } | null;
  /** True while a full-body non-locomotion action clip is holding the legs. */
  pinnedByAction?: boolean;
  /** Expressive pelvic sway / hip-drop intensity (0..1, default 0.64, matching human-in-motion Sway). */
  hipSway?: number;
}

export interface HumanLocomotionPose {
  gait: LocomotionGait;
  /** 0..1 overall locomotion blend (0 = standing still, 1 = full stride). */
  moveBlend: number;
  /** 0..1 continuous run intensity (0 = walk, 0.5 = jog, 1 = full sprint). */
  runBlend: number;
  /** Continuous gait cycle phase in radians (2*PI = one full left+right stride). */
  phase: number;
  /** Live ground speed in CSS px/s. */
  speedPx: number;
  /** 3D character root yaw in radians (0 = facing viewer, +PI/2 = facing right, -PI/2 = facing left). */
  bodyYaw: number;
  /** Root angular velocity (rad/s) for hair/skirt spring chains. */
  turnVelocity: number;
  /** Forward impulse (+accel, -brake overshoot) for hair/skirt spring chains. */
  forwardImpulse: number;
  /** Height above ground (0..1 normalized) for contact shadow shrinking/fading & flight lift. */
  airborneHeight: number;
  /** 0..1 landing squash-and-recover intensity after being dropped from mouse drag. */
  landingImpact: number;

  // Pelvis / root offsets (meters in character root space: +Y up, +Z forward)
  hipsBobY: number;
  hipsSwayX: number;
  hipsPitch: number;
  hipsRoll: number;
  hipsYaw: number;

  // Upper body counter-rotation, lean & banking (radians)
  spinePitch: number;
  spineRoll: number;
  chestPitch: number;
  chestYaw: number;
  chestRoll: number;

  // Left & right legs (radians; root-space X: negative = forward reach, positive = back push / knee bend)
  thighLPitch: number;
  thighRPitch: number;
  /** Hip adduction/abduction for natural midline foot placement (+ = inward adduction). */
  thighLAdduct: number;
  thighRAdduct: number;
  calfLPitch: number;
  calfRPitch: number;
  footLPitch: number;
  footRPitch: number;
  /** Metatarsal toe-off dorsiflexion during heel-rise push-off (radians). */
  toeLPitch: number;
  toeRPitch: number;

  // Left & right arms (radians; anatomical sign handled by HumanRigAnimator's armLeftSign)
  upperArmLPitch: number;
  upperArmRPitch: number;
  /** Outward abduction angle (>= 0 means away from torso for BOTH sides). */
  upperArmLOutward: number;
  upperArmROutward: number;
  forearmLPitch: number;
  forearmRPitch: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

function gaitReachAngles(runBlend: number): { frontReach: number; backPush: number; stanceFrac: number } {
  return gaitReachParams(runBlend);
}

/**
 * Pure biomechanical walk/jog/run pose synthesizer (treadmill / preview / desktop shared).
 * Evaluates the 32-keyframe periodic cubic Hermite clinical gait atlas (Van Criekinge 2023 CC0
 * walking + Fukuchi 2017 / Carter 2024 CC BY 4.0 running) with 2D foot-foot anti-crossing.
 */
export function synthesizeBiomechanicalGaitPose(params: {
  phase: number;
  moveBlend: number;
  runBlend: number;
  hipSway?: number;
  bodyYaw?: number;
  yawVel?: number;
  verticalPoise?: number;
  accelNorm?: number;
  brakeEnv?: number;
  landEnv?: number;
  gait?: LocomotionGait;
  speedPx?: number;
}): HumanLocomotionPose {
  const m = clamp(params.moveBlend, 0, 1);
  const r = clamp(params.runBlend, 0, 1);
  const swayAmt = clamp(params.hipSway ?? 0.64, 0, 1);
  const phase = params.phase;
  const verticalPoise = params.verticalPoise ?? 0;
  const accelNorm = params.accelNorm ?? 0;
  const brakeEnv = params.brakeEnv ?? 0;
  const landEnv = params.landEnv ?? 0;
  const yawVel = params.yawVel ?? 0;

  const atlas = sampleBiomechanicalGaitAtlas(phase, r, swayAmt);
  const airborneHeight = atlas.airborneHeight * m;
  const hipsBobY = atlas.pelvisBobY * m * (1 - 0.28 * verticalPoise) - brakeEnv * 0.028 - landEnv * 0.068;

  // Clinical pelvis 3-axis kinematics (composed & natural — zero drunk side-to-side wobble)
  const hipsSwayX = atlas.pelvisSwayX * m * (1 - 0.42 * verticalPoise);
  const hipsRoll = atlas.pelvisRoll * m * (1 - 0.36 * verticalPoise);
  const hipsYaw = atlas.pelvisYaw * m * (1 - 0.22 * verticalPoise);
  const hipsPitch = atlas.pelvisPitch * m;

  // Upright, graceful forward lean: ~1.8 deg walk, ~5.5 deg jog, ~10.2 deg full sprint
  const forwardLean =
    lerp(0.030, 0.178, r) * m * (1 - 0.25 * verticalPoise) +
    clamp(accelNorm, 0, 1) * 0.032 * m +
    brakeEnv * 0.11 +
    landEnv * 0.10;
  const bankRoll = clamp(-yawVel * (0.022 + 0.032 * r), -0.12, 0.12) * m;

  const spinePitch = forwardLean * 0.56;
  const chestPitch = forwardLean * 0.44;
  const spineRoll = bankRoll * 0.5 + atlas.thoraxRoll * m * 0.72;
  const chestRoll = bankRoll * 0.5 + atlas.thoraxRoll * m * 0.28;
  const chestYaw = atlas.thoraxYaw * m * (1 - 0.24 * verticalPoise);

  // Athletic 3-stage phase-lagged arm pendulum: relaxed soft bend in walk, crisp ~74 deg elbow bend in run
  const armSwingAmp = lerp(0.24, 0.48, r) * m * (1 - 0.16 * verticalPoise);
  const armBasePitch = lerp(0.035, 0.11, r) * m;
  const armWave = Math.cos(phase - 0.14);
  const elbowWave = Math.cos(phase - 0.52);
  const upperArmLPitch = armBasePitch + armWave * armSwingAmp;
  const upperArmRPitch = armBasePitch - armWave * armSwingAmp;

  const armOutward = lerp(0.11, 0.16, r) * m + landEnv * 0.22;
  const baseElbow = lerp(0.22, 1.24, r) * m;
  const elbowPump = lerp(0.14, 0.24, r) * m;
  const forearmLPitch = -(baseElbow + Math.max(0, -elbowWave) * elbowPump);
  const forearmRPitch = -(baseElbow + Math.max(0, elbowWave) * elbowPump);

  const crouchKnee = brakeEnv * 0.26 + landEnv * 0.52;

  return {
    gait: params.gait ?? (m > 0.08 ? (r > 0.62 ? 'run' : r > 0.22 ? 'jog' : 'walk') : 'idle'),
    moveBlend: m,
    runBlend: r,
    phase,
    speedPx: params.speedPx ?? 0,
    bodyYaw: params.bodyYaw ?? 0,
    turnVelocity: yawVel,
    forwardImpulse: clamp(accelNorm * 0.5 - brakeEnv * 1.4, -1.6, 1.6),
    airborneHeight,
    landingImpact: landEnv,
    hipsBobY,
    hipsSwayX,
    hipsPitch,
    hipsRoll,
    hipsYaw,
    spinePitch,
    spineRoll,
    chestPitch,
    chestYaw,
    chestRoll,
    thighLPitch: atlas.thighL * m - crouchKnee * 0.48,
    thighRPitch: atlas.thighR * m - crouchKnee * 0.48,
    thighLAdduct: atlas.adductL * m,
    thighRAdduct: atlas.adductR * m,
    calfLPitch: atlas.calfL * m + crouchKnee,
    calfRPitch: atlas.calfR * m + crouchKnee,
    footLPitch: atlas.footL * m - crouchKnee * 0.35,
    footRPitch: atlas.footR * m - crouchKnee * 0.35,
    toeLPitch: atlas.toeL * m,
    toeRPitch: atlas.toeR * m,
    upperArmLPitch,
    upperArmRPitch,
    upperArmLOutward: armOutward,
    upperArmROutward: armOutward,
    forearmLPitch,
    forearmRPitch,
  };
}

export class HumanLocomotionEngine {
  private prevPos: { x: number; y: number } | null = null;
  private smoothSpeed = 0;
  private smoothVx = 0;
  private smoothVy = 0;
  private moveBlend = 0;
  private runBlend = 0;
  private phase = 0;

  private bodyYaw = 0;
  private yawVel = 0;
  private idleSince = 0;
  private lastVerticalSide: 1 | -1 = 1;

  // Braking overshoot when halting from brisk walk/run
  private brakeTimer = 0;
  private brakeStrength = 0;
  private peakSpeedBeforeStop = 0;

  // Soft knee-bend landing cushion after release from mouse drag
  private wasDragged = false;
  private landTimer = 0;

  /** Recommended walk speed (CSS px/s) matched to anime bipedal cadence. */
  static walkPaceForHeight(charHeightPx: number): number {
    return Math.round(clamp(charHeightPx * 0.42, 78, 190));
  }

  /** Recommended sprint/run speed (CSS px/s) for chasing/relocating briskly. */
  static sprintPaceForHeight(charHeightPx: number): number {
    return Math.round(clamp(charHeightPx * 0.86, 175, 380));
  }

  reset(pos?: { x: number; y: number }): void {
    this.phase=0;
    this.bodyYaw=0;
    this.yawVel=0;
    this.idleSince=0;
    this.prevPos = pos ? { ...pos } : null;
    this.smoothSpeed = 0;
    this.smoothVx = 0;
    this.smoothVy = 0;
    this.moveBlend = 0;
    this.runBlend = 0;
    this.brakeTimer = 0;
    this.brakeStrength = 0;
    this.peakSpeedBeforeStop = 0;
    this.wasDragged = false;
    this.landTimer = 0;
  }

  step(input: LocomotionStepInput): HumanLocomotionPose {
    // Measure velocity against real wall-clock dt (capped at 0.25s) so low-FPS stalls
    // never inflate rawSpeed by 2x and falsely trigger jog/run/braking!
    const rawDt = clamp(input.dt || 0.016, 0.001, 0.25);
    const dt = rawDt;
    const h = clamp(input.characterHeightPx || 320, 140, 720);

    if (!this.prevPos) {
      this.prevPos = { ...input.position };
    }

    let dx = input.position.x - this.prevPos.x;
    let dy = input.position.y - this.prevPos.y;
    this.prevPos.x = input.position.x;
    this.prevPos.y = input.position.y;

    let stepDist = Math.hypot(dx, dy);
    // Filter single-frame teleports (e.g. initial placement, monitor resize, resetPosition)
    // so they never trigger fake sprint speed or braking overshoot!
    if (stepDist > h * 0.45 && input.engineState !== 'dragged') {
      dx = 0;
      dy = 0;
      stepDist = 0;
    }
    const rawVx = dx / rawDt;
    const rawVy = dy / rawDt;
    const rawSpeed = stepDist / rawDt;

    const dragged = input.engineState === 'dragged';
    const pinned = Boolean(input.pinnedByAction);

    // Detect release from mouse drag -> trigger natural soft-knee landing recovery
    if (this.wasDragged && !dragged) {
      this.landTimer = 0.36;
      this.smoothSpeed = 0;
      this.peakSpeedBeforeStop = 0;
    }
    this.wasDragged = dragged;
    if (this.landTimer > 0) {
      this.landTimer = Math.max(0, this.landTimer - dt);
    }

    if (dragged || pinned) {
      this.smoothSpeed=this.smoothVx=this.smoothVy=this.peakSpeedBeforeStop=this.brakeTimer=0;
    }
    const velRate = rawSpeed > this.smoothSpeed ? 16 : rawSpeed < 8 ? 24 : 12;
    const velAlpha = dragged || pinned ? 0 : 1 - Math.exp(-dt * velRate);
    this.smoothVx += (rawVx - this.smoothVx) * velAlpha;
    this.smoothVy += (rawVy - this.smoothVy) * velAlpha;
    const prevSmoothSpeed = this.smoothSpeed;
    this.smoothSpeed += (rawSpeed - this.smoothSpeed) * velAlpha;

    const walkRef = HumanLocomotionEngine.walkPaceForHeight(h);
    const sprintRef = HumanLocomotionEngine.sprintPaceForHeight(h);

    // A stop can fire one braking pulse. A new step immediately cancels it.
    const movingNow = !dragged && !pinned && this.landTimer<=0 && rawSpeed>3 && this.smoothSpeed>6;
    if (movingNow) {
      this.idleSince = 0;
      this.peakSpeedBeforeStop = Math.max(this.smoothSpeed,this.peakSpeedBeforeStop-dt*sprintRef);
      this.brakeTimer = 0;
    } else {
      if (this.peakSpeedBeforeStop > walkRef*1.15) {
        this.brakeTimer=.32;
        this.brakeStrength=clamp((this.peakSpeedBeforeStop-walkRef)/(sprintRef-walkRef+1),.28,1);
      }
      this.peakSpeedBeforeStop=0;
      this.idleSince+=dt;
      this.brakeTimer=Math.max(0,this.brakeTimer-dt);
    }

    // Continuous gait blend
    const targetMove = movingNow ? clamp(Math.pow(this.smoothSpeed / walkRef, .7), .23, 1) : 0;
    this.moveBlend += (targetMove - this.moveBlend) * (1 - Math.exp(-dt * (movingNow ? 14 : 12)));
    if (this.moveBlend < 0.004 && !movingNow) this.moveBlend = 0;

    const targetRun = movingNow
      ? clamp((this.smoothSpeed - walkRef * 1.08) / Math.max(58, sprintRef - walkRef * 1.08), 0, 1)
      : 0;
    this.runBlend += (targetRun - this.runBlend) * (1 - Math.exp(-dt * 9.0));
    if (this.runBlend < 0.004 && targetRun === 0) this.runBlend = 0;

    // 3D heading yaw: turn naturally INTO the true travel vector (76°..84° profile on horizontal travel).
    // When walking mostly vertically (up/down on screen), present a poised 3/4 front/back angle
    // with lateral hysteresis so tiny X jitter near 0 NEVER snaps the character 180° left-right!
    let targetYaw = 0;
    let verticalMoveRatio = 0;
    if (movingNow) {
      const spd = Math.max(1, Math.hypot(this.smoothVx, this.smoothVy));
      const nx = this.smoothVx / spd;
      const ny = this.smoothVy / spd;
      if (Math.abs(nx) > 0.14) {
        this.lastVerticalSide = nx >= 0 ? 1 : -1;
      } else if (input.facing === 1 || input.facing === -1) {
        this.lastVerticalSide = input.facing;
      }
      verticalMoveRatio = clamp((Math.abs(ny) - Math.abs(nx)) / 0.6, 0, 1);
      if (spd > 4) {
        const stabilizedNx = verticalMoveRatio > 0
          ? nx + this.lastVerticalSide * 0.34 * verticalMoveRatio
          : nx;
        targetYaw = Math.atan2(stabilizedNx, ny * 0.85 + Math.abs(stabilizedNx) * 0.10);
      } else {
        targetYaw = this.bodyYaw;
      }
    } else if (input.cursor && !dragged) {
      const relX = clamp((input.cursor.x - input.position.x) / Math.max(260, h * 1.15), -1, 1);
      targetYaw = relX * 0.22;
    } else if (this.idleSince > 0.45) {
      targetYaw = 0;
    } else {
      targetYaw = this.bodyYaw * Math.exp(-dt * 3.0);
    }

    // Solve the critically damped turn analytically, including slow frames.
    const omega = movingNow ? 19 : 6.4;
    const error = wrapAngle(this.bodyYaw-targetYaw);
    const c = this.yawVel+omega*error;
    const decay = Math.exp(-omega*dt);
    const turn = clamp((error+c*dt)*decay-error,-8*dt,8*dt);
    this.yawVel = clamp((this.yawVel-omega*c*dt)*decay,-8,8);
    this.bodyYaw = wrapAngle(this.bodyYaw+turn);

    // A planted foot travels the reach distance in the stance fraction of one cycle.
    // Vertical screen travel is perspective-foreshortened (~0.56 vs horizontal 1.0),
    // preventing eerie slow-motion leg glides when walking up or down the desktop.
    const {frontReach, backPush, stanceFrac} = gaitReachAngles(this.runBlend);
    const legPx = clamp(input.legLengthPx ?? h*.46, h*.32, h*.60);
    const reach = legPx * (Math.sin(frontReach)+Math.sin(backPush));
    const projection = Math.hypot(Math.sin(targetYaw), 0.56 * Math.cos(targetYaw));
    const strideScreenPx = Math.max(h*.10,reach*projection*Math.max(0.34,targetMove,this.moveBlend)/stanceFrac);

    if (movingNow && stepDist > 0.01) {
      // Feed a small share of accumulated screen error back into cadence.
      // Otherwise a persistent perspective bias eventually exhausts the
      // ankle lock and the support foot skates on every following stride.
      const feedback=clamp((input.plantOffsetPx??0)*Math.sin(this.bodyYaw)*3.6/h,-.14,.14);
      const rawCycleDelta = (stepDist / strideScreenPx) * Math.PI * 2 * (1-feedback);
      // Keep vertical walking cadence natural & rhythmic (never frantic pedaling on steep moves).
      const maxVerticalHz = lerp(1.55, 2.35, this.runBlend);
      const maxVerticalDelta = maxVerticalHz * Math.PI * 2 * dt;
      const cycleDelta = verticalMoveRatio > 0.25
        ? Math.min(rawCycleDelta, lerp(rawCycleDelta, maxVerticalDelta, verticalMoveRatio))
        : rawCycleDelta;
      this.phase = (this.phase + Math.min(cycleDelta, Math.PI * 0.9)) % (Math.PI * 2);
    } else if (this.moveBlend > 0.015) {
      // Settle smoothly to nearest grounded neutral stance
      const nearestRest = Math.round(this.phase/Math.PI-.5)*Math.PI + Math.PI*.5;
      this.phase += wrapAngle(nearestRest - this.phase) * (1 - Math.exp(-dt * 10));
    }

    const brakeU = this.brakeTimer > 0 ? 1 - this.brakeTimer / 0.32 : 0;
    const brakeEnv = this.brakeTimer > 0 ? Math.sin(brakeU * Math.PI) * this.brakeStrength : 0;
    const landU = this.landTimer > 0 ? 1 - this.landTimer / 0.36 : 0;
    const landEnv = this.landTimer > 0 ? Math.sin(Math.pow(landU, 0.65) * Math.PI) : 0;
    const accelNorm = clamp((this.smoothSpeed - prevSmoothSpeed) / Math.max(20, dt * sprintRef), -1.5, 1.5);

    const m = this.moveBlend;
    const r = this.runBlend;
    // Calm lateral hip waddle and excess vertical bob when facing front/back during vertical travel.
    const verticalPoise = Math.abs(Math.cos(this.bodyYaw)) * verticalMoveRatio;

    let gait: LocomotionGait = 'idle';
    if (dragged) gait = 'dragged';
    else if (this.landTimer > 0) gait = 'landing';
    else if (this.brakeTimer > 0 && !movingNow) gait = 'stopping';
    else if (m > 0.08) gait = r > 0.62 ? 'run' : r > 0.22 ? 'jog' : 'walk';

    return synthesizeBiomechanicalGaitPose({
      phase: this.phase,
      moveBlend: m,
      runBlend: r,
      hipSway: input.hipSway ?? 0.64,
      bodyYaw: this.bodyYaw,
      yawVel: this.yawVel,
      verticalPoise,
      accelNorm,
      brakeEnv,
      landEnv,
      gait,
      speedPx: this.smoothSpeed,
    });
  }
}

export const IDLE_LOCOMOTION_POSE: HumanLocomotionPose = {
  gait: 'idle',
  moveBlend: 0,
  runBlend: 0,
  phase: 0,
  speedPx: 0,
  bodyYaw: 0,
  turnVelocity: 0,
  forwardImpulse: 0,
  airborneHeight: 0,
  landingImpact: 0,
  hipsBobY: 0,
  hipsSwayX: 0,
  hipsPitch: 0,
  hipsRoll: 0,
  hipsYaw: 0,
  spinePitch: 0,
  spineRoll: 0,
  chestPitch: 0,
  chestYaw: 0,
  chestRoll: 0,
  thighLPitch: 0,
  thighRPitch: 0,
  thighLAdduct: 0,
  thighRAdduct: 0,
  calfLPitch: 0,
  calfRPitch: 0,
  footLPitch: 0,
  footRPitch: 0,
  toeLPitch: 0,
  toeRPitch: 0,
  upperArmLPitch: 0,
  upperArmRPitch: 0,
  upperArmLOutward: 0,
  upperArmROutward: 0,
  forearmLPitch: 0,
  forearmRPitch: 0,
};
