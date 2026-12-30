import test from 'node:test';
import assert from 'node:assert/strict';
import { dances,danceFor,sampleDance,danceDuration } from '../src/human-dance.ts';
import { resolveHumanAction, HUMAN_ACTIONS } from '../src/human-rig-animator.ts';
import { readBvh,retarget } from '../scripts/import-dance.mjs';

test('every dance advertises its real duration, has ordered keys and returns to neutral',()=>{
  assert.equal(resolveHumanAction('dance'),'dance-charleston');
  assert.equal(new Set(dances.map(d=>d.id)).size,dances.length);
  for(const score of dances){
    assert.equal(resolveHumanAction(score.id),score.id);
    assert.equal(HUMAN_ACTIONS.find(a=>a.id===score.id).durationMs,Math.round(danceDuration(score)*1000));
    const channels=new Set(score.keys.flatMap(k=>Object.keys(k[1])));
    for(let i=1;i<score.keys.length;i++){
      const [t,pose]=score.keys[i], [prev,from]=score.keys[i-1];
      assert.ok(t>prev);
      for(const frac of [0,.25,.5,.75,1]){
        const at=sampleDance(score,(prev+(t-prev)*frac)*60/score.bpm);
        for(const channel of channels){
          const k=['sway','travel'].includes(channel)?1:Math.PI/180;
          const lo=from[channel]??0,hi=pose[channel]??0;
          assert.ok(at(channel)>=Math.min(lo,hi)*k-1e-6 && at(channel)<=Math.max(lo,hi)*k+1e-6,channel);
        }
      }
    }
    const end=sampleDance(score,danceDuration(score));
    assert.ok(Math.abs(Math.sin(end('turn')*.5))<1e-6);
    assert.equal(end('kneeL'),0);
  }
});
test('Charleston samples both sides and a stronger second phrase at the same tempo',()=>{
  const score=danceFor('dance-charleston');
  const at=b=>sampleDance(score,b*60/score.bpm);
  assert.ok(at(1)('sway')*at(3)('sway')<0);
  assert.ok(at(9)('hipR')<at(1)('hipR'));
});

function fixture(){
  function joint(name,offset,children=''){
    return ['JOINT '+name,'{','OFFSET '+offset,'CHANNELS 3 Zrotation Xrotation Yrotation',
      children||'End Site\n{\nOFFSET 0 1 0\n}','}'].join('\n');
  }
  const bones=[joint('Head','0 8 0')];
  for(const [s,sign] of [['Left',1],['Right',-1]]){
    bones.push(joint(s+'Arm',sign*3+' 6 0',joint(s+'ForeArm','0 -3 0',joint(s+'Hand','0 -2 0'))));
    bones.push(joint(s+'UpLeg',sign+' 0 0',joint(s+'Leg','0 -4 0',joint(s+'Foot','0 -4 0'))));
  }
  // Joint() evaluates children first, BVH stores channels in pre-order.
  const order=bones.join('\n').split('\n').filter(l=>l.startsWith('JOINT '));
  const frames=[0,30,55,30,0].map(a=>['0 9 0 0 0 0',...order.map(name=>name==='JOINT LeftLeg'?'0 '+a+' 0':'0 0 0')].join(' '));
  return ['HIERARCHY','ROOT Hips','{','OFFSET 0 0 0','CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    ...bones,'}','MOTION','Frames: 5','Frame Time: 0.1',...frames].join('\n');
}
test('BVH conversion preserves time and bends only the animated knee, rejects gaps and missing markers',()=>{
  const frames=readBvh(fixture(),10);
  const meta={id:'dance-test',label:'test',bpm:120};
  const {keys}=retarget(frames,meta);
  assert.equal(keys[3][0],1.15);
  assert.ok(keys[3][1].kneeL>37);
  assert.equal(keys[3][1].kneeR,0);
  assert.throws(()=>retarget([frames[0],frames[1],{...frames[2],t:1}],meta),/missing poses/);
  delete frames[1].joints.wristR;
  assert.throws(()=>retarget(frames,meta),/wristR/);
});

test('video rejects a depth spike while keeping a deliberate turn',()=>{
  const {joints}=readBvh(fixture(),10)[0];
  const frames=[0,0,70,0,0,0,30,60,90,90,90].map((a,i)=>{
    const c=Math.cos(a*Math.PI/180),s=Math.sin(a*Math.PI/180);
    return {t:i*.1,joints:Object.fromEntries(Object.entries(joints).map(([k,[x,y,z]])=>
      [k,[x*c+z*s,y,z*c-x*s]]))};
  });
  const {keys}=retarget(frames,{id:'dance-test',label:'test',bpm:120,video:true});
  assert.equal(keys[3][1].turn,0);
  assert.equal(keys.at(-2)[1].turn,90);
});
