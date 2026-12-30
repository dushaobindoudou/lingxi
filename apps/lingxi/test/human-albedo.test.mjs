import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {opaqueWebP,unityPng} from '../src/human-albedo.ts';

const MODELS = ['keqing','huangquan','jinliu','raiden','yaemiko','furina'];

test('all six face maps keep their original RGB colors independent of emission',async(t)=>{
  const asset = (id) => new URL('../public/human-models/'+id+'.glb', import.meta.url);
  if (MODELS.some(id => !existsSync(asset(id)))) { t.skip('第三方角色模型未同步：node scripts/sync-local-assets.mjs'); return; }
  for(const id of MODELS){
    const glb=readFileSync(asset(id));
    const end=20+glb.readUInt32LE(12);
    const json=JSON.parse(glb.toString('utf8',20,end));
    const face=json.materials.map(m=>m.extras?.lingxiToon)
      .find(m=>m?.kind.endsWith('_face') && m.baseTex!=null);
    const image=json.images[json.textures[face.baseTex].source];
    const view=json.bufferViews[image.bufferView];
    const start=end+8+(view.byteOffset??0);
    const data=glb.subarray(start,start+view.byteLength);
    if(image.mimeType==='image/png'){
      assert.equal(id,'keqing');
      const {width,height,pixels}=unityPng(Uint8Array.from(data).buffer);
      assert.deepEqual([width,height],[1024,1024]);
      // Independently decoded straight RGBA, including zero-emission face pixels.
      assert.deepEqual([...pixels.slice((512*width+512)*4,(512*width+513)*4)],[252,234,222,0]);
      assert.equal(createHash('sha256').update(pixels).digest('hex'),
        '526a248c93fb727d46ec59bcf34fc4057075bef0377c4f842a46d4e688daa9bd');
      assert.equal(unityPng(Uint8Array.from(data.subarray(0,-1)).buffer),null);
      continue;
    }
    const blob=opaqueWebP(Uint8Array.from(data).buffer);
    assert.ok(blob,id);
    const rgb=Buffer.from(await blob.arrayBuffer());
    assert.equal(rgb.readUInt32LE(4),rgb.length-8);
    assert.equal(rgb.toString('ascii',8,16),'WEBPVP8 ');
    assert.ok(data.subarray(data.length-rgb.length+12).equals(rgb.subarray(12)),id);
    assert.equal(opaqueWebP(await blob.arrayBuffer()),null);
    assert.equal(opaqueWebP(Uint8Array.from(data.subarray(0,-1)).buffer),null);
  }
});
