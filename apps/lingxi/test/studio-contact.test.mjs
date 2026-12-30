import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GroundContact } from '../src/human-contact.ts';
import { prepareFootwear } from '../src/human-footwear.ts';

function pair() {
  const root = new THREE.Group();
  const bones = ['FootR','FootL'].map(name => Object.assign(new THREE.Bone(), {name}));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([
    -.04,0,0, -.05,.01,.05, -.03,.02,.05,
     .04,0,0, .05,.01,.05, .03,.02,.05,
  ],3));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array(6).fill([1,0,0,0]).flat(),4));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0,0,0,1,1,1].flatMap(i=>[i,0,0,0]),4));
  geometry.setIndex([0,1,2,3,4,5]);
  const body = new THREE.SkinnedMesh(geometry);
  body.add(...bones);
  body.bind(new THREE.Skeleton(bones));
  root.add(body);
  return {root,body,bones};
}

test('independent contact shadows follow animated soles and stay grounded when the camera changes',()=>{
  const {root,bones} = pair();
  const contact = new GroundContact(root);
  const camera = new THREE.PerspectiveCamera(30,1,.1,10);
  camera.position.z=4;
  const shadows = [{style:{}},{style:{}}];
  for(const height of [.1,.3,-.03]){
    bones[0].position.y=height;
    bones[1].position.y=height+.15;
    contact.align(root,camera,shadows,false,true,-.75);
    assert.ok(Math.abs(root.position.y+height+.75)<1e-6);
    assert.equal(shadows[0].hidden,true);
    assert.equal(shadows[1].hidden,false);
    assert.ok(parseFloat(shadows[1].style.top)>50);
    camera.aspect+=.3;
    camera.updateProjectionMatrix();
  }
});

test('shoes slip off and back on through animated per-vertex footwear tagging',()=>{
  const {root,body} = pair();
  const uniforms = {
    uShoeProgress:{value:0},
    uShoePivotPos:{value:new THREE.Vector3()},
    uShoePivotNeg:{value:new THREE.Vector3()},
    uShoeBindPos:{value:new THREE.Vector3()},
    uShoeBindNeg:{value:new THREE.Vector3()},
    uShoeRestPos:{value:new THREE.Vector3()},
    uShoeRestNeg:{value:new THREE.Vector3()},
    uShoeSlidePos:{value:new THREE.Vector3()},
    uShoeSlideNeg:{value:new THREE.Vector3()},
  };
  const wardrobe=prepareFootwear([body],'keqing',uniforms,root);
  const index=body.geometry.index;
  const original=[...index.array];
  const fw=body.geometry.attributes._footwear;
  assert.ok(fw,'shoe vertices carry _footwear mask');
  assert.deepEqual([fw.getX(0),fw.getY(0)],[-1,1]);
  assert.deepEqual([fw.getX(3),fw.getY(3)],[1,1]);
  const feet=root.children.filter(m=>m.name==='indoor-foot');
  assert.equal(feet.length,2);
  assert.ok(feet.every(m=>m.visible===false));
  wardrobe.setProgress(1);
  assert.equal(uniforms.uShoeProgress.value,1);
  assert.ok(feet.every(m=>m.visible===true));
  wardrobe.setProgress(0.5);
  assert.equal(uniforms.uShoeProgress.value,0.5);
  assert.ok(feet.every(m=>m.visible===true));
  wardrobe.setProgress(0);
  assert.ok(feet.every(m=>m.visible===false));
  assert.deepEqual([...index.array],original);
  wardrobe.setFootTint(new THREE.Color('#ff0000'), new THREE.Color('#0000ff'));
  wardrobe.dispose();
  assert.equal(root.children.filter(m=>m.name==='indoor-foot').length,0);
});
