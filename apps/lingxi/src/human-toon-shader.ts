import { setToeCover } from './silk/anatomy.ts';
import { createSurfacePicker, type SurfacePicker } from './human-surface-pick.ts';
import { decodeAlbedo } from './human-albedo.ts';
import { repairHumanSkinning } from './human-skin-fix.ts';
import { cuffHeights } from './silk/cuff.ts';
import wardrobeShader from './silk/wardrobe.glsl?raw';
import { hosieryHemShader } from './silk/hem.ts';
import { Wardrobe } from './silk/wardrobe.ts';
import { prepareFootwear } from './human-footwear.ts';
import {
  HOSIERY_DESIGN_NAMES,
  HOSIERY_PATTERN_NAMES,
  HOSIERY_PRESET_BY_ID,
  denierForDensity,
  densityForDenier,
  glossPctForGloss,
  presetForModel,
} from './data/hosiery-presets.ts';
// Three.js rig, wardrobe, lighting and shadow integration. See silk/README.md.
import * as THREE from 'three';
import { resolveModelAssetUrl } from './model-assets.ts';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type HumanLightMood = 'daylight' | 'warm' | 'moonlight' | 'starlight';
export type HumanHosieryStyle = 'none' | 'black' | 'smoke' | 'coffee' | 'white' | 'lavender';

export interface HumanLookState {
  outfit?: string;
  palette?: string;
  shoes?: string;
  hair?: string;
  lining?: string;
  hosiery?: HumanHosieryStyle | string;
  /** Upstream wardrobe style id (p0..p16, see data/hosiery-presets.ts). */
  hosieryPreset?: string;
  hosieryDenier?: string | number;
  hosieryGloss?: string | number;
  lighting?: HumanLightMood | string;
  lightAngle?: string | number;
  lightIntensity?: string | number;
  rimIntensity?: string | number;
  wind?: string | number;
  tears?: string;
  knitPattern?: string;
  cuffDesign?: string;
  cuffHeights?: string;
  rainSize?: string;
  rainWetness?: string;
  rainHighlights?: string;
  rainDensity?: string;
  rainTrail?: string;
  rainSpeed?: string;
  raindrops?: string | boolean;
  stageBg?: string;
  outline?: string | boolean;
}

export interface LingxiToonExtra {
  kind?: 'genshin_body' | 'genshin_face' | 'starrail_body' | 'starrail_face' | 'starrail_overlay' | 'lining';
  shader?: string;
  baseTex?: number | null;
  hasEmissionAlpha?: boolean;
  lightMap?: number | null;
  rampMap?: number | null;
  faceMap?: number | null;
  metalMap?: number | null;
  textures?: Record<string, { index: number; srgb?: boolean } | null>;
  colors?: Record<string, number[]>;
  floats?: Record<string, number>;
  isHair?: boolean;
  isDress?: boolean;
  isBody?: boolean;
}

export interface BindPoseLocal {
  t: [number, number, number];
  q: [number, number, number, number];
}

export interface HumanCharacterBundle {
  pickSurface: SurfacePicker;
  preparePicking(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void;
  /** Non-blocking picker prewarm (KHR_parallel_shader_compile when available). */
  preparePickingAsync(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void>;
  root: THREE.Group;
  characterId: string;
  toonMaterials: THREE.ShaderMaterial[];
  outlineMaterials: THREE.ShaderMaterial[];
  outlineMeshes: THREE.Mesh[];
  morphMeshes: THREE.SkinnedMesh[];
  effectHairNodes: THREE.Object3D[];
  eyeStarNodes: THREE.Object3D[];
  variantTextures: Record<string, THREE.Texture>;
  defaultBaseTextures: Map<THREE.ShaderMaterial, THREE.Texture>;
  /** Clean symmetrical bind-pose local TRS for non-bind showcase rigs (used during locomotion). */
  bindPoseLocals: Record<string, BindPoseLocal>;
  applyLook(looks: HumanLookState): void;
  setTime(seconds:number,walk?:number,shoePhase?:number):void;
  setHeadBasis(forward: THREE.Vector3, right: THREE.Vector3): void;
  setEyeStarVisible(visible: boolean): void;
  setBlush(amount: number): void;
  /** Real-time interactive fabric/stocking elastic pull in character root space. */
  setFabricPull(origin: THREE.Vector3, displacement: THREE.Vector3, strength: number, stockingLeg: number, active?: boolean): void;
  /** Render the lifted hosiery shell into the KnitTransfer render target (Unity _KnitTransfer). */
  renderKnitTransfer(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void;
  /** Immediate per-leg stocking hem heights (rest-space metres, along the leg). a = side w>=0, b = side w<0. */
  setHoseHem(a: number, b: number): void;
  setHemGrip(u:number,side:number,offset:number,tension:number):void;
  /** Eased transition of per-leg stocking hem heights (used for taking stockings off / putting them back on). */
  animateHoseHem(a: number, b: number): void;
  /** Current hem heights + the full leg-top height. */
  getHoseHem(): { a: number; b: number; top: number };
  /** Animated shoe removal / wearing progress (0 = on, 1 = off). */
  setShoesOff(off: boolean, immediate?: boolean): void;
  setShoeFloor(y:number):void;
  setShoeDrag(progress:number|null, off?:boolean):void;
  getShoesProgress(): number;
  /** Legacy scalar shadow control (airborne 0..1). */
  setShadowHeight(airborne01: number): void;
  /** Live per-foot grounded shadow positioning in character root local space. */
  setFeetShadow(
    leftFoot: THREE.Vector3,
    rightFoot: THREE.Vector3,
    leftLift: number,
    rightLift: number,
    floorY: number,
    globalFade?: number,
  ): void;
  /** Toggle Foot-Study anatomical leg/foot SSS, toenail lacquer & silk hosiery micro-sheen refinement. */
  setFootStudyRefine(enabled: boolean): void;
  dispose(): void;
}

const WHITE_TEX = (() => {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
})();

const DEFAULT_LIGHTMAP_TEX = (() => {
  const data = new Uint8Array([0, 255, 0, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
})();

// Shared authentic Silk & Shade MeshKnit 512x512 stocking weave texture
let sharedMeshKnitTex: THREE.Texture | null = null;
export function resetSharedMeshKnitTexture(): void {
  if (!sharedMeshKnitTex) return;
  sharedMeshKnitTex.dispose();
  sharedMeshKnitTex = null;
}
function getMeshKnitTexture(): THREE.Texture {
  if (sharedMeshKnitTex) return sharedMeshKnitTex;
  const loader = new THREE.TextureLoader();
  const tex = loader.load(resolveModelAssetUrl('/human-models/mesh-knit.png'));
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  sharedMeshKnitTex = tex;
  return tex;
}

// Values extracted verbatim from the original scene bundle (CharacterLight components on
// "Directional Light_Noon" and "Directional Light_Night"), mirroring three/app/toon.ts.
const LIGHT_NOON = {
  mainColor: [1.0, 0.944, 0.799],
  colorTone: 1.0,
  mainBrightness: 1.0,
  mainRatio: 0.3,
  pointIntensity: 0.15,
  pointColor: [0.995, 0.873, 0.599, 1.0],
  ambientColor: [0.544, 0.793, 0.934],
  ambientBrightness: 1.04,
  ambientOn: true,
  ambientRatio: 0.0,
  rimIntensity: 0.15,
  frontRimColor: [0.966, 0.939, 0.764],
  frontRimIntensity: 0.8,
  backRimColor: [0.966, 0.939, 0.764],
  backRimIntensity: 0.8,
  bloomThreshold: 0.94,
  bloomIntensity: 0.21,
};
// Time-of-day parameter along the original Noon→Night lerp for each mood pill.
const MOOD_TIME: Record<HumanLightMood, number> = {
  daylight: 0.0,
  warm: 0.15,
  moonlight: 0.75,
  starlight: 1.0,
};
interface MoodPreset {
  lightColor: [number, number, number];
  ambientColor: [number, number, number];
  rimColor: [number, number, number];
  baseRim: number;
  isNight: number;
  colorTone: number;
  bloomThreshold: number;
  bloomIntensity: number;
  // Raw LcL CharacterLight channels (three/app/toon.ts computeLighting) used by the
  // authentic ToonBody LUT path; lightColor/ambientColor above stay premultiplied for legacy paths.
  mainColor: [number, number, number];
  mainBrightness: number;
  mainRatio: number;
  pointIntensity: number;
  pointColor: [number, number, number, number];
  ambientRawColor: [number, number, number];
  ambientBrightness: number;
  ambientOn: number;
  ambientRatio: number;
  backRimColor: [number, number, number];
  backRimIntensity: number;
}
function computeMoodPreset(mood: HumanLightMood): MoodPreset {
  const t = MOOD_TIME[mood];
  // Unity 原版实测：夜晚/傍晚只是整体轻微变暗偏冷，并非 three 近似版那种蓝色夜光。
  // 所以四个氛围共用正午光照 rig，时间/冷暖差异完全交给 uMoodGrade（显示空间调色）；
  // 仅 isNight / colorTone 仍按时间推进，让 LUT 行与阴影冷暖跟上游一致。
  const main = [...LIGHT_NOON.mainColor] as [number, number, number];
  const mainB = LIGHT_NOON.mainBrightness;
  const amb = [...LIGHT_NOON.ambientColor] as [number, number, number];
  const ambB = LIGHT_NOON.ambientBrightness;
  const rimI = LIGHT_NOON.rimIntensity;
  const frontI = LIGHT_NOON.frontRimIntensity;
  return {
    lightColor: [main[0] * mainB, main[1] * mainB, main[2] * mainB],
    ambientColor: [amb[0] * ambB, amb[1] * ambB, amb[2] * ambB],
    rimColor: [...LIGHT_NOON.frontRimColor] as [number, number, number],
    // Our Fresnel rim approximates the original depth-edge rim; calibrated so the default
    // rim slider (~110%) matches the previously validated on-screen rim weight.
    baseRim: rimI * frontI * 3.6,
    isNight: t >= 0.5 ? 1 : 0,
    // Unity keeps the same warm tone ratio through the night (only a ~0.83 displayed grade).
    colorTone: LIGHT_NOON.colorTone,
    bloomThreshold: LIGHT_NOON.bloomThreshold,
    bloomIntensity: LIGHT_NOON.bloomIntensity,
    mainColor: main,
    mainBrightness: mainB,
    mainRatio: LIGHT_NOON.mainRatio,
    pointIntensity: LIGHT_NOON.pointIntensity,
    pointColor: [...LIGHT_NOON.pointColor] as [number, number, number, number],
    ambientRawColor: amb,
    ambientBrightness: ambB,
    ambientOn: LIGHT_NOON.ambientOn ? 1 : 0,
    ambientRatio: LIGHT_NOON.ambientRatio,
    backRimColor: [...LIGHT_NOON.backRimColor] as [number, number, number],
    backRimIntensity: LIGHT_NOON.backRimIntensity,
  };
}
const MOOD_PRESETS: Record<HumanLightMood, MoodPreset> = {
  daylight: computeMoodPreset('daylight'),
  warm: computeMoodPreset('warm'),
  moonlight: computeMoodPreset('moonlight'),
  starlight: computeMoodPreset('starlight'),
};

// Measured from the original Unity WebGL build (Silk & Shade viewer, light panel
// 时间 slider): character mean RGB relative to 12:00 on the same silhouette mask.
// The real build dims and slightly cools the character through the evening; it does
// not turn the blue night of the three port. Each mood keeps the noon light rig and
// applies this display-space grade on the final colour.
const MOOD_GRADE_SRGB: Record<HumanLightMood, [number, number, number]> = {
  // Base calibration: the noon rig + ported ToonBody still rendered ~8-11% brighter
  // than the Unity reference on the whole silhouette; the time-of-day rows below are
  // the measured Unity noon-relative ratios multiplied by this same base.
  daylight: [0.907, 0.876, 0.946],
  warm: [0.888, 0.860, 0.948], // Unity 14:30
  moonlight: [0.804, 0.753, 0.913], // Unity ~21:00
  starlight: [0.752, 0.700, 0.885], // Unity 00:00
};
function srgbRatioToLinear(r: number): number {
  return r <= 0.04045 ? r / 12.92 : Math.pow((r + 0.055) / 1.055, 2.4);
}
function moodGradeLinear(mood: HumanLightMood): [number, number, number] {
  const g = MOOD_GRADE_SRGB[mood];
  return [srgbRatioToLinear(g[0]), srgbRatioToLinear(g[1]), srgbRatioToLinear(g[2])];
}

const HOSIERY_COLORS: Record<Exclude<HumanHosieryStyle, 'none'>, [number, number, number]> = {
  // Linear RGB values tuned for crisp sRGB display output matching original Silk & Shade screenshots
  black: [0.008, 0.006, 0.014],
  smoke: [0.045, 0.042, 0.068],
  coffee: [0.085, 0.036, 0.022],
  white: [0.92, 0.90, 0.96],
  lavender: [0.14, 0.075, 0.28],
};

const KEQING_LINING_COLORS: Record<string, [number, number, number]> = {
  violet: [0.24, 0.15, 0.38],
  indigo: [0.13, 0.18, 0.42],
  lavender: [0.56, 0.44, 0.76],
  ivory: [0.88, 0.85, 0.90],
};

// _TrimColor = embroidered trim / thread tone paired with each _BriefColor.
const KEQING_LINING_TRIM: Record<string, [number, number, number]> = {
  violet: [0.78, 0.64, 0.93],
  indigo: [0.60, 0.68, 0.94],
  lavender: [0.90, 0.84, 0.98],
  ivory: [1.0, 0.98, 0.95],
};

// The GLBs share triangles across ankle and shoe. Cut only that boundary
// during removal, using the identical rule in the colour and outline passes.
const shoeFragment = /* glsl */ `
varying float vShoeWeight;
varying float vShoeCut;
varying float vShoeSide;
uniform float uShoeProgress;
#ifdef SURFACE_PICK
  uniform vec2 pickPixel;
  #define SCREEN_PIXEL pickPixel
#else
  #define SCREEN_PIXEL gl_FragCoord.xy
#endif
float lxShoeDither(vec2 p) {
  return fract(52.9829189 * fract(dot(floor(p), vec2(0.06711056, 0.00583715))));
}
void clipShoeSeam(float shoeProg) {
  if (vShoeCut < -0.000001 || (vShoeCut>.0001 && vShoeCut<.9999)) discard;
  if (vShoeWeight > 0.5) {
    if (shoeProg >= 0.94) discard;
    if (shoeProg > 0.62) {
      float keep = 1.0 - smoothstep(0.62, 0.94, shoeProg);
      if (lxShoeDither(SCREEN_PIXEL) >= keep) discard;
    }
  }
}
`;
const shoeVertex = /* glsl */ `
varying float vShoeWeight;
varying float vShoeCut;
varying float vShoeSide;
uniform float uShoeTravel;
uniform float uShoeProgressPos;
uniform float uShoeProgressNeg;
mat3 lxRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 lxRotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 lxRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }

void lxApplyFootwear(inout vec3 p, vec3 bindP, vec2 fw) {
  if (fw.y < 0.5) return;
  float side = fw.x >= 0.0 ? 1.0 : -1.0;
  float progress = side > 0.0 ? uShoeProgressPos : uShoeProgressNeg;
  if (progress <= 0.0005) return;
  vec3 pivot = side > 0.0 ? uShoePivotPos : uShoePivotNeg;
  vec3 bindCenter = side > 0.0 ? uShoeBindPos : uShoeBindNeg;
  vec3 restPos = side > 0.0 ? uShoeRestPos : uShoeRestNeg;
  vec3 slideDir = side > 0.0 ? uShoeSlidePos : uShoeSlideNeg;
  // Peel the shoe forward off the toes while tipping it toe-down, then set it
  // upright on the floor beside the foot with the toe pointing the same way.
  // The slip stage works on the skinned (posed) shoe vertex so the shoe keeps
  // following the bending foot; only the stowed pose uses bind-space offsets.
  float slip = smoothstep(0.0, 0.52, progress);
  float stow = smoothstep(0.42, 1.0, progress);
  float tilt = 0.18 * slip * (1.0 - stow) * sign(slideDir.z + 1e-5);
  float liftArc = 0.022 * sin(3.14159265 * slip) * (1.0 - stow);
  vec3 slipped = pivot + lxRotX(tilt) * (p - pivot) + slideDir * slip + vec3(0.0, liftArc, 0.0);
  vec3 rest = restPos + lxRotY(side * 0.14) * (bindP - bindCenter) * (1.0-uShoeTravel);
  // Gently shrink removed shoes as they dissolve away so zero floating stumps remain.
  float shrink = 1.0 - smoothstep(0.58, 0.94, progress) * 0.42;
  vec3 posed = mix(slipped, rest, stow);
  posed = mix(posed, restPos + (posed - restPos) * shrink, smoothstep(0.58, 0.94, progress));
  // Swing the shoe cleanly around the outside of the ankle/foot instead of clipping through it.
  posed.x += side * 0.088 * sin(3.14159265 * stow);
  p = posed;
}

`;
// All passes start at the same bind-space surface. Seam vertices share
// the calf's chart and normal, including when the hem crosses the ankle.
const surfaceDisplacement = /* glsl */ `
  #ifdef HAS_STOCKING_COORDS
    if (_footwear.y < .5 && abs(abs(_stocking_coords.w)-1.) < .01) {
      vec3 n = normalize(normal);
      vec3 offset = vHoseCollide(vKnitRecovery(_stocking_coords), n, -.004);
      offset += vHoseHemDisplacement(_stocking_coords, n);
      vec3 cloth = transformed + vHoseCollide(offset, n, -.004);
      #ifdef HAS_FOOT_ANATOMY
        float thickness = (0.00055 + 0.00090 * _footAnatomy.z)
          * clamp(_Hose.y, 0.2, 1.0) * step(0.04, _Hose.y) * step(.001, _stocking_coords.w > 0. ? uHoseHem.x : uHoseHem.y);
        transformed = uHoseHem.x + uHoseHem.y < 0.001 ? transformed : cloth + n * thickness * (1.0 - clamp(_seamBlend, 0.0, 1.0));
      #else
        transformed = cloth;
      #endif
    }
  #endif
`;
const TOON_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

#ifdef HAS_STOCKING_COORDS
  attribute vec4 _stocking_coords;
#endif
#ifdef HAS_UV1
  attribute vec2 _uv1; // Lining.shader panel coordinates (UV1)
#endif
#ifdef HAS_FOOT_ANATOMY
  attribute vec3 _footAnatomy; // x=archMask, y=nailMask, z=creaseAO
  attribute float _seamBlend;
#endif
varying vec3 vFootAnatomy;
varying float vSeamBlend;
// Per-vertex footwear mask: x = side sign (+1 / -1, 0 = not a shoe vertex), y = 1 when shoe
attribute vec2 _footwear;
attribute float _grabWeight;

uniform vec3 uPullOrigin;
uniform vec3 uPullDelta;
uniform float uPullStrength;
uniform float uStockingLeg;
uniform vec3 uLightDir;
uniform float uBriefStyle;
// Animated shoe taking-off / putting-on (driven by the character bundle)
uniform float uShoeProgress;
uniform vec3 uShoePivotPos;
uniform vec3 uShoePivotNeg;
uniform vec3 uShoeBindPos;
uniform vec3 uShoeBindNeg;
uniform vec3 uShoeRestPos;
uniform vec3 uShoeRestNeg;
uniform vec3 uShoeSlidePos;
uniform vec3 uShoeSlideNeg;

${hosieryHemShader}

varying vec2 vUv;
varying vec3 vPositionWS;
varying vec3 vWorldNormal;
varying vec3 vViewPos;
varying vec3 vViewNormal;
varying vec3 vModelPos;
varying float vKnitMember;
varying vec4 vStockingCoords;
varying vec4 vVertColor;
varying float vPullStrain;
varying vec2 vLiningPanel;
varying float vLiningLight;
varying vec2 vLiningSheen;
varying vec2 vLiningLace;
varying float vLiftMask;

${shoeVertex}
void main() {
  vUv = uv;
  #ifdef USE_COLOR
    vVertColor = vec4(color, 1.0);
  #elif defined(USE_COLOR_ALPHA)
    vVertColor = color;
  #else
    vVertColor = vec4(1.0);
  #endif

  #ifdef HAS_STOCKING_COORDS
    // A skirt tag of 2 next to a plain tag of 0 interpolates through 1.
    // Carry the leg membership separately to avoid a thin stripe at the waist.
    vStockingCoords = _stocking_coords;
    vKnitMember = abs(abs(_stocking_coords.w)-1.)<.01 ? 1. : 0.;
  #else
    vStockingCoords = vec4(0.0);
    vKnitMember = 0.;
  #endif
  #ifdef HAS_FOOT_ANATOMY
    vFootAnatomy = _footAnatomy;
    vSeamBlend = _seamBlend;
  #else
    vFootAnatomy = vec3(0.0);
    vSeamBlend = 0.0;
  #endif

  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>

  #include <begin_vertex>
  vModelPos = position;
  #include <morphtarget_vertex>
${surfaceDisplacement}
  #include <skinning_vertex>
  // Posed leg surface, used as the anchor for pulled-cloth stretch limits.
  vec3 skinnedBase = transformed;

  // Real-time interactive silk / skirt / hair pinch-and-drag elastic deformation.
  // Anisotropic kernel: fabric stretches further along the pull axis (tenting) than sideways.
  vPullStrain = 0.0;
  vLiftMask = 0.0;
  if (uPullStrength > 0.001) {
    vec3 d = position - uPullOrigin;
    float plen = length(uPullDelta);
    if (plen > 1e-5) {
      if (uStockingLeg == 0.0) {
        // Cloth / hair: upstream three/app/toon.ts setPull kernel (isotropic Gaussian, no tent).
        float clothFalloff = clamp(exp(-dot(d, d) * 52.0) * uPullStrength * _grabWeight, 0.0, 1.0);
        transformed += uPullDelta * clothFalloff;
        vPullStrain = clamp(clothFalloff * plen * 18.0, 0.0, 1.0);
      } else {
        // Hosiery: anisotropic kernel along the pull axis (tenting along the leg).
        d = vStockingCoords.xyz - uPullOrigin;
        vec3 axis = uPullDelta / plen;
        float along = d.x * axis.x + d.y * axis.y + d.z * axis.z;
        vec3 radialVec = d - axis * along;
        float falloff = clamp(exp(-(along * along * 112.0 + dot(radialVec, radialVec) * 330.0)) * uPullStrength, 0.0, 1.0);
        // Tent amplitude follows the current stretch so the lifted patch fades
        // back smoothly while the released cloth springs toward the leg.
        float pullAmt = clamp(plen / 0.055, 0.0, 1.0);
        // The skin and hosiery share a mesh. Stretch yarn only on the grabbed leg.
        // Pin the opposite arc of this leg so the whole tube cannot slide sideways.
        vec2 center = vec2(sign(vStockingCoords.w)*(.031+.047*vStockingCoords.y),-.013+.05*vStockingCoords.y);
        vec2 grip = uPullOrigin.xz - vec2(sign(vStockingCoords.w)*(.031+.047*uPullOrigin.y),-.013+.05*uPullOrigin.y);
        vec2 arc = vStockingCoords.xz-center;
        float facingGrip=dot(arc,grip)/max(.00001,length(arc)*length(grip));
        falloff *= smoothstep(-.72,.92,facingGrip)*vKnitMember * step(0.5, vStockingCoords.w * uStockingLeg);
        vLiftMask = clamp(falloff * pullAmt, 0.0, 1.0);
        #ifdef LIFTED_SHELL
          // Detached stocking shell: tent the cloth toward the dragging hand while
          // the shared body surface stays put underneath and shows bare skin.
          transformed += uPullDelta * (0.92 * falloff);
          transformed += radialVec * (0.22 * falloff * pullAmt);
          transformed = vHoseStretchLimit(transformed, skinnedBase, _KnitPull.z);
          transformed = vHoseContact(transformed, skinnedBase, normalize(objectNormal));
        #endif
        vPullStrain = min(.76, falloff * plen * 7.0);
      }
    }
  }

  // Animated footwear (shoes lifted off / slipped back onto the feet)
  vShoeWeight=max(0.,_footwear.y);
  vShoeSide=_footwear.x;
  vShoeCut=(_footwear.x>0.0 ? uShoeProgressPos : uShoeProgressNeg)>.035 ? _footwear.y : 0.0;
  lxApplyFootwear(transformed, position, _footwear);

  #include <project_vertex>

  vPositionWS = (modelMatrix * vec4(transformed,1.0)).xyz;
  vViewPos = -mvPosition.xyz;
  vViewNormal = normalize(transformedNormal);
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);

  // Lining.shader vertex terms: half-lambert, gathered-silk sheen and lace uv.
  // Evaluated for every material; only uShaderKind == 5 reads the varyings.
  vLiningPanel = vec2(0.0);
  #ifdef HAS_UV1
    vLiningPanel = _uv1;
  #endif
  {
    vec3 ln = normalize(vWorldNormal);
    vec3 ll = normalize(uLightDir);
    vec3 lv = normalize(cameraPosition - vPositionWS);
    vec3 lh = normalize(ll + lv);
    vec3 course = cross(vec3(0.0, 1.0, 0.0), ln);
    float clen = length(course);
    course = clen > 1e-5 ? course / clen : vec3(0.0);
    float across = dot(lh, course);
    vLiningLight = clamp(dot(ln, ll) * 0.5 + 0.5, 0.0, 1.0);
    vLiningSheen = vec2(
      clamp(dot(ln, lh) - 0.34 * across * across, 0.0, 1.0),
      1.0 - clamp(dot(ln, lv), 0.0, 1.0)
    );
    vLiningLace = vec2(0.0);
    if (uBriefStyle == 1.0) {
      vec2 hip = vec2(abs(uv.x) / 0.132, (vLiningPanel.y - 0.04) / 0.085);
      vLiningLace.x = atan(hip.x, hip.y + 1e-7) * (10.0 / 3.141592653589793);
      vLiningLace.y = smoothstep(0.31, 0.72, length(hip)) * (1.0 - smoothstep(0.087, 0.115, vLiningPanel.x));
    }
  }
}
`;

const TOON_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uBaseMap;
uniform sampler2D uLightMap;
uniform sampler2D uRampMap;
uniform sampler2D uFaceMap;
uniform sampler2D uMetalMap;


uniform float uHasBaseMap;
uniform float uHasEmissionAlpha;
uniform float uHasLightMap;
uniform float uHasRampMap;
uniform float uHasFaceMap;
uniform float uHasMetalMap;
uniform float uHasStockingCoords;

uniform int uShaderKind; // 0=genshin_body, 1=genshin_face, 2=starrail_body, 3=starrail_face, 4=overlay, 5=lining
uniform float uIsHair;
uniform float uIsBody;
uniform float uIsKeqing;
uniform float uCrystal;
uniform float uIsGreaveSeam;
uniform float uShoeProgressPos;
uniform float uShoeProgressNeg;
uniform float uIsNight;
uniform vec3 uClothColor;
uniform float uModelMinY;
uniform float uModelHeight;
uniform float uCharLegTop;

uniform vec4 uBaseColor;
uniform vec3 uShadowColor;
uniform vec3 uCoolShadowColor;
uniform vec3 uEmissionColor;
uniform float uEmissionScaler;
uniform float uLightArea;
// ── Unity ToonBody.shader per-material constants (loaded from GLB lingxiToon extras) ──
uniform float uUseMat2; uniform float uUseMat3; uniform float uUseMat4; uniform float uUseMat5;
uniform vec3 uMatColor2; uniform vec3 uMatColor3; uniform vec3 uMatColor4; uniform vec3 uMatColor5;
uniform float uTexAlphaUse; uniform float uTexAlphaCutoff;
uniform float uEmissionStrengthLerp;
uniform vec3 uEmissionColorMhy;
uniform float uEmissionScalerAll; uniform float uEmissionScaler1; uniform float uEmissionScaler2;
uniform float uEmissionScaler3; uniform float uEmissionScaler4; uniform float uEmissionScaler5;
uniform float uFaceBlushStrength; uniform vec4 uFaceBlushColor;
uniform float uUseCoolShadow; uniform float uUseLightMapColorAO; uniform float uUseVertexColorAO;
uniform float uUseVertexRampWidth; uniform float uShadowRampWidth; uniform float uUseSaturation;
uniform float uUseShadowTransition;
uniform float uLightIntensityRaw;
uniform float uMTMapBrightness; uniform float uMTMapTileScale; uniform float uMTShininess;
uniform float uMTSpecularScale; uniform float uMTSharpLayerOffset; uniform float uMTSpecularAttenInShadow;
uniform float uMTUseSpecularRamp;
uniform vec3 uMTMapDarkColor; uniform vec3 uMTMapLightColor; uniform vec3 uMTShadowMultiColor;
uniform vec3 uMTSharpLayerColor; uniform vec3 uMTSpecularColor; uniform vec3 uSpecularColor;
uniform float uShininess; uniform float uShininess2; uniform float uShininess3;
uniform float uShininess4; uniform float uShininess5;
uniform float uSpecMulti; uniform float uSpecMulti2; uniform float uSpecMulti4; uniform float uSpecMulti5;
uniform float uWardrobePart; uniform float uJoinedSkinTop;
uniform vec4 uWardrobeFill;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uAmbientColor;
uniform vec3 uAmbientRawColor;
uniform vec3 uMainLightColor;
uniform float uMainLightBrightness;
uniform float uMainLightRatio;
uniform float uPointLightIntensity;
uniform vec4 uPointLightColor;
uniform float uAmbientBrightness;
uniform float uAmbientOn;
uniform float uAmbientRatio;
uniform vec3 uBackRimColor;
uniform float uBackRimIntensity;
uniform vec3 uRimColor;
uniform float uRimIntensity;
uniform float uBrightness;
uniform float uBloomThreshold;
uniform float uBloomIntensity;
// Display-space mood grade (linear multipliers) — matches the original Unity build's
// 时间 slider response (gentle dim + cool shift) instead of the three port's blue night.
uniform vec3 uMoodGrade;
uniform vec3 uHeadForward;
uniform vec3 uHeadRight;
uniform float uBlush;

// Silk & Shade hosiery uniforms
uniform vec3 uHosieryColor;
// Per-leg stocking hem height in rest-space metres (x: side w>=0, y: side w<0)
uniform vec2 uHoseHem;
// Foot-Study optical refinement toggle (1.0 = enabled, 0.0 = legacy baseline for A/B comparison)
uniform float uFootStudyRefine;

// Animated raindrops / wet gloss
uniform float uRaindrops;
uniform float uTime;

// Lining.shader (LcL/Lining) — skirt lining / briefs
uniform vec4 uBriefColor;
uniform vec4 uTrimColor;
uniform vec4 uMeshDye;
uniform vec4 uShadowDye;
uniform float uBriefStyle;
uniform sampler2D uLaceBorder;
uniform float uColorTone;
uniform sampler2D uKnitTransfer;
uniform float uKnitTransferActive;
uniform vec2 uKnitTransferSize;

varying vec2 vUv;
varying vec3 vPositionWS;
varying vec3 vWorldNormal;
varying vec3 vViewPos;
varying vec3 vViewNormal;
varying vec3 vModelPos;
varying float vKnitMember;
varying vec4 vStockingCoords;
varying vec4 vVertColor;
varying float vPullStrain;
varying vec2 vLiningPanel;
varying float vLiningLight;
varying vec2 vLiningSheen;
varying vec2 vLiningLace;
varying float vLiftMask;
varying vec3 vFootAnatomy;
varying float vSeamBlend;

// Soft anime-preserving shoulder roll-off (keeps 0..0.95 crisp & luminous like Unity URP LUT,
// only gently compressing >1.0 HDR highlights instead of graying out midtones like raw ACES)
vec3 animeSoftTone(vec3 c) {
  vec3 hi = max(c - vec3(0.88), vec3(0.0));
  vec3 softHi = hi / (vec3(1.0) + hi * 0.72);
  return min(c, vec3(0.88)) + softHi;
}

#ifndef saturate
#define saturate(x) clamp(x,0.0,1.0)
#endif
${wardrobeShader}
${shoeFragment}
float lxBand(float distance, float width) {
  float aa = max(0.00012, fwidth(distance) * 0.6);
  return 1.0 - smoothstep(width - aa, width + aa, abs(distance));
}
// Upstream ToonBodyLighting.hlsl::ApplyBodyAmbient. ShadeHosiery already folds the
// Noon/Night key into its own flesh/yarn terms (day = _ES_CharacterColorTone), so the
// cloth and lifted shell must compose the ambient rig exactly like this instead of
// multiplying by the raw main-light colour (which turned night presets cyan).
vec3 lxAmbientFinish(vec3 color) {
  vec3 ambient = color * uAmbientBrightness;
  vec3 pointLight = uPointLightIntensity * uPointLightColor.rgb;
  vec3 mainLight = clamp(uMainLightColor.rgb, 0.0, 1.0);
  ambient *= (mainLight * (1.0 - uPointLightColor.a) + pointLight) * uMainLightRatio + 1.0;
  vec3 fill = uAmbientRawColor.rgb * uAmbientRatio;
  return uAmbientOn > 0.5 ? fill * clamp(ambient * 10.0, 0.0, 1.0) + ambient : color;
}
void shadeSurface() {
  clipShoeSeam(vShoeSide > 0.0 ? uShoeProgressPos : uShoeProgressNeg);
  vec4 tex = uHasBaseMap > 0.5 ? texture2D(uBaseMap, vUv) : vec4(1.0);
  vec3 albedo = tex.rgb * uBaseColor.rgb;
  float alpha = uBaseColor.a;

  if (vStockingCoords.w>1.5 && !gl_FrontFacing) discard;

  // StarRail eyebrow / lash overlay — MUST premultiply RGB by alpha for premultipliedAlpha WebGL canvas!
  if (uShaderKind == 4) {
    vec3 col = animeSoftTone(albedo * mix(vec3(0.92), uLightColor, 0.55) * uBrightness) * uMoodGrade;
    float a = clamp(alpha, 0.28, 0.92);
    gl_FragColor = vec4(col * a, a);
    #include <colorspace_fragment>
    return;
  }

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewPos);
  vec3 Nv = normalize(vViewNormal);
  vec3 L = normalize(uLightDir);

  if (!gl_FrontFacing) {
    N = -N;
    Nv = -Nv;
  }

  #ifdef LIFTED_SHELL
    // The pulled stocking membrane is real displaced geometry, but its vertex
    // normal still points like the leg underneath. Rebuild the shading normal
    // from the displaced surface so the taut cone catches light and sheen.
    vec3 liftGn = cross(dFdx(vPositionWS), dFdy(vPositionWS));
    float liftGnLen = length(liftGn);
    if (liftGnLen > 1e-11) {
      liftGn /= liftGnLen;
      if (dot(liftGn, N) < 0.0) liftGn = -liftGn;
      N = normalize(mix(N, liftGn, 0.85));
      Nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
    }
  #endif

  float ndv = max(dot(Nv, V), 0.0);
  // Crystal shoe ornaments (Keqing's hair-atlas FootL/FootR trim): the source
  // hair atlas has no colour under those UVs, so shade them as faceted blue gems.
  if (uCrystal > 0.5) {
    float gemKey = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    // Saturated cobalt ribbon/gem tone sampled from the reference pump trim.
    vec3 gemDeep = vec3(0.020, 0.012, 0.500);
    vec3 gemBright = vec3(0.130, 0.080, 0.780);
    vec3 gem = mix(gemDeep, gemBright, smoothstep(0.20, 0.90, gemKey));
    gem += vec3(0.42, 0.46, 0.90) * pow(1.0 - ndv, 2.0) * 0.28;
    gem += vec3(0.10, 0.12, 0.42) * smoothstep(0.70, 1.0, gemKey) * 0.45;
    gem = animeSoftTone(gem * uBrightness);
    gl_FragColor = vec4(gem * uMoodGrade, 1.0);
    #include <colorspace_fragment>
    return;
  }
  // Crisp silhouette-focused anime rim (avoids washing out flat cheeks/chest)
  float fresnel = pow(1.0 - ndv, 3.2);
  float silhouetteEdge = smoothstep(0.32, 0.82, 1.0 - ndv);

  // ── Face shading (clean luminous SDF anime shading, unified with body tone curve) ──
  if (uShaderKind == 1 || uShaderKind == 3) {
    vec2 lightXZ = normalize(vec2(L.x, L.z) + vec2(1e-4, 0.0));
    vec2 fwdXZ = normalize(vec2(uHeadForward.x, uHeadForward.z) + vec2(1e-4, 0.0));
    vec2 rightXZ = normalize(vec2(uHeadRight.x, uHeadRight.z) + vec2(1e-4, 0.0));

    float fDotL = dot(fwdXZ, lightXZ);
    float rDotL = dot(rightXZ, lightXZ);
    float lit = 1.0;

    if (uHasFaceMap > 0.5) {
      vec2 sdfUv = rDotL > 0.0 ? vec2(1.0 - vUv.x, vUv.y) : vUv;
      vec4 faceSample = texture2D(uFaceMap, sdfUv);
      float sdf = uShaderKind == 3 ? faceSample.a : faceSample.r;
      float threshold = clamp(1.0 - (fDotL * 0.5 + 0.5), 0.0, 1.0);
      lit = smoothstep(threshold - 0.055, threshold + 0.055, sdf + 0.14);
      lit = mix(0.62, 1.0, lit);
    } else {
      float hl = dot(N, L) * 0.5 + 0.5;
      lit = mix(0.76, 1.0, smoothstep(0.28, 0.58, hl));
    }

    vec3 shadowTint = mix(uShadowColor, vec3(0.95, 0.80, 0.84), 0.52);
    float dayTone = clamp(uColorTone, 0.0, 1.0);
    float sssEdge = smoothstep(0.58, 0.80, lit) * (1.0 - smoothstep(0.80, 0.98, lit));
    // Night presets carry a blue key light; the skin should cool only in shadow,
    // never turn cyan where it is lit (upstream keeps the lit face neutral).
    vec3 faceKey = mix(vec3(1.0), uLightColor, dayTone);
    vec3 faceLight = mix(shadowTint * mix(vec3(1.0), uAmbientColor, 0.30), faceKey, lit);
    vec3 col = albedo * faceLight * uBrightness;
    col += albedo * vec3(0.14, 0.04, 0.04) * sssEdge;

    // Delicate anime cheek blush when happy / shy / petted
    if (uBlush > 0.01) {
      float skinLike = smoothstep(0.62, 0.88, albedo.r) * smoothstep(0.50, 0.78, albedo.g);
      col = mix(col, col * vec3(1.04, 0.82, 0.85), uBlush * 0.50 * skinLike);
    }
    col += uRimColor * silhouetteEdge * fresnel * uRimIntensity * 0.32;

    if(uRaindrops>0.5) {
      vec3 halfWS=SafeNormalize(L+normalize(cameraPosition-vPositionWS));
      float lightMask=uHasLightMap>.5?smoothstep(.80,.98,texture2D(uLightMap,vUv).r):1.;
      float mask=lightMask*smoothstep(.32,.60,tex.g)*smoothstep(.02,.09,tex.r-tex.b);
      col=WetSkin(col,RainOnAtlas(vUv,vPositionWS,N,halfWS,uBrightness*(.58+.42*saturate(dot(N,L))),mask,true));
    }
    col = animeSoftTone(col);
    // Face skin calibrated against the Unity reference: daylight warms G/B, night lifts R and trims B.
    col *= mix(vec3(1.10, 1.29, 1.32), vec3(1.19, 1.21, 1.12), uIsNight);
    gl_FragColor = vec4(col * uMoodGrade, 1.0);
    #include <colorspace_fragment>
    return;
  }

  // ── Lining.shader (LcL/Lining): skirt lining / briefs, direct URP port ──
  if (uShaderKind == 5) {
    if (vUv.x < -1.0) {
      // Shared skirt lining returns opaque deep indigo.
      vec3 flatCol = mix(vec3(0.016, 0.009, 0.037), vec3(0.056, 0.031, 0.11), vLiningLight);
      gl_FragColor = vec4(flatCol * uMoodGrade, 1.0);
      #include <colorspace_fragment>
      return;
    }
    float lx = vUv.x;
    float edge = min(vUv.y, vLiningPanel.x);
    float trim = 0.26 * lxBand(edge - 0.0014, 0.00043);
    float shine = 0.15;
    float laceAlpha = 0.86;
    float net = 0.0, stitch = 0.0, weave = 0.0;
    if (uBriefStyle == 1.0) {
      // Mirror a symmetric repeat at front/back; angle keeps the embroidery from
      // stretching flat over the sides of the hips.
      vec4 lace = texture2D(uLaceBorder, vec2(vLiningLace.x, edge / 0.024));
      float amount = vLiningLace.y;
      trim = mix(trim, lace.r, amount);
      stitch = lace.g * amount;
      weave = lace.b * amount;
      net = amount * saturate((0.81 - lace.a) * 1.73 + 0.78 * lace.b + 0.42 * lace.g);
      laceAlpha = mix(0.86, lace.a, amount);
      shine = 0.105 + 0.24 * stitch + 0.045 * lace.b;
    } else if (uBriefStyle == 2.0) {
      trim = max(trim, 0.85 * lxBand(edge - 0.005, 0.0012) + 0.45 * lxBand(edge - 0.009, 0.00055));
      shine = 0.25;
    } else if (uBriefStyle == 3.0) {
      vec2 p = vec2(lx, vLiningPanel.x) * vec2(42.0, 54.0);
      vec2 d = abs(fract(vec2(p.x + p.y, p.x - p.y) + 0.5) - 0.5);
      float fade = saturate(1.0 - 2.0 * max(fwidth(p.x), fwidth(p.y)));
      trim = max(trim, 0.34 * fade * (1.0 - smoothstep(0.025, 0.095, min(d.x, d.y))));
    }
    vec3 cloth;
    // Broad dyed silk reflection and a narrow, slightly gathered hem.
    float seam = exp2(-edge * 165.0);
    float ripple = sin(128.0 * lx + 190.0 * edge + 1.4 * sin(52.0 * lx)) * exp2(-edge * 85.0);
    float rim = vLiningSheen.y * vLiningSheen.y;
    float silk = pow(saturate(vLiningSheen.x + 0.018 * ripple), 6.0);
    vec3 nightTint = vec3(0.48, 0.55, 0.83);
    if (uMeshDye.a > 0.5) {
      // Shade the backing independently of the embroidery. A fine dark
      // foundation keeps light stitches visible over pale hosiery.
      float deep = 1.0 - smoothstep(0.04, 0.28, uBriefColor.g);
      float facing = 1.0 - rim;
      float night = 1.0 - saturate(uColorTone);
      nightTint = vec3(0.68, 0.72, 0.89);
      float light = smoothstep(0.14, 0.99, vLiningLight) * (0.70 + 0.30 * facing);
      light = mix(light, 0.55, 0.47 * night);
      vec3 baseDye = mix(uShadowDye.rgb, uBriefColor.rgb, light);
      vec3 ground = mix(baseDye, uMeshDye.rgb, net);
      ground *= 1.0 - 0.50 * weave;
      // A broad grazing reflection follows the curved backing.
      float grazing = vLiningSheen.y;
      float satin = saturate(1.0 - 10.0 * (grazing - 0.33) * (grazing - 0.33));
      ground += uTrimColor.rgb * (0.055 * satin * satin * (1.0 - net) * (0.4 + 0.6 * vLiningLight));
      float threadMask = saturate(trim * 0.79 + stitch * 0.30);
      vec3 thread = mix(uTrimColor.rgb, uBriefColor.rgb, 0.13);
      thread = mix(thread, thread.bbb, 0.17 * deep);
      float threadLight = 0.73 + 0.22 * vLiningLight + night * (0.12 + 0.38 * deep);
      cloth = mix(ground, thread * threadLight, threadMask);
      float shelter = 0.82 + 0.18 * smoothstep(0.0, 0.056, vLiningPanel.x);
      cloth *= shelter * (1.0 - 0.23 * seam + 0.06 * ripple);
      float glint = silk * (0.25 + 0.75 * vLiningLight);
      cloth += thread * ((shine + 0.045) * glint + 0.047 * rim + 0.045 * lxBand(edge - 0.001, 0.00045));
      // Dark silk needs more coverage over a bright stocking.
      laceAlpha = mix(laceAlpha, 0.96, 0.21 * net + 0.30 * deep + 0.14 * deep * night);
    } else {
      cloth = mix(uBriefColor.rgb, uTrimColor.rgb, saturate(trim));
      vec3 warm = vec3(0.58, 0.26, 0.19);
      cloth = mix(cloth, warm, 0.042 * (1.0 - seam) * (1.0 - rim));
      cloth *= (0.36 + 0.66 * vLiningLight) * (0.78 + 0.22 * smoothstep(0.0, 0.076, vLiningPanel.x));
      cloth *= 1.0 - 0.17 * seam + 0.045 * ripple;
      vec3 thread = mix(uBriefColor.rgb, uTrimColor.rgb, 0.44) + 0.055;
      cloth += thread * (shine * silk * (0.38 + 0.62 * vLiningLight) + 0.12 * rim
                       + 0.048 * lxBand(edge - 0.001, 0.00045));
    }
    // Unity night keeps cloth/lingerie brighter than skin relative to the global grade.
    cloth *= mix(vec3(1.0), vec3(1.14, 1.20, 1.12), uIsNight);
    float dense = saturate(max(seam, trim) + 0.65 * rim);
    float opacity = mix(laceAlpha, 0.99, dense);
    gl_FragColor = vec4(cloth * uMoodGrade, opacity);
    #include <colorspace_fragment>
    return;
  }

  // ── Body / Hair / Dress / Silk Hosiery cel shading ──
  vec4 lm = uHasLightMap > 0.5 ? texture2D(uLightMap, vUv) : vec4(0.0, 1.0, 0.0, 1.0);
  // Subtle AO from LightMap.g (keep creases sculpted without graying out broad cloth)
  float ao = uHasLightMap > 0.5 ? mix(0.72, 1.0, smoothstep(0.06, 0.52, lm.g)) : 1.0;
  float ndl = dot(N, L);
  float halfLambert = ndl * 0.5 + 0.5;
  float shadeVal = clamp(halfLambert * ao, 0.0, 1.0);

  // Preserve painted shadows and trim when tinting the clothing palette
  float level = (vModelPos.y - uModelMinY) / max(0.5, uModelHeight);
  if (uClothColor.r > 0.0 && uIsHair < 0.5 && level > 0.31 && level < 0.805) {
    float lightness = dot(albedo, vec3(0.299, 0.587, 0.114));
    float skin = smoothstep(0.40, 0.70, albedo.r) * smoothstep(0.025, 0.10, albedo.r - albedo.b);
    float chroma = max(max(albedo.r, albedo.g), albedo.b) - min(min(albedo.r, albedo.g), albedo.b);
    albedo = mix(albedo, lightness * uClothColor, 0.86 * (1.0 - skin) * smoothstep(0.015, 0.1, chroma));
  }

  // ── Authentic Silk & Shade Hosiery using exact per-vertex _STOCKING_COORDS (Unity UV2) ──
  // ShadeHosiery itself switches per leg between yarn/contact shading and the bare
  // procedural skin once the hem has rolled past or the hose is removed.
  float stockingMask = 0.0;
  if (uHasStockingCoords > .5 && uShaderKind != 5) {
    stockingMask = smoothstep(.96,.99,vKnitMember)*(1.-smoothstep(.01,.03,abs(abs(vStockingCoords.w)-1.)));
    // Shoe vertices share the body material but sample the painted shoe band of the
    // atlas (original ToonBody excludes them from hosiery when _FittedHose == 0).
    float shoeW = step(0.5, vShoeWeight);
    stockingMask *= 1.0 - shoeW;
  }
  #ifdef LIFTED_SHELL
    if (stockingMask <= .001) discard;
  #endif

  // ── Authentic LcL ToonBody lighting LUT path (Genshin body, shader kind 0) ──
  // Ported verbatim from Assets/Shaders/ToonBody.shader / three/app/toon.ts:
  // packed shadow ramp (10 rows = 5 material bands x warm/cool), AO/vertex-ramp width,
  // then CharacterLight ambient + point + main composition.
  vec3 col;
  if (uShaderKind == 0) {
    // ── Faithful port of Assets/Shaders/ToonBody.shader (UniversalForward) ──
    // Material constants come from the GLB lingxiToon extras (floats/colors).
    float diffuseW = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
    float ndhBody = max(dot(N, normalize(V + L)), 0.001);
    float materialIndex = 1.0;
    if (uUseMat2 > 0.5 && lm.w >= 0.8) materialIndex = 2.0;
    if (uUseMat3 > 0.5 && lm.w >= 0.4 && lm.w < 0.6) materialIndex = 3.0;
    if (uUseMat4 > 0.5 && lm.w >= 0.2 && lm.w < 0.4) materialIndex = 4.0;
    if (uUseMat5 > 0.5 && lm.w >= 0.6 && lm.w < 0.8) materialIndex = 5.0;
    bool m2 = materialIndex == 2.0;
    bool m3 = materialIndex == 3.0;
    bool m4 = materialIndex == 4.0;
    bool m5 = materialIndex == 5.0;
    vec3 materialColor = m2 ? uMatColor2 : vec3(1.0);
    materialColor = m3 ? uMatColor3 : materialColor;
    materialColor = m4 ? uMatColor4 : materialColor;
    materialColor = m5 ? uMatColor5 : materialColor;
    vec3 mainTexColor = albedo * materialColor;
    // Only Keqing's GLB maps the low-cut pump shaft onto a tan atlas band; tint that band to
    // rich readable violet-navy satin leather instead of crushing every character's shoes to black!
    float shoeLeather = step(0.5, uIsKeqing) * step(0.5, vShoeWeight) * smoothstep(0.032, 0.042, vModelPos.y)
      * (1.0 - smoothstep(0.085, 0.105, vModelPos.y));
    mainTexColor = mix(mainTexColor, vec3(0.068, 0.056, 0.145), shoeLeather * 0.82);

    // AO from LightMap.g (signed remap), vertex colour AO and painted ramp
    float lightMapOffset = lm.g - 0.5;
    float aoBody = uUseLightMapColorAO > 0.5 ? lightMapOffset : 0.0;
    aoBody = dot(vec2(aoBody), abs(vec2(aoBody))) + 0.5;
    aoBody *= vVertColor.r;
    aoBody = uUseVertexColorAO > 0.5 ? aoBody : lightMapOffset;
    bool aoLow = aoBody < 0.05;
    bool aoHigh = aoBody > 0.95;
    float adjBody = (aoBody + diffuseW) * 0.5;
    float diffuseBinarized = aoHigh ? 1.0 : adjBody;
    diffuseBinarized = aoLow ? 0.0 : diffuseBinarized;
    bool inDiffuseShadow = diffuseBinarized < uLightArea;
    diffuseBinarized = (uLightArea - diffuseBinarized) / uLightArea;
    float shadowRampWidth = max(vVertColor.g * 2.0, 0.01) * uShadowRampWidth;
    float rampWidthBody = uUseVertexRampWidth > 0.5 ? shadowRampWidth : uShadowRampWidth;
    float rampValue = min(diffuseBinarized / max(rampWidthBody, 1e-4), 1.0);
    rampValue = 1.0 - rampValue;
    float rampX = inDiffuseShadow ? rampValue : 1.0;

    float lightIntensity = min(uLightIntensityRaw * 2.0, 1.0);
    vec3 finalLightColorMain;
    vec3 finalSpecular = vec3(0.0);
    float alphaValue = 0.0;
    bool useEmission = (tex.a > 0.01) && (uTexAlphaUse == 2.0);

    if (lm.x > 0.9) {
      // MatCap / metal path
      vec3 normalVS = normalize((viewMatrix * vec4(N, 0.0)).xyz);
      vec2 matCapUV = normalVS.xy * uMTMapTileScale * 0.5 + 0.5;
      float dbM = inDiffuseShadow ? diffuseBinarized : 0.0;
      float mtMapValue = saturate(texture2D(uMetalMap, matCapUV).r * uMTMapBrightness);
      vec3 finalSpecColor = mix(uMTMapDarkColor, uMTMapLightColor, mtMapValue) * mainTexColor;
      float specularMT = saturate(pow(ndhBody, uMTShininess) * uMTSpecularScale);
      vec3 specularColor;
      if (uMTSharpLayerOffset < specularMT) {
        specularColor = uMTSharpLayerColor;
      } else if (uMTUseSpecularRamp > 0.5) {
        specularColor = texture2D(uRampMap, vec2(specularMT, 0.5)).xyz * lm.zzz;
      } else {
        specularColor = specularMT * uMTSpecularColor * lm.zzz;
      }
      finalSpecular = specularColor;
      vec3 adjustedShadowColor = mix(vec3(1.0), uMTShadowMultiColor, dbM);
      vec3 finalShadowColorMT = uUseShadowTransition > 0.5 ? adjustedShadowColor : uMTShadowMultiColor;
      vec3 specularWithShadow = finalSpecColor * finalShadowColorMT;
      vec3 specularWithMainLight = finalSpecColor * uMainLightBrightness;
      vec3 finalLightColorMT = inDiffuseShadow ? specularWithShadow : specularWithMainLight;
      finalLightColorMain = lightIntensity < 1.0 ? mix(specularWithShadow, finalLightColorMT, lightIntensity) : finalLightColorMT;
      finalSpecular *= uMainLightBrightness;
    } else {
      // Non-metal: packed shadow ramp (warm/cool) + two-shadow blend
      vec3 shadowColor1;
      float materialIndexOffset = materialIndex - 1.0;
      float shadowCoordOffset = materialIndexOffset * 0.1 + 0.05;
      bool useCool = uUseCoolShadow > 0.5;
      if (useCool) {
        float tempV = materialIndexOffset * 0.1 + 0.55;
        float coordZ = 1.0 - shadowCoordOffset;
        float coordW = 1.0 - tempV;
        vec3 rampCoolA = texture2D(uRampMap, vec2(rampX, 1.0 - coordW)).rgb;
        vec3 rampWarmA = texture2D(uRampMap, vec2(rampX, 1.0 - coordZ)).rgb;
        shadowColor1 = mix(rampCoolA, rampWarmA, uColorTone);
      } else {
        shadowColor1 = texture2D(uRampMap, vec2(rampX, shadowCoordOffset)).rgb;
      }
      vec3 shadowColor2;
      if (lightIntensity < 1.0) {
        if (useCool) {
          float tempV = materialIndexOffset * 0.1 + 0.55;
          float coordZ = 1.0 - shadowCoordOffset;
          float coordW = 1.0 - tempV;
          vec3 s1 = texture2D(uRampMap, vec2(0.0, 1.0 - coordZ)).rgb;
          vec3 s2 = texture2D(uRampMap, vec2(0.0, 1.0 - coordW)).rgb;
          shadowColor2 = mix(s2, s1, uColorTone);
        } else {
          shadowColor2 = texture2D(uRampMap, vec2(0.0, shadowCoordOffset)).rgb;
        }
      } else {
        shadowColor2 = vec3(0.0);
      }
      vec3 mainLightColorB = mainTexColor * uMainLightBrightness;
      mainLightColorB = inDiffuseShadow ? mainTexColor * shadowColor1 : mainLightColorB;
      float lumB = dot(mainLightColorB, vec3(0.299, 0.587, 0.114));
      vec3 satAdjusted = mix(mainLightColorB, vec3(lumB), uUseSaturation);
      vec3 combineColor = mainTexColor * shadowColor2;
      vec3 finalShadowColorB = satAdjusted - mainTexColor * combineColor;
      finalShadowColorB = lightIntensity * finalShadowColorB + combineColor;
      finalLightColorMain = lightIntensity < 1.0 ? finalShadowColorB : satAdjusted;

      // Specular (material bands; stocking band handled by ShadeHosiery elsewhere)
      if (!(m3 && stockingMask < 0.5)) {
        float shininess = m2 ? uShininess2 : (m4 ? uShininess4 : uShininess5);
        float strength = m2 ? uSpecMulti2 : (m4 ? uSpecMulti4 : uSpecMulti5);
        if (m3) { shininess = uShininess3; strength = uSpecMulti; }
        float specB = pow(max(ndhBody, 0.001), materialIndex == 1.0 ? uShininess : shininess);
        strength = materialIndex == 1.0 ? uSpecMulti : strength;
        float maskB = lm.x * step(1.0 - lm.z, specB);
        finalSpecular = vec3(maskB * specB * strength) * uSpecularColor * uMainLightBrightness;
      }
    }
    if (stockingMask < 0.5) {
      finalSpecular *= min(lightIntensity, 1.0);
      // ShapeDaylightDiffuse: pale surfaces (skin, light trim) cool/pink-tint to stay under bloom
      vec3 shapeAlbedo = tex.rgb;
      float pale = smoothstep(0.38, 0.86, min(shapeAlbedo.r, shapeAlbedo.g));
      float facingShape = clamp(diffuseW, 0.0, 1.0);
      vec3 shapeTint = mix(vec3(0.74, 0.53, 0.56), vec3(0.94, 0.76, 0.72), facingShape);
      finalLightColorMain *= mix(vec3(1.0), shapeTint, pale * clamp(uColorTone * uWardrobeFill.a, 0.0, 1.0));
    }

    // Emission (MainTex.a mask on hair / glowing trim)
    if (useEmission) alphaValue = tex.a;
    vec3 emBase = mainTexColor * uEmissionColorMhy * uEmissionScalerAll;
    vec3 emColor = materialIndex == 1.0 ? emBase * uEmissionScaler1 : emBase;
    emColor = m2 ? emBase * uEmissionScaler2 : emColor;
    emColor = m3 ? emBase * uEmissionScaler3 : emColor;
    emColor = m4 ? emBase * uEmissionScaler4 : emColor;
    emColor = m5 ? emBase * uEmissionScaler5 : emColor;
    vec3 finalLightColor = finalLightColorMain + finalSpecular;
    vec3 combCol = mix(finalLightColor, emColor, alphaValue);
    combCol = useEmission ? combCol : finalLightColor;

    // FastTonemap + emissionValue factor from ToonBody.shader
    float maxC = max(combCol.r, max(combCol.g, combCol.b));
    float wC = maxC > 1.0 ? maxC : 1.0;
    if (maxC > 1.0) combCol /= maxC;
    float emissionStrength = mix(alphaValue, 1.0, uEmissionStrengthLerp);
    float emissionValue = mix(min(wC, 1.1), wC, emissionStrength);
    emissionValue = sqrt(clamp(emissionValue * 0.05, 0.0, 1.0));
    emissionValue = emissionValue * emissionValue * 20.0;
    combCol *= emissionValue;
    col = lxAmbientFinish(combCol);
    // Skin mask evaluated on the shaded colour: the hair mesh also carries the arm/shoulder
    // skin in this atlas, so hue (not the mesh flag) separates skin from hair strands.
    float skinNight = smoothstep(0.45, 0.70, col.r) * smoothstep(0.05, 0.13, col.r - col.b) * (1.0 - stockingMask);
    if (uIsHair > 0.5) {
      // Head crown needs a stronger lift than the long strands falling across the chest.
      // Calibrated against the Unity reference: local hair ran ~8% bright in daylight and
      // ~15% bright at night (blue channel worst), so both endpoints carry a tone trim.
      vec3 hairTop = mix(vec3(1.30, 1.37, 1.30) * vec3(0.76, 0.77, 0.87),
        vec3(1.46, 1.56, 1.40) * vec3(0.92, 0.93, 0.86), 1.0 - uIsNight);
      vec3 hairBase = mix(vec3(1.06, 1.09, 1.08) * vec3(0.76, 0.77, 0.87),
        vec3(1.06, 1.09, 1.08) * vec3(0.92, 0.93, 0.86), 1.0 - uIsNight);
      vec3 hairGain = mix(hairBase, hairTop, smoothstep(0.74, 0.88, level));
      float strand = smoothstep(0.0, 0.05, col.b - col.r);
      col *= mix(vec3(1.0), hairGain, strand);
    }
    // Skin tone: daylight warms G / trims blue, night keeps less red than the raw grade.
    col *= mix(vec3(1.0), mix(vec3(1.04, 1.16, 0.95), vec3(1.21, 1.31, 0.89), uIsNight), skinNight);
    // Unity night also cools dims the dress cloth slightly relative to the global grade.
    float dressNight = (1.0 - step(0.5, uIsHair)) * (1.0 - skinNight) * (1.0 - stockingMask);
    col *= mix(vec3(1.0), mix(vec3(1.0), vec3(0.895, 0.895, 0.93), dressNight), uIsNight);
    // Dress blue cloth: local is redder/grayer than the reference cyan-blue.
    float dressBlueMask = smoothstep(0.05, 0.14, col.b - max(col.r, col.g))
      * (1.0 - step(0.5, uIsHair)) * (1.0 - skinNight) * (1.0 - step(0.5, vShoeWeight));
    vec3 blueGain = mix(vec3(0.46, 0.52, 1.13), vec3(0.54, 0.78, 1.10), smoothstep(0.40, 0.60, level));
    col *= mix(vec3(1.0), blueGain, dressBlueMask);
    // Dark bodice cloth: local renders ~15% brighter than the reference.
    float dressDarkMask = (1.0 - smoothstep(0.06, 0.13, max(col.r, max(col.g, col.b))))
      * (1.0 - step(0.5, uIsHair)) * (1.0 - skinNight) * (1.0 - step(0.5, vShoeWeight));
    col *= mix(vec3(1.0), vec3(0.80, 0.76, 0.93), dressDarkMask);
  } else {
    // ── Body / Hair / Dress cel shading (Star Rail body & remaining shader kinds) ──
    float lightEdge = clamp(uLightArea, 0.38, 0.60);
    float cel = smoothstep(lightEdge - 0.055, lightEdge + 0.055, shadeVal);

    vec3 shadowMult = uShadowColor;
    if (uHasRampMap > 0.5) {
      float mId = uShaderKind == 2 ? clamp(lm.a * 4.0 + 0.15, 0.08, 0.92) : clamp(lm.a, 0.04, 0.96);
      float rowV = uShaderKind == 2 ? mId : (uIsNight > 0.5 ? 0.52 + mId * 0.44 : 0.04 + mId * 0.44);
      float rampU = clamp(smoothstep(0.16, lightEdge + 0.04, shadeVal), 0.04, 0.96);
      vec3 rampCol = texture2D(uRampMap, vec2(rampU, rowV)).rgb;
      vec3 cleanShadow = mix(uCoolShadowColor, rampCol, 0.84);
      shadowMult = mix(cleanShadow, vec3(1.0), cel);
    } else {
      shadowMult = mix(uShadowColor, vec3(1.0), cel);
    }

    // Gentle sky/floor tint without multiplying shadow dark a second time!
    float hemiT = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 ambientTint = mix(uAmbientColor * vec3(1.02, 0.98, 0.97), uAmbientColor * vec3(0.97, 1.00, 1.05), hemiT);
    vec3 lightTerm = mix(mix(vec3(1.0), ambientTint, 0.34),
      mix(vec3(1.0), uLightColor, clamp(uColorTone, 0.0, 1.0)), cel);
    col = albedo * shadowMult * lightTerm * uBrightness * 0.93;

    // Warm SSS terminator line on exposed skin
    float isExposedSkin = smoothstep(0.58, 0.82, albedo.r) * smoothstep(0.44, 0.70, albedo.g) * (1.0 - stockingMask);
    float sssBand = smoothstep(lightEdge - 0.14, lightEdge, shadeVal) * (1.0 - smoothstep(lightEdge, lightEdge + 0.14, shadeVal)) * isExposedSkin;
    col += albedo * vec3(0.16, 0.05, 0.04) * sssBand;

    // Vivid anime saturation clarity
    float colLuma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(colLuma), col, 1.10);
  }

  // Specular, dual-band hair angel-ring & metallic MatCap highlights
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);

  if (uShaderKind != 0) {
  if (uIsHair > 0.5 && stockingMask < 0.1) {
    float specMask = uHasLightMap > 0.5 ? lm.b : 0.45;
    float hairRing = smoothstep(0.72, 0.93, ndh) * (0.30 + 0.68 * specMask);
    float hairSoft = pow(ndh, 8.0) * 0.12;
    col += (albedo * 0.48 + vec3(0.52)) * (hairRing * 0.36 + hairSoft) * uLightColor * uBrightness;
  } else if (stockingMask < 0.1) {
    float metalMask = uHasLightMap > 0.5 ? smoothstep(0.76, 0.92, lm.r) : 0.0;
    if (metalMask > 0.02) {
      vec2 matcapUv = Nv.xy * 0.48 + 0.5;
      vec3 mc = uHasMetalMap > 0.5 ? texture2D(uMetalMap, matcapUv).rgb : vec3(pow(ndh, 14.0));
      col = mix(col, albedo * (0.66 + mc * 1.32) * uBrightness, metalMask * 0.78);
    }
    float specMask = uHasLightMap > 0.5 ? lm.b : 0.0;
    float spec = pow(ndh, 24.0) * specMask * 0.45;
    col += uLightColor * spec * uBrightness;
  }

  // Restored MainTex.alpha self-emission (glowing visions, runes, trim accents)
  if (uHasEmissionAlpha > 0.5 && uEmissionScaler > 0.01 && stockingMask < 0.1) {
    float emMask = smoothstep(0.18, 0.85, tex.a);
    float emPower = min(1.35, uEmissionScaler * 0.22);
    col += albedo * uEmissionColor * emMask * emPower;
  }
  } // end shared extras (kind != 0)

  vec3 viewWS = normalize(cameraPosition-vPositionWS);
  vec3 halfWS = SafeNormalize(L+viewWS);
  if (stockingMask>.001) {
    vec4 rest=vStockingCoords;
    vec2 radial=rest.xz-vec2(sign(rest.w)*(.031+.047*rest.y),-.013+.05*rest.y);
    radial*=inversesqrt(max(dot(radial,radial),.00001));
    vec2 leg=smoothstep(vec2(-.12),vec2(.94),vec2(radial.y,-sign(rest.w)*radial.x));
    // KnitTransfer render-target mask: continuous cloth-separation lift under
    // this pixel (the lifted shell writes its tent weight there each frame).
    float transferMask = 0.0;
    #ifndef LIFTED_SHELL
      transferMask = uKnitTransferActive > .5
        ? texture2D(uKnitTransfer, SCREEN_PIXEL / max(uKnitTransferSize, vec2(1.0))).r : 0.0;
    #endif
    Varyings surface=Varyings(rest,vPositionWS,vec4(vPositionWS,vPullStrain),vec4(leg,0.0,transferMask),vVertColor);
    vec4 base=vec4(albedo,1.);
    vec3 diffuse,reflection;
    float coverage;
    vec2 yarn=vec2(vUv.x+.46*vUv.y,vUv.y-.46*vUv.x)*760.;
    vec2 fibers=(abs(fract(yarn)-.5)*4.-1.)*saturate(1.-2.45*fwidth(yarn));
    ShadeHosiery(surface,N,viewWS,L,dot(fibers,vec2(.68,.46)),base,diffuse,reflection,coverage);
    #ifdef LIFTED_SHELL
      // Detached cloth pass. coverage carries ShadeHosiery's alpha out
      // (topAlpha = layerAlpha * lift) for the lifted layer, so the tented
      // patch stays a sheer optical layer over the fitted skin below.
      float shellLift = smoothstep(.18, .78, vLiftMask);
      if (coverage < 0.004 || shellLift < 0.02) discard;
      #ifdef KNIT_MASK_PASS
        // Store the continuous lift the fitted body fades its yarn with.
        gl_FragColor = vec4(shellLift, 0.0, 0.0, 1.0);
        return;
      #endif
      // Taut nylon sheen: the stretched membrane catches a tight highlight and a
      // pale grazing rim, so the pulled cone reads as fabric instead of flat skin.
      vec3 liftV = normalize(cameraPosition - vPositionWS);
      float taut = pow(saturate(dot(N, SafeNormalize(L + liftV))), 16.0);
      float tautRim = pow(saturate(1.0 - abs(dot(N, liftV))), 2.2);
      vec3 liftedCol = lxAmbientFinish(diffuse + reflection);
      liftedCol += vec3(0.96, 0.94, 1.0) * taut * (0.16 + 0.62 * vPullStrain);
      liftedCol += vec3(0.62, 0.58, 0.76) * tautRim * (0.06 + 0.16 * vPullStrain);
      liftedCol = animeSoftTone(liftedCol);
      float shellAlpha = clamp(coverage * (1.35 + 0.45 * vPullStrain), 0.0, 1.0);
      gl_FragColor = vec4(liftedCol * uMoodGrade, shellAlpha);
      #include <colorspace_fragment>
      return;
    #else
      // Unity hosiery night falloff is height dependent: calves dim (~0.75), thighs/hem stay
      // near the cloth grade (~0.86); apply the calf dim only below the knee.
      vec3 hoseNight = mix(vec3(1.0), mix(vec3(0.87, 0.89, 0.83), vec3(1.20, 1.29, 1.21), smoothstep(0.12, 0.24, level)), uIsNight);
      vec3 hoseTone = lxAmbientFinish(diffuse+reflection) * hoseNight * vec3(1.16, 1.22, 1.08);
      col=mix(col, hoseTone, stockingMask);
      if (uIsKeqing > 0.5) {
        // Reference shin yarn reads slightly warmer than the raw dye below the knee.
        float shin = 1.0 - smoothstep(0.16, 0.44, vModelPos.y);
        col = mix(col, col * vec3(1.055, 1.03, 0.965), stockingMask * shin);
      }
    #endif
  } else if(uRaindrops>.5 && uIsHair<.5) {
    float mask=smoothstep(.81,.95,lm.a)*(1.-smoothstep(.06,.25,lm.r))
      *smoothstep(.40,.70,tex.r)*smoothstep(.0,.055,tex.r-tex.b);
    col=WetSkin(col,RainOnAtlas(vUv,vPositionWS,N,halfWS,uBrightness*(.58+.42*saturate(ndl)),mask,false));
  }

  // Crisp silhouette-locked rim light (emulates Depth Rim without greasing up flat surfaces)
  float rimDir = smoothstep(-0.20, 0.55, ndl + 0.35);
  float rimFactor = silhouetteEdge * fresnel * mix(0.42, 1.0, rimDir) * uRimIntensity;
  col += uRimColor * rimFactor * (uIsHair > 0.5 ? 0.96 : 0.76);

  // Soft bloom-like highlight gleam + unified anime soft-shoulder tone curve
  float peak = smoothstep(uBloomThreshold, uBloomThreshold + 0.46, max(col.r, max(col.g, col.b)));
  col += col * peak * (uBloomIntensity * 0.66);
  col = animeSoftTone(col);

  // Sculpted bare-foot vs stocking-clad foot optical finish across all 6 companions.
  #ifdef HAS_FOOT_ANATOMY
    {
      float archM = vFootAnatomy.x;
      float nailM = vFootAnatomy.y;
      float creaseM = vFootAnatomy.z;
      float sockCov = stockingMask * step(.001, vStockingCoords.w > 0. ? uHoseHem.x : uHoseHem.y);
      float bareCov = 1.0 - smoothstep(0.08, 0.52, sockCov);
      // Fade every foot-only finish out at the ankle ring so the shading equals
      // the authored leg above the seam (continuous tone, no cuff band).
      float footBody = 1.0 - clamp(vSeamBlend, 0.0, 1.0);
      // Warm peach-rose subsurface blush along sole/arch border and toe tips when barefoot.
      float tipBlush = smoothstep(0.115, 0.165, vModelPos.z) * smoothstep(0.002, 0.030, vModelPos.y);
      vec3 bareBlush = mix(vec3(1.0), vec3(1.045, 0.945, 0.930), clamp(archM * 0.7 + tipBlush * 0.65, 0.0, 1.0) * footBody);
      col *= mix(vec3(1.0), bareBlush, bareCov * footBody);
      // Soft AO tucked between sculpted toes and ankle hollows (softened smoothly under tight nylon).
      col *= 1.0 - creaseM * footBody * mix(0.24, 0.09, smoothstep(0.08, 0.52, sockCov));

      // Foot-Study dermis.js + lacquer optical refinement (toggleable via uFootStudyRefine)
      if (uFootStudyRefine > 0.5) {
        // 1) RGB-split tissue wrap subsurface scattering on bare foot & toes
        vec3 sssWrap = vec3(0.52, 0.32, 0.245);
        vec3 tissue = pow(clamp((ndl + sssWrap) / (1.0 + sssWrap), 0.0, 1.0), vec3(1.33, 1.26, 1.20));
        float termZone = smoothstep(-0.32, 0.28, ndl) * (1.0 - smoothstep(0.28, 0.76, ndl));
        float soleZone = (1.0 - smoothstep(0.006, 0.026, vModelPos.y)) * smoothstep(0.01, 0.14, vModelPos.z);
        float instepZone = smoothstep(0.018, 0.058, vModelPos.y) * smoothstep(0.02, 0.125, vModelPos.z) * smoothstep(0.25, 0.85, N.y);
        // Subtle dorsal extensor tendon specular modulation along the instep
        float tendonRidges = (0.5 + 0.5 * cos((abs(vModelPos.x) - 0.042) * 235.0)) * instepZone;
        float skinSpec = pow(saturate(dot(N, halfWS)), 18.0) * (0.12 + 0.16 * tendonRidges) * (0.35 + 0.65 * saturate(ndl + 0.35));
        float footRim = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.8);
        vec3 dermisLift = col * (tissue - vec3(0.55)) * vec3(0.24, 0.11, 0.09) * bareCov * footBody;
        vec3 roseEdge = vec3(0.95, 0.38, 0.34) * (termZone * 0.13 + soleZone * 0.11 + tipBlush * 0.10 + footRim * 0.09) * bareCov * footBody;
        col += dermisLift + roseEdge + vec3(1.0, 0.93, 0.90) * skinSpec * bareCov * footBody;
        // Micro interdigital deepening between toes
        col *= 1.0 - creaseM * bareCov * footBody * 0.14;
      }

      // Natural toenail gloss specular + subtle pale lunula tip when barefoot.
      if (bareCov > 0.01 && nailM > 0.02) {
        vec3 nailTint = mix(col, vec3(0.97, 0.84, 0.85), uFootStudyRefine > 0.5 ? 0.44 : 0.34);
        float nailSpec = pow(saturate(dot(N, halfWS)), 32.0) * (0.28 + 0.45 * saturate(ndl + 0.25));
        float nailExtra = 0.0;
        if (uFootStudyRefine > 0.5) {
          // Foot-Study lacquer dual-arc softbox reflection + sharp glint
          float ndhN = saturate(dot(N, halfWS));
          float softboxArc = pow(ndhN, 10.0) * 0.22 + pow(ndhN, 72.0) * 0.62;
          float nailRim = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.2) * 0.16;
          nailExtra = softboxArc + nailRim;
        }
        col = mix(col, nailTint + vec3(1.0, 0.91, 0.94) * (nailSpec + nailExtra), nailM * bareCov * footBody);
      }
      // Stocking-clad foot: silky grazing sheen over curved instep and pressure tint near heel/ball.
      if (sockCov > 0.05) {
        float footSheen = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.4) * smoothstep(0.010, 0.075, vModelPos.y);
        float padPress = (1.0 - smoothstep(0.004, 0.022, vModelPos.y)) * (0.14 + 0.10 * clamp(1.0 - abs(vModelPos.z - 0.06) * 8.0, 0.0, 1.0));
        col *= 1.0 - padPress * sockCov;
        float boost = uFootStudyRefine > 0.5 ? 0.24 : 0.14;
        col += vec3(0.95, 0.93, 1.0) * footSheen * boost * sockCov * _Hose.z;
      }
      // Subtle cuff contact shadow when a bare ankle emerges from an armored greave (e.g. JinLiu).
      if (uIsGreaveSeam > 0.5 && vSeamBlend > 0.001) {
        float sbAO = clamp(vSeamBlend, 0.0, 1.0);
        col *= 1.0 - sbAO * sbAO * 0.34;
      }
    }
  #endif

  // Leg skin SSS + longitudinal silk hosiery anisotropic micro-sheen & cuff indentation (Foot-Study craft)
  if (uFootStudyRefine > 0.5 && uHasStockingCoords > 0.5 && vKnitMember > 0.5 && vShoeWeight < 0.5) {
    float legHemH = vStockingCoords.w > 0.0 ? uHoseHem.x : uHoseHem.y;
    float legY = vStockingCoords.y;
    float underStocking = stockingMask * step(0.001, legHemH) * (1.0 - smoothstep(legHemH - 0.012, legHemH + 0.006, legY));
    float bareLeg = 1.0 - underStocking;
    // Bare leg warm subsurface scattering along calf/thigh grazing shadow edge
    if (bareLeg > 0.05) {
      float legTerm = smoothstep(-0.28, 0.24, ndl) * (1.0 - smoothstep(0.24, 0.72, ndl));
      float legRim = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.6);
      col += col * vec3(0.20, 0.07, 0.06) * legTerm * bareLeg;
      col += vec3(1.0, 0.88, 0.86) * legRim * 0.07 * bareLeg;
    }
    // Stocking-clad leg: longitudinal silk yarn anisotropy + gentle elastic cuff compression shadow
    if (underStocking > 0.05) {
      vec3 legAxis = vec3(0.0, 1.0, 0.0);
      vec3 T = normalize(legAxis - N * dot(legAxis, N));
      float th = dot(T, halfWS);
      float anisoSpec = pow(saturate(sqrt(max(0.0, 1.0 - th * th))), 26.0) * (0.28 + 0.72 * saturate(ndl + 0.35));
      float grazingSheen = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.2) * (0.4 + 0.6 * saturate(ndl + 0.4));
      col += mix(vec3(0.88, 0.86, 0.96), vec3(1.0, 0.96, 0.98), 0.5) * (anisoSpec * 0.14 + grazingSheen * 0.12) * underStocking * clamp(_Hose.z, 0.25, 1.4);
      // Elastic band indentation shadow right at the stocking cuff edge
      float distToHem = abs(legY - legHemH);
      float cuffBand = exp(-pow(distToHem / 0.0085, 2.0)) * step(0.05, legHemH) * step(legHemH, 0.96);
      col *= 1.0 - cuffBand * 0.16;
    }
  }

  // Universal shoe finish across all 6 models: crisp sole grounding, readable satin/leather sheen,
  // and realistic darkened cushioned interior lining when shoes are slipped off.
  if (vShoeWeight > 0.5) {
    float shoeSide = vModelPos.x >= 0.0 ? 1.0 : -1.0;
    float shoeProg = shoeSide > 0.0 ? uShoeProgressPos : uShoeProgressNeg;
    if (!gl_FrontFacing && shoeProg > 0.04) {
      // Looking inside a removed shoe shows a dark cushioned liner with soft cavity AO.
      float depthAO = 0.55 + 0.45 * smoothstep(0.0, 0.08, vModelPos.y);
      col = mix(col * vec3(0.24, 0.22, 0.28), vec3(0.035, 0.028, 0.044), 0.72) * depthAO;
    } else {
      float soleAO = smoothstep(0.0, 0.028, vModelPos.y);
      // Lift overly crushed dark shadows on footwear while preserving sculptural form & gold/trim detail.
      float shoeWrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
      vec3 shoeFloor = albedo * (0.20 + 0.16 * shoeWrap) + vec3(0.014, 0.012, 0.020);
      col = max(col, shoeFloor);
      col *= mix(0.86, 1.0, soleAO);
      float shoeFres = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.4);
      float shoeSpec = pow(saturate(dot(N, halfWS)), 20.0) * (0.26 + 0.54 * saturate(ndl + 0.35));
      col += vec3(0.92, 0.93, 1.0) * (shoeFres * 0.16 + shoeSpec * 0.24) * (0.35 + 0.65 * soleAO);
    }
  }

  if (uIsKeqing > 0.5 && uIsHair < 0.5 && uWardrobePart < 0.5) {
    // Unity paints the back of the pump onto the stocking and crowns the front
    // rim with a silver crystal fringe. Reproduce that silhouette in model space
    // with proper key-light wrap and satin leather sheen so it never turns pitch black.
    vec3 sp = vModelPos;
    if (sp.y < 0.215 && abs(sp.x) < 0.095) {
      float side = sp.x >= 0.0 ? 1.0 : -1.0;
      // The painted pump back leaves with the shoe when it slips off.
      float worn = 1.0 - smoothstep(0.0, 0.35, side > 0.0 ? uShoeProgressPos : uShoeProgressNeg);
      vec3 rel = vec3(sp.x - side * 0.032, sp.y, sp.z + 0.014);
      float rr = max(length(rel.xz), 1e-4);
      float front = rel.z / rr;
      float rimY = mix(0.176, 0.101, smoothstep(-0.05, 0.55, front));
      // The embedded-hose foot below the shell is satin indigo-navy inside the pump;
      // only the raised front opening exposes the stocking.
      float cover = (1.0 - smoothstep(rimY - 0.003, rimY + 0.002, sp.y)) * smoothstep(0.004, 0.010, sp.y) * worn;
      float nUp = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      float keyWrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
      float pumpFres = pow(saturate(1.0 - abs(dot(N, viewWS))), 2.5);
      float pumpSpec = pow(saturate(dot(N, halfWS)), 22.0) * (0.28 + 0.55 * keyWrap);
      vec3 navy = mix(vec3(0.048, 0.040, 0.115), vec3(0.140, 0.120, 0.265), clamp(nUp * 0.55 + keyWrap * 0.45, 0.0, 1.0));
      navy += vec3(0.76, 0.78, 0.96) * (pumpFres * 0.14 + pumpSpec * 0.22);
      col = mix(col, navy, cover);
      // Silver crystal fringe along the front rim.
      float band = smoothstep(0.12, 0.42, front);
      float cy = (sp.y - rimY) / 0.020;
      float ang = atan(rel.x, max(rel.z, 1e-4));
      float tooth = abs(fract(ang * 10.0 + 0.5) - 0.5) * 2.0;
      float crownH = 0.34 + 0.66 * tooth;
      float crown = band * step(-0.22, cy) * (1.0 - smoothstep(crownH - 0.14, crownH + 0.05, cy)) * worn;
      vec3 crownCol = mix(vec3(0.075, 0.068, 0.145), vec3(0.260, 0.255, 0.365), smoothstep(0.10, 0.55, tooth + cy * 0.35));
      crownCol = mix(crownCol, vec3(0.680, 0.675, 0.800), smoothstep(0.55, 1.0, tooth * 0.7 + cy * 0.5));
      col = mix(col, crownCol, crown);
    }
  }

  gl_FragColor = vec4(col * uMoodGrade, 1.0);
  #include <colorspace_fragment>
}

#ifdef SURFACE_PICK
  uniform float surfaceId;
  layout(location=1) out vec4 surfaceWorld;
  layout(location=2) out vec4 surfaceChart;
#endif
void main() {
  shadeSurface();
  #ifdef SURFACE_PICK
    if (gl_FragColor.a < .05) discard;
    // Negative ids keep even opaque canvas clear colors outside the id range.
    gl_FragColor = vec4(vModelPos, -surfaceId);
    surfaceWorld = vec4(vPositionWS, vShoeWeight > .5 ? -1. : vKnitMember);
    surfaceChart = vStockingCoords;
  #endif
}
`;

const OUTLINE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

#ifdef HAS_SMOOTH_NORMAL
  attribute vec3 _smooth_normal;
#endif
#ifdef HAS_STOCKING_COORDS
  attribute vec4 _stocking_coords;
#endif
#ifdef HAS_FOOT_ANATOMY
  attribute vec3 _footAnatomy;
  attribute float _seamBlend;
#endif
attribute vec2 _footwear;
attribute float _grabWeight;

uniform float uOutlineWidth;
uniform vec3 uPullOrigin;
uniform vec3 uPullDelta;
uniform float uPullStrength;
uniform float uShoeProgress;
uniform vec3 uShoePivotPos;
uniform vec3 uShoePivotNeg;
uniform vec3 uShoeBindPos;
uniform vec3 uShoeBindNeg;
uniform vec3 uShoeRestPos;
uniform vec3 uShoeRestNeg;
uniform vec3 uShoeSlidePos;
uniform vec3 uShoeSlideNeg;

${hosieryHemShader}
${shoeVertex}
void main() {
  #ifdef HAS_SMOOTH_NORMAL
    vec3 objectNormal = vec3(_smooth_normal);
  #else
    vec3 objectNormal = vec3(normal);
  #endif

  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>
${surfaceDisplacement}
  #include <skinning_vertex>

  if (uPullStrength > 0.001) {
    vec3 d = position - uPullOrigin;
    // Must match the cloth pull kernel of the main vertex shader so outlines stay glued to it.
    float falloff = clamp(exp(-dot(d, d) * 52.0) * uPullStrength * _grabWeight, 0.0, 1.0);
    transformed += uPullDelta * falloff;
  }

  vShoeWeight=max(0.,_footwear.y);
  vShoeSide=_footwear.x;
  vShoeCut=(_footwear.x>0.0 ? uShoeProgressPos : uShoeProgressNeg)>.035 ? _footwear.y : 0.0;
  lxApplyFootwear(transformed, position, _footwear);

  // Vertex color alpha suppresses unwanted internal lines on face (eyelids, nose bridge, lips)
  float widthWeight = 1.0;
  #ifdef USE_COLOR_ALPHA
    widthWeight = color.a;
  #endif

  vec4 mvPos = modelViewMatrix * vec4(transformed, 1.0);
  vec4 clipPos = projectionMatrix * mvPos;

  // Distance-compensated extrusion so lines stay razor-crisp at both desktop buddy and studio zoom
  float distScale = clamp(clipPos.w * 0.36, 0.42, 1.35);
  float seamFade = 1.0;
  #ifdef HAS_FOOT_ANATOMY
    float hemOn = 0.0;
    #ifdef HAS_STOCKING_COORDS
      hemOn = step(0.001, _stocking_coords.w > 0.0 ? uHoseHem.x : uHoseHem.y);
    #endif
    seamFade = mix(1.0, 1.0 - smoothstep(0.0, 0.85, _seamBlend), hemOn) * (1.0 - step(1.5, _seamBlend));
  #endif
  vec3 extrudeNormal = normalize(objectNormal);
  transformed += extrudeNormal * (uOutlineWidth * widthWeight * distScale * seamFade);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
uniform vec3 uOutlineColor;
uniform float uShoeProgressPos;
uniform float uShoeProgressNeg;
${shoeFragment}
void main() {
  clipShoeSeam(vShoeSide > 0.0 ? uShoeProgressPos : uShoeProgressNeg);
  gl_FragColor = vec4(uOutlineColor, 1.0);
  #include <colorspace_fragment>
}
`;

function toVec3Color(arr: number[] | undefined, fallback: [number, number, number]): THREE.Color {
  if (!arr || arr.length < 3) return new THREE.Color(fallback[0], fallback[1], fallback[2]);
  return new THREE.Color(
    Math.min(1.15, Math.max(0, arr[0])),
    Math.min(1.15, Math.max(0, arr[1])),
    Math.min(1.15, Math.max(0, arr[2])),
  );
}

function toVec4Color(arr: number[] | undefined, fallback: [number, number, number, number]): THREE.Vector4 {
  if (!arr || arr.length < 4) return new THREE.Vector4(...fallback);
  return new THREE.Vector4(
    Math.min(1.12, Math.max(0, arr[0])),
    Math.min(1.12, Math.max(0, arr[1])),
    Math.min(1.12, Math.max(0, arr[2])),
    Math.min(1.0, Math.max(0, arr[3])),
  );
}

function shaderKindCode(kind: LingxiToonExtra['kind']): number {
  switch (kind) {
    case 'genshin_face': return 1;
    case 'starrail_body': return 2;
    case 'starrail_face': return 3;
    case 'starrail_overlay': return 4;
    case 'lining': return 5;
    default: return 0;
  }
}

function numParam(val: string | number | undefined, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

async function loadGltfTexture(
  gltf: GLTF,
  texIndex: number | null | undefined,
  srgb: boolean,
  clampEdge = false,
): Promise<THREE.Texture | null> {
  if (texIndex == null || texIndex < 0) return null;
  try {
    const tex = (await gltf.parser.getDependency('texture', texIndex)) as THREE.Texture | null;
    if (!tex) return null;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.flipY = false;
    if (clampEdge) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
    }
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function createFootShadowDisc(name: string, radius: number, baseOpacity: number): {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
} {
  const geo = new THREE.CircleGeometry(radius, 28);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    name,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: { value: baseOpacity },
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `precision mediump float; uniform float uOpacity; varying vec2 vUv; void main() {
      float d = length(vUv - 0.5) * 2.0;
      float core = smoothstep(1.0, 0.08, d);
      float a = core * core * uOpacity;
      // Premultiplied alpha output for crisp desktop compositing
      vec3 col = vec3(0.05, 0.035, 0.11);
      gl_FragColor = vec4(col * a, a);
    }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = -2;
  return { mesh, mat };
}

export async function upgradeGltfToAnimeToon(gltf: GLTF, characterId: string): Promise<HumanCharacterBundle> {
  const root = new THREE.Group();
  root.name = `human_${characterId}`;
  root.add(gltf.scene);

  const toonMaterials: THREE.ShaderMaterial[] = [];
  const outlineMaterials: THREE.ShaderMaterial[] = [];
  const outlineMeshes: THREE.Mesh[] = [];
  const morphMeshes: THREE.SkinnedMesh[] = [];
  const effectHairNodes: THREE.Object3D[] = [];
  const eyeStarNodes: THREE.Object3D[] = [];
  const defaultBaseTextures = new Map<THREE.ShaderMaterial, THREE.Texture>();
  const variantTextures: Record<string, THREE.Texture> = {};
  const ownedTextures = new Set<THREE.Texture>();
  const meshKnitTex = getMeshKnitTexture();

  const charExtras = (gltf.asset?.extras as {
    lingxiCharacter?: {
      variants?: Record<string, number>;
      bindPoseLocals?: Record<string, BindPoseLocal>;
    };
  } | undefined)?.lingxiCharacter;

  const bindPoseLocals: Record<string, BindPoseLocal> = charExtras?.bindPoseLocals ?? {};

  const albedos = new Map<number, THREE.Texture>();
  async function albedo(index: number, source: THREE.Texture) {
    const cached = albedos.get(index);
    if (cached) return cached;
    ownedTextures.add(source);
    try {
      const result = await decodeAlbedo(gltf, index, source);
      albedos.set(index, result);
      return result;
    } catch (error) {
      console.warn('Albedo decode failed', characterId, index, error);
      return source;
    }
  }

  if (charExtras?.variants) {
    await Promise.all(
      Object.entries(charExtras.variants).map(async ([key, idx]) => {
        const tex = await loadGltfTexture(gltf, idx, true);
        if (tex) {
          variantTextures[key] = await albedo(idx, tex);
          ownedTextures.add(variantTextures[key]);
        }
      }),
    );
  }

  const meshesToUpgrade: THREE.Mesh[] = [];
  gltf.scene.traverse((obj) => {
    const extras = obj.userData as { hiddenByDefault?: boolean; isEffectHair?: boolean; isEyeStar?: boolean };
    if (extras?.isEffectHair || obj.name === 'EffectHair' || obj.name === 'Furina_EffectHair') {
      effectHairNodes.push(obj);
      obj.visible = false;
    }
    if (extras?.isEyeStar || obj.name === 'EyeStar') {
      eyeStarNodes.push(obj);
      obj.visible = false;
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      meshesToUpgrade.push(mesh);
      mesh.frustumCulled = false;
      const skinned = mesh as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh && skinned.morphTargetDictionary && Object.keys(skinned.morphTargetDictionary).length > 0) {
        morphMeshes.push(skinned);
      }
    }
  });

  // Keqing's HairInteractive mesh also carries the old shoe ornaments weighted to the
  // foot bones. Their UVs land on transparent pixels of the hair atlas, so once the
  // body boots are removed (bare feet) they poke out as black spikes. Strip those
  // triangles; the visible crystal trim is rebuilt separately by the footwear rig.
  if (characterId === 'keqing') {
    const hair = meshesToUpgrade.find((m) => m.name === 'hair') as THREE.SkinnedMesh | undefined;
    const geo = hair?.geometry;
    const idx = geo?.getIndex();
    const si = geo?.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
    const sw = geo?.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
    if (hair?.isSkinnedMesh && idx && si && sw && hair.skeleton?.bones?.length) {
      const bones = hair.skeleton.bones;
      const footDominant = new Uint8Array(si.count);
      for (let i = 0; i < si.count; i++) {
        let best = 0;
        let bestW = sw.getX(i);
        const w1 = sw.getY(i);
        if (w1 > bestW) { best = 1; bestW = w1; }
        const w2 = sw.getZ(i);
        if (w2 > bestW) { best = 2; bestW = w2; }
        const w3 = sw.getW(i);
        if (w3 > bestW) { best = 3; bestW = w3; }
        const joint = best === 0 ? si.getX(i) : best === 1 ? si.getY(i) : best === 2 ? si.getZ(i) : si.getW(i);
        const boneName = bones[joint]?.name ?? '';
        if (/^(foot|toe)/i.test(boneName)) footDominant[i] = 1;
      }
      const arr = idx.array;
      const kept: number[] = [];
      for (let t = 0; t < arr.length; t += 3) {
        const a = arr[t];
        const b = arr[t + 1];
        const c = arr[t + 2];
        if (footDominant[a] && footDominant[b] && footDominant[c]) continue;
        kept.push(a, b, c);
      }
      if (kept.length !== arr.length) {
        geo!.setIndex(new THREE.BufferAttribute(new Uint32Array(kept), 1));
      }
    }
  }

  gltf.scene.updateMatrixWorld(true);
  // Purify cross-skinned arm-to-cloth vertices and stitch upper thigh <-> pelvis seamlessly
  // so running, high kicks & K-Pop dances never tear thighs or snag coats/sleeves on arms!
  repairHumanSkinning(root, characterId);
  // Pick up procedural thigh-socket bridge created by repairHumanSkinning (e.g. HuangQuan gap fix).
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && m.name === 'body_thigh_bridge' && !meshesToUpgrade.includes(m)) {
      meshesToUpgrade.push(m);
    }
  });
  const fullBox = new THREE.Box3();
  for (const m of meshesToUpgrade) {
    if (!m.visible) continue;
    m.geometry.computeBoundingBox();
    if (m.geometry.boundingBox) fullBox.union(m.geometry.boundingBox);
  }
  const modelMinY = fullBox.isEmpty() ? 0 : fullBox.min.y;
  const modelHeight = fullBox.isEmpty() ? 1.65 : Math.max(0.8, fullBox.max.y - fullBox.min.y);

  const legTopByChar: Record<string, number> = {
    keqing: 0.49,
    huangquan: 0.48,
    jinliu: 0.48,
    yaemiko: 0.50,
    raiden: 0.49,
    furina: 0.45,
  };
  const charLegTop = legTopByChar[characterId] ?? 0.48;

  // Full-length stocking hem in rest-space metres (matches the _stocking_coords.y leg chart).
  const HOSE_TOP_BY_CHAR: Record<string, number> = {
    keqing: 0.995, huangquan: 0.848, jinliu: 0.896, yaemiko: 0.844, raiden: 0.892, furina: 0.748,
  };
  const hoseTop = HOSE_TOP_BY_CHAR[characterId] ?? 0.9;
  // Shared live accessory state: every toon + outline material references these same objects.
  const wardrobe = new Wardrobe();
  const hoseHem = { value: new THREE.Vector2(hoseTop, hoseTop) };
  const footStudyRefine = { value: 1.0 };
  const hoseAnim = {
    cur: [hoseTop, hoseTop],
    target: [hoseTop, hoseTop],
    speed: 0.95, // metres per second while rolling the hem up/down
    top: hoseTop,
  };
  const shoeUniforms = {
    uShoeProgress: { value: 0 },
    uShoeTravel:{value:0},
    uShoeProgressPos: { value: 0 },
    uShoeProgressNeg: { value: 0 },
    uShoePivotPos: { value: new THREE.Vector3() },
    uShoePivotNeg: { value: new THREE.Vector3() },
    uShoeBindPos: { value: new THREE.Vector3() },
    uShoeBindNeg: { value: new THREE.Vector3() },
    uShoeRestPos: { value: new THREE.Vector3() },
    uShoeRestNeg: { value: new THREE.Vector3() },
    uShoeSlidePos: { value: new THREE.Vector3(0, -0.012, 0.055) },
    uShoeSlideNeg: { value: new THREE.Vector3(0, -0.012, 0.055) },
  };
  // Shoes begin to slip once the take-off / put-on action has reached down to the feet.
  const shoeAnim = { cur: 0, target: 0, duration: 1.05, delay: 0 };
  // Live hosiery pinch state: KnitPull (radius, lift, tension, moving layer) and the
  // cast-shadow anchor/travel consumed by ShadeHosiery.
  const knitDrag = { active: false, savedAnchor: new THREE.Vector4(), lastSet: new THREE.Vector4(), rendering: false };
  // KnitTransfer render target (Unity _KnitTransfer): the lifted shell is rasterised
  // each frame into this buffer and sampled by the base body shader for yarn ownership.
  const knitTransferUniforms = {
    uKnitTransfer: { value: WHITE_TEX as THREE.Texture },
    uKnitTransferActive: { value: 0 },
    uKnitTransferSize: { value: new THREE.Vector2(1, 1) },
  };
  let knitTransferTarget: THREE.WebGLRenderTarget | null = null;
  const knitMaskMeshes: THREE.SkinnedMesh[] = [];
  const knitMaskSet = new Set<THREE.Object3D>();
  const knitMaskMaterials: THREE.ShaderMaterial[] = [];

  const materialUpgradeCache = new Map<string, THREE.ShaderMaterial>();
  const origMaterialsToDispose = new Set<THREE.Material>();
  const outlineMeshesToAdd: Array<{ parent: THREE.Object3D; outline: THREE.Mesh }> = [];
  const defaultMood = MOOD_PRESETS.daylight;

  async function buildToonMaterial(orig: THREE.Material, hasStockingCoords: boolean, hasUv1 = false, shell = false, hasFootAnatomy = false, footSideKey = ''): Promise<THREE.ShaderMaterial> {
    const cacheKey = `${orig.uuid}:${hasStockingCoords ? 1 : 0}:${hasUv1 ? 1 : 0}:${shell ? 1 : 0}:${hasFootAnatomy ? 1 : 0}:${footSideKey}`;
    const cached = materialUpgradeCache.get(cacheKey);
    if (cached) return cached;
    origMaterialsToDispose.add(orig);

    const std = orig as THREE.MeshStandardMaterial;
    const extra = (orig.userData?.lingxiToon ?? {}) as LingxiToonExtra;
    const kind = extra.kind ?? (orig.name.toLowerCase().includes('face') ? 'genshin_face' : 'genshin_body');
    const kindCode = shaderKindCode(kind);

    const laceCfg = kind === 'lining' ? extra.textures?._LaceBorder : null;
    const [loadedBase, lightMap, rampMap, faceMap, metalMap, laceBorder] = await Promise.all([
      !std.map && extra.baseTex != null ? loadGltfTexture(gltf, extra.baseTex, true) : Promise.resolve(std.map ?? null),
      loadGltfTexture(gltf, extra.lightMap, false),
      loadGltfTexture(gltf, extra.rampMap, true, true),
      loadGltfTexture(gltf, extra.faceMap, false, true),
      loadGltfTexture(gltf, extra.metalMap, true),
      laceCfg ? loadGltfTexture(gltf, laceCfg.index, laceCfg.srgb !== false) : Promise.resolve(null),
    ]);
    let baseMap: THREE.Texture | null = loadedBase;
    if (baseMap) {
      if (extra.baseTex != null) baseMap = await albedo(extra.baseTex, baseMap);
      baseMap.colorSpace = THREE.SRGBColorSpace;
      baseMap.flipY = false;
      baseMap.anisotropy = 4;
      ownedTextures.add(baseMap);
    }

    for (const t of [lightMap, rampMap, faceMap, metalMap]) {
      if (t) ownedTextures.add(t);
    }

    // Lining.shader embroidered lace sheet (tiles around the hips: repeat wrap).
    if (laceBorder) {
      laceBorder.wrapS = THREE.RepeatWrapping;
      laceBorder.wrapT = THREE.RepeatWrapping;
      laceBorder.needsUpdate = true;
      ownedTextures.add(laceBorder);
    }

    const cols = extra.colors ?? {};
    const flts = extra.floats ?? {};
    let baseColor = toVec4Color(cols._Color ?? cols._BaseColor, [1, 1, 1, 1]);
    if (kind === 'lining') {
      const bc = cols._BriefColor ?? [0.24, 0.15, 0.38, 1.0];
      baseColor = new THREE.Vector4(bc[0], bc[1], bc[2], 1.0);
    }
    const liningBrief = toVec4Color(cols._BriefColor, [0.24, 0.15, 0.38, 1.0]);
    const liningTrim = toVec4Color(cols._TrimColor, [0.78, 0.64, 0.93, 1.0]);
    const liningMeshDye = toVec4Color(cols._MeshDye, [0, 0, 0, 0]);
    const liningShadowDye = toVec4Color(cols._ShadowDye, [0, 0, 0, 1]);
    const liningStyle = flts._BriefStyle ?? 0;

    const shadowCol = toVec3Color(
      cols._FirstShadowMultColor ?? cols._MTShadowMultiColor ?? cols._ShadowColor,
      kindCode === 1 || kindCode === 3 ? [0.95, 0.80, 0.83] : [0.82, 0.78, 0.88],
    );
    const coolShadowCol = toVec3Color(
      cols._CoolShadowMultColor ?? cols._MTShadowMultiColor ?? cols._FirstShadowMultColor,
      [0.78, 0.76, 0.88],
    );
    const emissionCol = toVec3Color(
      cols._EmissionColor_MHY ?? cols._EmissionColor,
      [0.95, 0.98, 1.0],
    );
    const rawEmissionScaler = flts._EmissionScaler ?? flts._EmissionStrength ?? 0;
    const lightArea = flts._LightArea ?? 0.50;

    const isOverlay = kind === 'starrail_overlay';
    const isLining = kind === 'lining';
    const isCrystal = orig.name.toLowerCase().includes('crystal');
    const defines: Record<string, string> = {};
    if (hasStockingCoords) defines.HAS_STOCKING_COORDS = '1';
    if (hasUv1) defines.HAS_UV1 = '1';
    if (shell) defines.LIFTED_SHELL = '1';
    if (hasFootAnatomy) defines.HAS_FOOT_ANATOMY = '1';

    const mat = new THREE.ShaderMaterial({
      name: `${orig.name}_toon${shell ? '_lifted' : ''}`,
      vertexShader: TOON_VERTEX_SHADER,
      fragmentShader: TOON_FRAGMENT_SHADER,
      defines,
      side: THREE.DoubleSide,
      transparent: isOverlay || isLining || shell,
      depthWrite: shell ? false : (isLining ? true : !isOverlay),
      uniforms: {
        uBaseMap: { value: baseMap ?? WHITE_TEX },
        uLightMap: { value: lightMap ?? DEFAULT_LIGHTMAP_TEX },
        uRampMap: { value: rampMap ?? WHITE_TEX },
        uFaceMap: { value: faceMap ?? WHITE_TEX },
        uMetalMap: { value: metalMap ?? WHITE_TEX },
        uLaceBorder: { value: laceBorder ?? WHITE_TEX },
        ...wardrobe.uniforms,
        ...knitTransferUniforms,
        _WardrobePart: {value:0},
        uHasBaseMap: { value: baseMap ? 1.0 : 0.0 },
        uHasEmissionAlpha: { value: extra.hasEmissionAlpha && rawEmissionScaler > 0.05 ? 1.0 : 0.0 },
        uHasLightMap: { value: lightMap ? 1.0 : 0.0 },
        uHasRampMap: { value: rampMap ? 1.0 : 0.0 },
        uHasFaceMap: { value: faceMap ? 1.0 : 0.0 },
        uHasMetalMap: { value: metalMap ? 1.0 : 0.0 },
        uHasStockingCoords: { value: hasStockingCoords ? 1.0 : 0.0 },
        uShaderKind: { value: kindCode },
        uCrystal: { value: isCrystal ? 1.0 : 0.0 },
        uIsHair: { value: isCrystal ? 0.0 : (extra.isHair || orig.name.toLowerCase().includes('hair') ? 1.0 : 0.0) },
        uIsBody: { value: extra.isBody || orig.name.toLowerCase().includes('body') ? 1.0 : 0.0 },
        uIsKeqing: { value: characterId === 'keqing' ? 1.0 : 0.0 },
        uIsGreaveSeam: { value: 0.0 },
        uIsNight: { value: defaultMood.isNight },
        uClothColor: { value: new THREE.Vector3() },
        uModelMinY: { value: modelMinY },
        uModelHeight: { value: modelHeight },
        uCharLegTop: { value: charLegTop },
        uBaseColor: { value: baseColor },
        uBriefColor: { value: liningBrief },
        uTrimColor: { value: liningTrim },
        uMeshDye: { value: liningMeshDye },
        uShadowDye: { value: liningShadowDye },
        uBriefStyle: { value: liningStyle },
        uColorTone: { value: defaultMood.colorTone },
        uSpecMulti3: { value: flts._SpecMulti3 ?? 0.1 },
        uLiftLayer: { value: shell ? 1.0 : 0.0 },
        uShadowColor: { value: shadowCol },
        uCoolShadowColor: { value: coolShadowCol },
        uEmissionColor: { value: emissionCol },
        uEmissionScaler: { value: rawEmissionScaler },
        uLightArea: { value: lightArea },
        uUseMat2: { value: flts._UseMaterial2 ?? 0 },
        uUseMat3: { value: flts._UseMaterial3 ?? 0 },
        uUseMat4: { value: flts._UseMaterial4 ?? 0 },
        uUseMat5: { value: flts._UseMaterial5 ?? 0 },
        uMatColor2: { value: toVec3Color(cols._Color2, [1, 1, 1]) },
        uMatColor3: { value: toVec3Color(cols._Color3, [1, 1, 1]) },
        uMatColor4: { value: toVec3Color(cols._Color4, [1, 1, 1]) },
        uMatColor5: { value: toVec3Color(cols._Color5, [1, 1, 1]) },
        uTexAlphaUse: { value: flts._MainTexAlphaUse ?? 0 },
        uTexAlphaCutoff: { value: flts._MainTexAlphaCutoff ?? 0.5 },
        uEmissionStrengthLerp: { value: flts._EmissionStrengthLerp ?? 0 },
        uEmissionColorMhy: { value: toVec3Color(cols._EmissionColor_MHY ?? cols._EmissionColor, [1, 1, 1]) },
        uEmissionScalerAll: { value: flts._EmissionScaler ?? 1 },
        uEmissionScaler1: { value: flts._EmissionScaler1 ?? 1 },
        uEmissionScaler2: { value: flts._EmissionScaler2 ?? 1 },
        uEmissionScaler3: { value: flts._EmissionScaler3 ?? 1 },
        uEmissionScaler4: { value: flts._EmissionScaler4 ?? 1 },
        uEmissionScaler5: { value: flts._EmissionScaler5 ?? 1 },
        uFaceBlushStrength: { value: flts._FaceBlushStrength ?? 0 },
        uFaceBlushColor: { value: toVec4Color(cols._FaceBlushColor, [1, 0.8, 0.7, 1]) },
        uUseCoolShadow: { value: flts._UseCoolShadowColorOrTex ?? 1 },
        uUseLightMapColorAO: { value: flts._UseLightMapColorAO ?? 1 },
        uUseVertexColorAO: { value: flts._UseVertexColorAO ?? 1 },
        uUseVertexRampWidth: { value: flts._UseVertexRampWidth ?? 1 },
        uShadowRampWidth: { value: flts._ShadowRampWidth ?? 1 },
        uUseSaturation: { value: flts._UseSaturation ?? 0 },
        uUseShadowTransition: { value: flts._UseShadowTransition ?? 0 },
        uLightIntensityRaw: { value: flts._LightIntensity ?? 1 },
        uMTMapBrightness: { value: flts._MTMapBrightness ?? 1 },
        uMTMapTileScale: { value: flts._MTMapTileScale ?? 1 },
        uMTShininess: { value: flts._MTShininess ?? 10 },
        uMTSpecularScale: { value: flts._MTSpecularScale ?? 1 },
        uMTSharpLayerOffset: { value: flts._MTSharpLayerOffset ?? 1 },
        uMTSpecularAttenInShadow: { value: flts._MTSpecularAttenInShadow ?? 0.2 },
        uMTUseSpecularRamp: { value: flts._MTUseSpecularRamp ?? 0 },
        uMTMapDarkColor: { value: toVec3Color(cols._MTMapDarkColor, [0.875, 0.84, 0.765]) },
        uMTMapLightColor: { value: toVec3Color(cols._MTMapLightColor, [1, 0.984, 0.949]) },
        uMTShadowMultiColor: { value: toVec3Color(cols._MTShadowMultiColor, [0.845, 0.622, 0.622]) },
        uMTSharpLayerColor: { value: toVec3Color(cols._MTSharpLayerColor, [1, 1, 1]) },
        uMTSpecularColor: { value: toVec3Color(cols._MTSpecularColor, [1, 1, 1]) },
        uSpecularColor: { value: toVec3Color(cols._SpecularColor, [1, 1, 1]) },
        uShininess: { value: flts._Shininess ?? 10 },
        uShininess2: { value: flts._Shininess2 ?? 10 },
        uShininess3: { value: flts._Shininess3 ?? 10 },
        uShininess4: { value: flts._Shininess4 ?? 10 },
        uShininess5: { value: flts._Shininess5 ?? 10 },
        uSpecMulti: { value: flts._SpecMulti ?? 0.03 },
        uSpecMulti2: { value: flts._SpecMulti2 ?? 0.1 },
        uSpecMulti4: { value: flts._SpecMulti4 ?? 0.1 },
        uWardrobePart: { value: flts._WardrobePart ?? 0 },
        uJoinedSkinTop: { value: flts._JoinedSkinTop ?? 0 },
        uWardrobeFill: { value: toVec4Color(cols._WardrobeFill, [0, 0, 0, 1]) },
        uLightDir: { value: new THREE.Vector3(0.38, 0.44, 0.81).normalize() },
        uLightColor: { value: new THREE.Color(...defaultMood.lightColor) },
        uAmbientColor: { value: new THREE.Color(...defaultMood.ambientColor) },
        uAmbientRawColor: { value: new THREE.Color(...defaultMood.ambientRawColor) },
        uMainLightColor: { value: new THREE.Color(...defaultMood.mainColor) },
        uMainLightBrightness: { value: defaultMood.mainBrightness },
        uMainLightRatio: { value: defaultMood.mainRatio },
        uPointLightIntensity: { value: defaultMood.pointIntensity },
        uPointLightColor: { value: new THREE.Vector4(...defaultMood.pointColor) },
        uAmbientBrightness: { value: defaultMood.ambientBrightness },
        uAmbientOn: { value: defaultMood.ambientOn },
        uAmbientRatio: { value: defaultMood.ambientRatio },
        uBackRimColor: { value: new THREE.Color(...defaultMood.backRimColor) },
        uBackRimIntensity: { value: defaultMood.backRimIntensity },
        uRimColor: { value: new THREE.Color(...defaultMood.rimColor) },
        uRimIntensity: { value: defaultMood.baseRim },
        uBrightness: { value: 1.0 },
        uBloomThreshold: { value: defaultMood.bloomThreshold },
        uBloomIntensity: { value: defaultMood.bloomIntensity },
        uMoodGrade: { value: new THREE.Color(1, 1, 1) },
        uHeadForward: { value: new THREE.Vector3(0, 0, 1) },
        uHeadRight: { value: new THREE.Vector3(1, 0, 0) },
        uBlush: { value: 0.0 },
        uPullOrigin: { value: new THREE.Vector3() },
        uPullDelta: { value: new THREE.Vector3() },
        uPullStrength: { value: 0.0 },
        uStockingLeg: { value: 0 },
        uHosieryColor: { value: new THREE.Color(...HOSIERY_COLORS.black) },
        uHoseHem: hoseHem,
        uFootStudyRefine: footStudyRefine,
        uShoeProgress: shoeUniforms.uShoeProgress,
        uShoeTravel: shoeUniforms.uShoeTravel,
        uShoeProgressPos: shoeUniforms.uShoeProgressPos,
        uShoeProgressNeg: shoeUniforms.uShoeProgressNeg,
        uShoePivotPos: shoeUniforms.uShoePivotPos,
        uShoePivotNeg: shoeUniforms.uShoePivotNeg,
        uShoeBindPos: shoeUniforms.uShoeBindPos,
        uShoeBindNeg: shoeUniforms.uShoeBindNeg,
        uShoeRestPos: shoeUniforms.uShoeRestPos,
        uShoeRestNeg: shoeUniforms.uShoeRestNeg,
        uShoeSlidePos: shoeUniforms.uShoeSlidePos,
        uShoeSlideNeg: shoeUniforms.uShoeSlideNeg,
        uRaindrops: { value: 0.0 },
        uTime: { value: 0.0 },
      },
    });
    mat.userData = { origName: orig.name, lingxiToon: extra };
    if (baseMap) defaultBaseTextures.set(mat, baseMap);
    toonMaterials.push(mat);
    materialUpgradeCache.set(cacheKey, mat);
    return mat;
  }

  // Footwear tagging must happen before materials / outline meshes are built because the
  // _footwear attribute lives on the (shared) geometry and is read by both vertex shaders.
  const footwear = prepareFootwear(meshesToUpgrade, characterId, shoeUniforms, root);

  // Material continuity at the replacement ankle. The exported footwear is
  // integrated into the costume, so these feet have their own bind-space chart.
  for (const {geometry} of meshesToUpgrade) {
    const n=geometry.attributes.position.count;
    geometry.setAttribute('_grabWeight',new THREE.Uint8BufferAttribute(new Uint8Array(n),1,true));
    if(!geometry.attributes._footwear)geometry.setAttribute('_footwear',new THREE.BufferAttribute(new Float32Array(n*2),2));
  }
  // Save original materials per mesh before upgrading so indoor-foot inherits exact body shader ramps/lighting.
  const origMatByMesh = new Map<THREE.Mesh, THREE.Material>();
  for (const m of meshesToUpgrade) {
    const first = Array.isArray(m.material) ? m.material[0] : m.material;
    if (first) origMatByMesh.set(m, first);
  }

  function sampleRingSkinTone(srcMesh: THREE.Mesh | undefined, srcRing: number[], srcTex: THREE.Texture | null): THREE.Color | null {
    const uvAttr = srcMesh?.geometry.getAttribute('uv');
    const img = srcTex?.image as (HTMLImageElement | ImageBitmap | HTMLCanvasElement | undefined);
    if (!uvAttr || !img || !srcRing.length || typeof document === 'undefined') return null;
    try {
      const w = (img as { width?: number }).width ?? 0;
      const h = (img as { height?: number }).height ?? 0;
      if (w < 4 || h < 4) return null;
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img as CanvasImageSource, 0, 0, 128, 128);
      const pixels = ctx.getImageData(0, 0, 128, 128).data;
      let r = 0, g = 0, b = 0, n = 0;
      const step = Math.max(1, Math.floor(srcRing.length / 24));
      for (let i = 0; i < srcRing.length; i += step) {
        const vi = srcRing[i];
        const u = ((uvAttr.getX(vi) % 1) + 1) % 1;
        const v = ((uvAttr.getY(vi) % 1) + 1) % 1;
        const px = Math.min(127, Math.max(0, Math.floor(u * 128)));
        const py = Math.min(127, Math.max(0, Math.floor(v * 128)));
        const p = (py * 128 + px) * 4;
        if (pixels[p + 3] < 128) continue;
        r += pixels[p] / 255;
        g += pixels[p + 1] / 255;
        b += pixels[p + 2] / 255;
        n++;
      }
      if (n < 2) return null;
      const srgb = new THREE.Color(r / n, g / n, b / n).convertSRGBToLinear();
      const luma = 0.2126 * srgb.r + 0.7152 * srgb.g + 0.0722 * srgb.b;
      // Ignore dark armored greaves / boot cuffs (e.g. JinLiu) so bare ankles stay warm natural skin.
      if (luma < 0.22) return null;
      return srgb;
    } catch {
      return null;
    }
  }

  const indoorFeet: THREE.Mesh[] = [];
  root.traverse(node=>{
    if(node.name==='indoor-foot' && node instanceof THREE.Mesh) indoorFeet.push(node);
  });
  const indoorFootMats: Array<{ side: number; mat: THREE.ShaderMaterial; baseSkin: THREE.Color }> = [];
  const indoorFootOutlines: Array<{ foot: THREE.Mesh; outline: THREE.Mesh }> = [];
  for(const foot of indoorFeet){
    const geometry=foot.geometry, pos=geometry.getAttribute('position');
    const uv=new Float32Array(pos.count*2);
    const side=geometry.userData.side??(pos.getX(0)>0?1:-1);
    const srcMesh=meshesToUpgrade.find(m=>m.uuid===geometry.userData.sourceMesh);
    const srcColor=srcMesh?.geometry.getAttribute('color');
    const srcRing=(geometry.userData.sourceRing as number[]|undefined)??[];
    const seamStart=(geometry.userData.seamStart as number|undefined)??pos.count;
    const seamBlendAttr=geometry.getAttribute('_seamBlend');
    // Copy vertex color AO from the source ankle ring so ToonBody & ShadeHosiery match across the cut.
    const vcItemSize=srcColor?.itemSize??4;
    let avgR=1,avgG=1,avgB=1,avgA=1;
    if(srcColor && srcRing.length){
      avgR=avgG=avgB=avgA=0;
      for(const si of srcRing){
        avgR+=srcColor.getX(si); avgG+=srcColor.getY(si); avgB+=srcColor.getZ(si);
        avgA+=vcItemSize>=4?srcColor.getW(si):1;
      }
      avgR/=srcRing.length; avgG/=srcRing.length; avgB/=srcRing.length; avgA/=srcRing.length;
    }
    const vertCols=new Float32Array(pos.count*4);
    const restAttr=geometry.getAttribute('_restPos');
    const rimRest:Array<[number,number,number,number,number,number,number,number]>=[];
    if(srcColor&&restAttr&&srcRing.length){
      for(let k=0;k<srcRing.length;k++){
        const gi=seamStart+k, si=srcRing[k];
        rimRest.push([restAttr.getX(gi),restAttr.getY(gi),restAttr.getZ(gi),
          srcColor.getX(si),srcColor.getY(si),srcColor.getZ(si),vcItemSize>=4?srcColor.getW(si):1,0]);
      }
    }
    for(let i=0;i<pos.count;i++){
      if(i>=seamStart && (i-seamStart)<srcRing.length){
        const si=srcRing[i-seamStart];
        if(srcColor){
          vertCols.set([srcColor.getX(si),srcColor.getY(si),srcColor.getZ(si),vcItemSize>=4?srcColor.getW(si):1],4*i);
        }else{
          vertCols.set([1,1,1,1],4*i);
        }
      }else{
        const rawSb=seamBlendAttr?seamBlendAttr.getX(i):0;
        const sb=Math.min(1,Math.max(0,rawSb));
        let cR=avgR,cG=avgG,cB=avgB,cA=avgA;
        if(sb>0&&rimRest.length&&restAttr){
          const rx=restAttr.getX(i),ry=restAttr.getY(i),rz=restAttr.getZ(i);
          let best=null,bd=Infinity;
          for(const q of rimRest){
            const d=(q[0]-rx)**2+(q[1]-ry)**2+(q[2]-rz)**2;
            if(d<bd){bd=d;best=q;}
          }
          if(best){
            const w=sb*sb*(3-2*sb);
            cR=avgR+(best[3]-avgR)*w; cG=avgG+(best[4]-avgG)*w; cB=avgB+(best[5]-avgB)*w; cA=avgA+(best[6]-avgA)*w;
          }
        }
        vertCols.set([
          THREE.MathUtils.lerp(1,cR,sb),
          THREE.MathUtils.lerp(1,cG,sb),
          THREE.MathUtils.lerp(1,cB,sb),
          THREE.MathUtils.lerp(1,cA,sb),
        ],4*i);
      }
      uv.set([pos.getX(i),pos.getZ(i)],2*i);
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(vertCols,4));
    geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    geometry.setAttribute('_grabWeight',new THREE.BufferAttribute(new Uint8Array(pos.count),1));
    geometry.setAttribute('_footwear',new THREE.BufferAttribute(new Float32Array(pos.count*2),2));
    if(!geometry.getAttribute('_seamBlend')){
      geometry.setAttribute('_seamBlend',new THREE.BufferAttribute(new Float32Array(pos.count),1));
    }
    const inheritedOrig = (srcMesh && origMatByMesh.get(srcMesh)) || (foot.material as THREE.Material);
    const mat=await buildToonMaterial(inheritedOrig,true,false,false,Boolean(geometry.attributes._footAnatomy),`foot_${side}`);
    const srcBaseMap = defaultBaseTextures.get(mat) ?? null;
    const sampledSkin = sampleRingSkinTone(srcMesh, srcRing, srcBaseMap);
    const isGreave = characterId === 'jinliu' || (sampledSkin === null && characterId === 'huangquan');
    const baseSkin = sampledSkin ?? new THREE.Color(0.91, 0.72, 0.62);
    // Disable unrelated body UV atlas sampling on the procedural foot surface; use exact matched skin tone instead.
    mat.uniforms.uHasBaseMap.value=0;
    mat.uniforms.uBaseColor.value.set(baseSkin.r,baseSkin.g,baseSkin.b,1.0);
    mat.uniforms.uIsKeqing.value=characterId==='keqing'?1:0;
    mat.uniforms.uIsGreaveSeam.value=isGreave?1:0;
    mat.uniforms._WardrobePart.value=1;
    mat.uniforms.uWardrobePart.value=1;
    mat.side=THREE.DoubleSide;
    foot.material=mat;
    indoorFootMats.push({ side, mat, baseSkin });
    // Matching toon silhouette outline so body_outline never terminates sharply at the ankle cut.
    if(foot.parent && (foot as THREE.SkinnedMesh).isSkinnedMesh){
      const srcExtra = (mat.userData?.lingxiToon ?? {}) as LingxiToonExtra;
      const oc = srcExtra.colors?._OutlineColor ?? srcExtra.colors?._OutlineColor0;
      const outlineColor = (oc && oc.length >= 3 && (oc[0] + oc[1] + oc[2]) > 0.08)
        ? new THREE.Color(Math.pow(oc[0] * 0.48, 2.1), Math.pow(oc[1] * 0.48, 2.1), Math.pow(oc[2] * 0.48, 2.1))
        : new THREE.Color(0.036, 0.026, 0.058);
      const footOutMat = new THREE.ShaderMaterial({
        name: 'indoor-foot_outline',
        vertexShader: OUTLINE_VERTEX_SHADER,
        fragmentShader: OUTLINE_FRAGMENT_SHADER,
        defines: { HAS_STOCKING_COORDS: '1', ...(geometry.attributes._seamBlend ? { HAS_FOOT_ANATOMY: '1' } : {}) },
        side: THREE.BackSide,
        uniforms: {
          uOutlineWidth: { value: 0.00105 },
          uOutlineColor: { value: outlineColor },
          uPullOrigin: { value: new THREE.Vector3() },
          uPullDelta: { value: new THREE.Vector3() },
          uPullStrength: { value: 0.0 },
          uShoeProgress: shoeUniforms.uShoeProgress,
          uShoeTravel: shoeUniforms.uShoeTravel,
          uShoeProgressPos: shoeUniforms.uShoeProgressPos,
          uShoeProgressNeg: shoeUniforms.uShoeProgressNeg,
          uShoePivotPos: shoeUniforms.uShoePivotPos,
          uShoePivotNeg: shoeUniforms.uShoePivotNeg,
          uShoeBindPos: shoeUniforms.uShoeBindPos,
          uShoeBindNeg: shoeUniforms.uShoeBindNeg,
          uShoeRestPos: shoeUniforms.uShoeRestPos,
          uShoeRestNeg: shoeUniforms.uShoeRestNeg,
          uShoeSlidePos: shoeUniforms.uShoeSlidePos,
          uShoeSlideNeg: shoeUniforms.uShoeSlideNeg,
          uHoseHem: hoseHem,
          _HoseTop: wardrobe.uniforms._HoseTop,
          _HoseHemGrip: wardrobe.uniforms._HoseHemGrip,
          _HosePressure: wardrobe.uniforms._HosePressure,
          _FittedHose: wardrobe.uniforms._FittedHose,
          _KnitPull: wardrobe.uniforms._KnitPull,
          _Hose: wardrobe.uniforms._Hose,
          _KnitDamage: wardrobe.uniforms._KnitDamage,
          _KnitEnabled: wardrobe.uniforms._KnitEnabled,
          _KnitBreak: wardrobe.uniforms._KnitBreak,
          _KnitRelease: wardrobe.uniforms._KnitRelease,
          _KnitAnchor: wardrobe.uniforms._KnitAnchor,
        },
      });
      const sk = foot as THREE.SkinnedMesh;
      const footOut = new THREE.SkinnedMesh(geometry, footOutMat);
      footOut.name = 'indoor-foot_outline';
      footOut.bind(sk.skeleton, sk.bindMatrix);
      footOut.position.copy(sk.position);
      footOut.quaternion.copy(sk.quaternion);
      footOut.scale.copy(sk.scale);
      footOut.frustumCulled = false;
      footOut.renderOrder = -1;
      footOut.visible = sk.visible;
      outlineMaterials.push(footOutMat);
      outlineMeshes.push(footOut);
      outlineMeshesToAdd.push({ parent: foot.parent, outline: footOut });
      indoorFootOutlines.push({ foot, outline: footOut });
    }
  }

  for (const mesh of meshesToUpgrade) {
    const hasStockingCoords = Boolean(mesh.geometry.attributes._stocking_coords);
    const hasSmoothNormal = Boolean(mesh.geometry.attributes._smooth_normal);
    const hasUv1 = Boolean(mesh.geometry.attributes._uv1);
    const origMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const upgraded: THREE.ShaderMaterial[] = [];
    for (const m of origMats) {
      if (mesh.name === 'body_thigh_bridge') {
        const bMat = await buildToonMaterial(m, hasStockingCoords, hasUv1, false, false, 'thigh_bridge');
        bMat.uniforms.uHasBaseMap.value = 0;
        bMat.uniforms.uBaseColor.value.set(0.91, 0.72, 0.62, 1.0);
        upgraded.push(bMat);
      } else {
        upgraded.push(await buildToonMaterial(m, hasStockingCoords, hasUv1));
      }
    }
    mesh.material = Array.isArray(mesh.material) ? upgraded : upgraded[0];

    const lowerName = mesh.name.toLowerCase();
    const skipOutline =
      lowerName.includes('eyestar') ||
      lowerName.includes('face2') ||
      lowerName.includes('brow') ||
      lowerName.includes('face_eye') ||
      lowerName === 'eye' ||
      lowerName.includes('innerskirt') ||
      lowerName === 'body_thigh_bridge';

    // Detached hosiery shell: a second skinned layer sharing the body geometry.
    // While a stocking is pinched and dragged, this layer tents toward the hand
    // (LIFTED_SHELL) and fades in over the bare-skin region of the base layer.
    if (hasStockingCoords && (mesh as THREE.SkinnedMesh).isSkinnedMesh && mesh.parent && lowerName !== 'indoor-foot') {
      const firstExtra = (upgraded[0]?.userData?.lingxiToon ?? {}) as LingxiToonExtra;
      if (firstExtra.kind !== 'lining') {
        const shellMat = await buildToonMaterial(origMats[0], hasStockingCoords, hasUv1, true);
        const source = mesh as THREE.SkinnedMesh;
        const shell = new THREE.SkinnedMesh(mesh.geometry, shellMat);
        shell.name = `${mesh.name}_lifted`;
        shell.bindMode = source.bindMode;
        shell.bind(source.skeleton, source.bindMatrix);
        shell.position.copy(source.position);
        shell.quaternion.copy(source.quaternion);
        shell.scale.copy(source.scale);
        shell.frustumCulled = false;
        shell.renderOrder = 3;
        if (source.morphTargetInfluences) {
          shell.morphTargetDictionary = source.morphTargetDictionary;
          shell.morphTargetInfluences = source.morphTargetInfluences;
        }
        mesh.parent.add(shell);
        // KnitTransfer mask pass: same skinned geometry + displacement, rasterised
        // into an offscreen render target so the base surface can look up yarn ownership.
        const maskMat = new THREE.ShaderMaterial({
          name: `${origMats[0].name}_knitmask`,
          vertexShader: TOON_VERTEX_SHADER,
          fragmentShader: TOON_FRAGMENT_SHADER,
          defines: { HAS_STOCKING_COORDS: '1', LIFTED_SHELL: '1', KNIT_MASK_PASS: '1' },
          side: THREE.DoubleSide,
          transparent: false,
          depthWrite: false,
          depthTest: false,
          uniforms: shellMat.uniforms,
        });
        knitMaskMaterials.push(maskMat);
        const mask = new THREE.SkinnedMesh(mesh.geometry, maskMat);
        mask.name = `${mesh.name}_knitmask`;
        mask.bindMode = source.bindMode;
        mask.bind(source.skeleton, source.bindMatrix);
        mask.position.copy(source.position);
        mask.quaternion.copy(source.quaternion);
        mask.scale.copy(source.scale);
        mask.frustumCulled = false;
        mask.renderOrder = 2;
        mask.visible = false;
        if (source.morphTargetInfluences) {
          mask.morphTargetDictionary = source.morphTargetDictionary;
          mask.morphTargetInfluences = source.morphTargetInfluences;
        }
        mesh.parent.add(mask);
        knitMaskMeshes.push(mask);
        knitMaskSet.add(mask);
      }
    }

    if (!skipOutline && mesh.parent) {
      const isFace = lowerName === 'face';
      const firstExtra = (upgraded[0]?.userData?.lingxiToon ?? {}) as LingxiToonExtra;
      const oc = firstExtra.colors?._OutlineColor ?? firstExtra.colors?._OutlineColor0;
      let outlineColor: THREE.Color;
      if (isFace) {
        outlineColor = new THREE.Color(0.28, 0.14, 0.14);
      } else if (oc && oc.length >= 3 && (oc[0] + oc[1] + oc[2]) > 0.08) {
        outlineColor = new THREE.Color(
          Math.pow(oc[0] * 0.48, 2.1),
          Math.pow(oc[1] * 0.48, 2.1),
          Math.pow(oc[2] * 0.48, 2.1),
        );
      } else {
        outlineColor = new THREE.Color(0.036, 0.026, 0.058);
      }

      const outDefines: Record<string, string> = {};
      if (hasSmoothNormal) outDefines.HAS_SMOOTH_NORMAL = '1';
      if (hasStockingCoords) outDefines.HAS_STOCKING_COORDS = '1';

      const outMat = new THREE.ShaderMaterial({
        name: `${mesh.name}_outline`,
        vertexShader: OUTLINE_VERTEX_SHADER,
        fragmentShader: OUTLINE_FRAGMENT_SHADER,
        defines: outDefines,
        side: THREE.BackSide,
        uniforms: {
          uOutlineWidth: { value: isFace ? 0.00055 : 0.00105 },
          uOutlineColor: { value: outlineColor },
          uPullOrigin: { value: new THREE.Vector3() },
          uPullDelta: { value: new THREE.Vector3() },
          uPullStrength: { value: 0.0 },
          uShoeProgress: shoeUniforms.uShoeProgress,
        uShoeTravel: shoeUniforms.uShoeTravel,
        uShoeProgressPos: shoeUniforms.uShoeProgressPos,
        uShoeProgressNeg: shoeUniforms.uShoeProgressNeg,
          uShoePivotPos: shoeUniforms.uShoePivotPos,
          uShoePivotNeg: shoeUniforms.uShoePivotNeg,
          uShoeBindPos: shoeUniforms.uShoeBindPos,
          uShoeBindNeg: shoeUniforms.uShoeBindNeg,
          uShoeRestPos: shoeUniforms.uShoeRestPos,
          uShoeRestNeg: shoeUniforms.uShoeRestNeg,
          uShoeSlidePos: shoeUniforms.uShoeSlidePos,
          uShoeSlideNeg: shoeUniforms.uShoeSlideNeg,
          uHoseHem: hoseHem,
          _HoseTop: wardrobe.uniforms._HoseTop,
          _HoseHemGrip: wardrobe.uniforms._HoseHemGrip,
          _HosePressure: wardrobe.uniforms._HosePressure,
          _FittedHose: wardrobe.uniforms._FittedHose,
          _KnitPull: wardrobe.uniforms._KnitPull,
          _Hose: wardrobe.uniforms._Hose,
          _KnitDamage: wardrobe.uniforms._KnitDamage,
          _KnitEnabled: wardrobe.uniforms._KnitEnabled,
          _KnitBreak: wardrobe.uniforms._KnitBreak,
          _KnitRelease: wardrobe.uniforms._KnitRelease,
          _KnitAnchor: wardrobe.uniforms._KnitAnchor,
        },
      });
      outlineMaterials.push(outMat);

      const skinned = mesh as THREE.SkinnedMesh;
      let outlineMesh: THREE.Mesh;
      if (skinned.isSkinnedMesh) {
        const sm = new THREE.SkinnedMesh(mesh.geometry, outMat);
        sm.bind(skinned.skeleton, skinned.bindMatrix);
        if (skinned.morphTargetInfluences) {
          sm.morphTargetDictionary = skinned.morphTargetDictionary;
          sm.morphTargetInfluences = skinned.morphTargetInfluences;
        }
        outlineMesh = sm;
      } else {
        outlineMesh = new THREE.Mesh(mesh.geometry, outMat);
      }
      outlineMesh.name = `${mesh.name}_outline`;
      outlineMesh.position.copy(mesh.position);
      outlineMesh.quaternion.copy(mesh.quaternion);
      outlineMesh.scale.copy(mesh.scale);
      outlineMesh.visible = mesh.visible;
      outlineMesh.frustumCulled = false;
      outlineMesh.renderOrder = -1;
      outlineMeshes.push(outlineMesh);
      if (mesh.name === 'EffectHair' || mesh.name === 'Furina_EffectHair') {
        effectHairNodes.push(outlineMesh);
      }
      outlineMeshesToAdd.push({ parent: mesh.parent, outline: outlineMesh });
    }
  }

  for (const item of outlineMeshesToAdd) {
    item.parent.add(item.outline);
  }
  for (const orig of origMaterialsToDispose) {
    orig.dispose();
  }

  // Dual-foot soft contact shadows + soft ambient pool grouped under 'contact_shadow_disc'
  // so preview stages that draw custom DOM shadows can hide all 3D shadow discs in one toggle!
  const shadowGroup = new THREE.Group();
  shadowGroup.name = 'contact_shadow_disc';

  const shadowPool = createFootShadowDisc('contact_shadow_pool', 0.28, 0.20);
  shadowPool.mesh.position.set(0, modelMinY + 0.003, 0);
  shadowGroup.add(shadowPool.mesh);

  const footShadowL = createFootShadowDisc('contact_shadow_left', 0.135, 0.34);
  footShadowL.mesh.position.set(-0.08, modelMinY + 0.004, 0);
  shadowGroup.add(footShadowL.mesh);

  const footShadowR = createFootShadowDisc('contact_shadow_right', 0.135, 0.34);
  footShadowR.mesh.position.set(0.08, modelMinY + 0.004, 0);
  shadowGroup.add(footShadowR.mesh);

  root.add(shadowGroup);

  const bareFootColor = new THREE.Color(0.91, 0.69, 0.58);
  const footSockColor = new THREE.Color(0.91, 0.69, 0.58);
  let looksApplied = false;
  let lastCuff='';
  let lastHosieryStyle = '';
  let lastShoesState = '';
  let lastAccessoryTime = 0;
  let shoeLinear = 0;
  // Take a per-foot snapshot on each transition, including reversals and
  // a release halfway through a manual drag. A new action must never cause
  // the detached shoe to teleport back to its original position.
  let transition:{target:number;pos:number;neg:number;phase:number}|undefined;

  let outlineOn=true;
  function syncFootOutlines(): void {
    for (const pair of indoorFootOutlines) {
      pair.outline.visible = outlineOn && pair.foot.visible;
    }
  }

  function refreshFootTint(): void {
    const cPos = hoseAnim.cur[0] > 0.12 ? footSockColor : bareFootColor;
    const cNeg = hoseAnim.cur[1] > 0.12 ? footSockColor : bareFootColor;
    footwear.setFootTint(cPos, cNeg);
    for (const { mat, baseSkin } of indoorFootMats) {
      mat.uniforms.uBaseColor.value.set(baseSkin.r, baseSkin.g, baseSkin.b, 1.0);
    }
    syncFootOutlines();
  }

  function pushHoseHem(): void {
    for(const foot of indoorFeet){
      const hem=hoseAnim.cur[foot.geometry.userData.side>0?0:1];
      setToeCover(foot.geometry,hem>.001);
    }
    hoseHem.value.set(hoseAnim.cur[0], hoseAnim.cur[1]);
    wardrobe.setHemState(hoseAnim.cur[0], hoseAnim.cur[1]);
  }

  function syncAccessories(looks: HumanLookState): void {
    const hStyle = (looks.hosiery ?? 'black') as HumanHosieryStyle;
    const shoesOff = looks.shoes === 'off';
    if (!looksApplied) {
      looksApplied = true;
      const h = hStyle === 'none' ? 0 : hoseTop;
      hoseAnim.cur = [h, h];
      hoseAnim.target = [h, h];
      pushHoseHem();
      shoeLinear = shoesOff ? 1 : 0;
      shoeAnim.target = shoeLinear;
      shoeAnim.cur = shoeLinear;
      footwear.setProgress(shoeLinear);
    } else {
      if (hStyle === 'none' && lastHosieryStyle !== 'none') {
        // Roll both stockings down and off the legs
        hoseAnim.target = [0, 0];
      } else if (hStyle !== 'none' && lastHosieryStyle === 'none') {
        // Pull the stockings back up
        hoseAnim.target = [hoseTop, hoseTop];
      }
      if (shoesOff !== (lastShoesState === 'off') && shoeAnim.target !== Number(shoesOff)) {
        shoeAnim.target = shoesOff ? 1 : 0;
        shoeAnim.delay = 0.62;
      }
    }
    const cuffKey=(looks.knitPattern??'plain')+'|'+(looks.cuffHeights??'');
    if(cuffKey!==lastCuff && hStyle!=='none'){
      const heights=cuffHeights(looks.cuffHeights,hoseTop);
      if(!lastCuff)setHoseHem(...heights);
      else animateHoseHem(...heights);
    }
    lastCuff=cuffKey;
    lastHosieryStyle = hStyle;
    lastShoesState = looks.shoes ?? 'on';
    refreshFootTint();
  }

  function advanceAccessories(seconds:number,shoePhase?:number):void {
    const dt = Math.max(0, Math.min(0.06, seconds - lastAccessoryTime));
    lastAccessoryTime = seconds;
    if (dt <= 0) return;
    let hoseDirty = false;
    for (let i = 0; i < 2; i++) {
      const diff = hoseAnim.target[i] - hoseAnim.cur[i];
      if (Math.abs(diff) < 1e-4) {
        if (hoseAnim.cur[i] !== hoseAnim.target[i]) {
          hoseAnim.cur[i] = hoseAnim.target[i];
          hoseDirty = true;
        }
        continue;
      }
      // Rolling a stocking down/up gathers fabric gradually: leg A leads, leg B follows slightly
      // slower so the take-off/put-on reads as a visible roll instead of an instant swap.
      const speed = (0.40 + Math.abs(diff) * 0.17) * (i === 1 ? 0.78 : 1.0);
      const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * dt);
      hoseAnim.cur[i] += step;
      hoseDirty = true;
    }
    if (hoseDirty) {
      pushHoseHem();
      refreshFootTint();
    }
    // Shoes slide off / back on with a smooth ease (cubic smoothstep of a linear phase)
    if(shoePhase!==undefined && shoeAnim.cur!==shoeAnim.target && (shoeAnim.target===0||shoeAnim.target===1)){
      // Same normalized time as the two IK contacts, independent of frame rate.
      const off=shoeAnim.target===1;
      if(!transition||transition.target!==shoeAnim.target||shoePhase<transition.phase){
        transition={target:shoeAnim.target,pos:shoeUniforms.uShoeProgressPos.value,
          neg:shoeUniforms.uShoeProgressNeg.value,phase:shoePhase};
      }
      transition.phase=shoePhase;
      const a=THREE.MathUtils.smoothstep(shoePhase,.20,.402);
      const b=THREE.MathUtils.smoothstep(shoePhase,.518,.732);
      shoeAnim.delay=0;
      const pos=THREE.MathUtils.lerp(transition.pos,transition.target,off?a:b);
      const neg=THREE.MathUtils.lerp(transition.neg,transition.target,off?b:a);
      shoeAnim.cur=shoeLinear=(pos+neg)*.5;
      footwear.setProgress(pos,neg);
    } else if (shoeAnim.delay > 0) {
      transition=undefined;
      shoeAnim.delay = Math.max(0, shoeAnim.delay - dt);
    } else if (shoeAnim.cur !== shoeAnim.target) {
      transition=undefined;
      const dir = Math.sign(shoeAnim.target - shoeAnim.cur);
      shoeLinear = Math.max(0, Math.min(1, shoeLinear + dir * (dt / shoeAnim.duration)));
      const p = shoeLinear * shoeLinear * (3 - 2 * shoeLinear);
      shoeAnim.cur = p;
      // The two shoes come off one after the other (+x leads when taking off,
      // -x leads when putting back on) so the feet can hand off the weight.
      const sidePhase = (delay: number, span: number) => {
        const l = Math.max(0, Math.min(1, (shoeLinear - delay) / span));
        return l * l * (3 - 2 * l);
      };
      const pPos = sidePhase(0.0, 0.62);
      const pNeg = sidePhase(0.38, 0.62);
      footwear.setProgress(pPos, pNeg);
      if ((dir > 0 && shoeLinear >= 1) || (dir < 0 && shoeLinear <= 0)) {
        shoeAnim.cur = shoeLinear;
        shoeAnim.target = shoeLinear;
      }
    }
    footwear.update();
    syncFootOutlines();
  }

  function applyLook(looks: HumanLookState): void {
    const moodKey: HumanLightMood =
      looks.lighting === 'warm' || looks.lighting === 'moonlight' || looks.lighting === 'starlight'
        ? looks.lighting
        : 'daylight';
    const preset = MOOD_PRESETS[moodKey];
    const azDeg = numParam(looks.lightAngle, 25, -180, 180);
    const azRad = THREE.MathUtils.degToRad(azDeg);
    const lightDir = new THREE.Vector3(Math.sin(azRad) * 0.90, 0.44, Math.cos(azRad) * 0.90).normalize();
    const brightness = numParam(looks.lightIntensity, 100, 70, 135) / 100;
    const rimScale = numParam(looks.rimIntensity, 55, 0, 100) / 50;
    const lightColor = new THREE.Color(...preset.lightColor);
    const ambientColor = new THREE.Color(...preset.ambientColor);
    const rimColor = new THREE.Color(...preset.rimColor);

    const hStyle = (looks.hosiery ?? 'black') as HumanHosieryStyle;
    const hEnabled = hStyle !== 'none' ? 1.0 : 0.0;
    let hRgb: [number, number, number] =
      hStyle !== 'none' && HOSIERY_COLORS[hStyle] ? HOSIERY_COLORS[hStyle] : HOSIERY_COLORS.black;
    const denier = numParam(looks.hosieryDenier, 50, 15, 120);
    let hOpacity = THREE.MathUtils.clamp(0.24 + ((denier - 15) / 105) * 0.68, 0.20, 0.94);
    let hGloss = numParam(looks.hosieryGloss, 58, 0, 100) / 100;
    // Upstream wardrobe style (HOSIERY_STYLES in three/app/data.ts). Picking a
    // preset writes the pattern/design/denier/gloss controls to the style's
    // values; while the controls stay there the exact upstream floats are sent.
    const hosePreset = (looks.hosieryPreset ? HOSIERY_PRESET_BY_ID[looks.hosieryPreset] : undefined)
      ?? presetForModel(characterId);
    const dyeColor = new THREE.Color('#' + hosePreset.dye);
    const trimColor = new THREE.Color('#' + hosePreset.trim);
    hRgb = [dyeColor.r, dyeColor.g, dyeColor.b];
    let hTrim: [number, number, number, number] = [trimColor.r, trimColor.g, trimColor.b, 1];
    const presetPatternName = HOSIERY_PATTERN_NAMES[hosePreset.pattern];
    const ctrlPattern = looks.knitPattern ?? presetPatternName;
    const hPattern = ctrlPattern === presetPatternName
      ? hosePreset.pattern
      : Math.max(0, HOSIERY_PATTERN_NAMES.indexOf(ctrlPattern as (typeof HOSIERY_PATTERN_NAMES)[number]));
    const presetDesignName = HOSIERY_DESIGN_NAMES[hosePreset.design];
    const ctrlDesign = looks.cuffDesign ?? presetDesignName;
    const hDesign = ctrlDesign === presetDesignName
      ? hosePreset.design
      : Math.max(0, HOSIERY_DESIGN_NAMES.indexOf(ctrlDesign as (typeof HOSIERY_DESIGN_NAMES)[number]));
    const syncedDenier = String(denierForDensity(hosePreset.density));
    const ctrlDenier = looks.hosieryDenier === undefined || looks.hosieryDenier === ''
      ? syncedDenier
      : String(Math.round(numParam(looks.hosieryDenier, 50, 15, 120) / 5) * 5);
    hOpacity = ctrlDenier === syncedDenier ? hosePreset.density : densityForDenier(denier);
    const syncedGloss = String(glossPctForGloss(hosePreset.gloss));
    const ctrlGloss = looks.hosieryGloss === undefined || looks.hosieryGloss === ''
      ? syncedGloss
      : String(Math.round(numParam(looks.hosieryGloss, 55, 0, 100) / 5) * 5);
    hGloss = ctrlGloss === syncedGloss ? hosePreset.gloss : hGloss;
    const tint = looks.palette === 'ocean' ? [0.44, 1, 1.85] : looks.palette === 'rose'
      ? [1.9, 0.54, 0.83] : looks.palette === 'jade' ? [0.35, 1.34, 1.12] : [0, 0, 0];
    const sock = new THREE.Color(0.91, 0.69, 0.58);
    if (hEnabled) sock.lerp(new THREE.Color(hRgb[0], hRgb[1], hRgb[2]), Math.min(0.95, 0.84 + hOpacity * 0.12));
    footSockColor.copy(sock);
    syncAccessories(looks);
    wardrobe.apply(looks, meshKnitTex, hoseTop, hOpacity, hGloss, {
      pattern: hPattern, design: hDesign, roughness: hosePreset.roughness, trim: hTrim, weave: hosePreset.weave,
    });
    const raindropsOn = looks.raindrops === true || looks.raindrops === 'on' || looks.raindrops === 'true';
    outlineOn = looks.outline !== false && looks.outline !== 'off' && looks.outline !== 'false';
    const liningRgb = KEQING_LINING_COLORS[looks.lining ?? 'violet'] ?? KEQING_LINING_COLORS.violet;

    for (const mat of toonMaterials) {
      mat.uniforms.uLightDir.value.copy(lightDir);
      mat.uniforms.uLightColor.value.copy(lightColor);
      mat.uniforms.uAmbientColor.value.copy(ambientColor);
      mat.uniforms.uAmbientRawColor.value.setRGB(
        preset.ambientRawColor[0], preset.ambientRawColor[1], preset.ambientRawColor[2]);
      mat.uniforms.uMainLightColor.value.setRGB(
        preset.mainColor[0], preset.mainColor[1], preset.mainColor[2]);
      mat.uniforms.uMainLightBrightness.value = preset.mainBrightness;
      mat.uniforms.uMainLightRatio.value = preset.mainRatio;
      mat.uniforms.uPointLightIntensity.value = preset.pointIntensity;
      mat.uniforms.uPointLightColor.value.set(
        preset.pointColor[0], preset.pointColor[1], preset.pointColor[2], preset.pointColor[3]);
      mat.uniforms.uAmbientBrightness.value = preset.ambientBrightness;
      mat.uniforms.uAmbientOn.value = preset.ambientOn;
      mat.uniforms.uAmbientRatio.value = preset.ambientRatio;
      mat.uniforms.uBackRimColor.value.setRGB(
        preset.backRimColor[0], preset.backRimColor[1], preset.backRimColor[2]);
      mat.uniforms.uBackRimIntensity.value = preset.backRimIntensity;
      mat.uniforms.uRimColor.value.copy(rimColor);
      mat.uniforms.uRimIntensity.value = preset.baseRim * rimScale;
      mat.uniforms.uBrightness.value = brightness;
      mat.uniforms.uBloomThreshold.value = preset.bloomThreshold;
      mat.uniforms.uBloomIntensity.value = preset.bloomIntensity;
      mat.uniforms.uMoodGrade.value.setRGB(...moodGradeLinear(moodKey));
      mat.uniforms.uIsNight.value = preset.isNight;
      mat.uniforms.uColorTone.value = preset.colorTone;
      mat.uniforms.uClothColor.value.fromArray(tint);
      mat.uniforms.uHosieryColor.value.setRGB(hRgb[0], hRgb[1], hRgb[2]);
      mat.uniforms.uRaindrops.value = raindropsOn ? 1.0 : 0.0;

      if (mat.uniforms.uShaderKind.value === 5) {
        const liningKey = looks.lining ?? 'violet';
        const liningTrim = KEQING_LINING_TRIM[liningKey] ?? KEQING_LINING_TRIM.violet;
        mat.uniforms.uBriefColor.value.set(liningRgb[0], liningRgb[1], liningRgb[2], 1.0);
        mat.uniforms.uTrimColor.value.set(liningTrim[0], liningTrim[1], liningTrim[2], 1.0);
        mat.uniforms.uBaseColor.value.set(liningRgb[0], liningRgb[1], liningRgb[2], 1.0);
      }
    }

    const longHair = characterId === 'furina' && looks.hair === 'long';
    for (const om of outlineMeshes) {
      const isEffHair = om.name.startsWith('EffectHair') || om.name.startsWith('Furina_EffectHair');
      om.visible = outlineOn && (!isEffHair || longHair);
    }

    syncFootOutlines();
    if (characterId === 'furina') {
      const whiteOutfit = looks.outfit === 'white';
      const whiteBodyTex = variantTextures.Furina_White_Body;
      const whiteHairTex = variantTextures.Furina_White_Hair;

      for (const mat of toonMaterials) {
        const origName = String(mat.userData?.origName ?? '').toLowerCase();
        const defTex = defaultBaseTextures.get(mat);
        if (!defTex) continue;
        if (origName.includes('body') || origName.includes('dress')) {
          mat.uniforms.uBaseMap.value = whiteOutfit && whiteBodyTex ? whiteBodyTex : defTex;
        } else if (origName === 'furina_hair') {
          mat.uniforms.uBaseMap.value = whiteOutfit && whiteHairTex ? whiteHairTex : defTex;
        }
      }
      for (const node of effectHairNodes) {
        const isOutline = node.name.endsWith('_outline');
        node.visible = longHair && (!isOutline || outlineOn);
      }
    }
  }

  function setTime(seconds:number,walk=0,shoePhase?:number):void {
    for (const mat of toonMaterials) {
      mat.uniforms.uTime.value = seconds;
    }
    wardrobe.tick(seconds);
    advanceAccessories(seconds,shoePhase);
    shoeUniforms.uShoeTravel.value=THREE.MathUtils.smoothstep(walk,0,.45);
  }

  function setHoseHem(a: number, b: number): void {
    const top = hoseAnim.top;
    hoseAnim.cur[0] = Math.max(0, Math.min(top, a));
    hoseAnim.cur[1] = Math.max(0, Math.min(top, b));
    hoseAnim.target[0] = hoseAnim.cur[0];
    hoseAnim.target[1] = hoseAnim.cur[1];
    pushHoseHem();
    refreshFootTint();
  }

  function animateHoseHem(a: number, b: number): void {
    const top = hoseAnim.top;
    hoseAnim.target[0] = Math.max(0, Math.min(top, a));
    hoseAnim.target[1] = Math.max(0, Math.min(top, b));
  }

  function getHoseHem(): { a: number; b: number; top: number } {
    return { a: hoseAnim.cur[0], b: hoseAnim.cur[1], top: hoseAnim.top };
  }

  function setShoesOff(off: boolean, immediate = false): void {
    shoeAnim.target = off ? 1 : 0;
    shoeAnim.delay = immediate ? 0 : 0.5;
    if (immediate) {
      shoeLinear = shoeAnim.target;
      shoeAnim.cur = shoeLinear;
      footwear.setProgress(shoeLinear);
      syncFootOutlines();
    }
  }

  function setShoeDrag(progress:number|null, off=false) {
    transition=undefined;
    shoeAnim.delay=0;
    if(progress===null){
      shoeAnim.target=Number(off);
      return;
    }
    const p=THREE.MathUtils.clamp(progress,0,1);
    // Invert smoothstep so release continues exactly at the hand's position.
    shoeLinear=.5-Math.sin(Math.asin(1-2*p)/3);
    shoeAnim.cur=shoeAnim.target=p;
    footwear.setProgress(p);
    syncFootOutlines();
  }

  function getShoesProgress(): number {
    return shoeAnim.cur;
  }

  function setHeadBasis(forward: THREE.Vector3, right: THREE.Vector3): void {
    for (const mat of toonMaterials) {
      mat.uniforms.uHeadForward.value.copy(forward);
      mat.uniforms.uHeadRight.value.copy(right);
    }
  }

  function setEyeStarVisible(visible: boolean): void {
    for (const node of eyeStarNodes) node.visible = visible;
  }

  function setBlush(amount: number): void {
    const clamped = Math.max(0, Math.min(1, amount));
    for (const mat of toonMaterials) {
      mat.uniforms.uBlush.value = clamped;
    }
  }

  function setFabricPull(origin: THREE.Vector3, displacement: THREE.Vector3, strength: number, stockingLeg: number, active = true): void {
    const s = Math.max(0, Math.min(1, strength));
    knitDrag.rendering = stockingLeg !== 0 && s > 0.001;
    if (stockingLeg !== 0 && s > 0.001 && active) {
      const wu = wardrobe.uniforms;
      if (!knitDrag.active) {
        knitDrag.savedAnchor.copy(wu._KnitAnchor.value);
        knitDrag.active = true;
      }
      const stretch = Math.min(1, displacement.length() / 0.055);
      wu._KnitAnchor.value.set(origin.x, origin.y, origin.z, stockingLeg > 0 ? 1 : -1);
      knitDrag.lastSet.copy(wu._KnitAnchor.value);
      wu._KnitPull.value.set(0.045 + 0.05 * s, stretch, Math.max(0.05, s), 0);
      wu._KnitTravel.value.copy(displacement);
      wardrobe.beginContact(s);
    } else if (knitDrag.active) {
      const wu = wardrobe.uniforms;
      // A tear recorded on release rewrites the anchor; keep it if so.
      if (wu._KnitAnchor.value.equals(knitDrag.lastSet)) {
        wu._KnitAnchor.value.copy(knitDrag.savedAnchor);
      }
      wu._KnitPull.value.set(0.085, 0, 0, 0);
      wu._KnitTravel.value.set(0, 0, 0);
      knitDrag.active = false;
      wardrobe.releaseContact();
    }
    for (const mat of toonMaterials) {
      mat.uniforms.uPullOrigin.value.copy(origin);
      mat.uniforms.uPullDelta.value.copy(displacement);
      mat.uniforms.uPullStrength.value = s;
      mat.uniforms.uStockingLeg.value = stockingLeg;
    }
    for (const om of outlineMaterials) {
      om.uniforms.uPullOrigin.value.copy(origin);
      om.uniforms.uPullDelta.value.copy(displacement);
      om.uniforms.uPullStrength.value = stockingLeg === 0 ? s : 0;
    }
  }

  function setShadowHeight(airborne01: number): void {
    const t = Math.max(0, Math.min(1, airborne01));
    const scale = 1 - t * 0.34;
    shadowPool.mesh.scale.set(scale, 1, scale);
    shadowPool.mat.uniforms.uOpacity.value = 0.20 * (1 - t * 0.62);
    footShadowL.mat.uniforms.uOpacity.value = 0.34 * (1 - t * 0.78);
    footShadowR.mat.uniforms.uOpacity.value = 0.34 * (1 - t * 0.78);
  }

  function setFeetShadow(
    leftFoot: THREE.Vector3,
    rightFoot: THREE.Vector3,
    leftLift: number,
    rightLift: number,
    floorY: number,
    globalFade = 1.0,
  ): void {
    const fade = Math.max(0, Math.min(1, globalFade));
    footwear.setFloor(floorY);
    const midX = (leftFoot.x + rightFoot.x) * 0.5;
    const midZ = (leftFoot.z + rightFoot.z) * 0.5;
    const avgLift = (leftLift + rightLift) * 0.5;
    shadowPool.mesh.position.set(midX, floorY + 0.002, midZ);
    const poolScale = Math.max(0.65, 1.0 - avgLift * 1.4);
    shadowPool.mesh.scale.set(poolScale, 1, poolScale);
    shadowPool.mat.uniforms.uOpacity.value = 0.18 * fade * Math.max(0.25, 1.0 - avgLift * 2.2);

    const opL = 0.36 * fade * Math.max(0, 1.0 - leftLift * 6.5);
    const opR = 0.36 * fade * Math.max(0, 1.0 - rightLift * 6.5);
    footShadowL.mesh.position.set(leftFoot.x, floorY + 0.003, leftFoot.z);
    footShadowL.mesh.scale.setScalar(1.0 + leftLift * 1.6);
    footShadowL.mat.uniforms.uOpacity.value = opL;

    footShadowR.mesh.position.set(rightFoot.x, floorY + 0.003, rightFoot.z);
    footShadowR.mesh.scale.setScalar(1.0 + rightLift * 1.6);
    footShadowR.mat.uniforms.uOpacity.value = opR;
  }

  const _knitRtSize = new THREE.Vector2();
  const _knitPrevClear = new THREE.Color();
  function renderKnitTransfer(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    if (!knitDrag.rendering || !knitMaskMeshes.length) {
      knitTransferUniforms.uKnitTransferActive.value = 0;
      return;
    }
    const size = renderer.getDrawingBufferSize(_knitRtSize);
    if (size.x < 2 || size.y < 2) {
      knitTransferUniforms.uKnitTransferActive.value = 0;
      return;
    }
    // Half-resolution offscreen mask cuts knit-transfer fill cost by 75% while keeping
    // uKnitTransferSize in full drawing-buffer coordinates for SCREEN_PIXEL lookup.
    const rtW = Math.max(2, Math.round(size.x * 0.5));
    const rtH = Math.max(2, Math.round(size.y * 0.5));
    if (!knitTransferTarget) {
      knitTransferTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    } else if (knitTransferTarget.width !== rtW || knitTransferTarget.height !== rtH) {
      knitTransferTarget.setSize(rtW, rtH);
    }
    knitTransferUniforms.uKnitTransferSize.value.copy(size);

    // Rasterise only the lifted mask shells; restore every mesh afterwards.
    const savedVis: Array<[THREE.Object3D, boolean]> = [];
    const sceneRoot = root.parent ?? root;
    sceneRoot.traverse((o) => {
      const m = o as THREE.Mesh;
      if ((m as any).isMesh || (m as any).isSkinnedMesh || (m as any).isPoints || (m as any).isLine) {
        savedVis.push([o, o.visible]);
        o.visible = knitMaskSet.has(o);
      }
    });
    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(_knitPrevClear);
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(knitTransferTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.render(sceneRoot, camera);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    for (const [o, v] of savedVis) o.visible = v;
    knitTransferUniforms.uKnitTransfer.value = knitTransferTarget.texture;
    knitTransferUniforms.uKnitTransferActive.value = 1;
  }

  const picker = createSurfacePicker(root, TOON_FRAGMENT_SHADER);
  function dispose(): void {
    picker.dispose();
    const disposedGeoms = new Set<THREE.BufferGeometry>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
        disposedGeoms.add(mesh.geometry);
        mesh.geometry.dispose();
      }
    });
    wardrobe.dispose();
    footwear.dispose();
    shadowPool.mat.dispose();
    footShadowL.mat.dispose();
    footShadowR.mat.dispose();
    for (const m of toonMaterials) m.dispose();
    for (const m of outlineMaterials) m.dispose();
    for (const m of knitMaskMaterials) m.dispose();
    knitTransferTarget?.dispose();
    knitTransferTarget = null;
    for (const t of ownedTextures) t.dispose();
  }

  return {
    root,
    characterId,
    toonMaterials,
    outlineMaterials,
    outlineMeshes,
    morphMeshes,
    effectHairNodes,
    eyeStarNodes,
    variantTextures,
    defaultBaseTextures,
    bindPoseLocals,
    applyLook,
    setTime,
    setHeadBasis,
    setEyeStarVisible,
    setBlush,
    setFabricPull,
    renderKnitTransfer,
    pickSurface: picker.pick,
    preparePicking: picker.prepare,
    preparePickingAsync: picker.prepareAsync,
    setHoseHem,
    animateHoseHem,
    getHoseHem,
    setHemGrip(u,side,offset,tension){ wardrobe.uniforms._HoseHemGrip.value.set(u,side,offset,tension); },
    setShoeFloor:footwear.setFloor,
    setShoesOff,
    getShoesProgress,
    setShoeDrag,
    setShadowHeight,
    setFeetShadow,
    setFootStudyRefine(enabled: boolean) {
      footStudyRefine.value = enabled ? 1.0 : 0.0;
    },
    dispose,
  };
}
