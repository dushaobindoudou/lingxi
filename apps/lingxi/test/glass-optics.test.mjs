import test from 'node:test';
import assert from 'node:assert/strict';
import { cover,lensMap,refract } from '../src/ui/glass-optics.ts';

test('the studio image is cropped using the same origin as the CSS scene',()=>{
  const landscape=cover(960,680,1600,900);
  assert.equal(landscape.scale,680/900);
  assert.equal(landscape.x,(960-1600*landscape.scale)/2);
  const tall=cover(960,680,900,1200);
  assert.equal(tall.y,(680-1200*tall.scale)*.68);
});
test('lens disperses light at the bevel without painting the face',()=>{
  const data=new Uint8ClampedArray(128*128*4);
  for(let i=0;i<128*128;i++)data.fill((i%128)*2,i*4,i*4+4);
  for(const scale of [1,1.25,2,2.5]){
    const map=lensMap(80,32,16,scale,'pill',false);
    const pixels=new Uint8ClampedArray(map.w*map.h*4);
    refract(map,pixels,{width:128,height:128,data},cover(128,128,128,128),10,16);
    const idx=(x,y)=>4*(Math.floor(y*scale)*map.w+Math.floor(x*scale));
    assert.equal(pixels[idx(40,16)+3],0);
    assert.equal(pixels[idx(0,0)+3],0);
    const at=idx(2,16);
    assert.ok(pixels[at+3]>150);
    assert.ok(pixels[at]>26);
    const rgb=pixels.subarray(at,at+3);
    assert.ok(Math.max(...rgb)-Math.min(...rgb)>1);
    const id=map.index.subarray(0,map.count).indexOf(idx(0,16));
    assert.ok(map.xy[2*id]>8);
    for(let i=0;i<map.count;i++){
      const offset=Math.hypot(map.dispersion[2*i],map.dispersion[2*i+1]);
      assert.ok(offset*scale<=1);
    }
    for(let y=5;y<27;y++)for(let x=16;x<64;x++)assert.equal(pixels[idx(x,y)+3],0);
  }
});
test('large panes use only a narrow perimeter and are safe against viewport boundaries',()=>{
  const map=lensMap(320,650,20,2,'sheet',true);
  assert.ok(map.count<map.index.length);
  assert.ok(map.count<map.w*map.h*.11);
  const scene={width:3,height:3,data:new Uint8ClampedArray(36).fill(150)};
  const pixels=new Uint8ClampedArray(map.w*map.h*4);
  refract(map,pixels,scene,cover(320,650,3,3),-90,-70);
  for(let i=0;i<map.count;i+=139)assert.ok(pixels[map.index[i]]>85);
});
