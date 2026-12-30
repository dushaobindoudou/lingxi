import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import {prepareFootwear} from '../src/human-footwear.ts';
import {HumanRigAnimator} from '../src/human-rig-animator.ts';
import {GroundContact} from '../src/human-contact.ts';
import {dimensions} from '../src/silk/anatomy.ts';
import {shoeMotion} from '../src/human-kinematics.ts';

// Exercise the real skins without a browser, images or a mock skeleton.
async function geometryOnly(id){
  const bytes=await readFile(new URL('../public/human-models/'+id+'.glb',import.meta.url));
  const end=20+bytes.readUInt32LE(12);
  const json=JSON.parse(bytes.subarray(20,end).toString());
  for(const mesh of json.meshes)for(const p of mesh.primitives)delete p.material;
  delete json.materials;
  delete json.images;
  delete json.textures;
  const text=JSON.stringify(json),chunk=Buffer.from(text+' '.repeat((4-Buffer.byteLength(text)%4)%4));
  const glb=Buffer.concat([bytes.subarray(0,20),chunk,bytes.subarray(end)]);
  glb.writeUInt32LE(glb.length,8);
  glb.writeUInt32LE(chunk.length,12);
  return new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.length),'');
}

for(const id of Object.keys(dimensions))test(id+' matches the authored cuffs at rest and under flexion',async(t)=>{
  const model = new URL('../public/human-models/'+id+'.glb', import.meta.url);
  if (!existsSync(model)) { t.skip('第三方角色模型未同步：node scripts/sync-local-assets.mjs'); return; }
  const gltf=await geometryOnly(id),root=new THREE.Group(),pivot=new THREE.Group();
  pivot.add(root);root.add(gltf.scene);
  const meshes=[];
  root.traverse(m=>{if(m.isSkinnedMesh)meshes.push(m)});
  // Keqing's duplicate atlas trim is removed by the production shader
  // upgrade. It must never count as the only available pair of shoes.
  const sources=meshes.filter(m=>id!=='keqing'||m.name!=='hair');
  // The GLBs already carry their own arm or tight sleeve geometry. Check
  // both sides before fitting shoes, then compare the entire mesh set.
  const arms=new Set();
  for(const m of sources){
    const {skinIndex}=m.geometry.attributes;
    const used=new Set();
    for(const i of m.geometry.index.array)used.add(skinIndex.getX(i));
    for(const joint of used){
      const name=m.skeleton.bones[joint].name.replace(/[_ ]/g,'');
      const side=/Bip001([LR])Forearm|Elbow([LR])/i.exec(name);
      if(side)arms.add(side[1]??side[2]);
    }
  }
  assert.deepEqual(arms,new Set(['L','R']));
  const wardrobe=prepareFootwear(sources,id,undefined,root);
  const feet=root.getObjectsByProperty('name','indoor-foot');
  assert.equal(feet.length,2);
  const added=root.getObjectsByProperty('isSkinnedMesh',true).filter(m=>!meshes.includes(m));
  assert.equal(added.length,2,'footwear must not add duplicate limb geometry');
  assert.ok(added.every(m=>feet.includes(m)));
  const noop=()=>{};
  const rig=new HumanRigAnimator({characterId:id,root,bindPoseLocals:gltf.asset.extras?.bindPoseLocals,
    morphMeshes:[],setBlush:noop,setHeadBasis:noop,setEyeStarVisible:noop,setTime:noop});
  const contact=new GroundContact(root);
  const v=new THREE.Vector3(),w=v.clone();
  function verify(){
    const {liftL,liftR}=contact.alignAndMeasure(pivot,root,0);
    assert.ok(Math.min(liftL,liftR)<1e-5 && Number.isFinite(liftR+liftL));
    for(const m of feet){
      const {sourceMesh,sourceRing,seamStart,toeStart}=m.geometry.userData;
      const src=root.getObjectByProperty('uuid',sourceMesh);
      assert.ok(src&&sourceRing.length>=3);
      assert.ok(seamStart-toeStart>=688);
      for(const [j,index] of sourceRing.entries()){
        src.getVertexPosition(index,v).applyMatrix4(src.matrixWorld);
        m.getVertexPosition(seamStart+j,w).applyMatrix4(m.matrixWorld);
        assert.ok(v.distanceTo(w)<1e-5,'open ankle seam');
      }
    }
  }
  const step=()=>rig.update({dt:1/60,walkAmount:0,walkPhase:0,windStrength:0,voiceOpen:0,gazeX:0,gazeY:0});
  wardrobe.setProgress(1,0);
  assert.equal(feet.filter(f=>f.visible).length,1);
  step();verify();
  wardrobe.setProgress(1);
  rig.playAction('squat');
  let low=Infinity,high=-Infinity,drift=0;
  const anchors=rig.legs.map(({leg})=>leg.rest.clone());
  for(let i=0;i<144;i++){
    step();
    const p=contact.alignAndMeasure(pivot,root,0);
    assert.ok(Number.isFinite(p.liftL+p.liftR));
    for(const [j,{leg}] of rig.legs.entries()){
      leg.read(leg.tip,v);
      drift=Math.max(drift,Math.hypot(v.x-anchors[j].x,v.z-anchors[j].z));
    }
    const height=rig.getHeadWorldPosition().y;
    high=Math.max(high,height);low=Math.min(low,height);
    if(i%18===0)verify();
  }
  assert.ok(drift<.005,'squat ankle drift exceeded 5 mm: '+drift);
  assert.ok(high-low>.15 && high-low<.66,'squat has no controlled descent');
  // Exercise both sides and both directions. The wrist should be outside the
  // lifted ankle and within hand length of it at each reach, even on rigs
  // whose first spine joint is Spine1. The free hand cannot satisfy this.
  assert.equal(rig.legs.length,2);
  for(const off of [true,false]){
    rig.playAction(off?'take-off-shoes':'put-on-shoes');
    for(let frame=1;frame<=174;frame++){
      step();
      if(frame!==43 && frame!==99)continue;
      const side=(frame===43)===off?1:-1;
      const {leg,arm}=rig.legs.find(pair=>pair.leg.side===side);
      leg.read(leg.tip,v);
      arm.read(arm.tip,w);
      assert.ok(v.y-leg.rest.y>.13,'foot failed to lift');
      assert.ok((w.x-v.x)*side>.018,'wrist crossed inside the ankle');
      assert.ok(w.distanceTo(v)<.14,'hand out of reach on '+side+': '+w.distanceTo(v));
      wardrobe.setProgress(Number(side>0),Number(side<0));
      verify();
    }
  }
  wardrobe.dispose();
  assert.equal(root.getObjectsByProperty('name','indoor-foot').length,0);
});

test('shoe changes transfer weight to one side at a time',()=>{
  for(let i=0;i<=180;i++){
    const a=shoeMotion(i/180,true),b=shoeMotion(i/180,false);
    assert.equal(a.positive*a.negative,0);
    assert.equal(a.positive,b.negative);
    assert.equal(a.negative,b.positive);
  }
});
