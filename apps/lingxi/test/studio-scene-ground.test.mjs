import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSceneGroundMetrics, resolveScene } from '../src/ui/studio-scene.ts';

const SCENES = ['atelier', 'mist', 'dusk', 'night', 'guofeng'];
const VIEWPORTS = [
  [860, 820],   // tall
  [1200, 780],  // standard
  [1680, 720],  // ultrawide
];

test('guofeng scene resolves cleanly and computes grounded floor strictly below wall horizon', () => {
  assert.equal(resolveScene('guofeng'), 'guofeng');
  for (const scene of SCENES) {
    for (const [w, h] of VIEWPORTS) {
      const m = computeSceneGroundMetrics(scene, w, h);
      assert.ok(
        m.floorScreenY > m.horizonScreenY,
        `${scene} @ ${w}x${h}: floorScreenY (${m.floorScreenY}) must be below horizonScreenY (${m.horizonScreenY}) so models never float`,
      );
      assert.ok(
        m.humanBottomPx >= 52 && m.humanBottomPx <= 116,
        `${scene} @ ${w}x${h}: humanBottomPx (${m.humanBottomPx}) out of dock-safe band`,
      );
      const pct = parseFloat(m.catGround);
      assert.ok(pct >= 80 && pct <= 96, `${scene} @ ${w}x${h}: catGround (${m.catGround}) out of floor band`);
    }
  }
});
