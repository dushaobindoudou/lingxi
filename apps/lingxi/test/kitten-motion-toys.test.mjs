import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLifeEngine } from '../../../packages/life-engine/src/index.mjs';
import {
  YARN_BALL_RADIUS_PX,
  bodyYawToScreenDir,
  computeAlignedStep,
  computeStrideOverWidth,
  evaluateKittenToyContact,
  headingToBodyYaw,
  shortestTurnDelta,
  verticalProjectionScale,
  yarnBallRadiusForWidth,
} from '../src/kitten-toy-contact.ts';
import { computeParabolicArcPreview, createYarnPhysics3D } from '../src/fx/yarn-physics.ts';

test('world-space bodyYaw maps all 4 screen headings consistently without orbiting camera', () => {
  // Right (0) -> +PI/2 (+X), Left (PI) -> -PI/2 (-X), Down (+PI/2) -> 0 (+Z), Up (-PI/2) -> PI (-Z)
  assert.ok(Math.abs(headingToBodyYaw(0) - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(Math.abs(headingToBodyYaw(Math.PI)) - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(headingToBodyYaw(Math.PI / 2)) < 1e-6);
  assert.ok(Math.abs(Math.abs(headingToBodyYaw(-Math.PI / 2)) - Math.PI) < 1e-6);

  const right = bodyYawToScreenDir(headingToBodyYaw(0));
  assert.ok(right.x > 0.99 && Math.abs(right.y) < 1e-6);
  const left = bodyYawToScreenDir(headingToBodyYaw(Math.PI));
  assert.ok(left.x < -0.99 && Math.abs(left.y) < 1e-6);
  const down = bodyYawToScreenDir(headingToBodyYaw(Math.PI / 2));
  assert.ok(Math.abs(down.x) < 1e-6 && down.y > 0.99);
});

test('stride-to-pixel calibration matches 1:1 perspective projection', () => {
  const tanHalfFov = Math.tan((14 * Math.PI) / 180);
  const frac = computeStrideOverWidth(0.42, 0.66, 2.46 * 1.16, tanHalfFov);
  // Expect ~0.298 of canvas width per full walk cycle
  assert.ok(frac > 0.28 && frac < 0.32, `unexpected stride fraction: ${frac}`);
});

test('3D kitten yarn collision rejects distant balls, catches paw contact, and sweeps fast throws', () => {
  const geom = { visualPos: { x: 500, y: 500 }, width: 468, bodyYaw: Math.PI / 2, stance: 1 };

  // Distant ball (180px ahead): must NOT touch, and chase target stands off in front of the ball.
  const far = evaluateKittenToyContact(
    { kind: 'yarn', position: { x: 680, y: 500 }, previousPosition: { x: 680, y: 500 }, petPosition: { x: 500, y: 500 } },
    geom,
  );
  assert.equal(far.touching, false);
  assert.ok(far.target.x < 680 - 30 && far.target.x > 500, `expected standoff target before ball, got ${far.target.x}`);

  // Ball touching front paw (~54px ahead + 19px ball radius): must register contact cleanly.
  const near = evaluateKittenToyContact(
    { kind: 'yarn', position: { x: 585, y: 500 }, previousPosition: { x: 590, y: 500 }, petPosition: { x: 500, y: 500 } },
    geom,
  );
  assert.equal(near.touching, true);
  assert.ok(near.contactPosition && near.contactPosition.x >= 560);

  // Fast thrown ball sweeping across front paws in a single frame must be intercepted without tunneling.
  const swept = evaluateKittenToyContact(
    { kind: 'yarn', position: { x: 460, y: 500 }, previousPosition: { x: 700, y: 500 }, petPosition: { x: 500, y: 500 } },
    geom,
  );
  assert.equal(swept.touching, true);
  assert.ok(swept.contactPosition && swept.contactPosition.x > 540, `expected swept surface contact, got ${swept.contactPosition?.x}`);
});

test('yarn ball thrown into cat during bat cooldown deflects instead of passing through body', () => {
  const geom = { visualPos: { x: 500, y: 500 }, width: 468, bodyYaw: Math.PI / 2, stance: 1 };
  const engine = createLifeEngine({
    bounds: { width: 1280, height: 800 },
    position: { x: 500, y: 500 },
    speed: 0,
    random: () => 0.5,
    toyInteraction: (req) => evaluateKittenToyContact(req, geom),
  });
  engine.setToy('yarn', { x: 580, y: 500 });
  engine.throwToy({ x: 0, y: 0 });
  // First contact triggers bat (sets cooldown)
  const first = engine.tick(100, null);
  assert.equal(first.batted, true);
  // Wait for windup to finish launching ball (at t=320)
  engine.tick(320, null);
  // Throw ball straight back into cat while still within 520ms bat cooldown (t=400)
  engine.moveToy({ x: 580, y: 500 });
  engine.throwToy({ x: -600, y: 0 });
  const after = engine.tick(416, null);
  assert.equal(after.batted, false);
  assert.ok(after.toy.velocity.x > 0, `expected ball to bounce back (+x), got vx=${after.toy.velocity.x}`);
  assert.ok(after.toy.position.x >= 500 + YARN_BALL_RADIUS_PX, 'ball should stay outside cat core');
});

test('true 360-degree shortestTurnDelta handles left-right flips via front and smooth +-PI crossing', () => {
  // Horizontal reversal (+PI/2 -> -PI/2) swings through FRONT (0 rad -> -PI)
  const flipToLeft = shortestTurnDelta(Math.PI / 2, -Math.PI / 2);
  assert.ok(Math.abs(flipToLeft + Math.PI) < 1e-6, `expected -PI front turn, got ${flipToLeft}`);

  const flipToRight = shortestTurnDelta(-Math.PI / 2, Math.PI / 2);
  assert.ok(Math.abs(flipToRight - Math.PI) < 1e-6, `expected +PI front turn, got ${flipToRight}`);

  // Walking UP-right (+2.8) steering slightly UP-left (-2.8) crosses +-PI smoothly (~+0.68 rad), never 320 deg spin!
  const crossTop = shortestTurnDelta(2.8, -2.8);
  assert.ok(crossTop > 0.65 && crossTop < 0.72, `expected smooth +0.68 rad top crossing, got ${crossTop}`);

  // Facing LEFT (-PI/2) -> Walk straight UP (PI): 90 deg turn (-PI/2)
  const leftToUp = shortestTurnDelta(-Math.PI / 2, Math.PI);
  assert.ok(Math.abs(Math.abs(leftToUp) - Math.PI / 2) < 1e-6, `expected 90 deg turn to UP, got ${leftToUp}`);

  // Facing LEFT (-PI/2) -> Walk straight DOWN (0): +90 deg turn (+PI/2)
  const leftToDown = shortestTurnDelta(-Math.PI / 2, 0);
  assert.ok(Math.abs(leftToDown - Math.PI / 2) < 1e-6, `expected +PI/2 turn to DOWN, got ${leftToDown}`);
});

test('computeAlignedStep blocks backwards moonwalking AND sideways crab-walking on vertical edges', () => {
  // 1. Cat facing RIGHT (+PI/2) while destination is LEFT -> MUST pivot in place first!
  const reversed = computeAlignedStep({
    visualPos: { x: 600, y: 400 },
    targetPos: { x: 300, y: 400 },
    bodyYaw: Math.PI / 2,
    maxStepPx: 12,
  });
  assert.equal(reversed.reverseBlocked, true);
  assert.equal(reversed.stepX, 0);
  assert.equal(reversed.stepY, 0);

  // Once cat turns LEFT (-PI/2) -> steps cleanly LEFT!
  const aligned = computeAlignedStep({
    visualPos: { x: 600, y: 400 },
    targetPos: { x: 300, y: 400 },
    bodyYaw: -Math.PI / 2,
    maxStepPx: 12,
  });
  assert.equal(aligned.reverseBlocked, false);
  assert.ok(aligned.stepX < -8 && Math.abs(aligned.stepY) < 1e-6);

  // 2. Vertical UP move along right edge while cat is still horizontal (-PI/2) -> MUST NOT crab-walk sideways!
  const crabUpBlocked = computeAlignedStep({
    visualPos: { x: 1180, y: 650 },
    targetPos: { x: 1180, y: 200 },
    bodyYaw: -Math.PI / 2,
    maxStepPx: 12,
  });
  assert.equal(crabUpBlocked.reverseBlocked, true);
  assert.equal(crabUpBlocked.stepX, 0);
  assert.equal(crabUpBlocked.stepY, 0);
  assert.ok(Math.abs(Math.abs(crabUpBlocked.wantBodyYaw) - Math.PI) < 1e-6, `expected wantBodyYaw +-PI, got ${crabUpBlocked.wantBodyYaw}`);

  // Once cat turns to face UP (+PI) -> steps cleanly straight UP!
  const alignedUp = computeAlignedStep({
    visualPos: { x: 1180, y: 650 },
    targetPos: { x: 1180, y: 200 },
    bodyYaw: Math.PI,
    maxStepPx: 12,
  });
  assert.equal(alignedUp.reverseBlocked, false);
  assert.ok(Math.abs(alignedUp.stepX) < 1e-6);
  assert.ok(alignedUp.stepY < -6, `expected straight UP step, got stepY=${alignedUp.stepY}`);

  // 3. Vertical DOWN move along right edge while cat is horizontal (+PI/2) -> MUST turn DOWN (0) first!
  const crabDownBlocked = computeAlignedStep({
    visualPos: { x: 1180, y: 200 },
    targetPos: { x: 1180, y: 650 },
    bodyYaw: Math.PI / 2,
    maxStepPx: 12,
  });
  assert.equal(crabDownBlocked.reverseBlocked, true);
  assert.equal(crabDownBlocked.stepX, 0);
  assert.equal(crabDownBlocked.stepY, 0);
  assert.ok(Math.abs(crabDownBlocked.wantBodyYaw) < 1e-6);

  // Once cat turns to face DOWN (0) -> steps cleanly straight DOWN and projects 1:1 to 3D ground plane!
  const alignedDown = computeAlignedStep({
    visualPos: { x: 1180, y: 200 },
    targetPos: { x: 1180, y: 650 },
    bodyYaw: 0,
    maxStepPx: 12,
    camPitch: 0.62,
  });
  assert.equal(alignedDown.reverseBlocked, false);
  assert.ok(Math.abs(alignedDown.stepX) < 1e-6);
  assert.ok(alignedDown.stepY > 11.5, `expected straight DOWN step, got stepY=${alignedDown.stepY}`);
  const expectedGround = Math.abs(alignedDown.stepY) / verticalProjectionScale(0.62);
  assert.ok(Math.abs(alignedDown.groundStepPx - expectedGround) < 1e-4, `groundStepPx mismatch: ${alignedDown.groundStepPx} vs ${expectedGround}`);
});

test('yarn ball radius scales proportionally with cat size and contact stays calibrated', () => {
  const smallR = yarnBallRadiusForWidth(117); // scale = 0.25
  const midR = yarnBallRadiusForWidth(234);   // scale = 0.50
  const largeR = yarnBallRadiusForWidth(468); // scale = 1.00
  assert.ok(smallR >= 10 && smallR <= 11, `expected small ball ~10px, got ${smallR}`);
  assert.ok(midR > smallR * 1.5 && midR < largeR * 0.6, `expected monotonic scaling: ${smallR} < ${midR} < ${largeR}`);
  assert.ok(largeR >= 32 && largeR <= 34, `expected large ball ~33px, got ${largeR}`);

  // Small cat should NOT prematurely hit a ball 48px away, whereas a large cat reaches it cleanly
  const smallContact = evaluateKittenToyContact(
    { kind: 'yarn', position: { x: 548, y: 500 }, previousPosition: { x: 548, y: 500 }, petPosition: { x: 500, y: 500 } },
    { visualPos: { x: 500, y: 500 }, width: 117, bodyYaw: Math.PI / 2, stance: 1 },
  );
  const largeContact = evaluateKittenToyContact(
    { kind: 'yarn', position: { x: 548, y: 500 }, previousPosition: { x: 548, y: 500 }, petPosition: { x: 500, y: 500 } },
    { visualPos: { x: 500, y: 500 }, width: 468, bodyYaw: Math.PI / 2, stance: 1 },
  );
  assert.equal(smallContact.touching, false);
  assert.equal(largeContact.touching, true);
});

test('3D yarn ball physics rolls with unit quaternions, arcs parabolically, bounces, and ricochets', () => {
  const phys = createYarnPhysics3D();
  phys.reset(400, 400);

  // 1. Grounded rolling right -> wy > 0, unit quaternion
  let s = phys.step({ dt: 1 / 60, x: 400, y: 400, vx: 180, vy: 0, radius: 16, held: false });
  s = phys.step({ dt: 1 / 60, x: 403, y: 400, vx: 180, vy: 0, radius: 16, held: false });
  assert.ok(s.omega[1] > 2, `expected positive +Y roll omega when moving right, got ${s.omega[1]}`);
  const qLen = Math.hypot(...s.quat);
  assert.ok(Math.abs(qLen - 1) < 1e-5, `quaternion drifted from unit length: ${qLen}`);

  // 2. Grounded rolling down -> wx > 0
  s = phys.step({ dt: 1 / 60, x: 403, y: 404, vx: 0, vy: 240, radius: 16, held: false });
  assert.ok(s.omega[0] > 2, `expected positive +X roll omega when moving down, got ${s.omega[0]}`);

  // 3. Cat paw swat -> launches into 3D airborne parabolic arc with perspective scaling & ground bounce!
  phys.onCatBat(1, -0.3, 16);
  let maxZ = 0;
  let floorBounces = 0;
  let px = 403;
  let py = 404;
  for (let i = 0; i < 90; i++) {
    px += 4;
    py -= 1.2;
    s = phys.step({ dt: 1 / 60, x: px, y: py, vx: 240, vy: -72, radius: 16, held: false });
    if (s.heightZ > maxZ) maxZ = s.heightZ;
    if (s.impact === 'floor') floorBounces++;
  }
  assert.ok(maxZ > 15, `expected clear 3D parabolic apex heightZ > 15, got ${maxZ}`);
  assert.ok(floorBounces >= 2, `expected multi-bounce parabolic trajectory (>=2 bounces), got ${floorBounces}`);

  // 4. Wall ricochet (sudden X velocity reversal) -> impact 'wall', lateral squashAxis 'x', upward hop
  s = phys.step({ dt: 1 / 60, x: px + 6, y: py, vx: 400, vy: 0, radius: 16, held: false });
  s = phys.step({ dt: 1 / 60, x: px + 2, y: py, vx: -250, vy: 0, radius: 16, held: false });
  assert.equal(s.impact, 'wall');
  assert.equal(s.squashAxis, 'x');
  assert.ok(s.vz > 50, `expected wall bounce hop vz > 50, got ${s.vz}`);

  // 5. 3D parabolic throw preview produces rising & falling 3D points
  const arc = computeParabolicArcPreview(300, 300, 20, 1, -0.2, 0.8, 16, 12);
  assert.equal(arc.length, 12);
  assert.ok(Math.max(...arc.map((p) => p.z)) > 40, 'expected throw preview arc to rise in 3D');
});

test('kitten-player.js uses full 360-degree world-space bodyYaw rotation with live sin(cam.pitch) projection', () => {
  const src = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  assert.match(src, /function rotateMatricesY\(/);
  assert.match(src, /function inverseRotateRayY\(/);
  assert.match(src, /cat\.cam\.yaw = 0;/);
  assert.match(src, /targetBodyYaw = wrap\(Math\.PI \/ 2 - input\.heading\);/);
  assert.match(src, /Math\.sin\(cat\.cam\.pitch\)/);
  assert.match(src, /input\.travelX/);
  assert.doesNotMatch(src, /kittenLumbarOffset/);
});
