// True GPU Particle-State Avatar Loader & Surface-to-Surface Morph Engine
// Replaces static loading spinners with a living 3D particle state:
//   1. SCATTER       : Samples the outgoing model's real posed vertices + colors into 20k glowing particles
//   2. LOADING       : Keeps the 20k particles alive as a breathing curl-noise / double-helix nebula synced to load %
//   3. COALESCE      : Flies every particle along a vortex path directly onto the loaded target model's surface
//   4. SOLIDIFY      : Crossfades from converged particle shell into the shaded target mesh
// Also includes Dynamic Floor Contact Imprint (ported from foot-study studio.js contactMap).
import * as THREE from 'three';

export type ParticleMorphPhase = 'idle' | 'scatter' | 'loading' | 'coalesce';

export interface SampledSurfaceCloud {
  positions: Float32Array;
  colors: Float32Array;
  count: number;
  height: number;
}

const prebakedCloudCache = new Map<string, Promise<SampledSurfaceCloud | null>>();
const prebakedCloudSync = new Map<string, SampledSurfaceCloud>();

/** Synchronous hit check so switching characters starts on the pre-baked silhouette on frame 0. */
export function getCachedParticleCloud(
  id: string,
  url: string,
  targetCount = PARTICLE_COUNT,
): SampledSurfaceCloud | null {
  return prebakedCloudSync.get(JSON.stringify([id, url, targetCount])) ?? null;
}

// Share both the in-flight fetch and the decoded cloud between previews.
export function loadPrebakedParticleCloud(
  id: string,
  url: string,
  targetCount = PARTICLE_COUNT,
): Promise<SampledSurfaceCloud | null> {
  const key = JSON.stringify([id, url, targetCount]);
  const cached = prebakedCloudCache.get(key);
  if (cached) return cached;
  // Cache misses (missing optional .pcloud) too, so every later switch doesn't refetch a 404.
  const pending = fetchCloud(url, targetCount).then((cloud) => {
    if (cloud) prebakedCloudSync.set(key, cloud);
    return cloud;
  });
  prebakedCloudCache.set(key, pending);
  return pending;
}

/** Drop failed/404 cloud cache entries after cloud sync downloads new `.pcloud` files. */
export function clearFailedParticleCloudCache(): void {
  for (const [key, promise] of prebakedCloudCache.entries()) {
    if (!prebakedCloudSync.has(key)) {
      void promise.then((res) => {
        if (!res && prebakedCloudCache.get(key) === promise) {
          prebakedCloudCache.delete(key);
        }
      });
    }
  }
}

/** Quietly preload all lightweight (~88 KB) character particle clouds so switches never flash a fallback. */
export function prewarmParticleClouds(
  entries: ReadonlyArray<{ id: string; url: string }>,
  targetCount = PARTICLE_COUNT,
): void {
  for (const { id, url } of entries) {
    void loadPrebakedParticleCloud(id, url, targetCount);
  }
}

async function fetchCloud(url: string, targetCount: number): Promise<SampledSurfaceCloud | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength < 16) return null;
    const dv = new DataView(ab);
    const magic =
      String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'LXPC') return null;

    const srcCount = dv.getUint32(4, true);
    const height = dv.getFloat32(8, true);
    const quant = dv.getFloat32(12, true);
    if (!srcCount || 16 + srcCount * 9 > ab.byteLength ||
        !Number.isFinite(height) || height <= 0 || !Number.isFinite(quant) || quant <= 0) return null;
    const invQ = 1 / quant;

    const positions = new Float32Array(targetCount * 3);
    const colors = new Float32Array(targetCount * 3);
    const bytes = new Uint8Array(ab);

    for (let i = 0; i < targetCount; i++) {
      const si = i % srcCount;
      const off = 16 + si * 9;
      const isEcho = i >= srcCount;
      const j = isEcho ? 0.0055 : 0;
      const px = dv.getInt16(off, true) * invQ + (isEcho ? (Math.random() - 0.5) * j : 0);
      const py = dv.getInt16(off + 2, true) * invQ + (isEcho ? (Math.random() - 0.5) * j : 0);
      const pz = dv.getInt16(off + 4, true) * invQ + (isEcho ? (Math.random() - 0.5) * j : 0);
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;

      const bright = isEcho ? 1.08 : 1.0;
      colors[i * 3] = Math.min(1, (bytes[off + 6] / 255) * bright);
      colors[i * 3 + 1] = Math.min(1, (bytes[off + 7] / 255) * bright);
      colors[i * 3 + 2] = Math.min(1, (bytes[off + 8] / 255) * bright);
    }

    return { positions, colors, count: targetCount, height };
  } catch {
    return null;
  }
}

const PARTICLE_COUNT = 20000;

const _vPos = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vAB = new THREE.Vector3();
const _vAC = new THREE.Vector3();
const _vCross = new THREE.Vector3();
const _cTmp = new THREE.Color();
const _m4a = new THREE.Matrix4();
const _m4b = new THREE.Matrix4();
const _m4c = new THREE.Matrix4();
const _p0 = new Float32Array(3);
const _p1 = new Float32Array(3);
const _p2 = new Float32Array(3);

type VertexSampler = (vi: number, out: Float32Array) => void;

interface MeshSampleBucket {
  mesh: THREE.Mesh;
  skinned: THREE.SkinnedMesh | null;
  stride: number;
  cdf: Float32Array;
  totalArea: number;
  tint: THREE.Color;
  worldMatrix: THREE.Matrix4;
  /** 12-float row-major 3x4 world affine (fast static path). */
  affine: Float32Array | null;
  /** Present when vertices can be read straight from typed arrays (fast skinned path). */
  sampler: VertexSampler | null;
}

/** Row-major 3x4 affine of a Matrix4, matching the scalar fast paths below. */
function affineOf(m: THREE.Matrix4, out: Float32Array): Float32Array {
  const e = m.elements;
  out[0] = e[0]; out[1] = e[4]; out[2] = e[8]; out[3] = e[12];
  out[4] = e[1]; out[5] = e[5]; out[6] = e[9]; out[7] = e[13];
  out[8] = e[2]; out[9] = e[6]; out[10] = e[10]; out[11] = e[14];
  return out;
}

/**
 * Per-bone affine = world * bindInverse * (bone.matrixWorld * boneInverse) * bind.
 * Equivalent to three's applyBoneTransform + matrixWorld, but with one 3x4
 * multiply-add per weighted bone instead of allocating a Matrix4 pair per bone.
 */
function buildSkinnedAffine(skinned: THREE.SkinnedMesh): Float32Array | null {
  const skeleton = skinned.skeleton;
  const bones = skeleton?.bones;
  const inverses = skeleton?.boneInverses;
  if (!bones || !inverses || bones.length === 0 || bones.length !== inverses.length) return null;
  const count = bones.length;
  const out = new Float32Array(count * 12);
  _m4a.multiplyMatrices(skinned.matrixWorld, skinned.bindMatrixInverse);
  for (let i = 0; i < count; i++) {
    const bone = bones[i];
    if (!bone) continue;
    _m4b.multiplyMatrices(bone.matrixWorld, inverses[i]);
    _m4c.multiplyMatrices(_m4a, _m4b).multiply(skinned.bindMatrix);
    affineOf(_m4c, out.subarray(i * 12, i * 12 + 12));
  }
  return out;
}

function makeSkinnedSampler(
  pos: THREE.BufferAttribute,
  skinIndex: THREE.BufferAttribute,
  skinWeight: THREE.BufferAttribute,
  affine: Float32Array,
): VertexSampler | null {
  if ((pos as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) return null;
  if ((skinIndex as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) return null;
  if ((skinWeight as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) return null;
  if (pos.normalized || skinIndex.normalized || skinWeight.normalized) return null;
  if (pos.itemSize !== 3 || skinIndex.itemSize !== 4 || skinWeight.itemSize !== 4) return null;
  const pa = pos.array as Float32Array;
  const ia = skinIndex.array as Uint8Array | Uint16Array | Uint32Array | Float32Array;
  const wa = skinWeight.array as Float32Array;
  if (!(pa instanceof Float32Array) || !(wa instanceof Float32Array)) return null;
  if (!(ia instanceof Uint8Array || ia instanceof Uint16Array || ia instanceof Uint32Array)) return null;
  if (wa.length < pos.count * 4 || ia.length < pos.count * 4) return null;
  const last = affine.length / 12 - 1;
  return (vi: number, out: Float32Array) => {
    const p3 = vi * 3;
    const x = pa[p3], y = pa[p3 + 1], z = pa[p3 + 2];
    const i4 = vi * 4;
    let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 4; k++) {
      const w = wa[i4 + k];
      if (w === 0) continue;
      let b = ia[i4 + k];
      if (b > last) b = 0;
      const o = b * 12;
      ox += w * (affine[o] * x + affine[o + 1] * y + affine[o + 2] * z + affine[o + 3]);
      oy += w * (affine[o + 4] * x + affine[o + 5] * y + affine[o + 6] * z + affine[o + 7]);
      oz += w * (affine[o + 8] * x + affine[o + 9] * y + affine[o + 10] * z + affine[o + 11]);
    }
    out[0] = ox;
    out[1] = oy;
    out[2] = oz;
  };
}

function makeStaticSampler(pos: THREE.BufferAttribute, affine: Float32Array): VertexSampler | null {
  if ((pos as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) return null;
  if (pos.normalized || pos.itemSize !== 3) return null;
  const pa = pos.array as Float32Array;
  if (!(pa instanceof Float32Array)) return null;
  const a0 = affine[0], a1 = affine[1], a2 = affine[2], a3 = affine[3];
  const a4 = affine[4], a5 = affine[5], a6 = affine[6], a7 = affine[7];
  const a8 = affine[8], a9 = affine[9], a10 = affine[10], a11 = affine[11];
  return (vi: number, out: Float32Array) => {
    const p3 = vi * 3;
    const x = pa[p3], y = pa[p3 + 1], z = pa[p3 + 2];
    out[0] = a0 * x + a1 * y + a2 * z + a3;
    out[1] = a4 * x + a5 * y + a6 * z + a7;
    out[2] = a8 * x + a9 * y + a10 * z + a11;
  };
}

function guessMeshTint(mesh: THREE.Mesh, fallbackA: THREE.Color, fallbackB: THREE.Color): THREE.Color {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const col = new THREE.Color();
  if (mat && 'color' in mat && (mat as THREE.MeshStandardMaterial).color instanceof THREE.Color) {
    col.copy((mat as THREE.MeshStandardMaterial).color);
  } else if (mat instanceof THREE.ShaderMaterial && mat.uniforms?.uBaseColor?.value) {
    const u = mat.uniforms.uBaseColor.value;
    if (u instanceof THREE.Color) col.copy(u);
    else if (typeof u.x === 'number') col.setRGB(u.x, u.y, u.z);
    else col.copy(fallbackA);
  } else {
    col.copy(fallbackA);
  }
  const n = (mesh.name + ' ' + (mat?.name ?? '')).toLowerCase();
  if (/hair|bang|ponytail|tail/.test(n)) {
    col.lerp(fallbackA, 0.52);
  } else if (/face|head|skin|foot|body/.test(n)) {
    col.lerp(new THREE.Color('#ffd8c6'), 0.45);
  } else {
    col.lerp(fallbackB, 0.32);
  }
  // Keep particles luminous so dark outfits remain readable as glowing starlight dust
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  col.setHSL(hsl.h, Math.min(0.95, Math.max(0.35, hsl.s)), Math.max(0.56, Math.min(0.88, hsl.l)));
  return col;
}

/**
 * Area-weighted random surface sampling across an entire 3D character hierarchy,
 * supporting both static Meshes and live posed SkinnedMeshes (via getVertexPosition).
 */
export function sampleObjectSurfaceCloud(
  root: THREE.Object3D,
  fallbackHexA: string,
  fallbackHexB: string,
  count = PARTICLE_COUNT,
  positions: Float32Array = new Float32Array(count * 3),
  colors: Float32Array = new Float32Array(count * 3),
): SampledSurfaceCloud {
  root.updateWorldMatrix(true, true);
  const cA = new THREE.Color(fallbackHexA);
  const cB = new THREE.Color(fallbackHexB);
  const buckets: MeshSampleBucket[] = [];
  let grandTotalArea = 0;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
    if (/outline|shadow|floor|imprint|stowed_shoe_shadow/i.test(mesh.name)) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (mat && mat.side === THREE.BackSide && /outline/i.test(mat.name || '')) return;

    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count < 3) return;
    const idx = geo.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    if (triCount <= 0) return;

    // Bound area estimation work even for very dense meshes.
    const stride = Math.max(1, Math.ceil(triCount / count));
    const sampledTris = Math.ceil(triCount / stride);
    const cdf = new Float32Array(sampledTris);
    let areaSum = 0;
    const matWorld = mesh.matrixWorld;
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
    let sampler: VertexSampler | null = null;
    let affine: Float32Array | null = null;
    if (skinned) {
      const skinIndex = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const skinWeight = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
      if (skinIndex && skinWeight) {
        const boneAffine = buildSkinnedAffine(skinned);
        if (boneAffine) {
          sampler = makeSkinnedSampler(pos, skinIndex, skinWeight, boneAffine);
          if (sampler) affine = boneAffine;
        }
      }
    } else {
      affine = affineOf(matWorld, new Float32Array(12));
      sampler = makeStaticSampler(pos, affine);
      if (!sampler) affine = null;
    }
    // Area weights are measured in world space, exactly like the sampling step below.
    const pa = affine && sampler && !skinned ? (pos.array as Float32Array) : null;
    let a0 = 0, a1 = 0, a2 = 0, a4 = 0, a5 = 0, a6 = 0, a8 = 0, a9 = 0, a10 = 0;
    if (pa && affine) {
      a0 = affine[0]; a1 = affine[1]; a2 = affine[2];
      a4 = affine[4]; a5 = affine[5]; a6 = affine[6];
      a8 = affine[8]; a9 = affine[9]; a10 = affine[10];
    }

    for (let s = 0; s < sampledTris; s++) {
      const t = s * stride;
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      let area: number;
      if (pa) {
        const x0 = pa[i0 * 3], y0 = pa[i0 * 3 + 1], z0 = pa[i0 * 3 + 2];
        const x1 = pa[i1 * 3], y1 = pa[i1 * 3 + 1], z1 = pa[i1 * 3 + 2];
        const x2 = pa[i2 * 3], y2 = pa[i2 * 3 + 1], z2 = pa[i2 * 3 + 2];
        const ux = (x1 - x0) * a0 + (y1 - y0) * a1 + (z1 - z0) * a2;
        const uy = (x1 - x0) * a4 + (y1 - y0) * a5 + (z1 - z0) * a6;
        const uz = (x1 - x0) * a8 + (y1 - y0) * a9 + (z1 - z0) * a10;
        const vx = (x2 - x0) * a0 + (y2 - y0) * a1 + (z2 - z0) * a2;
        const vy = (x2 - x0) * a4 + (y2 - y0) * a5 + (z2 - z0) * a6;
        const vz = (x2 - x0) * a8 + (y2 - y0) * a9 + (z2 - z0) * a10;
        const cx = uy * vz - uz * vy;
        const cy = uz * vx - ux * vz;
        const cz = ux * vy - uy * vx;
        area = Math.max(1e-7, 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz));
      } else {
        _vA.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
        _vB.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
        _vC.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);
        _vAB.subVectors(_vB, _vA);
        _vAC.subVectors(_vC, _vA);
        _vCross.crossVectors(_vAB, _vAC);
        area = Math.max(1e-7, 0.5 * _vCross.length());
      }
      areaSum += area;
      cdf[s] = areaSum;
    }

    if (areaSum <= 1e-6) return;
    grandTotalArea += areaSum;
    buckets.push({
      mesh,
      skinned,
      stride,
      cdf,
      totalArea: areaSum,
      tint: guessMeshTint(mesh, cA, cB),
      worldMatrix: matWorld,
      affine,
      sampler,
    });
  });

  if (buckets.length === 0 || grandTotalArea <= 1e-6) {
    const seed = createSeedNebulaCloud(fallbackHexA, fallbackHexB, count);
    positions.set(seed.positions);
    colors.set(seed.colors);
    return { positions, colors, count, height: seed.height };
  }

  // Binary search helper
  const pickTri = (cdf: Float32Array, target: number): number => {
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  let minY = Infinity;
  let maxY = -Infinity;
  let written = 0;

  for (let bIdx = 0; bIdx < buckets.length; bIdx++) {
    const b = buckets[bIdx];
    const quota =
      bIdx === buckets.length - 1
        ? count - written
        : Math.max(1, Math.round((b.totalArea / grandTotalArea) * count));
    const geo = b.mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colAttr = geo.attributes.color as THREE.BufferAttribute | undefined;
    const idx = geo.index;
    for (let k = 0; k < quota && written < count; k++) {
      const s = pickTri(b.cdf, Math.random() * b.totalArea);
      const t = s * b.stride;
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      let r1 = Math.random();
      let r2 = Math.random();
      if (r1 + r2 > 1) {
        r1 = 1 - r1;
        r2 = 1 - r2;
      }
      const r0 = 1 - r1 - r2;

      let px: number, py: number, pz: number;
      if (b.sampler) {
        b.sampler(i0, _p0);
        b.sampler(i1, _p1);
        b.sampler(i2, _p2);
        px = _p0[0] * r0 + _p1[0] * r1 + _p2[0] * r2;
        py = _p0[1] * r0 + _p1[1] * r1 + _p2[1] * r2;
        pz = _p0[2] * r0 + _p1[2] * r1 + _p2[2] * r2;
      } else {
        if (b.skinned) {
          b.skinned.getVertexPosition(i0, _vA);
          b.skinned.getVertexPosition(i1, _vB);
          b.skinned.getVertexPosition(i2, _vC);
        } else {
          _vA.fromBufferAttribute(pos, i0);
          _vB.fromBufferAttribute(pos, i1);
          _vC.fromBufferAttribute(pos, i2);
        }
        _vPos
          .set(0, 0, 0)
          .addScaledVector(_vA, r0)
          .addScaledVector(_vB, r1)
          .addScaledVector(_vC, r2)
          .applyMatrix4(b.worldMatrix);
        px = _vPos.x;
        py = _vPos.y;
        pz = _vPos.z;
      }

      if (py < minY) minY = py;
      if (py > maxY) maxY = py;

      const o3 = written * 3;
      positions[o3] = px;
      positions[o3 + 1] = py;
      positions[o3 + 2] = pz;

      if (colAttr) {
        _cTmp.setRGB(
          colAttr.getX(i0) * r0 + colAttr.getX(i1) * r1 + colAttr.getX(i2) * r2,
          colAttr.getY(i0) * r0 + colAttr.getY(i1) * r1 + colAttr.getY(i2) * r2,
          colAttr.getZ(i0) * r0 + colAttr.getZ(i1) * r1 + colAttr.getZ(i2) * r2,
        );
        _cTmp.lerp(b.tint, 0.35);
      } else {
        const yMix = THREE.MathUtils.clamp(py / 1.65, 0, 1);
        _cTmp.copy(b.tint).lerp(cB, yMix * 0.28);
      }

      colors[o3] = _cTmp.r;
      colors[o3 + 1] = _cTmp.g;
      colors[o3 + 2] = _cTmp.b;
      written++;
    }
  }

  const height = Number.isFinite(maxY - minY) ? Math.max(0.8, maxY - minY) : 1.66;
  return { positions, colors, count, height };
}

/** Ambient initial human-scale double-helix starlight cloud for cold boot (replaces blank loading screen). */
export function createSeedNebulaCloud(
  hexA: string,
  hexB: string,
  count = PARTICLE_COUNT,
): SampledSurfaceCloud {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const cA = new THREE.Color(hexA);
  const cB = new THREE.Color(hexB);
  const tmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = i / count;
    const arm = (i % 2) * Math.PI;
    const y = 0.06 + u * 1.62 + (Math.random() - 0.5) * 0.08;
    const env = Math.sin(u * Math.PI) * 0.36 + 0.14;
    const ang = u * Math.PI * 10 + arm + (Math.random() - 0.5) * 0.55;
    const r = env + (Math.random() - 0.5) * 0.16;
    positions[i * 3] = Math.cos(ang) * r;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(ang) * r;

    tmp.copy(cA).lerp(cB, Math.min(1, Math.max(0, u * 0.85 + Math.random() * 0.25)));
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  return { positions, colors, count, height: 1.66 };
}

/**
 * GPU-accelerated 20,000-particle state machine replacing traditional Loading UI.
 */
export class ParticleMorphLoader {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly aFromPos: THREE.BufferAttribute;
  private readonly aProxyPos: THREE.BufferAttribute;
  private readonly aToPos: THREE.BufferAttribute;
  private readonly aFromColor: THREE.BufferAttribute;
  private readonly aProxyColor: THREE.BufferAttribute;
  private readonly aToColor: THREE.BufferAttribute;

  private phase: ParticleMorphPhase = 'idle';
  private phaseTimer = 0;
  private scatterDuration = 0.44;
  private coalesceDuration = 0.56;
  private loadProgress = 0;
  private active = false;
  private hasProxyCloud = false;
  private proxyBlend = 0;
  private readonly floorY: number;

  private readonly count: number;

  constructor(scene: THREE.Scene, count = PARTICLE_COUNT, floorY = 0) {
    this.count = count;
    this.floorY = floorY;
    this.group.name = 'lingxi_particle_morph_loader';
    this.group.visible = false;
    scene.add(this.group);

    this.geo = new THREE.BufferGeometry();
    const attribute = () => new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const seeds = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      seeds[i * 4] = Math.random();                     // phase offset [0..1]
      seeds[i * 4 + 1] = 0.24 + Math.random() * 0.58;   // subtle aura drift radius
      seeds[i * 4 + 2] = (Math.random() < 0.5 ? -1 : 1) * (0.75 + Math.random() * 1.45); // swirl speed
      seeds[i * 4 + 3] = 0.62 + Math.random() * 1.15;   // size weight
    }

    this.aFromPos = attribute();
    this.aProxyPos = attribute();
    this.aToPos = attribute();
    this.aFromColor = attribute();
    this.aProxyColor = attribute();
    this.aToColor = attribute();

    this.geo.setAttribute('position', this.aFromPos);
    this.geo.setAttribute('aProxyPos', this.aProxyPos);
    this.geo.setAttribute('aToPos', this.aToPos);
    this.geo.setAttribute('aFromColor', this.aFromColor);
    this.geo.setAttribute('aProxyColor', this.aProxyColor);
    this.geo.setAttribute('aToColor', this.aToColor);
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uFloorY: { value: floorY },
        uScatter: { value: 0 },     // 0 = on outgoing mesh, 1 = on target pre-baked particle proxy
        uCoalesce: { value: 0 },    // 0 = on target proxy, 1 = locked on live loaded target mesh
        uFade: { value: 1 },
        uLoadProgress: { value: 0 },
        uHasProxy: { value: 0 },    // 0..1 smooth blend into real pre-baked character silhouette (ZERO spindle!)
        uColorA: { value: new THREE.Color('#ae88ff') },
        uColorB: { value: new THREE.Color('#fff1be') },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        uniform float uFloorY;
        attribute vec3 aProxyPos;
        attribute vec3 aToPos;
        attribute vec3 aFromColor;
        attribute vec3 aProxyColor;
        attribute vec3 aToColor;
        attribute vec4 aSeed;

        uniform float uTime;
        uniform float uScatter;
        uniform float uCoalesce;
        uniform float uFade;
        uniform float uLoadProgress;
        uniform float uHasProxy;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform float uPixelRatio;

        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;

        // Soft ambient vertical starlight veil only when no .pcloud is available yet (no sharp spindle).
        vec3 fallbackVeil(vec4 s, float t, float prog) {
          float h = fract(s.x * 73.17);
          float tighten = mix(0.88, 0.58, prog);
          float ang = s.x * 6.28318 + t * (0.65 + prog * 0.45) * s.z;
          // Gentle humanoid-ish column (head/shoulders/dress proportions) instead of a pointed spindle
          float bodyEnv = mix(0.24, 0.14, smoothstep(0.15, 0.92, h));
          float headBump = exp(-pow((h - 0.88) / 0.08, 2.0)) * 0.06;
          float r = (0.04 + s.y * (bodyEnv + headBump)) * tighten;
          return vec3(cos(ang) * r, 0.06 + h * 1.56 + 0.025 * sin(t * 1.8 + s.x * 13.0), sin(ang) * r);
        }

        // Pre-baked target character particle hologram: keeps exact recognizable silhouette while breathing!
        vec3 livingProxyPos(vec3 proxyP, vec4 s, float t, float prog) {
          // Subtle living breath + delicate starlight tremor that tightens to crystal focus as load % -> 100%
          float loosen = mix(1.0, 0.12, prog);
          float breath = sin(t * 2.1 + proxyP.y * 3.2) * 0.006 * loosen;
          float ang = s.x * 6.28318 + t * 1.3 * s.z;
          // 10% of particles float gently as ascending energy dust around the silhouette; 90% stay razor-sharp on form!
          float isAura = step(0.90, s.x);
          vec3 microDrift = vec3(cos(ang), sin(t * 2.2 + s.x * 23.0) * 0.5, sin(ang)) * (0.006 + 0.042 * isAura) * loosen;
          // Subtle holographic scan-ring pulse climbing up the character silhouette
          float scanY = fract(t * 0.42) * 1.72;
          float scanDist = (proxyP.y - scanY) / 0.075;
          float scanBand = exp(-scanDist * scanDist);
          vec3 scanExpand = normalize(vec3(proxyP.x, 0.0, proxyP.z) + vec3(1e-4, 0.0, 0.0)) * scanBand * 0.012 * loosen;
          return proxyP + vec3(0.0, breath, 0.0) + microDrift + scanExpand;
        }

        void main() {
          vec3 aFromPos = position;
          float pDelay = aSeed.x * 0.22;
          float sc = smoothstep(pDelay, min(1.0, pDelay + 0.78), uScatter);
          float co = smoothstep(pDelay * 0.65, min(1.0, pDelay * 0.65 + 0.80), uCoalesce);

          vec3 veilPos = fallbackVeil(aSeed, uTime, uLoadProgress);
          vec3 proxyLiving = livingProxyPos(aProxyPos, aSeed, uTime, uLoadProgress);
          vec3 holdPos = mix(veilPos, proxyLiving, uHasProxy);
          holdPos.y += uFloorY;

          // Phase 1: Outgoing character -> Target pre-baked character particle hologram (graceful tight morph)
          vec3 pOut = mix(aFromPos, holdPos, sc);
          float arcOut = sin(sc * 3.14159);
          float arcAng = aSeed.x * 6.28318 + uTime * 2.2 + aFromPos.y * 3.6;
          pOut += vec3(cos(arcAng), 0.14 * aSeed.x, sin(arcAng)) * arcOut * mix(0.11, 0.085, uHasProxy);

          // Phase 2+3: Target proxy hologram -> Final loaded live-posed mesh vertices
          vec3 pFinal = mix(pOut, aToPos, co);
          float arcIn = sin(co * 3.14159);
          float inAng = aSeed.x * 6.28318 - uTime * 3.0 + aToPos.y * 4.5;
          // Near-zero detour when already locked on the target's exact pre-baked silhouette!
          pFinal += vec3(cos(inAng), 0.08 * sin(inAng), sin(inAng)) * arcIn * mix(0.14, 0.022, uHasProxy) * aSeed.y;

          // Holographic scanline highlight climbing the pre-baked silhouette during Loading
          float scanY = fract(uTime * 0.42) * 1.72;
          float scanDist = (pFinal.y - uFloorY - scanY) / 0.08;
          float scanGlow = exp(-scanDist * scanDist) * (1.0 - co) * uHasProxy;

          vec3 veilCol = mix(uColorA, uColorB, clamp(0.25 + 0.75 * sin(aSeed.x * 6.28 + uTime * 2.0) * 0.5 + 0.35, 0.0, 1.0));
          vec3 proxyCol = mix(aProxyColor, uColorB, scanGlow * 0.55);
          vec3 holdCol = mix(veilCol, proxyCol, uHasProxy);
          vec3 c1 = mix(aFromColor, holdCol, sc);
          vColor = mix(c1, aToColor, co * 0.85) * (1.0 + 0.34 * max(arcOut, arcIn) + 0.38 * scanGlow);
          vSpark = 0.5 + 0.5 * sin(uTime * 5.6 + aSeed.x * 41.0);

          vec4 mv = modelViewMatrix * vec4(pFinal, 1.0);
          gl_Position = projectionMatrix * mv;

          float basePx = mix(7.6, 6.4, uHasProxy);
          float sizeFactor = mix(1.06, 0.68, co) * (0.84 + 0.32 * max(arcOut, scanGlow));
          float px = (basePx * aSeed.w * sizeFactor * uPixelRatio) / max(0.45, -mv.z);
          gl_PointSize = clamp(px, 1.3, 17.0);
          vAlpha = uFade * mix(0.74, 1.0, max(vSpark, scanGlow));
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float core = exp(-d * d * 22.0);
          float halo = (1.0 - smoothstep(0.04, 0.5, d)) * 0.55;
          float a = (core + halo) * vAlpha;
          vec3 col = vColor * (0.85 + 0.9 * core) + vec3(0.25, 0.28, 0.35) * core * vSpark;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 30;
    this.group.add(this.points);
  }

  get currentPhase(): ParticleMorphPhase {
    return this.phase;
  }

  get scatterProgress(): number {
    return this.mat.uniforms.uScatter.value;
  }

  get isActive(): boolean {
    return this.active;
  }

  setProgress(p: number): void {
    this.loadProgress = THREE.MathUtils.clamp(p, 0, 1);
    this.mat.uniforms.uLoadProgress.value = this.loadProgress;
  }

  /** Enter particle state immediately using target's pre-baked 3D character particle silhouette! */
  beginLoadingState(
    outgoingRoot: THREE.Object3D | null,
    themeColorA: string,
    themeColorB: string,
    targetProxyCloud?: SampledSurfaceCloud | null,
    outgoingCloud?: SampledSurfaceCloud | null,
  ): void {
    this.active = true;
    this.group.visible = true;
    this.mat.uniforms.uColorA.value.set(themeColorA);
    this.mat.uniforms.uColorB.value.set(themeColorB);
    this.loadProgress = 0.04;
    this.mat.uniforms.uLoadProgress.value = 0.04;

    this.hasProxyCloud = false;
    this.proxyBlend = 0;
    this.mat.uniforms.uHasProxy.value = 0;
    if (targetProxyCloud) this.setTargetProxyCloud(targetProxyCloud, true);

    const hasPrebakedOutgoing = Boolean(outgoingCloud && outgoingCloud.count === this.count);
    if (outgoingRoot || hasPrebakedOutgoing) {
      if (hasPrebakedOutgoing && outgoingCloud) {
        const dstPos = this.aFromPos.array as Float32Array;
        const srcPos = outgoingCloud.positions;
        const fy = this.floorY;
        for (let i = 0; i < this.count; i++) {
          const o3 = i * 3;
          dstPos[o3] = srcPos[o3];
          dstPos[o3 + 1] = srcPos[o3 + 1] + fy;
          dstPos[o3 + 2] = srcPos[o3 + 2];
        }
        this.aFromColor.array.set(outgoingCloud.colors);
      } else if (outgoingRoot) {
        sampleObjectSurfaceCloud(outgoingRoot, themeColorA, themeColorB, this.count,
          this.aFromPos.array as Float32Array, this.aFromColor.array as Float32Array);
      }
      this.aFromPos.needsUpdate = true;
      this.aFromColor.needsUpdate = true;

      this.phase = 'scatter';
      this.phaseTimer = 0;
      this.mat.uniforms.uScatter.value = 0;
      this.mat.uniforms.uCoalesce.value = 0;
      // When morphing from a phantom cloud (e.g. kitten.pcloud with no outgoing human mesh),
      // start visible right away so the glowing 3D kitten silhouette is immediately recognizable.
      this.mat.uniforms.uFade.value = outgoingRoot ? 0 : 0.95;
    } else {
      this.phase = 'loading';
      this.phaseTimer = 0;
      this.mat.uniforms.uScatter.value = 1;
      this.mat.uniforms.uCoalesce.value = 0;
      this.mat.uniforms.uFade.value = 1;
    }
  }

  /** Hot-swap in target's pre-baked character particle silhouette. */
  setTargetProxyCloud(cloud: SampledSurfaceCloud, immediate = false): void {
    if (cloud.count !== this.count) return;
    this.aProxyPos.array.set(cloud.positions);
    this.aProxyColor.array.set(cloud.colors);
    this.aProxyPos.needsUpdate = true;
    this.aProxyColor.needsUpdate = true;
    this.hasProxyCloud = true;
    if (immediate) {
      this.proxyBlend = 1;
      this.mat.uniforms.uHasProxy.value = 1;
    }
  }

  /**
   * Target model is loaded & posed: coalesce every particle onto it.
   * When a pre-baked silhouette cloud is available, reuse it directly aligned to the stage floor
   * (<0.25ms) instead of synchronously skinning & sampling 10,000 mesh triangles on the main thread
   * (which caused a 40-100ms hitch right as the solid character appeared).
   */
  coalesceIntoTarget(
    targetRoot: THREE.Object3D,
    themeColorA: string,
    themeColorB: string,
    prebakedCloud?: SampledSurfaceCloud | null,
  ): void {
    if (prebakedCloud && prebakedCloud.count === this.count) {
      const dstPos = this.aToPos.array as Float32Array;
      const srcPos = prebakedCloud.positions;
      const fy = this.floorY;
      for (let i = 0; i < this.count; i++) {
        const o3 = i * 3;
        dstPos[o3] = srcPos[o3];
        dstPos[o3 + 1] = srcPos[o3 + 1] + fy;
        dstPos[o3 + 2] = srcPos[o3 + 2];
      }
      this.aToColor.array.set(prebakedCloud.colors);
      this.aToPos.needsUpdate = true;
      this.aToColor.needsUpdate = true;
      if (!this.hasProxyCloud) {
        this.setTargetProxyCloud(prebakedCloud, true);
      }
    } else {
      sampleObjectSurfaceCloud(targetRoot, themeColorA, themeColorB, this.count,
        this.aToPos.array as Float32Array, this.aToColor.array as Float32Array);
      this.aToPos.needsUpdate = true;
      this.aToColor.needsUpdate = true;
    }

    this.mat.uniforms.uColorA.value.set(themeColorA);
    this.mat.uniforms.uColorB.value.set(themeColorB);
    this.mat.uniforms.uScatter.value = 1;
    this.mat.uniforms.uCoalesce.value = 0;
    this.mat.uniforms.uFade.value = 1;
    this.loadProgress = 1;
    this.mat.uniforms.uLoadProgress.value = 1;

    this.phase = 'coalesce';
    this.phaseTimer = 0;
    this.active = true;
    this.group.visible = true;
  }

  hide(): void {
    this.active = false;
    this.phase = 'idle';
    this.group.visible = false;
  }

  /**
   * Step particle simulation. Returns `materializeFactor` (0..1) during coalesce so the caller
   * can reveal the solid mesh right as particles converge onto its skin.
   */
  update(dt: number): { phase: ParticleMorphPhase; materializeFactor: number; spinBoost: number } {
    this.mat.uniforms.uTime.value += dt;
    if (!this.active || this.phase === 'idle') {
      return { phase: 'idle', materializeFactor: 1, spinBoost: 0 };
    }

    this.phaseTimer += dt;
    if (this.hasProxyCloud && this.proxyBlend < 1) {
      this.proxyBlend = Math.min(1, this.proxyBlend + dt / 0.22);
      this.mat.uniforms.uHasProxy.value = this.proxyBlend * this.proxyBlend * (3 - 2 * this.proxyBlend);
    }

    if (this.phase === 'scatter') {
      const u = THREE.MathUtils.clamp(this.phaseTimer / this.scatterDuration, 0, 1);
      const eased = u * u * (3 - 2 * u);
      this.mat.uniforms.uScatter.value = eased;
      this.mat.uniforms.uCoalesce.value = 0;
      this.mat.uniforms.uFade.value = THREE.MathUtils.smoothstep(u, 0, 0.22);
      if (u >= 1) {
        this.phase = 'loading';
        this.phaseTimer = 0;
      }
      return { phase: this.phase, materializeFactor: 0, spinBoost: (this.hasProxyCloud ? 0.16 : 0.28) * (1 - u) };
    }

    if (this.phase === 'loading') {
      this.mat.uniforms.uScatter.value = 1;
      this.mat.uniforms.uCoalesce.value = 0;
      this.mat.uniforms.uFade.value = 0.92 + 0.08 * Math.sin(this.phaseTimer * 4.0);
      return { phase: 'loading', materializeFactor: 0, spinBoost: this.hasProxyCloud ? 0.05 : 0.14 };
    }

    if (this.phase === 'coalesce') {
      const dur = this.hasProxyCloud ? this.coalesceDuration : 0.68;
      const u = THREE.MathUtils.clamp(this.phaseTimer / dur, 0, 1);
      const co = 1 - Math.pow(1 - u, 3);
      this.mat.uniforms.uCoalesce.value = co;
      const materializeFactor = THREE.MathUtils.smoothstep(u, this.hasProxyCloud ? 0.06 : 0.28, this.hasProxyCloud ? 0.84 : 0.90);
      const fadeOut = 1 - THREE.MathUtils.smoothstep(u, this.hasProxyCloud ? 0.35 : 0.58, 1.0);
      this.mat.uniforms.uFade.value = fadeOut;
      if (u >= 1) {
        this.hide();
        return { phase: 'idle', materializeFactor: 1, spinBoost: 0 };
      }
      return { phase: 'coalesce', materializeFactor, spinBoost: (this.hasProxyCloud ? 0.06 : 0.28) * (1 - u) };
    }

    return { phase: 'idle', materializeFactor: 1, spinBoost: 0 };
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.group.parent?.remove(this.group);
  }
}

// ---------------------------------------------------------------------------
// Dynamic Foot-Sole Contact Shadow Imprint (ported from foot-study studio.js)
// ---------------------------------------------------------------------------

export interface ContactImprintHandle {
  texture: THREE.DataTexture;
  worldSpan: number;
  updateFromObject: (root: THREE.Object3D, floorY?: number) => void;
  clear: () => void;
  dispose: () => void;
}

export function createDynamicContactImprint(
  worldSpan = 1.65,
  resolution = 128,
  maxLift = 0.085,
): ContactImprintHandle {
  const bytes = new Uint8Array(resolution * resolution);
  const field = new Float32Array(resolution * resolution);
  const texture = new THREE.DataTexture(bytes, resolution, resolution, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const LEVELS = 12;
  const stamps: Array<Array<number>> = [];
  for (let k = 0; k <= LEVELS; k++) {
    const r = Math.min(10, 3 + Math.round(k * 0.45));
    const flat: number[] = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const q = (dx * dx + dy * dy) / (r * r);
        if (q < 1) {
          flat.push(dx + dy * resolution, Math.exp(-q * 4.2) * Math.exp(-k * 0.34));
        }
      }
    }
    stamps.push(flat);
  }

  const v = new THREE.Vector3();
  const invSpan = resolution / worldSpan;
  const half = resolution * 0.5;

  function updateFromObject(root: THREE.Object3D, floorY = 0): void {
    field.fill(0);
    root.updateWorldMatrix(true, true);

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
      if (/outline|shadow|floor|imprint/i.test(mesh.name)) return;
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos) return;
      const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
      const mat = mesh.matrixWorld;
      const stride = pos.count > 26000 ? 4 : pos.count > 12000 ? 2 : 1;

      for (let i = 0; i < pos.count; i += stride) {
        if (skinned) skinned.getVertexPosition(i, v);
        else v.fromBufferAttribute(pos, i);
        v.applyMatrix4(mat);
        const h = v.y - floorY;
        if (h < -0.025 || h > maxLift) continue;
        const gx = Math.round(half + v.x * invSpan);
        const gz = Math.round(half + v.z * invSpan);
        if (gx < 11 || gx >= resolution - 11 || gz < 11 || gz >= resolution - 11) continue;
        const lvl = Math.min(LEVELS, Math.max(0, Math.round((Math.max(0, h) / maxLift) * LEVELS)));
        const st = stamps[lvl];
        const base = gx + gz * resolution;
        for (let j = 0; j < st.length; j += 2) {
          const idx = base + st[j];
          if (st[j + 1] > field[idx]) field[idx] = st[j + 1];
        }
      }
    });

    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.min(255, Math.round(255 * Math.pow(field[i], 0.68)));
    }
    texture.needsUpdate = true;
  }

  function clear(): void {
    bytes.fill(0);
    texture.needsUpdate = true;
  }

  return {
    texture,
    worldSpan,
    updateFromObject,
    clear,
    dispose: () => texture.dispose(),
  };
}
