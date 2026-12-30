// Pure geometry & swept collision helpers for the 3D kitten renderer.
// Keeps coordinate transforms, stride calibration, and toy contact deterministic and unit-testable.

export interface Point2D {
  x: number;
  y: number;
}

export interface KittenToyRequest {
  kind: 'yarn' | 'feather' | 'laser' | 'pet';
  position: Point2D;
  previousPosition?: Point2D;
  petPosition: Point2D;
  previousPetPosition?: Point2D;
}

export interface KittenToyContactResult {
  target: Point2D;
  touching: boolean;
  contactPosition?: Point2D;
  petContactPosition?: Point2D;
}

export interface KittenGeometry {
  /** Actual rendered foot-anchor position on screen (CSS px). */
  visualPos: Point2D;
  /** Rendered canvas width (CSS px). */
  width: number;
  /** Current world-space cat yaw (rad): 0 = facing viewer (+Z / screen down), +PI/2 = screen right (+X), -PI/2 = screen left (-X). */
  bodyYaw: number;
  /** Whether the cat is currently walking/standing (0..1). */
  stance: number;
}

export const YARN_BALL_RADIUS_PX = 19;

/**
 * Dynamic yarn ball radius scaled proportionally to the 3D kitten's rendered canvas width.
 * Keeps the ball paw-sized across every cat scale (0.20..1.20): ~10px at scale 0.25, ~17px at 0.5, ~33px at 1.0.
 */
export function yarnBallRadiusForWidth(catWidthPx: number): number {
  const safeW = Number.isFinite(catWidthPx) ? catWidthPx : 260;
  return Math.max(10, Math.min(34, safeW * 0.072));
}

/**
 * Compute 3D kitten canvas CSS width that matches the voxel cat's apparent on-screen height 1:1
 * across every display size (`renderer.ts` uses `unitsPerPixel = 2.6 / Math.max(w, h)`) and every
 * kitten model's studio camera distance (`a: 2.66`, `b/c: 2.88`, `lingxi: 3.00`).
 */
export function kittenCanvasWidthForViewport(
  viewportW: number,
  viewportH: number,
  scale: number,
  model: 'lingxi' | 'a' | 'b' | 'c' | 'e',
): number {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1440;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 900;
  const maxDim = Math.max(1080, Math.min(2200, Math.max(safeW, safeH)));
  const safeScale = Math.max(0.10, Number.isFinite(scale) ? scale : 0.5);
  // Voxel cat standing height ≈ 1.05 world units at scale 1.0 -> ~0.202 * maxDim px.
  // With kitten-player.js fixedCamDist (a: 2.66, e: 2.74, b/c: 2.88, lingxi: 3.00) and FOV=28deg:
  //   catHeightPx / canvasW = meshH / (3 * dist * tan(14deg))
  //   a: 0.500 -> factor 0.400; e: 0.472 -> factor 0.424; b/c: 0.462 -> factor 0.433; lingxi: 0.459 -> factor 0.418.
  const widthFactor = model === 'a' ? 0.400 : model === 'lingxi' ? 0.418 : model === 'e' ? 0.424 : 0.433;
  return maxDim * widthFactor * safeScale;
}

/**
 * Exact closed-form analytical critically-damped spring step (`x'' + 2*w*x' + w^2*x = 0`).
 * Unconditionally stable at ANY frame delta `dt` (even 180-400ms GPU stalls where semi-implicit
 * Euler explodes into ±37 deg limit-cycle oscillations when `omega * dt > 1`).
 */
export function stepCriticallyDamped(
  deltaToTarget: number,
  vel: number,
  omega: number,
  dt: number,
  maxSpeed: number,
): { step: number; vel: number } {
  const safeDt = Math.max(1e-4, dt);
  const e0 = -deltaToTarget;
  const exp = Math.exp(-omega * safeDt);
  const c = vel + omega * e0;
  const e1 = (e0 + c * safeDt) * exp;
  let v1 = (vel - omega * c * safeDt) * exp;
  let step = e1 - e0;
  const maxStep = Math.max(0, maxSpeed) * safeDt;
  if (Math.abs(step) > maxStep) {
    step = Math.sign(step) * maxStep;
    v1 = Math.max(-maxSpeed, Math.min(maxSpeed, step / safeDt));
  } else {
    v1 = Math.max(-maxSpeed, Math.min(maxSpeed, v1));
  }
  return { step, vel: v1 };
}

/**
 * Exact 3D ground-plane Y-to-X projection ratio for vertical screen movement.
 * When `targetY` and `camDist` are provided, includes the exact perspective foreshortening term
 * `sin(pitch) + targetY * cos^2(pitch) / (camDist + targetY * sin(pitch))` (100% no-slip vertical stride!).
 * When called with `camPitchRad` alone, returns `sin(pitch)` clamped to [0.26, 0.85].
 */
export function verticalProjectionScale(
  camPitchRad: number,
  targetY?: number,
  camDist?: number,
): number {
  const pitch = Number.isFinite(camPitchRad) ? camPitchRad : 0.42;
  const sinP = Math.sin(pitch);
  if (Number.isFinite(targetY) && Number.isFinite(camDist) && camDist! > 0.2) {
    const cosP = Math.cos(pitch);
    const ty = Math.max(0, targetY!);
    const pawDepth = Math.max(0.5, camDist! + ty * sinP);
    return Math.max(0.30, Math.min(0.88, sinP + (ty * cosP * cosP) / pawDepth));
  }
  return Math.max(0.26, Math.min(0.85, sinP));
}

const KITTEN_TAN_HALF_FOV = Math.tan((14 * Math.PI) / 180);
const KITTEN_ASPECT = 1.5;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth01 = (v: number) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};
const env01 = (u: number, a = 0.16, b = 0.84) =>
  smooth01(u / Math.max(1e-4, a)) * (1 - smooth01((u - b) / Math.max(1e-4, 1 - b)));

/**
 * Resting / lying / seated postures where the cat MUST stay 100% locked to the floor
 * (zero translation AND zero in-place bodyYaw spinning).
 */
export const LYING_ACTIONS: ReadonlySet<string> = new Set([
  'loaf', 'curled-sleep', 'side-nap', 'purr-settle', 'belly-up', 'roll-left', 'roll-right', 'sit',
]);

/**
 * All grounded / crouched / strike / potty / grooming actions that own the legs and MUST NOT
 * translate across the desktop while active (every non-legFree pose except 'spin').
 */
export const GROUNDED_PIN_ACTIONS: ReadonlySet<string> = new Set([
  ...LYING_ACTIONS,
  'stalk-crouch', 'pounce', 'hop-catch', 'toy-swat', 'paw-reach', 'play-bow', 'bow',
  'stretch-front', 'stretch-back', 'rear-up', 'cheer', 'knead', 'claw-screen', 'kiss-nuzzle',
  'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig', 'shake-fur',
  'lick-paw', 'wash-face', 'scratch-ear', 'groom-chest', 'groom-side',
  'sniff-floor', 'hiss', 'startle', 'stand-alert', 'paw-wave',
]);

/**
 * Synchronized vertical camera framing offsets for jumping, rearing, and stretched 3D actions.
 * Shared identically between kitten-renderer.ts and kitten-player.js so:
 *   1. Ears & head ALWAYS keep generous transparent headroom below the canvas top edge.
 *   2. Desktop floor anchor (`projectedFloorAnchorY`) shifts canvas `top` upward in 1:1 lockstep,
 *      so the cat jumps higher on screen WITHOUT shrinking or jittering its takeoff/landing floor!
 */
export function actionCameraFraming(actionId: string | undefined | null, progress: number): { panY: number; distBoost: number } {
  if (!actionId) return { panY: 0, distBoost: 0 };
  const u = clamp01(progress);
  const env = env01(u, 0.08, 0.90);
  switch (actionId) {
    case 'hop-catch': {
      const air = u > 0.10 && u < 0.92 ? Math.sin(clamp01((u - 0.10) / 0.82) * Math.PI) : 0;
      const lift = Math.max(air, env * 0.50);
      return { panY: 0.21 * lift, distBoost: 0.20 * lift };
    }
    case 'pounce': {
      const leap = u > 0.20 && u < 0.94 ? Math.sin(clamp01((u - 0.20) / 0.74) * Math.PI) : 0;
      const lift = Math.max(leap, env * 0.35);
      return { panY: 0.16 * lift, distBoost: 0.18 * lift };
    }
    case 'rear-up':
    case 'cheer':
      return { panY: 0.15 * env, distBoost: 0.18 * env };
    case 'startle': {
      const flinch = u < 0.76 ? Math.sin(clamp01(u / 0.76) * Math.PI) : 0;
      return { panY: 0.13 * Math.max(flinch, env * 0.4), distBoost: 0.16 * Math.max(flinch, env * 0.4) };
    }
    case 'claw-screen':
      return { panY: 0.09 * env, distBoost: 0.15 * env };
    case 'play-bow':
    case 'stretch-front':
    case 'stretch-back':
    case 'potty-pee':
    case 'potty-poop':
    case 'potty-squat':
      return { panY: 0.03 * env, distBoost: 0.10 * env };
    default:
      return { panY: 0, distBoost: 0 };
  }
}

/**
 * Project a 3D world point (pointX, pointY, pointZ) relative to the studio camera target (0, targetY, targetZ)
 * with yaw = 0, elevation `camPitch`, distance `camDist`, and 3:2 canvas (FOV = 28 deg).
 * Returns normalized device coordinates and canvas fraction (canvasX in 0..1, canvasY in 0..1).
 */
export function projectKittenPoint(
  pointX: number,
  pointY: number,
  pointZ: number,
  targetY: number,
  targetZ: number,
  camPitch: number,
  camDist: number,
): { ndcX: number; ndcY: number; canvasX: number; canvasY: number; zCam: number } {
  const sp = Math.sin(camPitch);
  const cp = Math.cos(camPitch);
  const relY = pointY - targetY;
  const relZ = pointZ - targetZ;
  const zCam = Math.max(0.2, camDist - relY * sp - relZ * cp);
  const yCam = relY * cp - relZ * sp;
  const halfH = zCam * KITTEN_TAN_HALF_FOV;
  const halfW = halfH * KITTEN_ASPECT;
  const ndcX = pointX / halfW;
  const ndcY = yCam / halfH;
  return { ndcX, ndcY, canvasX: (1 + ndcX) * 0.5, canvasY: (1 - ndcY) * 0.5, zCam };
}

/**
 * Project a 3D world point (0, pointY, pointZ) relative to the studio camera target (0, targetY, targetZ)
 * with yaw = 0, elevation `camPitch`, distance `camDist`, and 3:2 canvas (FOV = 28 deg).
 * Returns normalized device coordinates `ndcY` (+1 top, -1 bottom) and canvas Y (0 top, 1 bottom).
 */
export function projectKittenPointY(
  pointY: number,
  pointZ: number,
  targetY: number,
  targetZ: number,
  camPitch: number,
  camDist: number,
): { ndcY: number; canvasY: number; zCam: number } {
  const proj = projectKittenPoint(0, pointY, pointZ, targetY, targetZ, camPitch, camDist);
  return { ndcY: proj.ndcY, canvasY: proj.canvasY, zCam: proj.zCam };
}

/**
 * Exact canvas Y fraction (0 top .. 1 bottom) of the cat's floor support center (0, 0, 0),
 * keeping planted paws pixel-locked to `visualPos.y` across sit <-> stand, jump pan, and pitch transitions.
 */
export function projectedFloorAnchorY(
  targetY: number,
  targetZ: number,
  camPitch: number,
  camDist: number,
): number {
  const proj = projectKittenPointY(0, 0, targetY, targetZ, camPitch, camDist);
  return Math.max(0.58, Math.min(0.94, proj.canvasY));
}

export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Convert a 2D desktop travel heading (0 = +x right, +PI/2 = +y down, PI = -x left, -PI/2 = -y up)
 * into true 360-degree world-space Y rotation `bodyYaw` for the 3D kitten:
 *   0      = facing screen DOWN (+Z toward viewer)
 *   +PI/2  = facing screen RIGHT (+X)
 *   -PI/2  = facing screen LEFT (-X)
 *   +-PI   = facing screen UP (-Z away from viewer)
 */
export function headingToBodyYaw(heading: number): number {
  return wrapAngle(Math.PI / 2 - heading);
}

/** Inverse of headingToBodyYaw: converts world-space bodyYaw back to 2D screen heading. */
export function bodyYawToHeading(bodyYaw: number): number {
  return wrapAngle(Math.PI / 2 - bodyYaw);
}

/**
 * Shortest angular turn delta on the circle S^1, with a subtle front-facing preference
 * when doing a near-180-degree left <-> right reversal so the cat turns its face toward
 * the viewer rather than spinning its backside.
 */
export function shortestTurnDelta(fromYaw: number, toYaw: number): number {
  const f = wrapAngle(fromYaw);
  const t = wrapAngle(toYaw);
  const d = wrapAngle(t - f);
  // Near-180 horizontal reversal (e.g. +PI/2 <-> -PI/2): prefer swinging through 0 (front).
  if (Math.abs(Math.abs(d) - Math.PI) < 0.38 && Math.abs(f) < 2.05 && Math.abs(t) < 2.05) {
    return t - f;
  }
  return d;
}

export interface TravelHeadingInput {
  visualPos: Point2D;
  targetPos: Point2D;
  /** The life-engine's current destination waypoint (`state.target`), if any. */
  engineTarget?: Point2D | null;
  engineHeading?: number;
  engineTurning?: number;
  currentHeading: number;
  justStartedMoving: boolean;
}

/**
 * Resolve the true intended 2D travel heading without chasing life-engine's stale pre-idle
 * heading or its initial U-turn steering hook.
 *
 * When standing up from idle to walk in a new direction, life-engine starts steering from its
 * previous walk's heading and curves around over ~1s. Looking directly at `engineTarget` on walk
 * start (and while engineTurning is high at small gapDist) lets the 3D cat turn ONCE smoothly
 * toward where it is actually going instead of spinning 180 deg backward and whipping back.
 */
export function resolveTravelHeading(input: TravelHeadingInput): number {
  const gapX = input.targetPos.x - input.visualPos.x;
  const gapY = input.targetPos.y - input.visualPos.y;
  const gapDist = Math.hypot(gapX, gapY);
  const gapBearing = gapDist > 3 ? Math.atan2(gapY, gapX) : null;

  const goal = input.engineTarget;
  const goalDist = goal ? Math.hypot(goal.x - input.visualPos.x, goal.y - input.visualPos.y) : 0;
  const goalBearing = goal && goalDist > 12 ? Math.atan2(goal.y - input.visualPos.y, goal.x - input.visualPos.x) : null;

  if (input.justStartedMoving) {
    if (goalBearing !== null) return goalBearing;
    if (gapBearing !== null) return gapBearing;
    if (Number.isFinite(input.engineHeading)) return input.engineHeading!;
    return input.currentHeading;
  }

  // Near arrival (tiny visual gap and close to destination): hold steady heading so sub-pixel
  // arrival overshoot never whips the cat backwards on the final step!
  if (gapDist < 5 && goalDist < 22) {
    return input.currentHeading;
  }

  const turningHard = Math.abs(input.engineTurning ?? 0) > 0.7;
  if (turningHard && gapDist < 28 && goalBearing !== null) {
    return goalBearing;
  }
  // If visualPos slightly overshot targetPos or life-engine hooked opposite during a turn while
  // the real destination is still ahead (>24px away), stay locked on goalBearing instead of whipping 180°.
  if (goalBearing !== null && gapBearing !== null && goalDist > 24 && Math.cos(gapBearing - goalBearing) < -0.15) {
    return goalBearing;
  }
  if (gapDist > 6 && gapBearing !== null) {
    return gapBearing;
  }
  if (goalBearing !== null) {
    return goalBearing;
  }
  if (Number.isFinite(input.engineHeading)) {
    return input.engineHeading!;
  }
  return input.currentHeading;
}

/** Unit 2D screen-space forward direction corresponding to a world-space `bodyYaw`. */
export function bodyYawToScreenDir(bodyYaw: number): Point2D {
  // bodyYaw = 0 -> (0, +1) down/toward viewer; +PI/2 -> (+1, 0) right; -PI/2 -> (-1, 0) left; +-PI -> (0, -1) up
  return { x: Math.sin(bodyYaw), y: Math.cos(bodyYaw) };
}

export interface AlignedStepInput {
  visualPos: Point2D;
  targetPos: Point2D;
  bodyYaw: number;
  maxStepPx: number;
  /** Current 3D camera pitch (rad) used to map vertical screen travel 1:1 back onto the ground plane. */
  camPitch?: number;
  /** Optional live camera target Y & distance for exact perspective floor Y/X projection ratio. */
  camTargetY?: number;
  camDist?: number;
  /** Whether the cat is already actively walking (allows smooth curved turns up to ~41 deg without braking). */
  inMotion?: boolean;
  /** Hysteresis flag: true if the previous frame was pivoting in place. */
  wasPivotBlocked?: boolean;
  /** Optional resolved travel heading (e.g. aimed at engineTarget) to prevent turn/gap deadlocks. */
  preferredHeading?: number;
}

export interface AlignedStepResult {
  stepX: number;
  stepY: number;
  /** Equivalent ground-plane distance (px at horizontal scale) for 1:1 gait odometer lock. */
  groundStepPx: number;
  desiredHeading: number;
  wantBodyYaw: number;
  alignment: number;
  reverseBlocked: boolean;
}

/**
 * Compute a screen-space locomotion step with true 360-degree body alignment:
 * - From standstill (`inMotion = false`), if the cat's nose is > 29 deg (0.50 rad) off the travel
 *   direction, pivot-turn in place first — eliminating sideways crab-walking and backwards moonwalking.
 * - While already walking (`inMotion = true`), flow smoothly through curves up to ~54 deg (0.95 rad)
 *   strictly along `bodyYaw` (zero sideways slip!) with graceful forward speed taper, and only brake
 *   into a world-pinned 4-beat pivot turn for sharp > 54 deg corners/reversals (exiting with hysteresis
 *   below 0.38 rad so boundary chatter never occurs).
 * - Maps screen displacement `(stepX, stepY)` back to 3D ground-plane distance using `sin(camPitch)`
 *   so vertical strides match planted feet 1:1 with zero skating.
 */
export function computeAlignedStep(input: AlignedStepInput): AlignedStepResult {
  const gapX = input.targetPos.x - input.visualPos.x;
  const gapY = input.targetPos.y - input.visualPos.y;
  const gapDist = Math.hypot(gapX, gapY);
  if (gapDist <= 0.25) {
    return {
      stepX: 0,
      stepY: 0,
      groundStepPx: 0,
      desiredHeading: Math.atan2(Math.cos(input.bodyYaw), Math.sin(input.bodyYaw)),
      wantBodyYaw: input.bodyYaw,
      alignment: 1,
      reverseBlocked: false,
    };
  }

  const dirX = gapX / gapDist;
  const dirY = gapY / gapDist;
  const gapHeading = Math.atan2(dirY, dirX);
  const desiredHeading = Number.isFinite(input.preferredHeading) ? input.preferredHeading! : gapHeading;
  const wantBodyYaw = headingToBodyYaw(desiredHeading);
  const turnError = Math.abs(wrapAngle(wantBodyYaw - input.bodyYaw));
  const alignment = Math.cos(turnError);

  // Hysteretic pivot gate:
  // - Standstill: strict 0.50 rad (~29 deg) anti-crab-walk pivot first
  // - Active walking: smooth curved walk up to 0.72 rad (~41 deg); enter pivot > 0.72 rad
  // - Exiting pivot: release cleanly once aligned within 0.36 rad (~21 deg)
  const pivotThreshold = input.wasPivotBlocked
    ? 0.36
    : input.inMotion
      ? 0.72
      : 0.50;

  if (turnError > pivotThreshold) {
    return {
      stepX: 0,
      stepY: 0,
      groundStepPx: 0,
      desiredHeading,
      wantBodyYaw,
      alignment,
      reverseBlocked: true,
    };
  }

  // Smooth acceleration ramp as turn aligns: keeps curved walking fluid while slowing gracefully into tighter arcs.
  const rampEnd = input.inMotion ? 0.72 : 0.50;
  const rampStart = 0.16;
  const alignRamp = turnError <= rampStart
    ? 1
    : Math.max(input.inMotion ? 0.20 : 0, Math.min(1, (rampEnd - turnError) / Math.max(0.1, rampEnd - rampStart)));
  // Move strictly along the cat's actual facing `bodyYaw` (blending to exact target only in the
  // final <6px arrival snap) so paws NEVER slide sideways during a curve!
  const bodyDir = bodyYawToScreenDir(input.bodyYaw);
  const snapBlend = gapDist < 6 ? Math.max(0, Math.min(1, (6 - gapDist) / 4)) : 0;
  const moveXRaw = bodyDir.x + (dirX - bodyDir.x) * snapBlend;
  const moveYRaw = bodyDir.y + (dirY - bodyDir.y) * snapBlend;
  const moveLen = Math.hypot(moveXRaw, moveYRaw) || 1;
  const moveX = moveXRaw / moveLen;
  const moveY = moveYRaw / moveLen;
  const forwardProj = Math.max(0, gapX * moveX + gapY * moveY);
  const stepPx = Math.min(forwardProj, input.maxStepPx * alignRamp);
  const stepX = moveX * stepPx;
  const stepY = moveY * stepPx;
  const projY = verticalProjectionScale(input.camPitch ?? 0.42, input.camTargetY, input.camDist);
  const groundStepPx = Math.hypot(stepX, stepY / projY);

  return {
    stepX,
    stepY,
    groundStepPx,
    desiredHeading,
    wantBodyYaw,
    alignment,
    reverseBlocked: false,
  };
}

/**
 * Exact 1:1 stride-to-pixel width fraction for a given camera distance, FOV, stride, and duty factor.
 * One full gait cycle advances the cat by `stride / duty` world units, which projects to
 * `width * strideOverWidth` CSS pixels horizontally on the 3:2 canvas.
 */
export function computeStrideOverWidth(
  strideWorld: number,
  duty: number,
  camDist: number,
  tanHalfFov: number,
): number {
  const pxPerUnitOverWidth = (2 / 3) / Math.max(1e-5, 2 * camDist * tanHalfFov);
  return (strideWorld / Math.max(0.2, duty)) * pxPerUnitOverWidth;
}

/**
 * Closest time t in [0, 1] along segment A -> B to point C, plus squared distance.
 */
function closestPointOnSegment(a: Point2D, b: Point2D, c: Point2D): { t: number; point: Point2D; dist: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-8) {
    return { t: 1, point: { x: b.x, y: b.y }, dist: Math.hypot(b.x - c.x, b.y - c.y) };
  }
  const t = Math.max(0, Math.min(1, ((c.x - a.x) * abx + (c.y - a.y) * aby) / lenSq));
  const px = a.x + abx * t;
  const py = a.y + aby * t;
  return { t, point: { x: px, y: py }, dist: Math.hypot(px - c.x, py - c.y) };
}

/**
 * Earliest intersection t in [0, 1] of segment A -> B with circle (center, radius), or null.
 */
function firstCircleHit(a: Point2D, b: Point2D, center: Point2D, radius: number): { t: number; point: Point2D } | null {
  const dStart = Math.hypot(a.x - center.x, a.y - center.y);
  if (dStart <= radius) return { t: 0, point: { x: a.x, y: a.y } };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const qa = dx * dx + dy * dy;
  if (qa <= 1e-8) return null;
  const qb = 2 * (fx * dx + fy * dy);
  const qc = fx * fx + fy * fy - radius * radius;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / (2 * qa);
  if (t < 0 || t > 1) return null;
  return { t, point: { x: a.x + dx * t, y: a.y + dy * t } };
}

/**
 * Convert a desktop toy screen position into the 3D kitten's local floor-plane (x, z) coordinates
 * so front-paw swats (`toy-swat`) choose the nearest paw and aim directly onto the yarn ball!
 * Local +X = cat's left side, local +Z = forward in front of cat's nose.
 */
export function computeLocalToyAim(
  catPos: Point2D,
  toyPos: Point2D,
  widthPx: number,
  bodyYaw: number,
  camPitch: number,
  camDist: number,
  targetY: number,
): { x: number; z: number } {
  const safeW = Math.max(64, widthPx);
  const pawDepth = Math.max(0.5, camDist + Math.max(0, targetY) * Math.sin(camPitch));
  const pxPerUnit = (safeW * (2 / 3)) / (2 * pawDepth * KITTEN_TAN_HALF_FOV);
  const projY = verticalProjectionScale(camPitch);
  const wx = (toyPos.x - catPos.x) / pxPerUnit;
  const wz = (toyPos.y - catPos.y) / (pxPerUnit * projY);
  const c = Math.cos(bodyYaw);
  const s = Math.sin(bodyYaw);
  return {
    x: c * wx - s * wz,
    z: s * wx + c * wz,
  };
}

/**
 * Compute realistic 3D-calibrated toy chase target and swept paw/body contact for the 3D kitten.
 */
export function evaluateKittenToyContact(
  request: KittenToyRequest,
  geom: KittenGeometry,
): KittenToyContactResult {
  const catPos = geom.visualPos;
  const w = Math.max(80, geom.width);
  const dir = bodyYawToScreenDir(geom.bodyYaw);
  // Floor-plane front-paw strike zone calibrated to the actual 3D paw extension in kitten-player.js
  // (perspective-foreshortened on screen Y by ~sin(camPitch) ≈ 0.42, resting on floor y=0).
  const pawShiftX = dir.x * (w * 0.155);
  const pawShiftY = dir.y * (w * 0.068);
  const pawCenter: Point2D = {
    x: catPos.x + pawShiftX,
    y: catPos.y + pawShiftY,
  };
  // Torso/chest volume slightly above the foot anchor so a ball thrown straight at the cat bounces off cleanly.
  const bodyCenter: Point2D = {
    x: catPos.x + dir.x * (w * 0.025),
    y: catPos.y - w * 0.085,
  };

  const toyPos = request.position;
  const prevToyPos = request.previousPosition ?? toyPos;

  // Approach target: stop with front paws right at the yarn ball so the downward strike lands dead-on it.
  const toToyX = toyPos.x - catPos.x;
  const toToyY = toyPos.y - catPos.y;
  const toToyDist = Math.hypot(toToyX, toToyY);
  const standOff = request.kind === 'yarn'
    ? w * 0.135
    : request.kind === 'feather'
      ? w * 0.145
      : w * 0.055;
  const target: Point2D = toToyDist > standOff + 6
    ? {
        x: toyPos.x - (toToyX / toToyDist) * standOff,
        y: toyPos.y - (toToyY / toToyDist) * standOff,
      }
    : { ...catPos };

  // Contact radii calibrated to actual 3D kitten silhouette & cat-proportional yarn ball radius.
  const ballRadius = yarnBallRadiusForWidth(w);
  const pawReach = request.kind === 'yarn'
    ? Math.max(12, w * 0.080) + ballRadius
    : request.kind === 'feather'
      ? Math.max(26, w * 0.125)
      : Math.max(18, w * 0.095);
  const bodyRadius = request.kind === 'yarn'
    ? Math.max(12, w * 0.075) + ballRadius
    : Math.max(14, w * 0.065);

  // Swept segment intersection against both front paws and body core (prevents fast-ball tunneling!).
  const pawHit = firstCircleHit(prevToyPos, toyPos, pawCenter, pawReach);
  const bodyHit = request.kind === 'yarn'
    ? firstCircleHit(prevToyPos, toyPos, bodyCenter, bodyRadius)
    : null;

  let hit: { t: number; point: Point2D; origin: Point2D; minDist: number } | null = null;
  if (pawHit) {
    hit = { ...pawHit, origin: pawCenter, minDist: Math.max(18, w * 0.072) + ballRadius * 0.62 };
  }
  if (bodyHit && (!hit || bodyHit.t < hit.t)) {
    hit = { ...bodyHit, origin: bodyCenter, minDist: bodyRadius };
  }

  // Fallback static check at current toyPos in case previousPosition was equal or degenerate.
  if (!hit) {
    const segPaw = closestPointOnSegment(prevToyPos, toyPos, pawCenter);
    if (segPaw.dist <= pawReach) {
      hit = { t: segPaw.t, point: segPaw.point, origin: pawCenter, minDist: Math.max(18, w * 0.072) + ballRadius * 0.62 };
    }
  }

  if (!hit) {
    return { target, touching: false };
  }

  // Keep the yarn ball on the outer surface of the cat's paw/body so it never clips inside the mesh.
  let contactPosition = hit.point;
  if (request.kind === 'yarn') {
    const ox = contactPosition.x - hit.origin.x;
    const oy = contactPosition.y - hit.origin.y;
    const od = Math.hypot(ox, oy);
    if (od < hit.minDist * 0.85) {
      const nx = od > 1e-4 ? ox / od : (dir.x || 1);
      const ny = od > 1e-4 ? oy / od : dir.y;
      contactPosition = {
        x: hit.origin.x + nx * hit.minDist * 0.85,
        y: hit.origin.y + ny * hit.minDist * 0.85,
      };
    }
  }

  return {
    target,
    touching: true,
    contactPosition,
    petContactPosition: { ...catPos },
  };
}
