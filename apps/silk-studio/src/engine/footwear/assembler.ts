import * as THREE from 'three';
import type { CharacterId, HosieryStyle } from '../types.ts';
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

interface DetachedShoeRig {
  side: 1 | -1; // +1 left (+X), -1 right (-X)
  group: THREE.Group;
  meshParts: THREE.Mesh[];
  shadowDisc: THREE.Mesh;
  footBone: THREE.Object3D | null;
  bindCenterRoot: THREE.Vector3;
  detached: boolean;
  pos: THREE.Vector3;
  targetRestPos: THREE.Vector3;
  vel: THREE.Vector3;
  rotY: number;
  targetRotY: number;
  angVelY: number;
  tiltX: number;
  restFloorY: number;
}

interface MeshIndexSplit {
  mesh: THREE.SkinnedMesh;
  wornIndex: THREE.BufferAttribute;
  bareIndex: THREE.BufferAttribute;
  bareIndexLOnly: THREE.BufferAttribute;
  bareIndexROnly: THREE.BufferAttribute;
}

export interface AssembledFootwear {
  barefoot: boolean;
  bareLeft: boolean;
  bareRight: boolean;
  barefootMeshes: [THREE.SkinnedMesh | null, THREE.SkinnedMesh | null];
  detachedShoeGroups: [THREE.Group, THREE.Group];
  shoeVertexCount: number;
  embeddedHoseCount: number;
  progressL: number;
  progressR: number;
  targetBare: boolean;
  heelDrop: number;
  setBare(bare: boolean): void;
  setShoeBare(side: -1 | 1, bare: boolean): void;
  pickDetachedShoe(raycaster: THREE.Raycaster): -1 | 0 | 1;
  tick(dt: number): void;
  setFootSkinTint(hoseActive: boolean, dye: THREE.Color, density: number): void;
  setFootHosePerSide(
    leftActive: boolean,
    rightActive: boolean,
    dye: THREE.Color,
    density: number,
    style?: HosieryStyle | null,
    patternTex?: THREE.Texture | null,
  ): void;
  setLightUniforms(
    lightDir: THREE.Vector3,
    colorTone: number,
    brightness: number,
    rainAmount: number,
  ): void;
  dispose(): void;
}

/**
 * Custom Linear HDR Toon Shader for detached standalone 3D shoes on the stage floor.
 * Matches character ToonBody lighting (pipeline.ts uses custom shaders, no Three.js lights!).
 */
const DETACHED_SHOE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalWS;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalWS = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DETACHED_SHOE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uBaseMap;
uniform vec4 uBaseColor;
uniform vec3 uLightDir;
uniform float uColorTone;
uniform float uMainLightBrightness;
varying vec2 vUv;
varying vec3 vNormalWS;
varying vec3 vWorldPos;

vec3 s2l(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

void main() {
  vec3 N = normalize(vNormalWS);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(V + L);
  float ndl = dot(N, L);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float day = clamp(uColorTone, 0.0, 1.0);

  vec3 tex = texture2D(uBaseMap, vUv).rgb * uBaseColor.rgb;
  float key = smoothstep(-0.22, 0.25, ndl);
  vec3 shade = mix(s2l(vec3(0.50, 0.48, 0.72)), s2l(vec3(0.68, 0.62, 0.76)), day);
  vec3 col = tex * mix(shade, vec3(1.0), 0.22 + 0.78 * key) * uMainLightBrightness;
  float spec = pow(max(dot(N, H), 0.0), 22.0) * 0.22 * key * uMainLightBrightness;
  float rim = pow(1.0 - ndv, 3.0) * 0.14 * uMainLightBrightness;
  col += vec3(spec) + s2l(vec3(0.84, 0.80, 1.0)) * rim;

  float peak = max(col.r, max(col.g, col.b));
  if (peak > 0.88) {
    col *= (0.88 + (peak - 0.88) / (1.0 + (peak - 0.88) * 1.45)) / peak;
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

/**
 * Ported 1:1 from Barefoot.shader (Assets/Resources/Stockings/Barefoot.shader)
 * + seamless continuation of ShadeHosiery (including Keqing star motif & all 17 presets!)
 * across the ankle cut seam onto the anatomically lofted instep and 688-vertex forefoot!
 */
const BAREFOOT_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 aDetail;
attribute vec3 aAtlasUV;
attribute vec4 aRestCoords;
varying vec3 vWorldPos;
varying vec3 vNormalWS;
varying vec4 vDetail;
varying vec3 vAtlasUV;
varying vec4 vRestCoords;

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
  vAtlasUV = aAtlasUV;
  vRestCoords = aRestCoords;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BAREFOOT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uToeAtlas;
uniform sampler2D uHosePattern;
uniform sampler2D uFiberTile;
uniform vec3 uLightDir;
uniform float uColorTone;
uniform float uMainLightBrightness;
uniform float uRainAmount;
uniform float uHoseActive;
uniform float uHosePatternId;
uniform vec3 uHoseDye;
uniform vec3 uHoseTrim;
uniform float uHoseDensity;
uniform float uHoseGloss;

varying vec3 vWorldPos;
varying vec3 vNormalWS;
varying vec4 vDetail;
varying vec3 vAtlasUV;
varying vec4 vRestCoords;

vec3 s2l(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

float footStarMotif(vec2 chart) {
  vec2 g = chart * vec2(8.0, 19.0);
  vec2 cell = abs(fract(g) - 0.5) * 2.0;
  float star = min(cell.x, cell.y) * 4.0 + max(cell.x, cell.y);
  return 1.0 - smoothstep(0.46, 0.58, star);
}

void main() {
  vec3 N = normalize(vNormalWS);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(V + L);
  float nl = dot(N, L);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float nh = clamp(dot(N, H), 0.0, 1.0);

  // Cylindrical leg chart identical to hosiery-glsl.ts::lxShadeHosiery for 100% invisible ankle seam!
  float side = vRestCoords.w < 0.0 ? -1.0 : 1.0;
  vec2 axis = vec2(side * (0.031 + 0.047 * vRestCoords.y), -0.013 + 0.05 * vRestCoords.y);
  vec2 rv = vRestCoords.xz - axis;
  float radLen = max(length(rv), 1e-5);
  vec2 radNorm = rv / radLen;
  float u = fract(atan(rv.x, rv.y) / 6.2831853 + 0.5);
  vec2 chart = vec2(u, vRestCoords.y);
  vec3 fiber = texture2D(uFiberTile, chart * vec2(6.0, 15.0)).rgb;

  float front = smoothstep(-0.12, 0.94, radNorm.y);
  float inner = smoothstep(-0.12, 0.94, -side * radNorm.x);
  float ankle = 1.0 - smoothstep(0.0, 0.078, abs(vRestCoords.y - 0.144));
  // Smooth blend: 1.0 right at calf cut edge -> 0.0 down at sole/toes so cut line matches lxShadeHosiery identically!
  float seamMatch = smoothstep(0.065, 0.145, vRestCoords.y);

  float day = clamp(uColorTone, 0.0, 1.0);
  float key = smoothstep(-0.66, 1.14, nl);
  float sky = clamp(dot(N, vec3(0.42, 0.36, -0.83)) * 0.5 + 0.5, 0.0, 1.0);
  float back = day * (1.0 - smoothstep(-0.7, 0.05, dot(V, L)));
  vec3 shade = mix(s2l(vec3(0.42, 0.39, 0.64)), s2l(vec3(0.68, 0.45, 0.50)), day);
  vec3 irradiance = (mix(shade, vec3(1.0), key) + (1.0 - day + 0.54 * back) * sky * sky * s2l(vec3(0.48, 0.42, 0.34))) * uMainLightBrightness;
  float volume = smoothstep(0.04, 0.98, nv * 0.55 + mix(2.0 * sky - 1.0, nl, day - back) * 0.45 - 0.015);

  float legBlush = clamp(0.15 * ankle, 0.0, 1.0);
  float footBlush = vDetail.r * 0.65;
  float blush = mix(footBlush, legBlush, seamMatch);
  vec3 skin = mix(s2l(vec3(0.955, 0.775, 0.715)), s2l(vec3(0.985, 0.565, 0.510)), blush);
  skin *= 1.0 + 0.032 * (fiber.b - 0.5);

  float nail = vDetail.b;
  if (vAtlasUV.z > 0.01) {
    vec3 diffuse = texture2D(uToeAtlas, vAtlasUV.xy).rgb;
    float lum = dot(diffuse, vec3(0.299, 0.587, 0.114));
    vec3 safeDiff = mix(skin, diffuse, smoothstep(0.08, 0.35, lum));
    vec3 nailCol = s2l(vec3(0.99, 0.85, 0.87));
    skin = mix(skin, mix(safeDiff, nailCol, nail * 0.72), vAtlasUV.z * (0.28 + 0.50 * nail));
  }

  float terminator = 4.0 * key * (1.0 - key);
  float occLeg = 1.0 - inner * 0.08;
  float occ = mix(mix(0.86, 1.0, vDetail.g), occLeg, seamMatch);
  vec3 flesh = skin * (irradiance + s2l(vec3(0.32, 0.14, 0.11)) * 0.28 * terminator * uMainLightBrightness);
  flesh *= occ * mix(s2l(vec3(0.54, 0.46, 0.60)), vec3(1.0), volume);
  flesh *= 1.0 - (0.045 * ankle + 0.03 * inner) * seamMatch;
  float polish = smoothstep(0.955, 0.996, nh) * (0.18 * nail + 0.10 * uRainAmount);
  flesh += key * (s2l(vec3(0.42, 0.28, 0.22)) * (0.20 + 0.02 * seamMatch) * pow(nh, 10.0) * occ + polish) * uMainLightBrightness;

  // Authentic sheer optical-thickness stocking continuation matching lxShadeHosiery 1:1!
  vec3 color = flesh;
  if (uHoseActive > 0.5) {
    float stitch = (fiber.r - 0.42) * 0.55 + (fiber.g - 0.5) * 0.22;
    float motif = 0.0;
    bool isNet = (uHosePatternId > 4.5 && uHosePatternId < 5.5);
    if (uHosePatternId < 0.5) {
      float ankleFade = smoothstep(0.012, 0.078, vRestCoords.y);
      motif = footStarMotif(chart) * ankleFade;
    } else if (uHosePatternId >= 2.5 && uHosePatternId < 5.5) {
      vec2 rep = isNet ? vec2(18.0, 44.0) : vec2(6.0, 14.0);
      motif = texture2D(uHosePattern, chart * rep).r;
    }

    vec3 dye = mix(uHoseDye, uHoseTrim, (isNet ? 0.0 : motif) * 0.92);
    float path = inversesqrt(0.085 + 0.915 * nv * nv);
    float depth = uHoseDensity * (0.81 + 0.85 * uHoseDensity);
    if (uHosePatternId < 0.5) depth *= 1.32;
    depth *= 1.0 + 0.15 * ankle * seamMatch + 0.25 * stitch;
    depth = mix(depth, uHosePatternId < 0.5 ? 1.55 : 2.65, isNet ? 0.0 : motif);
    float alpha = clamp(1.0 - exp2(-depth * path), 0.0, 0.96);
    if (isNet) alpha = mix(0.48 * alpha, motif * (1.0 - exp2(-6.5 * path)), 0.85);

    float pale = smoothstep(0.28, 0.68, min(dye.r, dye.g));
    vec3 yarn = dye * irradiance * occ * mix(0.44, 0.90, volume);
    yarn += pale * s2l(vec3(0.32, 0.36, 0.44)) * 0.18 * (0.4 + 0.6 * nv) * irradiance;
    vec3 tint = uHosePatternId < 0.5 ? s2l(vec3(0.75, 0.68, 0.92)) : mix(s2l(vec3(0.68, 0.78, 0.88)), vec3(1.0), clamp(dye.r * 3.0, 0.0, 1.0));
    float tintFloor = min(tint.r, min(tint.g, tint.b));
    float absorption = 1.0 + (1.0 - alpha) * (1.0 - tintFloor);
    float layerAlpha = clamp(alpha * absorption, 0.0, 1.0);
    vec3 layerYarn = (yarn + flesh * (1.0 - alpha) * (tint - tintFloor)) / max(absorption, 0.001);

    float grazing = pow(1.0 - nv, 2.2) * smoothstep(0.0, 0.27, nv);
    float edge = 4.0 * nv * (1.0 - nv);
    float silk = (0.14 + 0.24 * uHoseGloss) * pow(nh, 10.0) * (0.26 + 0.74 * key) * (0.79 + 0.21 * front)
      + 0.024 * edge * (0.6 + 0.4 * key) + 0.075 * grazing;
    vec3 glint = mix(s2l(vec3(0.86, 0.78, 1.0)), s2l(vec3(1.0, 0.92, 0.88)), day * 0.55) * silk * uHoseGloss * occ * uMainLightBrightness * 0.95;

    color = mix(flesh, layerYarn, layerAlpha) + glint * layerAlpha;
  }

  // FastTonemap matching ToonBody
  float peak = max(color.r, max(color.g, color.b));
  if (peak > 0.88) {
    color *= (0.88 + (peak - 0.88) / (1.0 + (peak - 0.88) * 1.45)) / peak;
  }
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

/**
 * Ported from YaeSandals.Costumes.cs::EmbeddedHose:
 * Union-find over triangle connectivity islands to distinguish embedded stocking/leg
 * islands from true outer shoe leather/straps/soles.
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
      isHose[i] = maxY[r] > 0.10 ? 1 : 0;
    } else if (characterId === 'raiden') {
      isHose[i] = minY[r] > 0.03 && maxY[r] < 0.07 && maxZ[r] - minZ[r] > 0.09 ? 1 : 0;
    }
  }
  return isHose;
}

/**
 * Extract a completely independent, self-contained 3D shoe BufferGeometry from a source mesh's
 * shoe triangles (zero shared vertices with the character body -> ZERO stretching artifacts!).
 */
function buildDetachedShoePart(
  sourceMesh: THREE.SkinnedMesh,
  triIndices: number[],
  toRoot: THREE.Matrix4,
  pivotRoot: THREE.Vector3,
): THREE.Mesh | null {
  if (triIndices.length < 3) return null;
  const srcGeo = sourceMesh.geometry;
  const srcPos = srcGeo.attributes.position as THREE.BufferAttribute;
  const srcNorm = srcGeo.attributes.normal as THREE.BufferAttribute | undefined;
  const srcUv = srcGeo.attributes.uv as THREE.BufferAttribute | undefined;
  const srcColor = srcGeo.attributes.color as THREE.BufferAttribute | undefined;

  const remap = new Map<number, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const newIndices: number[] = [];

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normMat = new THREE.Matrix3().getNormalMatrix(toRoot);

  for (let i = 0; i < triIndices.length; i++) {
    const origIdx = triIndices[i];
    let dst = remap.get(origIdx);
    if (dst === undefined) {
      dst = remap.size;
      remap.set(origIdx, dst);
      v.fromBufferAttribute(srcPos, origIdx).applyMatrix4(toRoot).sub(pivotRoot);
      positions.push(v.x, v.y, v.z);
      if (srcNorm) {
        n.fromBufferAttribute(srcNorm, origIdx).applyMatrix3(normMat).normalize();
        normals.push(n.x, n.y, n.z);
      } else {
        normals.push(0, 1, 0);
      }
      if (srcUv) uvs.push(srcUv.getX(origIdx), srcUv.getY(origIdx));
      else uvs.push(0, 0);
      if (srcColor) {
        colors.push(srcColor.getX(origIdx), srcColor.getY(origIdx), srcColor.getZ(origIdx), srcColor.getW(origIdx));
      } else {
        colors.push(1, 1, 1, 1);
      }
    }
    newIndices.push(dst);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setIndex(newIndices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const srcMat = sourceMesh.material as THREE.ShaderMaterial;
  const baseTex =
    (srcMat?.uniforms?.uBaseMap?.value as THREE.Texture | undefined) ??
    new THREE.DataTexture(new Uint8Array([220, 215, 230, 255]), 1, 1);
  const baseColor =
    (srcMat?.uniforms?.uBaseColor?.value as THREE.Vector4 | undefined)?.clone() ??
    new THREE.Vector4(1, 1, 1, 1);
  const mat = new THREE.ShaderMaterial({
    vertexShader: DETACHED_SHOE_VERT,
    fragmentShader: DETACHED_SHOE_FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      uBaseMap: { value: baseTex },
      uBaseColor: { value: baseColor },
      uLightDir: { value: new THREE.Vector3(0.32, 0.56, 0.76).normalize() },
      uColorTone: { value: 1.0 },
      uMainLightBrightness: { value: 0.96 },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

interface CutRimVertex {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  joints: [number, number, number, number];
  weights: [number, number, number, number];
}

/**
 * Ported 1:1 from YaeSandals.Costumes.cs (L117-143):
 * Keqing's original heel back was painted onto the stocking texture, so when detached we
 * generate the authentic 18-step curved dark leather heel counter + dark insole pad so
 * detached shoes look solid, shapely, and luxury from every angle!
 */
function buildKeqingHeelCounter(
  side: 1 | -1,
  ankleRoot: THREE.Vector3,
  pivotRoot: THREE.Vector3,
  sampleLeatherMat?: THREE.ShaderMaterial,
): THREE.Mesh {
  const steps = 18;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const yawQ = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    THREE.MathUtils.degToRad(side > 0 ? -6 : 6),
  );
  const offset = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let k = 0; k <= steps; k++) {
    const a = ((2 * k) / steps - 1) * 1.92;
    const x = Math.sin(a);
    const z = -Math.cos(a);
    const h = 1 - Math.pow(Math.abs(a) / 1.92, 5);
    for (let row = 0; row < 2; row++) {
      offset.set(
        (0.023 + 0.004 * row) * x,
        0.044 + row * (0.006 + 0.042 * h) - ankleRoot.y,
        -0.008 + 0.011 * row + (0.028 + 0.004 * row) * z,
      );
      offset.applyQuaternion(yawQ).add(ankleRoot).sub(pivotRoot);
      positions.push(offset.x, offset.y, offset.z);
      nrm.set(x, 0.12 * row, z).applyQuaternion(yawQ).normalize();
      normals.push(nrm.x, nrm.y, nrm.z);
      uvs.push(k / steps, row);
    }
    if (k < steps) {
      const n = 2 * k;
      indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const leatherTex = new THREE.DataTexture(new Uint8Array([36, 30, 52, 255]), 1, 1);
  leatherTex.colorSpace = THREE.SRGBColorSpace;
  leatherTex.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    vertexShader: DETACHED_SHOE_VERT,
    fragmentShader: DETACHED_SHOE_FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      uBaseMap: { value: leatherTex },
      uBaseColor: { value: new THREE.Vector4(1, 1, 1, 1) },
      uLightDir: { value: sampleLeatherMat?.uniforms?.uLightDir?.value?.clone() ?? new THREE.Vector3(0.32, 0.56, 0.76).normalize() },
      uColorTone: { value: 1.0 },
      uMainLightBrightness: { value: 0.96 },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = side > 0 ? 'KeqingHeelCounterL' : 'KeqingHeelCounterR';
  mesh.frustumCulled = false;
  return mesh;
}

/** Dark soft-shaded inner insole lining + soft contact shadow disc for every detached shoe */
function buildShoeInsoleAndShadow(
  bbox: THREE.Box3,
  isBoot: boolean,
): { insole: THREE.Mesh; shadow: THREE.Mesh } {
  const size = bbox.getSize(new THREE.Vector3());
  const center = bbox.getCenter(new THREE.Vector3());

  // Inner dark velvety insole pad so shoes aren't hollow shells viewed from above
  const rx = Math.max(0.022, size.x * 0.34);
  const rz = Math.max(0.055, size.z * (isBoot ? 0.32 : 0.38));
  const insoleGeo = new THREE.CircleGeometry(1, 20);
  insoleGeo.rotateX(-Math.PI / 2);
  insoleGeo.scale(rx, 1, rz);
  insoleGeo.translate(center.x, bbox.min.y + Math.min(0.038, size.y * 0.28), center.z - (isBoot ? 0.01 : 0.005));

  const insoleTex = new THREE.DataTexture(new Uint8Array([28, 22, 40, 255]), 1, 1);
  insoleTex.colorSpace = THREE.SRGBColorSpace;
  insoleTex.needsUpdate = true;
  const insoleMat = new THREE.ShaderMaterial({
    vertexShader: DETACHED_SHOE_VERT,
    fragmentShader: DETACHED_SHOE_FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      uBaseMap: { value: insoleTex },
      uBaseColor: { value: new THREE.Vector4(1, 1, 1, 1) },
      uLightDir: { value: new THREE.Vector3(0.32, 0.56, 0.76).normalize() },
      uColorTone: { value: 1.0 },
      uMainLightBrightness: { value: 0.85 },
    },
  });
  const insole = new THREE.Mesh(insoleGeo, insoleMat);
  insole.frustumCulled = false;

  // Soft radial floor contact shadow disc directly under the detached shoe
  const shadowGeo = new THREE.PlaneGeometry(Math.max(0.11, size.x * 1.45), Math.max(0.18, size.z * 1.38));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      void main() {
        vec2 d = (vUv - 0.5) * 2.0;
        float r = length(d);
        float a = smoothstep(1.0, 0.12, r) * 0.42;
        gl_FragColor = vec4(0.06, 0.03, 0.14, a);
      }
    `,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.set(center.x, 0.0012, center.z);
  shadow.renderOrder = 1;
  shadow.frustumCulled = false;
  return { insole, shadow };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function unitySmoothStep(a: number, b: number, t: number): number {
  const u = clamp01(t);
  return a + (b - a) * (u * u * (3 - 2 * u));
}

/**
 * 1:1 Faithful Port of BarefootMesh.cs (Assets/Scripts/Stockings/BarefootMesh.cs):
 *   - 36-sided anatomical cross-sections flowing seamlessly from the EXACT calf cut edge vertices
 *     (reusing original cut vertex coordinates & skin weights -> ZERO gap, ZERO collar flare!)
 *   - Medial/lateral malleolus ankle bone relief, curved heel, medial arch, sloped instep
 *   - Exact 12-landmark arc stitching into the real 688-vertex YaeForefoot mesh
 *   - Correct anatomical mirroring (`lateral = rot * (+X * side)`) so big toes sit medially on BOTH feet!
 */
function buildAuthenticBarefootMesh(
  forefoot: ForefootMeshData,
  rimVertices: CutRimVertex[],
  ankleRootPos: THREE.Vector3,
  sideSign: 1 | -1, // +1 left (+X), -1 right (-X)
  calfBoneIndex: number,
  footBoneIndex: number,
  skeleton: THREE.Skeleton,
  bodyBindMatrix: THREE.Matrix4,
  rootToBodyLocal: THREE.Matrix4,
  floorY: number,
  size: number,
  turnDeg: number,
  material: THREE.ShaderMaterial,
): THREE.SkinnedMesh {
  const Sides = 36;
  const scale = 0.001 * size;

  const positions: number[] = [];
  const details: number[] = [];
  const atlasUVs: number[] = [];
  const restCoords: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  const edgeNormals: { index: number; normal: THREE.Vector3 }[] = [];

  const rot = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    THREE.MathUtils.degToRad(turnDeg * sideSign),
  );
  // X points toward the little toe (outward on both +X left foot and -X right foot!)
  const lateral = new THREE.Vector3(sideSign, 0, 0).applyQuaternion(rot).normalize();
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rot).normalize();
  const up = new THREE.Vector3(0, 1, 0);

  // Measure exact cuff bounds from the real cut edge vertices on the body mesh
  const cuffBox = new THREE.Box3();
  if (rimVertices.length >= 3) {
    for (const rv of rimVertices) cuffBox.expandByPoint(rv.pos);
  } else {
    cuffBox.setFromCenterAndSize(
      new THREE.Vector3(ankleRootPos.x, floorY + 0.14 * size, ankleRootPos.z),
      new THREE.Vector3(0.056, 0.004, 0.062),
    );
  }
  const cuffCenter = cuffBox.getCenter(new THREE.Vector3());

  // BarefootMesh.cs L98: limit ankle offset from cuff center so high-heel rig never kinks shin
  const axis = cuffCenter.clone();
  const targetAxis = new THREE.Vector3(ankleRootPos.x, cuffCenter.y, ankleRootPos.z);
  const diffAxis = targetAxis.sub(axis);
  const maxShift = 4 * scale;
  if (diffAxis.length() > maxShift) diffAxis.setLength(maxShift);
  axis.add(diffAxis);

  let origin = new THREE.Vector3(axis.x, floorY, axis.z);
  const center = origin.clone();

  const addVertex = (
    p: THREE.Vector3,
    j: [number, number, number, number],
    w: [number, number, number, number],
    blush: number,
    occ: number,
    nail = 0,
    ink = 1,
    au = 0,
    av = 0,
    aw = 0,
  ): number => {
    const idx = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    joints.push(j[0], j[1], j[2], j[3]);
    weights.push(w[0], w[1], w[2], w[3]);
    details.push(blush, occ, nail, ink);
    atlasUVs.push(au, av, aw);
    restCoords.push(p.x, p.y, p.z, sideSign);
    return idx;
  };

  const addPoint = (
    x: number,
    y: number,
    z: number,
    blush: number,
    ao: number,
    nail = 0,
    ink = 1,
    au = 0,
    av = 0,
    aw = 0,
  ): number => {
    const p = origin
      .clone()
      .addScaledVector(lateral, x * scale)
      .addScaledVector(up, y * scale)
      .addScaledVector(forward, z * scale);
    // Physiological smooth calf -> ankle -> foot skinning weight transition!
    // Above the real ankle pivot (p.y >= ankleRootPos.y + 0.018), vertices stay 100% on the calf bone
    // matching the Body calf cut rim -> ZERO leg-foot tearing or separation during walking/running!
    let j: [number, number, number, number] = [footBoneIndex, 0, 0, 0];
    let w: [number, number, number, number] = [1, 0, 0, 0];
    if (calfBoneIndex >= 0 && calfBoneIndex !== footBoneIndex) {
      const ankleY = ankleRootPos.y;
      const tFoot = unitySmoothStep(0, 1, (ankleY + 0.020 - p.y) / 0.042);
      if (tFoot <= 0.002) {
        j = [calfBoneIndex, 0, 0, 0];
        w = [1, 0, 0, 0];
      } else if (tFoot >= 0.998) {
        j = [footBoneIndex, 0, 0, 0];
        w = [1, 0, 0, 0];
      } else {
        j = [footBoneIndex, calfBoneIndex, 0, 0];
        w = [tFoot, 1 - tFoot, 0, 0];
      }
    }
    return addVertex(p, j, w, blush, ao, nail, ink, au, av, aw);
  };

  // Three.js RH winding matches BarefootMesh.cs Face(a, side>0 ? b : c, side>0 ? c : b)
  const addFace = (a: number, b: number, c: number) => {
    indices.push(a, sideSign > 0 ? b : c, sideSign > 0 ? c : b);
  };

  const joinRings = (start: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const a = start + i;
      const b = start + ((i + 1) % count);
      addFace(a - count, b - count, a);
      addFace(a, b - count, b);
    }
  };

  const first = 0;
  const section = (
    width: number,
    backY: number,
    backZ: number,
    frontY: number,
    frontZ: number,
    shift = 0,
    arch = 0,
    slope = 0,
    contact = 0,
  ) => {
    const start = positions.length / 3;
    for (let i = 0; i < Sides; i++) {
      const a = (i * 2 * Math.PI) / Sides;
      const x = Math.cos(a);
      const s = Math.sin(a);
      const t = 0.5 + 0.5 * s;
      let y = THREE.MathUtils.lerp(backY, frontY, t) + arch * (1 - x) * (1 - t) * 0.5 - slope * x * t;
      const z = THREE.MathUtils.lerp(backZ, frontZ, t);
      const ankleY = unitySmoothStep(0, 1, 1 - Math.abs(y - (63 - 6 * x)) / 18);
      const relief = 2.1 * ankleY * Math.pow(Math.abs(x), 6);
      const instep = unitySmoothStep(0, 1, 1 - Math.abs(z - 74) / 54);
      y += instep * s * Math.max(0, s) * (1 - x) * 2.4;
      const sole = 1 - unitySmoothStep(0, 1, y / 17);
      const heel = clamp01(-z / 32);
      const blush = 0.075 + 0.47 * sole + 0.26 * heel + 0.29 * ankleY * x * x;
      addPoint(shift + (width + relief) * x, y, z, blush, 1 - 0.19 * sole - 0.09 * contact);
    }
    if (start !== first) joinRings(start, Sides);
  };

  // Transition cleanly from the actual cut calf cross-section into the narrow ankle (19.4mm x 26.8mm)
  const rise = Math.max(115, (cuffCenter.y - floorY) / scale);
  let rimMinX = 1e9;
  let rimMaxX = -1e9;
  let rimMinZ = 1e9;
  let rimMaxZ = -1e9;
  for (const rv of rimVertices) {
    const d = rv.pos.clone().sub(cuffCenter).divideScalar(scale);
    const dx = d.dot(lateral);
    const dz = d.dot(forward);
    if (dx < rimMinX) rimMinX = dx;
    if (dx > rimMaxX) rimMaxX = dx;
    if (dz < rimMinZ) rimMinZ = dz;
    if (dz > rimMaxZ) rimMaxZ = dz;
  }
  const hasRim = rimVertices.length >= 6 && rimMaxX > rimMinX + 4;
  const widthAtCuff = hasRim ? THREE.MathUtils.clamp((rimMaxX - rimMinX) * 0.5, 17.5, 31.0) : 23.0;
  const depthAtCuff = hasRim ? THREE.MathUtils.clamp((rimMaxZ - rimMinZ) * 0.5, 20.0, 34.0) : 27.5;
  const rimCx = hasRim ? (rimMinX + rimMaxX) * 0.5 : 0;
  const rimCz = hasRim ? (rimMinZ + rimMaxZ) * 0.5 : 0;
  const shin = new THREE.Vector3(cuffCenter.x, floorY, cuffCenter.z)
    .addScaledVector(lateral, rimCx * scale)
    .addScaledVector(forward, rimCz * scale);

  // Sort actual cut-rim vertices by azimuth angle once so upper ankle transition rings conform
  // 100% to the REAL calf cross-section silhouette (eliminates the final 1mm ankle step ledge!)
  const angleOfPos = (pos: THREE.Vector3): number => {
    const d = pos.clone().sub(cuffCenter);
    const a = Math.atan2(d.dot(forward) * 0.75, d.dot(lateral));
    return a < 0 ? a + Math.PI * 2 : a;
  };
  const sortedRim = rimVertices
    .map((rv) => {
      const d = rv.pos.clone().sub(cuffCenter).divideScalar(scale);
      return { rv, ang: angleOfPos(rv.pos), lx: d.dot(lateral), lz: d.dot(forward), ly: (rv.pos.y - floorY) / scale };
    })
    .sort((a, b) => a.ang - b.ang);

  const sampleRimProfile = (ang: number): { lx: number; lz: number; ly: number } | null => {
    const n = sortedRim.length;
    if (n < 3) return null;
    let a = ang % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    let hi = 0;
    while (hi < n && sortedRim[hi].ang < a) hi++;
    const prev = sortedRim[(hi - 1 + n) % n];
    const next = sortedRim[hi % n];
    let a0 = prev.ang;
    let a1 = next.ang;
    if (a1 <= a0) a1 += Math.PI * 2;
    let ae = a;
    if (ae < a0) ae += Math.PI * 2;
    const f = THREE.MathUtils.clamp((ae - a0) / Math.max(1e-5, a1 - a0), 0, 1);
    return {
      lx: THREE.MathUtils.lerp(prev.lx, next.lx, f),
      lz: THREE.MathUtils.lerp(prev.lz, next.lz, f),
      ly: THREE.MathUtils.lerp(prev.ly, next.ly, f),
    };
  };

  const neck = Math.min(101, rise - 13);
  const steps = Math.max(4, Math.ceil((rise - neck) / 6.0));
  for (let i = steps; i > 0; i--) {
    const t = i / steps;
    const yBase = THREE.MathUtils.lerp(neck, rise - 3.0, t);
    const blend = t * t * (3 - 2 * t);
    origin = center.clone().lerp(shin, t);
    const w = THREE.MathUtils.lerp(19.4, widthAtCuff, blend);
    const d = THREE.MathUtils.lerp(26.8, depthAtCuff, blend);
    const start = positions.length / 3;
    for (let sIdx = 0; sIdx < Sides; sIdx++) {
      const a = (sIdx * 2 * Math.PI) / Sides;
      const cx = Math.cos(a);
      const sn = Math.sin(a);
      let px = w * cx;
      let pz = d * sn;
      let py = yBase;
      // Blend seamlessly into the REAL irregular calf cut contour as t -> 1 (zero step crease!)
      if (sortedRim.length >= 6) {
        const rimAng = Math.atan2(sn * 0.75, cx);
        const prof = sampleRimProfile(rimAng);
        if (prof) {
          const rimMix = blend * blend;
          const rimX = prof.lx - rimCx;
          const rimZ = prof.lz - rimCz;
          px = THREE.MathUtils.lerp(px, rimX, rimMix);
          pz = THREE.MathUtils.lerp(pz, rimZ, rimMix);
          py = THREE.MathUtils.lerp(py, prof.ly - 2.6 * (1 - t * 0.65), rimMix);
        }
      }
      const ankleY = unitySmoothStep(0, 1, 1 - Math.abs(py - (63 - 6 * cx)) / 18);
      const blush = THREE.MathUtils.lerp(0.075 + 0.29 * ankleY * cx * cx, 0.15, blend);
      addPoint(px, py, pz, blush, 1.0);
    }
    if (start !== first) joinRings(start, Sides);
  }
  origin = center.clone();

  // Exact 19 anatomical foot profiles from BarefootMesh.cs L161-180 (ankle -> heel -> arch -> instep)
  section(19.4, neck, -26.8, neck, 26.8);
  section(19.7, 90, -27, 90, 27.8);
  section(20.5, 80, -28, 80, 31);
  section(21.3, 72, -29, 73, 36);
  section(22.1, 64, -31, 68, 42);
  section(23.0, 56, -34, 64, 49);
  section(23.6, 47, -37, 60, 56);
  section(23.7, 37, -39, 56.5, 63);
  section(23.6, 27, -39, 53, 70);
  section(23.4, 17, -36, 50, 77);
  section(23.0, 8, -30, 47.5, 83);
  section(22.6, 2, -22, 45.5, 87);
  section(22.2, 0, -12, 44, 90);
  section(22.0, 0.3, 1, 43, 92, 0.8, 2, 0.8);
  section(22.4, 1.7, 15, 42, 95, 1.7, 6, 1.3);
  section(23.0, 3, 27, 40.5, 99, 2.3, 11, 2);
  section(24.5, 4, 37, 39, 102, 2.2, 14, 2.4);
  section(26.1, 3.5, 47, 37.5, 105, 1.6, 12, 2.5);
  section(27.8, 2, 56, 36, 108, 1, 7, 2.7);
  const lastRing = positions.length / 3 - Sides;

  // Smooth instep rim edge normals
  const getPos = (idx: number) => new THREE.Vector3(positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]);
  for (let i = 0; i < Sides; i++) {
    const across = getPos(lastRing + ((i + 1) % Sides)).sub(getPos(lastRing + ((i + Sides - 1) % Sides)));
    const along = getPos(lastRing + i).sub(getPos(lastRing + i - Sides));
    edgeNormals.push({ index: lastRing + i, normal: across.cross(along).multiplyScalar(sideSign).normalize() });
  }

  // ── Forefoot (exact port of BarefootMesh.cs::Forefoot L195-248) ──────────
  const ffStart = positions.length / 3;
  for (let i = 0; i < forefoot.vertexCount; i++) {
    const px = forefoot.positions[i * 3] * 0.94;
    const py = forefoot.positions[i * 3 + 1] * 0.94;
    const pz = forefoot.positions[i * 3 + 2] * 0.94 + 6.0;
    const u = forefoot.uvs[i * 2];
    const v = forefoot.uvs[i * 2 + 1];
    let nx = forefoot.normals[i * 3];
    let ny = forefoot.normals[i * 3 + 1];
    let nz = forefoot.normals[i * 3 + 2];

    const sole = 1 - unitySmoothStep(0, 1, py / 15);
    const tip = unitySmoothStep(0, 1, (pz - 114) / 38);
    const crease = tip * Math.abs(nx) * (1 - unitySmoothStep(0, 1, Math.abs(px) / 30));
    const nail = v > 0.1 ? 1 : 0;
    const ink = 1 - 0.85 * tip;

    const id = addPoint(
      px,
      py,
      pz,
      0.10 + 0.4 * sole + 0.32 * tip + 0.17 * crease,
      1 - 0.18 * sole - 0.16 * crease,
      nail,
      ink,
      u,
      v,
      i < 25 ? 0 : 1,
    );

    if (i >= 15 && i !== 20) {
      if (i < 25) {
        const crown = new THREE.Vector3(px / 34, Math.max(0.1, (py - 13) / 15), 0.26).normalize();
        const origN = new THREE.Vector3(nx, ny, nz).lerp(crown, 0.65).normalize();
        nx = origN.x;
        ny = origN.y;
        nz = origN.z;
      }
      const nWorld = new THREE.Vector3()
        .addScaledVector(lateral, nx)
        .addScaledVector(up, ny)
        .addScaledVector(forward, nz)
        .normalize();
      edgeNormals.push({ index: id, normal: nWorld });
    }
  }

  // Verify forefoot triangle winding against authored vertex normals so normals ALWAYS face outward!
  let windingVote = 0;
  for (let i = 0; i < Math.min(forefoot.indices.length, 300); i += 3) {
    const ia = forefoot.indices[i];
    const ib = forefoot.indices[i + 1];
    const ic = forefoot.indices[i + 2];
    const pa = getPos(ffStart + ia);
    const pb = getPos(ffStart + ib);
    const pc = getPos(ffStart + ic);
    const fn = pb.clone().sub(pa).cross(pc.clone().sub(pa));
    if (fn.lengthSq() < 1e-12) continue;
    const wn = new THREE.Vector3()
      .addScaledVector(lateral, forefoot.normals[ia * 3])
      .addScaledVector(up, forefoot.normals[ia * 3 + 1])
      .addScaledVector(forward, forefoot.normals[ia * 3 + 2]);
    windingVote += fn.dot(wn) >= 0 ? 1 : -1;
  }
  const flipFF = windingVote < 0;
  for (let i = 0; i < forefoot.indices.length; i += 3) {
    const a = ffStart + forefoot.indices[i];
    const b = ffStart + forefoot.indices[i + 1];
    const c = ffStart + forefoot.indices[i + 2];
    indices.push(a, flipFF ? c : b, flipFF ? b : c);
  }

  // Close sole under ball + stitch the 12 exact landmarks to the 36-vertex instep rim!
  const pad = addPoint(2, 0.05, 108, 0.52, 0.78);
  const archPt = addPoint(4, 2.5, 73, 0.46, 0.82);
  for (let i = 0; i < 14; i++) addFace(ffStart + i + 1, ffStart + i, pad);
  addFace(pad, ffStart, archPt);
  addFace(ffStart + 14, pad, archPt);
  addFace(ffStart + 19, ffStart + 21, ffStart + 20);

  const rim = [15, 16, 17, 18, 19, 21, 22, 23, 24, 0, archPt - ffStart, 14];
  const arcs = [0, 3, 6, 9, 11, 13, 15, 16, 19, 23, 27, 32, 36];
  for (let k = 0; k < rim.length; k++) {
    const a = ffStart + rim[k];
    const b = ffStart + rim[(k + 1) % rim.length];
    const middle = Math.floor((arcs[k] + arcs[k + 1]) / 2);
    for (let i = arcs[k]; i < arcs[k + 1]; i++) {
      addFace(lastRing + i, lastRing + ((i + 1) % Sides), i < middle ? a : b);
    }
    addFace(a, lastRing + middle, b);
  }

  // ── Cuff Stitch: weld top ankle ring directly onto the REAL cut edge vertices! ──
  if (sortedRim.length >= 3) {
    const cuffStart = positions.length / 3;
    for (const item of sortedRim) {
      // Exact AO=1.0 & authored Body vertex normal at the cut seam -> ZERO visible horizontal seam!
      const id = addVertex(item.rv.pos, item.rv.joints, item.rv.weights, 0.15, 1.0, 0, 0);
      if (item.rv.normal.lengthSq() > 0.25) {
        edgeNormals.push({ index: id, normal: item.rv.normal.clone().normalize() });
      } else {
        const d = item.rv.pos.clone().sub(cuffCenter);
        d.y = 0;
        const n = d.addScaledVector(forward, -0.46 * d.dot(forward));
        if (n.lengthSq() > 1e-10) edgeNormals.push({ index: id, normal: n.normalize() });
      }
    }
    let top = 0;
    let bottom = 0;
    const edgeCnt = sortedRim.length;
    while (top < edgeCnt || bottom < Sides) {
      const a = cuffStart + (top % edgeCnt);
      const b = first + (bottom % Sides);
      const next = ((bottom + 1) * 2 * Math.PI) / Sides;
      const upper = sortedRim[(top + 1) % edgeCnt].ang + (top + 1 === edgeCnt ? 2 * Math.PI : 0);
      if (bottom === Sides || (top < edgeCnt && upper < next)) {
        top++;
        addFace(a, cuffStart + (top % edgeCnt), b);
      } else {
        bottom++;
        addFace(a, first + (bottom % Sides), b);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aDetail', new THREE.Float32BufferAttribute(details, 4));
  geo.setAttribute('aAtlasUV', new THREE.Float32BufferAttribute(atlasUVs, 3));
  geo.setAttribute('aRestCoords', new THREE.Float32BufferAttribute(restCoords, 4));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Apply smooth authored edge normals matching BarefootMesh.cs::Build
  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  for (const en of edgeNormals) {
    normAttr.setXYZ(en.index, en.normal.x, en.normal.y, en.normal.z);
  }
  normAttr.needsUpdate = true;

  // Transform vertices & normals from character-root bind space into exact Body-mesh local space
  // so bodySkeleton.boneInverses & bodyMesh.bindMatrix skin the foot with 0.000mm offset!
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const nMat = new THREE.Matrix3().getNormalMatrix(rootToBodyLocal);
  const tmpV = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(rootToBodyLocal);
    posAttr.setXYZ(i, tmpV.x, tmpV.y, tmpV.z);
    tmpV.fromBufferAttribute(normAttr, i).applyMatrix3(nMat).normalize();
    normAttr.setXYZ(i, tmpV.x, tmpV.y, tmpV.z);
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();

  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = sideSign > 0 ? 'AuthenticBarefootL' : 'AuthenticBarefootR';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.bind(skeleton, bodyBindMatrix);
  return mesh;
}

let cachedForefootL: ForefootMeshData | null = null;
let cachedForefootR: ForefootMeshData | null = null;
let cachedToeAtlas: THREE.Texture | null = null;
let cachedFiberTile: THREE.Texture | null = null;

async function loadForefootAssets(): Promise<{
  left: ForefootMeshData | null;
  right: ForefootMeshData | null;
  atlas: THREE.Texture | null;
  fiber: THREE.Texture | null;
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
      // unit test fallback
    }
  }
  if (!cachedToeAtlas && typeof document !== 'undefined') {
    cachedToeAtlas = new THREE.TextureLoader().load('./assets/tex/YaeToeAtlas.png');
    cachedToeAtlas.colorSpace = THREE.SRGBColorSpace;
  }
  if (!cachedFiberTile && typeof document !== 'undefined') {
    cachedFiberTile = new THREE.TextureLoader().load('./assets/tex/Fiber.png');
    cachedFiberTile.wrapS = THREE.RepeatWrapping;
    cachedFiberTile.wrapT = THREE.RepeatWrapping;
    cachedFiberTile.colorSpace = THREE.NoColorSpace;
  }
  return { left: cachedForefootL, right: cachedForefootR, atlas: cachedToeAtlas, fiber: cachedFiberTile };
}

/**
 * 1:1 True Topology Footwear Separation (ported from Footwear.cs + BarefootMesh.cs + YaeSandals.cs):
 *   1. Removes shoe & old-in-shoe triangles from body/hair index buffers when barefoot (ZERO stretched ribbons!).
 *   2. Extracts two completely independent 3D Shoe objects (filtering `_stocking_coords.w != 0` so YaeMiko sandals have ZERO old toes!)
 *      with Linear HDR Toon shaders & independent world floor bounce physics.
 *   3. Stitches 1:1 BarefootMesh.cs (36-sided anatomical ankle/heel/arch/instep + 688-vertex YaeForefoot)
 *      directly onto the exact cut edge vertices with seamless hosiery shader continuation!
 */
export async function assembleFootwear(
  root: THREE.Object3D,
  characterId: CharacterId,
  uniforms: ShoeTransformUniforms,
  stageScene?: THREE.Scene,
  resetBindPose?: () => void,
  restorePose?: () => void,
): Promise<AssembledFootwear> {
  const meta = characterMeta(characterId);
  const { cut, floor, size, turn } = meta.footwear;
  const { left: ffL, right: ffR, atlas, fiber } = await loadForefootAssets();

  // CRITICAL: always sample Body cut-rim, bone poses, and bind matrices in clean BIND POSE
  // so AuthenticBarefootL/R vertices match skeleton.boneInverses with 0.000mm drift!
  resetBindPose?.();
  root.updateMatrixWorld(true);
  let shoeVertexCount = 0;
  let embeddedHoseCount = 0;
  let bodySkeleton: THREE.Skeleton | null = null;
  let primaryBodyMesh: THREE.SkinnedMesh | null = null;
  let footBoneIdxL = -1;
  let footBoneIdxR = -1;
  let calfBoneIdxL = -1;
  let calfBoneIdxR = -1;
  let footBoneObjL: THREE.Object3D | null = null;
  let footBoneObjR: THREE.Object3D | null = null;

  const anklePosL = new THREE.Vector3(0.08, floor + 0.06, 0);
  const anklePosR = new THREE.Vector3(-0.08, floor + 0.06, 0);

  const rootInv = root.matrixWorld.clone().invert();
  const v = new THREE.Vector3();

  // First pass: locate authoritative skeleton, calf bones, & foot bones (normalized +X left, -X right)
  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !/^body/i.test(mesh.name) || bodySkeleton) return;
    bodySkeleton = mesh.skeleton;
    primaryBodyMesh = mesh;
    const bones = mesh.skeleton.bones;
    const footCands: { idx: number; bone: THREE.Object3D; pos: THREE.Vector3 }[] = [];
    const calfCands: { idx: number; bone: THREE.Object3D; pos: THREE.Vector3 }[] = [];
    for (let bi = 0; bi < bones.length; bi++) {
      const bn = bones[bi].name;
      if (/^(Foot[LR]|Bip001[\s_]*[LR][\s_]*Foot)$/i.test(bn)) {
        footCands.push({
          idx: bi,
          bone: bones[bi],
          pos: bones[bi].getWorldPosition(new THREE.Vector3()).applyMatrix4(rootInv),
        });
      } else if (/^(Knee[LR]|Calf[LR]|Bip001[\s_]*[LR][\s_]*Calf)$/i.test(bn)) {
        calfCands.push({
          idx: bi,
          bone: bones[bi],
          pos: bones[bi].getWorldPosition(new THREE.Vector3()).applyMatrix4(rootInv),
        });
      }
    }
    footCands.sort((a, b) => b.pos.x - a.pos.x); // +X first (left)
    calfCands.sort((a, b) => b.pos.x - a.pos.x);
    if (footCands[0]) {
      footBoneIdxL = footCands[0].idx;
      footBoneObjL = footCands[0].bone;
      anklePosL.copy(footCands[0].pos);
    }
    if (footCands[1]) {
      footBoneIdxR = footCands[1].idx;
      footBoneObjR = footCands[1].bone;
      anklePosR.copy(footCands[1].pos);
    }
    if (calfCands[0]) calfBoneIdxL = calfCands[0].idx;
    if (calfCands[1]) calfBoneIdxR = calfCands[1].idx;
  });

  const splits: MeshIndexSplit[] = [];
  const shoePartsL: { mesh: THREE.SkinnedMesh; tris: number[]; toRoot: THREE.Matrix4 }[] = [];
  const shoePartsR: { mesh: THREE.SkinnedMesh; tris: number[]; toRoot: THREE.Matrix4 }[] = [];
  const shoeCenterSumL = new THREE.Vector3();
  const shoeCenterSumR = new THREE.Vector3();
  let shoeCenterCntL = 0;
  let shoeCenterCntR = 0;
  let shoeMinYL = 1e9;
  let shoeMinYR = 1e9;

  // Real cut-edge vertices on Body mesh for exact 1:1 BarefootMesh.cs::Cuff welding!
  const cutRimL: CutRimVertex[] = [];
  const cutRimR: CutRimVertex[] = [];
  const seenRim = new Set<number>();

  const isBootActor = characterId === 'huangquan' || characterId === 'jinliu';
  const cutHeight = isBootActor ? cut : Math.max(cut, floor + 0.085);

  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.geometry.index) return;
    if (/_outline$/i.test(mesh.name)) return;
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const idx = geo.index!;
    const skinIndex = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const skinWeight = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
    const stockingCoords = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
    if (!pos || !skinIndex || !skinWeight) return;

    const isHairMesh = /hair/i.test(mesh.name);
    const isBodyMesh = /^body/i.test(mesh.name);
    if (!isBodyMesh && !(isHairMesh && characterId === 'keqing')) return;

    const bones = mesh.skeleton.bones;
    const isFootOrCalfBone = bones.map((b) =>
      /^(foot|toe|knee|calf|bip001[\s_]*[lr][\s_]*(foot|toe|calf))/i.test(b.name),
    );
    const isStrictFootBone = bones.map((b) => /^(foot|toe|bip001[\s_]*[lr][\s_]*(foot|toe))/i.test(b.name));

    const embeddedHose = isBodyMesh ? classifyEmbeddedHoseIslands(pos, idx, characterId) : null;
    const toRoot = rootInv.clone().multiply(mesh.matrixWorld);
    const normToRoot = new THREE.Matrix3().getNormalMatrix(toRoot);
    const srcNormAttr = geo.attributes.normal as THREE.BufferAttribute | undefined;

    const vIsShoe = new Uint8Array(pos.count);
    const vRemoveBare = new Uint8Array(pos.count);
    const vRootX = new Float32Array(pos.count);
    const vRootY = new Float32Array(pos.count);
    const vRootZ = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      vRootX[i] = v.x;
      vRootY[i] = v.y;
      vRootZ[i] = v.z;

      let strictFootW = 0;
      let lowerLegW = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k);
        if (w <= 0) continue;
        const bi = skinIndex.getComponent(i, k);
        if (isStrictFootBone[bi]) strictFootW += w;
        if (isFootOrCalfBone[bi]) lowerLegW += w;
      }

      if (isHairMesh && characterId === 'keqing') {
        if (strictFootW > 0.5 && v.y < cutHeight + 0.08) {
          vIsShoe[i] = 1;
          vRemoveBare[i] = 1;
        }
      } else if (isBodyMesh) {
        const isLegSkinChart = stockingCoords ? Math.abs(stockingCoords.getW(i)) > 0.5 : false;
        const isIslandHose = embeddedHose ? embeddedHose[i] === 1 : false;
        if (isIslandHose || (isLegSkinChart && v.y < cutHeight)) {
          embeddedHoseCount++;
        }

        if (v.y < cutHeight && lowerLegW > 0.35) {
          vRemoveBare[i] = 1;
          // YaeSandals.cs L248 & YaeSandals.Costumes.cs L104-105:
          // - On Keqing (`trim != null`), outer pump body shares `_stocking_coords` with foot so
          //   `EmbeddedHose` connectivity islands separate the outer pump from the inner stocking!
          // - On YaeMiko / Raiden / Furina, `_stocking_coords.w != 0` cleanly excludes old bare toes inside sandals!
          const isOuterShoe = characterId === 'keqing' ? !isIslandHose : !isLegSkinChart && !isIslandHose;
          if (isOuterShoe && (strictFootW > 0.35 || (isBootActor && v.y < cut))) {
            vIsShoe[i] = 1;
          }
        }
      }
      if (vIsShoe[i]) shoeVertexCount++;
    }

    const wornArr: number[] = [];
    const bareArr: number[] = [];
    const bareLArr: number[] = [];
    const bareRArr: number[] = [];
    const trisL: number[] = [];
    const trisR: number[] = [];

    const recordRim = (vi: number) => {
      if (!isBodyMesh || seenRim.has(vi)) return;
      // Only weld actual leg/calf skin ring vertices (ignore trailing cloak/skirt vertices!)
      const isLegChart = stockingCoords ? Math.abs(stockingCoords.getW(vi)) > 0.5 : true;
      if (!isBootActor && !isLegChart) return;
      const side = vRootX[vi] >= 0 ? 1 : -1;
      const ank = side > 0 ? anklePosL : anklePosR;
      const horizDist = Math.hypot(vRootX[vi] - ank.x, vRootZ[vi] - ank.z);
      if (horizDist > 0.068 || Math.abs(vRootY[vi] - cutHeight) > 0.05) return;
      seenRim.add(vi);
      const vNorm = new THREE.Vector3(0, 0, 1);
      if (srcNormAttr) {
        vNorm.fromBufferAttribute(srcNormAttr, vi).applyMatrix3(normToRoot).normalize();
      }
      const entry: CutRimVertex = {
        pos: new THREE.Vector3(vRootX[vi], vRootY[vi], vRootZ[vi]),
        normal: vNorm,
        joints: [
          skinIndex.getX(vi),
          skinIndex.getY(vi),
          skinIndex.getZ(vi),
          skinIndex.getW(vi),
        ],
        weights: [
          skinWeight.getX(vi),
          skinWeight.getY(vi),
          skinWeight.getZ(vi),
          skinWeight.getW(vi),
        ],
      };
      if (side > 0) cutRimL.push(entry);
      else cutRimR.push(entry);
    };

    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t);
      const b = idx.getX(t + 1);
      const c = idx.getX(t + 2);
      wornArr.push(a, b, c);

      const remA = vRemoveBare[a] === 1;
      const remB = vRemoveBare[b] === 1;
      const remC = vRemoveBare[c] === 1;
      const remAny = remA || remB || remC;
      const triSide = vRootX[a] + vRootX[b] + vRootX[c] >= 0 ? 1 : -1;

      if (!remAny) {
        bareArr.push(a, b, c);
        bareLArr.push(a, b, c);
        bareRArr.push(a, b, c);
      } else {
        if (triSide > 0) bareRArr.push(a, b, c);
        else bareLArr.push(a, b, c);
        // Capture exact surviving boundary vertices along the calf cut (Footwear.cs L169-171)
        if (!remA) recordRim(a);
        if (!remB) recordRim(b);
        if (!remC) recordRim(c);
      }

      if (vIsShoe[a] && vIsShoe[b] && vIsShoe[c]) {
        if (triSide > 0) {
          trisL.push(a, b, c);
          for (const vi of [a, b, c]) {
            shoeCenterSumL.x += vRootX[vi];
            shoeCenterSumL.y += vRootY[vi];
            shoeCenterSumL.z += vRootZ[vi];
            shoeCenterCntL++;
            if (vRootY[vi] < shoeMinYL) shoeMinYL = vRootY[vi];
          }
        } else {
          trisR.push(a, b, c);
          for (const vi of [a, b, c]) {
            shoeCenterSumR.x += vRootX[vi];
            shoeCenterSumR.y += vRootY[vi];
            shoeCenterSumR.z += vRootZ[vi];
            shoeCenterCntR++;
            if (vRootY[vi] < shoeMinYR) shoeMinYR = vRootY[vi];
          }
        }
      }
    }

    // Populate authoritative _footwear mask (y=1 on outer shoe vertices!) so ShadeHosiery
    // NEVER paints stockings over Keqing's worn black-and-white pumps when shoes are worn back!
    const fwAttr = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      if (vIsShoe[i]) {
        fwAttr[i * 2] = vRootX[i] >= 0 ? 1 : -1;
        fwAttr[i * 2 + 1] = 1.0;
      }
    }
    geo.setAttribute('_footwear', new THREE.BufferAttribute(fwAttr, 2));

    if (bareArr.length < wornArr.length) {
      const makeAttr = (arr: number[]) =>
        new THREE.BufferAttribute(pos.count > 65535 ? new Uint32Array(arr) : new Uint16Array(arr), 1);
      splits.push({
        mesh,
        wornIndex: makeAttr(wornArr),
        bareIndex: makeAttr(bareArr),
        bareIndexLOnly: makeAttr(bareLArr),
        bareIndexROnly: makeAttr(bareRArr),
      });
    }
    if (trisL.length >= 3) shoePartsL.push({ mesh, tris: trisL, toRoot });
    if (trisR.length >= 3) shoePartsR.push({ mesh, tris: trisR, toRoot });
  });

  const shoePivotL =
    shoeCenterCntL > 0
      ? shoeCenterSumL.divideScalar(shoeCenterCntL)
      : new THREE.Vector3(anklePosL.x, floor * 0.5, anklePosL.z + 0.03);
  const shoePivotR =
    shoeCenterCntR > 0
      ? shoeCenterSumR.divideScalar(shoeCenterCntR)
      : new THREE.Vector3(anklePosR.x, floor * 0.5, anklePosR.z + 0.03);
  if (shoeMinYL < 1e8) shoePivotL.y = shoeMinYL;
  if (shoeMinYR < 1e8) shoePivotR.y = shoeMinYR;

  uniforms.uShoeBindL.value.copy(shoePivotL);
  uniforms.uShoeBindR.value.copy(shoePivotR);
  uniforms.uShoeRestL.value.set(anklePosL.x + 0.22, 0.002, anklePosL.z + 0.08);
  uniforms.uShoeRestR.value.set(anklePosR.x - 0.22, 0.002, anklePosR.z + 0.08);

  const parentContainer = stageScene ?? root.parent ?? root;
  const buildShoeRig = (
    side: 1 | -1,
    parts: { mesh: THREE.SkinnedMesh; tris: number[]; toRoot: THREE.Matrix4 }[],
    pivot: THREE.Vector3,
    anklePos: THREE.Vector3,
    footBone: THREE.Object3D | null,
  ): DetachedShoeRig => {
    const group = new THREE.Group();
    group.name = side > 0 ? 'DetachedShoeL' : 'DetachedShoeR';
    group.visible = false;
    const meshParts: THREE.Mesh[] = [];
    const shoeBox = new THREE.Box3();
    for (const p of parts) {
      const m = buildDetachedShoePart(p.mesh, p.tris, p.toRoot, pivot);
      if (m) {
        group.add(m);
        meshParts.push(m);
        if (m.geometry.boundingBox) shoeBox.union(m.geometry.boundingBox);
      }
    }
    // Ported 1:1 from YaeSandals.Costumes.cs L117-143: solid curved leather heel counter on Keqing!
    if (characterId === 'keqing' && meshParts.length > 0) {
      const counter = buildKeqingHeelCounter(
        side,
        anklePos,
        pivot,
        meshParts[0].material as THREE.ShaderMaterial,
      );
      group.add(counter);
      meshParts.push(counter);
    }
    if (shoeBox.isEmpty()) {
      shoeBox.setFromCenterAndSize(new THREE.Vector3(0, 0.04, 0), new THREE.Vector3(0.08, 0.08, 0.18));
    }
    // Add dark inner insole lining + soft grounded contact shadow disc!
    const { insole, shadow } = buildShoeInsoleAndShadow(shoeBox, isBootActor);
    group.add(insole);
    meshParts.push(insole);
    group.add(shadow);

    parentContainer.add(group);
    const targetRest = new THREE.Vector3(side * 0.215, 0.002, side > 0 ? 0.115 : 0.085);
    const targetYaw = side > 0 ? 0.26 : -0.22;
    return {
      side,
      group,
      meshParts,
      shadowDisc: shadow,
      footBone,
      bindCenterRoot: pivot.clone(),
      detached: false,
      pos: targetRest.clone(),
      targetRestPos: targetRest,
      vel: new THREE.Vector3(),
      rotY: targetYaw,
      targetRotY: targetYaw,
      angVelY: 0,
      tiltX: 0,
      restFloorY: 0.002,
    };
  };

  const shoeL = buildShoeRig(1, shoePartsL, shoePivotL, anklePosL, footBoneObjL);
  const shoeR = buildShoeRig(-1, shoePartsR, shoePivotR, anklePosR, footBoneObjR);

  const WHITE_1X1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  WHITE_1X1.needsUpdate = true;
  const NEUTRAL_FIBER = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  NEUTRAL_FIBER.needsUpdate = true;

  const makeBareMat = () =>
    new THREE.ShaderMaterial({
      vertexShader: BAREFOOT_VERT,
      fragmentShader: BAREFOOT_FRAG,
      uniforms: {
        uToeAtlas: { value: atlas ?? new THREE.DataTexture(new Uint8Array([245, 215, 198, 255]), 1, 1) },
        uHosePattern: { value: WHITE_1X1 },
        uFiberTile: { value: fiber ?? NEUTRAL_FIBER },
        uLightDir: { value: new THREE.Vector3(0.4, 0.7, 0.6).normalize() },
        uColorTone: { value: 1.0 },
        uMainLightBrightness: { value: 0.96 },
        uRainAmount: { value: 0.0 },
        uHoseActive: { value: 1.0 },
        uHosePatternId: { value: 0.0 },
        uHoseDye: { value: new THREE.Color().setRGB(0.16, 0.11, 0.24, THREE.SRGBColorSpace) },
        uHoseTrim: { value: new THREE.Color().setRGB(0.88, 0.72, 0.92, THREE.SRGBColorSpace) },
        uHoseDensity: { value: 0.64 },
        uHoseGloss: { value: 0.56 },
      },
      side: THREE.DoubleSide,
    });
  const bareMatL = makeBareMat();
  const bareMatR = makeBareMat();

  let footMeshL: THREE.SkinnedMesh | null = null;
  let footMeshR: THREE.SkinnedMesh | null = null;

  if (bodySkeleton && primaryBodyMesh) {
    const pBody = primaryBodyMesh as THREE.SkinnedMesh;
    const footParent = pBody.parent ?? root;
    const rootToBodyLocal = pBody.matrixWorld.clone().invert().multiply(root.matrixWorld);
    if (ffL && footBoneIdxL >= 0) {
      footMeshL = buildAuthenticBarefootMesh(
        ffL,
        cutRimL,
        anklePosL,
        1,
        calfBoneIdxL,
        footBoneIdxL,
        bodySkeleton,
        pBody.bindMatrix,
        rootToBodyLocal,
        floor,
        size,
        turn,
        bareMatL,
      );
      footParent.add(footMeshL);
    }
    if (ffR && footBoneIdxR >= 0) {
      footMeshR = buildAuthenticBarefootMesh(
        ffR,
        cutRimR,
        anklePosR,
        -1,
        calfBoneIdxR,
        footBoneIdxR,
        bodySkeleton,
        pBody.bindMatrix,
        rootToBodyLocal,
        floor,
        size,
        turn,
        bareMatR,
      );
      footParent.add(footMeshR);
    }
  }

  restorePose?.();
  root.updateMatrixWorld(true);

  let bareLeft = false;
  let bareRight = false;
  let progressL = 0;
  let progressR = 0;

  const syncGeometryIndices = () => {
    for (const sp of splits) {
      if (bareLeft && bareRight) sp.mesh.geometry.setIndex(sp.bareIndex);
      else if (bareLeft) sp.mesh.geometry.setIndex(sp.bareIndexLOnly);
      else if (bareRight) sp.mesh.geometry.setIndex(sp.bareIndexROnly);
      else sp.mesh.geometry.setIndex(sp.wornIndex);
    }
    if (footMeshL) footMeshL.visible = bareLeft;
    if (footMeshR) footMeshR.visible = bareRight;
  };

  const detachShoeToFloor = (sr: DetachedShoeRig) => {
    sr.detached = true;
    sr.group.visible = true;
    const footW = sr.bindCenterRoot.clone();
    if (sr.footBone) {
      sr.footBone.getWorldPosition(footW);
    } else {
      root.localToWorld(footW);
    }
    // Always launch cleanly outward from the LIVE foot position so detached shoes NEVER overlap the bare foot!
    sr.pos.set(
      footW.x + sr.side * 0.04,
      Math.max(0.045, footW.y - 0.015),
      footW.z + 0.03,
    );
    const rootW = root.getWorldPosition(new THREE.Vector3());
    const minOutX = isBootActor ? 0.25 : 0.21;
    const targetX =
      sr.side > 0
        ? Math.max(rootW.x + minOutX, footW.x + 0.175)
        : Math.min(rootW.x - minOutX, footW.x - 0.175);
    sr.targetRestPos.set(
      targetX,
      sr.restFloorY,
      Math.max(rootW.z + 0.07, footW.z + (sr.side > 0 ? 0.10 : 0.075)),
    );
    sr.targetRotY = sr.side > 0 ? 0.26 : -0.22;
    const flightT = 0.28;
    sr.vel.set(
      ((sr.targetRestPos.x - sr.pos.x) / flightT) * 0.78,
      0.32,
      ((sr.targetRestPos.z - sr.pos.z) / flightT) * 0.78,
    );
    sr.rotY = sr.side * 0.08;
    sr.angVelY = (sr.targetRotY - sr.rotY) * 2.6;
    sr.tiltX = -0.14;
    sr.group.position.copy(sr.pos);
    sr.group.rotation.set(sr.tiltX, sr.rotY, 0);
  };

  const wearShoeBack = (sr: DetachedShoeRig) => {
    sr.detached = false;
    sr.group.visible = false;
  };

  const _footAvoid = new THREE.Vector3();
  const stepShoePhysics = (sr: DetachedShoeRig, dt: number) => {
    if (!sr.detached) return;
    const h = Math.min(0.04, dt);
    sr.vel.y -= 7.2 * h;
    sr.pos.addScaledVector(sr.vel, h);
    sr.rotY += sr.angVelY * h;
    if (sr.pos.y <= sr.restFloorY) {
      sr.pos.y = sr.restFloorY;
      if (sr.vel.y < -0.22) {
        sr.vel.y = -sr.vel.y * 0.16;
      } else {
        sr.vel.y = 0;
      }
      // Keep detached shoes clear of BOTH bare feet dynamically (zero boot/foot overlap in any stance!)
      for (const fb of [footBoneObjL, footBoneObjR]) {
        if (!fb) continue;
        fb.getWorldPosition(_footAvoid);
        const dx = sr.pos.x - _footAvoid.x;
        const dz = sr.pos.z - _footAvoid.z;
        const dist = Math.hypot(dx, dz);
        const minClear = 0.175;
        if (dist < minClear) {
          const push = (minClear - dist) * Math.min(1, h * 14);
          sr.pos.x += sr.side * push;
          sr.targetRestPos.x = sr.side > 0
            ? Math.max(sr.targetRestPos.x, _footAvoid.x + minClear)
            : Math.min(sr.targetRestPos.x, _footAvoid.x - minClear);
        }
      }
      const glide = 1 - Math.exp(-6.5 * h);
      sr.pos.x = THREE.MathUtils.lerp(sr.pos.x, sr.targetRestPos.x, glide * 0.28);
      sr.pos.z = THREE.MathUtils.lerp(sr.pos.z, sr.targetRestPos.z, glide * 0.28);
      sr.vel.x *= Math.exp(-10.5 * h);
      sr.vel.z *= Math.exp(-10.5 * h);
      sr.angVelY *= Math.exp(-9.0 * h);
      sr.rotY = THREE.MathUtils.lerp(sr.rotY, sr.targetRotY, glide * 0.22);
      sr.tiltX *= Math.exp(-14.0 * h);
    } else {
      sr.tiltX = THREE.MathUtils.lerp(sr.tiltX, 0, Math.min(1, 6 * h));
    }
    sr.group.position.copy(sr.pos);
    sr.group.rotation.set(sr.tiltX, sr.rotY, 0);
    sr.shadowDisc.visible = sr.pos.y < 0.08;
  };

  const state: AssembledFootwear = {
    barefoot: false,
    bareLeft: false,
    bareRight: false,
    barefootMeshes: [footMeshL, footMeshR],
    detachedShoeGroups: [shoeL.group, shoeR.group],
    shoeVertexCount,
    embeddedHoseCount,
    progressL: 0,
    progressR: 0,
    targetBare: false,
    heelDrop: 0,
    setBare(bare: boolean) {
      state.setShoeBare(1, bare);
      state.setShoeBare(-1, bare);
    },
    setShoeBare(side: -1 | 1, bare: boolean) {
      if (side > 0) {
        if (bareLeft !== bare) {
          bareLeft = bare;
          if (bare) detachShoeToFloor(shoeL);
          else wearShoeBack(shoeL);
        }
      } else {
        if (bareRight !== bare) {
          bareRight = bare;
          if (bare) detachShoeToFloor(shoeR);
          else wearShoeBack(shoeR);
        }
      }
      state.bareLeft = bareLeft;
      state.bareRight = bareRight;
      state.targetBare = bareLeft || bareRight;
      state.barefoot = bareLeft && bareRight;
      syncGeometryIndices();
    },
    pickDetachedShoe(raycaster: THREE.Raycaster): -1 | 0 | 1 {
      const candidates: { side: -1 | 1; dist: number }[] = [];
      for (const sr of [shoeL, shoeR]) {
        if (!sr.detached || !sr.group.visible) continue;
        const hits = raycaster.intersectObjects(sr.meshParts, false);
        if (hits.length > 0) candidates.push({ side: sr.side, dist: hits[0].distance });
      }
      if (!candidates.length) return 0;
      candidates.sort((a, b) => a.dist - b.dist);
      return candidates[0].side;
    },
    tick(dt: number) {
      const rate = 2.4;
      progressL = bareLeft ? Math.min(1, progressL + rate * dt) : Math.max(0, progressL - rate * dt);
      progressR = bareRight ? Math.min(1, progressR + rate * dt) : Math.max(0, progressR - rate * dt);
      state.progressL = progressL;
      state.progressR = progressR;
      state.barefoot = bareLeft && bareRight;
      state.heelDrop = floor * Math.min(progressL, progressR) * 0.72;

      uniforms.uShoeProgressL.value = progressL;
      uniforms.uShoeProgressR.value = progressR;

      stepShoePhysics(shoeL, dt);
      stepShoePhysics(shoeR, dt);
    },
    setFootSkinTint(hoseActive: boolean, dye: THREE.Color, density: number) {
      state.setFootHosePerSide(hoseActive, hoseActive, dye, density);
    },
    setFootHosePerSide(leftActive, rightActive, dye, density, style, patternTex) {
      const trimCol = style
        ? new THREE.Color().setRGB(...style.trim, THREE.SRGBColorSpace)
        : bareMatL.uniforms.uHoseTrim.value;
      const patId = style ? style.pattern : bareMatL.uniforms.uHosePatternId.value;
      const gloss = style ? style.gloss : bareMatL.uniforms.uHoseGloss.value;

      const applySide = (bm: THREE.ShaderMaterial, active: boolean) => {
        bm.uniforms.uHoseActive.value = active ? 1.0 : 0.0;
        bm.uniforms.uHoseDye.value.copy(dye);
        bm.uniforms.uHoseTrim.value.copy(trimCol);
        bm.uniforms.uHoseDensity.value = density;
        bm.uniforms.uHosePatternId.value = patId;
        bm.uniforms.uHoseGloss.value = gloss;
        if (patternTex) bm.uniforms.uHosePattern.value = patternTex;
      };
      applySide(bareMatL, leftActive);
      applySide(bareMatR, rightActive);
    },
    setLightUniforms(lightDir, colorTone, brightness, rainAmount) {
      for (const bm of [bareMatL, bareMatR]) {
        bm.uniforms.uLightDir.value.copy(lightDir);
        bm.uniforms.uColorTone.value = colorTone;
        bm.uniforms.uMainLightBrightness.value = brightness;
        bm.uniforms.uRainAmount.value = rainAmount;
      }
      for (const sr of [shoeL, shoeR]) {
        for (const m of sr.meshParts) {
          const sm = m.material as THREE.ShaderMaterial;
          if (sm?.uniforms?.uLightDir) {
            sm.uniforms.uLightDir.value.copy(lightDir);
            sm.uniforms.uColorTone.value = colorTone;
            sm.uniforms.uMainLightBrightness.value = brightness;
          }
        }
      }
    },
    dispose() {
      for (const sp of splits) sp.mesh.geometry.setIndex(sp.wornIndex);
      if (footMeshL) {
        footMeshL.geometry.dispose();
        footMeshL.removeFromParent();
      }
      if (footMeshR) {
        footMeshR.geometry.dispose();
        footMeshR.removeFromParent();
      }
      for (const sr of [shoeL, shoeR]) {
        for (const m of sr.meshParts) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
        sr.shadowDisc.geometry.dispose();
        (sr.shadowDisc.material as THREE.Material).dispose();
        sr.group.removeFromParent();
      }
      bareMatL.dispose();
      bareMatR.dispose();
      WHITE_1X1.dispose();
      NEUTRAL_FIBER.dispose();
    },
  };

  return state;
}
