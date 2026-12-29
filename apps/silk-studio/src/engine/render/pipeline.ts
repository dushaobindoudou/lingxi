import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { CharacterLightRig, QualityMode } from '../types.ts';

/**
 * Ported from StarBackground.shader (Assets/Shaders/other/StarBackground.shader)
 * Multi-depth nebula + twinkling starfield dome with horizon fade.
 */
const STAR_BG_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAR_BG_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uNightFactor;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  vec2 sph = vec2(atan(d.x, d.z) / 6.2831853 + 0.5, d.y * 0.5 + 0.5);

  // Authentic Silk & Shade deep violet-indigo night/dusk nebula palette
  vec3 dayBot = vec3(0.11, 0.09, 0.22);
  vec3 dayTop = vec3(0.19, 0.14, 0.34);
  vec3 nightBot = vec3(0.045, 0.038, 0.11);
  vec3 nightTop = vec3(0.095, 0.072, 0.22);

  vec3 baseGrad = mix(mix(dayBot, nightBot, uNightFactor), mix(dayTop, nightTop, uNightFactor), smoothstep(0.15, 0.88, h));

  // Seamless 3D directional coordinates (zero atan seam at z=-1 behind character!)
  vec2 nebUv1 = vec2(d.x * 2.4 + d.z * 1.1, d.y * 2.6) + vec2(uTime * 0.015, -uTime * 0.006);
  vec2 nebUv2 = vec2(d.x * 4.2 - d.z * 2.3, d.y * 4.8) + vec2(-uTime * 0.02, uTime * 0.01);
  float c1 = fbm(nebUv1);
  float c2 = fbm(nebUv2);
  vec3 nebula1 = vec3(0.46, 0.16, 0.72) * smoothstep(0.36, 0.85, c1) * (0.28 + 0.14 * uNightFactor);
  vec3 nebula2 = vec3(0.08, 0.24, 0.78) * smoothstep(0.42, 0.88, c2) * (0.24 + 0.18 * uNightFactor);

  // Seamless starfield projection on upper/back hemisphere
  vec2 starPlane = d.xy / (abs(d.z) + 0.65);
  vec2 sg1 = starPlane * 48.0;
  vec2 id1 = floor(sg1);
  vec2 gv1 = fract(sg1) - 0.5;
  float r1 = hash21(id1);
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.8 + r1 * 3.5) + r1 * 40.0);
  float star1 = smoothstep(0.16, 0.01, length(gv1)) * step(0.955, r1) * twinkle;

  vec2 sg2 = starPlane * 88.0 + vec2(17.3, 9.1);
  vec2 id2 = floor(sg2);
  vec2 gv2 = fract(sg2) - 0.5;
  float r2 = hash21(id2);
  float star2 = smoothstep(0.14, 0.01, length(gv2)) * step(0.972, r2);

  float horizonFade = smoothstep(0.38, 0.62, h);
  vec3 stars = (vec3(0.94, 0.90, 1.0) * star1 * 1.35 + vec3(0.75, 0.84, 1.0) * star2 * 0.85) * horizonFade * (0.65 + 0.55 * uNightFactor);

  vec3 col = baseGrad + (nebula1 + nebula2) * horizonFade + stars;
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Ported from Plane.shader (Assets/Shaders/other/Plane.shader):
 * Roughness-graded planar reflection floor where contact near feet stays crisp
 * and blur/fade increases smoothly with radial travel distance.
 */
const FLOOR_VERT = /* glsl */ `
uniform mat4 uMirrorVP;
varying vec3 vWorldPos;
varying vec4 vMirrorClip;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vMirrorClip = uMirrorVP * wp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FLOOR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uReflectionTex;
uniform vec2 uTexelSize;
uniform float uNightFactor;
varying vec3 vWorldPos;
varying vec4 vMirrorClip;

void main() {
  float dist = length(vWorldPos.xz);
  float alpha = (1.0 - smoothstep(1.2, 4.4, dist)) * 0.88;
  if (alpha < 0.005) discard;

  vec2 uv = vMirrorClip.xy / max(vMirrorClip.w, 1e-5) * 0.5 + 0.5;
  uv.x = 1.0 - uv.x;

  // Distance-graded 5-tap blur (Plane.shader::Mirror)
  float radius = mix(0.35, 3.6, smoothstep(0.08, 1.15, dist));
  vec2 d = uTexelSize * radius * vec2(0.85, 1.15);
  vec3 refl = 4.0 * texture2D(uReflectionTex, uv).rgb;
  refl += texture2D(uReflectionTex, uv + d).rgb;
  refl += texture2D(uReflectionTex, uv - d).rgb;
  refl += texture2D(uReflectionTex, uv + vec2(d.x, -d.y)).rgb;
  refl += texture2D(uReflectionTex, uv + vec2(-d.x, d.y)).rgb;
  refl *= 0.125;

  // Subtle floor grid / radial stage sheen
  vec3 floorBase = mix(vec3(0.075, 0.062, 0.145), vec3(0.032, 0.026, 0.078), uNightFactor);
  float ring = smoothstep(0.014, 0.002, abs(dist - 0.88)) * 0.22;
  vec3 col = floorBase * 0.65 + refl * (0.46 * (1.0 - smoothstep(0.35, 2.8, dist))) + vec3(0.42, 0.35, 0.72) * ring;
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, this.width / this.height, 0.08, 80);
    this.camera.position.set(0, 0.96, 3.55);

    this.mirrorCamera = new THREE.PerspectiveCamera(26, this.width / this.height, 0.08, 80);

    // 1. HalfFloat HDR RenderTarget + EffectComposer + Authentic UnrealBloomPass
    const hdrTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, hdrTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.34, // strength
      0.55, // radius
      0.94, // threshold
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 2. Planar Reflection RenderTarget (for crisp real-time floor mirror during idle & dance)
    this.reflectionRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    // 3. KnitTransfer RenderTarget (for continuous pixel-accurate stocking lift mask)
    this.knitTransferRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    // 4. StarBackground dome
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: STAR_BG_VERT,
      fragmentShader: STAR_BG_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uNightFactor: { value: 0 },
      },
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(42, 32, 24), this.skyMat);
    this.skyDome.renderOrder = -10;
    this.scene.add(this.skyDome);

    // 5. Planar Reflection Floor
    this.floorMat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMirrorVP: { value: new THREE.Matrix4() },
        uReflectionTex: { value: this.reflectionRT.texture },
        uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
        uNightFactor: { value: 0 },
      },
    });
    const floorGeo = new THREE.PlaneGeometry(12, 12);
    floorGeo.rotateX(-Math.PI / 2);
    this.floorMesh = new THREE.Mesh(floorGeo, this.floorMat);
    this.floorMesh.position.y = -0.005;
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
    this.bloomPass.threshold = rig.bloomThreshold;
    this.bloomPass.strength = rig.bloomIntensity;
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

  /**
   * Execute full multi-pass render:
   *   Pass 1: KnitTransfer mask (when 120Hz stocking patch is active)
   *   Pass 2: PlanarReflection mirror camera (Studio Ultra mode)
   *   Pass 3: HDR Scene -> UnrealBloom -> Tonemap/sRGB (or transparent direct pass in Desktop mode)
   */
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

      this.floorMat.uniforms.uMirrorVP.value.multiplyMatrices(
        this.mirrorCamera.projectionMatrix,
        this.mirrorCamera.matrixWorldInverse,
      );

      this.renderer.setRenderTarget(this.reflectionRT);
      this.renderer.clear();
      this.renderer.render(this.scene, this.mirrorCamera);
      this.renderer.setRenderTarget(null);
      this.floorMesh.visible = true;

      // Full HDR EffectComposer with authentic UnrealBloomPass
      this.composer.render();
    } else {
      // Transparent Desktop Companion mode: preserve alpha = 0 around silhouette cleanly
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.composer.dispose();
    this.reflectionRT.dispose();
    this.knitTransferRT.dispose();
    this.skyMat.dispose();
    this.floorMat.dispose();
    this.renderer.dispose();
  }
}
