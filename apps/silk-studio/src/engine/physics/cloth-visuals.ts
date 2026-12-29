import * as THREE from 'three';
import type { StandardHumanoidRig } from '../rig/humanoid.ts';
import type { CapsuleSpec, SilkWasmPhysics } from './wasm-bridge.ts';
import type { HosieryStyle } from '../types.ts';

/**
 * Ported from FoldedHose.shader (Assets/Resources/Stockings/FoldedHose.shader):
 * Soft double-wall translucent knit shader for the detached 3D stocking bundles on the floor.
 */
const FOLDED_VERT = /* glsl */ `
varying vec3 vNormalWS;
varying vec3 vViewWS;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalWS = normalize(mat3(modelMatrix) * normal);
  vViewWS = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FOLDED_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uDye;
uniform vec3 uTrim;
uniform float uDensity;
uniform float uGloss;
uniform float uFocus;
uniform vec3 uLightDir;
varying vec3 vNormalWS;
varying vec3 vViewWS;
varying vec2 vUv;

void main() {
  vec3 V = normalize(vViewWS);
  vec3 N = normalize(vNormalWS);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);
  float facing = clamp(dot(N, V), 0.0, 1.0);
  float wrap = smoothstep(-0.6, 0.86, dot(N, L));
  vec3 H = normalize(V + L);
  float spec = pow(max(dot(N, H), 0.0), 18.0) * uGloss * (0.25 + 0.5 * wrap);
  float rim = pow(1.0 - facing, 2.2) * 0.16;
  float edge = 1.0 - smoothstep(0.0, 0.12, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  float layers = 1.65;
  float depth = mix(0.35, 2.2, uDensity) * (1.0 + 0.25 * edge);
  float alpha = clamp(1.0 - exp2(-depth * inversesqrt(0.21 + 0.79 * facing * facing) * layers), 0.0, 0.96);
  vec3 col = uDye * mix(vec3(0.56, 0.54, 0.72), vec3(1.0, 0.97, 1.0), wrap);
  col += mix(vec3(0.92, 0.85, 1.0), uTrim, 0.3) * (spec + rim);
  col += uFocus * vec3(0.14, 0.08, 0.06);
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * Ported from Yarn.shader (Assets/Resources/Stockings/Yarn.shader):
 * 3D frayed yarn fibers & rolled tear-rim strands attached to torn stocking openings.
 */
const YARN_VERT = /* glsl */ `
uniform float uTime;
varying float vFade;
void main() {
  vFade = uv.y;
  vec3 p = position;
  // Subtle micro-flutter on dangling severed fibers
  float sway = sin(uTime * 5.2 + position.y * 42.0 + position.x * 28.0) * 0.0022 * uv.y;
  p.x += sway;
  p.z += sway * 0.6;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const YARN_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uYarnDye;
uniform float uDensity;
varying float vFade;
void main() {
  float alpha = (1.0 - vFade * 0.75) * (0.45 + 0.5 * uDensity);
  vec3 col = uYarnDye * (0.72 + 0.35 * (1.0 - vFade));
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * 120Hz Local Subdivided Stocking Patch Material (reads WASM aPatchMeta: x=lift, y=strain)
 */
const PATCH_VERT = /* glsl */ `
attribute vec2 aPatchMeta; // x=liftMask, y=strain
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec2 vMeta;
void main() {
  vMeta = aPatchMeta;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalWS = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PATCH_FRAG = /* glsl */ `
precision highp float;
uniform float uMaskPass;
uniform vec3 uDye;
uniform vec3 uTrim;
uniform float uDensity;
uniform float uGloss;
uniform vec3 uLightDir;
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec2 vMeta;

void main() {
  float lift = smoothstep(0.08, 0.75, vMeta.x);
  if (lift < 0.01) discard;
  if (uMaskPass > 0.5) {
    gl_FragColor = vec4(lift, 0.0, 0.0, 1.0);
    return;
  }
  vec3 N = normalize(vNormalWS);
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(V + L);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float taut = pow(clamp(dot(N, H), 0.0, 1.0), 16.0) * (0.2 + 0.7 * vMeta.y);
  float rim = pow(1.0 - nv, 2.2) * (0.14 + 0.28 * vMeta.y);
  // Sheer tension thinning (more stretched = slightly more translucent, catching crisp specular)
  float alpha = clamp(mix(0.28, 0.85, uDensity) * lift * (1.0 - 0.25 * vMeta.y), 0.0, 0.92);
  vec3 col = uDye * (0.72 + 0.45 * max(dot(N, L), 0.0));
  col += mix(vec3(0.95, 0.92, 1.0), uTrim, 0.3) * (taut * uGloss + rim);
  gl_FragColor = vec4(col, alpha);
}
`;

export interface TearRecord {
  side: -1 | 1;
  u: number;
  y: number;
  radiusU: number;
  radiusY: number;
  angle: number;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _mRootInv = new THREE.Matrix4();

export class ClothAndStockingSystem {
  readonly physics: SilkWasmPhysics;
  readonly rig: StandardHumanoidRig;
  readonly scene: THREE.Scene;

  // Tear 2D Atlas (1024 x 2048, negative leg bottom half, positive leg top half)
  readonly tearCanvas: HTMLCanvasElement;
  readonly tearCtx: CanvasRenderingContext2D;
  readonly tearTexture: THREE.CanvasTexture;
  readonly tears: TearRecord[] = [];

  // 3D TornYarn dangling strands group (parented to character root)
  readonly yarnGroup = new THREE.Group();
  readonly yarnMat: THREE.ShaderMaterial;

  // 120Hz Local Subdivided StockingPatch mesh
  readonly patchRings = 5;
  readonly patchSectors = 16;
  readonly patchCount = 1 + 5 * 16;
  readonly patchGeo: THREE.BufferGeometry;
  readonly patchMat: THREE.ShaderMaterial;
  readonly patchMesh: THREE.Mesh;
  readonly patchScene = new THREE.Scene();
  patchActive = false;
  patchSide: -1 | 1 = 1;
  patchAnchorRoot = new THREE.Vector3();
  patchNormalRoot = new THREE.Vector3(0, 0, 1);

  // 2x Folded 3D Stocking bundles on floor (YaeFoldedStockings)
  readonly foldedMeshes: [THREE.Mesh, THREE.Mesh];
  readonly foldedMat: THREE.ShaderMaterial;
  readonly foldedActive: [boolean, boolean] = [false, false];

  // Pin markers for SkirtSimulation (up to 4 visual pins!)
  readonly pinMarkers: THREE.Mesh[] = [];
  readonly pinWorldPositions: THREE.Vector3[] = [];

  // Debug collider wireframe visualizer
  readonly colliderGroup = new THREE.Group();
  private colliderMeshes: THREE.LineSegments[] = [];

  // Skirt / Outfit staging arrays
  private skirtTargets = new Float32Array(160 * 3);
  private outfitTargets = new Float32Array(160 * 3);
  private lastSkirtPenetrations = 0;

  constructor(physics: SilkWasmPhysics, rig: StandardHumanoidRig, scene: THREE.Scene) {
    this.physics = physics;
    this.rig = rig;
    this.scene = scene;

    // 1. Initialize Skirt XPBD in WASM
    if (rig.skirtNodes.length > 0 && rig.skirtCols > 0) {
      const restArr = new Float32Array(rig.skirtNodes.length * 3);
      for (let i = 0; i < rig.skirtNodes.length; i++) {
        const p = rig.skirtNodes[i].restRootPos;
        restArr[i * 3] = p.x;
        restArr[i * 3 + 1] = p.y;
        restArr[i * 3 + 2] = p.z;
      }
      physics.initSkirt(rig.skirtCols, rig.skirtRows, restArr);
    }

    // 2. Initialize Outfit Spring Chains in WASM
    if (rig.dynamicBones.length > 0) {
      physics.initOutfit(rig.dynamicBones.map((b) => b.param));
    }

    // 3. Tear Atlas canvas
    this.tearCanvas = document.createElement('canvas');
    this.tearCanvas.width = 512;
    this.tearCanvas.height = 1024;
    this.tearCtx = this.tearCanvas.getContext('2d')!;
    this.tearCtx.clearRect(0, 0, 512, 1024);
    this.tearTexture = new THREE.CanvasTexture(this.tearCanvas);
    this.tearTexture.wrapS = THREE.RepeatWrapping;
    this.tearTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.tearTexture.needsUpdate = true;

    // 4. 3D TornYarn group
    this.yarnMat = new THREE.ShaderMaterial({
      vertexShader: YARN_VERT,
      fragmentShader: YARN_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uYarnDye: { value: new THREE.Color(0.16, 0.11, 0.24) },
        uDensity: { value: 0.64 },
      },
    });
    this.yarnGroup.name = 'TornYarn3D';
    rig.root.add(this.yarnGroup);

    // 5. 120Hz Local Subdivided StockingPatch mesh
    this.patchGeo = this.buildPatchGeometry();
    this.patchMat = new THREE.ShaderMaterial({
      vertexShader: PATCH_VERT,
      fragmentShader: PATCH_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uMaskPass: { value: 0 },
        uDye: { value: new THREE.Color(0.16, 0.11, 0.24) },
        uTrim: { value: new THREE.Color(0.88, 0.72, 0.92) },
        uDensity: { value: 0.64 },
        uGloss: { value: 0.56 },
        uLightDir: { value: new THREE.Vector3(0.4, 0.6, 0.7).normalize() },
      },
    });
    this.patchMesh = new THREE.Mesh(this.patchGeo, this.patchMat);
    this.patchMesh.visible = false;
    this.patchMesh.frustumCulled = false;
    this.patchMesh.renderOrder = 8;
    rig.root.add(this.patchMesh);

    // 6. 2x Folded 3D Stocking meshes (9x5 grid matching WASM FOLD_COLS x FOLD_ROWS)
    this.foldedMat = new THREE.ShaderMaterial({
      vertexShader: FOLDED_VERT,
      fragmentShader: FOLDED_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uDye: { value: new THREE.Color(0.16, 0.11, 0.24) },
        uTrim: { value: new THREE.Color(0.88, 0.72, 0.92) },
        uDensity: { value: 0.64 },
        uGloss: { value: 0.56 },
        uFocus: { value: 0 },
        uLightDir: { value: new THREE.Vector3(0.4, 0.6, 0.7).normalize() },
      },
    });
    const makeFoldMesh = (name: string) => {
      const geo = this.buildFoldedGeometry();
      const mesh = new THREE.Mesh(geo, this.foldedMat);
      mesh.name = name;
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    this.foldedMeshes = [makeFoldMesh('FoldedStockingL'), makeFoldMesh('FoldedStockingR')];

    // 7. Skirt Pin visual markers (up to 4)
    const pinGeo = new THREE.SphereGeometry(0.014, 12, 12);
    const pinMat = new THREE.MeshBasicMaterial({ color: 0xffd27d });
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(pinGeo, pinMat);
      m.visible = false;
      scene.add(m);
      this.pinMarkers.push(m);
    }

    // 8. Debug collider wireframes
    this.colliderGroup.visible = false;
    rig.root.add(this.colliderGroup);
  }

  private buildPatchGeometry(): THREE.BufferGeometry {
    const rr = this.patchRings;
    const ss = this.patchSectors;
    const n = this.patchCount;
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const meta = new Float32Array(n * 2);
    const indices: number[] = [];

    for (let s = 0; s < ss; s++) {
      indices.push(0, 1 + s, 1 + ((s + 1) % ss));
    }
    for (let r = 0; r < rr - 1; r++) {
      const a0 = 1 + r * ss;
      const b0 = 1 + (r + 1) * ss;
      for (let s = 0; s < ss; s++) {
        const sn = (s + 1) % ss;
        indices.push(a0 + s, b0 + s, a0 + sn, a0 + sn, b0 + s, b0 + sn);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('aPatchMeta', new THREE.BufferAttribute(meta, 2));
    geo.setIndex(indices);
    return geo;
  }

  private buildFoldedGeometry(): THREE.BufferGeometry {
    const cols = 9;
    const rows = 5;
    const positions = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const indices: number[] = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        uvs[k * 2] = i / (cols - 1);
        uvs[k * 2 + 1] = j / (rows - 1);
        if (i + 1 < cols && j + 1 < rows) {
          indices.push(k, k + cols, k + 1, k + 1, k + cols, k + cols + 1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  applyStyle(style: HosieryStyle | null): void {
    if (!style) return;
    const dye = new THREE.Color(...style.dye);
    const trim = new THREE.Color(...style.trim);
    this.patchMat.uniforms.uDye.value.copy(dye);
    this.patchMat.uniforms.uTrim.value.copy(trim);
    this.patchMat.uniforms.uDensity.value = style.density;
    this.patchMat.uniforms.uGloss.value = style.gloss;
    this.foldedMat.uniforms.uDye.value.copy(dye);
    this.foldedMat.uniforms.uTrim.value.copy(trim);
    this.foldedMat.uniforms.uDensity.value = style.density;
    this.foldedMat.uniforms.uGloss.value = style.gloss;
    this.yarnMat.uniforms.uYarnDye.value.copy(dye);
    this.yarnMat.uniforms.uDensity.value = style.density;
  }

  setLightDir(dir: THREE.Vector3): void {
    this.patchMat.uniforms.uLightDir.value.copy(dir);
    this.foldedMat.uniforms.uLightDir.value.copy(dir);
  }

  setShowColliders(show: boolean): void {
    this.colliderGroup.visible = show;
  }

  /** Begin a 120Hz local subdivided StockingPatch pull at a leg surface point in root space */
  beginStockingPull(
    rootPoint: THREE.Vector3,
    rootNormal: THREE.Vector3,
    side: -1 | 1,
    elasticity = 0.65,
  ): void {
    this.patchActive = true;
    this.patchSide = side;
    this.patchAnchorRoot.copy(rootPoint);
    this.patchNormalRoot.copy(rootNormal).normalize();

    // Construct tangent frame around grab point
    const up = Math.abs(this.patchNormalRoot.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const tangentU = new THREE.Vector3().crossVectors(up, this.patchNormalRoot).normalize();
    const tangentV = new THREE.Vector3().crossVectors(this.patchNormalRoot, tangentU).normalize();

    const radius = 0.075;
    const rest = new Float32Array(this.patchCount * 3);
    const norms = new Float32Array(this.patchCount * 3);

    rest[0] = rootPoint.x + this.patchNormalRoot.x * 0.0012;
    rest[1] = rootPoint.y + this.patchNormalRoot.y * 0.0012;
    rest[2] = rootPoint.z + this.patchNormalRoot.z * 0.0012;
    norms[0] = this.patchNormalRoot.x;
    norms[1] = this.patchNormalRoot.y;
    norms[2] = this.patchNormalRoot.z;

    let idx = 1;
    for (let r = 1; r <= this.patchRings; r++) {
      const frac = r / this.patchRings;
      const rad = frac * radius;
      // Gently curve back along leg cylinder radius (~0.062m)
      const curveBack = -(rad * rad) / 0.14;
      for (let s = 0; s < this.patchSectors; s++) {
        const ang = (s / this.patchSectors) * Math.PI * 2;
        const p = rootPoint
          .clone()
          .addScaledVector(tangentU, Math.cos(ang) * rad)
          .addScaledVector(tangentV, Math.sin(ang) * rad * 1.35)
          .addScaledVector(this.patchNormalRoot, 0.0012 + curveBack);
        rest[idx * 3] = p.x;
        rest[idx * 3 + 1] = p.y;
        rest[idx * 3 + 2] = p.z;
        norms[idx * 3] = this.patchNormalRoot.x;
        norms[idx * 3 + 1] = this.patchNormalRoot.y;
        norms[idx * 3 + 2] = this.patchNormalRoot.z;
        idx++;
      }
    }

    this.physics.initPatch(this.patchRings, this.patchSectors, radius, elasticity, rest, norms);
    this.physics.setPatchGrip(true, rootPoint.x, rootPoint.y, rootPoint.z);
    this.patchMesh.visible = true;
  }

  updateStockingPull(goalRoot: THREE.Vector3): void {
    if (!this.patchActive) return;
    this.physics.setPatchGrip(true, goalRoot.x, goalRoot.y, goalRoot.z);
  }

  endStockingPull(): { torn: boolean } {
    if (!this.patchActive) return { torn: false };
    const torn = this.physics.wasm.patch_is_torn() !== 0;
    this.physics.setPatchGrip(false, this.patchAnchorRoot.x, this.patchAnchorRoot.y, this.patchAnchorRoot.z);
    if (torn) {
      // Convert anchor to leg chart (u, y) and stamp permanent tear + 3D TornYarn strands!
      const side = this.patchSide;
      const ax = side * (0.031 + 0.047 * this.patchAnchorRoot.y);
      const az = -0.013 + 0.05 * this.patchAnchorRoot.y;
      const u = ((Math.atan2(this.patchAnchorRoot.x - ax, this.patchAnchorRoot.z - az) / (Math.PI * 2)) + 1.5) % 1;
      this.addTear({
        side,
        u,
        y: THREE.MathUtils.clamp(this.patchAnchorRoot.y, 0.14, 0.72),
        radiusU: 0.06 + Math.random() * 0.035,
        radiusY: 0.035 + Math.random() * 0.025,
        angle: (Math.random() - 0.5) * 0.6,
      }, this.patchAnchorRoot, this.patchNormalRoot);
    }
    return { torn };
  }

  /** Stamp an irregular laddered stocking tear into the 2D atlas AND generate 3D TornYarn strands */
  addTear(record: TearRecord, worldAnchorRoot?: THREE.Vector3, normalRoot?: THREE.Vector3): void {
    if (this.tears.length >= 10) this.tears.shift();
    this.tears.push(record);
    this.redrawTearAtlas();
    if (worldAnchorRoot && normalRoot) {
      this.spawnTornYarnStrands(worldAnchorRoot, normalRoot);
    }
  }

  undoTear(): void {
    if (this.tears.length === 0) return;
    this.tears.pop();
    this.redrawTearAtlas();
    const lastChild = this.yarnGroup.children[this.yarnGroup.children.length - 1];
    if (lastChild) {
      this.yarnGroup.remove(lastChild);
      (lastChild as THREE.Mesh).geometry?.dispose();
    }
  }

  clearTears(): void {
    this.tears.length = 0;
    this.redrawTearAtlas();
    while (this.yarnGroup.children.length) {
      const c = this.yarnGroup.children[0] as THREE.Mesh;
      this.yarnGroup.remove(c);
      c.geometry?.dispose();
    }
  }

  private redrawTearAtlas(): void {
    const ctx = this.tearCtx;
    const W = this.tearCanvas.width;
    const H = this.tearCanvas.height;
    ctx.clearRect(0, 0, W, H);

    for (const t of this.tears) {
      const cx = t.u * W;
      const halfY = (t.side < 0 ? 0 : 0.5) + THREE.MathUtils.clamp(t.y / 0.95, 0, 0.99) * 0.5;
      const cy = (1 - halfY) * H;
      const rx = t.radiusU * W;
      const ry = t.radiusY * H;

      // Draw wrapped horizontally across U seam
      for (const shift of [-W, 0, W]) {
        ctx.save();
        ctx.translate(cx + shift, cy);
        ctx.rotate(t.angle);

        // Green channel: thickened rolled tear rim
        const rimGrad = ctx.createRadialGradient(0, 0, Math.min(rx, ry) * 0.55, 0, 0, Math.max(rx, ry) * 1.45);
        rimGrad.addColorStop(0, 'rgba(0, 255, 0, 0)');
        rimGrad.addColorStop(0.55, 'rgba(0, 255, 0, 0.95)');
        rimGrad.addColorStop(1, 'rgba(0, 255, 0, 0)');
        ctx.fillStyle = rimGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 1.45, ry * 1.45, 0, 0, Math.PI * 2);
        ctx.fill();

        // Red channel: irregular hole + vertical knit ladder runs
        ctx.fillStyle = 'rgba(255, 0, 0, 1)';
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          const jag = 0.78 + 0.34 * Math.sin(a * 5 + t.u * 23);
          const px = Math.cos(a) * rx * jag;
          const py = Math.sin(a) * ry * jag;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();

        // Vertical ladder runs extending above & below the tear
        ctx.strokeStyle = 'rgba(255, 140, 0, 0.82)';
        ctx.lineWidth = Math.max(2, rx * 0.14);
        for (let s = -1; s <= 1; s++) {
          ctx.beginPath();
          ctx.moveTo(s * rx * 0.38, -ry * 2.2);
          ctx.lineTo(s * rx * 0.38, ry * 2.4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    this.tearTexture.needsUpdate = true;
  }

  /** Build 3D立体 dangling frayed yarn fibers around a tear opening (TornYarn.cs) */
  private spawnTornYarnStrands(anchorRoot: THREE.Vector3, normalRoot: THREE.Vector3): void {
    const up = new THREE.Vector3(0, 1, 0);
    const tanU = new THREE.Vector3().crossVectors(up, normalRoot).normalize();
    const tanV = new THREE.Vector3().crossVectors(normalRoot, tanU).normalize();
    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const strandCount = 14;
    let vBase = 0;
    for (let i = 0; i < strandCount; i++) {
      const ang = (i / strandCount) * Math.PI * 2 + Math.random() * 0.25;
      const start = anchorRoot
        .clone()
        .addScaledVector(tanU, Math.cos(ang) * 0.018)
        .addScaledVector(tanV, Math.sin(ang) * 0.022)
        .addScaledVector(normalRoot, 0.0025);
      const len = 0.014 + Math.random() * 0.024;
      const width = 0.0011;
      const dir = new THREE.Vector3(
        Math.cos(ang) * 0.35,
        -0.85 - Math.random() * 0.3,
        Math.sin(ang) * 0.35,
      )
        .addScaledVector(normalRoot, 0.45)
        .normalize();
      const sideVec = new THREE.Vector3().crossVectors(dir, normalRoot).normalize().multiplyScalar(width);

      const segs = 4;
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const p = start.clone().addScaledVector(dir, len * f);
        p.y -= f * f * 0.008; // gravity droop
        verts.push(p.x - sideVec.x, p.y - sideVec.y, p.z - sideVec.z);
        verts.push(p.x + sideVec.x, p.y + sideVec.y, p.z + sideVec.z);
        uvs.push(0, f, 1, f);
        if (s < segs) {
          const r0 = vBase + s * 2;
          const r1 = r0 + 2;
          indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
        }
      }
      vBase += (segs + 1) * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const mesh = new THREE.Mesh(geo, this.yarnMat);
    mesh.frustumCulled = false;
    this.yarnGroup.add(mesh);
  }

  /** Spawn a 3D folded loose stocking bundle onto the floor when taken off */
  dropStockingToFloor(side: 0 | 1): void {
    const sign = side === 0 ? -1 : 1;
    const footBone = side === 0 ? this.rig.bones.rightFoot : this.rig.bones.leftFoot;
    const origin = new THREE.Vector3(sign * 0.16, 0.14, 0.14);
    if (footBone) {
      footBone.getWorldPosition(origin);
      origin.x += sign * 0.14;
      origin.y = Math.max(0.12, origin.y + 0.04);
      origin.z += 0.14;
    }
    this.physics.spawnFolded(side, [origin.x, origin.y, origin.z], [sign * 0.32, 0.45, 0.42], 0.005);
    this.foldedActive[side] = true;
    this.foldedMeshes[side].visible = true;
  }

  hideFoldedStocking(side: 0 | 1): void {
    this.physics.hideFolded(side);
    this.foldedActive[side] = false;
    this.foldedMeshes[side].visible = false;
  }

  /** Pin lifted skirt hem with smooth neighbor-pleat spread (ported from SkirtSimulation.cs::Spread) */
  pinSkirtHem(colHint?: number): number {
    if (this.rig.skirtNodes.length === 0) return -1;
    const cols = this.rig.skirtCols;
    const rows = this.rig.skirtRows;
    const pinIdx = this.physics.getSkirtPinCount();
    if (pinIdx >= 4) return -1;
    const col = colHint ?? ((pinIdx * 3 + Math.floor(cols / 4)) % cols);
    const row = Math.max(1, rows - 2);
    const nodeIdx = row * cols + col;
    const node = this.rig.skirtNodes[nodeIdx];
    if (!node) return -1;

    const curPos = this.rig.root.worldToLocal(node.bone.getWorldPosition(new THREE.Vector3()));
    const outward = new THREE.Vector3(curPos.x, 0, curPos.z).normalize();
    const goal = curPos.clone().addScaledVector(outward, 0.14).add(new THREE.Vector3(0, 0.16, 0));
    this.physics.grabSkirt(nodeIdx, goal.x, goal.y, goal.z);
    const slot = this.physics.pinCurrentSkirt();
    if (slot >= 0) {
      const worldPin = this.rig.root.localToWorld(goal.clone());
      this.pinWorldPositions[slot] = worldPin;
      this.pinMarkers[slot].position.copy(worldPin);
      this.pinMarkers[slot].visible = true;
    }
    return slot;
  }

  clearSkirtPins(): void {
    this.physics.clearSkirtPins();
    for (const m of this.pinMarkers) m.visible = false;
    this.pinWorldPositions.length = 0;
  }

  /** Step all 4 WASM physics solvers every frame after animation + IK */
  step(dt: number, elapsed: number): {
    skirtPenetrations: number;
    patchMaxStrain: number;
    patchTorn: boolean;
    activeCapsules: number;
  } {
    this.yarnMat.uniforms.uTime.value = elapsed;
    this.rig.root.updateMatrixWorld(true);
    _mRootInv.copy(this.rig.root.matrixWorld).invert();
    this.rig.root.getWorldQuaternion(_qRootInv).invert();

    // ── Build real-time dynamic leg & torso capsules in root space ─────────
    const b = this.rig.bones;
    const toRoot = (obj: THREE.Object3D | undefined, out: THREE.Vector3): boolean => {
      if (!obj) return false;
      obj.getWorldPosition(out).applyMatrix4(_mRootInv);
      return true;
    };

    const skirtCapsules: CapsuleSpec[] = [];
    const outfitCapsules: CapsuleSpec[] = [];

    if (toRoot(b.leftUpperLeg, _vA) && toRoot(b.leftLowerLeg, _vB)) {
      skirtCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.092, r1: 0.056 });
      if (toRoot(b.leftFoot, _vC)) {
        skirtCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.054, r1: 0.036 });
      }
    }
    if (toRoot(b.rightUpperLeg, _vA) && toRoot(b.rightLowerLeg, _vB)) {
      skirtCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.092, r1: 0.056 });
      if (toRoot(b.rightFoot, _vC)) {
        skirtCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.054, r1: 0.036 });
      }
    }
    if (toRoot(b.hips, _vA)) {
      skirtCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vA.x, by: _vA.y + 0.22, bz: _vA.z, r0: 0.132, r1: 0.098 });
      outfitCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vA.x, by: _vA.y + 0.28, bz: _vA.z, r0: 0.125, r1: 0.105 });
    }
    if (toRoot(b.chest ?? b.spine, _vA) && toRoot(b.head, _vB)) {
      outfitCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.115, r1: 0.098 });
      outfitCapsules.push({ ax: _vB.x, ay: _vB.y + 0.06, az: _vB.z, bx: _vB.x, by: _vB.y + 0.14, bz: _vB.z, r0: 0.105, r1: 0.095 });
    }
    for (const c of skirtCapsules) outfitCapsules.push(c);

    // ── 1. Step Skirt XPBD Solver (60Hz with 2 substeps) ───────────────────
    if (this.rig.skirtNodes.length > 0) {
      const n = this.rig.skirtNodes.length;
      for (let i = 0; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        sn.bone.position.copy(sn.restLocalPos);
        sn.bone.quaternion.copy(sn.restLocalQuat);
      }
      this.rig.root.updateMatrixWorld(true);
      for (let i = 0; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        sn.bone.getWorldPosition(_vA).applyMatrix4(_mRootInv);
        this.skirtTargets[i * 3] = _vA.x;
        this.skirtTargets[i * 3 + 1] = _vA.y;
        this.skirtTargets[i * 3 + 2] = _vA.z;
      }

      this.physics.setSkirtTargets(this.skirtTargets, n);
      this.physics.setSkirtCapsules(skirtCapsules);
      this.physics.stepSkirt(dt, 2);
      const solved = this.physics.readSkirtPositions(n);
      this.lastSkirtPenetrations = this.physics.getSkirtLastPenetrations();

      // Write solved root-space positions back into Hem* bone local positions
      for (let i = this.rig.skirtCols; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        if (!sn.bone.parent) continue;
        _vA.set(solved[i * 3], solved[i * 3 + 1], solved[i * 3 + 2]);
        this.rig.root.localToWorld(_vA);
        sn.bone.parent.worldToLocal(_vA);
        sn.bone.position.copy(_vA);
      }
    }

    // ── 2. Step OutfitDynamics Spring Chains (hair/ribbons/sleeves/bows) ───
    if (this.rig.dynamicBones.length > 0) {
      const n = this.rig.dynamicBones.length;
      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        db.bone.quaternion.copy(db.restLocalQuat);
      }
      this.rig.root.updateMatrixWorld(true);

      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        _vA.copy(db.restDirLocal).multiplyScalar(db.tipLen);
        db.bone.localToWorld(_vA).applyMatrix4(_mRootInv);
        this.outfitTargets[i * 3] = _vA.x;
        this.outfitTargets[i * 3 + 1] = _vA.y;
        this.outfitTargets[i * 3 + 2] = _vA.z;
      }

      this.physics.setOutfitTargets(this.outfitTargets, n);
      this.physics.setOutfitCapsules(outfitCapsules);
      this.physics.stepOutfit(dt);
      const solved = this.physics.readOutfitPositions(n);

      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        db.bone.getWorldPosition(_vA).applyMatrix4(_mRootInv);
        _vB.set(this.outfitTargets[i * 3], this.outfitTargets[i * 3 + 1], this.outfitTargets[i * 3 + 2]).sub(_vA);
        _vC.set(solved[i * 3], solved[i * 3 + 1], solved[i * 3 + 2]).sub(_vA);
        if (_vB.lengthSq() > 1e-6 && _vC.lengthSq() > 1e-6) {
          _vB.normalize();
          _vC.normalize();
          // Enforce OutfitDynamics cone angle cap (prevents sleeve/hair flip during fast 360° spins)
          const cosAng = THREE.MathUtils.clamp(_vB.dot(_vC), -1, 1);
          const ang = Math.acos(cosAng);
          const maxCone = 0.46; // ~26° natural cone excursion
          _qA.setFromUnitVectors(_vB, _vC);
          if (ang > maxCone) {
            _qA.slerp(new THREE.Quaternion(), 1 - maxCone / ang);
          }
          const pq = new THREE.Quaternion();
          if (db.bone.parent) db.bone.parent.getWorldQuaternion(pq);
          pq.premultiply(_qRootInv);
          const pqInv = pq.clone().invert();
          const localDelta = pqInv.multiply(_qA).multiply(pq);
          db.bone.quaternion.premultiply(localDelta).normalize();
        }
      }
    }

    // ── 3. Step 120Hz StockingPatch Solver ─────────────────────────────────
    let patchMaxStrain = 0;
    let patchTorn = false;
    if (this.patchActive) {
      if (skirtCapsules.length > 0) {
        const capIdx = this.patchSide > 0 ? 0 : Math.min(2, skirtCapsules.length - 1);
        this.physics.setPatchLegCapsule(skirtCapsules[capIdx]);
      }
      const res = this.physics.stepPatch(dt);
      patchMaxStrain = res.maxStrain;
      patchTorn = res.torn;

      const posArr = this.physics.readPatchPositions(this.patchCount);
      const metaArr = this.physics.readPatchMeta(this.patchCount);
      const posAttr = this.patchGeo.attributes.position as THREE.BufferAttribute;
      const metaAttr = this.patchGeo.attributes.aPatchMeta as THREE.BufferAttribute;
      let maxLift = 0;
      for (let i = 0; i < this.patchCount; i++) {
        posAttr.setXYZ(i, posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2]);
        const lift = metaArr[i * 4];
        const strain = metaArr[i * 4 + 1];
        if (lift > maxLift) maxLift = lift;
        metaAttr.setXY(i, lift, strain);
      }
      posAttr.needsUpdate = true;
      metaAttr.needsUpdate = true;
      this.patchGeo.computeVertexNormals();

      if (maxLift < 0.015 && !patchTorn) {
        this.patchActive = false;
        this.patchMesh.visible = false;
      }
    }

    // ── 4. Step Folded 3D Stocking Floor Cloths ────────────────────────────
    for (const side of [0, 1] as const) {
      if (!this.foldedActive[side]) continue;
      const verts = this.physics.stepFolded(side, dt);
      const geo = this.foldedMeshes[side].geometry;
      const attr = geo.attributes.position as THREE.BufferAttribute;
      (attr.array as Float32Array).set(verts);
      attr.needsUpdate = true;
      geo.computeVertexNormals();
    }

    // ── 5. Update Debug Collider Wireframes if enabled ─────────────────────
    if (this.colliderGroup.visible) {
      this.syncDebugColliders(outfitCapsules);
    }

    return {
      skirtPenetrations: this.lastSkirtPenetrations,
      patchMaxStrain,
      patchTorn,
      activeCapsules: outfitCapsules.length,
    };
  }

  /** Render the 120Hz StockingPatch lift mask into KnitTransfer RT */
  renderKnitMask(renderer: THREE.WebGLRenderer, camera: THREE.Camera, rt: THREE.WebGLRenderTarget): boolean {
    if (!this.patchActive || !this.patchMesh.visible) return false;
    const prevParent = this.patchMesh.parent;
    this.patchMat.uniforms.uMaskPass.value = 1.0;
    this.patchMesh.updateMatrixWorld(true);
    const savedWorld = this.patchMesh.matrixWorld.clone();

    this.patchScene.add(this.patchMesh);
    this.patchMesh.matrixAutoUpdate = false;
    this.patchMesh.matrix.copy(savedWorld);
    this.patchMesh.matrixWorld.copy(savedWorld);

    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.patchScene, camera);
    renderer.setRenderTarget(null);

    this.patchMesh.matrixAutoUpdate = true;
    this.patchMesh.matrix.identity();
    if (prevParent) prevParent.add(this.patchMesh);
    this.patchMat.uniforms.uMaskPass.value = 0.0;
    return true;
  }

  private syncDebugColliders(capsules: CapsuleSpec[]): void {
    while (this.colliderMeshes.length < capsules.length) {
      const geo = new THREE.EdgesGeometry(new THREE.CapsuleGeometry(1, 1, 4, 8));
      const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x38f2b4, transparent: true, opacity: 0.7 }));
      this.colliderGroup.add(line);
      this.colliderMeshes.push(line);
    }
    for (let i = 0; i < this.colliderMeshes.length; i++) {
      const m = this.colliderMeshes[i];
      if (i >= capsules.length) {
        m.visible = false;
        continue;
      }
      const c = capsules[i];
      m.visible = true;
      const a = new THREE.Vector3(c.ax, c.ay, c.az);
      const b = new THREE.Vector3(c.bx, c.by, c.bz);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const dir = b.clone().sub(a);
      const len = Math.max(0.02, dir.length());
      const r = 0.5 * (c.r0 + c.r1);
      m.position.copy(mid);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      m.scale.set(r, len * 0.5, r);
    }
  }

  dispose(): void {
    this.tearTexture.dispose();
    this.patchGeo.dispose();
    this.patchMat.dispose();
    this.yarnMat.dispose();
    this.foldedMat.dispose();
    for (const fm of this.foldedMeshes) {
      fm.geometry.dispose();
      fm.removeFromParent();
    }
    for (const pm of this.pinMarkers) pm.removeFromParent();
  }
}
