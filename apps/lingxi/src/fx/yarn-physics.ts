// Pure, deterministic 3D rigid-body & parabolic trajectory physics for the desktop yarn ball.
// Drives:
//   - True 3D quaternion rolling without slipping when grounded (`wx = dy/(R*dt), wy = dx/(R*dt)`)
//   - Airborne angular momentum conservation across 3D parabolic bounce arcs
//   - Gravity, multi-bounce elastic restitution, wall ricochet spin transfer, and squash-and-stretch
//   - Real 3D parabolic aim preview points when winding up a throw

export type YarnImpactKind = 'floor' | 'wall' | 'launch' | 'bat' | null;

export interface YarnPhysicsInput {
  dt: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  held: boolean;
  charge?: number;
}

export interface YarnPhysicsState {
  /** Height above the desktop floor plane (CSS px, >= 0). */
  heightZ: number;
  /** Vertical velocity above the desktop floor plane (CSS px/s). */
  vz: number;
  /** Unit orientation quaternion [x, y, z, w] in Three.js world frame (+X right, +Y screen-up, +Z toward viewer). */
  quat: [number, number, number, number];
  /** 3D angular velocity [wx, wy, wz] in rad/s. */
  omega: [number, number, number];
  /** Elastic squash-and-stretch factor (0 = spherical, > 0 flattened along impact axis, < 0 stretched). */
  squash: number;
  /** Which axis is currently squashed ('z' = vertical/floor landing, 'x' = left/right wall, 'y' = top/bottom wall). */
  squashAxis: 'z' | 'x' | 'y';
  /** Perspective scale multiplier (> 1 as the ball arcs upward toward the viewer in 3/4 view). */
  perspectiveScale: number;
  /** Shadow scale multiplier on the floor plane. */
  shadowScale: number;
  /** Shadow opacity multiplier on the floor plane (0..1). */
  shadowAlpha: number;
  /** True when the ball is airborne above the desktop floor. */
  airborne: boolean;
  /** Impact event that occurred on this step (if any), for micro sparks/puffs. */
  impact: YarnImpactKind;
  /** Impact intensity (0..1). */
  impactStrength: number;
}

export interface ParabolicPreviewPoint {
  x: number;
  y: number;
  z: number;
  alpha: number;
  radiusScale: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function multiplyQuat(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function normalizeQuat(q: [number, number, number, number]): [number, number, number, number] {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function axisAngleQuat(ax: number, ay: number, az: number, angle: number): [number, number, number, number] {
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-8 || Math.abs(angle) < 1e-8) return [0, 0, 0, 1];
  const half = angle * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

export interface YarnPhysics3D {
  reset(x: number, y: number): void;
  onCatBat(dirX?: number, dirY?: number, radius?: number): void;
  step(input: YarnPhysicsInput): YarnPhysicsState;
  readonly state: YarnPhysicsState;
}

export function createYarnPhysics3D(): YarnPhysics3D {
  let heightZ = 0;
  let vz = 0;
  let quat: [number, number, number, number] = [0, 0, 0, 1];
  let omega: [number, number, number] = [0, 0, 0];
  let squash = 0;
  let squashVel = 0;
  let squashAxis: 'z' | 'x' | 'y' = 'z';
  let lastPos: { x: number; y: number } | null = null;
  let lastVel = { x: 0, y: 0 };
  let wasHeld = false;

  let currentState: YarnPhysicsState = {
    heightZ: 0,
    vz: 0,
    quat: [0, 0, 0, 1],
    omega: [0, 0, 0],
    squash: 0,
    squashAxis: 'z',
    perspectiveScale: 1,
    shadowScale: 1,
    shadowAlpha: 1,
    airborne: false,
    impact: null,
    impactStrength: 0,
  };

  function reset(x: number, y: number) {
    heightZ = 0;
    vz = 0;
    omega = [0, 0, 0];
    squash = 0;
    squashVel = 0;
    squashAxis = 'z';
    lastPos = { x, y };
    lastVel = { x: 0, y: 0 };
    wasHeld = false;
  }

  function onCatBat(dirX = 1, dirY = 0, radius = 16) {
    const scaleBoost = clamp(radius / 18, 0.72, 1.45);
    const mag = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / mag;
    const uy = dirY / mag;
    // Crisp upward 3D arc + lively topspin/sidespin when swatted by the cat's paw!
    vz = Math.max(vz, (250 + Math.abs(ux) * 90) * scaleBoost);
    heightZ = Math.max(heightZ, 1.5);
    omega = [
      omega[0] * 0.35 + uy * 12,
      omega[1] * 0.35 + ux * 15,
      omega[2] * 0.35 + (ux >= 0 ? -7.5 : 7.5),
    ];
    squashAxis = 'z';
    squash = 0.24;
    squashVel = -1.6;
  }

  function step(input: YarnPhysicsInput): YarnPhysicsState {
    const dt = Math.max(0.002, Math.min(0.06, input.dt || 1 / 60));
    const R = Math.max(6, input.radius || 16);
    const scaleBoost = clamp(R / 18, 0.72, 1.45);
    const gravity = 1480 * (0.78 + 0.22 * scaleBoost);

    if (!lastPos) {
      lastPos = { x: input.x, y: input.y };
      lastVel = { x: input.vx, y: input.vy };
      wasHeld = input.held;
    }

    const dx = input.x - lastPos.x;
    const dy = input.y - lastPos.y;
    lastPos = { x: input.x, y: input.y };

    let impact: YarnImpactKind = null;
    let impactStrength = 0;

    // 1. Throw launch detection (release from hand with velocity) -> real 3D parabolic arc + spin!
    const speed = Math.hypot(input.vx, input.vy);
    if (wasHeld && !input.held && speed > 65) {
      vz = clamp(190 + speed * 0.38, 190, 560) * scaleBoost;
      heightZ = Math.max(heightZ, R * 0.85);
      // Impart realistic forward roll + subtle English spin from the throw
      omega = [
        (input.vy / R) * 0.92,
        (input.vx / R) * 0.92,
        clamp((input.vx - input.vy) * 0.012, -10, 10),
      ];
      squashAxis = 'z';
      squash = -0.14; // brief vertical stretch on launch!
      squashVel = 0;
      impact = 'launch';
      impactStrength = clamp(speed / 900, 0.25, 1);
    }
    wasHeld = input.held;

    // 2. Wall ricochet detection (horizontal or vertical velocity sign flip)
    if (!input.held) {
      const hitXWall = lastVel.x * input.vx < -1400;
      const hitYWall = lastVel.y * input.vy < -1400;
      if (hitXWall || hitYWall) {
        const wallSpeed = Math.hypot(lastVel.x, lastVel.y);
        squashAxis = hitXWall ? 'x' : 'y';
        squash = clamp(wallSpeed / 1600, 0.14, 0.28);
        squashVel = -1.4;
        vz = Math.max(vz, clamp(105 + wallSpeed * 0.16, 110, 260) * scaleBoost);
        // Transfer tangential wall friction into real 3D spin!
        omega[2] = clamp(omega[2] + (hitXWall ? -input.vy : input.vx) * 0.025, -18, 18);
        impact = 'wall';
        impactStrength = clamp(wallSpeed / 850, 0.25, 1);
      }
    }
    lastVel = { x: input.vx, y: input.vy };

    // 3. Vertical 3D trajectory (gravity + multi-bounce elastic restitution)
    if (input.held) {
      const targetHoldZ = R * 1.35 + clamp(input.charge ?? 0, 0, 1) * R * 0.45;
      heightZ += (targetHoldZ - heightZ) * (1 - Math.exp(-dt * 16));
      vz = 0;
      // Gentle playful spin while charging in hand
      const ch = clamp(input.charge ?? 0, 0, 1);
      omega = [
        omega[0] * Math.exp(-dt * 7) + ch * 2.2 * dt * 10,
        omega[1] * Math.exp(-dt * 7) + ch * 3.5 * dt * 10,
        omega[2] * Math.exp(-dt * 7),
      ];
    } else {
      vz -= gravity * dt;
      heightZ += vz * dt;
      if (heightZ <= 0) {
        heightZ = 0;
        if (vz < -85 * scaleBoost) {
          const hitSpeed = -vz;
          squashAxis = 'z';
          squash = clamp(hitSpeed / 1100, 0.08, 0.30);
          squashVel = -1.2;
          // Elastic wool bounce restitution (e = 0.57 -> 3-4 distinct decreasing parabolic hops!)
          vz = hitSpeed * 0.57;
          impact = impact ?? 'floor';
          impactStrength = Math.max(impactStrength, clamp(hitSpeed / 520, 0.2, 1));
        } else {
          vz = 0;
        }
      }
    }

    // 4. True 3D Angular Velocity & Quaternion Integration
    const airborne = heightZ > 0.8 || Math.abs(vz) > 25;
    if (!input.held) {
      if (!airborne) {
        // Grounded: exact no-slip 3D rolling constraint!
        // In Three.js (+X right, +Y screen-up, +Z toward viewer), floor contact is at (0, 0, -R):
        //   v_world = (+dx/dt, -dy/dt, 0), no-slip => wy = +(dx/dt)/R, wx = +(dy/dt)/R.
        const targetWx = dy / (R * dt);
        const targetWy = dx / (R * dt);
        const grip = 1 - Math.exp(-dt * 28);
        omega[0] += (targetWx - omega[0]) * grip;
        omega[1] += (targetWy - omega[1]) * grip;
        omega[2] *= Math.exp(-dt * 8.5);
      } else {
        // Airborne: conserve 3D spin through the parabolic arc with light aerodynamic drag
        const airDamp = Math.exp(-dt * 0.55);
        omega[0] *= airDamp;
        omega[1] *= airDamp;
        omega[2] *= airDamp;
      }
    }

    const omegaMag = Math.hypot(omega[0], omega[1], omega[2]);
    if (omegaMag > 1e-4) {
      const dq = axisAngleQuat(omega[0], omega[1], omega[2], omegaMag * dt);
      quat = normalizeQuat(multiplyQuat(dq, quat));
    }

    // 5. Underdamped spring for crisp elastic squash-and-stretch rebound
    const sqK = 220;
    const sqDamp = 15;
    squashVel += (-sqK * squash - sqDamp * squashVel) * dt;
    squash += squashVel * dt;
    if (Math.abs(squash) < 0.001 && Math.abs(squashVel) < 0.01) {
      squash = 0;
      squashVel = 0;
    }

    // 6. 3D perspective depth & ground shadow coupling
    const heightNorm = clamp(heightZ / (R * 9.5), 0, 1.4);
    const perspectiveScale = 1 + heightNorm * 0.24;
    const shadowScale = clamp(1 - heightNorm * 0.38, 0.44, 1.0);
    const shadowAlpha = clamp(1 - heightNorm * 0.58, 0.22, 1.0);

    currentState = {
      heightZ,
      vz,
      quat: [...quat] as [number, number, number, number],
      omega: [...omega] as [number, number, number],
      squash,
      squashAxis,
      perspectiveScale,
      shadowScale,
      shadowAlpha,
      airborne,
      impact,
      impactStrength,
    };
    return currentState;
  }

  return {
    reset,
    onCatBat,
    step,
    get state() {
      return currentState;
    },
  };
}

/**
 * Compute a real 3D parabolic aim preview (including first floor bounce!) when charging a throw.
 */
export function computeParabolicArcPreview(
  startX: number,
  startY: number,
  startZ: number,
  aimDx: number,
  aimDy: number,
  charge: number,
  radius: number,
  steps = 11,
): ParabolicPreviewPoint[] {
  const dirLen = Math.hypot(aimDx, aimDy);
  if (dirLen < 1e-3) return [];
  const ux = aimDx / dirLen;
  const uy = aimDy / dirLen;
  const ch = clamp(charge, 0, 1);
  const speed = 260 + (1250 - 260) * ch;
  const scaleBoost = clamp(radius / 18, 0.72, 1.45);
  const gravity = 1480 * (0.78 + 0.22 * scaleBoost);

  let x = startX;
  let y = startY;
  let z = Math.max(0, startZ);
  let vx = ux * speed;
  let vy = uy * speed;
  let vz = clamp(190 + speed * 0.38, 190, 560) * scaleBoost;
  const stepDt = 0.045;
  const points: ParabolicPreviewPoint[] = [];

  for (let i = 1; i <= steps; i++) {
    const drag = Math.exp(-1.9 * stepDt);
    vx *= drag;
    vy *= drag;
    vz -= gravity * stepDt;
    x += vx * stepDt;
    y += vy * stepDt;
    z += vz * stepDt;
    if (z < 0) {
      z = 0;
      vz = Math.abs(vz) * 0.57;
    }
    const u = i / steps;
    points.push({
      x,
      y,
      z,
      alpha: (1 - u * 0.85) * (0.35 + 0.5 * ch),
      radiusScale: 1 + clamp(z / (radius * 9.5), 0, 1.2) * 0.24,
    });
  }
  return points;
}
