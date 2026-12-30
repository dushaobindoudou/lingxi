import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { repairHumanSkinning } from '../src/human-skin-fix.ts';
import { HOSIERY_PRESETS } from '../src/data/hosiery-presets.ts';
import { HUMAN_ULTIMATES, isHumanUltimate } from '../src/fx/human-ultimate-fx.ts';
import { HUMAN_ACTIONS, resolveHumanAction } from '../src/human-rig-animator.ts';
import { dances, danceFor } from '../src/human-dance.ts';

test('all 17 original hosiery presets ship real preview thumbnails under public/human-models/hosiery', (t) => {
  assert.equal(HOSIERY_PRESETS.length, 17);
  for (let i = 0; i < 17; i++) {
    const preset = HOSIERY_PRESETS[i];
    assert.equal(preset.preview, `/human-models/hosiery/look${i}.png`);
    const abs = new URL(`../public${preset.preview}`, import.meta.url);
    if (!fs.existsSync(abs)) { t.skip('第三方角色模型未同步：node scripts/sync-local-assets.mjs'); return; }
    assert.ok(fs.statSync(abs).size > 10_000, `thumbnail too small: ${abs}`);
  }
});

test('all 5 dances (Charleston + 4 K-Pop/Idol/Catwalk) and 4 Ultimate VFX actions resolve cleanly', () => {
  for (const id of ['dance-charleston', 'dance-super-shy', 'dance-whiplash', 'dance-idol']) {
    assert.ok(danceFor(id), `missing dance ${id}`);
    assert.equal(resolveHumanAction(id), id);
  }
  assert.ok(dances.length >= 5);

  assert.equal(HUMAN_ULTIMATES.length, 4);
  for (const ult of HUMAN_ULTIMATES) {
    assert.ok(isHumanUltimate(ult.id));
    assert.equal(resolveHumanAction(ult.id), ult.id);
    assert.ok(HUMAN_ACTIONS.some((a) => a.id === ult.id));
  }
});

test('repairHumanSkinning strips stray arm weights on cloth islands and stitches upper thigh rim to Pelvis', () => {
  const root = new THREE.Group();
  const pelvis = new THREE.Bone(); pelvis.name = 'Bip001 Pelvis'; pelvis.position.set(0, 0.90, 0);
  const uArmL = new THREE.Bone(); uArmL.name = 'Bip001 L UpperArm'; uArmL.position.set(0.18, 1.32, 0);
  const fArmL = new THREE.Bone(); fArmL.name = 'Bip001 L Forearm'; fArmL.position.set(0.36, 1.12, 0);
  const handL = new THREE.Bone(); handL.name = 'Bip001 L Hand'; handL.position.set(0.50, 0.96, 0);
  const uArmR = new THREE.Bone(); uArmR.name = 'Bip001 R UpperArm'; uArmR.position.set(-0.18, 1.32, 0);
  const fArmR = new THREE.Bone(); fArmR.name = 'Bip001 R Forearm'; fArmR.position.set(-0.36, 1.12, 0);
  const handR = new THREE.Bone(); handR.name = 'Bip001 R Hand'; handR.position.set(-0.50, 0.96, 0);
  const skirtBone = new THREE.Bone(); skirtBone.name = '+SkirtS L A1'; skirtBone.position.set(0.12, 0.72, 0);
  const thighL = new THREE.Bone(); thighL.name = 'Bip001 L Thigh'; thighL.position.set(0.08, 0.84, 0);
  const thighR = new THREE.Bone(); thighR.name = 'Bip001 R Thigh'; thighR.position.set(-0.08, 0.84, 0);
  root.add(pelvis, uArmL, fArmL, handL, uArmR, fArmR, handR, skirtBone, thighL, thighR);
  root.updateMatrixWorld(true);

  const geo = new THREE.BufferGeometry();
  // Island A (v0,v1,v2): coat hem hanging below hip (minY=0.62) mixing arm + skirt -> arm weight MUST be stripped
  // Island B (v3,v4,v5): thigh stocking vertices -> v3 (y=0.84) gets Pelvis stitch, v4 (y=0.55) stays pure thigh
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    0.15, 0.62, 0.05,
    0.16, 0.68, 0.05,
    0.14, 0.70, 0.05,
    0.08, 0.84, 0.05,
    0.08, 0.55, 0.05,
    0.09, 0.56, 0.05,
  ], 3));
  geo.setIndex([0, 1, 2, 3, 4, 5]);
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
    1, 7, 0, 0,
    7, 0, 0, 0,
    7, 0, 0, 0,
    8, 0, 0, 0,
    8, 0, 0, 0,
    8, 0, 0, 0,
  ], 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
    0.35, 0.65, 0, 0,
    1.0, 0, 0, 0,
    1.0, 0, 0, 0,
    1.0, 0, 0, 0,
    1.0, 0, 0, 0,
    1.0, 0, 0, 0,
  ], 4));
  geo.setAttribute('_stocking_coords', new THREE.Float32BufferAttribute([
    0, 0, 0, 2,
    0, 0, 0, 2,
    0, 0, 0, 2,
    0.08, 0.84, 0.05, 1,
    0.08, 0.55, 0.05, 1,
    0.09, 0.56, 0.05, 1,
  ], 4));

  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  mesh.name = 'Body';
  mesh.bind(new THREE.Skeleton([pelvis, uArmL, fArmL, handL, uArmR, fArmR, handR, skirtBone, thighL, thighR]));
  root.add(mesh);

  repairHumanSkinning(root, 'huangquan');

  const sw = geo.attributes.skinWeight;
  const si = geo.attributes.skinIndex;
  assert.equal(sw.getX(0), 0);
  assert.ok(Math.abs(sw.getY(0) - 1.0) < 1e-5);

  let pelWTop = 0;
  for (let k = 0; k < 4; k++) {
    if (si.getComponent(3, k) === 0) pelWTop += sw.getComponent(3, k);
  }
  assert.ok(pelWTop > 0.45, `expected pelvis stitch weight > 0.45, got ${pelWTop}`);

  let pelWMid = 0;
  for (let k = 0; k < 4; k++) {
    if (si.getComponent(4, k) === 0) pelWMid += sw.getComponent(4, k);
  }
  assert.equal(pelWMid, 0);
});

test('huangquan.glb leg, boot-cuff, and hip seams stay watertight under deep squat flexion', async (t) => {
  const { existsSync } = await import('node:fs');
  const modelUrl = new URL('../public/human-models/huangquan.glb', import.meta.url);
  if (!existsSync(modelUrl)) {
    t.skip('huangquan.glb not present');
    return;
  }
  const { readFile } = await import('node:fs/promises');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const bytes = await readFile(modelUrl);
  const end = 20 + bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, end).toString());
  for (const mesh of json.meshes) for (const p of mesh.primitives) delete p.material;
  delete json.materials;
  delete json.images;
  delete json.textures;
  const text = JSON.stringify(json);
  const chunk = Buffer.from(text + ' '.repeat((4 - (Buffer.byteLength(text) % 4)) % 4));
  const glb = Buffer.concat([bytes.subarray(0, 20), chunk, bytes.subarray(end)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(chunk.length, 12);

  const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length), '');
  const root = gltf.scene;
  repairHumanSkinning(root, 'huangquan');
  root.updateMatrixWorld(true);

  const body1 = root.getObjectByName('Body_1');
  const body2 = root.getObjectByName('Body_2');
  assert.ok(body1?.isSkinnedMesh && body2?.isSkinnedMesh);

  const v = new THREE.Vector3();
  const collect = (m) => {
    const mat = root.matrixWorld.clone().invert().multiply(m.matrixWorld);
    const out = [];
    for (let i = 0; i < m.geometry.attributes.position.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(mat);
      out.push({ i, p: v.clone() });
    }
    return out;
  };
  const b1V = collect(body1);
  const b2V = collect(body2);
  const grid = new Map();
  for (const it of b1V) {
    const k = `${Math.round(it.p.x * 100)},${Math.round(it.p.y * 100)},${Math.round(it.p.z * 100)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(it);
  }
  const pairs = [];
  for (const it of b2V) {
    const gx = Math.round(it.p.x * 100);
    const gy = Math.round(it.p.y * 100);
    const gz = Math.round(it.p.z * 100);
    let best = null;
    let bd = 0.012 * 0.012;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const c of grid.get(`${gx + dx},${gy + dy},${gz + dz}`) ?? []) {
            const d = c.p.distanceToSquared(it.p);
            if (d < bd) { bd = d; best = c; }
          }
        }
      }
    }
    if (best) pairs.push({ b1: best.i, b2: it.i, d0: Math.sqrt(bd) });
  }
  assert.ok(pairs.length > 500, `expected >500 Body_1<->Body_2 seam pairs, got ${pairs.length}`);

  const lThigh = body1.skeleton.bones.find((b) => /L[\s_]*Thigh/i.test(b.name));
  const lCalf = body1.skeleton.bones.find((b) => /L[\s_]*Calf/i.test(b.name));
  const rThigh = body1.skeleton.bones.find((b) => /R[\s_]*Thigh/i.test(b.name));
  const rCalf = body1.skeleton.bones.find((b) => /R[\s_]*Calf/i.test(b.name));
  lThigh.rotation.x = -1.1;
  lCalf.rotation.x = 1.6;
  rThigh.rotation.x = -1.1;
  rCalf.rotation.x = 1.6;
  root.updateMatrixWorld(true);

  const m1 = root.matrixWorld.clone().invert().multiply(body1.matrixWorld);
  const m2 = root.matrixWorld.clone().invert().multiply(body2.matrixWorld);
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  let maxCoincidentTear = 0;
  let maxNearTear = 0;
  for (const pr of pairs) {
    body1.getVertexPosition(pr.b1, v1).applyMatrix4(m1);
    body2.getVertexPosition(pr.b2, v2).applyMatrix4(m2);
    const tear = v1.distanceTo(v2) - pr.d0;
    if (pr.d0 < 0.004) maxCoincidentTear = Math.max(maxCoincidentTear, tear);
    maxNearTear = Math.max(maxNearTear, tear);
  }
  assert.ok(maxCoincidentTear < 0.002, `HuangQuan coincident seam tore by ${(maxCoincidentTear * 100).toFixed(2)}cm`);
  assert.ok(maxNearTear < 0.010, `HuangQuan near-seam tore by ${(maxNearTear * 100).toFixed(2)}cm under deep squat`);
});
