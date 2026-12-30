import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HumanClothPhysics, classifyGarmentBone, sampleClothWind } from '../src/human-cloth-physics.ts';

function makeHumanRig(characterId, includeGrid = false) {
  const root = new THREE.Group();
  const hips = new THREE.Bone(); hips.name = 'Bip001 Pelvis'; hips.position.set(0, 0.90, 0);
  const spine = new THREE.Bone(); spine.name = 'Bip001 Spine'; spine.position.set(0, 0.12, 0);
  const chest = new THREE.Bone(); chest.name = 'Bip001 Spine2'; chest.position.set(0, 0.22, 0);
  const head = new THREE.Bone(); head.name = 'Bip001 Head'; head.position.set(0, 0.26, 0);
  const thighL = new THREE.Bone(); thighL.name = 'Bip001 L Thigh'; thighL.position.set(0.09, -0.06, 0);
  const calfL = new THREE.Bone(); calfL.name = 'Bip001 L Calf'; calfL.position.set(0, -0.40, 0);
  const footL = new THREE.Bone(); footL.name = 'Bip001 L Foot'; footL.position.set(0, -0.40, 0);
  const thighR = new THREE.Bone(); thighR.name = 'Bip001 R Thigh'; thighR.position.set(-0.09, -0.06, 0);
  const calfR = new THREE.Bone(); calfR.name = 'Bip001 R Calf'; calfR.position.set(0, -0.40, 0);
  const footR = new THREE.Bone(); footR.name = 'Bip001 R Foot'; footR.position.set(0, -0.40, 0);

  root.add(hips);
  hips.add(spine, thighL, thighR);
  spine.add(chest);
  chest.add(head);
  thighL.add(calfL); calfL.add(footL);
  thighR.add(calfR); calfR.add(footR);

  // Articulated skirt/coat chain (+SkirtS L A1..A4, +HemF L A1, +SleeveB L A1..A2, +HairB L A1..A3)
  const addChain = (parent, names, stepVec) => {
    const out = [];
    let cur = parent;
    for (const n of names) {
      const b = new THREE.Bone();
      b.name = n;
      b.position.copy(stepVec);
      cur.add(b);
      cur = b;
      out.push(b);
    }
    return out;
  };
  const skirtS = addChain(hips, ['+SkirtS L A1', '+SkirtS L A2', '+SkirtS L A3', '+SkirtS L A4'], new THREE.Vector3(0.02, -0.10, 0));
  skirtS[0].position.set(0.14, -0.04, 0.02);
  const frontFlap = addChain(hips, ['+HemF L A1', '+HemF L A2'], new THREE.Vector3(0, -0.12, 0));
  frontFlap[0].position.set(0.09, -0.02, 0.11);
  const sleeveB = addChain(chest, ['+SleeveB L A1', '+SleeveB L A2'], new THREE.Vector3(0, -0.14, 0));
  sleeveB[0].position.set(0.24, 0.02, -0.04);
  const hairB = addChain(head, ['+HairB L A1', '+HairB L A2', '+HairB L A3'], new THREE.Vector3(0, -0.14, -0.02));
  hairB[0].position.set(0.04, 0.04, -0.10);

  let hemBones = [];
  let ribbonBones = [];
  if (includeGrid) {
    const cols = 12, rows = 4;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ang = (c / cols) * Math.PI * 2;
        const rad = 0.16 + r * 0.035;
        const b = new THREE.Bone();
        b.name = `Hem${r * cols + c}`;
        b.position.set(Math.sin(ang) * rad, -0.04 - r * 0.09, Math.cos(ang) * rad);
        hips.add(b);
        hemBones.push(b);
      }
    }
    ribbonBones = addChain(chest, ['RibbonL', 'Ribbon1L', 'Ribbon2L', 'Ribbon3L', 'Ribbon4L', 'Ribbon5L', 'RibbonTipL'], new THREE.Vector3(0, -0.09, -0.01));
    ribbonBones[0].position.set(0.08, -0.05, -0.12);
  }

  root.updateMatrixWorld(true);
  const bones = { hips, spine, chest, head, thighL, calfL, footL, thighR, calfR, footR };
  return { root, bones, skirtS, frontFlap, sleeveB, hairB, hemBones, ribbonBones };
}

function resetRigPose(rig) {
  rig.root.traverse((o) => {
    if (o.userData.restP) o.position.copy(o.userData.restP);
    if (o.userData.restQ) o.quaternion.copy(o.userData.restQ);
  });
}

function saveRigPose(rig) {
  rig.root.traverse((o) => {
    o.userData.restP = o.position.clone();
    o.userData.restQ = o.quaternion.clone();
  });
}

test('classifyGarmentBone separates real garments from hair, ornaments, and rigid bags/panels', () => {
  assert.equal(classifyGarmentBone('Hem42', 'keqing').category, 'skirt');
  assert.equal(classifyGarmentBone('Hem42', 'keqing').isCloth, true);
  assert.equal(classifyGarmentBone('SashL', 'keqing').category, 'sash');
  assert.equal(classifyGarmentBone('Ribbon2L', 'keqing').category, 'ribbon');
  assert.equal(classifyGarmentBone('+SkirtS L A1', 'huangquan').category, 'skirt');
  assert.equal(classifyGarmentBone('+SleeveB L A1', 'yaemiko').category, 'sleeve');
  assert.equal(classifyGarmentBone('+SleeveB L A1', 'raiden').category, 'sleeve');
  assert.equal(classifyGarmentBone('+LegBagS L', 'huangquan').category, 'rigid');
  assert.equal(classifyGarmentBone('+WaistBagB', 'yaemiko').category, 'rigid');
  assert.equal(classifyGarmentBone('+HairB L A1', 'furina').category, 'hair');
  assert.equal(classifyGarmentBone('+HairB L A1', 'furina').isCloth, false);
});

test('calm indoor breeze produces zero upward skirt self-floating and slim capsules stay tight', () => {
  const kq = makeHumanRig('keqing', true);
  saveRigPose(kq);
  const restHemY = kq.hemBones[kq.hemBones.length - 1].getWorldPosition(new THREE.Vector3()).y;
  const kqPhys = new HumanClothPhysics(kq.root, kq.bones, 'keqing');
  const stats = kqPhys.garmentStats;
  assert.ok(stats.radii.thigh <= 0.070 && stats.radii.calf <= 0.052);
  for (let i = 0; i < 60; i++) {
    resetRigPose(kq);
    kqPhys.step({
      dt: 1 / 60, time: i / 60, windStrength: 0.29, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: 0, thighRPitch: 0, armLeftSign: 1,
      walk: 0, danceActive: false, squat: 0,
    });
  }
  const hemY = kq.hemBones[kq.hemBones.length - 1].getWorldPosition(new THREE.Vector3()).y;
  assert.ok(hemY <= restHemY + 0.008, `skirt floated upward in calm breeze: rest=${restHemY.toFixed(4)} now=${hemY.toFixed(4)}`);
});

test('sampleClothWind scales monotonically with strength and stays zero when calm', () => {
  const calm = sampleClothWind(2.5, 0, 0);
  assert.equal(calm.strength, 0);
  const breeze = sampleClothWind(2.5, 0.6, 0);
  const gale = sampleClothWind(2.5, 1.8, 0);
  assert.ok(breeze.strength > 0.2);
  assert.ok(gale.strength > breeze.strength * 2.5);
  assert.ok(Math.abs(Math.hypot(gale.dirX, gale.dirZ) - 1) < 1e-5);
});

test('all-character cloth physics deflects articulated chains coherently with wind and zero NaN', () => {
  const rig = makeHumanRig('huangquan', false);
  saveRigPose(rig);
  const restTip = rig.skirtS[3].getWorldPosition(new THREE.Vector3());
  const physics = new HumanClothPhysics(rig.root, rig.bones, 'huangquan');
  assert.ok(physics.stats.chains >= 10);

  // Calm air keeps rest skirt tip flush near bind pose (zero static ballooning)
  for (let i = 0; i < 40; i++) {
    resetRigPose(rig);
    physics.step({
      dt: 1 / 60, time: i / 60, windStrength: 0, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: 0, thighRPitch: 0, armLeftSign: 1,
      walk: 0, danceActive: false, squat: 0,
    });
  }
  const calmTip = rig.skirtS[3].getWorldPosition(new THREE.Vector3());
  assert.ok(calmTip.distanceTo(restTip) < 0.04, `expected calm drape near rest, got ${calmTip.distanceTo(restTip)}`);

  // Strong +X wind visibly sweeps skirt & hair toward +X with coherent depth ripple
  for (let i = 0; i < 80; i++) {
    resetRigPose(rig);
    physics.step({
      dt: 1 / 60, time: 1 + i / 60, windStrength: 1.6, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: 0, thighRPitch: 0, armLeftSign: 1,
      walk: 0, danceActive: false, squat: 0,
    });
  }
  const windyTip = rig.skirtS[3].getWorldPosition(new THREE.Vector3());
  const windyHair = rig.hairB[2].getWorldPosition(new THREE.Vector3());
  assert.ok(Number.isFinite(windyTip.x) && Number.isFinite(windyHair.x));
  assert.ok(windyTip.x > calmTip.x + 0.025, `expected strong +X wind displacement on skirt, calm=${calmTip.x.toFixed(4)} windy=${windyTip.x.toFixed(4)}`);
});

test('keqing XPBD skirt grid and 7-joint ribbons react coherently to wind while preserving Raiden rigid sleeve rule', () => {
  const kq = makeHumanRig('keqing', true);
  saveRigPose(kq);
  const kqRestHem = kq.hemBones[kq.hemBones.length - 1].getWorldPosition(new THREE.Vector3());
  const kqRestRibbon = kq.ribbonBones[kq.ribbonBones.length - 1].getWorldPosition(new THREE.Vector3());
  const kqPhys = new HumanClothPhysics(kq.root, kq.bones, 'keqing');
  assert.equal(kqPhys.stats.skirtNodes, 48);
  assert.equal(kqPhys.stats.ribbons, 1);

  for (let i = 0; i < 90; i++) {
    resetRigPose(kq);
    kqPhys.step({
      dt: 1 / 60, time: i / 60, windStrength: 1.5, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: 0, thighRPitch: 0, armLeftSign: 1,
      walk: 0, danceActive: false, squat: 0,
    });
  }
  const kqHemNow = kq.hemBones[kq.hemBones.length - 1].getWorldPosition(new THREE.Vector3());
  const kqRibbonNow = kq.ribbonBones[kq.ribbonBones.length - 1].getWorldPosition(new THREE.Vector3());
  assert.ok(kqHemNow.x > kqRestHem.x + 0.03, `expected XPBD skirt leeward flow, rest=${kqRestHem.x.toFixed(4)} now=${kqHemNow.x.toFixed(4)}`);
  assert.ok(kqRibbonNow.x > kqRestRibbon.x + 0.03, `expected ribbon leeward flow, rest=${kqRestRibbon.x.toFixed(4)} now=${kqRibbonNow.x.toFixed(4)}`);

  const raiden = makeHumanRig('raiden', false);
  saveRigPose(raiden);
  const raidenSleeveRestY = raiden.sleeveB[0].getWorldPosition(new THREE.Vector3()).y;
  const raidenPhys = new HumanClothPhysics(raiden.root, raiden.bones, 'raiden');
  for (let i = 0; i < 30; i++) {
    resetRigPose(raiden);
    raidenPhys.step({
      dt: 1 / 60, time: i / 60, windStrength: 0.25, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: 0, thighRPitch: 0, armLeftSign: 1,
      walk: 0, danceActive: false, squat: 0,
    });
  }
  const raidenSleeveNowY = raiden.sleeveB[0].getWorldPosition(new THREE.Vector3()).y;
  assert.ok(raidenSleeveNowY <= raidenSleeveRestY + 0.004, 'Raiden +SleeveB obi tails must drape downward under gravity without floating upward');
});

test('advancing thigh lifts front skirt flap to prevent clipping', () => {
  const rig = makeHumanRig('yaemiko', false);
  saveRigPose(rig);
  const restTipZ = rig.frontFlap[0].getWorldPosition(new THREE.Vector3()).z;
  const phys = new HumanClothPhysics(rig.root, rig.bones, 'yaemiko');

  for (let i = 0; i < 30; i++) {
    resetRigPose(rig);
    rig.bones.thighL.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.65);
    phys.step({
      dt: 1 / 60, time: i / 60, windStrength: 0.2, windYaw: 0,
      turnVelocity: 0, forwardAirflow: 0, spinBoost: 0,
      thighLPitch: -0.65, thighRPitch: 0.1, armLeftSign: 1,
      walk: 1, danceActive: false, squat: 0,
    });
  }
  const liftedTipZ = rig.frontFlap[0].getWorldPosition(new THREE.Vector3()).z;
  assert.ok(liftedTipZ > restTipZ - 0.02, 'front skirt flap should stay forward of advancing thigh');
});

test('fixed skirt clock preserves drape across render rates and paused frames',()=>{
  function simulate(hz){
    const rig=makeHumanRig('keqing',true);
    saveRigPose(rig);
    const cloth=new HumanClothPhysics(rig.root,rig.bones,'keqing');
    const step=(dt)=>{
      resetRigPose(rig);
      cloth.step({dt,time:0,windStrength:0,turnVelocity:0,forwardAirflow:0,spinBoost:0,
        thighLPitch:0,thighRPitch:0,armLeftSign:1,walk:0,danceActive:false,squat:0});
      return rig.hemBones.map(b=>b.getWorldPosition(new THREE.Vector3()));
    };
    step(0);
    for(let i=0;i<hz;i++)step(1/hz);
    const end=step(0);
    const paused=step(0);
    assert.ok(end.every((p,i)=>p.distanceTo(paused[i])<1e-7));
    return end;
  }
  const a=simulate(30),b=simulate(120);
  assert.ok(a.every((p,i)=>p.distanceTo(b[i])<1e-6));
});
