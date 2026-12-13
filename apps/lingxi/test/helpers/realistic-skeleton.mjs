// The shipped cat's skeleton and clips, without its textures, for tests that pose the real rig.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const realisticCatUrl = new URL('../../public/characters/lingxi-realistic/current/cat.glb', import.meta.url);

export async function loadSkeleton() {
  const cat = readFileSync(realisticCatUrl);
  const jsonLength = cat.readUInt32LE(12);
  const json = JSON.parse(cat.subarray(20, 20 + jsonLength));
  delete json.images; delete json.textures; delete json.materials;
  json.meshes.forEach(mesh => mesh.primitives.forEach(primitive => { delete primitive.material; }));
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
  const glb = Buffer.alloc(20 + padded.length + cat.length - 20 - jsonLength);
  glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(padded.length, 12); glb.writeUInt32LE(0x4e4f534a, 16);
  padded.copy(glb, 20); cat.subarray(20 + jsonLength).copy(glb, 20 + padded.length);
  const asset = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  return { model: asset.scene, clips: Object.fromEntries(asset.animations.map(clip => [clip.name, clip])) };
}

/** Pose `model` at `seconds` into `clip`. */
export function poseAt(model, clip, seconds) {
  const mixer = new THREE.AnimationMixer(model);
  mixer.clipAction(clip).play();
  mixer.setTime(seconds);
  model.updateWorldMatrix(true, true);
  return mixer;
}
