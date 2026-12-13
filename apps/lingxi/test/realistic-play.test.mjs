import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as THREE from 'three';
import { stationaryJump, holdBellyPose } from '../src/realistic-play.ts';
import { readMotion } from './helpers/realistic-motion-asset.mjs';

const available=existsSync(new URL('../public/characters/lingxi-realistic/current/cat.glb',import.meta.url));

test('the shipped realistic jump leaves the floor and lands without baked horizontal travel', {skip:!available},()=>{
  const {root,nodes,clips}=readMotion(false,['Jump']);
  const bone=nodes.find(n=>n.name==='Root');
  for(const track of clips.Jump.clip.tracks) if(track.name===`${bone.uuid}.position`) track.name='Root.position';
  const jump=stationaryJump(clips.Jump.clip);
  const mixer=new THREE.AnimationMixer(root);
  const action=mixer.clipAction(jump);action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();
  mixer.setTime(0);const start=bone.position.clone();
  let maxY=start.y;
  for(let t=0;t<=jump.duration;t+=1/60){mixer.setTime(t);maxY=Math.max(maxY,bone.position.y);assert.ok(Math.abs(bone.position.z-start.z)<1e-5);}
  assert.ok(maxY>start.y+.2,'the real Jump must visibly lift, not just bend the legs');
  mixer.setTime(jump.duration);assert.ok(Math.abs(bone.position.y-start.y)<1e-5,'land at the launch height');
});

test('the shipped belly pose holds every animated transform while leaving the source asset unchanged', {skip:!available},()=>{
  const {clips}=readMotion(false,['BellyUp']);
  const source=clips.BellyUp.clip, before=source.tracks.map(t=>Array.from(t.values));
  const held=holdBellyPose(source);
  assert.ok(held.duration>8);
  for(let i=0;i<held.tracks.length;i++) {
    const track=held.tracks[i];
    const a=Array.from(track.InterpolantFactoryMethodLinear().evaluate(1.5));
    const b=Array.from(track.InterpolantFactoryMethodLinear().evaluate(6));
    assert.deepEqual(a,b,`pose drift in ${track.name}`);
    assert.deepEqual(Array.from(source.tracks[i].values),before[i]);
    assert.equal(track.times.at(-1),Math.fround(source.tracks[i].times.at(-1)+6));
  }
});

// --- toy play ---------------------------------------------------------------------------------------------------------
import { PLAY_ACTIONS, PLAY, POUNCE, playPose, pounceTravel, aimAngles, keyed, AIM } from '../src/realistic-play.ts';
import { placePaw } from '../src/realistic-locomotion.ts';
import { loadSkeleton, poseAt } from './helpers/realistic-skeleton.mjs';

test('every toy play pose starts and ends at nothing, so none of them pops in or out', () => {
  const ends = { stalk: 2.6, bow: 3, rear: 2.2, pounce: POUNCE.windup + 0.3, hop: 1.96 };
  for (const [kind, end] of Object.entries(ends)) {
    for (const t of [0, end]) {
      const p = playPose(kind, t);
      for (const v of [p.drop, p.pitch, p.back, p.wiggle, p.roll, p.neck, p.head, p.frontForward, ...p.reach, ...p.bend])
        assert.ok(Math.abs(v) < 1e-6, `${kind} at ${t}: ${JSON.stringify(p)}`);
    }
  }
});

test('the crouch is low and still at first, the rump swaying only once it has settled', () => {
  const settled = playPose('stalk', 0.7);
  assert.ok(settled.drop > PLAY.drop * 0.8 && Math.abs(settled.wiggle) < 1e-6);
  let widest = 0;
  for (let t = 0.9; t < 2.1; t += 0.01) widest = Math.max(widest, Math.abs(playPose('stalk', t).wiggle));
  assert.ok(widest > PLAY.wiggleSide * 0.5);
  assert.equal(playPose('stalk', 1).plantFront, 1);
});

test('the pounce wiggles quicker and quicker, freezes, then hands its crouch to the jump', () => {
  const crossings = [];
  let last = 0;
  for (let t = POUNCE.crouched; t < POUNCE.windup; t += 0.002) {
    const w = playPose('pounce', t).wiggle;
    if (last && Math.sign(w) !== Math.sign(last) && w) crossings.push(t);
    if (w) last = w;
  }
  assert.ok(crossings.length >= 4, `swings: ${crossings.length}`);
  const gaps = crossings.slice(1).map((t, i) => t - crossings[i]);
  assert.ok(gaps.at(-1) < gaps[0], 'the swings quicken');
  assert.ok(Math.abs(playPose('pounce', POUNCE.windup - 0.02).wiggle) < 1e-4, 'still for a moment before it goes');
  assert.ok(playPose('pounce', POUNCE.windup - 0.02).drop > PLAY.drop, 'gathered low');
  assert.ok(playPose('pounce', POUNCE.windup + 0.2).drop < 1e-3, 'Jump has the body by then');
});

test('the pounce covers its ground in flight and is all down by landing', () => {
  assert.equal(pounceTravel(0), 0);
  assert.equal(pounceTravel(POUNCE.travelFrom), 0);
  let previous = 0;
  for (let t = 0; t <= 2; t += 0.01) { const v = pounceTravel(t); assert.ok(v >= previous - 1e-9); previous = v; }
  assert.ok(Math.abs(pounceTravel(POUNCE.landed) - 1) < 1e-9);
  assert.ok(pounceTravel(1) > 0.4 && pounceTravel(1) < 0.6, 'even through the flight');
});

test('reared up, the forepaws leave the floor and take turns batting', () => {
  const up = playPose('rear', 1.2);
  assert.ok(up.pitch < -0.8 && up.plantFront < 1e-6 && up.plantRear === 1);
  let leftFirst = null;
  for (let t = 0.45; t < 1.6 && leftFirst == null; t += 0.01) {
    const [l, r] = playPose('rear', t).reach;
    if (Math.abs(l - r) > 0.05) leftFirst = l > r;
  }
  assert.equal(leftFirst, true);
});

test('the head turns toward the toy within what a neck can do', () => {
  assert.deepEqual(aimAngles({ x: 0, y: 0, z: 1 }), { yaw: 0, pitch: 0 });
  assert.ok(aimAngles({ x: 1, y: 0, z: 1 }).yaw > 0.7);
  assert.equal(aimAngles({ x: 0, y: 0, z: -1 }).yaw, AIM.yaw);
  assert.ok(aimAngles({ x: 0, y: -1, z: 1 }).pitch > 0, 'down is nose-down');
  assert.equal(aimAngles({ x: 0, y: 5, z: 0.1 }).pitch, -AIM.up);
  assert.equal(keyed([[0, 0], [1, 1]], 0.5), 0.5);
});

test('every toy play the host asks for has a pose and a face this cat has', () => {
  for (const id of ['stalk-crouch', 'play-bow', 'rear-up', 'pounce', 'hop-catch']) assert.ok(PLAY_ACTIONS[id], id);
});

const realistic = existsSync(new URL('../public/characters/lingxi-realistic/current/cat.glb', import.meta.url));

/** Lay `pose` over Idle on the shipped skeleton the way realistic-renderer overlayPlay does, at full weight. */
function layPose(model, pose) {
  const side = new THREE.Vector3(1, 0, 0), forward = new THREE.Vector3(0, 0, 1);
  const turn = (bone, axis, angle) => {
    const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.clone().applyQuaternion(parent).normalize(), angle));
    bone.updateWorldMatrix(false, true);
  };
  const legs = ['Front', 'Rear'].flatMap(part => ['L', 'R'].map((flank, i) => ({ part, i,
    upper: model.getObjectByName(`${part}Upper${flank}`), lower: model.getObjectByName(`${part}Lower${flank}`), paw: model.getObjectByName(`${part}Paw${flank}`) })));
  const planted = legs.map(l => l.paw.getWorldPosition(new THREE.Vector3()));
  const root = model.getObjectByName('Root'), pelvis = model.getObjectByName('Pelvis');
  root.position.y -= pose.drop; root.position.z -= pose.back; root.updateWorldMatrix(false, true);
  turn(pelvis, side, pose.pitch);
  turn(model.getObjectByName('Neck'), side, pose.neck);
  turn(model.getObjectByName('Head'), side, pose.head);
  model.updateWorldMatrix(true, true);
  return legs.map((leg, n) => {
    if (leg.part === 'Front') { turn(leg.upper, side, -pose.reach[leg.i]); turn(leg.lower, side, pose.bend[leg.i]); }
    const hold = leg.part === 'Front' ? pose.plantFront : pose.plantRear;
    if (hold < 1) return null;
    const target = planted[n].clone().addScaledVector(forward, leg.part === 'Front' ? pose.frontForward : 0);
    placePaw(leg.upper, leg.lower, leg.paw, target);
    return leg.paw.getWorldPosition(new THREE.Vector3()).distanceTo(target);
  });
}
const height = (model, name) => model.getObjectByName(name).getWorldPosition(new THREE.Vector3()).y;

test('on the shipped rig the crouch folds the legs under a lowered body, every paw where it stood', { skip: !realistic }, async () => {
  const { model, clips } = await loadSkeleton();
  poseAt(model, clips.Idle, 1);
  const pelvis = height(model, 'Pelvis'), chest = height(model, 'Chest');
  const misses = layPose(model, playPose('pounce', POUNCE.windup - 0.05));
  for (const miss of misses) assert.ok(miss < 1e-3, `paw off its spot by ${miss}`);
  assert.ok(pelvis - height(model, 'Pelvis') > 0.09 && chest - height(model, 'Chest') > 0.09, 'the whole body is down');
});

test('on the shipped rig the play bow drops the chest below the rump with the forepaws out ahead', { skip: !realistic }, async () => {
  const { model, clips } = await loadSkeleton();
  poseAt(model, clips.Idle, 1);
  const chest = height(model, 'Chest');
  const misses = layPose(model, playPose('bow', 1.5));
  for (const miss of misses) assert.ok(miss < 1e-3, `paw off its spot by ${miss}`);
  assert.ok(chest - height(model, 'Chest') > 0.1, 'chest down');
  // standing, the chest sits 5 cm above the pelvis; bowed, the rump is the higher of the two
  assert.ok(height(model, 'Pelvis') > height(model, 'Chest') + 0.04, 'rump up');
});

test('on the shipped rig the rear-up stands it on its hind legs, paws planted, forepaws up off the floor', { skip: !realistic }, async () => {
  const { model, clips } = await loadSkeleton();
  poseAt(model, clips.Idle, 1);
  const chest = height(model, 'Chest'), frontPaw = height(model, 'FrontPawL');
  const misses = layPose(model, playPose('rear', 1.2));
  for (const miss of misses.slice(2)) assert.ok(miss < 1e-3, `hind paw off its spot by ${miss}`);
  assert.ok(height(model, 'Chest') - chest > 0.15, 'chest raised');
  assert.ok(height(model, 'FrontPawL') - frontPaw > 0.15, 'forepaw up');
});
