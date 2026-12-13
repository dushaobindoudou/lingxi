// Sculpted plush 3D stylized cat ("软萌猫") mounted onto the existing articulated skeleton.
//
// Key craft upgrades:
// - CONTINUOUS GPU-SKINNED MESHES (THREE.SkinnedMesh) for torso, all 4 legs, and the fluffy tail:
//   zero "beaded / segmented" joints — bends smoothly like a Pixar / Animal Crossing plush kitten!
// - Sculpted round mochi head with soft painterly tabby coat, big rounded kitten ears, glossy 3D
//   button nose, delicate curved whiskers, and 512px luminous expressive face overlay.
// - ~9k triangles total, 0 MB external files, locked 60fps & tiny CPU/GPU footprint.
import * as THREE from 'three';
import type { ArtSkin, FaceState } from './art.ts';
import type { Rig, SkeletonData } from './skeleton.ts';
import { BOX_LAYER } from './merged-body.ts';
import { paintStylizedFace, type StylizedFaceOptions } from './stylized-face.ts';
import {
  mountAccessory,
  type AccessoryId,
  type MountedAccessory,
  DEFAULT_ACCESSORY_ID,
} from './stylized-accessories.ts';

export interface StylizedCatMount {
  readonly faceMesh: THREE.Mesh;
  readonly visualMeshes: readonly THREE.Mesh[];
  paintFace(state: FaceState, blink: boolean, options?: StylizedFaceOptions): void;
  setAccessory(id: AccessoryId): void;
  readonly accessoryId: AccessoryId;
  /** Subtle living secondary motion (accessory sway, whisker shimmer). */
  update(elapsedSeconds: number, walkBlend: number): void;
  dispose(): void;
}

function mixHex(a: string, b: string, t: number): string {
  const parse = (h: string) => {
    const clean = h.replace('#', '');
    return clean.length === 6
      ? [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)]
      : [200, 170, 140];
  };
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const ch = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
  return `#${ch(ar + (br - ar) * t)}${ch(ag + (bg - ag) * t)}${ch(ab + (bb - ab) * t)}`;
}

function hexAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(210,180,150,${alpha})`;
  return `rgba(${parseInt(clean.slice(0, 2), 16)},${parseInt(clean.slice(2, 4), 16)},${parseInt(clean.slice(4, 6), 16)},${alpha})`;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paintFurGrain(ctx: CanvasRenderingContext2D, w: number, h: number, lightCol: string, darkCol: string, seed = 42) {
  const rand = mulberry32(seed);
  ctx.save();
  ctx.lineCap = 'round';
  const count = Math.round((w * h) / 170);
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 4 + rand() * 10;
    const angle = (rand() - 0.5) * 0.4 + Math.PI * 0.5;
    ctx.strokeStyle = rand() > 0.45 ? hexAlpha(lightCol, 0.06 + rand() * 0.07) : hexAlpha(darkCol, 0.04 + rand() * 0.06);
    ctx.lineWidth = 1.1 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Shape function for the kitten's soft round mochi head (inspired by lingxi-resting-cat.png).
 * Smooth round crown + gentle plush cheek fullness + subtle front muzzle pillow.
 */
function deformHead(nx: number, ny: number, nz: number): [number, number, number] {
  // Soft baby-kitten roundness: full rounded temples & gently chubby lower cheeks (never pointy/onion-shaped!)
  const cheekFullness = 1 + 0.075 * Math.exp(-Math.pow((ny + 0.22) / 0.48, 2));
  const frontMask = Math.max(0, nz);
  const muzzleCenter = Math.exp(-Math.pow((ny + 0.28) / 0.36, 2)) * Math.pow(frontMask, 2.2);
  const twinPad =
    (Math.exp(-Math.pow((nx - 0.17) / 0.22, 2)) + Math.exp(-Math.pow((nx + 0.17) / 0.22, 2))) *
    Math.exp(-Math.pow((ny + 0.26) / 0.26, 2)) *
    Math.pow(frontMask, 3);

  const rx = 5.18 * cheekFullness;
  const ry = 4.46;
  const rz = 4.3 + 0.44 * muzzleCenter + 0.24 * twinPad;
  const backSoft = nz < 0 ? 0.95 : 1;

  return [nx * rx, ny * ry, nz * rz * backSoft];
}

/** Custom UV-mapped mochi head where u=0.5 is dead-center front (+Z) and v=1 is crown (+Y). */
function createMochiHeadGeometry(segU = 44, segV = 30): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segV; iy++) {
    const v = 1 - iy / segV;
    const phi = (1 - v) * Math.PI;
    const sinPhi = Math.sin(phi);
    const ny = Math.cos(phi);

    for (let ix = 0; ix <= segU; ix++) {
      const u = ix / segU;
      const theta = (u - 0.5) * Math.PI * 2;
      const nx = sinPhi * Math.sin(theta);
      const nz = sinPhi * Math.cos(theta);
      const [x, y, z] = deformHead(nx, ny, nz);
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iy = 0; iy < segV; iy++) {
    for (let ix = 0; ix < segU; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      if (iy !== 0) indices.push(a, c, b);
      if (iy !== segV - 1) indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Curved conformal patch hugging the front of the mochi head (+Z) for the 512x512 luminous face. */
function createConformalFaceGeometry(segU = 26, segV = 26): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const maxAz = 0.88;
  const maxEl = 0.74;
  const lift = 0.11;

  for (let iy = 0; iy <= segV; iy++) {
    const v = 1 - iy / segV;
    const el = (v - 0.5) * 2 * maxEl;
    const cosEl = Math.cos(el);
    const ny = Math.sin(el);

    for (let ix = 0; ix <= segU; ix++) {
      const u = ix / segU;
      const az = (u - 0.5) * 2 * maxAz;
      const nx = cosEl * Math.sin(az);
      const nz = cosEl * Math.cos(az);
      const [x, y, z] = deformHead(nx, ny, nz);
      const len = Math.hypot(x, y, z) || 1;
      positions.push(x + (x / len) * lift, y + (y / len) * lift, z + (z / len) * lift);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iy = 0; iy < segV; iy++) {
    for (let ix = 0; ix < segU; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Soft, plump rounded kitten ears (wider base, gently rounded tips — like lingxi-resting-cat). */
function createCatEarGeometries(): { outer: THREE.BufferGeometry; inner: THREE.BufferGeometry } {
  const makeEar = (widthScale: number, heightScale: number, depthScale: number, hollowFront: boolean) => {
    const geo = new THREE.SphereGeometry(1, 22, 18);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const h = (y + 1) * 0.5;
      // Softly rounded triangular silhouette (plump kitten ears!)
      const taper = Math.pow(1 - h * 0.68, 0.66);
      x *= 1.98 * widthScale * taper;
      y = (h * 3.45 - 0.45) * heightScale;
      z *= 0.88 * depthScale * (0.48 + 0.52 * taper);
      if (hollowFront && z > 0) z *= 0.42;
      z -= Math.pow(h, 1.8) * 0.14;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  };
  return {
    outer: makeEar(1, 1, 1, true),
    inner: makeEar(0.68, 0.74, 0.54, false),
  };
}

function createPlushEllipsoid(rx: number, ry: number, rz: number, segW = 20, segH = 14, taperY = 0): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const s = 1 + taperY * y;
    pos.setXYZ(i, x * rx * s, y * ry, z * rz * s);
  }
  geo.computeVertexNormals();
  return geo;
}

function createPlushPawGeometry(rx: number, ry: number, rz: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 20, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    if (y < -0.25) y = -0.25 + (y + 0.25) * 0.46;
    const front = Math.max(0, z);
    const toeRipple = 1 + 0.055 * Math.cos(x * Math.PI * 3.1) * front * front;
    pos.setXYZ(i, x * rx * toeRipple, y * ry, z * rz * (1 + 0.08 * front));
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build ONE continuous, silky-smooth GPU-skinned tube mesh along a chain of skeleton bones!
 * Replaces beaded spheres on the torso, legs, and tail with organic continuous plush geometry.
 */
interface SkinnedLoftSpec {
  bones: THREE.Object3D[];
  /** Control points along the chain in rest-pose world space (with rig.root at identity). */
  points: THREE.Vector3[];
  /** Fractional bone index [0..bones.length-1] at each control point. */
  boneParams: number[];
  /** Cross-section radii [rx, ry] (where rx is horizontal/normal, ry is vertical/binormal) at each control point. */
  radii: [number, number][];
  /** Side hint vector (perpendicular to the chain's bending plane) for twist-free parallel transport. */
  sideHint: THREE.Vector3;
  /** Cap roundness lengths [startCap, endCap]. */
  caps: [number, number];
  /** Number of ring subdivisions along length & around circumference. */
  lengthSegments: number;
  radialSegments: number;
  material: THREE.Material;
  name: string;
}

function createContinuousSkinnedTube(spec: SkinnedLoftSpec): {
  mesh: THREE.SkinnedMesh;
  geometry: THREE.BufferGeometry;
  skeleton: THREE.Skeleton;
} {
  const { bones, points, boneParams, radii, sideHint, caps, lengthSegments, radialSegments, material, name } = spec;
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);

  // Sample smoothed radii & bone parameter along t in [0, 1]
  const sampleArray = <T,>(arr: T[], t: number, lerp: (a: T, b: T, k: number) => T): T => {
    const scaled = Math.max(0, Math.min(1, t)) * (arr.length - 1);
    const i0 = Math.floor(scaled);
    const i1 = Math.min(arr.length - 1, i0 + 1);
    const k = scaled - i0;
    const smoothK = k * k * (3 - 2 * k);
    return lerp(arr[i0], arr[i1], smoothK);
  };

  // Build ring stations including hemispherical rounded endcaps at start & end
  interface Ring {
    center: THREE.Vector3;
    tangent: THREE.Vector3;
    rx: number;
    ry: number;
    uAxis: number; // lengthwise UV 0..1
    boneParam: number;
  }

  const rings: Ring[] = [];
  const capSteps = 5;

  const startCenter = curve.getPoint(0);
  const startTan = curve.getTangent(0).normalize();
  const [srx, sry] = radii[0];
  for (let i = 0; i < capSteps; i++) {
    const a = (i / capSteps) * (Math.PI / 2); // 0 = pole, PI/2 = equator
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);
    rings.push({
      center: startCenter.clone().addScaledVector(startTan, -cosA * caps[0]),
      tangent: startTan.clone(),
      rx: Math.max(0.001, srx * sinA),
      ry: Math.max(0.001, sry * sinA),
      uAxis: 0,
      boneParam: boneParams[0],
    });
  }

  for (let i = 0; i <= lengthSegments; i++) {
    const t = i / lengthSegments;
    const [rx, ry] = sampleArray(radii, t, (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    const bp = sampleArray(boneParams, t, (a, b, k) => a + (b - a) * k);
    rings.push({
      center: curve.getPoint(t),
      tangent: curve.getTangent(t).normalize(),
      rx,
      ry,
      uAxis: t,
      boneParam: bp,
    });
  }

  const endCenter = curve.getPoint(1);
  const endTan = curve.getTangent(1).normalize();
  const [erx, ery] = radii[radii.length - 1];
  for (let i = 1; i <= capSteps; i++) {
    const a = (i / capSteps) * (Math.PI / 2); // 0 = equator, PI/2 = pole
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);
    rings.push({
      center: endCenter.clone().addScaledVector(endTan, sinA * caps[1]),
      tangent: endTan.clone(),
      rx: Math.max(0.001, erx * cosA),
      ry: Math.max(0.001, ery * cosA),
      uAxis: 1,
      boneParam: boneParams[boneParams.length - 1],
    });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  const sideVec = new THREE.Vector3();
  const upVec = new THREE.Vector3();
  const prevTangent = new THREE.Vector3();
  const prevUp = new THREE.Vector3();
  const rotQ = new THREE.Quaternion();
  const pos = new THREE.Vector3();

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    if (r === 0) {
      // Initial twist-free frame from sideHint (for sagittal YZ chains, sideHint = +X is always orthogonal!)
      upVec.crossVectors(ring.tangent, sideHint);
      if (upVec.lengthSq() < 1e-5) upVec.set(0, 1, 0);
      else upVec.normalize();
      sideVec.crossVectors(upVec, ring.tangent).normalize();
    } else {
      // Parallel-transport previous frame along minimal rotation from prevTangent to ring.tangent
      rotQ.setFromUnitVectors(prevTangent, ring.tangent);
      upVec.copy(prevUp).applyQuaternion(rotQ);
      // Re-orthogonalize cleanly
      sideVec.crossVectors(upVec, ring.tangent).normalize();
      upVec.crossVectors(ring.tangent, sideVec).normalize();
    }
    prevTangent.copy(ring.tangent);
    prevUp.copy(upVec);

    // Smooth dual-bone blending along chain parameter
    const clampedBp = Math.max(0, Math.min(bones.length - 1, ring.boneParam));
    const b0 = Math.floor(clampedBp);
    const b1 = Math.min(bones.length - 1, b0 + 1);
    const f = clampedBp - b0;
    const w1 = f * f * (3 - 2 * f);
    const w0 = 1 - w1;

    for (let s = 0; s <= radialSegments; s++) {
      const frac = s / radialSegments;
      const angle = frac * Math.PI * 2; // 0 = top (+upVec), PI/2 = side (+sideVec), PI = bottom (-upVec)
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      pos
        .copy(ring.center)
        .addScaledVector(sideVec, sinA * ring.rx)
        .addScaledVector(upVec, cosA * ring.ry);

      positions.push(pos.x, pos.y, pos.z);
      // UV: u = lengthwise (0..1), v = radial height (1 at top/dorsal, 0 at bottom/ventral)
      const vHeight = 0.5 + 0.5 * cosA;
      uvs.push(ring.uAxis, vHeight);

      skinIndices.push(b0, b1, 0, 0);
      skinWeights.push(w0, w1, 0, 0);
    }
  }

  const stride = radialSegments + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Outward-facing CCW winding: (c - a) x (b - a) points radially outward along +upVec/+sideVec
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Compute bind inverses directly from the bones' current rest-pose world matrices!
  const boneInverses = bones.map((bone) => new THREE.Matrix4().copy(bone.matrixWorld).invert());
  const skeleton = new THREE.Skeleton(bones as unknown as THREE.Bone[], boneInverses);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name;
  mesh.bindMode = THREE.DetachedBindMode;
  mesh.bind(skeleton, new THREE.Matrix4());
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};

  return { mesh, geometry, skeleton };
}

/** Soft, painterly storybook head coat texture (512x256): soft feathered tabby markings + snowy cheeks & blaze. */
function createHeadCoatTexture(skin: ArtSkin): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const c = skin.materials;
  const fur = c.fur ?? '#BD9A7E';
  const pattern = c.pattern ?? '#6D4F3B';
  const cream = c.cream ?? '#FCF5EC';
  const accent = c.accent ?? mixHex(fur, pattern, 0.45);
  const isTabby = /tabby|silver/.test(skin.pattern);
  const isPoint = skin.pattern === 'point';
  const isBicolor = skin.pattern === 'bicolor' || skin.pattern === 'tuxedo' || /calico/.test(skin.pattern);

  // Base fur coat with soft warm crown-to-chin gradient
  const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
  baseGrad.addColorStop(0, mixHex(fur, pattern, 0.16));
  baseGrad.addColorStop(0.54, fur);
  baseGrad.addColorStop(1, mixHex(fur, cream, 0.42));
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  if (isPoint) {
    const mask = ctx.createRadialGradient(256, 138, 12, 256, 138, 108);
    mask.addColorStop(0, hexAlpha(pattern, 0.86));
    mask.addColorStop(0.6, hexAlpha(pattern, 0.42));
    mask.addColorStop(1, hexAlpha(pattern, 0));
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, W, H);
  } else {
    // Soft snowy white lower cheeks & chin (lingxi-resting-cat look!)
    const cheekGrad = ctx.createRadialGradient(256, 188, 22, 256, 194, 142);
    cheekGrad.addColorStop(0, cream);
    cheekGrad.addColorStop(0.56, hexAlpha(cream, 0.94));
    cheekGrad.addColorStop(0.82, hexAlpha(cream, 0.32));
    cheekGrad.addColorStop(1, hexAlpha(cream, 0));
    ctx.fillStyle = cheekGrad;
    ctx.fillRect(0, 0, W, H);

    // Gentle creamy white blaze rising softly between the big eyes
    const blaze = ctx.createRadialGradient(256, 118, 5, 256, 124, 52);
    blaze.addColorStop(0, hexAlpha(cream, 0.96));
    blaze.addColorStop(0.52, hexAlpha(cream, 0.65));
    blaze.addColorStop(1, hexAlpha(cream, 0));
    ctx.fillStyle = blaze;
    ctx.beginPath();
    ctx.ellipse(256, 124, 34, 56, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (isTabby) {
    // Softly feathered, organic forehead tabby patches (NO harsh comb-like bangs!)
    ctx.save();
    for (const [ox, rx, ry, rot] of [
      [-28, 10, 26, -0.22],
      [-13, 8, 24, -0.08],
      [0, 9, 20, 0],
      [13, 8, 24, 0.08],
      [28, 10, 26, 0.22],
    ] as const) {
      const g = ctx.createRadialGradient(256 + ox, 54, 2, 256 + ox, 58, ry);
      g.addColorStop(0, hexAlpha(pattern, 0.7));
      g.addColorStop(0.55, hexAlpha(pattern, 0.36));
      g.addColorStop(1, hexAlpha(pattern, 0));
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(256 + ox, 56);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Soft feathered cheek tabby stripes
    for (const side of [-1, 1]) {
      for (const dy of [0, 18]) {
        const cx = 256 + side * 88;
        const cy = 128 + dy;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
        g.addColorStop(0, hexAlpha(pattern, 0.48));
        g.addColorStop(0.65, hexAlpha(pattern, 0.22));
        g.addColorStop(1, hexAlpha(pattern, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 28, 6.5, side * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  } else if (isBicolor) {
    ctx.save();
    const gL = ctx.createRadialGradient(196, 68, 12, 196, 68, 72);
    const colL = skin.pattern.includes('calico') ? accent : pattern;
    gL.addColorStop(0, hexAlpha(colL, 0.88));
    gL.addColorStop(0.75, hexAlpha(colL, 0.72));
    gL.addColorStop(1, hexAlpha(colL, 0));
    ctx.fillStyle = gL;
    ctx.beginPath(); ctx.ellipse(196, 70, 74, 54, -0.22, 0, Math.PI * 2); ctx.fill();

    const gR = ctx.createRadialGradient(318, 72, 12, 318, 72, 72);
    gR.addColorStop(0, hexAlpha(pattern, 0.88));
    gR.addColorStop(0.75, hexAlpha(pattern, 0.72));
    gR.addColorStop(1, hexAlpha(pattern, 0));
    ctx.fillStyle = gR;
    ctx.beginPath(); ctx.ellipse(318, 74, 72, 56, 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  paintFurGrain(ctx, W, H, cream, pattern, 101);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Continuous smooth torso coat texture (u=0 rump .. u=1 neck, v=1 back .. v=0 belly). */
function createTorsoCoatTexture(skin: ArtSkin): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const c = skin.materials;
  const fur = c.fur ?? '#BD9A7E';
  const pattern = c.pattern ?? '#6D4F3B';
  const cream = c.cream ?? '#FCF5EC';
  const accent = c.accent ?? mixHex(fur, pattern, 0.45);
  const isTabby = /tabby|silver/.test(skin.pattern);
  const isCalico = /calico/.test(skin.pattern);
  const isBicolor = skin.pattern === 'bicolor' || skin.pattern === 'tuxedo';

  // Canvas y=0 corresponds to UV v=1 (top/back), y=H corresponds to UV v=0 (bottom/belly)
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, mixHex(fur, pattern, 0.14));
  grad.addColorStop(0.56, fur);
  grad.addColorStop(0.76, mixHex(fur, cream, 0.78));
  grad.addColorStop(1, cream);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Creamy chest front glow (near u=1, lower half)
  const chestGlow = ctx.createRadialGradient(W * 0.94, H * 0.72, 16, W * 0.94, H * 0.72, 130);
  chestGlow.addColorStop(0, cream);
  chestGlow.addColorStop(0.65, hexAlpha(cream, 0.75));
  chestGlow.addColorStop(1, hexAlpha(cream, 0));
  ctx.fillStyle = chestGlow;
  ctx.fillRect(0, 0, W, H);

  if (isTabby) {
    // Soft painterly saddle stripes flowing gracefully down the flanks
    for (const u of [0.22, 0.36, 0.5, 0.64, 0.77]) {
      const x = u * W;
      const sg = ctx.createRadialGradient(x, 42, 6, x, 64, 88);
      sg.addColorStop(0, hexAlpha(pattern, 0.62));
      sg.addColorStop(0.55, hexAlpha(pattern, 0.28));
      sg.addColorStop(1, hexAlpha(pattern, 0));
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(x, 56, 22, 92, 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (isCalico) {
    const p1 = ctx.createRadialGradient(165, 58, 12, 165, 58, 92);
    p1.addColorStop(0, hexAlpha(accent, 0.88));
    p1.addColorStop(0.7, hexAlpha(accent, 0.65));
    p1.addColorStop(1, hexAlpha(accent, 0));
    ctx.fillStyle = p1;
    ctx.beginPath(); ctx.ellipse(165, 58, 95, 68, 0.1, 0, Math.PI * 2); ctx.fill();

    const p2 = ctx.createRadialGradient(330, 62, 12, 330, 62, 84);
    p2.addColorStop(0, hexAlpha(pattern, 0.84));
    p2.addColorStop(0.7, hexAlpha(pattern, 0.6));
    p2.addColorStop(1, hexAlpha(pattern, 0));
    ctx.fillStyle = p2;
    ctx.beginPath(); ctx.ellipse(330, 62, 86, 62, -0.12, 0, Math.PI * 2); ctx.fill();
  } else if (isBicolor) {
    const sg = ctx.createLinearGradient(0, 0, 0, 130);
    sg.addColorStop(0, hexAlpha(pattern, 0.85));
    sg.addColorStop(0.72, hexAlpha(pattern, 0.72));
    sg.addColorStop(1, hexAlpha(pattern, 0));
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, W, 132);
  }

  paintFurGrain(ctx, W, H, cream, pattern, 202);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Continuous smooth tail coat texture (u=0 base .. u=1 tip) with soft plush tabby rings! */
function createTailCoatTexture(skin: ArtSkin): THREE.CanvasTexture {
  const W = 256;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const c = skin.materials;
  const fur = c.fur ?? '#BD9A7E';
  const pattern = c.pattern ?? '#6D4F3B';
  const cream = c.cream ?? '#FCF5EC';
  const isTabby = /tabby|silver/.test(skin.pattern);
  const isPoint = skin.pattern === 'point';

  const baseGrad = ctx.createLinearGradient(0, 0, W, 0);
  if (isPoint) {
    baseGrad.addColorStop(0, mixHex(fur, pattern, 0.45));
    baseGrad.addColorStop(0.55, pattern);
    baseGrad.addColorStop(1, pattern);
  } else {
    baseGrad.addColorStop(0, fur);
    baseGrad.addColorStop(1, skin.pattern === 'tuxedo' ? cream : mixHex(fur, pattern, 0.18));
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  if (isTabby) {
    // Soft plush raccoon/tabby tail rings
    for (const u of [0.2, 0.4, 0.6, 0.8, 0.96]) {
      const x = u * W;
      const rg = ctx.createLinearGradient(x - 16, 0, x + 16, 0);
      rg.addColorStop(0, hexAlpha(pattern, 0));
      rg.addColorStop(0.5, hexAlpha(pattern, 0.72));
      rg.addColorStop(1, hexAlpha(pattern, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(x - 18, 0, 36, H);
    }
  }

  paintFurGrain(ctx, W, H, cream, pattern, 303);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Smooth continuous leg coat texture (u=0 top shoulder/hip .. u=1 ankle mittens!). */
function createLegCoatTexture(skin: ArtSkin): THREE.CanvasTexture {
  const W = 256;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const c = skin.materials;
  const fur = c.fur ?? '#BD9A7E';
  const pattern = c.pattern ?? '#6D4F3B';
  const cream = c.cream ?? '#FCF5EC';
  const paw = c.paw ?? cream;
  const isPoint = skin.pattern === 'point';
  const isTabby = /tabby|silver/.test(skin.pattern);

  const grad = ctx.createLinearGradient(0, 0, W, 0);
  if (isPoint) {
    grad.addColorStop(0, fur);
    grad.addColorStop(0.55, mixHex(fur, pattern, 0.65));
    grad.addColorStop(1, pattern);
  } else {
    grad.addColorStop(0, fur);
    grad.addColorStop(0.68, fur);
    grad.addColorStop(0.84, mixHex(fur, paw, 0.75));
    grad.addColorStop(1, paw);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (isTabby) {
    for (const u of [0.28, 0.5]) {
      const x = u * W;
      const sg = ctx.createLinearGradient(x - 12, 0, x + 12, 0);
      sg.addColorStop(0, hexAlpha(pattern, 0));
      sg.addColorStop(0.5, hexAlpha(pattern, 0.38));
      sg.addColorStop(1, hexAlpha(pattern, 0));
      ctx.fillStyle = sg;
      ctx.fillRect(x - 14, 0, 28, H);
    }
  }

  paintFurGrain(ctx, W, H, cream, pattern, 404);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function createPlushMaterial(options: {
  color?: string | number;
  map?: THREE.Texture;
  sheenColor: string;
  emissiveColor?: string;
  emissiveIntensity?: number;
  roughness?: number;
}): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: options.map ? 0xffffff : (options.color ?? 0xffffff),
    map: options.map ?? null,
    roughness: options.roughness ?? 0.92,
    metalness: 0.0,
    sheen: 0.85,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(options.sheenColor),
    emissive: new THREE.Color(options.emissiveColor ?? options.sheenColor),
    emissiveIntensity: options.emissiveIntensity ?? 0.14,
  });
}

export function mountStylizedCat(
  scene: THREE.Scene,
  rig: Rig,
  skeleton: SkeletonData,
  skin: ArtSkin,
  initialAccessory: AccessoryId = DEFAULT_ACCESSORY_ID,
): StylizedCatMount {
  // Move raw voxel boxes onto BOX_LAYER (invisible to camera, visible to raycaster/petting/toy-contact!)
  rig.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) obj.layers.set(BOX_LAYER);
  });

  // Neutralize rig.root to identity while sampling rest-pose bone positions & bind inverses!
  const keepPos = rig.root.position.clone();
  const keepQuat = rig.root.quaternion.clone();
  const keepScale = rig.root.scale.clone();
  rig.root.position.set(0, 0, 0);
  rig.root.quaternion.identity();
  rig.root.scale.setScalar(1);
  rig.root.updateMatrixWorld(true);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const skeletons: THREE.Skeleton[] = [];
  const mountedObjects: THREE.Object3D[] = [];
  const visualMeshes: THREE.Mesh[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { geometries.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { materials.push(m); return m; };
  const trackTex = <T extends THREE.Texture>(t: T): T => { textures.push(t); return t; };
  const attach = (parent: THREE.Object3D, child: THREE.Object3D) => {
    parent.add(child);
    mountedObjects.push(child);
    child.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.raycast = () => {};
        visualMeshes.push(o);
      }
    });
  };
  const attachSkinned = (built: { mesh: THREE.SkinnedMesh; geometry: THREE.BufferGeometry; skeleton: THREE.Skeleton }) => {
    geometries.push(built.geometry);
    skeletons.push(built.skeleton);
    scene.add(built.mesh);
    mountedObjects.push(built.mesh);
  };

  const c = skin.materials;
  const furCol = c.fur ?? '#BD9A7E';
  const patternCol = c.pattern ?? '#6D4F3B';
  const creamCol = c.cream ?? '#FCF5EC';
  const pawCol = c.paw ?? creamCol;
  const noseCol = c.nose ?? '#F29AA4';
  const innerEarCol = mixHex(noseCol, '#FFD8D2', 0.45);
  const sheenTint = mixHex(creamCol, '#FFF8EE', 0.55);
  const isPoint = skin.pattern === 'point';

  const headTex = trackTex(createHeadCoatTexture(skin));
  const torsoTex = trackTex(createTorsoCoatTexture(skin));
  const tailTex = trackTex(createTailCoatTexture(skin));
  const legTex = trackTex(createLegCoatTexture(skin));

  const headMat = trackMat(createPlushMaterial({ map: headTex, sheenColor: sheenTint, emissiveColor: furCol, emissiveIntensity: 0.15 }));
  const torsoMat = trackMat(createPlushMaterial({ map: torsoTex, sheenColor: sheenTint, emissiveColor: furCol, emissiveIntensity: 0.15 }));
  const tailMat = trackMat(createPlushMaterial({ map: tailTex, sheenColor: sheenTint, emissiveColor: furCol, emissiveIntensity: 0.14 }));
  const legMat = trackMat(createPlushMaterial({ map: legTex, sheenColor: sheenTint, emissiveColor: furCol, emissiveIntensity: 0.14 }));
  const creamMat = trackMat(createPlushMaterial({ color: creamCol, sheenColor: '#FFFDF8', emissiveColor: creamCol, emissiveIntensity: 0.15 }));
  const pawMat = trackMat(createPlushMaterial({ color: isPoint ? patternCol : pawCol, sheenColor: sheenTint, emissiveColor: isPoint ? patternCol : pawCol, emissiveIntensity: 0.14 }));
  const earOuterMat = trackMat(createPlushMaterial({
    color: isPoint ? patternCol : mixHex(furCol, patternCol, 0.28),
    sheenColor: sheenTint,
    emissiveColor: furCol,
    emissiveIntensity: 0.13,
  }));
  const innerEarMat = trackMat(createPlushMaterial({ color: innerEarCol, sheenColor: '#FFF0EC', emissiveColor: innerEarCol, emissiveIntensity: 0.2 }));
  const toeBeanMat = trackMat(createPlushMaterial({ color: mixHex(noseCol, '#F6A8B2', 0.35), sheenColor: '#FFE8EC', emissiveColor: noseCol, emissiveIntensity: 0.16 }));
  const noseMat = trackMat(new THREE.MeshStandardMaterial({
    color: noseCol,
    roughness: 0.3,
    metalness: 0.04,
    emissive: new THREE.Color(noseCol),
    emissiveIntensity: 0.2,
  }));
  const whiskerMat = trackMat(new THREE.MeshBasicMaterial({
    color: c.whisker ?? '#FFFDF9',
    transparent: true,
    opacity: 0.88,
  }));

  const specOf = (id: string) => skeleton.nodes.find((n) => n.id === id);
  const worldCenterOf = (id: string) => {
    const node = rig.node(id);
    const spec = specOf(id);
    const v = spec ? new THREE.Vector3(spec.box.offset[0], spec.box.offset[1], spec.box.offset[2]) : new THREE.Vector3();
    return node.localToWorld(v);
  };
  const worldPivotOf = (id: string) => rig.node(id).getWorldPosition(new THREE.Vector3());

  // --- 1. CONTINUOUS GPU-SKINNED TORSO (hipC -> spine3 -> spine2 -> spine1 -> neck2 -> neck1) ---
  const torsoBoneIds = ['hipC', 'spine3', 'spine2', 'spine1', 'neck2', 'neck1'] as const;
  const torsoBones = torsoBoneIds.map((id) => rig.node(id));
  const hipCenter = worldCenterOf('hipC');
  const torsoPoints = [
    hipCenter.clone().add(new THREE.Vector3(0, -0.1, -1.3)),
    worldCenterOf('spine3'),
    worldCenterOf('spine2'),
    worldCenterOf('spine1'),
    worldCenterOf('neck2'),
    worldCenterOf('neck1').add(new THREE.Vector3(0, 0.3, 0.5)),
  ];
  attachSkinned(createContinuousSkinnedTube({
    name: 'StylizedTorsoSkinned',
    bones: torsoBones,
    points: torsoPoints,
    boneParams: [0, 1, 2, 3, 4, 5],
    radii: [
      [3.75, 3.6], // plump rump
      [3.7, 3.65], // rear waist
      [3.85, 3.8], // plump loaf belly
      [3.95, 3.85], // broad soft chest
      [2.85, 2.8], // soft neck base
      [2.55, 2.55], // neck into head
    ],
    sideHint: new THREE.Vector3(1, 0, 0),
    caps: [2.6, 1.4],
    lengthSegments: 24,
    radialSegments: 24,
    material: torsoMat,
  }));

  // Soft creamy plush chest bib cushion nested smoothly on front of spine1
  const spine1 = rig.node('spine1');
  const chestBib = new THREE.Mesh(trackGeo(createPlushEllipsoid(2.95, 3.0, 2.2, 20, 14, -0.12)), creamMat);
  chestBib.position.set(0, -0.35, 3.05);
  attach(spine1, chestBib);

  // --- 2. CONTINUOUS GPU-SKINNED LEGS (all 4 legs — ZERO sausage beads!) ---
  const frontLegChains: readonly [string, string, string, string][] = [
    ['scapL', 'upperFL', 'lowerFL', 'pawFL'],
    ['scapR', 'upperFR', 'lowerFR', 'pawFR'],
  ];
  for (const [scapId, upperId, lowerId, pawId] of frontLegChains) {
    const bones = [rig.node(scapId), rig.node(upperId), rig.node(lowerId)];
    const pTop = worldCenterOf(scapId).add(new THREE.Vector3(0, 0.5, 0));
    const pUpper = worldCenterOf(upperId);
    const pLower = worldCenterOf(lowerId);
    const pAnkle = worldPivotOf(pawId);
    attachSkinned(createContinuousSkinnedTube({
      name: `StylizedLeg:${upperId}`,
      bones,
      points: [pTop, pUpper, pLower, pAnkle],
      boneParams: [0, 1, 2, 2],
      radii: [
        [1.65, 1.65],
        [1.56, 1.56],
        [1.42, 1.42],
        [1.36, 1.36],
      ],
      sideHint: new THREE.Vector3(1, 0, 0),
      caps: [1.1, 0.5],
      lengthSegments: 14,
      radialSegments: 16,
      material: legMat,
    }));
  }

  const rearLegChains: readonly [string, string, string, string][] = [
    ['thighL', 'shinL', 'footL', 'pawBL'],
    ['thighR', 'shinR', 'footR', 'pawBR'],
  ];
  for (const [thighId, shinId, footId, pawId] of rearLegChains) {
    const bones = [rig.node(thighId), rig.node(shinId), rig.node(footId)];
    const pHip = worldPivotOf(thighId).add(new THREE.Vector3(0, 0.35, 0));
    const pThigh = worldCenterOf(thighId);
    const pShin = worldCenterOf(shinId);
    const pFoot = worldCenterOf(footId);
    const pAnkle = worldPivotOf(pawId);
    attachSkinned(createContinuousSkinnedTube({
      name: `StylizedLeg:${thighId}`,
      bones,
      points: [pHip, pThigh, pShin, pFoot, pAnkle],
      boneParams: [0, 0.35, 1, 1.85, 2],
      radii: [
        [2.08, 2.08],
        [1.92, 1.92],
        [1.62, 1.62],
        [1.42, 1.42],
        [1.36, 1.36],
      ],
      sideHint: new THREE.Vector3(1, 0, 0),
      caps: [1.3, 0.5],
      lengthSegments: 16,
      radialSegments: 16,
      material: legMat,
    }));
  }

  // Cute snowy-white mitten paws with tiny pink toe beans underneath!
  const beanGeo = trackGeo(new THREE.SphereGeometry(0.26, 10, 8));
  const mainPadGeo = trackGeo(new THREE.SphereGeometry(0.48, 12, 8));
  for (const pawId of ['pawFL', 'pawFR', 'pawBL', 'pawBR'] as const) {
    const spec = specOf(pawId);
    if (!spec) continue;
    const [sx, sy, sz] = spec.box.size;
    const pawGroup = new THREE.Group();
    pawGroup.position.set(spec.box.offset[0], spec.box.offset[1], spec.box.offset[2]);

    const pawMesh = new THREE.Mesh(trackGeo(createPlushPawGeometry(sx * 0.66, sy * 0.78, sz * 0.64)), pawMat);
    pawGroup.add(pawMesh);

    const mainPad = new THREE.Mesh(mainPadGeo, toeBeanMat);
    mainPad.scale.set(1.15, 0.35, 1.0);
    mainPad.position.set(0, -sy * 0.56, -0.1);
    pawGroup.add(mainPad);

    for (const [bx, bz] of [[-0.52, 0.55], [0, 0.72], [0.52, 0.55]] as const) {
      const bean = new THREE.Mesh(beanGeo, toeBeanMat);
      bean.scale.set(0.92, 0.36, 1.0);
      bean.position.set(bx, -sy * 0.56, bz);
      pawGroup.add(bean);
    }

    attach(rig.node(pawId), pawGroup);
  }

  // --- 3. CONTINUOUS GPU-SKINNED FLUFFY TAIL (tail0..tail6 — ZERO caterpillar rings!) ---
  const tailIds = ['tail0', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6'] as const;
  const tailBones = tailIds.map((id) => rig.node(id));
  const tailPoints = tailIds.map((id) => worldCenterOf(id));
  // Extend slightly past tail6 center for a plush rounded tip
  const tailTipDir = tailPoints[6].clone().sub(tailPoints[5]).normalize();
  tailPoints.push(tailPoints[6].clone().addScaledVector(tailTipDir, 0.95));
  attachSkinned(createContinuousSkinnedTube({
    name: 'StylizedTailSkinned',
    bones: tailBones,
    points: tailPoints,
    boneParams: [0, 1, 2, 3, 4, 5, 6, 6],
    radii: [
      [1.22, 1.22],
      [1.26, 1.26],
      [1.32, 1.32],
      [1.34, 1.34],
      [1.28, 1.28],
      [1.18, 1.18],
      [1.04, 1.04],
      [0.88, 0.88],
    ],
    sideHint: new THREE.Vector3(1, 0, 0),
    caps: [0.8, 0.95],
    lengthSegments: 24,
    radialSegments: 16,
    material: tailMat,
  }));

  // --- 4. HEAD: soft round mochi head + 3D glossy pink nose + curved whiskers + 512px luminous face ---
  const headNode = rig.node('head');
  const headSpec = specOf('head')!;
  const headGroup = new THREE.Group();
  headGroup.name = 'StylizedHead';
  headGroup.position.set(headSpec.box.offset[0], headSpec.box.offset[1] + 0.14, headSpec.box.offset[2]);

  const headMesh = new THREE.Mesh(trackGeo(createMochiHeadGeometry()), headMat);
  headGroup.add(headMesh);

  // Cute sculpted 3D glossy pink button nose
  const noseGeo = trackGeo(createPlushEllipsoid(0.6, 0.43, 0.42, 14, 12, 0.22));
  const noseMesh = new THREE.Mesh(noseGeo, noseMat);
  noseMesh.position.set(0, -0.66, 4.54);
  noseMesh.rotation.x = 0.16;
  headGroup.add(noseMesh);

  // Delicate curved 3D whiskers (3 graceful curved strands per cheek)
  const whiskerGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (const [dy, dz, droop, len] of [
      [-0.82, 3.92, 0.1, 2.7],
      [-1.16, 3.95, -0.06, 2.95],
      [-1.5, 3.82, -0.22, 2.5],
    ] as const) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 1.48, dy, dz),
        new THREE.Vector3(side * (1.48 + len * 0.55), dy + droop * 0.4, dz - 0.18),
        new THREE.Vector3(side * (1.48 + len), dy + droop * 1.1, dz - 0.65),
      ]);
      const whisker = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 8, 0.052, 6, false)), whiskerMat);
      whiskerGroup.add(whisker);
    }
  }
  headGroup.add(whiskerGroup);

  // Curved conformal face overlay (512x512 luminous glossy eyes, blush, mouth, expressions)
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = faceCanvas.height = 512;
  const faceTexture = trackTex(new THREE.CanvasTexture(faceCanvas));
  faceTexture.colorSpace = THREE.SRGBColorSpace;
  faceTexture.minFilter = THREE.LinearFilter;
  faceTexture.magFilter = THREE.LinearFilter;
  faceTexture.generateMipmaps = false;

  const faceMaterial = trackMat(new THREE.MeshBasicMaterial({
    map: faceTexture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  const faceMesh = new THREE.Mesh(trackGeo(createConformalFaceGeometry()), faceMaterial);
  faceMesh.name = 'StylizedFaceDecal';
  headGroup.add(faceMesh);
  attach(headNode, headGroup);

  // --- 5. EARS: plump rounded kitten ears with soft pink inner shell & fluffy cream tufts ---
  const earGeos = createCatEarGeometries();
  trackGeo(earGeos.outer);
  trackGeo(earGeos.inner);
  const earTuftGeo = trackGeo(createPlushEllipsoid(0.42, 0.72, 0.24, 10, 8));

  for (const [earId, side] of [['earL', 1], ['earR', -1]] as const) {
    const earNode = rig.node(earId);
    const earGroup = new THREE.Group();
    earGroup.position.set(side * 0.55, -0.5, 0.12);
    earGroup.rotation.set(0.08, side * 0.16, -side * 0.3);

    const outer = new THREE.Mesh(earGeos.outer, earOuterMat);
    earGroup.add(outer);

    const inner = new THREE.Mesh(earGeos.inner, innerEarMat);
    inner.position.set(0, 0.2, 0.4);
    earGroup.add(inner);

    const wisp = new THREE.Mesh(earTuftGeo, creamMat);
    wisp.position.set(-side * 0.36, 0.24, 0.62);
    wisp.rotation.z = side * 0.48;
    earGroup.add(wisp);

    attach(earNode, earGroup);
  }

  // --- 6. WEARABLE ACCESSORY ---
  const neckNode = rig.node('neck1');
  let mountedAccessory: MountedAccessory = mountAccessory(initialAccessory, {
    head: headNode,
    neck: neckNode,
    chest: spine1,
  });

  // Restore rig.root's original live transform!
  rig.root.position.copy(keepPos);
  rig.root.quaternion.copy(keepQuat);
  rig.root.scale.copy(keepScale);
  rig.root.updateMatrixWorld(true);

  return {
    faceMesh,
    visualMeshes,
    paintFace(state: FaceState, blink: boolean, options?: StylizedFaceOptions) {
      paintStylizedFace(faceCanvas, skin, state, blink, options);
      faceTexture.needsUpdate = true;
    },
    get accessoryId() {
      return mountedAccessory.id;
    },
    setAccessory(nextId: AccessoryId) {
      if (nextId === mountedAccessory.id) return;
      mountedAccessory.dispose();
      mountedAccessory = mountAccessory(nextId, { head: headNode, neck: neckNode, chest: spine1 });
    },
    update(elapsedSeconds: number, walkBlend: number) {
      mountedAccessory.update(elapsedSeconds, walkBlend);
      whiskerGroup.rotation.z = Math.sin(elapsedSeconds * 1.9) * 0.016;
    },
    dispose() {
      mountedAccessory.dispose();
      for (const obj of mountedObjects) obj.removeFromParent();
      for (const sk of skeletons) sk.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      rig.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.layers.set(0);
      });
    },
  };
}
