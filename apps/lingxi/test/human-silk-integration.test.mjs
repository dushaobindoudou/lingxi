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
  for (const id of ['dance-charleston', 'dance-super-shy', 'dance-whiplash', 'dance-idol', 'dance-catwalk']) {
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
