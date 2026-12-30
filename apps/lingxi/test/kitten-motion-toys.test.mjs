import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLifeEngine } from '../../../packages/life-engine/src/index.mjs';
import {
  GROUNDED_PIN_ACTIONS,
  LYING_ACTIONS,
  YARN_BALL_RADIUS_PX,
  actionCameraFraming,
  bodyYawToHeading,
  bodyYawToScreenDir,
  computeAlignedStep,
  computeLocalToyAim,
  computeStrideOverWidth,
  evaluateKittenToyContact,
  headingToBodyYaw,
  kittenCanvasWidthForViewport,
  projectKittenPoint,
  projectKittenPointY,
  projectedFloorAnchorY,
  resolveTravelHeading,
  shortestTurnDelta,
  stepCriticallyDamped,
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
  assert.match(src, /HANDCRAFTED_3D_ACTIONS/);
  assert.match(src, /wantWalk < 0\.06/);
  assert.match(src, /input\.renderW/);
  assert.doesNotMatch(src, /kittenLumbarOffset/);
});

test('resolveTravelHeading aims straight at engineTarget on walk start and holds steady near arrival', () => {
  // Cat was sitting at (1446, 408) after walking UP (stale engineHeading = -1.486),
  // and now starts wandering DOWN to (1452, 620).
  const startHeading = resolveTravelHeading({
    visualPos: { x: 1446, y: 408 },
    targetPos: { x: 1446.3, y: 407.9 },
    engineTarget: { x: 1452, y: 620 },
    engineHeading: -1.486,
    engineTurning: 3.0,
    currentHeading: -1.534,
    justStartedMoving: true,
  });
  // Must aim DOWN (~+PI/2), NOT UP (-1.486)!
  assert.ok(Math.abs(startHeading - Math.PI / 2) < 0.08, `expected ~+PI/2 downward heading, got ${startHeading}`);

  // During initial U-turn steering hook (high engineTurning, small gapDist), stay aimed at engineTarget!
  const hookHeading = resolveTravelHeading({
    visualPos: { x: 1446, y: 408 },
    targetPos: { x: 1451, y: 406 }, // temporary backward-right U-turn hook
    engineTarget: { x: 1452, y: 620 },
    engineHeading: -0.4,
    engineTurning: 2.8,
    currentHeading: startHeading,
    justStartedMoving: false,
  });
  assert.ok(Math.abs(hookHeading - Math.PI / 2) < 0.08, `expected U-turn hook to stay aimed DOWN, got ${hookHeading}`);

  // Near arrival (tiny gapDist < 5 and close to goal): must hold currentHeading without whipping backwards!
  const arrivalHeading = resolveTravelHeading({
    visualPos: { x: 1200, y: 829 },
    targetPos: { x: 1201, y: 830 },
    engineTarget: { x: 1201, y: 830 },
    engineHeading: -2.819,
    engineTurning: 0,
    currentHeading: -0.13,
    justStartedMoving: false,
  });
  assert.equal(arrivalHeading, -0.13);

  // bodyYawToHeading is the exact inverse of headingToBodyYaw
  for (const yaw of [-Math.PI / 2, -0.38, 0, 0.38, Math.PI / 2]) {
    assert.ok(Math.abs(headingToBodyYaw(bodyYawToHeading(yaw)) - yaw) < 1e-6);
  }
});

test('kittenCanvasWidthForViewport matches voxel cat apparent height 1:1 across screens, scales, and models', () => {
  const tanHalfFov = Math.tan((14 * Math.PI) / 180);
  // Voxel cat height at scale s on screen maxDim is ~1.05 * s * (maxDim / 5.2) ~= 0.202 * maxDim * s
  for (const [w, h] of [[1440, 900], [1512, 982], [1920, 1080]]) {
    const maxDim = Math.max(w, h);
    for (const scale of [0.25, 0.5, 1.0]) {
      const voxelH = 1.05 * scale * (maxDim / 5.2);
      // Adult models a (dist 2.66, meshH 0.994) and b/c (dist 2.88, meshH 0.995) must match within +-8%
      const wA = kittenCanvasWidthForViewport(w, h, scale, 'a');
      const hA = 0.994 * ((wA * 2) / 3) / (2 * 2.66 * tanHalfFov);
      const wC = kittenCanvasWidthForViewport(w, h, scale, 'c');
      const hC = 0.995 * ((wC * 2) / 3) / (2 * 2.88 * tanHalfFov);
      assert.ok(Math.abs(hA / voxelH - 1) < 0.08, `model a height ${hA} vs voxel ${voxelH}`);
      assert.ok(Math.abs(hC / voxelH - 1) < 0.08, `model c height ${hC} vs voxel ${voxelH}`);
      // Baby kitten lingxi stays within ~90-102% of adult/voxel height
      const wL = kittenCanvasWidthForViewport(w, h, scale, 'lingxi');
      const hL = 1.03 * ((wL * 2) / 3) / (2 * 3.00 * tanHalfFov);
      assert.ok(hL / voxelH > 0.88 && hL / voxelH < 1.04, `model lingxi height ${hL} vs voxel ${voxelH}`);
    }
  }
});

test('computeAlignedStep prevents sideways crab-walking during curved turns', () => {
  // 34 deg off-heading (> 0.50 rad) must pivot in place first
  const pivotFirst = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 }, // heading 0 -> wantBodyYaw = +PI/2
    bodyYaw: Math.PI / 2 - 0.60,
    maxStepPx: 12,
  });
  assert.equal(pivotFirst.reverseBlocked, true);
  assert.equal(pivotFirst.stepX, 0);
  assert.equal(pivotFirst.stepY, 0);

  // 18 deg off-heading (0.31 rad <= 0.50 rad) moves strictly along bodyYaw (zero lateral slip!)
  const curvedYaw = Math.PI / 2 - 0.31;
  const curved = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 },
    bodyYaw: curvedYaw,
    maxStepPx: 12,
  });
  assert.equal(curved.reverseBlocked, false);
  const stepLen = Math.hypot(curved.stepX, curved.stepY);
  assert.ok(stepLen > 1, `expected forward curved step, got ${stepLen}`);
  const bodyDir = bodyYawToScreenDir(curvedYaw);
  const dotForward = (curved.stepX * bodyDir.x + curved.stepY * bodyDir.y) / stepLen;
  assert.ok(dotForward > 0.999, `expected step strictly aligned with bodyYaw (dot=${dotForward})`);
});

import { createKittenDirectorDriver } from '../src/kitten-director.ts';
import { resolveActionAlias, resolveExpressionAlias } from '../src/anim/action-aliases.ts';
import { KITTEN_COATS } from '../src/data/kitten-catalogue.ts';
import { expressions as BUILTIN_EXPRESSIONS } from '../src/rig/art.ts';
import actionsData from '../src/data/actions.json' with { type: 'json' };

test('style switch unlocks modelLoadingLocked and kitten-player syncs headM, petting, and pivot steps', () => {
  const mainSrc = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(mainSrc, /modelLoadingLockDeadline/);
  assert.match(mainSrc, /renderer\.switchStyle\(wanted\)\.then\([\s\S]*?modelLoadingLocked = false;/);
  // Real 3D cat only: zero voxel Three.js renderer imports or 'voxel' boot path in main.ts
  assert.doesNotMatch(mainSrc, /from\s+['"]\.\/renderer\.ts['"]/);
  assert.doesNotMatch(mainSrc, /const launchStyle:\s*RenderStyle\s*=\s*'voxel'/);
  assert.match(mainSrc, /const launchStyle:\s*RenderStyle\s*=\s*parseRenderStyle/);
  assert.match(mainSrc, /initialStatus\?\.kittenModel/);
  assert.match(mainSrc, /initialStatus\?\.kittenCoat/);

  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  assert.match(playerSrc, /rotateMatricesY\(pet\.headM, bodyYaw, rotPivot\)/);
  assert.match(playerSrc, /function stepTurnFeet\(/);
  assert.match(playerSrc, /TURN_STEP_PHASE/);
  assert.match(playerSrc, /HIND_GLIDE/);
  assert.match(playerSrc, /RUN_TRAIL/);
  assert.match(playerSrc, /pivotMixVal/);
  assert.match(playerSrc, /pawDepth/);
  assert.match(playerSrc, /allowPointerTouch/);
  // pet-back must NOT force a seated cat to stand up
  const standBlock = playerSrc.match(/const STAND_ACTIONS = new Set\(\[[\s\S]*?\]\);/);
  assert.ok(standBlock, 'expected STAND_ACTIONS in kitten-player.js');
  assert.doesNotMatch(standBlock[0], /'pet-back'/);
});

test('all 61 actions and 30 expressions have full 3D parity in kitten-player.js and headless director', () => {
  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  const handcraftedBlock = playerSrc.match(/const HANDCRAFTED_3D_ACTIONS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(handcraftedBlock, 'expected HANDCRAFTED_3D_ACTIONS set in kitten-player.js');
  const handcraftedIds = new Set([...handcraftedBlock[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]));

  const handledIds = new Set([
    ...[...playerSrc.matchAll(/case\s+'([a-z0-9-]+)':/g)].map((m) => m[1]),
    ...[...playerSrc.matchAll(/actId\s*===\s*'([a-z0-9-]+)'/g)].map((m) => m[1]),
  ]);
  const allActionIds = actionsData.actions.map((a) => a.id);
  assert.ok(allActionIds.length >= 61, `expected >=61 built-in actions, got ${allActionIds.length}`);

  const missingFromSet = allActionIds.filter((id) => !handcraftedIds.has(id));
  const missingFromHandlers = allActionIds.filter((id) => !handledIds.has(id));
  assert.deepEqual(missingFromSet, [], `actions missing from HANDCRAFTED_3D_ACTIONS: ${missingFromSet.join(', ')}`);
  assert.deepEqual(missingFromHandlers, [], `actions with no 3D handler in kitten-player.js: ${missingFromHandlers.join(', ')}`);

  // Every eye, mouth, and symbol used by all 30 built-in expressions is mapped in kitten-player.js
  const exprNames = Object.keys(BUILTIN_EXPRESSIONS);
  assert.ok(exprNames.length >= 30, `expected >=30 expressions, got ${exprNames.length}`);
  const eyes = new Set(Object.values(BUILTIN_EXPRESSIONS).map((e) => e.eye).filter((v) => v && v !== 'open'));
  const symbols = new Set(Object.values(BUILTIN_EXPRESSIONS).map((e) => e.symbol).filter(Boolean));
  for (const eye of eyes) {
    assert.ok(
      playerSrc.includes(`'${eye}'`) || new RegExp(`\\b${eye}:`).test(playerSrc),
      `eye style '${eye}' missing in kitten-player.js`,
    );
  }
  for (const sym of symbols) {
    assert.ok(playerSrc.includes(`'${sym}'`), `expression symbol '${sym}' missing in kitten-player.js`);
  }
  assert.match(playerSrc, /mouth === 'open'/);

  // Headless kitten-director plays every action, resolves action & expression aliases, and reports KITTEN_COATS
  const driver = createKittenDirectorDriver();
  for (const id of allActionIds) {
    assert.equal(driver.playAction(id), true, `headless director failed to play action ${id}`);
  }
  assert.equal(resolveActionAlias('wb-wave-flag'), 'cheer');
  assert.equal(resolveActionAlias('坐下'), 'sit');
  assert.equal(driver.playAction('wb-wave-flag'), true);
  assert.equal(driver.playAction('坐下'), true);
  assert.equal(resolveExpressionAlias('收工', exprNames), '得意');
  assert.equal(resolveExpressionAlias('疑惑', exprNames), '困惑');
  assert.equal(resolveExpressionAlias('享受', exprNames), '陶醉');
  assert.equal(resolveExpressionAlias('待你确认', exprNames), '好奇');
  assert.equal(driver.playExpression('收工', 2000), true);
  assert.equal(driver.currentExpression.name, '得意');
  assert.equal(driver.playExpression('疑惑', 2000), true);
  assert.equal(driver.currentExpression.name, '困惑');

  const caps = driver.describeCapabilities();
  assert.equal(caps.actions.length, allActionIds.length);
  assert.equal(caps.expressions.length, exprNames.length);
  assert.equal(caps.skins.length, KITTEN_COATS.length);
  driver.dispose();
});

test('real 3D cat is fully decoupled from voxel renderer and voxel UI is retired', () => {
  const kittenRendererSrc = readFileSync(new URL('../src/kitten-renderer.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(kittenRendererSrc, /from\s+['"]\.\/renderer\.ts['"]/);
  assert.match(kittenRendererSrc, /createKittenDirectorDriver/);
  assert.match(kittenRendererSrc, /POTTY_STAGING_YAW/);
  assert.match(kittenRendererSrc, /performanceTargetWidth/);
  assert.match(kittenRendererSrc, /rumpScreenPoint:\s*\(onGround = false\)/);

  const quickMenuSrc = readFileSync(new URL('../src/ui/quick-menu.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(quickMenuSrc, /kitten-exit/);
  assert.doesNotMatch(quickMenuSrc, /方块猫/);

  const mgmtHtml = readFileSync(new URL('../management.html', import.meta.url), 'utf8');
  assert.doesNotMatch(mgmtHtml, /方块猫/);
  assert.doesNotMatch(mgmtHtml, /id="style-options"/);

  const mgmtSrc = readFileSync(new URL('../src/management.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(mgmtSrc, /RENDER_STYLES/);
  assert.match(mgmtSrc, /renderHomeModelSwitcher/);

  const rustLib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(rustLib, /KNOWN_RENDER_STYLES:\s*\[&str;\s*1\]\s*=\s*\["kitten"\]/);
});

test('vertical walk and gallop keep all paws and ears inside 3:2 canvas across all 4 models and camera presets', () => {
  const models = [
    { id: 'a', baseDist: 2.66, basePitch: 0.12, standTargetY: 0.32 },
    { id: 'b', baseDist: 2.88, basePitch: 0.12, standTargetY: 0.32 },
    { id: 'c', baseDist: 2.88, basePitch: 0.12, standTargetY: 0.32 },
    { id: 'lingxi', baseDist: 3.00, basePitch: 0.14, standTargetY: 0.30 },
  ];
  const presets = [
    { id: 'auto', elev: 0 },
    { id: 'shoulder', elev: 0.22 },
    { id: 'overhead', elev: 0.36 },
  ];
  for (const m of models) {
    for (const preset of presets) {
      const elevDistMargin = preset.elev > 0.12 ? 0.10 * Math.min(1, (preset.elev - 0.12) / 0.24) : 0;
      const pitch = m.basePitch + preset.elev + 0.30; // vertical facing: 0.16 + 0.14 * 1.0
      // Normal vertical walk (paw extends to z = +0.57 relative to rotPivot)
      const walkDist = m.baseDist * (1 + 0.10 + elevDistMargin);
      const walkPaw = projectKittenPointY(0.02, 0.57, m.standTargetY, 0, pitch, walkDist);
      const walkEarsBack = projectKittenPointY(0.84, -0.35, m.standTargetY, 0, pitch, walkDist);
      assert.ok(walkPaw.ndcY > -0.94, `${m.id} (${preset.id}) vertical walk paw clipped: ndcY=${walkPaw.ndcY}`);
      assert.ok(walkEarsBack.ndcY < 0.94, `${m.id} (${preset.id}) vertical walk ears clipped: ndcY=${walkEarsBack.ndcY}`);

      // Full vertical gallop (paw extends to z = +0.72 relative to rotPivot)
      const runDist = m.baseDist * (1 + 0.10 + 0.08 + elevDistMargin);
      const runPaw = projectKittenPointY(0.02, 0.72, m.standTargetY, 0, pitch, runDist);
      assert.ok(runPaw.ndcY > -0.97, `${m.id} (${preset.id}) vertical gallop paw clipped: ndcY=${runPaw.ndcY}`);
    }
  }

  // Floor anchor shifts smoothly & predictably to keep planted paws pixel-locked across sit <-> walk pitch changes
  const sitAnchor = projectedFloorAnchorY(0.38, -0.02, 0.12, 2.88);
  const horizAnchor = projectedFloorAnchorY(0.32, 0, 0.28, 2.88);
  const vertAnchor = projectedFloorAnchorY(0.32, 0, 0.42, 3.17);
  assert.ok(sitAnchor > 0.70 && sitAnchor < 0.82, `unexpected sitAnchor=${sitAnchor}`);
  assert.ok(horizAnchor > 0.65 && horizAnchor < 0.78, `unexpected horizAnchor=${horizAnchor}`);
  assert.ok(vertAnchor > 0.62 && vertAnchor < 0.75, `unexpected vertAnchor=${vertAnchor}`);
  // Moderate 3/4 pitches (0.28..0.44 rad) stay exact in verticalProjectionScale without premature clamp
  assert.ok(Math.abs(verticalProjectionScale(0.30) - Math.sin(0.30)) < 1e-6);
  assert.ok(Math.abs(verticalProjectionScale(0.42) - Math.sin(0.42)) < 1e-6);
});

test('curved walking flows smoothly up to ~41 deg with hysteresis and turning mechanics stay synchronized', () => {
  // Already walking (`inMotion = true`), 34 deg curve (0.60 rad) -> flows forward strictly along bodyYaw (no hard brake!)
  const curveYaw = Math.PI / 2 - 0.60;
  const curved = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 },
    bodyYaw: curveYaw,
    maxStepPx: 12,
    camPitch: 0.34,
    inMotion: true,
    wasPivotBlocked: false,
  });
  assert.equal(curved.reverseBlocked, false);
  const stepLen = Math.hypot(curved.stepX, curved.stepY);
  assert.ok(stepLen > 2.2, `expected smooth curved forward step, got ${stepLen}`);
  const bodyDir = bodyYawToScreenDir(curveYaw);
  const dotForward = (curved.stepX * bodyDir.x + curved.stepY * bodyDir.y) / stepLen;
  assert.ok(dotForward > 0.999, `curved walk must stay strictly aligned with bodyYaw (dot=${dotForward})`);

  // Sharp 55 deg turn (0.96 rad > 0.72 rad) while walking -> cleanly enters in-place pivot turn
  const sharp = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 },
    bodyYaw: Math.PI / 2 - 0.96,
    maxStepPx: 12,
    inMotion: true,
    wasPivotBlocked: false,
  });
  assert.equal(sharp.reverseBlocked, true);

  // Hysteresis: while pivoting (`wasPivotBlocked = true`), stays in pivot at 28 deg (0.49 rad > 0.36 rad)
  // and releases cleanly at 18 deg (0.31 rad <= 0.36 rad) without boundary chatter!
  const holdPivot = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 },
    bodyYaw: Math.PI / 2 - 0.49,
    maxStepPx: 12,
    inMotion: true,
    wasPivotBlocked: true,
  });
  assert.equal(holdPivot.reverseBlocked, true);

  const releasePivot = computeAlignedStep({
    visualPos: { x: 500, y: 500 },
    targetPos: { x: 700, y: 500 },
    bodyYaw: Math.PI / 2 - 0.31,
    maxStepPx: 12,
    inMotion: true,
    wasPivotBlocked: true,
  });
  assert.equal(releasePivot.reverseBlocked, false);

  // Analytical critically-damped spring MUST have ZERO sign flips / wobble even at 180ms-400ms GPU stalls!
  for (const dt of [0.016, 0.08, 0.18, 0.40]) {
    let x = 0.708;
    let v = 0;
    const target = 1.20;
    let prevSign = 0;
    for (let i = 0; i < 12; i++) {
      const r = stepCriticallyDamped(target - x, v, 6.0, dt, 3.6);
      x += r.step;
      v = r.vel;
      const s = Math.sign(r.step);
      if (prevSign && s) assert.equal(s, prevSign, `spring oscillated at dt=${dt} step=${i}`);
      if (s) prevSign = s;
    }
    assert.ok(x <= target + 1e-4, `spring overshot target at dt=${dt}: x=${x}`);
  }

  // Exact perspective floor projection ratio accounts for camera target height (+targetY * cos^2(p) / pawDepth)
  const perspRatio = verticalProjectionScale(0.42, 0.32, 3.17);
  assert.ok(perspRatio > Math.sin(0.42) + 0.06 && perspRatio < 0.54, `unexpected perspRatio=${perspRatio}`);

  // Verify low-FPS phase-crossing turn stepping, analytical spring, body-driven pitch, and no turnArcGround double-count
  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  assert.match(playerSrc, /function stepCriticallyDamped\(/);
  assert.match(playerSrc, /phaseCrossed/);
  assert.match(playerSrc, /stanceYawGate/);
  assert.match(playerSrc, /turnArcX/);
  assert.match(playerSrc, /floorProjY/);
  assert.doesNotMatch(playerSrc, /turnArcGround/);
  assert.match(playerSrc, /vertFacing = Math\.abs\(Math\.cos\(bodyYaw\)\)/);
  assert.match(playerSrc, /input\.syncBodyYaw/);
});

test('3D ear folding uses calibrated ear.fold/pivot/share (never raw [0,0,1]) and yarn aim targets the nearest paw', () => {
  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  // Never rotate ear.bones[0] around raw [0, 0, 1] without ear.pivot!
  assert.doesNotMatch(playerSrc, /ear\.bones\[0\],\s*\[\[\s*\[0,\s*0,\s*1\]/);
  assert.doesNotMatch(playerSrc, /extra\.push\(\[ear\.bones\[0\],\s*\[0,\s*0,\s*1\]/);
  assert.match(playerSrc, /ear\.fold/);
  assert.match(playerSrc, /ear\.pivot/);
  assert.match(playerSrc, /ear\.share\[bi\]/);
  assert.match(playerSrc, /input\.toyAim/);

  // Cat facing RIGHT (+PI/2) at (500, 500): ball ahead & slightly UP (580, 480) is on the cat's LEFT side (+localX, +localZ)
  const aimLeft = computeLocalToyAim(
    { x: 500, y: 500 },
    { x: 580, y: 480 },
    468,
    Math.PI / 2,
    0.34,
    2.88,
    0.32,
  );
  assert.ok(aimLeft.z > 0.25 && aimLeft.z < 0.60, `expected forward localZ ~0.38, got ${aimLeft.z}`);
  assert.ok(aimLeft.x > 0.05, `ball above right-facing cat must be on cat's LEFT (+localX), got ${aimLeft.x}`);

  // Ball ahead & slightly DOWN (580, 520) is on the cat's RIGHT side (-localX, +localZ)
  const aimRight = computeLocalToyAim(
    { x: 500, y: 500 },
    { x: 580, y: 520 },
    468,
    Math.PI / 2,
    0.34,
    2.88,
    0.32,
  );
  assert.ok(aimRight.z > 0.25, `expected forward localZ, got ${aimRight.z}`);
  assert.ok(aimRight.x < -0.05, `ball below right-facing cat must be on cat's RIGHT (-localX), got ${aimRight.x}`);
});

test('jump and rear-up camera framing keeps ear tips comfortably inside the 3:2 canvas across all 5 models', () => {
  const models = [
    { id: 'lingxi', baseDist: 3.00, basePitch: 0.14, standTargetY: 0.30, earY: 0.90 },
    { id: 'a', baseDist: 2.66, basePitch: 0.12, standTargetY: 0.32, earY: 0.86 },
    { id: 'b', baseDist: 2.88, basePitch: 0.12, standTargetY: 0.32, earY: 0.86 },
    { id: 'c', baseDist: 2.88, basePitch: 0.12, standTargetY: 0.32, earY: 0.86 },
    { id: 'e', baseDist: 2.74, basePitch: 0.12, standTargetY: 0.32, earY: 0.82 },
  ];
  const jumps = [
    { id: 'hop-catch', progress: 0.54, extraY: 0.175 + 0.65 * Math.sin(0.21) },
    { id: 'pounce', progress: 0.58, extraY: 0.125 + 0.65 * Math.sin(0.16) },
    { id: 'rear-up', progress: 0.50, extraY: 0.035 + 0.65 * Math.sin(0.22) },
    { id: 'cheer', progress: 0.50, extraY: 0.035 + 0.65 * Math.sin(0.22) },
    { id: 'startle', progress: 0.28, extraY: 0.075 },
  ];
  for (const m of models) {
    for (const j of jumps) {
      const framing = actionCameraFraming(j.id, j.progress);
      assert.ok(framing.panY > 0.08 && framing.distBoost > 0.10, `${j.id} missing jump framing headroom`);
      const targetY = m.standTargetY + framing.panY;
      const dist = m.baseDist * (1 + framing.distBoost);
      const earProj = projectKittenPointY(m.earY + j.extraY, 0.20, targetY, 0, m.basePitch, dist);
      assert.ok(
        earProj.ndcY < 0.90,
        `${m.id} ${j.id} ears too close to top edge: ndcY=${earProj.ndcY.toFixed(3)}`,
      );
    }
  }
});

test('lying, crouching, sleeping, and potty actions pin locomotion and stay non-legFree', () => {
  for (const id of ['loaf', 'curled-sleep', 'side-nap', 'purr-settle', 'belly-up', 'roll-left', 'roll-right', 'sit']) {
    assert.ok(LYING_ACTIONS.has(id), `${id} must be in LYING_ACTIONS`);
    assert.ok(GROUNDED_PIN_ACTIONS.has(id), `${id} must be in GROUNDED_PIN_ACTIONS`);
  }
  for (const id of ['stalk-crouch', 'pounce', 'hop-catch', 'play-bow', 'bow', 'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig']) {
    assert.ok(GROUNDED_PIN_ACTIONS.has(id), `${id} must be in GROUNDED_PIN_ACTIONS`);
  }

  // Director must mark every lying, crouching, bow, and potty action as non-legFree so engine.hold pins them.
  const driver = createKittenDirectorDriver();
  for (const id of ['loaf', 'curled-sleep', 'side-nap', 'belly-up', 'sit', 'stalk-crouch', 'bow', 'play-bow', 'pounce', 'potty-pee', 'potty-poop', 'potty-dig']) {
    assert.equal(driver.playAction(id), true);
    assert.equal(driver.playingAction?.legFree, false, `${id} must NOT be legFree`);
  }
  driver.dispose();

  const rendererSrc = readFileSync(new URL('../src/kitten-renderer.ts', import.meta.url), 'utf8');
  assert.match(rendererSrc, /GROUNDED_PIN_ACTIONS/);
  assert.match(rendererSrc, /LYING_ACTIONS/);
  assert.match(rendererSrc, /estimatedLyingBlend/);
  assert.match(rendererSrc, /actionCameraFraming/);

  const mainSrc = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(mainSrc, /function pinEngineForAction\(/);

  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  assert.match(playerSrc, /function stepWalkLegStates\(/);
  assert.match(playerSrc, /walkLegState/);
  assert.match(playerSrc, /LYING_ACTIONS/);
  assert.match(playerSrc, /GROUNDED_PIN_ACTIONS/);
  // Potty pee must use a feline two-hind-leg squat (no dog-style single hind-leg lift)
  const peeBlock = playerSrc.match(/case 'potty-pee':\s*\{[\s\S]*?break;\s*\}/);
  assert.ok(peeBlock, 'expected potty-pee handler in kitten-player.js');
  assert.doesNotMatch(peeBlock[0], /p\.legs\[3\]\.air/);
  assert.match(peeBlock[0], /p\.legs\[2\]\.g\[1\]/);
  assert.match(peeBlock[0], /p\.legs\[3\]\.g\[1\]/);

  // 3D rump projection aligns under the tail behind rotPivot at staged potty angles
  const yaw = Math.PI - 0.96; // sin > 0 -> head right, rump left (-x) & closer to camera (+z)
  const rump = projectKittenPoint(Math.sin(yaw) * -0.34, 0.14, Math.cos(yaw) * -0.34, 0.32, 0, 0.14, 2.88);
  const floor = projectKittenPoint(Math.sin(yaw) * -0.34, 0.01, Math.cos(yaw) * -0.34, 0.32, 0, 0.14, 2.88);
  assert.ok(rump.canvasX < 0.45, `staged rump should project to left of center: ${rump.canvasX}`);
  assert.ok(floor.canvasY > rump.canvasY + 0.04, `floor under rump must lie below rump: ${floor.canvasY} vs ${rump.canvasY}`);
});

test('3D stage-fx adaptation, realistic poop-dig staging, perf logging, and athletic gallop parameters stay intact', () => {
  const fxSrc = readFileSync(new URL('../src/fx/stage-fx.ts', import.meta.url), 'utf8');
  // Must use individual CSS translate/rotate so shake & tilt never overwrite kitten canvas translate3d!
  assert.match(fxSrc, /@keyframes lingxi-shake[\s\S]*?translate:/);
  assert.match(fxSrc, /@keyframes lingxi-tilt[\s\S]*?rotate:/);
  assert.match(fxSrc, /function resolveShakeTarget\(/);
  assert.match(fxSrc, /\.lingxi-fx-layer\.lingxi-fx-floor\s*\{\s*z-index:\s*1;/);

  const pottySrc = readFileSync(new URL('../src/fx/potty-fx.ts', import.meta.url), 'utf8');
  assert.match(pottySrc, /POOP_SEGMENTS/);
  assert.match(pottySrc, /function drawPoopCapsule\(/);
  assert.match(pottySrc, /function drawSandMound\(/);
  assert.doesNotMatch(pottySrc, /SOFT_SERVE/);

  const perfSrc = readFileSync(new URL('../src/fx/performances.ts', import.meta.url), 'utf8');
  assert.match(perfSrc, /function closeUpFaceAnchor\(/);
  assert.match(perfSrc, /function logPerfBeat\(/);

  const rendererSrc = readFileSync(new URL('../src/kitten-renderer.ts', import.meta.url), 'utf8');
  assert.match(rendererSrc, /FRONT_STAGING_ACTIONS/);
  assert.match(rendererSrc, /'potty-dig':\s*-0\.96/);
  assert.match(rendererSrc, /visualPosition:/);
  assert.match(rendererSrc, /gapDrivenSpeed/);
  assert.ok(GROUNDED_PIN_ACTIONS.has('kiss-nuzzle'), 'kiss-nuzzle must be pinned so the cat never runs while kissing');

  const playerSrc = readFileSync(new URL('../src-tauri/src/kitten-player.js', import.meta.url), 'utf8');
  assert.match(playerSrc, /GAIT\.duty - 0\.24 \* runBlend/);
  assert.match(playerSrc, /baseStride \* \(1 \+ 0\.34 \* runBlend\)/);
  assert.match(playerSrc, /baseLift \* \(1 \+ 0\.62 \* runBlend\)/);
});

test('toy chase supports kick/stomp/tap yarn physics, instant hold release, and action cancellation', () => {
  const driver = createKittenDirectorDriver();
  assert.equal(driver.playAction('nod-yes'), true);
  assert.equal(driver.playingAction?.id, 'nod-yes');
  driver.cancelAction();
  assert.equal(driver.playingAction, null, 'cancelAction immediately frees the cat to chase a moving toy');
  driver.dispose();

  const mainSrc = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(mainSrc, /laserEscaped/);
  assert.match(mainSrc, /yarnRolledAway/);
  assert.match(mainSrc, /batKind === 'stomp'/);
  assert.match(mainSrc, /batKind === 'kick'/);
});
