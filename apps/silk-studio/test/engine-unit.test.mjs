import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SilkWasmPhysics } from '../src/engine/physics/wasm-bridge.ts';
import { buildComplexIdolDance, buildAuthenticKeqingIdle } from '../src/engine/motion/complex-dance.ts';
import { encodeVmd, parseVmd } from '../src/engine/motion/vmd-parser.ts';
import { parseBvh } from '../src/engine/motion/bvh-parser.ts';
import { CHARACTERS, HOSIERY_STYLES, sampleCharacterLight } from '../src/engine/types.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'public', 'assets');

test('All exported v3 assets (6 GLBs, WASM, forefeet, 9 textures, 12 audio clips, idle CSV) exist', async () => {
  const mustExist = [
    'silk_physics_wasm.wasm',
    'forefoot-l.json',
    'forefoot-r.json',
    'keqing-idle.json',
    'manifest.json',
    ...CHARACTERS.map((c) => `models/${c.id}.glb`),
    'tex/Fiber.png',
    'tex/Floral.png',
    'tex/Jacquard.png',
    'tex/LaceBorder.png',
    'tex/MeshKnit.png',
    'tex/YaeToeAtlas.png',
    'tex/Hover.png',
    'tex/Pinch.png',
    'tex/Release.png',
    'audio/Moonroom.m4a',
    'audio/Pinch.m4a',
    'audio/Pinch2.m4a',
    'audio/Pinch3.m4a',
    'audio/Release.m4a',
    'audio/Release2.m4a',
    'audio/Release3.m4a',
    'audio/Snap.m4a',
    'audio/Snap2.m4a',
    'audio/Snap3.m4a',
    'audio/Rub.m4a',
    'audio/SkirtRub.m4a',
  ];

  for (const rel of mustExist) {
    const st = await fs.stat(path.join(ASSETS, rel));
    assert.ok(st.size > 100, `Asset ${rel} must be non-empty (${st.size} B)`);
  }
});

test('Rust WASM Physics: Skirt XPBD + Dynamic Leg Capsule Anti-Clipping + 4 Pins', async () => {
  const wasmBytes = await fs.readFile(path.join(ASSETS, 'silk_physics_wasm.wasm'));
  const phys = await SilkWasmPhysics.fromBytes(wasmBytes);

  const cols = 12;
  const rows = 5;
  const n = cols * rows;
  const rest = new Float32Array(n * 3);
  for (let j = 0; j < rows; j++) {
    const y = 0.85 - j * 0.09;
    const rad = 0.14 + j * 0.025;
    for (let i = 0; i < cols; i++) {
      const a = (i / cols) * Math.PI * 2;
      const k = j * cols + i;
      rest[k * 3] = Math.cos(a) * rad;
      rest[k * 3 + 1] = y;
      rest[k * 3 + 2] = Math.sin(a) * rad;
    }
  }
  phys.initSkirt(cols, rows, rest);
  phys.setSkirtTargets(rest, n);

  // Simulate a 75° high kick leg capsule pushing straight through front skirt (+Z)
  phys.setSkirtCapsules([
    { ax: 0.05, ay: 0.82, az: 0.0, bx: 0.05, by: 0.72, bz: 0.42, r0: 0.095, r1: 0.06 },
  ]);
  let totalResolved = 0;
  for (let s = 0; s < 30; s++) {
    phys.stepSkirt(1 / 60, 2);
    totalResolved += phys.getSkirtLastPenetrations();
  }

  assert.ok(totalResolved > 0, `High-kick capsule must actively resolve skirt collisions (resolved=${totalResolved})`);

  // Verify up to 4 pins work cleanly
  for (let p = 0; p < 4; p++) {
    const idx = (rows - 1) * cols + p * 3;
    phys.grabSkirt(idx, 0.25, 0.75, 0.25);
    const slot = phys.pinCurrentSkirt();
    assert.equal(slot, p);
  }
  assert.equal(phys.getSkirtPinCount(), 4);
  assert.equal(phys.pinCurrentSkirt(), -1, 'Max 4 pins enforced');
  phys.clearSkirtPins();
  assert.equal(phys.getSkirtPinCount(), 0);
});

test('Rust WASM Physics: 120Hz StockingPatch tension/tear + Folded Stocking Floor Cloth', async () => {
  const wasmBytes = await fs.readFile(path.join(ASSETS, 'silk_physics_wasm.wasm'));
  const phys = await SilkWasmPhysics.fromBytes(wasmBytes);

  const rings = 4;
  const sectors = 12;
  const count = 1 + rings * sectors;
  const rest = new Float32Array(count * 3);
  const norms = new Float32Array(count * 3);
  rest[1] = 0.45;
  norms[2] = 1;
  let k = 1;
  for (let r = 1; r <= rings; r++) {
    const rad = (r / rings) * 0.06;
    for (let s = 0; s < sectors; s++) {
      const a = (s / sectors) * Math.PI * 2;
      rest[k * 3] = Math.cos(a) * rad;
      rest[k * 3 + 1] = 0.45 + Math.sin(a) * rad;
      rest[k * 3 + 2] = 0;
      norms[k * 3 + 2] = 1;
      k++;
    }
  }
  phys.initPatch(rings, sectors, 0.06, 0.5, rest, norms);
  phys.setPatchGrip(true, 0, 0.45, 0.14); // strong outward pull past elastic threshold
  let res = { maxStrain: 0, torn: false };
  for (let i = 0; i < 12; i++) res = phys.stepPatch(1 / 60);
  assert.ok(res.maxStrain >= 1.0, `Expected high strain >= 1.0, got ${res.maxStrain}`);
  assert.equal(res.torn, true, 'Exceeding elastic limit must trigger tear');

  // Test folded stocking gravity + floor clamp
  phys.spawnFolded(0, [0.15, 0.35, 0.12], [0.1, 0.0, 0.2], 0.005);
  let verts = new Float32Array(45 * 3);
  for (let i = 0; i < 90; i++) verts = phys.stepFolded(0, 1 / 60);
  let minY = 1e9;
  for (let i = 0; i < 45; i++) {
    if (verts[i * 3 + 1] < minY) minY = verts[i * 3 + 1];
  }
  assert.ok(minY >= 0.0049, `Folded stocking must rest on floor without sinking (minY=${minY})`);
  assert.ok(minY < 0.08, `Folded stocking must fall onto floor (minY=${minY})`);
});

test('MMD .vmd binary round-trip & BVH parser produce valid canonical MotionClips', () => {
  const dance = buildComplexIdolDance();
  assert.equal(dance.bpm, 128);
  assert.ok(dance.duration >= 14.9 && dance.duration <= 15.1);
  assert.ok((dance.rotations.rightUpperLeg?.length ?? 0) > 400);

  // Round-trip complex dance through real Vocaloid Motion Data 0002 binary!
  const vmdBuf = encodeVmd(dance);
  const parsed = parseVmd(vmdBuf, 'RoundTripVMD', 128);
  assert.equal(parsed.source, 'vmd');
  assert.ok((parsed.rotations.hips?.length ?? 0) > 400);
  assert.ok((parsed.rotations.leftUpperLeg?.length ?? 0) > 400);
  assert.ok((parsed.morphs.smile?.length ?? 0) > 400);

  // BVH parser smoke
  const sampleBvh = `HIERARCHY
ROOT Hips
{
  OFFSET 0.0 90.0 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0.0 15.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site { OFFSET 0.0 10.0 0.0 }
  }
}
MOTION
Frames: 3
Frame Time: 0.033333
0 90 0 0 0 0 0 5 0
5 88 2 0 10 15 0 12 -5
10 85 4 0 20 30 0 18 -10
`;
  const bvhClip = parseBvh(sampleBvh, 'TestBVH');
  assert.equal(bvhClip.source, 'bvh');
  assert.equal(bvhClip.rootPos.length, 3);
  assert.equal(bvhClip.rotations.hips?.length, 3);
  assert.equal(bvhClip.rotations.spine?.length, 3);
});

test('17 Hosiery presets, CharacterLight interpolation & Keqing native idle clip', async () => {
  assert.equal(HOSIERY_STYLES.length, 17);
  const noon = sampleCharacterLight(0);
  const night = sampleCharacterLight(1);
  assert.ok(noon.colorTone > night.colorTone);
  assert.ok(night.bloomIntensity > noon.bloomIntensity);

  const idleJson = JSON.parse(await fs.readFile(path.join(ASSETS, 'keqing-idle.json'), 'utf8'));
  const idle = buildAuthenticKeqingIdle(idleJson);
  assert.equal(idle.duration, 14);
  assert.ok((idle.rotations.rightUpperArm?.length ?? 0) > 300);
});
