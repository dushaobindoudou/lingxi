// Phase comes from screen travel. The same sweep drives stance, swing and cadence.
// Horizontal planting is refined from projected ankles in human-renderer.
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
  calfLPitch: number;
  calfRPitch: number;
  footLPitch: number;
  footRPitch: number;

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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

function gaitReachAngles(runBlend: number): { frontReach: number; backPush: number; stanceFrac: number } {
  return {
    frontReach: lerp(0.294, 0.306, runBlend),
    backPush: lerp(0.25, 0.27, runBlend),
    // In walking, stance > 50% (double support). In running, stance < 50% (flight phase).
    stanceFrac: lerp(0.565, 0.405, runBlend),
  };
}

// Solve the two leg segments together. Stance tracks a linear ankle path;
// swing starts and ends at the same knee and ankle angles as stance.
function evalLegCycle(u: number, runBlend: number): {
  thigh: number;
  calf: number;
  foot: number;
  stanceCos: number;
  isStance: boolean;
} {
  const w = ((u % 1) + 1) % 1;
  const { frontReach, backPush, stanceFrac } = gaitReachAngles(runBlend);
  const isStance = w < stanceFrac;
  const s = isStance ? w/stanceFrac : (w-stanceFrac)/(1-stanceFrac);
  const toeKnee = lerp(0.29,0.53,runBlend);
  const heelKnee = lerp(0.10,0.29,runBlend);
  const toeRoll = lerp(0.27,0.49,runBlend);
  const a = -Math.sin(frontReach), b = Math.sin(backPush);
  let sweep:number, calf:number, roll:number;
  if(isStance){
    sweep = lerp(a,b,s);
    calf = heelKnee + lerp(0.13,0.25,runBlend)*Math.sin(Math.PI*Math.min(1,s*1.7))**2
      + (toeKnee-heelKnee)*smoothstep(0.64,1,s);
    roll = -0.11*(1-smoothstep(0,0.18,s))+toeRoll*smoothstep(0.78,1,s);
  }else{
    // Match horizontal velocity at both contacts, allowing a brief follow-through.
    const tangent = (b-a)*(1-stanceFrac)/stanceFrac;
    sweep = lerp(b,a,smoothstep(0,1,s)) + tangent*s*(1-s)*(1-2*s);
    calf = lerp(toeKnee,heelKnee,smoothstep(0.2,0.93,s)) +
      lerp(0.58,0.96,runBlend)*Math.sin(Math.PI*s)**2*(1.3-0.65*s);
    // Keep the swinging heel clear until it is travelling backwards.
    // Early extension on the longer boots caused a second sliding contact.
    calf+=.36*(1-runBlend)*smoothstep(.46,.80,s)*(1-smoothstep(.83,1,s));
    roll = lerp(toeRoll,-0.11,smoothstep(0.12,0.89,s));
  }
  const mid = Math.asin(clamp(sweep/Math.cos(calf/2),-0.96,0.96));
  const thigh = mid-calf/2;
  const foot = roll-thigh-calf;
  return {thigh,calf,foot,stanceCos:Math.cos(mid)*Math.cos(calf/2),isStance};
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

    // 3D heading yaw: turn naturally INTO the true travel vector (76°..84° profile on horizontal travel,
    // never awkward 52° crab-walking; slight 3/4 back turn if moving upward, 3/4 front if downward).
    let targetYaw = 0;
    if (movingNow) {
      const spd = Math.max(1, Math.hypot(this.smoothVx, this.smoothVy));
      const nx = this.smoothVx / spd;
      const ny = this.smoothVy / spd;
      if(spd>4) targetYaw = Math.atan2(nx,ny*0.85+Math.abs(nx)*0.10);
      else targetYaw = this.bodyYaw;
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
    const {frontReach, backPush, stanceFrac} = gaitReachAngles(this.runBlend);
    const legPx = clamp(input.legLengthPx ?? h*.46, h*.32, h*.60);
    const reach = legPx * (Math.sin(frontReach)+Math.sin(backPush));
    const projection = Math.hypot(Math.sin(targetYaw), 0.88 * Math.cos(targetYaw));
    const strideScreenPx = Math.max(h*.10,reach*projection*Math.max(0.34,targetMove,this.moveBlend)/stanceFrac);

    if (movingNow && stepDist > 0.01) {
      // Feed a small share of accumulated screen error back into cadence.
      // Otherwise a persistent perspective bias eventually exhausts the
      // ankle lock and the support foot skates on every following stride.
      const feedback=clamp((input.plantOffsetPx??0)*Math.sin(this.bodyYaw)*3.6/h,-.14,.14);
      const cycleDelta = (stepDist / strideScreenPx) * Math.PI * 2 * (1-feedback);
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

    const u = ((this.phase / (Math.PI * 2)) % 1 + 1) % 1;
    const leftLeg = evalLegCycle(u, this.runBlend);
    const rightLeg = evalLegCycle((u + 0.5) % 1, this.runBlend);

    const m = this.moveBlend;
    const r = this.runBlend;

    // Pelvis vertical motion: geometric cosine drop matched to real leg chord + soft
    // loading cushion right after heel strike, plus elastic bounce in run flight phase.
    const legLenMeters = 0.82;
    const activeCos = Math.max(leftLeg.stanceCos, rightLeg.stanceCos);
    const geoDrop = -(1.0 - activeCos) * legLenMeters * 0.84;
    // Double-frequency loading-response cushion right after each heel strike (authentic weight transfer).
    const loadingWave = -Math.sin(Math.max(0, (u % 0.5) / 0.24) * Math.PI) * (u % 0.5 < 0.24 ? 1 : 0) * lerp(0.011, 0.019, r);
    // Flight sits between toe-off and the opposite heel strike.
    const half=u%.5;
    const flight=stanceFrac<.5 && half>stanceFrac ? Math.sin(Math.PI*(half-stanceFrac)/(.5-stanceFrac))**2 : 0;
    const airborneHeight=flight*r*m*.60;
    const hipsBobY=(geoDrop+loadingWave)*m-brakeEnv*.028-landEnv*.068;

    // Natural hip sway transferring COM clearly onto the supporting leg + pelvic obliquity & counter-twist
    const strideSin = Math.sin(this.phase);
    const strideCos = Math.cos(this.phase - .16);
    const hipsSwayX = strideSin * lerp(0.025, 0.012, r) * m;
    const hipsRoll = strideSin * lerp(0.056, 0.030, r) * m;
    const hipsYaw = -strideCos * lerp(0.044, 0.082, r) * m;

    const forwardLean = (lerp(0.045, 0.23, r) * m) + clamp(accelNorm, 0, 1) * 0.045 * m + brakeEnv * 0.14 + landEnv * 0.12;
    const bankRoll = clamp(-this.yawVel * (0.030 + 0.042 * r), -0.16, 0.16) * m;

    const spinePitch = forwardLean * 0.55;
    const chestPitch = forwardLean * 0.45;
    const spineRoll = bankRoll * 0.5 - hipsRoll * 0.52;
    const chestRoll = bankRoll * 0.5 - hipsRoll * 0.38;
    const chestYaw = strideCos * lerp(0.115, 0.195, r) * m;

    // Opposite-phase arm swing: relaxed elegant swing in walk, bent-elbow athletic pump in jog/run
    const armSwingAmp = lerp(0.29, 0.59, r) * m;
    const armBasePitch = lerp(0.055, 0.24, r) * m;
    const upperArmLPitch = armBasePitch + strideCos * armSwingAmp;
    const upperArmRPitch = armBasePitch - strideCos * armSwingAmp;

    // Positive outward clearance keeps hands clear of dresses/coats for BOTH chiralities!
    const armOutward = lerp(0.135, 0.21, r) * m + landEnv * 0.22;

    const baseElbow = lerp(0.24, 1.18, r) * m;
    const elbowPump = lerp(0.14, 0.25, r) * m;
    const forearmLPitch = -(baseElbow + Math.max(0, -strideCos) * elbowPump);
    const forearmRPitch = -(baseElbow + Math.max(0, strideCos) * elbowPump);

    const crouchKnee = brakeEnv * 0.26 + landEnv * 0.52;

    let gait: LocomotionGait = 'idle';
    if (dragged) gait = 'dragged';
    else if (this.landTimer > 0) gait = 'landing';
    else if (this.brakeTimer > 0 && !movingNow) gait = 'stopping';
    else if (m > 0.08) gait = r > 0.62 ? 'run' : r > 0.22 ? 'jog' : 'walk';

    return {
      gait,
      moveBlend: m,
      runBlend: r,
      phase: this.phase,
      speedPx: this.smoothSpeed,
      bodyYaw: this.bodyYaw,
      turnVelocity: this.yawVel,
      forwardImpulse: clamp(accelNorm * 0.5 - brakeEnv * 1.4, -1.6, 1.6),
      airborneHeight,
      landingImpact: landEnv,
      hipsBobY,
      hipsSwayX,
      hipsRoll,
      hipsYaw,
      spinePitch,
      spineRoll,
      chestPitch,
      chestYaw,
      chestRoll,
      thighLPitch: leftLeg.thigh * m - crouchKnee * 0.48,
      thighRPitch: rightLeg.thigh * m - crouchKnee * 0.48,
      calfLPitch: leftLeg.calf * m + crouchKnee,
      calfRPitch: rightLeg.calf * m + crouchKnee,
      footLPitch: leftLeg.foot * m - crouchKnee * 0.35,
      footRPitch: rightLeg.foot * m - crouchKnee * 0.35,
      upperArmLPitch,
      upperArmRPitch,
      upperArmLOutward: armOutward,
      upperArmROutward: armOutward,
      forearmLPitch,
      forearmRPitch,
    };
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
  hipsRoll: 0,
  hipsYaw: 0,
  spinePitch: 0,
  spineRoll: 0,
  chestPitch: 0,
  chestYaw: 0,
  chestRoll: 0,
  thighLPitch: 0,
  thighRPitch: 0,
  calfLPitch: 0,
  calfRPitch: 0,
  footLPitch: 0,
  footRPitch: 0,
  upperArmLPitch: 0,
  upperArmRPitch: 0,
  upperArmLOutward: 0,
  upperArmROutward: 0,
  forearmLPitch: 0,
  forearmRPitch: 0,
};
