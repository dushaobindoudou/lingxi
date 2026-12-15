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
 * Exact 3D ground-plane Y foreshortening factor `sin(camPitch)` for vertical screen movement.
 * Clamped to [0.45, 0.85] so initial camera tilt ramp never causes divide-by-near-zero leg spikes.
 */
export function verticalProjectionScale(camPitchRad: number): number {
  const pitch = Number.isFinite(camPitchRad) ? camPitchRad : 0.62;
  return Math.max(0.45, Math.min(0.85, Math.sin(pitch)));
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
  if (Math.abs(Math.abs(d) - Math.PI) < 0.22 && Math.abs(f) < 2.2 && Math.abs(t) < 2.2) {
    return t - f;
  }
  return d;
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
 * - When walking up, down, left, right, or diagonally, the cat's body MUST turn to point
 *   in the true movement direction (`wantBodyYaw = headingToBodyYaw(desiredHeading)`) BEFORE
 *   translating — eliminating both sideways crab-walking on screen edges and backwards moonwalking!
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
  const desiredHeading = Math.atan2(dirY, dirX);
  const wantBodyYaw = headingToBodyYaw(desiredHeading);
  const turnError = Math.abs(wrapAngle(wantBodyYaw - input.bodyYaw));
  const alignment = Math.cos(turnError);

  // Hard anti-crab-walk & anti-moonwalk invariant:
  // If the cat's nose is still > 45 deg (0.78 rad) off the travel direction, pivot-turn in place first!
  if (turnError > 0.78) {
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

  // Smooth acceleration ramp as turn completes (0.78 rad -> 0.24 rad).
  const alignRamp = turnError <= 0.24 ? 1 : Math.max(0, Math.min(1, (0.78 - turnError) / 0.54));
  const stepPx = Math.min(gapDist, input.maxStepPx * alignRamp);
  const stepX = dirX * stepPx;
  const stepY = dirY * stepPx;
  const projY = verticalProjectionScale(input.camPitch ?? 0.62);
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
 * Compute realistic 3D-calibrated toy chase target and swept paw/body contact for the 3D kitten.
 */
export function evaluateKittenToyContact(
  request: KittenToyRequest,
  geom: KittenGeometry,
): KittenToyContactResult {
  const catPos = geom.visualPos;
  const w = Math.max(120, geom.width);
  const dir = bodyYawToScreenDir(geom.bodyYaw);
  // Perspective-squashed Y so front paws don't reach abnormally far vertically on screen.
  const pawShiftX = dir.x * (w * 0.115);
  const pawShiftY = dir.y * (w * 0.052) - w * 0.015;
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

  // Approach target: stop with front paws right in front of the toy rather than trampling over it.
  const toToyX = toyPos.x - catPos.x;
  const toToyY = toyPos.y - catPos.y;
  const toToyDist = Math.hypot(toToyX, toToyY);
  const standOff = request.kind === 'yarn'
    ? w * 0.115
    : request.kind === 'feather'
      ? w * 0.135
      : w * 0.085;
  const target: Point2D = toToyDist > standOff + 6
    ? {
        x: toyPos.x - (toToyX / toToyDist) * standOff,
        y: toyPos.y - (toToyY / toToyDist) * standOff,
      }
    : { ...catPos };

  // Contact radii calibrated to actual 3D kitten silhouette & cat-proportional yarn ball radius.
  const ballRadius = yarnBallRadiusForWidth(w);
  const pawReach = request.kind === 'yarn'
    ? Math.max(16, w * 0.068) + ballRadius
    : request.kind === 'feather'
      ? Math.max(36, w * 0.125)
      : Math.max(20, w * 0.072);
  const bodyRadius = request.kind === 'yarn'
    ? Math.max(16, w * 0.075) + ballRadius
    : Math.max(18, w * 0.065);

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
