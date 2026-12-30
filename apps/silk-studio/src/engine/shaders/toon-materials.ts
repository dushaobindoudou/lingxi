import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { decodeLosslessAlbedo } from '../albedo.ts';
import type { CharacterId, CharacterLightRig, HosieryStyle, RainParams } from '../types.ts';
import { HOSIERY_FRAGMENT_CHUNK, HOSIERY_VERTEX_CHUNK } from './hosiery-glsl.ts';
import type { ShoeTransformUniforms } from '../footwear/assembler.ts';

export interface SharedStudioUniforms extends ShoeTransformUniforms {
  uLightDir: { value: THREE.Vector3 };
  uMainLightColor: { value: THREE.Color };
  uMainLightBrightness: { value: number };
  uAmbientColor: { value: THREE.Color };
  uAmbientBrightness: { value: number };
  uAmbientOn: { value: number };
  uColorTone: { value: number };
  uFrontRimColor: { value: THREE.Color };
  uFrontRimIntensity: { value: number };
  uBackRimColor: { value: THREE.Color };
  uBackRimIntensity: { value: number };
  uHoseEnabled: { value: number };
  uHose: { value: THREE.Vector4 };
  uHoseDye: { value: THREE.Color };
  uHoseTrim: { value: THREE.Color };
  uHoseDesign: { value: number };
  uHoseHems: { value: THREE.Vector4 };
  uHoseHemGrip: { value: THREE.Vector4 };
  uHosePressure: { value: THREE.Vector4 };
  uShoeParams: { value: THREE.Vector4 };
  uKnitTransfer: { value: THREE.Texture };
  uKnitTransferSize: { value: THREE.Vector2 };
  uTearAtlas: { value: THREE.Texture };
  uHasTearAtlas: { value: number };
  uFiberTile: { value: THREE.Texture };
  uHosePattern: { value: THREE.Texture };
  uRainAmount: { value: number };
  uRainTime: { value: number };
  uRainSheen: { value: number };
  uRainGlint: { value: number };
  uHeadForward: { value: THREE.Vector3 };
  uHeadRight: { value: THREE.Vector3 };
  uBodiceOffsetL: { value: THREE.Vector3 };
  uBodiceOffsetR: { value: THREE.Vector3 };
}

export interface UpgradedCharacterMaterials {
  uniforms: SharedStudioUniforms;
  materials: THREE.ShaderMaterial[];
  outlineMaterials: THREE.ShaderMaterial[];
  bodyMeshes: THREE.SkinnedMesh[];
  furinaVariantSwappers: {
    setWhiteOutfit(white: boolean): void;
  };
  applyLight(rig: CharacterLightRig, lightDir: THREE.Vector3): void;
  applyHosiery(style: HosieryStyle | null, hemL: number, hemR: number): void;
  applyRain(rain: RainParams, time: number): void;
  dispose(): void;
}

const WHITE_1X1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE_1X1.needsUpdate = true;

const BLACK_1X1 = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
BLACK_1X1.needsUpdate = true;

/**
 * Pure faithful vertex shader — ZERO hardcoded per-character position hacks.
 */
const TOON_VERT = /* glsl */ `
#include <common>
#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

#ifdef HAS_UV1
  attribute vec2 _uv1;
#endif
#ifdef HAS_STOCKING_COORDS
  attribute vec4 _stocking_coords;
#endif
attribute vec2 _footwear;
attribute vec2 _bodice;

uniform vec3 uBodiceOffsetL;
uniform vec3 uBodiceOffsetR;

varying vec2 vUv;
varying vec2 vUv1;
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec4 vVertColor;
varying vec4 vStockingCoords;
varying float vLegMask;
varying float vShoeWeight;
varying vec2 vLiningSheen;

${HOSIERY_VERTEX_CHUNK}

void main() {
  vUv = uv;
  #ifdef HAS_UV1
    vUv1 = _uv1;
  #else
    vUv1 = vec2(0.0);
  #endif
  #ifdef COLOR_0
    vVertColor = color;
  #else
    vVertColor = vec4(1.0);
  #endif
  #ifdef HAS_STOCKING_COORDS
    vStockingCoords = _stocking_coords;
    // CRITICAL: evaluate leg mask per-vertex! Skirt-to-bodice seam triangles span w=0 and w=±2,
    // which interpolate through w=±1 in the fragment shader if tested post-interpolation!
    vLegMask = (abs(abs(_stocking_coords.w) - 1.0) < 0.05) ? 1.0 : 0.0;
  #else
    vStockingCoords = vec4(0.0);
    vLegMask = 0.0;
  #endif
  vShoeWeight = _footwear.y;

  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>

  vec3 bindPos = transformed;
  // BodiceMotion 120Hz interactive spring displacement (Keqing mesh morph; zero on +Breast bone actors)
  transformed += uBodiceOffsetL * _bodice.x + uBodiceOffsetR * _bodice.y;
  #ifdef HAS_STOCKING_COORDS
    if (_footwear.y < 0.5) {
      transformed += lxHoseHemDisplacement(_stocking_coords, normalize(normal));
    }
  #endif
  #ifdef IS_LINING
    // Tuck inner Lining / InnerSkirt radially inward toward torso center so it never pokes through outer dress at rest
    transformed.xz *= 0.89;
  #endif

  #include <skinning_vertex>
  transformed = lxApplyShoeTransform(transformed, bindPos, _footwear);

  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = wp.xyz;
  vNormalWS = normalize(mat3(modelMatrix) * objectNormal);
  vec3 viewDir = normalize(cameraPosition - wp.xyz);
  vLiningSheen = vec2(max(dot(vNormalWS, viewDir), 0.0), 1.0 - clamp(abs(dot(vNormalWS, viewDir)), 0.0, 1.0));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * Pure faithful fragment shader — ZERO hardcoded Keqing shoe painting or color hacks.
 *   kind 0 = Genshin ToonBody (PackedShadowRampTex 10-row warm/cool LUT + CharacterLight)
 *   kind 1 = Genshin ToonFace (Head-space SDF + FaceMap)
 *   kind 2 = StarRail ToonBody (Real 8x8 Float _MaterialValuesPackLUT + StarRailSharedLook + StarRailFabric)
 *   kind 3 = StarRail ToonFace
 *   kind 4 = StarRail Overlay (brows/lashes)
 *   kind 5 = Lining.shader (skirt lining & lace briefs)
 */
const TOON_FRAG = /* glsl */ `
precision highp float;

uniform int uShaderKind;
uniform sampler2D uBaseMap;
uniform sampler2D uLightMap;
uniform sampler2D uRampMap;
uniform sampler2D uCoolRampMap;
uniform sampler2D uFaceMap;
uniform sampler2D uMetalMap;
uniform sampler2D uLaceBorder;
uniform sampler2D uStarRailLUT; // 8x8 RGBAFloat exact material pack!
uniform float uHasLightMap;
uniform float uHasRampMap;
uniform float uHasCoolRampMap;
uniform float uHasFaceMap;
uniform float uHasMetalMap;
uniform float uHasStarRailLUT;
uniform float uHasEmissionAlpha;
uniform float uHasStockingCoords;
uniform float uIsHair;

uniform vec4 uBaseColor;
uniform vec4 uColor2;
uniform vec4 uColor3;
uniform vec4 uColor4;
uniform vec4 uColor5;
uniform float uLightArea;
uniform float uShadowRampWidth;
uniform float uEmissionScaler;
uniform vec3 uEmissionColor;
uniform vec3 uBriefColor;
uniform vec3 uTrimColor;

uniform vec3 uLightDir;
uniform vec3 uMainLightColor;
uniform float uMainLightBrightness;
uniform vec3 uAmbientColor;
uniform float uAmbientBrightness;
uniform float uAmbientOn;
uniform float uColorTone;
uniform vec3 uFrontRimColor;
uniform float uFrontRimIntensity;
uniform vec3 uBackRimColor;
uniform float uBackRimIntensity;
uniform vec3 uHeadForward;
uniform vec3 uHeadRight;

varying vec2 vUv;
varying vec2 vUv1;
varying vec3 vNormalWS;
varying vec3 vWorldPos;
varying vec4 vVertColor;
varying vec4 vStockingCoords;
varying float vLegMask;
varying float vShoeWeight;
varying vec2 vLiningSheen;

${HOSIERY_FRAGMENT_CHUNK}

// Ported 1:1 from StarRailSharedLook.hlsl
vec3 srSceneLight(vec3 engineLight, float key) {
  float brightness = clamp(uMainLightBrightness, 0.2, 2.0);
  vec3 keyTint = mix(vec3(1.0), clamp(uMainLightColor, 0.0, 1.0), 0.30);
  float ambient = mix(1.0, clamp(uAmbientBrightness, 0.25, 1.5), clamp(uAmbientOn, 0.0, 1.0));
  vec3 ambientTint = mix(vec3(1.0), clamp(uAmbientColor, 0.0, 1.0), 0.16 * clamp(uAmbientOn, 0.0, 1.0));
  return engineLight * mix(ambientTint * ambient, keyTint * brightness, 0.24 + 0.76 * key);
}

vec3 srDiffuseShape(float key, float ndv, float ao, float skin, float hair) {
  float facing = smoothstep(0.04, 0.94, clamp(ndv, 0.0, 1.0));
  float cavity = mix(0.92, 1.0, clamp(ao * 2.4, 0.0, 1.0));
  vec3 shade = mix(vec3(0.79, 0.81, 1.02), vec3(0.96, 0.78, 0.76), skin);
  shade = mix(shade, vec3(0.68, 0.76, 1.02), hair);
  vec3 lit = mix(vec3(1.0, 0.995, 1.02), vec3(1.0, 0.99, 0.98), skin);
  lit = mix(lit, vec3(0.92, 0.96, 1.02), hair);
  vec3 shape = mix(shade, lit, key);
  float shadow = 1.0 - key;
  shape += vec3(0.064, 0.019, 0.009) * skin * (4.0 * key * shadow);
  shape += (0.05 + 0.04 * hair) * facing * shadow;
  vec3 edge = mix(vec3(0.89, 0.90, 0.99), vec3(0.97, 0.84, 0.80), skin);
  edge = mix(edge, vec3(0.63, 0.71, 0.91), hair);
  shape *= mix(edge, vec3(1.0), facing) * mix(cavity, 1.0, skin * 0.65);
  return shape;
}

vec3 srHairSheen(vec3 albedo, vec3 n, vec3 h, float ndv, float key) {
  vec3 upAxis = vec3(0.0, 1.0, 0.0);
  vec3 strand = upAxis - n * dot(upAxis, n);
  float sl = dot(strand, strand);
  strand = sl > 0.0001 ? strand * inversesqrt(sl) : normalize(cross(n, vec3(0.0, 0.0, 1.0)));
  float th = dot(strand, h) - 0.045;
  float lobe = pow(clamp(1.0 - th * th, 0.0, 1.0), 32.0);
  float band = mix(lobe, smoothstep(0.44, 0.72, lobe), 0.56);
  float shifted = th + 0.22;
  float secondary = pow(clamp(1.0 - shifted * shifted, 0.0, 1.0), 42.0);
  float silver = smoothstep(0.36, 0.74, albedo.g);
  vec3 tint = mix(vec3(0.64, 0.48, 1.0), vec3(0.61, 0.85, 1.0), silver);
  float front = smoothstep(0.03, 0.52, ndv);
  float alignment = smoothstep(0.08, 0.9, dot(n, h));
  float refl = (band * 0.134 + secondary * 0.052) * front * (0.23 + 0.77 * alignment) * (0.31 + 0.69 * key);
  float edge = 1.0 - clamp(ndv, 0.0, 1.0);
  refl += edge * edge * (0.04 + 0.04 * (1.0 - key));
  return tint * refl;
}

vec3 srLookFinish(vec3 color, float skin, float key) {
  vec3 c = max(color, 0.0);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float toe = 0.046 / (0.048 + luma);
  vec3 textile = max(vec3(0.0), mix(vec3(luma), c, 1.10)) * (1.0 + toe);
  vec3 complexion = c * mix(vec3(1.04, 0.82, 0.80), vec3(1.02, 0.91, 0.86), key);
  c = mix(textile, complexion, clamp(skin, 0.0, 1.0));
  return c;
}

// Authentic ToonBodyLighting.hlsl::ApplyBodyForm + ApplyBodyAmbient + FastTonemap
vec3 srgbToLin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 fastTonemap(vec3 c) {
  // Preserves rich anime saturation while gently rolling off HDR peaks above 1.0
  // (avoids ACESFilmic milky shadow desaturation!).
  vec3 x = max(c, vec3(0.0));
  float peak = max(x.r, max(x.g, x.b));
  if (peak <= 0.88) return x;
  float mapped = 0.88 + (peak - 0.88) / (1.0 + (peak - 0.88) * 1.45);
  return x * (mapped / max(peak, 1e-5));
}

vec3 applyBodyAmbient(vec3 col) {
  vec3 amb = mix(vec3(1.0), uAmbientColor * uAmbientBrightness, clamp(uAmbientOn, 0.0, 1.0) * 0.28);
  return col * amb;
}

void main() {
  vec3 N = normalize(vNormalWS);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);
  float ndl = dot(N, L);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

  vec4 tex = texture2D(uBaseMap, vUv);
  vec3 albedo = tex.rgb * uBaseColor.rgb;

  // ── Kind 4: StarRail brow/lash overlay ───────────────────────────────────
  if (uShaderKind == 4) {
    if (tex.a < 0.05) discard;
    vec3 col = albedo * mix(vec3(0.92), uMainLightColor, 0.45) * uMainLightBrightness;
    gl_FragColor = vec4(fastTonemap(col), tex.a);
    return;
  }

  // ── Kind 5: Lining.shader (skirt lining / lace briefs) ───────────────────
  if (uShaderKind == 5) {
    float hl = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
    if (vUv.x < -1.0) {
      vec3 inner = mix(srgbToLin(vec3(0.05, 0.03, 0.10)), srgbToLin(vec3(0.14, 0.09, 0.26)), hl) * uMainLightBrightness;
      gl_FragColor = vec4(fastTonemap(inner), 1.0);
      return;
    }
    float edge = min(vUv.y, vUv1.x);
    vec4 lace = texture2D(uLaceBorder, vec2(vUv.x * 4.0, clamp(edge / 0.04, 0.0, 1.0)));
    float silk = pow(clamp(vLiningSheen.x, 0.0, 1.0), 6.0);
    float rim = vLiningSheen.y * vLiningSheen.y;
    vec3 cloth = mix(uBriefColor, uTrimColor, lace.r * 0.65);
    cloth *= (0.42 + 0.58 * hl) * uMainLightBrightness;
    cloth += uTrimColor * (silk * 0.14 + rim * 0.12);
    float alpha = clamp(0.86 + lace.a * 0.14, 0.0, 1.0);
    gl_FragColor = vec4(fastTonemap(cloth), alpha);
    return;
  }

  // ── Kind 1 & 3: Genshin / StarRail ToonFace (Head-Space SDF) ────────────
  if (uShaderKind == 1 || uShaderKind == 3) {
    float key = smoothstep(-0.18, 0.18, ndl);
    if (uHasFaceMap > 0.5) {
      vec2 lXZ = normalize(vec2(dot(L, uHeadRight), dot(L, uHeadForward)) + vec2(1e-5, 0.0));
      float flip = lXZ.x > 0.0 ? 1.0 : -1.0;
      vec2 fuv = vec2(flip > 0.0 ? vUv.x : 1.0 - vUv.x, vUv.y);
      vec4 fm = texture2D(uFaceMap, fuv);
      float sdf = uShaderKind == 3 ? fm.a : fm.r;
      float threshold = 1.0 - clamp(lXZ.y * 0.5 + 0.5, 0.0, 1.0);
      key = smoothstep(threshold - 0.045, threshold + 0.045, sdf);
    }
    vec3 shadowTint = mix(srgbToLin(vec3(0.76, 0.70, 0.86)), srgbToLin(vec3(0.92, 0.77, 0.75)), clamp(uColorTone, 0.0, 1.0));
    vec3 lightTint = mix(vec3(1.0), uMainLightColor, clamp(uColorTone, 0.0, 1.0) * 0.35);
    vec3 faceCol = albedo * mix(shadowTint, lightTint, key) * uMainLightBrightness;
    faceCol = applyBodyAmbient(faceCol);
    faceCol = lxRainOnBody(faceCol, vWorldPos, N, V, L, H, uMainLightBrightness, 1.0);
    gl_FragColor = vec4(fastTonemap(faceCol), 1.0);
    return;
  }

  vec4 lm = uHasLightMap > 0.5 ? texture2D(uLightMap, vUv) : vec4(0.0, 0.5, 0.0, 0.0);
  float stockingMask = (uHasStockingCoords > 0.5 && vLegMask > 0.95 && vShoeWeight < 0.5) ? 1.0 : 0.0;
  vec3 col = albedo;

  // ── Kind 0: Genshin ToonBody (PackedShadowRampTex 10-row LUT + ApplyBodyForm) ──
  if (uShaderKind == 0) {
    float matIdx = floor(lm.a * 4.999) + 1.0;
    vec3 matTint = uBaseColor.rgb;
    if (matIdx > 4.5) matTint = uColor5.rgb;
    else if (matIdx > 3.5) matTint = uColor4.rgb;
    else if (matIdx > 2.5) matTint = uColor3.rgb;
    else if (matIdx > 1.5) matTint = uColor2.rgb;
    albedo = tex.rgb * matTint;

    float ao = lm.g * vVertColor.r;
    float halfLambert = ndl * 0.5 + 0.5;
    float rampX = clamp((halfLambert * ao - (uLightArea - 0.5)) / max(uShadowRampWidth * 0.45, 0.05), 0.02, 0.98);
    float inShadow = smoothstep(0.0, 0.14, halfLambert * ao - (uLightArea - 0.15));

    vec3 shadowRamp = srgbToLin(vec3(0.66, 0.60, 0.76));
    if (uHasRampMap > 0.5) {
      float warmV = 1.0 - (matIdx - 0.5) / 10.0;
      float coolV = 1.0 - (matIdx + 4.5) / 10.0;
      vec3 warmCol = texture2D(uRampMap, vec2(rampX, warmV)).rgb;
      vec3 coolCol = texture2D(uRampMap, vec2(rampX, coolV)).rgb;
      shadowRamp = mix(coolCol, warmCol, clamp(uColorTone, 0.0, 1.0));
    }

    vec3 diffuseLit = mix(shadowRamp, vec3(1.0), inShadow);
    vec3 keyCol = mix(vec3(1.0), uMainLightColor, clamp(uColorTone, 0.0, 1.0) * 0.40) * uMainLightBrightness;
    col = albedo * diffuseLit * keyCol;

    // ApplyBodyForm subtle directional shadow/volume depth
    float width = clamp(0.65 * fwidth(ndl), 0.115, 0.22);
    float formKey = smoothstep(0.175 - width, 0.175 + width, ndl);
    float formFace = smoothstep(0.04, 0.94, ndv);
    float isSkinBand = step(1.5, matIdx) * step(matIdx, 2.5);
    vec3 formShade = mix(srgbToLin(vec3(0.70, 0.72, 0.88)), srgbToLin(vec3(0.91, 0.73, 0.68)), isSkinBand);
    col *= mix(formShade, vec3(1.0), 0.80 * formKey + 0.20 * formFace);

    // Metallic MatCap & Specular from lightMap R/B
    if (stockingMask < 0.5) {
      float metalMask = smoothstep(0.75, 0.92, lm.r);
      if (metalMask > 0.01 && uHasMetalMap > 0.5) {
        vec3 nView = normalize((viewMatrix * vec4(N, 0.0)).xyz);
        vec3 mc = texture2D(uMetalMap, nView.xy * 0.48 + 0.5).rgb;
        col = mix(col, albedo * (0.48 + mc * 1.35) * uMainLightBrightness, metalMask * 0.82);
      }
      if (uIsHair > 0.5) {
        float hairRing = smoothstep(0.74, 0.94, max(dot(N, H), 0.0)) * (0.28 + 0.72 * lm.b);
        col += (albedo * 0.45 + vec3(0.40)) * hairRing * 0.26 * uMainLightColor * uMainLightBrightness;
      } else {
        float spec = pow(max(dot(N, H), 0.0), 24.0) * lm.b * 0.36;
        col += uMainLightColor * spec * uMainLightBrightness;
      }
    }

    // Authentic MainTex.a self-emission (triggers calibrated HDR Bloom pass!)
    if (uHasEmissionAlpha > 0.5 && uEmissionScaler > 0.01 && stockingMask < 0.5) {
      float emMask = smoothstep(0.25, 0.88, tex.a);
      col += albedo * uEmissionColor * emMask * (uEmissionScaler * 1.15);
    }

    col = applyBodyAmbient(col);
  } else {
    // ── Kind 2: StarRail ToonBody (Real 8x8 RGBAFloat LUT + StarRailSharedLook) ──
    float matRow = clamp(floor(lm.a * 7.999) + 0.5, 0.5, 7.5) / 8.0;
    vec4 lut0 = uHasStarRailLUT > 0.5 ? texture2D(uStarRailLUT, vec2(0.5 / 8.0, matRow)) : vec4(0.5, 0.5, 0.25, 1.0);
    vec4 lut1 = uHasStarRailLUT > 0.5 ? texture2D(uStarRailLUT, vec2(1.5 / 8.0, matRow)) : vec4(1.0);

    float width = clamp(0.65 * fwidth(ndl), 0.105, 0.22);
    float key = mix(smoothstep(0.045 - width, 0.045 + width, ndl), smoothstep(-0.45, 0.72, ndl), 0.24);
    float rampU = clamp(ndl * 0.5 + 0.5, 0.03, 0.97);

    vec3 rampCol = srgbToLin(vec3(0.72, 0.68, 0.84));
    if (uHasRampMap > 0.5) {
      vec3 warmR = texture2D(uRampMap, vec2(rampU, matRow)).rgb;
      vec3 coolR = uHasCoolRampMap > 0.5 ? texture2D(uCoolRampMap, vec2(rampU, matRow)).rgb : warmR * vec3(0.84, 0.86, 1.08);
      rampCol = mix(coolR, warmR, clamp(uColorTone, 0.0, 1.0));
    }

    float skinMask = (lm.a < 0.14 ? 1.0 : 0.0) * smoothstep(0.005, 0.065, albedo.r - albedo.b) * smoothstep(0.12, 0.45, albedo.r) * (1.0 - stockingMask);
    vec3 shaped = srDiffuseShape(key, ndv, lm.g, skinMask, uIsHair);
    vec3 engineLit = albedo * mix(rampCol, vec3(1.0), key) * shaped;
    col = srSceneLight(engineLit, key);

    if (uIsHair > 0.5) {
      col += srHairSheen(albedo, N, H, ndv, key) * uMainLightBrightness;
    } else if (stockingMask < 0.5) {
      float specPow = max(6.0, lut0.x * 24.0);
      float specInt = clamp(lut0.y, 0.05, 1.4) * lm.b * 0.34;
      col += uMainLightColor * pow(max(dot(N, H), 0.0), specPow) * specInt * uMainLightBrightness;
    }

    if (uHasEmissionAlpha > 0.5 && uEmissionScaler > 0.01 && stockingMask < 0.5) {
      float emMask = smoothstep(0.25, 0.88, tex.a);
      col += albedo * uEmissionColor * emMask * (uEmissionScaler * 1.15) * max(lut1.rgb, vec3(0.5));
    }
    col = srLookFinish(col, skinMask, key);
  }

  // ── Authentic ShadeHosiery on leg charts (ALWAYS runs on leg mesh so bare skin is warm flesh!) ──
  // Shoe/foot separation is done cleanly via CPU triangle index splitting in assembler.ts (zero discard seam!)
  if (stockingMask > 0.5) {
    LxHosieryOut hs = lxShadeHosiery(vStockingCoords, N, V, L, col, uColorTone, uMainLightBrightness, 0.0, 0.0);
    col = hs.color;
    // Also add subtle body-streaming rain droplets on bare thigh skin above rolled cuffs!
    if (hs.removed > 0.5 || hs.torn > 0.4) {
      col = lxRainOnBody(col, vWorldPos, N, V, L, H, uMainLightBrightness, 0.0);
    }
  } else {
    // Real 3D rain drops hitting & streaming down shoulders, hair, skin, dresses & sleeves!
    col = lxRainOnBody(col, vWorldPos, N, V, L, H, uMainLightBrightness, 0.0);
  }

  // ── Subtle Front & Back Rim Light (CharacterLight) ───────────────────────
  float fresnel = pow(1.0 - ndv, 3.4);
  float frontFactor = smoothstep(-0.1, 0.65, ndl);
  col += mix(uBackRimColor * uBackRimIntensity, uFrontRimColor * uFrontRimIntensity, frontFactor) * fresnel * 0.24;

  // Compress non-emissive peaks cleanly while preserving >1.0 HDR bloom on emissives
  float isEmissive = (uHasEmissionAlpha > 0.5 && tex.a > 0.5 && stockingMask < 0.5) ? 1.0 : 0.0;
  vec3 outCol = mix(fastTonemap(col), col, isEmissive);
  gl_FragColor = vec4(max(outCol, vec3(0.0)), 1.0);
}
`;

/**
 * Authentic ToonOutlineCore.hlsl 1:1 Port:
 *   - View-space FOV-adapted constant screen width (fov45AdaptScale = 2.414 / P[1][1])
 *   - 3-segment distance remap (_OutlineWidthAdjustZs / _OutlineWidthAdjustScales)
 *   - VertexColor.z depth Z-offset anti-clipping (_MaxOutlineZOffset)
 *   - LegOutlineScale grazing-angle guard for narrow thigh triangles
 *   - _FACE_OUTLINE masking via FaceMap.z
 */
const OUTLINE_VERT = /* glsl */ `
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
attribute vec2 _footwear;
attribute vec2 _bodice;

uniform vec3 uBodiceOffsetL;
uniform vec3 uBodiceOffsetR;

uniform float uOutlineType;
uniform float uOutlineWidth;
uniform float uOutlineCorrectionWidth;
uniform float uScale;
uniform float uMaxOutlineZOffset;
uniform vec3 uOutlineWidthAdjustZs;
uniform vec3 uOutlineWidthAdjustScales;
uniform float uIsFaceOutline;
uniform sampler2D uFaceMap;
uniform float uHasFaceMap;

${HOSIERY_VERTEX_CHUNK}

float remapClamp01(float v, vec2 fromRange, vec2 toRange) {
  float t = clamp((v - fromRange.x) / max(fromRange.y - fromRange.x, 1e-5), 0.0, 1.0);
  return mix(toRange.x, toRange.y, t);
}

void main() {
  if (uOutlineType < 0.5) {
    gl_Position = vec4(0.0);
    return;
  }

  #ifdef HAS_SMOOTH_NORMAL
    vec3 objectNormal = uOutlineType < 1.5 ? vec3(normal) : vec3(_smooth_normal);
  #else
    vec3 objectNormal = vec3(normal);
  #endif

  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>

  vec3 bindPos = transformed;
  // BodiceMotion 120Hz interactive spring displacement (Keqing mesh morph; zero on +Breast bone actors)
  transformed += uBodiceOffsetL * _bodice.x + uBodiceOffsetR * _bodice.y;
  #ifdef HAS_STOCKING_COORDS
    if (_footwear.y < 0.5) {
      transformed += lxHoseHemDisplacement(_stocking_coords, normalize(normal));
    }
  #endif
  #ifdef IS_LINING
    // Tuck inner Lining / InnerSkirt radially inward toward torso center so it never pokes through outer dress at rest
    transformed.xz *= 0.89;
  #endif

  #include <skinning_vertex>
  transformed = lxApplyShoeTransform(transformed, bindPos, _footwear);

  vec4 posWS = modelMatrix * vec4(transformed, 1.0);
  vec4 posVS = viewMatrix * posWS;
  vec3 normWS = normalize(mat3(modelMatrix) * objectNormal);
  vec3 normVS = normalize(mat3(viewMatrix) * normWS);
  normVS.z = 0.01;
  normVS = normalize(normVS);

  // ToonOutlineCore.hlsl: cot(0.5*45deg) = 2.414
  float fov45AdaptScale = 2.414 / max(abs(projectionMatrix[1][1]), 0.1);
  float viewSpaceZ = -posVS.z * fov45AdaptScale;

  bool nearSeg = viewSpaceZ < uOutlineWidthAdjustZs.y;
  vec2 zRange = nearSeg ? uOutlineWidthAdjustZs.xy : uOutlineWidthAdjustZs.yz;
  vec2 sRange = nearSeg ? uOutlineWidthAdjustScales.xy : uOutlineWidthAdjustScales.yz;
  float widthScale = remapClamp01(viewSpaceZ, zRange, sRange);

  #ifdef COLOR_0
    float vWidth = color.w;
    float vZBias = color.z;
  #else
    float vWidth = 1.0;
    float vZBias = 0.5;
  #endif

  // LegOutlineScale: taper extrusion on front-facing narrow stocking triangles
  #ifdef HAS_STOCKING_COORDS
    if (abs(abs(_stocking_coords.w) - 1.0) < 0.25) {
      vec3 viewDirWS = normalize(cameraPosition - posWS.xyz);
      float facing = dot(normWS, viewDirWS);
      vWidth *= (1.0 - smoothstep(0.08, 0.35, facing));
    }
  #endif

  float width = widthScale * uOutlineWidth * uOutlineCorrectionWidth * uScale * 41.425 * vWidth;
  if (uIsFaceOutline > 0.5 && uHasFaceMap > 0.5) {
    width *= texture2D(uFaceMap, uv).z;
  }
  width = clamp(width, 0.0, 0.008);

  vec3 viewDir = normalize(posVS.xyz);
  vec3 outVS = posVS.xyz + viewDir * (uMaxOutlineZOffset * uScale * (vZBias - 0.5));
  outVS.xy += normVS.xy * width;

  gl_Position = projectionMatrix * vec4(outVS, 1.0);
}
`;

const OUTLINE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uOutlineColor;
uniform float uMainLightBrightness;
void main() {
  gl_FragColor = vec4(uOutlineColor * clamp(uMainLightBrightness, 0.5, 1.15), 1.0);
}
`;

function createStarRailLUTTexture(lut: number[][] | undefined): THREE.DataTexture | null {
  if (!lut || lut.length !== 64) return null;
  const data = new Float32Array(64 * 4);
  for (let i = 0; i < 64; i++) {
    const row = lut[i];
    data[i * 4] = row[0] ?? 0;
    data[i * 4 + 1] = row[1] ?? 0;
    data[i * 4 + 2] = row[2] ?? 0;
    data[i * 4 + 3] = row[3] ?? 1;
  }
  const tex = new THREE.DataTexture(data, 8, 8, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

const KIND_MAP: Record<string, number> = {
  genshin_body: 0,
  genshin_face: 1,
  starrail_body: 2,
  starrail_face: 3,
  starrail_overlay: 4,
  lining: 5,
};

export async function upgradeGltfToPureToon(
  gltf: GLTF,
  characterId: CharacterId,
  sharedTex: {
    fiber: THREE.Texture;
    floral: THREE.Texture;
    jacquard: THREE.Texture;
    laceBorder: THREE.Texture;
    meshKnit: THREE.Texture;
    tearAtlas: THREE.Texture;
    knitTransfer: THREE.Texture;
  },
): Promise<UpgradedCharacterMaterials> {
  const texCache = new Map<number, THREE.Texture>();
  const loadGltfTex = async (idx: number | null | undefined, srgb: boolean, lossless = false): Promise<THREE.Texture | null> => {
    if (idx == null || idx < 0) return null;
    if (texCache.has(idx)) return texCache.get(idx)!;
    const raw = (await gltf.parser.getDependency('texture', idx)) as THREE.Texture;
    const finalTex = lossless ? await decodeLosslessAlbedo(gltf, idx, raw, srgb) : raw;
    finalTex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    finalTex.flipY = false;
    finalTex.needsUpdate = true;
    texCache.set(idx, finalTex);
    return finalTex;
  };

  const uniforms: SharedStudioUniforms = {
    uLightDir: { value: new THREE.Vector3(0.32, 0.56, 0.76).normalize() },
    uMainLightColor: { value: new THREE.Color(1.0, 0.965, 0.92) },
    uMainLightBrightness: { value: 1.08 },
    uAmbientColor: { value: new THREE.Color(0.68, 0.72, 0.86) },
    uAmbientBrightness: { value: 0.92 },
    uAmbientOn: { value: 1.0 },
    uColorTone: { value: 1.0 },
    uFrontRimColor: { value: new THREE.Color(0.96, 0.93, 1.0) },
    uFrontRimIntensity: { value: 0.28 },
    uBackRimColor: { value: new THREE.Color(0.76, 0.82, 1.0) },
    uBackRimIntensity: { value: 0.34 },
    uHoseEnabled: { value: 1.0 },
    uHose: { value: new THREE.Vector4(0, 0.64, 0.56, 0.36) },
    uHoseDye: { value: new THREE.Color(0.16, 0.11, 0.24) },
    uHoseTrim: { value: new THREE.Color(0.88, 0.72, 0.92) },
    uHoseDesign: { value: 0 },
    uHoseHems: { value: new THREE.Vector4(0.92, 0.92, 0.92, 0) },
    uHoseHemGrip: { value: new THREE.Vector4(0, 0, 0, 0) },
    uHosePressure: { value: new THREE.Vector4(0, 0, 0, 0) },
    uShoeParams: { value: new THREE.Vector4(0, 0, 0, 0) },
    uShoeProgressL: { value: 0 },
    uShoeProgressR: { value: 0 },
    uShoeRestL: { value: new THREE.Vector3(0.24, 0.02, 0.1) },
    uShoeRestR: { value: new THREE.Vector3(-0.24, 0.02, 0.1) },
    uShoeBindL: { value: new THREE.Vector3(0.08, 0.05, 0.04) },
    uShoeBindR: { value: new THREE.Vector3(-0.08, 0.05, 0.04) },
    uKnitTransfer: { value: sharedTex.knitTransfer },
    uKnitTransferSize: { value: new THREE.Vector2(1024, 1024) },
    uTearAtlas: { value: sharedTex.tearAtlas },
    uHasTearAtlas: { value: 1.0 },
    uFiberTile: { value: sharedTex.fiber },
    uHosePattern: { value: sharedTex.floral },
    uRainAmount: { value: 0.0 },
    uRainTime: { value: 0.0 },
    uRainSheen: { value: 0.6 },
    uRainGlint: { value: 0.65 },
    uHeadForward: { value: new THREE.Vector3(0, 0, 1) },
    uHeadRight: { value: new THREE.Vector3(1, 0, 0) },
    uBodiceOffsetL: { value: new THREE.Vector3() },
    uBodiceOffsetR: { value: new THREE.Vector3() },
  };

  const materials: THREE.ShaderMaterial[] = [];
  const outlineMaterials: THREE.ShaderMaterial[] = [];
  const bodyMeshes: THREE.SkinnedMesh[] = [];
  const furinaSwaps: { mat: THREE.ShaderMaterial; origTex: THREE.Texture; whiteTex: THREE.Texture }[] = [];

  const variantMeta = (gltf.asset?.extras?.lingxiCharacter?.variants ?? {}) as Record<string, number>;
  const furinaWhiteBody = variantMeta.Furina_White_Body != null
    ? await loadGltfTex(variantMeta.Furina_White_Body, true, true)
    : null;
  const furinaWhiteHair = variantMeta.Furina_White_Hair != null
    ? await loadGltfTex(variantMeta.Furina_White_Hair, true, true)
    : null;

  const gltfMats = (gltf.parser.json.materials ?? []) as Array<{ name?: string; extras?: { lingxiToon?: Record<string, unknown> } }>;
  const meshesToProcess: THREE.Mesh[] = [];
  // First locate Body's authoritative Head inverseBindMatrix (handles YaeMiko/Raiden
  // where Body IBM carries a 1.1696 scale factor that Face/Face_Eye/Brow IBMs omit!).
  let bodyHeadIBM: THREE.Matrix4 | null = null;
  let bodyHeadScale = 1;
  gltf.scene.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && /^body/i.test(sm.name) && sm.skeleton && !bodyHeadIBM) {
      const hi = sm.skeleton.bones.findIndex((b) => /head$/i.test(b.name));
      if (hi >= 0 && sm.skeleton.boneInverses[hi]) {
        const m = sm.skeleton.boneInverses[hi];
        const col0Len = Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
        if (Math.abs(col0Len - 1.0) > 0.015) {
          bodyHeadIBM = m.clone();
          bodyHeadScale = col0Len;
        }
      }
    }
  });

  gltf.scene.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      const sm = m as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && /^(face|face_eye|brow|eyestar)$/i.test(sm.name) && sm.skeleton) {
        const bones = sm.skeleton.bones;
        const headIdx = bones.findIndex((b) => /head$/i.test(b.name));
        // 1. Rebind Face meshes whose empty weights fell back to +ToothBone (joint 0) onto Head
        const si = sm.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
        if (headIdx > 0 && si && /tooth/i.test(bones[0]?.name ?? '')) {
          let allZero = true;
          for (let k = 0; k < Math.min(32, si.count); k++) {
            if (si.getX(k) !== 0) {
              allZero = false;
              break;
            }
          }
          if (allZero) {
            for (let k = 0; k < si.count; k++) si.setXYZW(k, headIdx, 0, 0, 0);
            si.needsUpdate = true;
          }
        }
        // 2. Align Face/Face_Eye/Brow vertex scale & Head IBM with Body's authoritative Head IBM
        //    (YaeMiko/Raiden author Body at 1/1.1696 scale with IBM scale 1.1696, while Face is 1.0!)
        if (bodyHeadIBM && headIdx >= 0 && sm.skeleton.boneInverses[headIdx]) {
          const curIBM = sm.skeleton.boneInverses[headIdx];
          const curLen = Math.hypot(curIBM.elements[0], curIBM.elements[1], curIBM.elements[2]);
          if (Math.abs(curLen - bodyHeadScale) > 0.015) {
            const invS = 1 / bodyHeadScale;
            const posAttr = sm.geometry.attributes.position as THREE.BufferAttribute;
            for (let k = 0; k < posAttr.count; k++) {
              posAttr.setXYZ(k, posAttr.getX(k) * invS, posAttr.getY(k) * invS, posAttr.getZ(k) * invS);
            }
            posAttr.needsUpdate = true;
            // Also scale morph target deltas by invS so blink/smile stay proportional
            const mPos = sm.geometry.morphAttributes?.position;
            if (mPos) {
              for (const ma of mPos) {
                for (let k = 0; k < ma.count; k++) {
                  ma.setXYZ(k, ma.getX(k) * invS, ma.getY(k) * invS, ma.getZ(k) * invS);
                }
                ma.needsUpdate = true;
              }
            }
            sm.geometry.computeBoundingBox();
            sm.geometry.computeBoundingSphere();
            sm.skeleton.boneInverses[headIdx].copy(bodyHeadIBM);
          }
        }
      }
      meshesToProcess.push(m);
    }
  });

  // Collect mesh-to-material mapping
  for (const mesh of meshesToProcess) {
    if (mesh.userData?.hiddenByDefault || /^(EyeStar|EffectHair|Furina_EffectHair)$/i.test(mesh.name)) {
      mesh.visible = false;
    }
    const geo = mesh.geometry;
    if (!geo.attributes._footwear) {
      geo.setAttribute('_footwear', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    }
    if (!geo.attributes._bodice) {
      geo.setAttribute('_bodice', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    }

    const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matMeta = gltfMats.find((gm) => gm.name === origMat?.name)?.extras?.lingxiToon as Record<string, any> | undefined;
    const kindStr = String(matMeta?.kind ?? (characterId === 'huangquan' || characterId === 'jinliu' ? 'starrail_body' : 'genshin_body'));
    const kind = KIND_MAP[kindStr] ?? 0;

    const baseTex = (await loadGltfTex(matMeta?.baseTex, true, true)) ?? (origMat as THREE.MeshStandardMaterial)?.map ?? WHITE_1X1;
    const lightTex = (await loadGltfTex(matMeta?.lightMap, false)) ?? WHITE_1X1;
    const rampTex = (await loadGltfTex(matMeta?.rampMap, true)) ?? WHITE_1X1;
    const coolRampIdx = matMeta?.textures?._DiffuseCoolRampMultiTex?.index;
    const coolRampTex = (await loadGltfTex(coolRampIdx, true)) ?? rampTex;
    const faceTex = (await loadGltfTex(matMeta?.faceMap, false)) ?? WHITE_1X1;
    const metalTex = (await loadGltfTex(matMeta?.metalMap, true)) ?? WHITE_1X1;
    const srLUT = createStarRailLUTTexture(matMeta?.lut as number[][] | undefined);

    const cols = (matMeta?.colors ?? {}) as Record<string, number[]>;
    const flts = (matMeta?.floats ?? {}) as Record<string, number>;
    const c4 = (k: string, fallback: [number, number, number, number]) => {
      const a = cols[k];
      return a && a.length >= 3 ? new THREE.Vector4(a[0], a[1], a[2], a[3] ?? 1) : new THREE.Vector4(...fallback);
    };
    const c3 = (k: string, fallback: [number, number, number]) => {
      const a = cols[k];
      return a && a.length >= 3 ? new THREE.Color(a[0], a[1], a[2]) : new THREE.Color(...fallback);
    };

    const defines: Record<string, string> = {};
    if (geo.attributes._uv1) defines.HAS_UV1 = '1';
    if (geo.attributes._stocking_coords) defines.HAS_STOCKING_COORDS = '1';
    if (geo.attributes._smooth_normal) defines.HAS_SMOOTH_NORMAL = '1';
    if (kind === 5) defines.IS_LINING = '1';
    const hasVertColor = Boolean(geo.attributes.color);
    if (hasVertColor) defines.COLOR_0 = '1';

    const cullMode = Number(matMeta?.cullMode ?? 2);
    const side = cullMode === 0 ? THREE.DoubleSide : cullMode === 1 ? THREE.BackSide : THREE.FrontSide;
    // Only overlay (brows/lashes) needs alpha-blend queue; Lining is opaque-depth-tested
    // inner cloth so it stays strictly behind outer skirts!
    const isTransparent = kind === 4;

    const shaderMat = new THREE.ShaderMaterial({
      vertexShader: TOON_VERT,
      fragmentShader: TOON_FRAG,
      defines,
      vertexColors: hasVertColor,
      side,
      transparent: isTransparent,
      depthWrite: !isTransparent,
      polygonOffset: kind === 5,
      polygonOffsetFactor: kind === 5 ? 4 : 0,
      polygonOffsetUnits: kind === 5 ? 4 : 0,
      uniforms: {
        ...uniforms,
        uShaderKind: { value: kind },
        uBaseMap: { value: baseTex },
        uLightMap: { value: lightTex },
        uRampMap: { value: rampTex },
        uCoolRampMap: { value: coolRampTex },
        uFaceMap: { value: faceTex },
        uMetalMap: { value: metalTex },
        uLaceBorder: { value: sharedTex.laceBorder },
        uStarRailLUT: { value: srLUT ?? BLACK_1X1 },
        uHasLightMap: { value: matMeta?.lightMap != null ? 1 : 0 },
        uHasRampMap: { value: matMeta?.rampMap != null ? 1 : 0 },
        uHasCoolRampMap: { value: coolRampIdx != null ? 1 : 0 },
        uHasFaceMap: { value: matMeta?.faceMap != null ? 1 : 0 },
        uHasMetalMap: { value: matMeta?.metalMap != null ? 1 : 0 },
        uHasStarRailLUT: { value: srLUT ? 1 : 0 },
        uHasEmissionAlpha: { value: matMeta?.hasEmissionAlpha ? 1 : 0 },
        uHasStockingCoords: { value: geo.attributes._stocking_coords ? 1 : 0 },
        uIsHair: { value: matMeta?.isHair ? 1 : 0 },
        uBaseColor: { value: c4('_Color', [1, 1, 1, 1]) },
        uColor2: { value: c4('_Color2', [1, 1, 1, 1]) },
        uColor3: { value: c4('_Color3', [1, 1, 1, 1]) },
        uColor4: { value: c4('_Color4', [1, 1, 1, 1]) },
        uColor5: { value: c4('_Color5', [1, 1, 1, 1]) },
        uLightArea: { value: flts._LightArea ?? 0.52 },
        uShadowRampWidth: { value: flts._ShadowRampWidth ?? 0.85 },
        uEmissionScaler: { value: flts._EmissionScaler ?? 0.4 },
        uEmissionColor: { value: c3('_EmissionColor', [1, 1, 1]) },
        uBriefColor: { value: c3('_BriefColor', [0.22, 0.14, 0.36]) },
        uTrimColor: { value: c3('_TrimColor', [0.85, 0.78, 0.96]) },
      },
    });

    mesh.material = shaderMat;
    mesh.frustumCulled = false;
    materials.push(shaderMat);

    if (characterId === 'furina') {
      if (matMeta?.isBody && furinaWhiteBody) furinaSwaps.push({ mat: shaderMat, origTex: baseTex, whiteTex: furinaWhiteBody });
      if (matMeta?.isHair && furinaWhiteHair) furinaSwaps.push({ mat: shaderMat, origTex: baseTex, whiteTex: furinaWhiteHair });
    }

    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh && (kind === 0 || kind === 2)) {
      bodyMeshes.push(mesh as THREE.SkinnedMesh);
    }

    // Authentic Back-Face Outline Pass (ToonOutlineCore.hlsl) for closed single-sided opaque meshes.
    // Skip double-sided thin cloth sheets (cullMode == 0, e.g. StarRail Body2 coat lining)
    // so BackSide extrusion never paints dark black shells across inner cloak faces!
    if (!isTransparent && kind !== 5 && cullMode !== 0 && !/innerskirt|eyestar|body2/i.test(mesh.name)) {
      const rawOut = c3('_OutlineColor', c3('_OutlineColor0', [0.16, 0.11, 0.18]).toArray() as [number, number, number]);
      const outlineColor = new THREE.Color();
      if (rawOut.r + rawOut.g + rawOut.b < 0.04) {
        outlineColor.setRGB(0.14, 0.10, 0.18, THREE.SRGBColorSpace);
      } else {
        outlineColor.setRGB(rawOut.r, rawOut.g, rawOut.b, THREE.SRGBColorSpace);
      }
      const outlineMat = new THREE.ShaderMaterial({
        vertexShader: OUTLINE_VERT,
        fragmentShader: OUTLINE_FRAG,
        defines,
        vertexColors: hasVertColor,
        side: THREE.BackSide,
        uniforms: {
          ...uniforms,
          uOutlineType: { value: flts._OutlineType ?? (geo.attributes._smooth_normal ? 2.0 : 1.0) },
          uOutlineWidth: { value: flts._OutlineWidth ?? (kind === 1 || kind === 3 ? 0.014 : 0.024) },
          uOutlineCorrectionWidth: { value: flts._OutlineCorrectionWidth ?? 1.0 },
          uScale: { value: flts._Scale ?? 0.01 },
          uMaxOutlineZOffset: { value: flts._MaxOutlineZOffset ?? 0.2 },
          uOutlineWidthAdjustZs: { value: new THREE.Vector3(0.01, 2.0, 6.0) },
          uOutlineWidthAdjustScales: { value: new THREE.Vector3(0.105, 0.245, 0.6) },
          uIsFaceOutline: { value: kind === 1 || kind === 3 ? 1.0 : 0.0 },
          uFaceMap: { value: faceTex },
          uHasFaceMap: { value: matMeta?.faceMap != null ? 1.0 : 0.0 },
          uOutlineColor: { value: outlineColor },
        },
      });
      outlineMaterials.push(outlineMat);

      let outlineMesh: THREE.Mesh;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        const sm = new THREE.SkinnedMesh(geo, outlineMat);
        sm.bind((mesh as THREE.SkinnedMesh).skeleton);
        outlineMesh = sm;
      } else {
        outlineMesh = new THREE.Mesh(geo, outlineMat);
      }
      outlineMesh.name = `${mesh.name}_outline`;
      outlineMesh.frustumCulled = false;
      outlineMesh.visible = mesh.visible;
      mesh.parent?.add(outlineMesh);
    }
  }

  return {
    uniforms,
    materials,
    outlineMaterials,
    bodyMeshes,
    furinaVariantSwappers: {
      setWhiteOutfit(white: boolean) {
        for (const s of furinaSwaps) {
          s.mat.uniforms.uBaseMap.value = white ? s.whiteTex : s.origTex;
        }
        gltf.scene.traverse((o) => {
          if (/^(EffectHair|Furina_EffectHair)$/i.test(o.name)) {
            o.visible = white;
          }
        });
      },
    },
    applyLight(rig, lightDir) {
      uniforms.uLightDir.value.copy(lightDir).normalize();
      uniforms.uMainLightColor.value.setRGB(...rig.mainLightColor, THREE.SRGBColorSpace);
      uniforms.uMainLightBrightness.value = rig.mainLightBrightness;
      uniforms.uAmbientColor.value.setRGB(...rig.ambientColor, THREE.SRGBColorSpace);
      uniforms.uAmbientBrightness.value = rig.ambientBrightness;
      uniforms.uAmbientOn.value = rig.ambientOn;
      uniforms.uColorTone.value = rig.colorTone;
      uniforms.uFrontRimColor.value.setRGB(...rig.frontRimColor, THREE.SRGBColorSpace);
      uniforms.uFrontRimIntensity.value = rig.frontRimIntensity;
      uniforms.uBackRimColor.value.setRGB(...rig.backRimColor, THREE.SRGBColorSpace);
      uniforms.uBackRimIntensity.value = rig.backRimIntensity;
    },
    applyHosiery(style, hemL, hemR) {
      if (!style) {
        uniforms.uHoseEnabled.value = 0;
        uniforms.uHoseHems.value.set(0, 0, 0.92, 0);
        return;
      }
      uniforms.uHoseEnabled.value = 1;
      uniforms.uHose.value.set(style.pattern, style.density, style.gloss, style.roughness);
      // Critical: convert sRGB swatch colors into strict Linear space!
      uniforms.uHoseDye.value.setRGB(...style.dye, THREE.SRGBColorSpace);
      uniforms.uHoseTrim.value.setRGB(...style.trim, THREE.SRGBColorSpace);
      uniforms.uHoseDesign.value = style.design;
      uniforms.uHoseHems.value.set(hemR, hemL, style.top, style.hasHem ? 1 : 0);
      uniforms.uHosePattern.value =
        style.pattern === 5
          ? sharedTex.meshKnit
          : style.pattern === 4
            ? sharedTex.jacquard
            : sharedTex.floral;
    },
    applyRain(rain, time) {
      uniforms.uRainAmount.value = rain.enabled ? rain.amount : 0;
      uniforms.uRainTime.value = time * (0.4 + rain.speed * 1.4);
      uniforms.uRainSheen.value = rain.sheen;
      uniforms.uRainGlint.value = rain.glint;
    },
    dispose() {
      for (const m of materials) m.dispose();
      for (const m of outlineMaterials) m.dispose();
    },
  };
}
