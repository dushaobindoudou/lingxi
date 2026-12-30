import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Lossless RGBA8 PNG decoder that bypasses WebKit/Browser premultiplied-alpha
 * destruction of RGB skin/cloth channels where Unity stores emission=0 in alpha.
 */
export function decodeUnityPng(buffer: ArrayBuffer): { pixels: Uint8Array; width: number; height: number } | null {
  const bytes = new Uint8Array(buffer);
  const v = new DataView(buffer);
  if (
    bytes.length < 45 ||
    v.getUint32(0) !== 0x89504e47 ||
    v.getUint32(4) !== 0x0d0a1a0a ||
    v.getUint32(8) !== 13 ||
    v.getUint32(12) !== 0x49484452 ||
    v.getUint32(24) !== 0x08060000 ||
    v.getUint8(28) !== 0
  ) {
    return null;
  }
  const width = v.getUint32(16);
  const height = v.getUint32(20);
  if (!width || !height || width > 4096 || height > 4096) return null;

  const stride = width * 4;
  const compressed = new Uint8Array(bytes.length);
  let size = 0;
  let done = false;
  for (let i = 8; i + 12 <= bytes.length; ) {
    const n = v.getUint32(i);
    const type = v.getUint32(i + 4);
    if (i + 12 + n > bytes.length) return null;
    if (type === 0x49444154) {
      compressed.set(bytes.subarray(i + 8, i + 8 + n), size);
      size += n;
    }
    if (type === 0x49454e44) {
      done = true;
      break;
    }
    i += n + 12;
  }
  if (!done || !size) return null;

  const count = (stride + 1) * height;
  let rows: Uint8Array;
  try {
    rows = unzlibSync(compressed.subarray(0, size), { out: new Uint8Array(count + 1) });
  } catch {
    return null;
  }
  if (rows.length !== count) return null;

  const pixels = new Uint8Array(stride * height);
  for (let y = 0, i = 0, k = 0; y < height; y++) {
    const filter = rows[i++];
    if (filter > 4) return null;
    for (let x = 0; x < stride; x++, k++) {
      const a = x >= 4 ? pixels[k - 4] : 0;
      const b = y ? pixels[k - stride] : 0;
      const c = y && x >= 4 ? pixels[k - stride - 4] : 0;
      let predict = 0;
      if (filter === 1) predict = a;
      else if (filter === 2) predict = b;
      else if (filter === 3) predict = (a + b) >>> 1;
      else if (filter === 4) {
        const da = Math.abs(b - c);
        const db = Math.abs(a - c);
        const dc = Math.abs(a + b - 2 * c);
        predict = da <= db && da <= dc ? a : db <= dc ? b : c;
      }
      pixels[k] = (rows[i++] + predict) & 0xff;
    }
  }
  return { pixels, width, height };
}

export async function decodeLosslessAlbedo(
  gltf: GLTF,
  texIndex: number,
  original: THREE.Texture,
  srgb = true,
): Promise<THREE.Texture> {
  const json = gltf.parser.json;
  const imgDef = json.images?.[json.textures?.[texIndex]?.source];
  if (imgDef?.bufferView == null) return original;
  if (imgDef.mimeType !== 'image/png') return original;

  const rawBuf: ArrayBuffer = await gltf.parser.getDependency('bufferView', imgDef.bufferView);
  const decoded = decodeUnityPng(rawBuf);
  if (!decoded) return original;

  const tex = new THREE.DataTexture(decoded.pixels, decoded.width, decoded.height, THREE.RGBAFormat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = original.wrapS;
  tex.wrapT = original.wrapT;
  tex.generateMipmaps = original.generateMipmaps;
  tex.minFilter = original.minFilter;
  tex.magFilter = original.magFilter;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
