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
  float wrap = smoothstep(-0.55, 0.88, dot(N, L));
  vec3 H = normalize(V + L);
  float spec = pow(max(dot(N, H), 0.0), 16.0) * uGloss * (0.28 + 0.55 * wrap);
  float rim = pow(1.0 - facing, 2.2) * 0.22;
  // Multi-lap folded silk pleats across the bundle surface
  float pleat = 0.5 + 0.5 * sin(vUv.x * 18.85 + sin(vUv.y * 9.42) * 1.4);
  float edge = 1.0 - smoothstep(0.0, 0.14, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  float layers = 2.0 + 0.45 * pleat;
  float depth = mix(0.48, 2.4, uDensity) * (1.0 + 0.25 * edge);
  float alpha = clamp(1.0 - exp2(-depth * inversesqrt(0.20 + 0.80 * facing * facing) * layers), 0.0, 0.96);
  vec3 col = uDye * mix(vec3(0.40, 0.36, 0.56), vec3(1.05, 0.98, 1.08), wrap) * (0.82 + 0.28 * pleat);
  col += mix(vec3(0.86, 0.78, 1.0), uTrim, 0.35) * (spec * 0.55 + rim * 0.35);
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
attribute vec4 aRestChart; // x=rootX, y=rootY, z=rootZ, w=side
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec2 vMeta;
varying vec4 vRestChart;
void main() {
  vMeta = aPatchMeta;
  vRestChart = aRestChart;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalWS = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PATCH_FRAG = /* glsl */ `
precision highp float;
uniform float uMaskPass;
uniform float uPatternId;
uniform vec3 uDye;
uniform vec3 uTrim;
uniform float uDensity;
uniform float uGloss;
uniform vec3 uLightDir;
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec2 vMeta;
varying vec4 vRestChart;

float patchStarMotif(vec2 chart) {
  vec2 g = chart * vec2(8.0, 19.0);
  vec2 cell = abs(fract(g) - 0.5) * 2.0;
  float star = min(cell.x, cell.y) * 4.0 + max(cell.x, cell.y);
  return 1.0 - smoothstep(0.46, 0.58, star);
}

void main() {
  // Smooth organic feathering so the lifted nylon tent merges seamlessly into fitted leg skin (no hard patch edge!)
  float lift = smoothstep(0.08, 0.65, vMeta.x);
  if (lift < 0.01) discard;
  if (uMaskPass > 0.5) {
    // Only clear fitted yarn strictly underneath the lifted cone center (soft radial falloff)
    gl_FragColor = vec4(smoothstep(0.18, 0.78, vMeta.x), 0.0, 0.0, 1.0);
    return;
  }
  vec3 N = normalize(vNormalWS);
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(V + L);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float wrap = smoothstep(-0.45, 0.92, dot(N, L));
  float taut = pow(clamp(dot(N, H), 0.0, 1.0), 16.0) * (0.28 + 0.72 * vMeta.y);
  float rim = pow(1.0 - nv, 2.0) * (0.22 + 0.42 * vMeta.y);

  // Carry the exact leg chart motif (e.g. Keqing 8x19 stars!) onto the lifted stretching tent!
  float side = vRestChart.w < 0.0 ? -1.0 : 1.0;
  vec2 axis = vec2(side * (0.031 + 0.047 * vRestChart.y), -0.013 + 0.05 * vRestChart.y);
  vec2 rv = vRestChart.xz - axis;
  float u = fract(atan(rv.x, rv.y) / 6.2831853 + 0.5);
  float motif = uPatternId < 0.5 ? patchStarMotif(vec2(u, vRestChart.y)) : 0.0;
  vec3 dye = mix(uDye, uTrim, motif * 0.88);

  float path = inversesqrt(0.16 + 0.84 * nv * nv);
  float depth = uDensity * (0.81 + 0.85 * uDensity) * (1.0 - 0.38 * vMeta.y);
  if (uPatternId < 0.5) depth *= 1.25;
  depth = mix(depth, 1.45, motif);
  float feather = smoothstep(0.06, 0.52, vMeta.x);
  float alpha = clamp((1.0 - exp2(-depth * path)) * feather * 0.94, 0.0, 0.92);
  vec3 col = dye * (0.48 + 0.58 * wrap);
  col += mix(vec3(0.86, 0.78, 1.0), uTrim, 0.35) * (taut * uGloss * 0.38 + rim * 0.28);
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
const _qB = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _mRootInv = new THREE.Matrix4();
const _mBoneCur = new THREE.Matrix4();
const _mPatchDelta = new THREE.Matrix4();
const _mPatchDeltaInv = new THREE.Matrix4();

export class ClothAndStockingSystem {
  readonly physics: SilkWasmPhysics;
  readonly rig: StandardHumanoidRig;
  readonly scene: THREE.Scene;

  // Tear 2D Atlas (512 x 1024, negative leg bottom half, positive leg top half)
  readonly tearCanvas: HTMLCanvasElement;
  readonly tearCtx: CanvasRenderingContext2D;
  readonly tearTexture: THREE.CanvasTexture;
  readonly tears: TearRecord[] = [];

  // 3D TornYarn dangling strands group (parented to character root)
  readonly yarnGroup = new THREE.Group();
  readonly yarnMat: THREE.ShaderMaterial;

  // 120Hz Local Subdivided StockingPatch mesh anchored dynamically to moving thigh/calf bone!
  readonly patchRings = 5;
  readonly patchSectors = 16;
  readonly patchCount = 1 + 5 * 16;
  readonly patchGeo: THREE.BufferGeometry;
  readonly patchMat: THREE.ShaderMaterial;
  readonly patchPivot = new THREE.Group();
  readonly patchMesh: THREE.Mesh;
  readonly patchScene = new THREE.Scene();
  patchActive = false;
  patchSide: -1 | 1 = 1;
  patchAnchorRoot = new THREE.Vector3();
  patchNormalRoot = new THREE.Vector3(0, 0, 1);
  private patchBone: THREE.Object3D | null = null;
  private patchGrabBoneRootInv = new THREE.Matrix4();

  // 2x Folded 3D Stocking bundles on floor (YaeFoldedStockings)
  readonly foldedMeshes: [THREE.Mesh, THREE.Mesh];
  readonly foldedMat: THREE.ShaderMaterial;
  readonly foldedActive: [boolean, boolean] = [false, false];

  // Interactive Skirt Hem Grab & Pin markers (up to 4 visual pins!)
  readonly pinMarkers: THREE.Mesh[] = [];
  readonly pinRootPositions: THREE.Vector3[] = [];
  private heldSkirtNode = -1;
  private heldSkirtStartRoot = new THREE.Vector3();
  private heldSkirtWaistRoot = new THREE.Vector3();
  private heldSkirtReach = 0.25;
  private heldSkirtGoalRoot = new THREE.Vector3();

  // Debug collider wireframe visualizer
  readonly colliderGroup = new THREE.Group();
  private colliderMeshes: THREE.LineSegments[] = [];

  // Skirt / Outfit staging arrays (256 supports full 28x7=196 GarmentLayout!)
  private skirtTargets = new Float32Array(256 * 3);
  private outfitTargets = new Float32Array(160 * 3);
  private lastSkirtPenetrations = 0;

  // Interactive Wind & Travelling Gust State (ported 1:1 from SkirtSimulation.cs::UpdateWind + OutfitDynamics.cs!)
  private windEnabled = true;
  private windStrength = 0.20;
  private windYawDeg = 25;
  private windGain = 0.20;
  private gustTimer = 0;
  private gustPeak = 0;
  private skirtRadials: THREE.Vector3[] = [];
  /** Bind-pose tip rest positions in root space for OutfitDynamics.cs::Separate (prevents snapping through limbs!) */
  private dynBindTipsRoot: THREE.Vector3[] = [];
  private dynBindCapsules: CapsuleSpec[] = [];
  private dynChainDepth: number[] = [];
  private dynIsBowknot: boolean[] = [];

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
      for (let c = 0; c < rig.skirtCols; c++) {
        const p = rig.skirtNodes[c].restRootPos;
        this.skirtRadials.push(new THREE.Vector3(p.x, 0, p.z - 0.026).normalize());
      }
    }

    // Record exact bind-pose dynamic tips & limb capsules for OutfitDynamics.cs::Separate rest-side clamping!
    rig.resetToBindPose();
    rig.root.updateMatrixWorld(true);
    _mRootInv.copy(rig.root.matrixWorld).invert();
    const dynBoneSet = new Set(rig.dynamicBones.map((d) => d.bone));
    for (let i = 0; i < rig.dynamicBones.length; i++) {
      const db = rig.dynamicBones[i];
      const tip = db.restDirLocal.clone().multiplyScalar(db.tipLen);
      db.bone.localToWorld(tip).applyMatrix4(_mRootInv);
      this.dynBindTipsRoot.push(tip);
      let depth = 0;
      let cur = db.bone.parent;
      while (cur && dynBoneSet.has(cur)) {
        depth++;
        cur = cur.parent;
      }
      this.dynChainDepth.push(depth);
      this.dynIsBowknot.push(/bowknot|ribbon|ribbonknot|obi/i.test(db.bone.name));
    }
    this.dynBindCapsules = this.buildBindDeflectCapsules();
    rig.resetToShowcasePose();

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
        uPatternId: { value: 0 },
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
    this.patchPivot.name = 'StockingPatchPivot';
    this.patchPivot.matrixAutoUpdate = false;
    this.patchPivot.add(this.patchMesh);
    rig.root.add(this.patchPivot);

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
    const restChart = new Float32Array(n * 4);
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
    geo.setAttribute('aRestChart', new THREE.BufferAttribute(restChart, 4));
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
    const dye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
    const trim = new THREE.Color().setRGB(...style.trim, THREE.SRGBColorSpace);
    this.patchMat.uniforms.uPatternId.value = style.pattern;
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

  /** Configure interactive wind / breeze (drives Skirt XPBD, OutfitDynamics hair/sleeves/coats & gusts!) */
  setWind(enabled: boolean, strength: number, yawDeg = this.windYawDeg): void {
    this.windEnabled = enabled;
    this.windStrength = THREE.MathUtils.clamp(strength, 0, 1.8);
    this.windYawDeg = yawDeg;
  }

  /** Trigger a dramatic 2.4s travelling wind gust impulse */
  triggerGust(peak = 1.65): void {
    this.gustTimer = 2.4;
    this.gustPeak = peak;
  }

  getEffectiveWindStrength(): number {
    const base = this.windEnabled ? this.windStrength : 0;
    if (this.gustTimer <= 0) return base;
    const t = 1 - this.gustTimer / 2.4;
    const env = THREE.MathUtils.smoothstep(t, 0, 0.18) * (1 - THREE.MathUtils.smoothstep(t, 0.36, 1.0));
    return Math.max(base, base + this.gustPeak * env);
  }

  private buildBindDeflectCapsules(): CapsuleSpec[] {
    const caps: CapsuleSpec[] = [];
    const b = this.rig.bones;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();
    const toRoot = (o: THREE.Object3D | undefined, out: THREE.Vector3): boolean => {
      if (!o) return false;
      o.getWorldPosition(out).applyMatrix4(_mRootInv);
      return true;
    };
    if (toRoot(b.leftUpperLeg, pA) && toRoot(b.leftLowerLeg, pB)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pB.x, by: pB.y, bz: pB.z, r0: 0.086, r1: 0.056 });
      if (toRoot(b.leftFoot, pC)) {
        caps.push({ ax: pB.x, ay: pB.y, az: pB.z, bx: pC.x, by: pC.y, bz: pC.z, r0: 0.054, r1: 0.036 });
      }
    }
    if (toRoot(b.rightUpperLeg, pA) && toRoot(b.rightLowerLeg, pB)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pB.x, by: pB.y, bz: pB.z, r0: 0.086, r1: 0.056 });
      if (toRoot(b.rightFoot, pC)) {
        caps.push({ ax: pB.x, ay: pB.y, az: pB.z, bx: pC.x, by: pC.y, bz: pC.z, r0: 0.054, r1: 0.036 });
      }
    }
    if (toRoot(b.hips, pA)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pA.x, by: pA.y + 0.26, bz: pA.z, r0: 0.122, r1: 0.104 });
    }
    if (toRoot(b.chest ?? b.spine, pA) && toRoot(b.head, pB)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pB.x, by: pB.y, bz: pB.z, r0: 0.112, r1: 0.090 });
    }
    if (toRoot(b.leftUpperArm, pA) && toRoot(b.leftLowerArm, pB)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pB.x, by: pB.y, bz: pB.z, r0: 0.056, r1: 0.044 });
    }
    if (toRoot(b.rightUpperArm, pA) && toRoot(b.rightLowerArm, pB)) {
      caps.push({ ax: pA.x, ay: pA.y, az: pA.z, bx: pB.x, by: pB.y, bz: pB.z, r0: 0.056, r1: 0.044 });
    }
    return caps;
  }

  /** Begin a 120Hz local subdivided StockingPatch pull anchored dynamically to the active leg bone */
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

    // Anchor patch pivot onto the active thigh/calf bone so the pulled stocking stays glued
    // to the skin even while breathing, knee-bracing (StockingLegReaction), or dancing!
    this.rig.root.updateMatrixWorld(true);
    _mRootInv.copy(this.rig.root.matrixWorld).invert();
    const b = this.rig.bones;
    const chosenBone =
      rootPoint.y >= 0.45
        ? side > 0
          ? b.leftUpperLeg
          : b.rightUpperLeg
        : side > 0
          ? b.leftLowerLeg
          : b.rightLowerLeg;
    this.patchBone = chosenBone ?? b.hips ?? null;
    if (this.patchBone) {
      _mBoneCur.multiplyMatrices(_mRootInv, this.patchBone.matrixWorld);
      this.patchGrabBoneRootInv.copy(_mBoneCur).invert();
    } else {
      this.patchGrabBoneRootInv.identity();
    }
    this.patchPivot.matrix.identity();
    this.patchPivot.matrixWorldNeedsUpdate = true;

    // Construct tangent frame around grab point
    const up = Math.abs(this.patchNormalRoot.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const tangentU = new THREE.Vector3().crossVectors(up, this.patchNormalRoot).normalize();
    const tangentV = new THREE.Vector3().crossVectors(this.patchNormalRoot, tangentU).normalize();

    const radius = 0.068;
    const rest = new Float32Array(this.patchCount * 3);
    const norms = new Float32Array(this.patchCount * 3);
    const restChartAttr = this.patchGeo.attributes.aRestChart as THREE.BufferAttribute;

    rest[0] = rootPoint.x + this.patchNormalRoot.x * 0.0014;
    rest[1] = rootPoint.y + this.patchNormalRoot.y * 0.0014;
    rest[2] = rootPoint.z + this.patchNormalRoot.z * 0.0014;
    norms[0] = this.patchNormalRoot.x;
    norms[1] = this.patchNormalRoot.y;
    norms[2] = this.patchNormalRoot.z;
    restChartAttr.setXYZW(0, rootPoint.x, rootPoint.y, rootPoint.z, side);

    let idx = 1;
    for (let r = 1; r <= this.patchRings; r++) {
      const frac = r / this.patchRings;
      const rad = frac * radius;
      // Gently hug anatomical leg cylinder radius (~0.062m)
      const curveBack = -(rad * rad) / 0.14;
      for (let s = 0; s < this.patchSectors; s++) {
        const ang = (s / this.patchSectors) * Math.PI * 2;
        const p = rootPoint
          .clone()
          .addScaledVector(tangentU, Math.cos(ang) * rad)
          .addScaledVector(tangentV, Math.sin(ang) * rad * 1.25)
          .addScaledVector(this.patchNormalRoot, 0.0014 + curveBack);
        rest[idx * 3] = p.x;
        rest[idx * 3 + 1] = p.y;
        rest[idx * 3 + 2] = p.z;
        norms[idx * 3] = this.patchNormalRoot.x;
        norms[idx * 3 + 1] = this.patchNormalRoot.y;
        norms[idx * 3 + 2] = this.patchNormalRoot.z;
        restChartAttr.setXYZW(idx, p.x, p.y, p.z, side);
        idx++;
      }
    }
    restChartAttr.needsUpdate = true;

    this.physics.initPatch(this.patchRings, this.patchSectors, radius, elasticity, rest, norms);
    this.physics.setPatchGrip(true, rootPoint.x, rootPoint.y, rootPoint.z);
    this.patchMesh.visible = true;
  }

  private syncPatchPivot(): void {
    if (!this.patchBone) {
      this.patchPivot.matrix.identity();
      return;
    }
    this.rig.root.updateMatrixWorld(true);
    _mRootInv.copy(this.rig.root.matrixWorld).invert();
    _mBoneCur.multiplyMatrices(_mRootInv, this.patchBone.matrixWorld);
    _mPatchDelta.multiplyMatrices(_mBoneCur, this.patchGrabBoneRootInv);
    this.patchPivot.matrix.copy(_mPatchDelta);
    this.patchPivot.matrixWorldNeedsUpdate = true;
  }

  updateStockingPull(goalRoot: THREE.Vector3): void {
    if (!this.patchActive) return;
    this.syncPatchPivot();
    _mPatchDeltaInv.copy(this.patchPivot.matrix).invert();
    _vD.copy(goalRoot).applyMatrix4(_mPatchDeltaInv);
    this.physics.setPatchGrip(true, _vD.x, _vD.y, _vD.z);
  }

  cancelStockingPull(): void {
    this.patchActive = false;
    this.patchMesh.visible = false;
    this.patchBone = null;
    this.physics.setPatchGrip(false, 0, 0, 0);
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
      // Immediately clear the ruptured lift tent so ONLY the authentic jagged tear + 3D TornYarn remains!
      this.patchActive = false;
      this.patchMesh.visible = false;
      this.patchBone = null;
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

    // Authentic jagged multi-lobe stocking rip matching Docs/Demo/stretch.jpg:
    //   R = torn opening (exposes warm procedural bare leg flesh)
    //   G = thickened rolled tear lip around perimeter
    //   B = thin vertical ladder run lines above & below the rip
    for (const t of this.tears) {
      const cx = t.u * W;
      const halfY = (t.side < 0 ? 0 : 0.5) + THREE.MathUtils.clamp(t.y / 0.95, 0, 0.99) * 0.5;
      const cy = (1 - halfY) * H;
      const rx = t.radiusU * W;
      const ry = t.radiusY * H;

      // Deterministic pseudo-random per tear so jagged profile is organic & stable
      let seed = Math.floor((t.u * 997 + t.y * 571 + (t.side > 0 ? 31 : 7)) * 1000) >>> 0;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      const pts: [number, number][] = [];
      const steps = 28;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const lobe = 0.72 + 0.36 * Math.sin(a * 3 + t.angle * 4) + 0.24 * Math.cos(a * 7 - 0.8);
        const tooth = 0.82 + 0.38 * nextRand();
        // Elongate slightly vertically like real knit course snapping
        const px = Math.cos(a) * rx * lobe * tooth;
        const py = Math.sin(a) * ry * 1.45 * lobe * tooth;
        pts.push([px, py]);
      }

      for (const shift of [-W, 0, W]) {
        ctx.save();
        ctx.translate(cx + shift, cy);
        ctx.rotate(t.angle);

        // 1. Blue channel: delicate vertical ladder runs above & below tear
        ctx.strokeStyle = 'rgba(0, 0, 185, 0.55)';
        ctx.lineWidth = Math.max(1.2, rx * 0.055);
        for (let s = -2; s <= 2; s++) {
          const sx = s * rx * 0.24;
          ctx.beginPath();
          ctx.moveTo(sx, -ry * (1.8 + Math.abs(s) * 0.2));
          ctx.lineTo(sx, ry * (1.9 + Math.abs(s) * 0.2));
          ctx.stroke();
        }

        // 2. Green channel: ultra-fine rolled knit lip along jagged perimeter (matching Docs/Demo/stretch.jpg!)
        ctx.beginPath();
        pts.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(0, 235, 0, 0.88)';
        ctx.lineWidth = Math.max(2.0, Math.min(rx, ry) * 0.12);
        ctx.stroke();

        // 3. Red channel: crisp jagged opening revealing bare leg flesh
        ctx.fillStyle = 'rgba(255, 0, 0, 1)';
        ctx.fill();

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

    const strandCount = 10;
    let vBase = 0;
    for (let i = 0; i < strandCount; i++) {
      const ang = (i / strandCount) * Math.PI * 2 + Math.random() * 0.25;
      const start = anchorRoot
        .clone()
        .addScaledVector(tanU, Math.cos(ang) * 0.011)
        .addScaledVector(tanV, Math.sin(ang) * 0.016)
        .addScaledVector(normalRoot, 0.0014);
      const len = 0.007 + Math.random() * 0.011;
      const width = 0.00055;
      const dir = new THREE.Vector3(
        Math.cos(ang) * 0.22,
        -0.92 - Math.random() * 0.2,
        Math.sin(ang) * 0.22,
      )
        .addScaledVector(normalRoot, 0.28)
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

  /** Spawn a 3D folded loose stocking bundle gently on the floor right beside/in front of the bare foot */
  dropStockingToFloor(side: 0 | 1): void {
    const sign = side === 0 ? -1 : 1;
    const footBone = side === 0 ? this.rig.bones.rightFoot : this.rig.bones.leftFoot;
    const origin = new THREE.Vector3(sign * 0.13, 0.09, 0.14);
    if (footBone) {
      footBone.getWorldPosition(origin);
      origin.x += sign * 0.07;
      origin.y = Math.max(0.08, origin.y + 0.02);
      origin.z += 0.14;
    }
    this.physics.spawnFolded(side, [origin.x, origin.y, origin.z], [sign * 0.07, 0.16, 0.09], 0.004);
    this.foldedActive[side] = true;
    this.foldedMeshes[side].visible = true;
  }

  hideFoldedStocking(side: 0 | 1): void {
    this.physics.hideFolded(side);
    this.foldedActive[side] = false;
    this.foldedMeshes[side].visible = false;
  }

  /** Raycast dropped 3D folded stockings on the floor (-1 = right leg [slot 0], +1 = left leg [slot 1], 0 = miss) */
  pickFoldedStocking(raycaster: THREE.Raycaster): -1 | 0 | 1 {
    const hits: { side: -1 | 1; dist: number }[] = [];
    for (const slot of [0, 1] as const) {
      if (!this.foldedActive[slot] || !this.foldedMeshes[slot].visible) continue;
      const res = raycaster.intersectObject(this.foldedMeshes[slot], false);
      if (res.length > 0) hits.push({ side: slot === 0 ? -1 : 1, dist: res[0].distance });
    }
    if (!hits.length) return 0;
    hits.sort((a, b) => a.dist - b.dist);
    return hits[0].side;
  }

  /** Interactive mouse skirt hem grab (ported from SkirtSimulation.cs::TryGrab / Drag) */
  get isHoldingSkirt(): boolean {
    return this.heldSkirtNode >= 0;
  }

  beginSkirtGrab(rootPoint: THREE.Vector3): boolean {
    if (this.rig.skirtNodes.length === 0 || this.rig.skirtCols === 0) return false;
    this.rig.root.updateMatrixWorld(true);
    // Strict proximity check (11cm) so clicks on torso or lower thigh stockings never hijack Keqing's skirt!
    let bestIdx = -1;
    let bestD2 = 0.11 * 0.11;
    const cols = this.rig.skirtCols;
    for (let i = cols; i < this.rig.skirtNodes.length; i++) {
      const sn = this.rig.skirtNodes[i];
      const p = this.rig.root.worldToLocal(sn.bone.getWorldPosition(_vA));
      const d2 = p.distanceToSquared(rootPoint);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return false;
    const col = bestIdx % cols;
    const node = this.rig.skirtNodes[bestIdx];
    const waist = this.rig.skirtNodes[col];
    this.heldSkirtNode = bestIdx;
    this.heldSkirtStartRoot.copy(this.rig.root.worldToLocal(node.bone.getWorldPosition(new THREE.Vector3())));
    this.heldSkirtWaistRoot.copy(this.rig.root.worldToLocal(waist.bone.getWorldPosition(new THREE.Vector3())));
    this.heldSkirtReach = Math.max(0.16, this.heldSkirtStartRoot.distanceTo(this.heldSkirtWaistRoot) * 1.04);
    this.heldSkirtGoalRoot.copy(this.heldSkirtStartRoot);
    this.physics.grabSkirt(bestIdx, this.heldSkirtGoalRoot.x, this.heldSkirtGoalRoot.y, this.heldSkirtGoalRoot.z);
    return true;
  }

  dragSkirt(rootDelta: THREE.Vector3, mode: 'lift' | 'pull_down' = 'lift'): void {
    if (this.heldSkirtNode < 0) return;
    const adjDelta = _vD.copy(rootDelta);
    if (mode === 'lift') {
      // Lifting skirt up: clamp downward travel so lifting stays crisp upward/outward without crumpling into legs
      adjDelta.y = Math.max(-0.015, adjDelta.y);
    } else {
      // Pulling skirt hem gently downward/tugging hem: keep modest downward tug without inverting cloth
      adjDelta.y = THREE.MathUtils.clamp(adjDelta.y, -0.055, 0.015);
      adjDelta.x *= 0.55;
      adjDelta.z *= 0.55;
    }
    const desired = _vA.copy(this.heldSkirtStartRoot).add(adjDelta);
    // Keep lifted hem outside pelvis while respecting waist cloth arc length
    const out = _vB.set(desired.x, 0, desired.z);
    const minRad = mode === 'lift' ? 0.145 : 0.125;
    if (out.length() < minRad) {
      if (out.lengthSq() < 1e-6) out.set(0, 0, 1);
      out.setLength(minRad);
      desired.x = out.x;
      desired.z = out.z;
    }
    const fromWaist = _vC.subVectors(desired, this.heldSkirtWaistRoot);
    if (fromWaist.length() > this.heldSkirtReach) fromWaist.setLength(this.heldSkirtReach);
    this.heldSkirtGoalRoot.copy(this.heldSkirtWaistRoot).add(fromWaist);
    this.physics.grabSkirt(
      this.heldSkirtNode,
      this.heldSkirtGoalRoot.x,
      this.heldSkirtGoalRoot.y,
      this.heldSkirtGoalRoot.z,
    );
  }

  pinHeldSkirt(): number {
    if (this.heldSkirtNode < 0) return -1;
    const slot = this.physics.pinCurrentSkirt();
    if (slot >= 0) {
      this.pinRootPositions[slot] = this.heldSkirtGoalRoot.clone();
      this.pinMarkers[slot].position.copy(this.rig.root.localToWorld(this.heldSkirtGoalRoot.clone()));
      this.pinMarkers[slot].visible = true;
    }
    this.heldSkirtNode = -1;
    return slot;
  }

  releaseSkirtGrab(): void {
    if (this.heldSkirtNode < 0) return;
    this.physics.releaseSkirtGrab();
    this.heldSkirtNode = -1;
  }

  /** Pin lifted skirt hem with authentic 28x7 GarmentLayout + SkirtSimulation.cs::Spread */
  pinSkirtHem(colHint?: number): number {
    if (this.rig.skirtNodes.length === 0) return -1;
    const cols = this.rig.skirtCols;
    const rows = this.rig.skirtRows;
    const pinIdx = this.physics.getSkirtPinCount();
    if (pinIdx >= 4) return -1;
    // Default front-left / front-right pleated columns for 28-column circumference
    const defaultCols = [Math.round(cols * 0.12), Math.round(cols * 0.88), Math.round(cols * 0.28), Math.round(cols * 0.72)];
    const col = colHint !== undefined ? ((colHint % cols) + cols) % cols : defaultCols[pinIdx % defaultCols.length];
    const row = Math.max(2, rows - 2);
    const nodeIdx = row * cols + col;
    const node = this.rig.skirtNodes[nodeIdx];
    const waist = this.rig.skirtNodes[col];
    if (!node || !waist) return -1;

    const curPos = this.rig.root.worldToLocal(node.bone.getWorldPosition(new THREE.Vector3()));
    const waistPos = this.rig.root.worldToLocal(waist.bone.getWorldPosition(new THREE.Vector3()));
    const outward = new THREE.Vector3(curPos.x, 0, curPos.z - 0.026).normalize();
    // Sweep hem naturally up & outward around waist arc (matching SkirtSimulation.cs::Drag!)
    const reach = curPos.distanceTo(waistPos) * 1.02;
    const desired = curPos.clone().addScaledVector(outward, 0.14).add(new THREE.Vector3(0, 0.15, 0));
    const dirFromWaist = desired.sub(waistPos);
    if (dirFromWaist.length() > reach) dirFromWaist.setLength(reach);
    const goal = waistPos.clone().add(dirFromWaist);

    this.physics.grabSkirt(nodeIdx, goal.x, goal.y, goal.z);
    const slot = this.physics.pinCurrentSkirt();
    if (slot >= 0) {
      this.pinRootPositions[slot] = goal.clone();
      this.pinMarkers[slot].position.copy(this.rig.root.localToWorld(goal.clone()));
      this.pinMarkers[slot].visible = true;
    }
    return slot;
  }

  clearSkirtPins(): void {
    this.physics.clearSkirtPins();
    this.heldSkirtNode = -1;
    for (const m of this.pinMarkers) m.visible = false;
    this.pinRootPositions.length = 0;
  }

  /** Step all 4 WASM physics solvers every frame after animation + IK */
  step(dt: number, elapsed: number): {
    skirtPenetrations: number;
    patchMaxStrain: number;
    patchTorn: boolean;
    activeCapsules: number;
  } {
    this.yarnMat.uniforms.uTime.value = elapsed;
    if (this.gustTimer > 0) this.gustTimer = Math.max(0, this.gustTimer - dt);
    const targetWind = this.getEffectiveWindStrength();
    this.windGain += (targetWind - this.windGain) * Math.min(1, dt * 3.8);
    const windRad = THREE.MathUtils.degToRad(this.windYawDeg) + 0.22 * Math.sin(elapsed * 2.1);
    const windFlowX = Math.cos(windRad);
    const windFlowZ = Math.sin(windRad);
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
    // Upper arm, forearm & hand capsules -> prevents sleeves, hair & skirts from clipping or stretching across arms!
    if (toRoot(b.leftUpperArm, _vA) && toRoot(b.leftLowerArm, _vB)) {
      outfitCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.066, r1: 0.054 });
      if (toRoot(b.leftHand, _vC)) {
        outfitCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.050, r1: 0.044 });
        skirtCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.048, r1: 0.045 });
      }
    }
    if (toRoot(b.rightUpperArm, _vA) && toRoot(b.rightLowerArm, _vB)) {
      outfitCapsules.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.066, r1: 0.054 });
      if (toRoot(b.rightHand, _vC)) {
        outfitCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.050, r1: 0.044 });
        skirtCapsules.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.048, r1: 0.045 });
      }
    }
    for (const c of skirtCapsules) outfitCapsules.push(c);

    // ── 1. Step Skirt XPBD Solver (60Hz with 2 substeps) ───────────────────
    if (this.rig.skirtNodes.length > 0) {
      const n = this.rig.skirtNodes.length;
      const cols = this.rig.skirtCols;
      const rows = this.rig.skirtRows;
      for (let i = 0; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        sn.bone.position.copy(sn.restLocalPos);
        sn.bone.quaternion.copy(sn.restLocalQuat);
      }
      this.rig.root.updateMatrixWorld(true);
      for (let i = 0; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        sn.bone.getWorldPosition(_vA).applyMatrix4(_mRootInv);
        // Ported 1:1 from SkirtSimulation.cs::UpdateWind (travelling gust wave along skirt pleats!)
        if (this.windGain > 0.01 && sn.row > 0) {
          const hFrac = sn.row / Math.max(1, rows - 1);
          const h2 = hFrac * hFrac;
          const radVec = this.skirtRadials[sn.col] ?? _vB.set(0, 0, 1);
          const along = radVec.x * windFlowX + radVec.z * windFlowZ;
          const leeward = THREE.MathUtils.clamp(0.5 + 0.5 * along, 0, 1);
          const waveT = elapsed - 0.17 * (along + 1);
          const ripple = Math.sin(6.4 * waveT + sn.col * ((4 * Math.PI) / cols));
          const gustMod = 0.65 + 0.35 * Math.sin(elapsed * 1.45) + (this.gustTimer > 0 ? 0.55 : 0);
          const f = this.windGain * gustMod * (1 + 0.16 * ripple) * h2;
          let dx = (windFlowX * 0.048 + radVec.x * (0.012 + 0.032 * leeward)) * f;
          let dz = (windFlowZ * 0.048 + radVec.z * (0.012 + 0.032 * leeward)) * f;
          // Limit inward travel on the upwind side so wind never pushes skirt into thighs!
          const inward = dx * radVec.x + dz * radVec.z;
          if (inward < -0.004) {
            const corr = -0.004 - inward;
            dx += radVec.x * corr;
            dz += radVec.z * corr;
          }
          const dy = (0.010 + 0.038 * leeward + 0.008 * ripple) * f;
          _vA.x += dx;
          _vA.y += dy;
          _vA.z += dz;
        }
        this.skirtTargets[i * 3] = _vA.x;
        this.skirtTargets[i * 3 + 1] = _vA.y;
        this.skirtTargets[i * 3 + 2] = _vA.z;
      }

      this.physics.setSkirtTargets(this.skirtTargets, n);
      this.physics.setSkirtCapsules(skirtCapsules);
      this.physics.stepSkirt(dt, 2);
      const solved = this.physics.readSkirtPositions(n);
      this.lastSkirtPenetrations = this.physics.getSkirtLastPenetrations();

      // Write solved root-space positions AND pleat orientations (SkirtSimulation.cs L395) back into Hem* bones!
      for (let i = cols; i < n; i++) {
        const sn = this.rig.skirtNodes[i];
        if (!sn.bone.parent) continue;
        _vA.set(solved[i * 3], solved[i * 3 + 1], solved[i * 3 + 2]);
        this.rig.root.localToWorld(_vA);
        sn.bone.parent.worldToLocal(_vA);
        sn.bone.position.copy(_vA);
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const below = (r + 1) * cols + c;
          const sn = this.rig.skirtNodes[i];
          if (!sn || !sn.bone.parent) continue;
          _vB.set(
            this.skirtTargets[below * 3] - this.skirtTargets[i * 3],
            this.skirtTargets[below * 3 + 1] - this.skirtTargets[i * 3 + 1],
            this.skirtTargets[below * 3 + 2] - this.skirtTargets[i * 3 + 2],
          );
          _vC.set(
            solved[below * 3] - solved[i * 3],
            solved[below * 3 + 1] - solved[i * 3 + 1],
            solved[below * 3 + 2] - solved[i * 3 + 2],
          );
          if (_vB.lengthSq() > 1e-7 && _vC.lengthSq() > 1e-7) {
            _vB.normalize();
            _vC.normalize();
            _qA.setFromUnitVectors(_vB, _vC);
            const ang = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(_qA.w), 0, 1));
            if (ang > 1.05) {
              _qB.copy(_qId).slerp(_qA, 1.05 / ang);
              _qA.copy(_qB);
            }
            const pq = sn.bone.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(_qRootInv);
            const localDelta = pq.clone().invert().multiply(_qA).multiply(pq);
            sn.bone.quaternion.copy(sn.restLocalQuat).premultiply(localDelta).normalize();
          }
        }
      }
      // Keep visual pin markers synced with moving character root
      for (let p = 0; p < this.pinRootPositions.length; p++) {
        if (this.pinRootPositions[p] && this.pinMarkers[p].visible) {
          this.pinMarkers[p].position.copy(this.rig.root.localToWorld(this.pinRootPositions[p].clone()));
        }
      }
    }

    // ── 2. Step OutfitDynamics Spring Chains + 1:1 Rest-Side Anti-Clipping (OutfitDynamics.cs::Separate!) ───
    if (this.rig.dynamicBones.length > 0) {
      const n = this.rig.dynamicBones.length;
      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        db.bone.quaternion.copy(db.restLocalQuat);
      }
      this.rig.root.updateMatrixWorld(true);

      // Build live limb capsules matching bindDeflectCapsules indices 1:1!
      const liveCaps: CapsuleSpec[] = [];
      if (toRoot(b.leftUpperLeg, _vA) && toRoot(b.leftLowerLeg, _vB)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.086, r1: 0.056 });
        if (toRoot(b.leftFoot, _vC)) {
          liveCaps.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.054, r1: 0.036 });
        }
      }
      if (toRoot(b.rightUpperLeg, _vA) && toRoot(b.rightLowerLeg, _vB)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.086, r1: 0.056 });
        if (toRoot(b.rightFoot, _vC)) {
          liveCaps.push({ ax: _vB.x, ay: _vB.y, az: _vB.z, bx: _vC.x, by: _vC.y, bz: _vC.z, r0: 0.054, r1: 0.036 });
        }
      }
      const legCapCount = liveCaps.length;
      if (toRoot(b.hips, _vA)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vA.x, by: _vA.y + 0.26, bz: _vA.z, r0: 0.122, r1: 0.104 });
      }
      if (toRoot(b.chest ?? b.spine, _vA) && toRoot(b.head, _vB)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.112, r1: 0.090 });
      }
      const torsoEndIdx = liveCaps.length;
      if (toRoot(b.leftUpperArm, _vA) && toRoot(b.leftLowerArm, _vB)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.056, r1: 0.044 });
      }
      if (toRoot(b.rightUpperArm, _vA) && toRoot(b.rightLowerArm, _vB)) {
        liveCaps.push({ ax: _vA.x, ay: _vA.y, az: _vA.z, bx: _vB.x, by: _vB.y, bz: _vB.z, r0: 0.056, r1: 0.044 });
      }

      // Precompute live left & right thigh forward lift angles (rad, >0 when thigh swings forward +Z!)
      // Used to proactively lift tight front kimono/skirt panels (+HemF / +SkirtF on Raiden, YaeMiko, Furina)
      // ahead of the advancing thigh surface so front thigh flesh NEVER pokes through tight front skirts!
      let thighFwdRadL = 0;
      let thighFwdRadR = 0;
      const thighDir = new THREE.Vector3();
      if (toRoot(b.leftUpperLeg, _vA) && toRoot(b.leftLowerLeg, _vB)) {
        thighDir.subVectors(_vB, _vA).normalize();
        thighFwdRadL = Math.max(0, Math.atan2(thighDir.z, -thighDir.y));
      }
      if (toRoot(b.rightUpperLeg, _vA) && toRoot(b.rightLowerLeg, _vB)) {
        thighDir.subVectors(_vB, _vA).normalize();
        thighFwdRadR = Math.max(0, Math.atan2(thighDir.z, -thighDir.y));
      }

      /**
       * Ported 1:1 from OutfitDynamics.cs::Separate (L333-347):
       *   - For rear/outer panels (HuangQuan coat tails, rear trains): clamp floor = min(r, restDist)
       *     along rest-side normal so close-fitting rear coats NEVER snap forward through knees!
       *   - For tight front kimono/skirt flaps (Raiden/YaeMiko +HemF/+SkirtF): use full thigh skin
       *     clearance (enforceFullRadius=true) so advancing thighs cleanly lift front flaps with ZERO clipping!
       */
      const separatePoint = (
        pt: THREE.Vector3,
        restTip: THREE.Vector3,
        capStart: number,
        capEnd: number,
        extraPad = 0,
        enforceBlend = 0,
      ): boolean => {
        let hit = false;
        const limit = Math.min(capEnd, liveCaps.length);
        for (let k = capStart; k < limit; k++) {
          const c = liveCaps[k];
          const abx = c.bx - c.ax;
          const aby = c.by - c.ay;
          const abz = c.bz - c.az;
          const ab2 = abx * abx + aby * aby + abz * abz + 1e-10;
          const t = THREE.MathUtils.clamp(((pt.x - c.ax) * abx + (pt.y - c.ay) * aby + (pt.z - c.az) * abz) / ab2, 0, 1);
          const dx = pt.x - (c.ax + abx * t);
          const dy = pt.y - (c.ay + aby * t);
          const dz = pt.z - (c.az + abz * t);
          const r = c.r0 + (c.r1 - c.r0) * t + extraPad;
          if (dx * dx + dy * dy + dz * dz >= r * r) continue;

          // Compute authored rest-side outward normal from bind pose (or current rest tip)
          const bc = this.dynBindCapsules[k] ?? c;
          const babx = bc.bx - bc.ax;
          const baby = bc.by - bc.ay;
          const babz = bc.bz - bc.az;
          const bab2 = babx * babx + baby * baby + babz * babz + 1e-10;
          const bt = THREE.MathUtils.clamp(
            ((restTip.x - bc.ax) * babx + (restTip.y - bc.ay) * baby + (restTip.z - bc.az) * babz) / bab2,
            0,
            1,
          );
          let rx = restTip.x - (bc.ax + babx * bt);
          let ry = restTip.y - (bc.ay + baby * bt);
          let rz = restTip.z - (bc.az + babz * bt);
          const rDist = Math.hypot(rx, ry, rz);
          if (rDist > 1e-5) {
            rx /= rDist;
            ry /= rDist;
            rz /= rDist;
          } else {
            const radLen = Math.hypot(restTip.x, restTip.z) + 1e-5;
            rx = restTip.x / radLen;
            ry = 0;
            rz = restTip.z / radLen;
          }
          // Rest-side separation (OutfitDynamics.cs::Separate):
          // At rest (enforceBlend === 0), floor = min(r, rDist) so authored close-fitting skirts,
          // sleeves & coats NEVER get puffed outward against gravity! When a limb actively advances
          // into a tight front skirt panel (enforceBlend -> 1), smoothly raise clearance to full leg radius.
          const restFloor = Math.min(r, Math.max(0.008, rDist));
          const floor = THREE.MathUtils.lerp(restFloor, r, enforceBlend);
          const proj = dx * rx + dy * ry + dz * rz;
          if (proj < floor) {
            const push = floor - proj;
            pt.x += rx * push;
            pt.y += ry * push;
            pt.z += rz * push;
            hit = true;
          }
        }
        return hit;
      };

      const breezeWave =
        0.65 * Math.sin(elapsed * 2.15) + 0.35 * Math.sin(elapsed * 3.85) + (this.gustTimer > 0 ? 0.85 : 0);

      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        _vA.copy(db.restDirLocal).multiplyScalar(db.tipLen);
        db.bone.localToWorld(_vA).applyMatrix4(_mRootInv);

        // Apply interactive horizontal breeze (gravity-respecting: NO upward anti-gravity lift!)
        if (this.windGain > 0.01 && !this.dynIsBowknot[i]) {
          const p = db.param;
          const depthAtten = 1 / (1 + (this.dynChainDepth[i] ?? 0) * 0.45);
          const flutter = 0.55 + 0.45 * Math.sin(elapsed * 3.1 + p.phase) + 0.20 * breezeWave;
          const grpScale = p.group === 1 ? 2.2 : p.group === 5 || p.group === 6 ? 1.15 : 0.95;
          const amp = p.breeze * this.windGain * flutter * grpScale * depthAtten;
          _vA.x += windFlowX * amp;
          _vA.z += windFlowZ * amp;
          // Gentle gravity pull downward on heavy cloth panels when breeze is calm
          if (p.group === 5 || p.group === 6) {
            _vA.y -= db.tipLen * 0.015;
          }
        }

        this.outfitTargets[i * 3] = _vA.x;
        this.outfitTargets[i * 3 + 1] = _vA.y;
        this.outfitTargets[i * 3 + 2] = _vA.z;
      }

      this.physics.setOutfitTargets(this.outfitTargets, n);
      // CRITICAL: Do NOT feed raw full-radius limb capsules into WASM outfit_step!
      // WASM's isotropic capsule projection ignores authored rest-side clearance and inflates
      // tight hip skirts & sleeves (+SkirtS / +HemF / +Bowknot on HuangQuan/YaeMiko/Raiden) by 40°..75° at rest!
      // All limb collision is handled cleanly right below via Rest-Side Separation (0.000mm flare at rest!).
      this.physics.setOutfitCapsules([]);
      this.physics.stepOutfit(dt);
      const solved = this.physics.readOutfitPositions(n);

      const samplePt = new THREE.Vector3();
      const origPt = new THREE.Vector3();
      const boneRootPos = new THREE.Vector3();

      // Write back in strict parent-before-child topological order, updating matrixWorld per bone
      // so child chain links inherit exact parent orientation (zero sleeve/skirt kinking!).
      for (let i = 0; i < n; i++) {
        const db = this.rig.dynamicBones[i];
        const grp = db.param.group;
        const depth = this.dynChainDepth[i] ?? 0;
        const isBowknot = this.dynIsBowknot[i];
        db.bone.getWorldPosition(boneRootPos).applyMatrix4(_mRootInv);

        // Current rest tip in root space (inherits any parent rotation already applied!)
        origPt.copy(db.restDirLocal).multiplyScalar(db.tipLen);
        db.bone.localToWorld(origPt).applyMatrix4(_mRootInv);

        _vB.subVectors(origPt, boneRootPos);
        _vC.set(solved[i * 3], solved[i * 3 + 1], solved[i * 3 + 2]).sub(boneRootPos);

        // Subtle gravity settle on hanging sleeves (only gentle 3%, never kinking close sleeves outward!)
        if (grp === 8 && depth > 0) {
          _vC.y -= db.tipLen * 0.03;
        }

        if (_vB.lengthSq() > 1e-7 && _vC.lengthSq() > 1e-7) {
          _vB.normalize();
          _vC.normalize();

          // 1:1 Rest-Side Capsule Separation + Smooth Gravity-Respecting Front-Skirt Lift
          // ZERO static flare at rest! Only activates smoothly when a thigh genuinely swings forward (>8°)!
          const bindTip = this.dynBindTipsRoot[i] ?? origPt;
          const isFrontSkirtFlap =
            !isBowknot &&
            grp === 5 &&
            bindTip.z > 0.015 &&
            /^\+(HemF|SkirtF)/i.test(db.bone.name);

          let thighAdvanceBlend = 0;
          if (isFrontSkirtFlap) {
            const onLeft = bindTip.x >= 0;
            const fwdRad = onLeft ? thighFwdRadL : thighFwdRadR;
            const maxBoth = Math.max(thighFwdRadL, thighFwdRadR);
            const activeLift = Math.abs(bindTip.x) < 0.045 ? maxBoth : Math.max(fwdRad, maxBoth * 0.35);
            // Smooth onset strictly above 0.14 rad (~8°), starting cleanly from 0.0 (zero static pop!)
            thighAdvanceBlend = THREE.MathUtils.smoothstep(activeLift, 0.14, 0.56);
            if (thighAdvanceBlend > 0.005) {
              // Apply primarily at chain root (depth 0) so child links drape naturally under gravity instead of curling up!
              const depthGain = depth === 0 ? 1.0 : 0.22 / depth;
              const liftAngle = Math.min(1.05, Math.max(0, activeLift - 0.10) * 1.12) * thighAdvanceBlend * depthGain;
              _qB.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -liftAngle);
              _vD.copy(_vB).applyQuaternion(_qB).normalize();
              _vC.lerp(_vD, 0.88 * thighAdvanceBlend).normalize();
            }
          }

          // Rest-Side Collision Separation:
          // - Bowknots keep their authored back silhouette and are never puffed out by leg capsules
          // - Sleeves (grp 8) only deflect against torso (never against their own arm!)
          // - Skirts & coats (grp 5/6) deflect strictly against legs via rest-side floor (0mm static push!)
          if (!isBowknot && (grp === 5 || grp === 6 || grp === 1)) {
            const capStart = 0;
            const capEnd = grp === 5 || grp === 6 ? legCapCount : liveCaps.length;
            const pad = isFrontSkirtFlap ? 0.016 * thighAdvanceBlend : 0.002;
            const probeFracs = isFrontSkirtFlap && thighAdvanceBlend > 0.1 ? [0.55, 0.95, 1.18] : [0.70, 1.0];
            for (let pass = 0; pass < 3; pass++) {
              let changed = false;
              for (const frac of probeFracs) {
                const segL = db.tipLen * frac;
                samplePt.copy(boneRootPos).addScaledVector(_vC, segL);
                if (separatePoint(samplePt, bindTip, capStart, capEnd, pad, thighAdvanceBlend)) {
                  const deflected = samplePt.sub(boneRootPos);
                  if (deflected.lengthSq() > 1e-7) {
                    _vC.copy(deflected.normalize());
                    changed = true;
                  }
                }
              }
              if (!changed) break;
            }
          }

          // Per-group OutfitDynamics cone caps matching OutfitDynamics.cs::ProfileFor
          const cosAng = THREE.MathUtils.clamp(_vB.dot(_vC), -1, 1);
          const ang = Math.acos(cosAng);
          const maxCone = isBowknot
            ? 0.10
            : grp === 5 ? 1.18              // Front/side skirts (+HemF/+SkirtF/+SkirtS): clean kick deflection
            : grp === 6 ? 0.85              // Rear trains/swallowtails (+HemB/+SkirtB)
            : grp === 1 ? 0.65              // Long hair (+HairB): lush wind flow
            : grp === 8 ? 0.24              // Long hanging sleeves (+SleeveB)
            : grp === 2 ? 0.40              // Side locks (+HairF/+HairS)
            : grp === 7 ? 0.16              // Fitted forearm cuffs (+SleeveS)
            : 0.22;                         // Fringe / Earrings / Trim
          _qA.setFromUnitVectors(_vB, _vC);
          if (ang > maxCone) {
            _qA.slerp(_qId, 1 - maxCone / ang);
          }
          const pq = new THREE.Quaternion();
          if (db.bone.parent) db.bone.parent.getWorldQuaternion(pq);
          pq.premultiply(_qRootInv);
          const pqInv = pq.clone().invert();
          const localDelta = pqInv.multiply(_qA).multiply(pq);
          db.bone.quaternion.premultiply(localDelta).normalize();
          db.bone.updateMatrixWorld(true);
        }
      }
    }

    // ── 3. Step 120Hz StockingPatch Solver (bone-tracked onto moving leg!) ─
    let patchMaxStrain = 0;
    let patchTorn = false;
    if (this.patchActive) {
      this.syncPatchPivot();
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
        this.patchBone = null;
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
