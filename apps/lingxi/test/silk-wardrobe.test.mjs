import test from 'node:test';
import assert from 'node:assert/strict';
import {Texture} from 'three';
import {Wardrobe} from '../src/silk/wardrobe.ts';
import {grabCuff,cuffHeights,toggleHoseHem,cuffSlipThreshold} from '../src/silk/cuff.ts';
import {cuffTop,materialHeight,atlasSize,drawTear,tearProfile} from '../src/silk/tear-profile.ts';
import {recordPull,tearsOf} from '../src/human-fabric.ts';

test('original rain controls preserve motion phase across speed changes, pause and resume',()=>{
  const w=new Wardrobe();
  const apply=looks=>w.apply(looks,new Texture(),1,.5,.5);
  apply({});
  const rain=w.uniforms._RainDrops.value;
  const surface=w.uniforms._RainSurface.value;
  assert.deepEqual(rain.toArray(),[0,1,1,0]);
  w.tick(15);
  apply({rainSpeed:'0',rainDensity:'200',rainSize:'150',rainWetness:'75',rainTrail:'125',rainHighlights:'0'});
  assert.deepEqual(rain.toArray(),[.6,1.5,0,15]);
  assert.deepEqual(surface.toArray(),[1.25,.75,0,0]);
  w.tick(17);
  apply({rainSpeed:'200'});
  assert.equal(17*rain.z+rain.w,15);
  w.dispose();
});

test('the cuff owns one leg until release, and cancellation restores the original pair',()=>{
  let pair=[.94,.94];
  const model={getHoseHem:()=>({top:.94,a:pair[0],b:pair[1]}),setHoseHem:(a,b)=>pair=[a,b],setHemGrip:()=>{}};
  const hit={zone:'hosiery',stockY:.66,stockW:-1,restPoint:{x:-.05,z:.05}};
  const drag=grabCuff(model,hit,{knitPattern:'thigh'});
  drag.move(50,500);
  assert.equal(pair[0],cuffTop);
  assert.ok(pair[1]<cuffTop);
  assert.equal(drag.finish(true),undefined);
  assert.deepEqual(pair,[.94,.94]);
  assert.equal(grabCuff(model,{...hit,stockY:.31},{knitPattern:'thigh'}),null);
  assert.deepEqual(cuffHeights('invalid',.94),[.94,.94]);
});

test('a rolled cuff maps damage into material space and leaves exposed skin alone',()=>{
  const looks={knitPattern:'thigh'}, state={a:.45,b:.68,top:.95};
  const spring={restPoint:{x:.08,y:.46,z:.05},leg:1,angle:1.1,distance:.15};
  assert.equal(recordPull(looks,spring,state),undefined);
  spring.restPoint.y=.44;
  const [mark]=tearsOf(recordPull(looks,spring,state));
  assert.equal(mark[1],materialHeight(.44,.45));
  assert.ok(mark[1]>.44);
  assert.equal(mark[4],1.1);
});

test('directional profiles are stable across reload and separated at the leg seam',()=>{
  const mark=[.031+.047*.4,.4,-.032,.06,0,1];
  const profile=tearProfile(mark,1);
  assert.equal(profile.border(.006,-1),tearProfile(mark,1).border(.006,-1));
  assert.notEqual(profile.border(.006,-1),tearProfile([...mark.slice(0,4),Math.PI/2,1],1).border(.006,-1));
  const pixels=new Uint8Array(atlasSize*atlasSize*8);
  drawTear(pixels,mark,1,false);
  const seam=(atlasSize+Math.floor(.4*atlasSize))*atlasSize*4;
  assert.ok(pixels[seam]>0 && pixels[seam+atlasSize*4-4]>0);
  assert.equal(pixels.subarray(0,atlasSize*atlasSize*4).some(Boolean),false);
});

test('undo removes the last opening immediately and loading history does not replay it',()=>{
  const w=new Wardrobe(),net=new Texture(), mark=[.04,.32,.07,.06,.4,1];
  const update=marks=>w.apply({tears:JSON.stringify(marks)},net,.95,.5,.5);
  update([mark]);
  assert.equal(w.uniforms._KnitBreak.value.x,1);
  update([mark,[.08,.46,.04,.04,0,1]]);
  assert.equal(w.uniforms._KnitBreak.value.x,0);
  w.tick(.65);
  assert.ok(w.uniforms._KnitBreak.value.x>.49);
  update([]);
  assert.equal(w.uniforms._KnitEnabled.value,0);
  w.dispose();
});

test('a thigh-high dragged past the slip threshold leaves that leg bare, and toggle puts it back',()=>{
  let pair=[.686,.686];
  const model={getHoseHem:()=>({top:.995,a:pair[0],b:pair[1]}),setHoseHem:(a,b)=>pair=[a,b],setHemGrip:()=>{}};
  const hit={zone:'hosiery',stockY:.66,stockW:1,restPoint:{x:.07,z:.05}};
  const drag=grabCuff(model,hit,{knitPattern:'thigh'});
  drag.move(900,500);
  assert.ok(pair[0] <= cuffSlipThreshold || pair[0] === 0, 'left leg should slip off, got '+pair[0]);
  assert.equal(drag.finish(), '0.00000,0.68598');
  assert.deepEqual(toggleHoseHem(pair,1,.686),[.686,.68598],'restores the slipped side to the cap');
  assert.deepEqual(toggleHoseHem([.686,.686],-1,.686),[.686,0]);
});
