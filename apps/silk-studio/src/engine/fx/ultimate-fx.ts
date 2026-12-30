import * as THREE from 'three';

/**
 * 4 Cinema-Grade 3D WebGL2 HDR Ultimate Skill VFX ("游戏大招级特效", aligned with Lingxi Desktop Cat Performances):
 * Follows the exact anime/game staging grammar from apps/lingxi/src/fx/performances.ts:
 *   Anticipation (蓄力) -> Camera Dolly & Shake -> Impact Flash -> Crisp HDR 3D Shaders & GPU Particles -> Follow-Through
 *
 * Calibrated strictly so HDR Bloom enhances edges/sparks WITHOUT washing out the character's face or outfit!
 */

export type UltimateFxId = 'electro-slash' | 'crimson-eclipse' | 'hydro-carnival' | 'sakura-foxfire';

export interface UltimateMeta {
  id: UltimateFxId;
  label: string;
  subtitle: string;
  duration: number;
  catParallel: string;
  accent: string;
}

export const ULTIMATE_LIST: readonly UltimateMeta[] = [
  {
    id: 'electro-slash',
    label: '⚡ 雷楔星斩',
    subtitle: '天街巡游 · 八卦星阵 + 14道空间紫电剑网',
    duration: 3.6,
    catParallel: 'angry-claw',
    accent: '#c084ff',
  },
  {
    id: 'crimson-eclipse',
    label: '🩸 虚无红月',
    subtitle: '残梦尽染 · 猩红黑洞日蚀 + 居合刀光 + 彼岸花雨',
    duration: 4.0,
    catParallel: 'climax-cutin',
    accent: '#ff4868',
  },
  {
    id: 'hydro-carnival',
    label: '🌊 圣泉星澜',
    subtitle: '万水狂欢 · 流体水波法阵 + 晶莹气泡与鎏金星幕',
    duration: 3.8,
    catParallel: 'kiss-rush',
    accent: '#4cd6ff',
  },
  {
    id: 'sakura-foxfire',
    label: '🌸 狐火结界',
    subtitle: '绯樱神乐 · 5团螺旋狐火 + 神社金阵 + 樱花风暴',
    duration: 3.8,
    catParallel: 'zoomies',
    accent: '#ff8cc6',
  },
] as const;

export interface UltimateCameraOffset {
  shakeX: number;
  shakeY: number;
  dollyDelta: number;
  yawOffset: number;
  flashAlpha: number;
  flashColor: string;
  bloomBoost: number;
}

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SIGIL_FRAG = /* glsl */ `
precision highp float;
uniform int uMode; // 0=electro, 1=eclipse, 2=hydro, 3=sakura
uniform float uTime;
uniform float uFade;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  float line = 0.0;
  if (uMode == 0) {
    // Crisp laser-etched 8-point Electro Star Sigil + Outer Rune Ring
    float ring1 = smoothstep(0.022, 0.0, abs(r - 0.90));
    float ring2 = smoothstep(0.018, 0.0, abs(r - 0.64));
    float ring3 = smoothstep(0.016, 0.0, abs(r - 0.34));
    float star = smoothstep(0.024, 0.0, abs(r - (0.58 + 0.24 * cos(a * 8.0 + uTime * 3.0))));
    float runes = step(0.50, sin(a * 24.0 - uTime * 4.2)) * smoothstep(0.055, 0.0, abs(r - 0.77));
    float spokes = smoothstep(0.028, 0.0, abs(sin(a * 4.0 + uTime * 1.4))) * smoothstep(0.90, 0.32, r) * 0.45;
    line = clamp(ring1 * 1.1 + ring2 * 0.9 + ring3 * 0.95 + star * 1.15 + runes * 0.75 + spokes, 0.0, 1.45);
  } else if (uMode == 1) {
    // Crimson Void Shockwave Rings + Ink Ripple
    float wave1 = smoothstep(0.032, 0.0, abs(r - fract(uTime * 0.75)));
    float wave2 = smoothstep(0.028, 0.0, abs(r - fract(uTime * 0.75 + 0.5)));
    float rim = smoothstep(0.028, 0.0, abs(r - 0.88 + 0.028 * sin(a * 12.0 + uTime * 5.5)));
    float core = smoothstep(0.45, 0.0, r) * 0.30;
    line = clamp((wave1 + wave2) * 0.95 + rim * 1.2 + core, 0.0, 1.35);
  } else if (uMode == 2) {
    // Hydro Carnival Concentric Fluid Ripples + Star Caustics
    float r1 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65)));
    float r2 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65 + 0.33)));
    float r3 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65 + 0.66)));
    float caustic = pow(0.5 + 0.5 * sin(r * 22.0 - uTime * 6.5 + sin(a * 6.0) * 1.8), 5.0) * smoothstep(0.95, 0.25, r) * 0.55;
    float crest = smoothstep(0.020, 0.0, abs(r - (0.80 + 0.06 * sin(a * 10.0 - uTime * 2.8))));
    line = clamp((r1 + r2 + r3) * 0.85 + caustic + crest * 1.1, 0.0, 1.35);
  } else {
    // Sakura Shrine 5-Petal Blossom Sigil
    float petal = 0.54 + 0.25 * cos(a * 5.0 - uTime * 1.8);
    float flower = smoothstep(0.026, 0.0, abs(r - petal));
    float inner = smoothstep(0.022, 0.0, abs(r - (0.30 + 0.07 * cos(a * 5.0 + uTime * 2.6))));
    float outer = smoothstep(0.020, 0.0, abs(r - 0.91));
    float glow = smoothstep(petal, 0.0, r) * 0.22;
    line = clamp(flower * 1.15 + inner * 0.95 + outer * 1.0 + glow, 0.0, 1.35);
  }

  float edgeFade = smoothstep(1.0, 0.80, r);
  float alpha = clamp(line * edgeFade * uFade, 0.0, 0.92);
  if (alpha < 0.01) discard;
  vec3 col = mix(uColorA, uColorB, clamp(r * 0.78 + 0.22 * sin(a * 4.0 + uTime * 2.5), 0.0, 1.0)) * (0.78 + 0.42 * line);
  gl_FragColor = vec4(col, alpha);
}
`;

/** Razor-sharp tapered blade slash shader (tapered needle tips + bright white-hot core + rich elemental edge!) */
const SLASH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uEdgeColor;
uniform vec3 uCoreColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  if (uAlpha <= 0.01) discard;
  float along = 1.0 - abs(vUv.x * 2.0 - 1.0); // 0 at ends, 1 at center
  float taper = smoothstep(0.0, 0.55, along);
  float across = abs(vUv.y * 2.0 - 1.0) / max(0.06, taper);
  if (across > 1.0) discard;
  float glow = exp(-across * across * 3.2) * taper;
  float core = exp(-across * across * 24.0) * smoothstep(0.15, 0.75, along);
  vec3 col = uEdgeColor * glow * 1.05 + uCoreColor * core * 1.15;
  float a = clamp((glow * 0.85 + core * 0.5) * uAlpha, 0.0, 0.95);
  gl_FragColor = vec4(col, a);
}
`;

/** True pitch-black abyss eclipse core + burning crimson corona (rendered with NormalBlending behind actor!) */
const ECLIPSE_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uFade;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float n = sin(a * 9.0 + uTime * 5.0) * 0.032 + cos(a * 17.0 - uTime * 7.5) * 0.018;
  float coreMask = smoothstep(0.47, 0.43, r);
  float corona = exp(-pow((r - (0.47 + n)) / 0.065, 2.0)) * 1.35;
  float halo = smoothstep(0.98, 0.47, r) * 0.42 * (0.72 + 0.28 * sin(a * 6.0 - uTime * 3.0));
  vec3 ringCol = mix(vec3(1.15, 0.05, 0.14), vec3(1.55, 0.36, 0.16), smoothstep(0.56, 0.45, r));
  vec3 col = mix(ringCol * (corona + halo), vec3(0.03, 0.005, 0.025), coreMask);
  float alpha = clamp((coreMask * 0.92 + corona * 0.88 + halo * 0.55) * uFade, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

const PARTICLE_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (280.0 / max(-mv.z, 0.45)), 2.5, 26.0);
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
uniform int uShape; // 0=star spark, 1=petal/leaf, 2=bubble, 3=sakura/orb
varying vec3 vColor;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.01) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float mask = 0.0;
  if (uShape == 0) {
    float star = min(abs(p.x), abs(p.y)) * 4.2 + max(abs(p.x), abs(p.y));
    mask = smoothstep(1.0, 0.12, star) + smoothstep(0.35, 0.0, r) * 0.55;
  } else if (uShape == 1) {
    vec2 q = vec2(p.x * 1.55, p.y);
    mask = smoothstep(0.92, 0.28, length(q));
  } else if (uShape == 2) {
    float rim = smoothstep(0.96, 0.78, r) * smoothstep(0.52, 0.80, r);
    float spec = smoothstep(0.28, 0.04, length(p - vec2(-0.34, -0.34)));
    mask = rim * 0.85 + spec * 0.95 + smoothstep(0.92, 0.0, r) * 0.12;
  } else {
    float ang = atan(p.y, p.x);
    float pet = 0.74 + 0.24 * cos(ang * 5.0);
    mask = smoothstep(pet, 0.15, r);
  }
  if (mask < 0.02) discard;
  gl_FragColor = vec4(vColor * (0.88 + 0.35 * mask), clamp(mask * vAlpha, 0.0, 0.92));
}
`;

const MAX_PARTICLES = 280;
const SLASH_COUNT = 14;

interface FxParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  size: number;
  age: number;
  life: number;
  swirl: number;
  gravity: number;
}

export class UltimateVfxSystem {
  readonly group = new THREE.Group();
  private activeId: UltimateFxId | null = null;
  private elapsed = 0;
  private duration = 3.6;

  // 1. Ground HDR Magic Sigil Disc
  private readonly sigilMesh: THREE.Mesh;
  private readonly sigilMat: THREE.ShaderMaterial;

  // 2. Low Waist-Height Orbiting Energy Halo Ring (never covers face!)
  private readonly haloMesh: THREE.Mesh;
  private readonly haloMat: THREE.MeshBasicMaterial;

  // 3. Crimson Eclipse Moon Billboard behind character
  private readonly eclipseMesh: THREE.Mesh;
  private readonly eclipseMat: THREE.ShaderMaterial;

  // 4. 14x Razor-Sharp Tapered Spatial Sword Slash Planes
  private readonly slashGroup = new THREE.Group();
  private readonly slashMeshes: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; delay: number; dur: number; baseScaleX: number }[] = [];

  // 5. 5x Orbiting 3D Foxfire / Hydro Light Orbs
  private readonly orbGroup = new THREE.Group();
  private readonly orbMeshes: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }[] = [];

  // 6. 280 GPU Crisp Particles
  private readonly partGeo: THREE.BufferGeometry;
  private readonly partMat: THREE.ShaderMaterial;
  private readonly partPoints: THREE.Points;
  private readonly particles: FxParticle[] = [];

  constructor(scene: THREE.Scene) {
    this.group.name = 'UltimateVfxHDR';
    this.group.visible = false;

    this.sigilMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: SIGIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uMode: { value: 0 },
        uTime: { value: 0 },
        uFade: { value: 0 },
        uColorA: { value: new THREE.Color(0.62, 0.24, 1.15) },
        uColorB: { value: new THREE.Color(1.05, 0.78, 0.32) },
      },
    });
    const sigilGeo = new THREE.PlaneGeometry(3.1, 3.1);
    sigilGeo.rotateX(-Math.PI / 2);
    this.sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.sigilMesh.position.y = 0.015;
    this.sigilMesh.renderOrder = 6;
    this.group.add(this.sigilMesh);

    // Subtle low swirling energy torus ring around legs/waist (keeps face & upper outfit crystal clear!)
    const haloGeo = new THREE.TorusGeometry(0.76, 0.016, 12, 64);
    haloGeo.rotateX(Math.PI / 2);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.85, 0.45, 1.25),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.y = 0.32;
    this.haloMesh.renderOrder = 7;
    this.group.add(this.haloMesh);

    // Crimson Eclipse moon behind character (NormalBlending -> true pitch-black abyss core!)
    this.eclipseMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: ECLIPSE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uFade: { value: 0 },
      },
    });
    this.eclipseMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 2.35), this.eclipseMat);
    this.eclipseMesh.position.set(0, 1.18, -0.92);
    this.eclipseMesh.visible = false;
    this.eclipseMesh.renderOrder = 3;
    this.group.add(this.eclipseMesh);

    // 14 razor-sharp custom GLSL tapered slash ribbons
    const slashGeo = new THREE.PlaneGeometry(2.3, 0.095);
    for (let i = 0; i < SLASH_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: SLASH_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uEdgeColor: { value: new THREE.Color(0.75, 0.25, 1.35) },
          uCoreColor: { value: new THREE.Color(1.25, 1.10, 1.40) },
          uAlpha: { value: 0 },
        },
      });
      const m = new THREE.Mesh(slashGeo, mat);
      m.visible = false;
      m.renderOrder = 15;
      this.slashGroup.add(m);
      this.slashMeshes.push({ mesh: m, mat, delay: 0.35 + i * 0.085, dur: 0.48, baseScaleX: 1.0 });
    }
    this.group.add(this.slashGroup);

    // 5 orbiting 3D foxfire / hydro spirit orbs
    const orbGeo = new THREE.SphereGeometry(0.056, 16, 16);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(1.25, 0.42, 0.82),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const m = new THREE.Mesh(orbGeo, mat);
      m.visible = false;
      m.renderOrder = 12;
      this.orbGroup.add(m);
      this.orbMeshes.push({ mesh: m, mat, phase: (i / 5) * Math.PI * 2, baseY: 0.58 + i * 0.22 });
    }
    this.group.add(this.orbGroup);

    // 280 GPU Particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(1, 1, 1),
        size: 0.07,
        age: 10,
        life: 1,
        swirl: 0,
        gravity: 0,
      });
    }
    this.partGeo = new THREE.BufferGeometry();
    this.partGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.partGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.partGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.partGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.partMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uShape: { value: 0 } },
    });
    this.partPoints = new THREE.Points(this.partGeo, this.partMat);
    this.partPoints.frustumCulled = false;
    this.partPoints.renderOrder = 16;
    this.group.add(this.partPoints);

    scene.add(this.group);
  }

  get active(): UltimateFxId | null {
    return this.activeId;
  }

  get progress(): number {
    return this.activeId ? Math.min(1, this.elapsed / this.duration) : 0;
  }

  trigger(id: UltimateFxId): void {
    const meta = ULTIMATE_LIST.find((u) => u.id === id) ?? ULTIMATE_LIST[0];
    this.activeId = meta.id;
    this.elapsed = 0;
    this.duration = meta.duration;
    this.group.visible = true;

    this.eclipseMesh.visible = id === 'crimson-eclipse';
    for (const s of this.slashMeshes) s.mesh.visible = false;
    for (const o of this.orbMeshes) o.mesh.visible = false;

    if (id === 'electro-slash') {
      this.sigilMat.uniforms.uMode.value = 0;
      this.sigilMat.uniforms.uColorA.value.setRGB(0.62, 0.20, 1.18);
      this.sigilMat.uniforms.uColorB.value.setRGB(1.12, 0.82, 0.34);
      this.haloMat.color.setRGB(0.78, 0.32, 1.25);
      this.partMat.uniforms.uShape.value = 0;
      this.configureSlashes(new THREE.Color(0.78, 0.22, 1.38), new THREE.Color(1.32, 1.12, 1.45), false);
      this.seedParticles('electro');
    } else if (id === 'crimson-eclipse') {
      this.sigilMat.uniforms.uMode.value = 1;
      this.sigilMat.uniforms.uColorA.value.setRGB(1.22, 0.08, 0.16);
      this.sigilMat.uniforms.uColorB.value.setRGB(1.35, 0.34, 0.12);
      this.haloMat.color.setRGB(1.15, 0.10, 0.18);
      this.partMat.uniforms.uShape.value = 1;
      this.configureSlashes(new THREE.Color(1.38, 0.08, 0.16), new THREE.Color(1.45, 0.72, 0.58), true);
      this.seedParticles('crimson');
    } else if (id === 'hydro-carnival') {
      this.sigilMat.uniforms.uMode.value = 2;
      this.sigilMat.uniforms.uColorA.value.setRGB(0.14, 0.68, 1.22);
      this.sigilMat.uniforms.uColorB.value.setRGB(1.12, 0.96, 0.38);
      this.haloMat.color.setRGB(0.24, 0.78, 1.28);
      this.partMat.uniforms.uShape.value = 2;
      for (const o of this.orbMeshes) {
        o.mat.color.setRGB(0.32, 0.92, 1.32);
        o.mesh.visible = true;
      }
      this.seedParticles('hydro');
    } else {
      this.sigilMat.uniforms.uMode.value = 3;
      this.sigilMat.uniforms.uColorA.value.setRGB(1.18, 0.34, 0.72);
      this.sigilMat.uniforms.uColorB.value.setRGB(1.22, 0.92, 0.42);
      this.haloMat.color.setRGB(1.18, 0.42, 0.78);
      this.partMat.uniforms.uShape.value = 3;
      for (const o of this.orbMeshes) {
        o.mat.color.setRGB(1.32, 0.48, 0.88);
        o.mesh.visible = true;
      }
      this.seedParticles('sakura');
    }
  }

  stop(): void {
    this.activeId = null;
    this.group.visible = false;
  }

  private configureSlashes(edgeCol: THREE.Color, coreCol: THREE.Color, wideHorizontal: boolean): void {
    for (let i = 0; i < this.slashMeshes.length; i++) {
      const s = this.slashMeshes[i];
      s.mat.uniforms.uEdgeColor.value.copy(edgeCol);
      s.mat.uniforms.uCoreColor.value.copy(coreCol);
      if (wideHorizontal) {
        // Place slashes framing the character (avoid covering face at y~1.45!)
        const isMain = i === 0;
        const yPos = isMain ? 0.88 : i % 2 === 0 ? 0.38 + (i * 0.08) % 0.65 : 1.05 + (i * 0.09) % 0.55;
        s.mesh.position.set(
          (i % 2 === 0 ? -1 : 1) * (isMain ? 0 : 0.28 + (i % 3) * 0.14),
          yPos,
          isMain ? 0.25 : -0.25 + (i % 4) * 0.12,
        );
        s.mesh.rotation.set(0, (Math.random() - 0.5) * 0.35, isMain ? -0.14 : (Math.random() - 0.5) * 0.95);
        s.baseScaleX = isMain ? 1.55 : 0.95;
        s.mesh.scale.set(s.baseScaleX, isMain ? 1.35 : 0.75, 1);
        s.delay = isMain ? 0.52 : 0.58 + i * 0.085;
        s.dur = isMain ? 0.85 : 0.52;
      } else {
        // Keqing omnidirectional Starward Sword 14-slash spatial cage around outer ring (r=0.45..0.95 -> face stays crystal clear!)
        const ang = (i / this.slashMeshes.length) * Math.PI * 2;
        const rad = 0.48 + (i % 3) * 0.20;
        s.mesh.position.set(Math.cos(ang) * rad, 0.38 + ((i * 0.19) % 1.38), Math.sin(ang) * rad);
        s.mesh.rotation.set((Math.random() - 0.5) * 0.9, ang * 0.5, (Math.random() - 0.5) * Math.PI);
        s.baseScaleX = 0.85 + (i % 3) * 0.22;
        s.mesh.scale.set(s.baseScaleX, 0.72 + (i % 2) * 0.28, 1);
        s.delay = 0.32 + i * 0.075;
        s.dur = 0.55;
      }
      s.mesh.visible = true;
    }
  }

  private seedParticles(mode: 'electro' | 'crimson' | 'hydro' | 'sakura'): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      const ang = Math.random() * Math.PI * 2;
      // Keep outer ring radius >= 0.34 so particles frame the character cinematically without blocking the face!
      const rad = 0.34 + Math.random() * 1.15;
      p.age = -Math.random() * 0.75;
      p.life = 1.6 + Math.random() * 1.8;

      if (mode === 'electro') {
        p.pos.set(Math.cos(ang) * rad, 0.05 + Math.random() * 1.65, Math.sin(ang) * rad);
        p.vel.set(Math.cos(ang) * (0.45 + Math.random() * 0.95), 0.55 + Math.random() * 1.15, Math.sin(ang) * (0.45 + Math.random() * 0.95));
        p.color.setRGB(0.68 + Math.random() * 0.42, 0.25 + Math.random() * 0.28, 1.22);
        if (i % 5 === 0) p.color.setRGB(1.25, 0.92, 0.34);
        p.size = 0.055 + Math.random() * 0.075;
        p.swirl = 2.2;
        p.gravity = -0.45;
      } else if (mode === 'crimson') {
        p.pos.set(Math.cos(ang) * (rad + 0.15), 1.85 + Math.random() * 0.85, Math.sin(ang) * (rad + 0.15));
        p.vel.set(-0.35 + (Math.random() - 0.5) * 0.45, -0.52 - Math.random() * 0.48, (Math.random() - 0.5) * 0.45);
        p.color.setRGB(1.28, 0.10 + Math.random() * 0.14, 0.18 + Math.random() * 0.12);
        p.size = 0.065 + Math.random() * 0.07;
        p.swirl = 1.5;
        p.gravity = -0.22;
      } else if (mode === 'hydro') {
        p.pos.set(Math.cos(ang) * rad, 0.04 + Math.random() * 0.45, Math.sin(ang) * rad);
        p.vel.set(Math.cos(ang) * 0.22, 0.65 + Math.random() * 1.1, Math.sin(ang) * 0.22);
        p.color.setRGB(0.24 + Math.random() * 0.32, 0.82 + Math.random() * 0.32, 1.28);
        if (i % 6 === 0) p.color.setRGB(1.25, 1.05, 0.42);
        p.size = 0.06 + Math.random() * 0.095;
        p.swirl = 1.05;
        p.gravity = 0.15;
      } else {
        p.pos.set(Math.cos(ang) * (0.42 + Math.random() * 1.0), 0.15 + Math.random() * 1.8, Math.sin(ang) * (0.42 + Math.random() * 1.0));
        p.vel.set(Math.cos(ang) * 0.18, 0.38 + Math.random() * 0.72, Math.sin(ang) * 0.18);
        p.color.setRGB(1.26, 0.48 + Math.random() * 0.38, 0.84 + Math.random() * 0.32);
        if (i % 7 === 0) p.color.setRGB(1.28, 0.92, 0.38);
        p.size = 0.065 + Math.random() * 0.08;
        p.swirl = 2.6;
        p.gravity = -0.14;
      }
    }
  }

  tick(dt: number): UltimateCameraOffset {
    const neutral: UltimateCameraOffset = {
      shakeX: 0,
      shakeY: 0,
      dollyDelta: 0,
      yawOffset: 0,
      flashAlpha: 0,
      flashColor: '#ffffff',
      bloomBoost: 0,
    };
    if (!this.activeId) return neutral;

    const h = Math.min(0.05, dt);
    this.elapsed += h;
    if (this.elapsed >= this.duration) {
      this.stop();
      return neutral;
    }

    const t = this.elapsed;
    const p = t / this.duration;
    const fadeIn = THREE.MathUtils.smoothstep(t, 0.0, 0.26);
    const fadeOut = 1 - THREE.MathUtils.smoothstep(t, this.duration - 0.72, this.duration);
    const fade = fadeIn * fadeOut;

    this.sigilMat.uniforms.uTime.value = t;
    this.sigilMat.uniforms.uFade.value = fade;
    const sigilScale = 0.58 + 0.52 * THREE.MathUtils.smoothstep(t, 0.0, 0.45);
    this.sigilMesh.scale.set(sigilScale, 1, sigilScale);
    this.sigilMesh.rotation.y = t * (this.activeId === 'electro-slash' ? 1.1 : 0.55);

    // Swirling low waist/knee energy ring
    const burst = THREE.MathUtils.smoothstep(t, 0.18, 0.45) * (1 - THREE.MathUtils.smoothstep(t, 1.4, 2.6));
    this.haloMat.opacity = burst * 0.65 * fadeOut;
    this.haloMesh.position.y = 0.22 + 0.45 * Math.sin(t * 1.4);
    const hScale = 0.78 + 0.35 * Math.sin(t * 2.2);
    this.haloMesh.scale.set(hScale, 1, hScale);
    this.haloMesh.rotation.y = -t * 2.4;
    this.haloMesh.rotation.z = 0.14 * Math.sin(t * 1.8);

    if (this.eclipseMesh.visible) {
      this.eclipseMat.uniforms.uTime.value = t;
      this.eclipseMat.uniforms.uFade.value = fade;
      const eRise = THREE.MathUtils.smoothstep(t, 0.05, 0.75);
      this.eclipseMesh.position.y = 0.88 + 0.46 * eRise;
      const es = 0.76 + 0.32 * eRise;
      this.eclipseMesh.scale.set(es, es, 1);
    }

    for (const s of this.slashMeshes) {
      if (!s.mesh.visible) continue;
      const localT = t - s.delay;
      if (localT < 0 || localT > s.dur) {
        s.mat.uniforms.uAlpha.value = 0;
      } else {
        const sf = localT / s.dur;
        s.mat.uniforms.uAlpha.value = Math.sin(sf * Math.PI) * 0.94;
        const stretch = 0.4 + 0.95 * Math.min(1, sf * 3.2);
        s.mesh.scale.x = stretch * s.baseScaleX;
      }
    }

    for (let i = 0; i < this.orbMeshes.length; i++) {
      const o = this.orbMeshes[i];
      if (!o.mesh.visible) continue;
      const ang = o.phase + t * 2.65;
      const rad = 0.74 + 0.18 * Math.sin(t * 2.2 + i);
      o.mesh.position.set(
        Math.cos(ang) * rad,
        o.baseY + 0.22 * Math.sin(t * 3.1 + o.phase),
        Math.sin(ang) * rad,
      );
      const pulseS = 0.85 + 0.25 * Math.sin(t * 8.0 + i);
      o.mesh.scale.setScalar(pulseS * fade);
      o.mat.opacity = 0.86 * fade;
    }

    const posArr = (this.partGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const colArr = (this.partGeo.attributes.aColor as THREE.BufferAttribute).array as Float32Array;
    const sizeArr = (this.partGeo.attributes.aSize as THREE.BufferAttribute).array as Float32Array;
    const alphaArr = (this.partGeo.attributes.aAlpha as THREE.BufferAttribute).array as Float32Array;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const pt = this.particles[i];
      pt.age += h;
      if (pt.age < 0 || pt.age >= pt.life) {
        alphaArr[i] = 0;
        continue;
      }
      const sw = pt.swirl * h;
      const nx = pt.pos.x * Math.cos(sw) - pt.pos.z * Math.sin(sw);
      const nz = pt.pos.x * Math.sin(sw) + pt.pos.z * Math.cos(sw);
      pt.pos.x = nx + pt.vel.x * h;
      pt.pos.y += pt.vel.y * h;
      pt.pos.z = nz + pt.vel.z * h;
      pt.vel.y += pt.gravity * h;
      pt.vel.multiplyScalar(Math.exp(-0.65 * h));

      const lf = pt.age / pt.life;
      posArr[i * 3] = pt.pos.x;
      posArr[i * 3 + 1] = Math.max(0.02, pt.pos.y);
      posArr[i * 3 + 2] = pt.pos.z;
      colArr[i * 3] = pt.color.r;
      colArr[i * 3 + 1] = pt.color.g;
      colArr[i * 3 + 2] = pt.color.b;
      sizeArr[i] = pt.size * (1.12 - 0.42 * lf);
      alphaArr[i] = Math.sin(lf * Math.PI) * fade * 0.88;
    }
    this.partGeo.attributes.position.needsUpdate = true;
    this.partGeo.attributes.aColor.needsUpdate = true;
    this.partGeo.attributes.aSize.needsUpdate = true;
    this.partGeo.attributes.aAlpha.needsUpdate = true;

    const impact = THREE.MathUtils.smoothstep(t, 0.36, 0.46) * (1 - THREE.MathUtils.smoothstep(t, 0.56, 1.1));
    const flash = THREE.MathUtils.smoothstep(t, 0.38, 0.42) * (1 - THREE.MathUtils.smoothstep(t, 0.43, 0.54));
    const shakeAmp = (this.activeId === 'electro-slash' || this.activeId === 'crimson-eclipse' ? 0.036 : 0.014) * impact;

    return {
      shakeX: (Math.sin(t * 78) + Math.cos(t * 113)) * 0.5 * shakeAmp,
      shakeY: (Math.cos(t * 89) + Math.sin(t * 64)) * 0.5 * shakeAmp,
      dollyDelta: -0.32 * Math.sin(Math.min(1, p * 1.15) * Math.PI),
      yawOffset: 0.22 * Math.sin(p * Math.PI * 2) * fade,
      flashAlpha: flash * 0.14,
      flashColor:
        this.activeId === 'crimson-eclipse'
          ? '#ff2a48'
          : this.activeId === 'hydro-carnival'
            ? '#6ce6ff'
            : this.activeId === 'sakura-foxfire'
              ? '#ff9bd2'
              : '#c292ff',
      bloomBoost: 0.14 * fade + 0.06 * burst,
    };
  }

  dispose(): void {
    this.sigilMesh.geometry.dispose();
    this.sigilMat.dispose();
    this.haloMesh.geometry.dispose();
    this.haloMat.dispose();
    this.eclipseMesh.geometry.dispose();
    this.eclipseMat.dispose();
    this.partGeo.dispose();
    this.partMat.dispose();
    for (const s of this.slashMeshes) s.mat.dispose();
    for (const o of this.orbMeshes) o.mat.dispose();
    this.group.removeFromParent();
  }
}
