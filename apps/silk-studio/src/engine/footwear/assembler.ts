import * as THREE from 'three';
import type { CharacterId } from '../types.ts';
import { characterMeta } from '../types.ts';

export interface ForefootMeshData {
  name: string;
  vertexCount: number;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

export interface ShoeTransformUniforms {
  uShoeProgressL: { value: number };
  uShoeProgressR: { value: number };
  uShoeRestL: { value: THREE.Vector3 };
  uShoeRestR: { value: THREE.Vector3 };
  uShoeBindL: { value: THREE.Vector3 };
  uShoeBindR: { value: THREE.Vector3 };
}

export interface AssembledFootwear {
  barefoot: boolean;
  /** Real extracted 3D barefoot meshes (from YaeForefootL/R + ankle loft) */
  barefootMeshes: [THREE.SkinnedMesh | null, THREE.SkinnedMesh | null];
  /** Real detached costume shoe trim/shell indicators */
  shoeVertexCount: number;
  embeddedHoseCount: number;
  /** Smooth animated shoe removal progress (0=worn, 1=removed beside feet) */
  progressL: number;
  progressR: number;
  targetBare: boolean;
  /** Floor Y drop when barefoot (compensates heel height so character never floats) */
  heelDrop: number;
  setBare(bare: boolean): void;
  tick(dt: number): void;
  setFootSkinTint(hoseActive: boolean, dye: THREE.Color, density: number): void;
  setLightUniforms(
    lightDir: THREE.Vector3,
    colorTone: number,
    brightness: number,
    rainAmount: number,
  ): void;
  dispose(): void;
}

/**
 * Ported 1:1 from Barefoot.shader (Assets/Resources/Stockings/Barefoot.shader).
 * Renders the authentic YaeForefootL/R geometry with YaeToeAtlas painted details,
 * warm skin scattering, nail polish highlights, and toon rim shading.
 */
const BAREFOOT_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 aDetail;
varying vec3 vWorldPos;
varying vec3 vNormalWS;
varying vec4 vDetail;
varying vec3 vAtlasUV;

void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = wp.xyz;
  vNormalWS = normalize(mat3(modelMatrix) * objectNormal);
  vDetail = aDetail;
  // Map forefoot UV onto YaeToeAtlas sub-region (ported from Barefoot.shader)
  vAtlasUV = vec3(uv, aDetail.z);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BAREFOOT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uToeAtlas;
uniform vec3 uLightDir;
uniform float uColorTone;
uniform float uMainLightBrightness;
uniform float uRainAmount;
uniform float uHoseActive;
uniform vec3 uHoseDye;
uniform float uHoseDensity;

varying vec3 vWorldPos;
varying vec3 vNormalWS;
varying vec4 vDetail;
varying vec3 vAtlasUV;

void main() {
  vec3 N = normalize(vNormalWS);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  float nl = dot(N, L);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float nh = clamp(dot(N, normalize(V + L)), 0.0, 1.0);

  // Barefoot.shader authentic warm penumbra + violet night fill
  float day = clamp(uColorTone, 0.0, 1.0);
  float key = 0.66 * smoothstep(-0.24, 0.04, nl) + 0.34 * smoothstep(-0.65, 1.14, nl);
  float sky = clamp(dot(N, vec3(0.42, 0.36, -0.83)) * 0.5 + 0.5, 0.0, 1.0);
  float back = day * (1.0 - smoothstep(-0.7, 0.05, dot(V, L)));
  vec3 shade = mix(vec3(0.43, 0.41, 0.66), vec3(0.79, 0.53, 0.51), day);
  vec3 irradiance = mix(shade, vec3(1.0), key) + (1.0 - day + 0.54 * back) * sky * sky * vec3(0.48, 0.42, 0.34);
  float volume = smoothstep(0.04, 0.98, nv * 0.55 + mix(2.0 * sky - 1.0, nl, day - back) * 0.45 - 0.015);

  vec3 skin = mix(vec3(0.955, 0.785, 0.715), vec3(0.98, 0.52, 0.46), vDetail.r * 0.65);
  float nail = vDetail.b;
  vec3 diffuse = texture2D(uToeAtlas, vAtlasUV.xy).rgb;
  float useAtlas = step(0.01, vAtlasUV.x) * step(vAtlasUV.x, 0.99) * step(0.01, vAtlasUV.y) * step(vAtlasUV.y, 0.99);
  vec3 painted = diffuse * mix(skin / vec3(0.99, 0.84, 0.75), vec3(1.0, 0.93, 0.94), nail);
  skin = mix(skin, painted, useAtlas * 0.62 * (1.0 - 0.40 * nail));

  // If wearing full-length stockings, blend authentic stocking knit tone over bare foot
  if (uHoseActive > 0.5) {
    float sheen = pow(1.0 - nv, 2.2) * 0.25;
    vec3 hosed = mix(skin, uHoseDye * (0.85 + 0.3 * key), clamp(0.28 + uHoseDensity * 0.65, 0.0, 0.94));
    skin = hosed + uHoseDye * sheen;
  }

  vec3 color = skin * (irradiance + vec3(0.085, 0.033, 0.025) * 4.0 * key * (1.0 - key));
  color *= mix(vec3(0.72, 0.64, 0.72), vec3(1.0), volume);
  float polish = smoothstep(0.966, 0.997, nh) * (0.16 * nail + 0.12 * uRainAmount);
  color += key * (vec3(0.065, 0.037, 0.029) * pow(nh, 12.0) + polish);
  float edge = (1.0 - smoothstep(0.015, 0.18, nv)) * mix(0.3, 1.0, vDetail.a);
  color *= mix(vec3(1.0), vec3(0.55, 0.38, 0.48), edge * 0.6);
  color *= vDetail.g * uMainLightBrightness;

  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * Ported from YaeSandals.Costumes.cs::EmbeddedHose:
 * Union-find over triangle connectivity islands to distinguish embedded stocking
 * instep islands from actual outer shoe leather / ornament geometry.
 */
function classifyEmbeddedHoseIslands(
  positions: THREE.BufferAttribute,
  indices: THREE.BufferAttribute,
  characterId: CharacterId,
): Uint8Array {
  const n = positions.count;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let i = 0; i < indices.count; i += 3) {
    const a = find(indices.getX(i));
    parent[find(indices.getX(i + 1))] = a;
    parent[find(indices.getX(i + 2))] = a;
  }

  const minY = new Float32Array(n).fill(1e9);
  const maxY = new Float32Array(n).fill(-1e9);
  const minZ = new Float32Array(n).fill(1e9);
  const maxZ = new Float32Array(n).fill(-1e9);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    if (y < minY[r]) minY[r] = y;
    if (y > maxY[r]) maxY[r] = y;
    if (z < minZ[r]) minZ[r] = z;
    if (z > maxZ[r]) maxZ[r] = z;
  }

  const isHose = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (characterId === 'keqing') {
      // YaeSandals.Costumes.cs: Keqing's instep island reaches above y=0.10
      isHose[i] = maxY[r] > 0.10 ? 1 : 0;
    } else if (characterId === 'raiden') {
      isHose[i] = minY[r] > 0.03 && maxY[r] < 0.07 && maxZ[r] - minZ[r] > 0.09 ? 1 : 0;
    }
  }
  return isHose;
}

/**
 * Build an authentic skinned barefoot mesh by lofting the ankle collar into
 * the real extracted YaeForefootL/R 688-vertex toe mesh (ported from BarefootMesh.cs).
 */
function buildAuthenticFootMesh(
  forefoot: ForefootMeshData,
  ankleRootPos: THREE.Vector3,
  sideSign: number, // +1 left or -1 right matching character X
  footBoneIndex: number,
  skeleton: THREE.Skeleton,
  floorY: number,
  size: number,
  turnDeg: number,
  material: THREE.ShaderMaterial,
): THREE.SkinnedMesh {
  const scale = size;
  const mmScale = 0.001 * size; // YaeForefootL/R vertices are authored in millimetres (BarefootMesh.cs)
  const rotY = THREE.MathUtils.degToRad(turnDeg * sideSign);
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);

  // Anchor forefoot precisely at origin (ankle XZ, floor Y) matching BarefootMesh.cs
  const origin = new THREE.Vector3(ankleRootPos.x, floorY, ankleRootPos.z);
  const verts: number[] = [];
  const norms: number[] = [];
  const uvs: number[] = [];
  const details: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const tris: number[] = [];

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  // 1. Add all 688 real YaeForefoot vertices (millimetres -> metres)
  for (let i = 0; i < forefoot.vertexCount; i++) {
    vTmp.set(
      forefoot.positions[i * 3] * mmScale,
      forefoot.positions[i * 3 + 1] * mmScale,
      (forefoot.positions[i * 3 + 2] - 42.0) * mmScale,
    );
    vTmp.applyQuaternion(qYaw).add(origin);
    verts.push(vTmp.x, vTmp.y, vTmp.z);

    nTmp.set(forefoot.normals[i * 3], forefoot.normals[i * 3 + 1], forefoot.normals[i * 3 + 2])
      .applyQuaternion(qYaw)
      .normalize();
    norms.push(nTmp.x, nTmp.y, nTmp.z);

    const u = forefoot.uvs[i * 2];
    const v = 1 - forefoot.uvs[i * 2 + 1];
    uvs.push(u, v);

    const relY = Math.max(0, (vTmp.y - floorY) / Math.max(0.05, scale));
    const sole = 1 - THREE.MathUtils.smoothstep(relY, 0, 0.018);
    const blush = 0.08 + 0.42 * sole;
    const ao = 1 - 0.16 * sole;
    details.push(blush, ao, 0.0, 0.85);
    joints.push(footBoneIndex, 0, 0, 0);
    weights.push(1, 0, 0, 0);
  }
  for (let i = 0; i < forefoot.indices.length; i++) {
    tris.push(forefoot.indices[i]);
  }

  // 2. Loft an anatomical ankle-to-heel bridge tube (from BarefootMesh.cs Section table)
  //    so there is never a gap between calf cuff and heel when shoes are removed.
  const sides = 24;
  const rings = [
    { y: ankleRootPos.y + 0.045, rx: 0.025, rz: 0.030, zOff: -0.002 },
    { y: ankleRootPos.y + 0.015, rx: 0.023, rz: 0.028, zOff: -0.004 },
    { y: floorY + 0.052 * scale, rx: 0.024, rz: 0.032, zOff: -0.006 },
    { y: floorY + 0.026 * scale, rx: 0.025, rz: 0.038, zOff: 0.004 },
    { y: floorY + 0.006 * scale, rx: 0.023, rz: 0.034, zOff: 0.016 },
  ];
  const baseIdx = forefoot.vertexCount;
  for (let r = 0; r < rings.length; r++) {
    const cfg = rings[r];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const cx = Math.cos(a) * cfg.rx * scale;
      const cz = Math.sin(a) * cfg.rz * scale + cfg.zOff * scale;
      vTmp.set(cx, 0, cz).applyQuaternion(qYaw);
      verts.push(ankleRootPos.x + vTmp.x, cfg.y, ankleRootPos.z + vTmp.z);
      nTmp.set(Math.cos(a), r === rings.length - 1 ? -0.4 : 0.05, Math.sin(a))
        .applyQuaternion(qYaw)
        .normalize();
      norms.push(nTmp.x, nTmp.y, nTmp.z);
      uvs.push(0, 0);
      details.push(0.14, 0.94, 0, 0.7);
      joints.push(footBoneIndex, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      const a = baseIdx + r * sides + s;
      const b = baseIdx + r * sides + sn;
      const c = baseIdx + (r + 1) * sides + s;
      const d = baseIdx + (r + 1) * sides + sn;
      tris.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aDetail', new THREE.Float32BufferAttribute(details, 4));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  geo.setIndex(tris);
  geo.computeBoundingSphere();

  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = sideSign > 0 ? 'AuthenticBarefootL' : 'AuthenticBarefootR';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.bind(skeleton);
  return mesh;
}

let cachedForefootL: ForefootMeshData | null = null;
let cachedForefootR: ForefootMeshData | null = null;
let cachedToeAtlas: THREE.Texture | null = null;

async function loadForefootAssets(): Promise<{
  left: ForefootMeshData | null;
  right: ForefootMeshData | null;
  atlas: THREE.Texture | null;
}> {
  if (!cachedForefootL && typeof fetch !== 'undefined') {
    try {
      const [rl, rr] = await Promise.all([
        fetch('./assets/forefoot-l.json'),
        fetch('./assets/forefoot-r.json'),
      ]);
      if (rl.ok) cachedForefootL = (await rl.json()) as ForefootMeshData;
      if (rr.ok) cachedForefootR = (await rr.json()) as ForefootMeshData;
    } catch {
      // Fallback gracefully in unit test environments
    }
  }
  if (!cachedToeAtlas && typeof document !== 'undefined') {
    cachedToeAtlas = new THREE.TextureLoader().load('./assets/tex/YaeToeAtlas.png');
    cachedToeAtlas.colorSpace = THREE.SRGBColorSpace;
  }
  return { left: cachedForefootL, right: cachedForefootR, atlas: cachedToeAtlas };
}

/**
 * Assemble real Footwear geometry separation + authentic YaeForefootL/R bare feet
 * on a character root. Writes per-vertex `_footwear` attribute:
 *   x = side sign (+1 / -1)
 *   y = 1.0 if true outer shoe / ornament vertex (slides off cleanly when barefoot), 0.0 otherwise
 */
export async function assembleFootwear(
  root: THREE.Object3D,
  characterId: CharacterId,
  uniforms: ShoeTransformUniforms,
): Promise<AssembledFootwear> {
  const meta = characterMeta(characterId);
  const { cut, floor, size, turn } = meta.footwear;
  const { left: ffL, right: ffR, atlas } = await loadForefootAssets();

  root.updateMatrixWorld(true);
  let shoeVertexCount = 0;
  let embeddedHoseCount = 0;
  let bodySkeleton: THREE.Skeleton | null = null;
  let footBoneIdxL = -1;
  let footBoneIdxR = -1;
  const anklePosL = new THREE.Vector3(0.08, floor + 0.06, 0);
  const anklePosR = new THREE.Vector3(-0.08, floor + 0.06, 0);
  const bindSumL = new THREE.Vector3();
  const bindSumR = new THREE.Vector3();
  let bindCntL = 0;
  let bindCntR = 0;

  const rootInv = root.matrixWorld.clone().invert();
  const v = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.geometry.index) return;
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const idx = geo.index!;
    const skinIndex = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const skinWeight = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
    if (!pos || !skinIndex || !skinWeight) return;

    const bones = mesh.skeleton.bones;
    const isFootBone = bones.map((b) => /^(foot|toe|bip001[\s_]*[lr][\s_]*(foot|toe))/i.test(b.name));
    const isHairMesh = /hair/i.test(mesh.name);
    const isBodyMesh = /body/i.test(mesh.name);

    // Record body skeleton & foot bone indices for authentic barefoot binding
    if (isBodyMesh && !bodySkeleton) {
      bodySkeleton = mesh.skeleton;
      for (let bi = 0; bi < bones.length; bi++) {
        const bn = bones[bi].name;
        if (/^(FootL|Bip001[\s_]*L[\s_]*Foot)$/i.test(bn)) {
          footBoneIdxL = bi;
          bones[bi].getWorldPosition(anklePosL).applyMatrix4(rootInv);
        } else if (/^(FootR|Bip001[\s_]*R[\s_]*Foot)$/i.test(bn)) {
          footBoneIdxR = bi;
          bones[bi].getWorldPosition(anklePosR).applyMatrix4(rootInv);
        }
      }
    }

    const embeddedHose = isBodyMesh ? classifyEmbeddedHoseIslands(pos, idx, characterId) : null;
    const fw = new Float32Array(pos.count * 2);
    const toRoot = rootInv.clone().multiply(mesh.matrixWorld);

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      const side = v.x >= 0 ? 1 : -1;
      let footW = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k);
        if (w > 0 && isFootBone[skinIndex.getComponent(i, k)]) footW += w;
      }

      let isShoe = false;
      if (isHairMesh && characterId === 'keqing') {
        // Real Keqing shoe crystal ornaments live in HairInteractive weighted to FootL/FootR!
        isShoe = footW > 0.5 && v.y < cut + 0.08;
      } else if (isBodyMesh) {
        if (embeddedHose && embeddedHose[i]) {
          embeddedHoseCount++;
          isShoe = false;
        } else {
          // Real outer shoe geometry: below cut height and weighted to Foot/Toe
          isShoe = v.y < cut && footW > 0.35;
        }
      }

      fw[i * 2] = side;
      fw[i * 2 + 1] = isShoe ? 1 : 0;
      if (isShoe) {
        shoeVertexCount++;
        if (side > 0) {
          bindSumL.add(v);
          bindCntL++;
        } else {
          bindSumR.add(v);
          bindCntR++;
        }
      }
    }

    geo.setAttribute('_footwear', new THREE.BufferAttribute(fw, 2));
  });

  if (bindCntL > 0) uniforms.uShoeBindL.value.copy(bindSumL.divideScalar(bindCntL));
  else uniforms.uShoeBindL.value.set(anklePosL.x, floor + 0.03, anklePosL.z + 0.04);
  if (bindCntR > 0) uniforms.uShoeBindR.value.copy(bindSumR.divideScalar(bindCntR));
  else uniforms.uShoeBindR.value.set(anklePosR.x, floor + 0.03, anklePosR.z + 0.04);

  uniforms.uShoeRestL.value.set(anklePosL.x + 0.19, floor * 0.35, anklePosL.z + 0.09);
  uniforms.uShoeRestR.value.set(anklePosR.x - 0.19, floor * 0.35, anklePosR.z + 0.09);

  // Build authentic barefoot material & meshes
  const bareMat = new THREE.ShaderMaterial({
    vertexShader: BAREFOOT_VERT,
    fragmentShader: BAREFOOT_FRAG,
    uniforms: {
      uToeAtlas: { value: atlas ?? new THREE.DataTexture(new Uint8Array([245, 215, 198, 255]), 1, 1) },
      uLightDir: { value: new THREE.Vector3(0.4, 0.7, 0.6).normalize() },
      uColorTone: { value: 1.0 },
      uMainLightBrightness: { value: 1.08 },
      uRainAmount: { value: 0.0 },
      uHoseActive: { value: 1.0 },
      uHoseDye: { value: new THREE.Color(0.16, 0.11, 0.24) },
      uHoseDensity: { value: 0.64 },
    },
    side: THREE.DoubleSide,
  });

  let footMeshL: THREE.SkinnedMesh | null = null;
  let footMeshR: THREE.SkinnedMesh | null = null;
  if (bodySkeleton) {
    if (ffL && footBoneIdxL >= 0) {
      footMeshL = buildAuthenticFootMesh(ffL, anklePosL, 1, footBoneIdxL, bodySkeleton, floor, size, turn, bareMat);
      root.add(footMeshL);
    }
    if (ffR && footBoneIdxR >= 0) {
      footMeshR = buildAuthenticFootMesh(ffR, anklePosR, -1, footBoneIdxR, bodySkeleton, floor, size, turn, bareMat);
      root.add(footMeshR);
    }
  }

  let progressL = 0;
  let progressR = 0;
  let targetBare = false;

  const state: AssembledFootwear = {
    barefoot: false,
    barefootMeshes: [footMeshL, footMeshR],
    shoeVertexCount,
    embeddedHoseCount,
    progressL: 0,
    progressR: 0,
    targetBare: false,
    heelDrop: 0,
    setBare(bare: boolean) {
      targetBare = bare;
      state.targetBare = bare;
    },
    tick(dt: number) {
      const goal = targetBare ? 1 : 0;
      const speed = 1.65;
      // Stagger left and right shoe slip-off naturally (left leads off, right leads on)
      const rateL = targetBare ? speed : speed * 0.85;
      const rateR = targetBare ? speed * 0.8 : speed * 1.05;
      const stepVal = (cur: number, r: number) =>
        cur < goal ? Math.min(goal, cur + r * dt) : Math.max(goal, cur - r * dt);

      progressL = stepVal(progressL, rateL);
      progressR = stepVal(progressR, rateR);
      state.progressL = progressL;
      state.progressR = progressR;
      state.barefoot = progressL > 0.5 && progressR > 0.5;
      state.heelDrop = floor * Math.min(progressL, progressR) * 0.72;

      uniforms.uShoeProgressL.value = progressL;
      uniforms.uShoeProgressR.value = progressR;

      if (footMeshL) footMeshL.visible = progressL > 0.12;
      if (footMeshR) footMeshR.visible = progressR > 0.12;
    },
    setFootSkinTint(hoseActive: boolean, dye: THREE.Color, density: number) {
      bareMat.uniforms.uHoseActive.value = hoseActive ? 1.0 : 0.0;
      bareMat.uniforms.uHoseDye.value.copy(dye);
      bareMat.uniforms.uHoseDensity.value = density;
    },
    setLightUniforms(lightDir, colorTone, brightness, rainAmount) {
      bareMat.uniforms.uLightDir.value.copy(lightDir);
      bareMat.uniforms.uColorTone.value = colorTone;
      bareMat.uniforms.uMainLightBrightness.value = brightness;
      bareMat.uniforms.uRainAmount.value = rainAmount;
    },
    dispose() {
      if (footMeshL) {
        footMeshL.geometry.dispose();
        footMeshL.removeFromParent();
      }
      if (footMeshR) {
        footMeshR.geometry.dispose();
        footMeshR.removeFromParent();
      }
      bareMat.dispose();
    },
  };

  return state;
}
