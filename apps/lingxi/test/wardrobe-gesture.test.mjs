import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WardrobeGesture } from '../src/wardrobe-gesture.ts';
import { FabricPullSpring } from '../src/human-interactions.ts';
import { selectGarment, shoeAt } from '../src/garment-pick.ts';

function fixture(zone='hosiery',height=.60,looks={},start=.995){
  const spring=new FabricPullSpring();
  const state={a:start,b:.83,top:.995};
  let progress=Number(looks.shoes==='off');
  const model={
    getHoseHem:()=>({...state}),
    setHoseHem:(a,b)=>Object.assign(state,{a,b}),
    setHemGrip(){},
    getShoesProgress:()=>progress,
    setShoeDrag:(p,off)=>{progress=p??Number(off)},
  };
  const hit={zone,stockW:1,stockY:height,restPoint:new THREE.Vector3(.08,height,.03)};
  const gesture=new WardrobeGesture(hit,model,looks,spring,500);
  return {model,gesture,state,spring};
}

test('downward drag catches a hidden cuff, stays on the pressed leg and never pulls the body',()=>{
  const {gesture,state,spring}=fixture();
  gesture.move(1,3);
  assert.equal(gesture.mode,'pending');
  gesture.move(1,50);
  assert.equal(gesture.mode,'cuff');
  assert.ok(state.a<.6 && state.a>.40);
  assert.equal(state.b,.83);
  assert.equal(spring.active,false);
  gesture.move(95,200);
  assert.deepEqual(gesture.finish(),{snapped:false,cuffHeights:'0.00000,0.83000'});
});
test('an upward stroke can recover a slipped cuff while a lateral stroke on skin has no effect',()=>{
  const bare=fixture('hosiery',.5,{},0);
  bare.gesture.move(95,0);
  assert.equal(bare.gesture.mode,'bare');
  assert.deepEqual(bare.gesture.finish(),{snapped:false});
  const restore=fixture('hosiery',.5,{},0);
  restore.gesture.move(0,-320);
  assert.equal(restore.gesture.finish().cuffHeights,'0.99500,0.83000');
  const none=fixture('hosiery',.4,{hosiery:'none'},0);
  none.gesture.move(0,-320);
  assert.equal(none.gesture.mode,'bare');
});
test('horizontal motion at the hem stretches first and only tears after sufficient travel',()=>{
  const {gesture}=fixture('hosiery',.67,{knitPattern:'thigh'});
  gesture.move(10,0);
  assert.equal(gesture.hint,'横向拉伸');
  gesture.move(55,5);
  assert.equal(gesture.hint,'松手撕开');
  const result=gesture.finish();
  assert.equal(JSON.parse(result.tears)[0][5],1);
  assert.equal(result.cuffHeights,undefined);
  const small=fixture();
  small.gesture.move(12,0);
  assert.equal(small.gesture.finish().tears,undefined);
});
test('cancellation restores the prior hem, strain and shoe state without saving changes',()=>{
  for(const [zone,x,y] of [['hosiery',0,100],['hosiery',80,0],['torso',65,0],['shoes',60,0]]){
    const {model,gesture,spring,state}=fixture(zone);
    gesture.move(x,y);
    const result=gesture.finish(true);
    assert.equal(result.tears??result.cuffHeights??result.shoes,undefined);
    assert.equal(state.a,.995);
    assert.equal(spring.active,false);
    assert.equal(spring.strength,0);
    assert.equal(model.getShoesProgress(),0);
  }
});
test('shoe motion previews continuously, returns on a short drag and commits in both directions',()=>{
  const {model,gesture}=fixture('shoes');
  gesture.move(15,0);
  assert.ok(model.getShoesProgress()>0 && model.getShoesProgress()<.48);
  assert.equal(gesture.finish().shoes,undefined);
  assert.equal(model.getShoesProgress(),0);
  for(const shoes of ['on','off']){
    const g=fixture('shoes',0,{shoes}).gesture;
    g.move(-35,0);
    assert.equal(g.finish().shoes,shoes==='off'?'on':'off');
  }
});

function triangle(name){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  g.setIndex([0,1,2]);
  g.setAttribute('_grabWeight',new THREE.Uint8BufferAttribute([0,0,0],1));
  const mesh=new THREE.Mesh(g,new THREE.ShaderMaterial());
  mesh.name=name;
  return mesh;
}
test('skirt facing follows the outer layer and resets when a different garment is grabbed',()=>{
  const root=new THREE.Group(),dress=triangle('body'),inner=triangle('InnerSkirt'),other=triangle('sleeve');
  dress.geometry.setAttribute('_stocking_coords',new THREE.Float32BufferAttribute([0,0,0,2,0,0,0,2,0,0,0,2],4));
  root.add(dress,inner,other);
  const weights=()=>root.children.map(m=>m.geometry.attributes._grabWeight.getX(1));
  selectGarment(root,dress,0);
  assert.deepEqual(weights(),[1,1,0]);
  selectGarment(root,other,0);
  assert.deepEqual(weights(),[0,0,1]);
});
test('removed shoes are hidden and do not intercept clicks beside bare feet',()=>{
  const shoe=triangle('boot');
  shoe.geometry.setAttribute('_footwear',new THREE.Float32BufferAttribute([1,1,1,1,1,1],2));
  shoe.position.x=3;
  shoe.updateMatrixWorld();
  shoe.material.uniforms={
    uShoeProgress:{value:1},
    uShoeProgressPos:{value:1},
    uShoeProgressNeg:{value:1},
    uShoeBindPos:{value:new THREE.Vector3()},
    uShoeRestPos:{value:new THREE.Vector3(2,0,0)},
  };
  const ray=x=>new THREE.Ray(new THREE.Vector3(x,.25,1),new THREE.Vector3(0,0,-1));
  assert.equal(shoeAt(ray(5.2),shoe),undefined);
  assert.equal(shoeAt(ray(3.2),shoe),undefined);
});

test('loose sleeves follow the pull while the arm, cuff seam and hand stay attached',()=>{
  const g=triangle('sleeve').geometry;
  const root=new THREE.Group();
  const mesh=new THREE.SkinnedMesh(g,new THREE.MeshBasicMaterial());
  root.add(mesh);
  const bones=['+SleeveB_L_A1','+ForearmArmTwist_L','Bip001_L_Hand','Bip001_L_Clavicle'].map(name=>{
    const b=new THREE.Bone();
    b.name=name;
    return b;
  });
  mesh.bind(new THREE.Skeleton(bones));
  const influences=new THREE.Float32BufferAttribute([1,0,0,0,.75,.25,0,0,1,0,0,0],4);
  g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0,1,0,0,0,2,0,0,0],4));
  g.setAttribute('skinWeight',influences);
  const gain=new THREE.Uint8BufferAttribute(new Uint8Array(3),1,true);
  g.setAttribute('_grabWeight',gain);
  selectGarment(root,mesh,0);
  assert.equal(gain.getX(0),1);
  assert.ok(Math.abs(gain.getX(1)-.325)<1/255);
  assert.equal(gain.getX(2),0);
  influences.setXYZW(1,1,0,0,0);
  g.attributes.skinIndex.setX(2,3);
  selectGarment(root,mesh,0);
  assert.ok(Math.abs(gain.getX(1)-.10)<1/255);
  assert.equal(gain.getX(2),0);
});

test('damage uses the picked fabric coordinates even when the bind point is above the cuff',()=>{
  const {model,spring}=fixture();
  const hit={zone:'hosiery',stockW:-1,stockY:.53,localPoint:new THREE.Vector3(.2,.3,.4),
    restPoint:new THREE.Vector3(.4,.92,.3),materialPoint:new THREE.Vector3(-.078,.53,.025)};
  const gesture=new WardrobeGesture(hit,model,{},spring,500);
  gesture.move(80,0);
  assert.deepEqual(spring.anchor,hit.localPoint);
  const [mark]=JSON.parse(gesture.finish().tears);
  assert.deepEqual(mark.slice(0,3),hit.materialPoint.toArray());
  assert.equal(mark[5],-1);
});
