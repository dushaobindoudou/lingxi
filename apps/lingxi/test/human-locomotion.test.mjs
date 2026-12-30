import test from 'node:test';
import assert from 'node:assert/strict';
import { HumanLocomotionEngine } from '../src/human-locomotion.ts';

function advance(engine, frames, { dt = 1 / 60, vx = 0, vy = 0, start = { x: 400, y: 400 }, height = 360, engineState = 'wander', facing = 1, cursor = null, pinnedByAction = false } = {}) {
  let x = start.x;
  let y = start.y;
  let last = null;
  for (let i = 0; i < frames; i++) {
    x += vx * dt;
    y += vy * dt;
    last = engine.step({
      dt,
      position: { x, y },
      engineState,
      facing,
      characterHeightPx: height,
      cursor,
      pinnedByAction,
    });
  }
  return { last, pos: { x, y } };
}

test('human locomotion smoothly transitions idle -> walk -> jog -> run -> stopping -> idle', () => {
  const engine = new HumanLocomotionEngine();
  const height = 360;
  const walkSpeed = HumanLocomotionEngine.walkPaceForHeight(height);
  const sprintSpeed = HumanLocomotionEngine.sprintPaceForHeight(height);

  // 1. Standing still starts idle
  let res = advance(engine, 10, { vx: 0, height, engineState: 'idle' });
  assert.equal(res.last.gait, 'idle');
  assert.equal(res.last.moveBlend, 0);

  // 2. Cruise at walk pace: turns decisively into side profile (~76°, no crab-walking!)
  res = advance(engine, 50, { vx: walkSpeed, start: res.pos, height, engineState: 'wander', facing: 1 });
  assert.equal(res.last.gait, 'walk');
  assert.ok(res.last.moveBlend > 0.85, `walk moveBlend=${res.last.moveBlend}`);
  assert.ok(res.last.runBlend < 0.15, `walk runBlend=${res.last.runBlend}`);
  assert.ok(res.last.bodyYaw > 1.05, `walk right should turn into crisp side profile (>1.05 rad), got ${res.last.bodyYaw}`);
  assert.ok(res.last.upperArmLOutward > 0 && res.last.upperArmROutward > 0, 'arms should clear torso symmetrically');

  // 3. Accelerate to jog speed
  const jogSpeed = (walkSpeed + sprintSpeed) * 0.55;
  res = advance(engine, 45, { vx: jogSpeed, start: res.pos, height, engineState: 'wander', facing: 1 });
  assert.equal(res.last.gait, 'jog');
  assert.ok(res.last.runBlend > 0.25 && res.last.runBlend < 0.72, `jog runBlend=${res.last.runBlend}`);

  // 4. Accelerate to full run/sprint
  res = advance(engine, 50, { vx: sprintSpeed, start: res.pos, height, engineState: 'wander', facing: 1 });
  assert.equal(res.last.gait, 'run');
  assert.ok(res.last.runBlend > 0.78, `run runBlend=${res.last.runBlend}`);
  assert.ok(res.last.spinePitch + res.last.chestPitch > 0.16, 'running should lean torso forward');
  assert.ok(res.last.forearmLPitch < -0.9 || res.last.forearmRPitch < -0.9, 'running should pump bent elbows');

  // 5. Abrupt halt from sprint triggers immediate braking overshoot ('stopping')
  res = advance(engine, 8, { vx: 0, start: res.pos, height, engineState: 'idle', facing: 1 });
  assert.equal(res.last.gait, 'stopping');
  assert.ok(res.last.forwardImpulse < -0.2, `stopping should produce negative braking impulse, got ${res.last.forwardImpulse}`);

  // 6. Settle back to idle and turn gracefully back toward viewer
  res = advance(engine, 90, { vx: 0, start: res.pos, height, engineState: 'idle', facing: 1 });
  assert.equal(res.last.gait, 'idle');
  assert.ok(res.last.moveBlend < 0.05);
  assert.ok(Math.abs(res.last.bodyYaw) < 0.2, `idle should return toward viewer, got ${res.last.bodyYaw}`);
});

test('odometer stride phase scales 1:1 with character height so feet never skate across scales', () => {
  const heights = [200, 360, 540];
  const cyclesPerHeight = [];

  for (const h of heights) {
    const engine = new HumanLocomotionEngine();
    const walkSpeed = HumanLocomotionEngine.walkPaceForHeight(h);
    const travelPx = h;
    const totalTime = travelPx / walkSpeed;
    const dt = 1 / 60;
    const steps = Math.round(totalTime / dt);
    let x = 200;
    let totalPhase = 0;
    let prevPhase = 0;

    for (let i = 0; i < steps; i++) {
      x += walkSpeed * dt;
      const pose = engine.step({
        dt,
        position: { x, y: 300 },
        engineState: 'wander',
        facing: 1,
        characterHeightPx: h,
        cursor: null,
      });
      let delta = pose.phase - prevPhase;
      if (delta < -Math.PI) delta += Math.PI * 2;
      if (delta > 0) totalPhase += delta;
      prevPhase = pose.phase;
    }
    cyclesPerHeight.push(totalPhase / (Math.PI * 2));
  }

  const [small, med, large] = cyclesPerHeight;
  assert.ok(Math.abs(small - med) < 0.25, `stride cycles diverged: small=${small}, med=${med}`);
  assert.ok(Math.abs(med - large) < 0.25, `stride cycles diverged: med=${med}, large=${large}`);
  assert.ok(med > 1.2 && med < 2.4, `expected geometry-locked cycles per body height at walk, got ${med}`);
});

test('releasing from mouse drag triggers soft-knee landing recovery cushion', () => {
  const engine = new HumanLocomotionEngine();
  let res = advance(engine, 20, { vx: 240, engineState: 'dragged', height: 360 });
  assert.equal(res.last.gait, 'dragged');
  assert.equal(res.last.moveBlend, 0);

  // Drop back to desktop -> triggers 'landing' crouch & recovery
  res = advance(engine, 6, { vx: 0, start: res.pos, engineState: 'idle', height: 360 });
  assert.equal(res.last.gait, 'landing');
  assert.ok(res.last.landingImpact > 0.3, `expected landing cushion impact, got ${res.last.landingImpact}`);
  assert.ok(res.last.calfLPitch > 0.15 && res.last.calfRPitch > 0.15, 'landing should bend both knees softly');
});

test('pinnedByAction suspends ground locomotion cleanly and leftward travel turns negative', () => {
  const engine = new HumanLocomotionEngine();
  const pinned = advance(engine, 25, { vx: 180, engineState: 'wander', height: 360, pinnedByAction: true });
  assert.equal(pinned.last.gait, 'idle');
  assert.equal(pinned.last.moveBlend, 0);

  engine.reset({ x: 400, y: 400 });
  const walkSpeed = HumanLocomotionEngine.walkPaceForHeight(360);
  const left = advance(engine, 50, { vx: -walkSpeed, height: 360, engineState: 'wander', facing: -1 });
  assert.equal(left.last.gait, 'walk');
  assert.ok(left.last.bodyYaw < -1.05, `walk left should turn yaw negative (< -1.05), got ${left.last.bodyYaw}`);
});

test('knee and ankle stay continuous through toe-off and heel strike', () => {
  const engine = new HumanLocomotionEngine();
  let {pos, last} = advance(engine, 180, {vx:120});
  let jump = 0;
  for(let i=0;i<600;i++){
    const frame = advance(engine,1,{vx:120,start:pos,dt:1/180});
    for(const key of ['calfLPitch','footLPitch','thighLPitch']){
      jump=Math.max(jump,Math.abs(frame.last[key]-last[key]));
    }
    pos=frame.pos;
    last=frame.last;
  }
  assert.ok(jump<0.065, 'max joint step '+jump);
});

test('sprinting increases cadence and includes two real flights per cycle',()=>{
  function track(vx){
    const engine=new HumanLocomotionEngine();
    let {pos,last}=advance(engine,120,{vx}), cycles=0,flights=0;
    for(let i=0;i<720;i++){
      const r=advance(engine,1,{vx,dt:1/120,start:pos});
      if(r.last.phase<last.phase)cycles++;
      if(r.last.airborneHeight>0 && last.airborneHeight===0)flights++;
      last=r.last;pos=r.pos;
    }
    return {cycles,flights};
  }
  const walk=track(151),run=track(310);
  assert.equal(walk.flights,0);
  assert.ok(run.cycles>walk.cycles);
  assert.ok(Math.abs(run.flights-run.cycles*2)<=1);
});
test('a quick restart cancels the previous braking pulse and does not glide',()=>{
  const engine=new HumanLocomotionEngine();
  let r=advance(engine,90,{vx:310});
  r=advance(engine,4,{vx:0,start:r.pos});
  assert.equal(r.last.gait,'stopping');
  r=advance(engine,3,{vx:151,start:r.pos});
  assert.notEqual(r.last.gait,'stopping');
  assert.ok(r.last.moveBlend>.5);
});

test('vertical walking stays yaw-stable without 180-degree flipping and keeps composed rhythm', () => {
  const engine = new HumanLocomotionEngine();
  const walkSpeed = HumanLocomotionEngine.walkPaceForHeight(360);
  // Walk straight up with tiny +-0.5px horizontal noise
  let x = 400;
  let y = 600;
  let prevYaw = null;
  let maxYawJump = 0;
  let maxSway = 0;
  for (let i = 0; i < 90; i++) {
    x += (i % 2 === 0 ? 0.4 : -0.4);
    y -= walkSpeed * (1 / 60);
    const pose = engine.step({
      dt: 1 / 60,
      position: { x, y },
      engineState: 'wander',
      facing: 1,
      characterHeightPx: 360,
      cursor: null,
    });
    if (i > 25 && prevYaw !== null) {
      const diff = Math.abs(Math.atan2(Math.sin(pose.bodyYaw - prevYaw), Math.cos(pose.bodyYaw - prevYaw)));
      maxYawJump = Math.max(maxYawJump, diff);
      maxSway = Math.max(maxSway, Math.abs(pose.hipsSwayX));
    }
    prevYaw = pose.bodyYaw;
  }
  assert.ok(maxYawJump < 0.12, `vertical walk yaw snapped too sharply: ${maxYawJump}`);
  assert.ok(maxSway < 0.022, `vertical walk hip sway should stay composed, got ${maxSway}`);
});
