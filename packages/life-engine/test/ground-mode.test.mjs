import test from 'node:test';
import assert from 'node:assert/strict';
import { createLifeEngine } from '../src/index.mjs';

test('groundMode keeps autonomous roaming on the bottom desktop floor', () => {
  let seed = 42;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const engine = createLifeEngine({
    bounds: { width: 1200, height: 800 },
    position: { x: 800, y: 780 },
    groundMode: true,
    random,
  });
  engine.setMargins({
    left: 0,
    right: 0,
    top: 40,
    bottom: 10,
    roam: { left: 40, right: 40, top: 120, bottom: 10 },
  });

  const floorY = 790;
  let sawWander = false;
  for (let t = 0; t <= 20_000; t += 100) {
    const snap = engine.tick(t, null);
    if (snap.state === 'wander') sawWander = true;
    assert.equal(Math.round(snap.position.y), floorY, `cat left floor at t=${t}: y=${snap.position.y}`);
    assert.equal(snap.grounded, true);
    assert.equal(snap.groundAltitude, 0);
  }
  assert.ok(sawWander, 'cat should wander horizontally along the desktop floor');
});

test('groundMode drops the cat smoothly with gravity back onto the floor after drag release', () => {
  const engine = createLifeEngine({
    bounds: { width: 1200, height: 800 },
    position: { x: 600, y: 790 },
    groundMode: true,
  });
  engine.setMargins({
    left: 0,
    right: 0,
    top: 40,
    bottom: 10,
    roam: { left: 40, right: 40, top: 120, bottom: 10 },
  });

  // Drag the cat up into mid-air
  engine.beginDrag({ x: 600, y: 790 });
  engine.updateDrag({ x: 600, y: 300 });
  const lifted = engine.tick(100, { x: 600, y: 300 });
  assert.equal(lifted.state, 'dragged');
  assert.ok(lifted.position.y < 350);
  assert.equal(lifted.grounded, false);
  assert.ok((lifted.groundAltitude ?? 0) > 400);

  // Release and simulate frames until landed
  engine.endDrag(120);
  let prevY = lifted.position.y;
  let landed = false;
  for (let t = 140; t <= 3000; t += 20) {
    const snap = engine.tick(t, null);
    assert.ok(snap.position.y >= prevY - 1e-6, 'gravity must move cat monotonically downward');
    prevY = snap.position.y;
    if (snap.grounded) {
      landed = true;
      assert.equal(Math.round(snap.position.y), 790);
      break;
    }
  }
  assert.ok(landed, 'cat should land back on the desktop floor after drag release');
});

test('groundMode resetPosition places cat grounded on the desktop floor', () => {
  const engine = createLifeEngine({
    bounds: { width: 1000, height: 700 },
    groundMode: true,
  });
  engine.setMargins({
    left: 0,
    right: 0,
    top: 40,
    bottom: 12,
    roam: { left: 40, right: 40, top: 120, bottom: 12 },
  });
  engine.resetPosition();
  const snap = engine.tick(0, null);
  assert.equal(snap.grounded, true);
  assert.equal(Math.round(snap.position.y), 688);
});

test('groundMode reverses direction cleanly on the floor without spinning in place', () => {
  const engine = createLifeEngine({
    bounds: { width: 1200, height: 800 },
    position: { x: 800, y: 790 },
    groundMode: true,
  });
  engine.setMargins({
    left: 0,
    right: 0,
    top: 40,
    bottom: 10,
    roam: { left: 40, right: 40, top: 120, bottom: 10 },
  });

  // Walk left first so heading is PI, then immediately reverse right while cursor sits near floor.
  engine.suggestMoveTo({ x: 300, y: 790 }, 0, 8000, 1.5);
  for (let t = 50; t <= 1200; t += 50) {
    const s = engine.tick(t, null);
    assert.equal(Math.round(s.position.y), 790);
  }
  const midX = engine.tick(1250, null).position.x;
  engine.suggestMoveTo({ x: 1000, y: 790 }, 1300, 10000, 1.5);
  let totalHeadingFlip = 0;
  let prevH = engine.tick(1300, { x: midX + 80, y: 785 }).heading;
  let endX = midX;
  for (let t = 1350; t <= 6500; t += 50) {
    const s = engine.tick(t, { x: midX + 80, y: 785 });
    assert.equal(Math.round(s.position.y), 790, `reversal lifted off floor at t=${t}`);
    const d = Math.abs(Math.atan2(Math.sin(s.heading - prevH), Math.cos(s.heading - prevH)));
    totalHeadingFlip += d;
    prevH = s.heading;
    endX = s.position.x;
  }
  assert.ok(endX > midX + 180, `cat should travel rightward smoothly after reversal (midX=${midX}, endX=${endX})`);
  assert.ok(totalHeadingFlip < Math.PI * 1.5, `cat should turn once instead of spinning (totalHeadingFlip=${totalHeadingFlip})`);
});

test('groundMode reaches elevated targets horizontally without spinning or stalling under them', () => {
  const engine = createLifeEngine({
    bounds: { width: 1200, height: 800 },
    position: { x: 260, y: 790 },
    groundMode: true,
  });
  engine.setMargins({
    left: 0,
    right: 0,
    top: 40,
    bottom: 10,
    roam: { left: 40, right: 40, top: 120, bottom: 10 },
  });

  // Elevated destination (like a feather wand or cursor high above the floor)
  engine.suggestMoveTo({ x: 860, y: 220 }, 0, 12000, 1.5);
  let totalTurn = 0;
  let prevH = engine.tick(0, null).heading;
  let arrived = false;
  for (let t = 50; t <= 12000; t += 50) {
    const s = engine.tick(t, null);
    assert.equal(Math.round(s.position.y), 790);
    totalTurn += Math.abs(Math.atan2(Math.sin(s.heading - prevH), Math.cos(s.heading - prevH)));
    prevH = s.heading;
    if (Math.abs(s.position.x - 860) <= 15 && s.state === 'idle') {
      arrived = true;
      break;
    }
  }
  assert.ok(arrived, 'grounded cat should arrive under elevated target.x and return to idle');
  assert.ok(totalTurn < Math.PI * 1.5, `grounded cat should not spin in place (totalTurn=${totalTurn})`);
});
