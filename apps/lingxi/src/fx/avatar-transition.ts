// 3D Avatar Loading & Switching Transition VFX Engine for Lingxi Web Lab
// Supports three switch presets:
//   - 'holo-scan'     : Bottom-up holographic scanline dissolve -> progress sigil -> wireframe-to-solid materialize
//   - 'prism-warp'    : Vertical starlight beam & gyroscopic core -> chromatic ring descent materialize
//   - 'petal-shatter' : 3D noise edge dissolve into swirling themed particles -> inverse particle coalescence
import * as THREE from 'three';
import type { HumanCharacterBundle } from '../human-toon-shader.ts';

export type TransitionPreset = 'holo-scan' | 'prism-warp' | 'petal-shatter';
export type TransitionPhase = 'idle' | 'dissolving' | 'loading' | 'materializing';

export interface TransitionUniforms {
  uTransY: { value: number };
  uTransMode: { value: number };       // 0 = off, -1 = outgoing dissolve, +1 = incoming materialize
  uTransStyle: { value: number };      // 0 = holo-scan, 1 = prism-warp, 2 = petal-shatter
  uTransBand: { value: number };
  uTransProgress: { value: number };   // 0..1 phase progress
  uTransTime: { value: number };
  uTransColorA: { value: THREE.Color };
  uTransColorB: { value: THREE.Color };
}

const STYLE_INDEX: Record<TransitionPreset, number> = {
  'holo-scan': 0,
  'prism-warp': 1,
  'petal-shatter': 2,
};

const TRANS_FRAG_PARS = /* glsl */ `
uniform float uTransY;
uniform float uTransMode;
uniform float uTransStyle;
uniform float uTransBand;
uniform float uTransProgress;
uniform float uTransTime;
uniform vec3 uTransColorA;
uniform vec3 uTransColorB;

float _lxHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float _lxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(_lxHash(i), _lxHash(i + vec2(1.0, 0.0)), f.x),
    mix(_lxHash(i + vec2(0.0, 1.0)), _lxHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float _lxFbm(vec2 p) {
  return _lxNoise(p) * 0.62 + _lxNoise(p * 2.13 + 7.1) * 0.38;
}
`;

function makeTransFragBody(posExpr: string, isOutline: boolean): string {
  const colorMix = isOutline
    ? `gl_FragColor.rgb = mix(gl_FragColor.rgb, holo * 1.4, clamp(band * 0.9 + core, 0.0, 1.0));`
    : `gl_FragColor.rgb = mix(gl_FragColor.rgb, holo * 1.55, clamp(band * 0.88 + core * 0.72, 0.0, 1.0));`;
  return /* glsl */ `
  if (abs(uTransMode) > 0.5) {
    vec3 _tp = ${posExpr};
    float _sd = 1.0;
    float _band = 0.0;
    float _core = 0.0;
    vec3 holo = uTransColorA;

    if (uTransStyle < 0.5) {
      // Style 0: Holo Scanline Dissolve / Reconstruct
      float n = _lxFbm(_tp.xz * 12.0 + vec2(0.0, _tp.y * 9.0 - uTransTime * 3.8));
      float edge = uTransY + (n - 0.5) * 0.11;
      _sd = (uTransMode < 0.0) ? (_tp.y - edge) : (edge - _tp.y);
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, uTransBand, _sd);
      float scanLines = smoothstep(0.82, 0.98, abs(sin(_tp.y * 105.0 - uTransTime * 16.0)));
      float hexGrid = smoothstep(0.88, 0.99, abs(sin((_tp.x + _tp.z) * 70.0))) * 0.55;
      _core = exp(-pow(_sd / max(0.02, uTransBand * 0.24), 2.0));
      holo = mix(uTransColorA, uTransColorB, clamp(_core + (scanLines + hexGrid) * 0.55, 0.0, 1.0));
    } else if (uTransStyle < 1.5) {
      // Style 1: Prism Starlight Warp (top-down beam curtain + radial dissolve)
      float ang = atan(_tp.z, _tp.x);
      float spiral = 0.5 + 0.5 * sin(ang * 6.0 + _tp.y * 7.5 - uTransTime * 9.0);
      float radial = length(_tp.xz);
      float edge = uTransY + (spiral - 0.5) * 0.14 - radial * 0.22;
      _sd = (uTransMode < 0.0) ? (edge - _tp.y) : (_tp.y - edge);
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, uTransBand * 1.35, _sd);
      _core = exp(-pow(_sd / max(0.024, uTransBand * 0.30), 2.0));
      float prism = 0.5 + 0.5 * sin(ang * 3.0 + _tp.y * 12.0 - uTransTime * 11.0);
      holo = mix(uTransColorA, uTransColorB, clamp(prism * 0.65 + _core * 0.7, 0.0, 1.0));
    } else {
      // Style 2: 3D Noise Particle Shatter / Coalesce
      float n1 = _lxFbm(_tp.xy * 11.5 + vec2(uTransTime * 0.9, -uTransTime * 1.8));
      float n2 = _lxNoise(_tp.zy * 16.0 - vec2(0.0, uTransTime * 2.4));
      float field = n1 * 0.65 + n2 * 0.35 + (_tp.y * 0.22);
      float threshold = (uTransMode < 0.0)
        ? mix(-0.15, 1.55, uTransProgress)
        : mix(1.55, -0.15, uTransProgress);
      _sd = field - threshold;
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, 0.22, _sd);
      _core = exp(-pow(_sd / 0.05, 2.0));
      float ember = smoothstep(0.55, 0.95, n2);
      holo = mix(uTransColorA, uTransColorB, clamp(_core + ember * 0.5, 0.0, 1.0));
    }

    float band = _band;
    float core = _core;
    ${colorMix}
  }
  `;
}

/**
 * Patch a Lingxi HumanCharacterBundle's toon & outline ShaderMaterials in-place
 * so every part (skin, dress, hosiery, hair, outline) shares the exact transition uniforms.
 */
export function attachTransitionToHumanBundle(
  bundle: HumanCharacterBundle,
  uniforms: TransitionUniforms,
): void {
  const assignUniforms = (mat: THREE.ShaderMaterial) => {
    mat.uniforms.uTransY = uniforms.uTransY;
    mat.uniforms.uTransMode = uniforms.uTransMode;
    mat.uniforms.uTransStyle = uniforms.uTransStyle;
    mat.uniforms.uTransBand = uniforms.uTransBand;
    mat.uniforms.uTransProgress = uniforms.uTransProgress;
    mat.uniforms.uTransTime = uniforms.uTransTime;
    mat.uniforms.uTransColorA = uniforms.uTransColorA;
    mat.uniforms.uTransColorB = uniforms.uTransColorB;
  };

  for (const mat of bundle.toonMaterials) {
    assignUniforms(mat);
    if (mat.userData.__lxTransPatched) continue;
    mat.userData.__lxTransPatched = true;
    const anchor = 'shadeSurface();';
    if (mat.fragmentShader.includes(anchor)) {
      mat.fragmentShader =
        TRANS_FRAG_PARS +
        '\n' +
        mat.fragmentShader.replace(
          anchor,
          `${anchor}\n${makeTransFragBody('vPositionWS', false)}`,
        );
      mat.needsUpdate = true;
    }
  }

  for (const mat of bundle.outlineMaterials) {
    assignUniforms(mat);
    if (mat.userData.__lxTransPatched) continue;
    mat.userData.__lxTransPatched = true;
    const vertAnchor = 'gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);';
    const fragAnchor = '#include <colorspace_fragment>';
    if (mat.vertexShader.includes(vertAnchor) && mat.fragmentShader.includes(fragAnchor)) {
      mat.vertexShader =
        'varying vec3 vTransWS;\n' +
        mat.vertexShader.replace(
          vertAnchor,
          `vTransWS = (modelMatrix * vec4(transformed, 1.0)).xyz;\n${vertAnchor}`,
        );
      mat.fragmentShader =
        'varying vec3 vTransWS;\n' +
        TRANS_FRAG_PARS +
        '\n' +
        mat.fragmentShader.replace(
          fragAnchor,
          `${makeTransFragBody('vTransWS', true)}\n${fragAnchor}`,
        );
      mat.needsUpdate = true;
    }
  }
}

/**
 * Patch arbitrary Standard / Physical / Phong / Basic materials (e.g., user-dropped GLB)
 * via onBeforeCompile so they also dissolve and materialize seamlessly.
 */
export function attachTransitionToGenericObject(
  root: THREE.Object3D,
  uniforms: TransitionUniforms,
): void {
  const seen = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (mat instanceof THREE.ShaderMaterial) {
        mat.uniforms.uTransY = uniforms.uTransY;
        mat.uniforms.uTransMode = uniforms.uTransMode;
        mat.uniforms.uTransStyle = uniforms.uTransStyle;
        mat.uniforms.uTransBand = uniforms.uTransBand;
        mat.uniforms.uTransProgress = uniforms.uTransProgress;
        mat.uniforms.uTransTime = uniforms.uTransTime;
        mat.uniforms.uTransColorA = uniforms.uTransColorA;
        mat.uniforms.uTransColorB = uniforms.uTransColorB;
        continue;
      }
      if (mat.userData.__lxTransPatched) continue;
      mat.userData.__lxTransPatched = true;
      const prevCompile = mat.onBeforeCompile;
      const prevKey = mat.customProgramCacheKey;
      mat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => {
        prevCompile?.call(mat, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader =
          'varying vec3 vTransWS;\n' +
          shader.vertexShader.replace(
            '#include <worldpos_vertex>',
            '#include <worldpos_vertex>\nvTransWS = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          );
        shader.fragmentShader =
          'varying vec3 vTransWS;\n' +
          TRANS_FRAG_PARS +
          '\n' +
          shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `${makeTransFragBody('vTransWS', false)}\n#include <dithering_fragment>`,
          );
      };
      mat.customProgramCacheKey = () => `${prevKey ? prevKey.call(mat) : 'std'}+lingxi-avatar-trans-v2`;
      mat.needsUpdate = true;
    }
  });
}

// ---------------------------------------------------------------------------
// 3D Stage VFX Meshes: Progress Sigil Ring + Hologram Beam + Gyro Core + GPU Particles + Shockwave
// ---------------------------------------------------------------------------

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SIGIL_RING_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uProgress;
uniform float uOpacity;
uniform float uStyle;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0 || uOpacity < 0.005) discard;
  float ang = atan(p.y, p.x);
  // Start arc from front (+Z -> top of plane), sweep clockwise
  float normAng = fract((-ang / 6.2831853) + 0.25);

  // Outer real-progress arc
  float arcBand = smoothstep(0.044, 0.0, abs(r - 0.86));
  float arcFill = arcBand * smoothstep(uProgress + 0.015, uProgress - 0.015, normAng);
  float arcTrack = arcBand * 0.18;

  // Inner spinning tech / arcane ring
  float innerRing = smoothstep(0.018, 0.0, abs(r - 0.68)) * 0.85;
  float ticks = step(0.42, sin(ang * 36.0 + uTime * 2.8)) * smoothstep(0.042, 0.0, abs(r - 0.75)) * 0.7;

  // Style-specific inner pattern
  float pattern = 0.0;
  if (uStyle < 0.5) {
    // Hex/cyber reticle
    float oct = 0.46 + 0.09 * cos(ang * 6.0 - uTime * 2.2);
    pattern = smoothstep(0.022, 0.0, abs(r - oct)) * 0.9;
  } else if (uStyle < 1.5) {
    // 8-point starlight astrolabe
    float star = 0.44 + 0.16 * cos(ang * 8.0 + uTime * 3.4);
    pattern = smoothstep(0.024, 0.0, abs(r - star)) * 1.1;
  } else {
    // 5-petal blossom sigil
    float petal = 0.44 + 0.17 * cos(ang * 5.0 - uTime * 2.0);
    pattern = smoothstep(0.024, 0.0, abs(r - petal)) * 1.1;
  }

  float ripple = smoothstep(0.032, 0.0, abs(r - fract(uTime * 0.9))) * (1.0 - r) * 0.75;
  float center = smoothstep(0.36, 0.0, r) * (0.18 + 0.14 * sin(uTime * 5.5));

  float lum = clamp(arcTrack + arcFill * 1.4 + innerRing + ticks + pattern + ripple + center, 0.0, 1.6);
  vec3 col = mix(uColorA, uColorB, clamp(arcFill * 0.75 + center * 0.8 + pattern * 0.35, 0.0, 1.0));
  float alpha = clamp(lum * smoothstep(1.0, 0.88, r) * uOpacity, 0.0, 0.96);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col * (0.95 + 0.45 * lum), alpha);
}
`;

const BEAM_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uOpacity;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  if (uOpacity < 0.005) discard;
  float vFade = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
  float stripes = 0.55 + 0.45 * sin(vUv.x * 62.8318 + uTime * 4.0) * sin(vUv.y * 28.0 - uTime * 8.0);
  float scan = exp(-pow(fract(vUv.y * 2.0 - uTime * 1.4) - 0.5, 2.0) * 32.0);
  vec3 col = mix(uColorA, uColorB, clamp(scan + stripes * 0.35, 0.0, 1.0));
  float a = vFade * (0.14 + 0.24 * stripes + 0.35 * scan) * uOpacity;
  gl_FragColor = vec4(col * 1.3, clamp(a, 0.0, 0.75));
}
`;

const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
varying float vPhase;
void main() {
  vPhase = aPhase;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (290.0 / max(-mv.z, 0.5)), 2.0, 26.0);
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
uniform float uOpacity;
uniform float uStyle;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying float vPhase;

void main() {
  if (uOpacity < 0.01) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float mask = 0.0;
  if (uStyle < 0.5) {
    // Crisp cyber diamond + soft glow
    float d = abs(p.x) + abs(p.y);
    mask = smoothstep(0.95, 0.20, d) + smoothstep(0.55, 0.0, r) * 0.4;
  } else if (uStyle < 1.5) {
    // 4-point star glint
    float star = min(abs(p.x), abs(p.y)) * 4.2 + max(abs(p.x), abs(p.y));
    mask = smoothstep(1.0, 0.12, star) + smoothstep(0.35, 0.0, r) * 0.6;
  } else {
    // Luminous petal / shard
    vec2 q = vec2(p.x * 1.45, p.y);
    mask = smoothstep(0.92, 0.22, length(q));
  }
  if (mask < 0.02) discard;
  vec3 col = mix(uColorA, uColorB, clamp(vPhase, 0.0, 1.0));
  gl_FragColor = vec4(col * (1.0 + 0.4 * mask), clamp(mask * uOpacity, 0.0, 0.95));
}
`;

export function createTransitionUniforms(): TransitionUniforms {
  return {
    uTransY: { value: -1 },
    uTransMode: { value: 0 },
    uTransStyle: { value: 0 },
    uTransBand: { value: 0.18 },
    uTransProgress: { value: 0 },
    uTransTime: { value: 0 },
    uTransColorA: { value: new THREE.Color('#ae88ff') },
    uTransColorB: { value: new THREE.Color('#fff1be') },
  };
}

export class AvatarTransitionFx {
  readonly group = new THREE.Group();
  readonly uniforms = createTransitionUniforms();

  private preset: TransitionPreset = 'holo-scan';
  private phase: TransitionPhase = 'idle';
  private phaseTime = 0;
  private modelHeight = 1.68;
  private targetProgress = 0;
  private smoothProgress = 0;

  private readonly sigilMat: THREE.ShaderMaterial;
  private readonly beamMesh: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly scanRing: THREE.Mesh;
  private readonly scanRingMat: THREE.MeshBasicMaterial;
  private readonly gyroGroup = new THREE.Group();
  private readonly gyroOuter: THREE.Mesh;
  private readonly gyroInner: THREE.Mesh;
  private readonly crystalCore: THREE.Mesh;
  private readonly shockwave: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;

  private readonly particleCount = 220;
  private readonly particlePos: Float32Array;
  private readonly particleVel: Float32Array;
  private readonly particleRad: Float32Array;
  private readonly particleAng: Float32Array;
  private readonly particleMat: THREE.ShaderMaterial;
  private readonly particles: THREE.Points;

  constructor(scene: THREE.Scene) {
    this.group.name = 'AvatarTransitionFx';
    this.group.visible = false;

    // 1. Ground Progress Sigil Ring
    const sigilGeo = new THREE.PlaneGeometry(1.75, 1.75);
    sigilGeo.rotateX(-Math.PI / 2);
    this.sigilMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: SIGIL_RING_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uOpacity: { value: 0 },
        uStyle: { value: 0 },
        uColorA: { value: new THREE.Color('#ae88ff') },
        uColorB: { value: new THREE.Color('#fff1be') },
      },
    });
    const sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    sigilMesh.position.y = 0.012;
    sigilMesh.renderOrder = 6;
    this.group.add(sigilMesh);

    // 2. Translucent Vertical Hologram Cylinder Beam
    const beamGeo = new THREE.CylinderGeometry(0.42, 0.56, 2.2, 48, 1, true);
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uColorA: { value: new THREE.Color('#ae88ff') },
        uColorB: { value: new THREE.Color('#fff1be') },
      },
    });
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.position.y = 1.1;
    this.beamMesh.renderOrder = 5;
    this.group.add(this.beamMesh);

    // 3. Sweeping Horizontal Energy Scan Ring
    const ringGeo = new THREE.TorusGeometry(0.46, 0.009, 12, 72);
    ringGeo.rotateX(Math.PI / 2);
    this.scanRingMat = new THREE.MeshBasicMaterial({
      color: 0xfff1be,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.scanRing = new THREE.Mesh(ringGeo, this.scanRingMat);
    this.scanRing.renderOrder = 8;
    this.group.add(this.scanRing);

    // 4. Quantum Gyroscope + Wireframe Crystal Core (shown during loading wait)
    this.gyroGroup.position.y = 0.92;
    const outerGeo = new THREE.TorusGeometry(0.34, 0.007, 10, 64);
    this.gyroOuter = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xae88ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const innerGeo = new THREE.TorusGeometry(0.24, 0.006, 10, 56);
    this.gyroInner = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff1be,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const crystalGeo = new THREE.OctahedronGeometry(0.14, 0);
    this.crystalCore = new THREE.Mesh(
      crystalGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff1be,
        wireframe: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.gyroGroup.add(this.gyroOuter, this.gyroInner, this.crystalCore);
    this.group.add(this.gyroGroup);

    // 5. Materialize Completion Shockwave Ring
    const shockGeo = new THREE.RingGeometry(0.45, 0.56, 64);
    shockGeo.rotateX(-Math.PI / 2);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xfff1be,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shockwave = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.shockwave.position.y = 0.02;
    this.shockwave.renderOrder = 7;
    this.group.add(this.shockwave);

    // 6. 220-Particle Spiral GPU Vortex
    this.particlePos = new Float32Array(this.particleCount * 3);
    this.particleVel = new Float32Array(this.particleCount);
    this.particleRad = new Float32Array(this.particleCount);
    this.particleAng = new Float32Array(this.particleCount);
    const sizes = new Float32Array(this.particleCount);
    const phases = new Float32Array(this.particleCount);
    for (let i = 0; i < this.particleCount; i++) {
      sizes[i] = 0.032 + Math.random() * 0.055;
      phases[i] = Math.random();
    }
    this.resetParticles();

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePos, 3));
    pGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    pGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.particleMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 0 },
        uStyle: { value: 0 },
        uColorA: { value: new THREE.Color('#ae88ff') },
        uColorB: { value: new THREE.Color('#fff1be') },
      },
    });
    this.particles = new THREE.Points(pGeo, this.particleMat);
    this.particles.renderOrder = 9;
    this.group.add(this.particles);

    scene.add(this.group);
  }

  get currentPhase(): TransitionPhase {
    return this.phase;
  }

  private resetParticles(): void {
    for (let i = 0; i < this.particleCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.14 + Math.random() * 0.48;
      const y = Math.random() * this.modelHeight;
      this.particleAng[i] = a;
      this.particleRad[i] = r;
      this.particleVel[i] = 0.45 + Math.random() * 0.95;
      this.particlePos[i * 3] = Math.cos(a) * r;
      this.particlePos[i * 3 + 1] = y;
      this.particlePos[i * 3 + 2] = Math.sin(a) * r;
    }
  }

  private applyTheme(colorA: string, colorB: string, preset: TransitionPreset): void {
    this.preset = preset;
    const styleIdx = STYLE_INDEX[preset];
    this.uniforms.uTransStyle.value = styleIdx;
    this.uniforms.uTransColorA.value.set(colorA);
    this.uniforms.uTransColorB.value.set(colorB);

    this.sigilMat.uniforms.uStyle.value = styleIdx;
    this.sigilMat.uniforms.uColorA.value.set(colorA);
    this.sigilMat.uniforms.uColorB.value.set(colorB);

    this.beamMat.uniforms.uColorA.value.set(colorA);
    this.beamMat.uniforms.uColorB.value.set(colorB);

    this.particleMat.uniforms.uStyle.value = styleIdx;
    this.particleMat.uniforms.uColorA.value.set(colorA);
    this.particleMat.uniforms.uColorB.value.set(colorB);

    this.scanRingMat.color.set(colorB);
    (this.gyroOuter.material as THREE.MeshBasicMaterial).color.set(colorA);
    (this.gyroInner.material as THREE.MeshBasicMaterial).color.set(colorB);
    (this.crystalCore.material as THREE.MeshBasicMaterial).color.set(colorB);
    this.shockwaveMat.color.set(colorB);
  }

  /** Step 1: Begin outgoing dissolve & loading sigil */
  beginSwitch(
    colorA: string,
    colorB: string,
    preset: TransitionPreset,
    currentHeight = 1.68,
    hasOutgoing = true,
  ): void {
    this.modelHeight = currentHeight;
    this.applyTheme(colorA, colorB, preset);
    this.phase = hasOutgoing ? 'dissolving' : 'loading';
    this.phaseTime = 0;
    this.targetProgress = 0.04;
    this.smoothProgress = 0.04;
    this.uniforms.uTransMode.value = hasOutgoing ? -1 : 0;
    this.uniforms.uTransProgress.value = 0;
    this.uniforms.uTransY.value = preset === 'prism-warp' ? currentHeight + 0.12 : -0.06;
    this.group.visible = true;
    this.resetParticles();
  }

  setProgress(p: number): void {
    this.targetProgress = THREE.MathUtils.clamp(p, 0, 1);
  }

  /** Step 3: Incoming character ready — sweep bottom-to-top to materialize */
  beginMaterialize(nextHeight = 1.68): void {
    this.modelHeight = nextHeight;
    this.phase = 'materializing';
    this.phaseTime = 0;
    this.targetProgress = 1;
    this.uniforms.uTransMode.value = 1;
    this.uniforms.uTransProgress.value = 0;
    this.uniforms.uTransY.value = this.preset === 'prism-warp' ? nextHeight + 0.18 : -0.08;
    this.group.visible = true;
  }

  /** Advance transition VFX; returns suggested FOV pulse (deg) & spin boost (rad/s) */
  update(dt: number): { phase: TransitionPhase; fovDelta: number; spinBoost: number } {
    if (this.phase === 'idle') return { phase: 'idle', fovDelta: 0, spinBoost: 0 };

    this.phaseTime += dt;
    this.uniforms.uTransTime.value += dt;
    this.sigilMat.uniforms.uTime.value += dt;
    this.beamMat.uniforms.uTime.value += dt;

    this.smoothProgress += (this.targetProgress - this.smoothProgress) * (1 - Math.exp(-dt * 9));
    this.sigilMat.uniforms.uProgress.value = this.smoothProgress;

    // Spin gyroscopic loading core
    const speedMul = 1.0 + this.smoothProgress * 2.4;
    this.gyroOuter.rotation.x += dt * 1.4 * speedMul;
    this.gyroOuter.rotation.y += dt * 1.9 * speedMul;
    this.gyroInner.rotation.y -= dt * 2.3 * speedMul;
    this.gyroInner.rotation.z += dt * 1.7 * speedMul;
    this.crystalCore.rotation.y += dt * 2.6 * speedMul;
    this.crystalCore.rotation.x += dt * 1.1 * speedMul;

    // Update spiral particle vortex
    const collapse = this.phase === 'materializing' ? THREE.MathUtils.clamp(this.phaseTime / 0.58, 0, 1) : 0;
    const radialScale = this.phase === 'materializing' ? 1.0 - collapse * 0.65 : 1.0;
    for (let i = 0; i < this.particleCount; i++) {
      const ix = i * 3;
      this.particleAng[i] += dt * (this.preset === 'petal-shatter' ? 2.4 : 1.7) * (1 + this.smoothProgress * 0.8);
      let y = this.particlePos[ix + 1] + this.particleVel[i] * dt * (this.phase === 'materializing' ? 1.35 : 0.9);
      if (y > this.modelHeight + 0.35) y = 0.02;
      const r = this.particleRad[i] * radialScale * (0.85 + 0.15 * Math.sin(this.uniforms.uTransTime.value * 3 + i));
      this.particlePos[ix] = Math.cos(this.particleAng[i]) * r;
      this.particlePos[ix + 1] = y;
      this.particlePos[ix + 2] = Math.sin(this.particleAng[i]) * r;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;

    let fovDelta = 0;
    let spinBoost = 0;
    const gyroOuterMat = this.gyroOuter.material as THREE.MeshBasicMaterial;
    const gyroInnerMat = this.gyroInner.material as THREE.MeshBasicMaterial;
    const crystalMat = this.crystalCore.material as THREE.MeshBasicMaterial;

    if (this.phase === 'dissolving') {
      const dur = 0.42;
      const u = Math.min(1, this.phaseTime / dur);
      const eased = u * u * (3 - 2 * u);
      this.uniforms.uTransProgress.value = eased;

      if (this.preset === 'prism-warp') {
        const y = THREE.MathUtils.lerp(this.modelHeight + 0.18, -0.10, eased);
        this.uniforms.uTransY.value = y;
        this.scanRing.position.y = Math.max(0.02, y);
        spinBoost = eased * 3.2;
      } else {
        const y = THREE.MathUtils.lerp(-0.08, this.modelHeight + 0.20, eased);
        this.uniforms.uTransY.value = y;
        this.scanRing.position.y = Math.min(this.modelHeight, Math.max(0.02, y));
      }

      this.scanRingMat.opacity = Math.sin(u * Math.PI) * 0.95;
      this.scanRing.scale.setScalar(0.92 + 0.18 * Math.sin(u * Math.PI));
      this.sigilMat.uniforms.uOpacity.value = Math.min(1, u * 2.4);
      this.beamMat.uniforms.uOpacity.value = eased * 0.72;
      this.particleMat.uniforms.uOpacity.value = eased * 0.95;

      const coreFade = Math.max(0, (u - 0.45) / 0.55);
      gyroOuterMat.opacity = coreFade * 0.65;
      gyroInnerMat.opacity = coreFade * 0.75;
      crystalMat.opacity = coreFade * 0.80;
      this.shockwaveMat.opacity = 0;
      fovDelta = -0.9 * Math.sin(u * Math.PI);

      if (u >= 1) {
        this.phase = 'loading';
        this.phaseTime = 0;
      }
    } else if (this.phase === 'loading') {
      this.sigilMat.uniforms.uOpacity.value = 1.0;
      this.beamMat.uniforms.uOpacity.value = 0.65 + 0.15 * Math.sin(this.phaseTime * 5.0);
      this.particleMat.uniforms.uOpacity.value = 0.95;
      const pulse = 0.75 + 0.25 * Math.sin(this.phaseTime * 6.0);
      gyroOuterMat.opacity = 0.72 * pulse;
      gyroInnerMat.opacity = 0.85 * pulse;
      crystalMat.opacity = 0.90 * pulse;
      const s = 0.92 + 0.14 * Math.sin(this.phaseTime * 4.5);
      this.crystalCore.scale.setScalar(s);

      const scanY = (0.5 + 0.5 * Math.sin(this.phaseTime * 3.8)) * this.modelHeight;
      this.scanRing.position.y = scanY;
      this.scanRingMat.opacity = 0.6;
      this.scanRing.scale.setScalar(0.82 + 0.16 * Math.cos(this.phaseTime * 3.8));
      this.shockwaveMat.opacity = 0;
      fovDelta = -0.5;
    } else if (this.phase === 'materializing') {
      const dur = 0.68;
      const u = Math.min(1, this.phaseTime / dur);
      const eased = 1 - Math.pow(1 - u, 3);
      this.uniforms.uTransProgress.value = eased;

      if (this.preset === 'prism-warp') {
        const y = THREE.MathUtils.lerp(this.modelHeight + 0.20, -0.10, eased);
        this.uniforms.uTransY.value = y;
        this.scanRing.position.y = Math.max(0.02, y);
        spinBoost = (1 - eased) * 2.8;
      } else {
        const y = THREE.MathUtils.lerp(-0.10, this.modelHeight + 0.24, eased);
        this.uniforms.uTransY.value = y;
        this.scanRing.position.y = Math.min(this.modelHeight, Math.max(0.02, y));
      }

      this.scanRingMat.opacity = (1 - u) * 0.98;
      this.scanRing.scale.setScalar(0.88 + u * 0.32);

      // Rapidly collapse gyro core into incoming character
      const coreOut = Math.max(0, 1 - u * 3.5);
      gyroOuterMat.opacity = coreOut * 0.7;
      gyroInnerMat.opacity = coreOut * 0.8;
      crystalMat.opacity = coreOut * 0.85;
      this.gyroGroup.scale.setScalar(Math.max(0.05, 1 - u * 1.6));

      this.beamMat.uniforms.uOpacity.value = (1 - u) * 0.85;
      this.sigilMat.uniforms.uOpacity.value = 1 - THREE.MathUtils.smoothstep(u, 0.58, 1.0);
      this.particleMat.uniforms.uOpacity.value = (1 - THREE.MathUtils.smoothstep(u, 0.45, 1.0)) * 0.95;

      // Ground shockwave bursts out at u = 0.15..0.85
      const sw = THREE.MathUtils.clamp((u - 0.10) / 0.65, 0, 1);
      this.shockwave.scale.setScalar(0.4 + sw * 2.6);
      this.shockwaveMat.opacity = Math.sin(sw * Math.PI) * 0.85;

      fovDelta = -1.65 * Math.sin(u * Math.PI) * (1 - u * 0.5);

      if (u >= 1) {
        this.phase = 'idle';
        this.uniforms.uTransMode.value = 0;
        this.group.visible = false;
        this.gyroGroup.scale.setScalar(1);
      }
    }

    return { phase: this.phase, fovDelta, spinBoost };
  }

  dispose(): void {
    this.sigilMat.dispose();
    this.beamMat.dispose();
    this.beamMesh.geometry.dispose();
    this.scanRingMat.dispose();
    this.scanRing.geometry.dispose();
    (this.gyroOuter.material as THREE.Material).dispose();
    this.gyroOuter.geometry.dispose();
    (this.gyroInner.material as THREE.Material).dispose();
    this.gyroInner.geometry.dispose();
    (this.crystalCore.material as THREE.Material).dispose();
    this.crystalCore.geometry.dispose();
    this.shockwaveMat.dispose();
    this.shockwave.geometry.dispose();
    this.particleMat.dispose();
    this.particles.geometry.dispose();
    this.group.removeFromParent();
  }
}
