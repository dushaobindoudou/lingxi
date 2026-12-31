// Pre-bake ultra-lightweight (~90 KB) 3D particle silhouettes for every Lingxi 3D character.
// Binary format (.pcloud):
//   Header (16 bytes): magic "LXPC" (4B), uint32 count, float32 height, float32 scale(=10000)
//   Payload (count * 9 bytes): Int16 x,y,z (0.1 mm precision) + Uint8 r,g,b
// Usage: node scripts/bake-particle-clouds.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MODELS_DIR = 'apps/lingxi/public/human-models';
const OUT_DIR = join(MODELS_DIR, 'clouds');
const POINT_COUNT = 10000;
const QUANT = 10000;

mkdirSync(OUT_DIR, { recursive: true });

const THEME = {
  keqing: { hair: [195, 168, 255], skin: [255, 224, 212], cloth: [148, 128, 245], accent: [255, 241, 190] },
  huangquan: { hair: [188, 138, 255], skin: [255, 222, 214], cloth: [196, 98, 210], accent: [255, 126, 168] },
  jinliu: { hair: [215, 238, 255], skin: [255, 226, 218], cloth: [110, 198, 255], accent: [232, 250, 255] },
  yaemiko: { hair: [255, 168, 206], skin: [255, 224, 214], cloth: [255, 138, 178], accent: [255, 236, 224] },
  raiden: { hair: [164, 134, 255], skin: [255, 224, 214], cloth: [178, 128, 255], accent: [238, 224, 255] },
  furina: { hair: [210, 238, 255], skin: [255, 226, 216], cloth: [96, 212, 255], accent: [228, 250, 255] },
};

function parseGlb(filePath) {
  const buf = readFileSync(filePath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  const bin = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);
  return { gltf, bin };
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const numComps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type] ?? 1;
  const count = acc.count * numComps;
  const ct = acc.componentType;
  const ab = bin.buffer.slice(bin.byteOffset + byteOffset, bin.byteOffset + byteOffset + count * (ct === 5126 || ct === 5125 ? 4 : ct === 5123 ? 2 : 1));
  if (ct === 5126) return new Float32Array(ab);
  if (ct === 5125) return new Uint32Array(ab);
  if (ct === 5123) return new Uint16Array(ab);
  return new Uint8Array(ab);
}

// Compute world matrices for glTF scene nodes (static TRS hierarchy)
function mat4Identity() {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}
function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      o[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return o;
}
function mat4FromNode(node) {
  if (node.matrix) return new Float32Array(node.matrix);
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return new Float32Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

function extractTrianglesFromGlb(filePath, palette) {
  const { gltf, bin } = parseGlb(filePath);
  const nodes = gltf.nodes ?? [];
  const worldMats = new Array(nodes.length);

  function visit(idx, parentMat) {
    const local = mat4FromNode(nodes[idx]);
    const wm = mat4Mul(parentMat, local);
    worldMats[idx] = wm;
    for (const ch of nodes[idx].children ?? []) visit(ch, wm);
  }
  const sceneIdx = gltf.scene ?? 0;
  for (const rootIdx of gltf.scenes?.[sceneIdx]?.nodes ?? []) {
    visit(rootIdx, mat4Identity());
  }

  const buckets = [];
  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    if (node.mesh == null) continue;
    if (/effect|eyestar|outline|shadow|eyeshadow|tearline/i.test(node.name ?? '')) continue;
    const mesh = gltf.meshes[node.mesh];
    if (/effect|eyestar|outline|shadow/i.test(mesh.name ?? '')) continue;
    // Skinned meshes in glTF live in bind space (identity root transform) unless unskinned
    const wm = node.skin != null ? mat4Identity() : (worldMats[ni] ?? mat4Identity());

    for (const prim of mesh.primitives ?? []) {
      if (prim.attributes?.POSITION == null) continue;
      const matName = (gltf.materials?.[prim.material]?.name ?? '') + ' ' + (mesh.name ?? '') + ' ' + (node.name ?? '');
      if (/effect|outline|shadow|eyeshadow|tearline|cornea/i.test(matName)) continue;

      const posRaw = readAccessor(gltf, bin, prim.attributes.POSITION);
      const idxRaw = prim.indices != null ? readAccessor(gltf, bin, prim.indices) : null;
      const triCount = idxRaw ? Math.floor(idxRaw.length / 3) : Math.floor(posRaw.length / 9);
      if (triCount <= 0) continue;

      // Transform vertices
      const nVerts = Math.floor(posRaw.length / 3);
      const pos = new Float32Array(nVerts * 3);
      for (let i = 0; i < nVerts; i++) {
        const x = posRaw[i * 3], y = posRaw[i * 3 + 1], z = posRaw[i * 3 + 2];
        pos[i * 3] = wm[0] * x + wm[4] * y + wm[8] * z + wm[12];
        pos[i * 3 + 1] = wm[1] * x + wm[5] * y + wm[9] * z + wm[13];
        pos[i * 3 + 2] = wm[2] * x + wm[6] * y + wm[10] * z + wm[14];
      }

      // Compute triangle area CDF
      const stride = triCount > 45000 ? 4 : triCount > 20000 ? 2 : 1;
      const sampled = Math.ceil(triCount / stride);
      const cdf = new Float32Array(sampled);
      let areaSum = 0;
      for (let s = 0; s < sampled; s++) {
        const t = s * stride;
        const i0 = idxRaw ? idxRaw[t * 3] : t * 3;
        const i1 = idxRaw ? idxRaw[t * 3 + 1] : t * 3 + 1;
        const i2 = idxRaw ? idxRaw[t * 3 + 2] : t * 3 + 2;
        const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
        const bx = pos[i1 * 3] - ax, by = pos[i1 * 3 + 1] - ay, bz = pos[i1 * 3 + 2] - az;
        const cx = pos[i2 * 3] - ax, cy = pos[i2 * 3 + 1] - ay, cz = pos[i2 * 3 + 2] - az;
        const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
        areaSum += Math.max(1e-8, 0.5 * Math.hypot(nx, ny, nz));
        cdf[s] = areaSum;
      }
      if (areaSum <= 1e-6) continue;

      let rgb = palette.cloth;
      if (/hair|bang|tail|braid/i.test(matName)) rgb = palette.hair;
      else if (/face|head|skin|body|mouth|sclera/i.test(matName)) rgb = palette.skin;
      else if (/trim|gold|bow|ribbon|acc|shoe/i.test(matName)) rgb = palette.accent;

      buckets.push({ pos, idxRaw, triCount, stride, cdf, areaSum, rgb });
    }
  }
  return buckets;
}

function bakeCharacter(id, glbFiles, targetHeight = 1.64) {
  const palette = THEME[id] ?? THEME.keqing;
  const buckets = [];
  for (const fp of glbFiles) {
    if (existsSync(fp)) buckets.push(...extractTrianglesFromGlb(fp, palette));
  }
  const totalArea = buckets.reduce((s, b) => s + b.areaSum, 0);
  if (totalArea <= 0) {
    console.warn('No geometry for', id);
    return;
  }

  // Deterministic PRNG for reproducible builds
  let seed = id.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 1337) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const pick = (cdf, v) => {
    let lo = 0, hi = cdf.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cdf[m] < v) lo = m + 1;
      else hi = m;
    }
    return lo;
  };

  const rawPos = new Float32Array(POINT_COUNT * 3);
  const rawCol = new Uint8Array(POINT_COUNT * 3);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;

  let written = 0;
  for (let bi = 0; bi < buckets.length; bi++) {
    const b = buckets[bi];
    const quota = bi === buckets.length - 1 ? POINT_COUNT - written : Math.max(1, Math.round((b.areaSum / totalArea) * POINT_COUNT));
    for (let k = 0; k < quota && written < POINT_COUNT; k++) {
      const s = pick(b.cdf, rand() * b.areaSum);
      const t = Math.min(b.triCount - 1, s * b.stride);
      const i0 = b.idxRaw ? b.idxRaw[t * 3] : t * 3;
      const i1 = b.idxRaw ? b.idxRaw[t * 3 + 1] : t * 3 + 1;
      const i2 = b.idxRaw ? b.idxRaw[t * 3 + 2] : t * 3 + 2;
      let r1 = rand(), r2 = rand();
      if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      const r0 = 1 - r1 - r2;
      const x = b.pos[i0 * 3] * r0 + b.pos[i1 * 3] * r1 + b.pos[i2 * 3] * r2;
      const y = b.pos[i0 * 3 + 1] * r0 + b.pos[i1 * 3 + 1] * r1 + b.pos[i2 * 3 + 1] * r2;
      const z = b.pos[i0 * 3 + 2] * r0 + b.pos[i1 * 3 + 2] * r1 + b.pos[i2 * 3 + 2] * r2;
      rawPos[written * 3] = x;
      rawPos[written * 3 + 1] = y;
      rawPos[written * 3 + 2] = z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;

      const jitter = 0.90 + rand() * 0.20;
      rawCol[written * 3] = Math.min(255, Math.round(b.rgb[0] * jitter));
      rawCol[written * 3 + 1] = Math.min(255, Math.round(b.rgb[1] * jitter));
      rawCol[written * 3 + 2] = Math.min(255, Math.round(b.rgb[2] * jitter));
      written++;
    }
  }

  // Normalize onto floor y = 0, centered on X/Z, matching live stage height
  const hRaw = Math.max(0.1, maxY - minY);
  const scale = targetHeight / hRaw;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const out = Buffer.alloc(16 + POINT_COUNT * 9);
  out.write('LXPC', 0, 4, 'ascii');
  out.writeUInt32LE(POINT_COUNT, 4);
  out.writeFloatLE(targetHeight, 8);
  out.writeFloatLE(QUANT, 12);

  let off = 16;
  for (let i = 0; i < POINT_COUNT; i++) {
    const nx = (rawPos[i * 3] - cx) * scale;
    const ny = (rawPos[i * 3 + 1] - minY) * scale;
    const nz = (rawPos[i * 3 + 2] - cz) * scale;
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nx * QUANT))), off);
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(ny * QUANT))), off + 2);
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nz * QUANT))), off + 4);
    out[off + 6] = rawCol[i * 3];
    out[off + 7] = rawCol[i * 3 + 1];
    out[off + 8] = rawCol[i * 3 + 2];
    off += 9;
  }

  const outPath = join(OUT_DIR, `${id}.pcloud`);
  writeFileSync(outPath, out);
  console.log(`Baked ${id}.pcloud: ${POINT_COUNT} pts, ${(out.length / 1024).toFixed(1)} KB (src h=${hRaw.toFixed(2)}m)`);
}

for (const id of ['keqing', 'huangquan', 'jinliu', 'yaemiko', 'raiden', 'furina']) {
  bakeCharacter(id, [join(MODELS_DIR, `${id}.glb`)], 1.63);
}

// Bake the 3D kitten mesh (kitten-v2/catb/assets/cat.{json,bin}) into clouds/kitten.pcloud so
// cat <-> human switches morph directly from/to a recognizable glowing 3D kitten silhouette.
function bakeKittenCloud(targetHeight = 0.78) {
  const jsonPath = 'apps/lingxi/src-tauri/kitten-v2/catb/assets/cat.json';
  const binPath = 'apps/lingxi/src-tauri/kitten-v2/catb/assets/cat.bin';
  if (!existsSync(jsonPath) || !existsSync(binPath)) {
    console.warn('Skipping kitten.pcloud: kitten-v2/catb/assets/cat.{json,bin} not found');
    return;
  }
  const meta = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const bin = readFileSync(binPath);
  const vCount = meta.vertexCount;
  const tCount = meta.triangleCount;
  const vStride = meta.parts.verts.bytes / vCount;
  const vView = new DataView(bin.buffer, bin.byteOffset + meta.parts.verts.offset, meta.parts.verts.bytes);
  const tView = new Uint32Array(bin.buffer, bin.byteOffset + meta.parts.tris.offset, tCount * 3);

  const verts = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const off = i * vStride;
    verts[i * 3] = vView.getFloat32(off, true);
    verts[i * 3 + 1] = vView.getFloat32(off + 4, true);
    verts[i * 3 + 2] = vView.getFloat32(off + 8, true);
  }

  const stride = Math.max(1, Math.floor(tCount / 36000));
  const sampled = Math.ceil(tCount / stride);
  const cdf = new Float32Array(sampled);
  let totalArea = 0;
  for (let s = 0; s < sampled; s++) {
    const t = s * stride;
    const i0 = tView[t * 3], i1 = tView[t * 3 + 1], i2 = tView[t * 3 + 2];
    const ax = verts[i0 * 3], ay = verts[i0 * 3 + 1], az = verts[i0 * 3 + 2];
    const bx = verts[i1 * 3] - ax, by = verts[i1 * 3 + 1] - ay, bz = verts[i1 * 3 + 2] - az;
    const cx = verts[i2 * 3] - ax, cy = verts[i2 * 3 + 1] - ay, cz = verts[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    totalArea += Math.max(1e-8, 0.5 * Math.hypot(nx, ny, nz));
    cdf[s] = totalArea;
  }

  let seed = 0x51a7c471 >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (v) => {
    let lo = 0, hi = sampled - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cdf[m] < v) lo = m + 1;
      else hi = m;
    }
    return lo;
  };

  // Rotate kitten 32 deg so front camera sees a vivid 3/4 silhouette (ears, back, paws, tail).
  const yaw = (32 * Math.PI) / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);

  const rawPos = new Float32Array(POINT_COUNT * 3);
  const rawCol = new Uint8Array(POINT_COUNT * 3);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < POINT_COUNT; i++) {
    const s = pick(rand() * totalArea);
    const t = Math.min(tCount - 1, s * stride);
    const i0 = tView[t * 3], i1 = tView[t * 3 + 1], i2 = tView[t * 3 + 2];
    let r1 = rand(), r2 = rand();
    if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
    const r0 = 1 - r1 - r2;
    const lx = verts[i0 * 3] * r0 + verts[i1 * 3] * r1 + verts[i2 * 3] * r2;
    const ly = verts[i0 * 3 + 1] * r0 + verts[i1 * 3 + 1] * r1 + verts[i2 * 3 + 1] * r2;
    const lz = verts[i0 * 3 + 2] * r0 + verts[i1 * 3 + 2] * r1 + verts[i2 * 3 + 2] * r2;
    const x = lx * cy + lz * sy;
    const y = ly;
    const z = -lx * sy + lz * cy;
    rawPos[i * 3] = x;
    rawPos[i * 3 + 1] = y;
    rawPos[i * 3 + 2] = z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;

    // Warm cream-gold + starlight pearl cat palette (ears/back golden, chest/paws ivory)
    const hNorm = Math.max(0, Math.min(1, y / 0.99));
    const frontMix = Math.max(0, Math.min(1, (lz + 0.45) / 0.9));
    const jitter = 0.92 + rand() * 0.16;
    const r = (255 * (0.86 + 0.14 * frontMix)) * jitter;
    const g = (212 + 34 * (1 - hNorm * 0.45)) * jitter;
    const b = (165 + 70 * (1 - hNorm * 0.65)) * jitter;
    rawCol[i * 3] = Math.min(255, Math.round(r));
    rawCol[i * 3 + 1] = Math.min(255, Math.round(g));
    rawCol[i * 3 + 2] = Math.min(255, Math.round(b));
  }

  const hRaw = Math.max(0.1, maxY - minY);
  const scale = targetHeight / hRaw;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const out = Buffer.alloc(16 + POINT_COUNT * 9);
  out.write('LXPC', 0, 4, 'ascii');
  out.writeUInt32LE(POINT_COUNT, 4);
  out.writeFloatLE(targetHeight, 8);
  out.writeFloatLE(QUANT, 12);

  let off = 16;
  for (let i = 0; i < POINT_COUNT; i++) {
    const nx = (rawPos[i * 3] - cx) * scale;
    const ny = (rawPos[i * 3 + 1] - minY) * scale;
    const nz = (rawPos[i * 3 + 2] - cz) * scale;
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nx * QUANT))), off);
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(ny * QUANT))), off + 2);
    out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nz * QUANT))), off + 4);
    out[off + 6] = rawCol[i * 3];
    out[off + 7] = rawCol[i * 3 + 1];
    out[off + 8] = rawCol[i * 3 + 2];
    off += 9;
  }

  const outPath = join(OUT_DIR, 'kitten.pcloud');
  writeFileSync(outPath, out);
  console.log(`Baked kitten.pcloud: ${POINT_COUNT} pts, ${(out.length / 1024).toFixed(1)} KB (src h=${hRaw.toFixed(2)}m)`);
}

bakeKittenCloud(0.86);
