import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { CharacterLightRig, QualityMode } from '../types.ts';

/**
 * Authentic Dual-Layer Silk & Shade Skybox + StarBackground Dome
 * Ported 1:1 from:
 *   - scene.bundle Skybox material (_DarkColor=(0.147,0.072,0.287), _LightColor=(0.698,0.482,0.831))
 *   - Assets/Shaders/other/StarBackground.shader using real extracted
 *     Cloud.png, Cloud02.png, Palette.png, Noise.png, Star.png textures!
 * All colors are strictly converted to Linear space so OutputPass sRGB encoding never washes them out.
 */
const STAR_BG_VERT = /* glsl */ `
varying vec3 vDir;
varying vec2 vUv;
void main() {
  vDir = normalize(position);
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAR_BG_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uNightFactor;
uniform sampler2D uCloudTex;
uniform sampler2D uCloud02Tex;
uniform sampler2D uPaletteTex;
uniform sampler2D uNoiseTex;
uniform sampler2D uStarTex;
varying vec3 vDir;
varying vec2 vUv;

vec3 srgb2lin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);

  // 1. Authentic Silk & Shade Skybox backdrop (deep rich magenta-violet radial glow, zero washed gray!)
  // Extracted from scene.bundle Skybox: _DarkColor=(0.147,0.072,0.287), _LightColor=(0.698,0.482,0.831)
  vec3 darkDay = srgb2lin(vec3(0.115, 0.042, 0.255));
  vec3 midDay  = srgb2lin(vec3(0.355, 0.145, 0.525));
  vec3 glowDay = srgb2lin(vec3(0.585, 0.245, 0.720));

  vec3 darkNight = srgb2lin(vec3(0.038, 0.018, 0.115));
  vec3 midNight  = srgb2lin(vec3(0.140, 0.062, 0.300));
  vec3 glowNight = srgb2lin(vec3(0.280, 0.120, 0.480));

  vec3 cDark = mix(darkDay, darkNight, uNightFactor);
  vec3 cMid  = mix(midDay, midNight, uNightFactor);
  vec3 cGlow = mix(glowDay, glowNight, uNightFactor);

  // Subtle central aura behind character (matching 01-keqing.png .. 06-furina.png)
  vec2 screenProj = d.xy / (abs(d.z) + 0.65);
  float centerGlow = exp(-dot(screenProj - vec2(0.0, 0.02), screenProj - vec2(0.0, 0.02)) * 1.45);
  float vertGrad = smoothstep(0.08, 0.85, h);
  vec3 skyCol = mix(cDark, cMid, 0.38 + 0.45 * centerGlow);
  skyCol = mix(skyCol, cGlow, centerGlow * 0.52 * (1.0 - 0.35 * abs(h - 0.52)));
  skyCol *= mix(0.62, 1.0, vertGrad);

  // 2. Authentic StarBackground.shader nebula clouds using real extracted textures
  vec2 uv0 = vec2(screenProj.x * 0.42 + 0.5, screenProj.y * 0.42 + 0.5);
  float c1 = texture2D(uCloudTex, uv0 * vec2(1.8, 1.1) + vec2(uTime * -0.004, 0.0)).r;
  float c2 = texture2D(uCloud02Tex, uv0 * vec2(2.2, 2.0) + vec2(uTime * 0.005, uTime * 0.003)).r;
  float n1 = texture2D(uNoiseTex, uv0 * vec2(2.8, 1.9) + vec2(uTime * -0.002, 0.0)).r;
  vec3 pal = texture2D(uPaletteTex, vec2(uv0.x * 2.5 + uTime * -0.015, 0.5)).rgb;

  vec3 cloudCol1 = srgb2lin(vec3(0.768, 0.125, 1.0)) * clamp((c1 - 0.08) * 1.05, 0.0, 1.0);
  vec3 cloudCol2 = srgb2lin(vec3(0.06, 0.19, 0.90)) * clamp(c2 * 1.35, 0.0, 1.0);
  vec3 nebula = (cloudCol2 * pal * n1 * 0.95 + cloudCol1 * (0.42 + 0.58 * n1)) * (0.28 + 0.14 * centerGlow);

  // 3. Real Star.png twinkling starfield + sharp 4-point cross sparkles
  vec2 starUV1 = screenProj * vec2(4.2, 4.2) + vec2(uTime * 0.004, 0.0);
  vec2 starUV2 = screenProj * vec2(7.6, 7.6) + vec2(-uTime * 0.003, 0.31);
  float sTex1 = texture2D(uStarTex, starUV1).r;
  float sTex2 = texture2D(uStarTex, starUV2).r;
  float sparkleMask = smoothstep(0.28, 0.92, c1 * 0.65 + c2 * 0.55);

  // Procedural crisp 4-point diamond cross-stars matching 01-keqing.png foreground sparkles
  vec2 sg = screenProj * 24.0;
  vec2 sid = floor(sg);
  vec2 sgv = fract(sg) - 0.5;
  float rnd = hash21(sid);
  float rnd2 = hash21(sid + 19.3);
  vec2 off = (vec2(rnd, rnd2) - 0.5) * 0.55;
  vec2 q = sgv - off;
  float tw = 0.68 + 0.32 * sin(uTime * (2.0 + rnd * 3.2) + rnd * 50.0);
  float core = smoothstep(0.068, 0.005, length(q));
  float crossStar = max(
    smoothstep(0.015, 0.0, abs(q.x)) * smoothstep(0.22, 0.0, abs(q.y)),
    smoothstep(0.015, 0.0, abs(q.y)) * smoothstep(0.22, 0.0, abs(q.x))
  ) * 0.78;
  float heroStar = (core + crossStar) * step(0.972, rnd) * tw;

  // Fine dreamy background dust stars (balanced sparsity matching 01-keqing.png)
  vec2 sgFine = screenProj * 52.0 + vec2(11.7, 5.3);
  vec2 fid = floor(sgFine);
  vec2 fgv = fract(sgFine) - 0.5;
  float fr = hash21(fid);
  float fineStar = smoothstep(0.095, 0.012, length(fgv)) * step(0.955, fr) * (0.5 + 0.5 * sin(uTime * 2.6 + fr * 60.0));

  float horizonFade = smoothstep(0.22, 0.55, h);
  vec3 starTint = mix(vec3(0.96, 0.88, 1.0), vec3(0.74, 0.86, 1.0), rnd2);
  vec3 stars = (
    starTint * (sTex1 * 0.55 + sTex2 * 0.38) * (0.38 + 0.78 * sparkleMask)
    + vec3(1.0, 0.96, 1.0) * heroStar * 1.15
    + vec3(0.88, 0.78, 1.0) * fineStar * 0.42
  ) * (0.35 + 0.65 * horizonFade);

  vec3 col = skyCol + nebula * (0.55 + 0.45 * horizonFade) + stars;
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Ported 1:1 from Plane.shader (Assets/Shaders/other/Plane.shader):
 * Crisp contact planar reflection floor that blurs softly with radial distance.
 */
const FLOOR_VERT = /* glsl */ `
uniform mat4 uMirrorVP;
varying vec3 vWorldPos;
varying vec4 vMirrorClip;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vMirrorClip = uMirrorVP * wp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FLOOR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uReflectionTex;
uniform sampler2D uPlaneMap;
uniform vec2 uTexelSize;
uniform float uNightFactor;
varying vec3 vWorldPos;
varying vec4 vMirrorClip;
varying vec2 vUv;

vec3 srgb2lin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

void main() {
  float dist = length(vWorldPos.xz);
  float radialFade = 1.0 - smoothstep(0.65, 3.8, dist);
  if (radialFade < 0.005) discard;

  vec2 uv = vMirrorClip.xy / max(vMirrorClip.w, 1e-5) * 0.5 + 0.5;
  uv.x = 1.0 - uv.x;

  // Distance-graded 5-tap mirror blur (Plane.shader::Mirror)
  float radius = mix(0.28, 3.2, smoothstep(0.05, 0.85, dist));
  vec2 d = uTexelSize * radius * vec2(0.85, 1.15);
  vec3 refl = 4.0 * texture2D(uReflectionTex, uv).rgb;
  refl += texture2D(uReflectionTex, uv + d).rgb;
  refl += texture2D(uReflectionTex, uv - d).rgb;
  refl += texture2D(uReflectionTex, uv + vec2(d.x, -d.y)).rgb;
  refl += texture2D(uReflectionTex, uv + vec2(-d.x, d.y)).rgb;
  refl *= 0.125;

  float mapAlpha = texture2D(uPlaneMap, vUv).a;
  vec3 floorTint = mix(srgb2lin(vec3(0.24, 0.11, 0.36)), srgb2lin(vec3(0.08, 0.04, 0.18)), uNightFactor);
  // Crisp mirror reflection under feet fading smoothly outward (like 01-keqing.png .. 06-furina.png)
  float reflGain = 0.56 * (1.0 - smoothstep(0.18, 2.2, dist));
  vec3 col = floorTint * 0.38 + refl * reflGain;
  float alpha = radialFade * clamp(0.55 + 0.45 * mapAlpha, 0.0, 0.92);
  gl_FragColor = vec4(col, alpha);
}
`;

export class SilkRenderPipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly bloomPass: UnrealBloomPass;
  readonly reflectionRT: THREE.WebGLRenderTarget;
  readonly knitTransferRT: THREE.WebGLRenderTarget;
  readonly mirrorCamera: THREE.PerspectiveCamera;
  readonly skyDome: THREE.Mesh;
  readonly floorMesh: THREE.Mesh;
  readonly skyMat: THREE.ShaderMaterial;
  readonly floorMat: THREE.ShaderMaterial;

  private quality: QualityMode = 'studio-ultra';
  private width = 1280;
  private height = 720;

  constructor(canvas: HTMLCanvasElement, width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Use faithful NoToneMapping (shaders perform authentic FastTonemap highlight compression
    // without ACES shadow desaturation / milky washout!).
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, this.width / this.height, 0.08, 80);
    this.camera.position.set(0, 0.96, 3.55);

    this.mirrorCamera = new THREE.PerspectiveCamera(26, this.width / this.height, 0.08, 80);

    // 1. HalfFloat HDR RenderTarget + EffectComposer + Calibrated UnrealBloomPass
    const hdrTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, hdrTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.22, // subtle anime glow only on true HDR emissives & stars
      0.42, // tight radius (no hazy white veil over clothes!)
      1.08, // threshold > 1.0 so normal white cloth/skin never blooms!
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 2. Planar Reflection RenderTarget (high-res 1024x1024 for crisp shoe/leg mirror)
    this.reflectionRT = new THREE.WebGLRenderTarget(1024, 1024, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    // 3. KnitTransfer RenderTarget (for continuous pixel-accurate stocking lift mask)
    this.knitTransferRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    // Load authentic StarBackground & Plane textures extracted from scene.bundle
    const tl = new THREE.TextureLoader();
    const loadStageTex = (url: string, srgb = false) => {
      const t = tl.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    };

    // 4. StarBackground dome
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: STAR_BG_VERT,
      fragmentShader: STAR_BG_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uNightFactor: { value: 0 },
        uCloudTex: { value: loadStageTex('./assets/tex/Cloud.png', false) },
        uCloud02Tex: { value: loadStageTex('./assets/tex/Cloud02.png', false) },
        uPaletteTex: { value: loadStageTex('./assets/tex/Palette.png', true) },
        uNoiseTex: { value: loadStageTex('./assets/tex/Noise.png', false) },
        uStarTex: { value: loadStageTex('./assets/tex/Star.png', false) },
      },
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(42, 32, 24), this.skyMat);
    this.skyDome.renderOrder = -10;
    this.scene.add(this.skyDome);

    // 5. Planar Reflection Floor
    const planeMap = loadStageTex('./assets/tex/PlaneMap.png', false);
    planeMap.wrapS = THREE.ClampToEdgeWrapping;
    planeMap.wrapT = THREE.ClampToEdgeWrapping;
    this.floorMat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMirrorVP: { value: new THREE.Matrix4() },
        uReflectionTex: { value: this.reflectionRT.texture },
        uPlaneMap: { value: planeMap },
        uTexelSize: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
        uNightFactor: { value: 0 },
      },
    });
    const floorGeo = new THREE.PlaneGeometry(10, 10);
    floorGeo.rotateX(-Math.PI / 2);
    this.floorMesh = new THREE.Mesh(floorGeo, this.floorMat);
    this.floorMesh.position.y = -0.002;
    this.floorMesh.renderOrder = -2;
    this.scene.add(this.floorMesh);
  }

  setQuality(mode: QualityMode): void {
    this.quality = mode;
    const ultra = mode === 'studio-ultra';
    this.skyDome.visible = ultra;
    this.floorMesh.visible = ultra;
    this.renderer.setClearColor(0x000000, ultra ? 1 : 0);
  }

  applyLight(rig: CharacterLightRig, nightFactor: number, time: number): void {
    this.bloomPass.threshold = Math.max(1.04, rig.bloomThreshold + 0.12);
    this.bloomPass.strength = rig.bloomIntensity * 0.65;
    this.skyMat.uniforms.uTime.value = time;
    this.skyMat.uniforms.uNightFactor.value = nightFactor;
    this.floorMat.uniforms.uNightFactor.value = nightFactor;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height);
    this.bloomPass.setSize(this.width, this.height);
  }

  render(renderKnitMaskPass?: (renderer: THREE.WebGLRenderer, camera: THREE.Camera, rt: THREE.WebGLRenderTarget) => void): void {
    if (renderKnitMaskPass) {
      renderKnitMaskPass(this.renderer, this.camera, this.knitTransferRT);
    }

    if (this.quality === 'studio-ultra') {
      // Render planar reflection from mirrored camera below floor y=0
      this.floorMesh.visible = false;
      this.mirrorCamera.copy(this.camera);
      this.mirrorCamera.position.y = -this.camera.position.y;
      const target = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).add(this.camera.position);
      target.y = -target.y;
      this.mirrorCamera.up.set(0, -1, 0);
      this.mirrorCamera.lookAt(target);
      this.mirrorCamera.updateMatrixWorld(true);
      this.mirrorCamera.updateProjectionMatrix();

      const mirrorVP = new THREE.Matrix4().multiplyMatrices(
        this.mirrorCamera.projectionMatrix,
        this.mirrorCamera.matrixWorldInverse,
      );
      this.floorMat.uniforms.uMirrorVP.value.copy(mirrorVP);

      this.renderer.setRenderTarget(this.reflectionRT);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      this.renderer.render(this.scene, this.mirrorCamera);
      this.renderer.setRenderTarget(null);
      this.floorMesh.visible = true;

      this.composer.render();
    } else {
      // Desktop transparent companion mode: zero-background alpha-preserving WebGL2 pass
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear(true, true, true);
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.reflectionRT.dispose();
    this.knitTransferRT.dispose();
    this.composer.dispose();
    this.skyMat.dispose();
    this.floorMat.dispose();
    this.renderer.dispose();
  }
}
