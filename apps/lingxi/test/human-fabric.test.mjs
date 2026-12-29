import test from 'node:test';
import assert from 'node:assert/strict';
import { addTear, tearsOf, tearLimit } from '../src/human-fabric.ts';

test('light pulls rebound and damage is bounded per model',()=>{
  const point = {x:0.1,y:0.3,z:-0.04};
  assert.equal(addTear(undefined,point,0.05),undefined);
  let value;
  for(let i=0;i<tearLimit+2;i++) value=addTear(value,{...point,x:i},0.15);
  assert.equal(tearsOf(value).length,tearLimit);
  assert.equal(tearsOf(value)[0][0],2);
  assert.equal(tearsOf(value).at(-1)[1],point.y);
});

test('malformed saved damage cannot reach shader uniforms',()=>{
  for(const value of ['','oops','null','[["0",0,0,0.02]]','[[0,0,0,1]]']){
    assert.deepEqual(tearsOf(value),[]);
  }
});

import * as THREE from 'three';
import { pickHumanZone, FabricPullSpring, silkSfx } from '../src/human-interactions.ts';

test('stocking coordinates on a mixed hair mesh track the skinned triangle into rest space',()=>{
  const root=new THREE.Group();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0.1,10);
  camera.position.z=3;
  camera.updateMatrixWorld();
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,0,1,0],3));
  geometry.setAttribute('_stocking_coords',new THREE.Float32BufferAttribute([0,0,0,-1,0,0,0,-1,0,0,0,-1],4));
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Array(12).fill(0),4));
  geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
  const model=new THREE.SkinnedMesh(geometry);
  model.name='Furina_Hair';
  const bone=new THREE.Bone();
  model.add(bone);
  model.bind(new THREE.Skeleton([bone]));
  root.add(model);
  bone.position.x=0.15;
  root.updateMatrixWorld(true);
  const hit=pickHumanZone(root,camera,0.15,0);
  assert.equal(hit.zone,'hosiery');
  assert.ok(hit.restPoint.length()<1e-5);
  assert.ok(Math.abs(hit.localPoint.x-0.15)<1e-5);
  bone.name='FootL';
  assert.equal(pickHumanZone(root,camera,0.15,0).zone,'shoes');
});

test('a fast release before the first animation frame still registers the drag',()=>{
  const sound=silkSfx.enabled;
  try {
    silkSfx.enabled=false;
    const spring=new FabricPullSpring();
    spring.begin(new THREE.Vector3(),'hosiery');
    spring.drag(45,0,450);
    assert.equal(spring.release(),true);
    assert.equal(spring.distance,0.1);
    spring.begin(new THREE.Vector3(),'torso');
    assert.equal(spring.distance,0);
    spring.drag(28,0,450);
    assert.ok(spring.step(1/60).displacement.x>0);
    spring.release();
    for(let i=0;i<180;i++) spring.step(1/60);
    assert.ok(spring.displacement.length()<0.001);
  }finally{silkSfx.enabled=sound;}
});
