// 4 Cinema-Grade 3D WebGL2 Ultimate Skill VFX for Lingxi Humanoid Companions
// Aligned with Lingxi desktop cat performances (angry-claw / climax-cutin / kiss-rush / zoomies):
//   - ult-electro : 雷楔星斩 (8-point Electro Star Sigil + 14 spatial violet sword slashes + star sparks)
//   - ult-eclipse : 虚无红月 (Abyssal Crimson Eclipse moon + iaido crimson slash + spider-lily petals)
//   - ult-hydro   : 圣泉星澜 (Concentric fluid water-wave sigil + luminous bubbles & golden starlight)
//   - ult-sakura  : 狐火结界 (5-petal shrine sigil + 5 spiralling foxfire orbs + sakura petal storm)
import * as THREE from 'three';

export type HumanUltimateId = 'ult-electro' | 'ult-eclipse' | 'ult-hydro' | 'ult-sakura';

export interface HumanUltimateSpec {
  id: HumanUltimateId;
  label: string;
  durationMs: number;
  accent: string;
  expression: '专注' | '开心' | '温柔';
}

export const HUMAN_ULTIMATES: readonly HumanUltimateSpec[] = [
  { id: 'ult-electro', label: '⚡ 雷楔星斩', durationMs: 3600, accent: '#c084ff', expression: '专注' },
  { id: 'ult-eclipse', label: '🩸 虚无红月', durationMs: 4000, accent: '#ff4868', expression: '专注' },
  { id: 'ult-hydro', label: '🌊 圣泉星澜', durationMs: 3800, accent: '#4cd6ff', expression: '开心' },
  { id: 'ult-sakura', label: '🌸 狐火结界', durationMs: 3800, accent: '#ff8cc6', expression: '温柔' },
] as const;

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SIGIL_FRAG = /* glsl */ `
precision highp float;
uniform int uMode;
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
    float ring1 = smoothstep(0.024, 0.0, abs(r - 0.90));
    float ring2 = smoothstep(0.020, 0.0, abs(r - 0.64));
    float ring3 = smoothstep(0.018, 0.0, abs(r - 0.34));
    float star = smoothstep(0.026, 0.0, abs(r - (0.58 + 0.24 * cos(a * 8.0 + uTime * 3.0))));
    float runes = step(0.50, sin(a * 24.0 - uTime * 4.2)) * smoothstep(0.055, 0.0, abs(r - 0.77));
    float spokes = smoothstep(0.028, 0.0, abs(sin(a * 4.0 + uTime * 1.4))) * smoothstep(0.90, 0.32, r) * 0.45;
    line = clamp(ring1 * 1.1 + ring2 * 0.9 + ring3 * 0.95 + star * 1.15 + runes * 0.75 + spokes, 0.0, 1.45);
  } else if (uMode == 1) {
    float wave1 = smoothstep(0.032, 0.0, abs(r - fract(uTime * 0.75)));
    float wave2 = smoothstep(0.028, 0.0, abs(r - fract(uTime * 0.75 + 0.5)));
    float rim = smoothstep(0.028, 0.0, abs(r - 0.88 + 0.028 * sin(a * 12.0 + uTime * 5.5)));
    float core = smoothstep(0.45, 0.0, r) * 0.30;
    line = clamp((wave1 + wave2) * 0.95 + rim * 1.2 + core, 0.0, 1.35);
  } else if (uMode == 2) {
    float r1 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65)));
    float r2 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65 + 0.33)));
    float r3 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.65 + 0.66)));
    float caustic = pow(0.5 + 0.5 * sin(r * 22.0 - uTime * 6.5 + sin(a * 6.0) * 1.8), 5.0) * smoothstep(0.95, 0.25, r) * 0.55;
    float crest = smoothstep(0.020, 0.0, abs(r - (0.80 + 0.06 * sin(a * 10.0 - uTime * 2.8))));
    line = clamp((r1 + r2 + r3) * 0.85 + caustic + crest * 1.1, 0.0, 1.35);
  } else {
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
  vec3 col = mix(uColorA, uColorB, clamp(r * 0.78 + 0.22 * sin(a * 4.0 + uTime * 2.5), 0.0, 1.0)) * (0.85 + 0.42 * line);
  gl_FragColor = vec4(col, alpha);
}
`;

const SLASH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uEdgeColor;
uniform vec3 uCoreColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  if (uAlpha <= 0.01) discard;
  float along = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float taper = smoothstep(0.0, 0.55, along);
  float across = abs(vUv.y * 2.0 - 1.0) / max(0.06, taper);
  if (across > 1.0) discard;
  float glow = exp(-across * across * 3.2) * taper;
  float core = exp(-across * across * 24.0) * smoothstep(0.15, 0.75, along);
  vec3 col = uEdgeColor * glow * 1.15 + uCoreColor * core * 1.25;
  float a = clamp((glow * 0.88 + core * 0.5) * uAlpha, 0.0, 0.96);
  gl_FragColor = vec4(col, a);
}
`;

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
  vec3 ringCol = mix(vec3(1.0, 0.06, 0.16), vec3(1.0, 0.36, 0.18), smoothstep(0.56, 0.45, r));
  vec3 col = mix(ringCol * (corona + halo), vec3(0.03, 0.005, 0.025), coreMask);
  float alpha = clamp((coreMask * 0.92 + corona * 0.88 + halo * 0.55) * uFade, 0.0, 0.96);
  gl_FragColor = vec4(col * alpha, alpha);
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
  gl_PointSize = clamp(aSize * (250.0 / max(-mv.z, 0.45)), 2.5, 22.0);
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
uniform int uShape;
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
  float a = clamp(mask * vAlpha, 0.0, 0.92);
  gl_FragColor = vec4(vColor * (0.9 + 0.3 * mask), a);
}
`;

const MAX_PARTICLES = 220;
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

export function isHumanUltimate(id: string | undefined | null): id is HumanUltimateId {
  return id === 'ult-electro' || id === 'ult-eclipse' || id === 'ult-hydro' || id === 'ult-sakura';
}

export class HumanUltimateFx3D {
  readonly group = new THREE.Group();
  private activeId: HumanUltimateId | null = null;
  private lastClock = -1;

  private readonly sigilMesh: THREE.Mesh;
  private readonly sigilMat: THREE.ShaderMaterial;
  private readonly haloMesh: THREE.Mesh;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly eclipseMesh: THREE.Mesh;
  private readonly eclipseMat: THREE.ShaderMaterial;
  private readonly slashGroup = new THREE.Group();
  private readonly slashMeshes: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; delay: number; dur: number; baseScaleX: number }[] = [];
  private readonly orbGroup = new THREE.Group();
  private readonly orbMeshes: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }[] = [];
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particleMat: THREE.ShaderMaterial;
  private readonly particles: FxParticle[] = [];

  constructor(scene: THREE.Scene) {
    this.group.name = 'HumanUltimateFx3D';
    this.group.visible = false;

    const sigilGeo = new THREE.PlaneGeometry(1.75, 1.75);
    sigilGeo.rotateX(-Math.PI / 2);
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
        uColorA: { value: new THREE.Color('#a460ff') },
        uColorB: { value: new THREE.Color('#e4c8ff') },
      },
    });
    this.sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.sigilMesh.position.y = 0.014;
    this.sigilMesh.renderOrder = 4;
    this.group.add(this.sigilMesh);

    const haloGeo = new THREE.TorusGeometry(0.62, 0.010, 12, 64);
    haloGeo.rotateX(Math.PI / 2);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xc084ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.y = 0.62;
    this.haloMesh.renderOrder = 6;
    this.group.add(this.haloMesh);

    const eclipseGeo = new THREE.PlaneGeometry(1.32, 1.32);
    this.eclipseMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: ECLIPSE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uFade: { value: 0 } },
    });
    this.eclipseMesh = new THREE.Mesh(eclipseGeo, this.eclipseMat);
    this.eclipseMesh.position.set(0, 1.06, -0.45);
    this.eclipseMesh.visible = false;
    this.eclipseMesh.renderOrder = -1;
    this.group.add(this.eclipseMesh);

    const slashGeo = new THREE.PlaneGeometry(1.35, 0.13);
    for (let i = 0; i < SLASH_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: SLASH_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uEdgeColor: { value: new THREE.Color('#a855f7') },
          uCoreColor: { value: new THREE.Color('#ffffff') },
          uAlpha: { value: 0 },
        },
      });
      const mesh = new THREE.Mesh(slashGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 9;
      this.slashGroup.add(mesh);
      this.slashMeshes.push({ mesh, mat, delay: 0.2 + i * 0.12, dur: 0.42, baseScaleX: 1.0 });
    }
    this.group.add(this.slashGroup);

    const orbGeo = new THREE.SphereGeometry(0.055, 14, 14);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff8cc6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(orbGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 8;
      this.orbGroup.add(mesh);
      this.orbMeshes.push({ mesh, mat, phase: (i / 5) * Math.PI * 2, baseY: 0.55 + (i % 3) * 0.30 });
    }
    this.group.add(this.orbGroup);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(1, 1, 1),
        size: 0.04,
        age: 99,
        life: 1,
        swirl: 1,
        gravity: 0,
      });
    }
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.particleGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.particleGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.particleGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.particleMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uShape: { value: 0 } },
    });
    const pts = new THREE.Points(this.particleGeo, this.particleMat);
    pts.frustumCulled = false;
    pts.renderOrder = 10;
    this.group.add(pts);

    scene.add(this.group);
  }

  private configure(id: HumanUltimateId): void {
    this.activeId = id;
    const mode = id === 'ult-electro' ? 0 : id === 'ult-eclipse' ? 1 : id === 'ult-hydro' ? 2 : 3;
    this.sigilMat.uniforms.uMode.value = mode;
    this.particleMat.uniforms.uShape.value = mode;
    this.eclipseMesh.visible = id === 'ult-eclipse';

    const palettes: Record<HumanUltimateId, [string, string, string]> = {
      'ult-electro': ['#9645ff', '#f0d8ff', '#a855f7'],
      'ult-eclipse': ['#dc143c', '#ff7088', '#e11d48'],
      'ult-hydro': ['#00b4ff', '#d8f8ff', '#38bdf8'],
      'ult-sakura': ['#ff66a8', '#ffe4f2', '#f472b6'],
    };
    const [cA, cB, cH] = palettes[id];
    this.sigilMat.uniforms.uColorA.value.set(cA);
    this.sigilMat.uniforms.uColorB.value.set(cB);
    this.haloMat.color.set(cH);

    // Deterministic slash & particle layout so replay feels crisp
    let seed = mode * 971 + 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < SLASH_COUNT; i++) {
      const s = this.slashMeshes[i];
      const active = id === 'ult-electro' || (id === 'ult-eclipse' && i < 6);
      s.mesh.visible = active;
      if (!active) continue;
      const side = i % 2 === 0 ? 1 : -1;
      s.mesh.position.set(side * (0.28 + rnd() * 0.34), 0.38 + rnd() * 1.15, (rnd() - 0.5) * 0.42);
      s.mesh.rotation.set((rnd() - 0.5) * 0.65, (rnd() - 0.5) * 0.65, (rnd() - 0.5) * Math.PI);
      s.baseScaleX = 0.85 + rnd() * 0.55;
      s.delay = id === 'ult-electro' ? 0.16 + i * 0.14 : 0.45 + i * 0.28;
      s.dur = id === 'ult-electro' ? 0.52 : 0.62;
      s.mat.uniforms.uEdgeColor.value.set(cA);
      s.mat.uniforms.uCoreColor.value.set('#ffffff');
    }

    const showOrbs = id === 'ult-sakura' || id === 'ult-hydro';
    for (const o of this.orbMeshes) {
      o.mesh.visible = showOrbs;
      o.mat.color.set(id === 'ult-hydro' ? '#7ce8ff' : '#ff85c2');
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      const ang = rnd() * Math.PI * 2;
      const rad = 0.28 + rnd() * 0.68;
      p.pos.set(Math.cos(ang) * rad, 0.05 + rnd() * 1.55, Math.sin(ang) * rad);
      p.vel.set((rnd() - 0.5) * 0.35, id === 'ult-eclipse' ? -(0.18 + rnd() * 0.42) : 0.28 + rnd() * 0.65, (rnd() - 0.5) * 0.35);
      p.color.set(i % 3 === 0 ? cB : cA);
      p.size = 0.025 + rnd() * 0.038;
      p.age = rnd() * 0.9;
      p.life = 1.1 + rnd() * 1.3;
      p.swirl = (id === 'ult-sakura' || id === 'ult-hydro' ? 1.8 : 1.1) * (i % 2 === 0 ? 1 : -1);
      p.gravity = id === 'ult-eclipse' ? -0.15 : 0.05;
    }
  }

  /** Sync with live cue from HumanRigAnimator (keeps preview & desktop 100% locked to animation clock!) */
  sync(cue: { id: string; time: number; u: number } | null, dt: number, centerX: number, floorY: number, centerZ: number): void {
    if (!cue || !isHumanUltimate(cue.id)) {
      this.group.visible = false;
      this.activeId = null;
      this.lastClock = -1;
      return;
    }
    if (this.activeId !== cue.id || cue.time < this.lastClock - 0.05) {
      this.configure(cue.id);
    }
    this.lastClock = cue.time;
    this.group.visible = true;
    this.group.position.set(centerX, floorY, centerZ);

    const t = cue.time;
    const u = THREE.MathUtils.clamp(cue.u, 0, 1);
    const fade = THREE.MathUtils.smoothstep(u, 0, 0.12) * (1 - THREE.MathUtils.smoothstep(u, 0.78, 1.0));
    const h = Math.min(0.04, Math.max(0.001, dt));

    // 1. Ground Sigil
    const sigilScale = 0.45 + 0.65 * THREE.MathUtils.smoothstep(u, 0, 0.22);
    this.sigilMesh.scale.setScalar(sigilScale);
    this.sigilMesh.rotation.y = t * (cue.id === 'ult-electro' ? 0.95 : 0.55);
    this.sigilMat.uniforms.uTime.value = t;
    this.sigilMat.uniforms.uFade.value = fade;

    // 2. Waist-height energy halo
    this.haloMesh.position.y = 0.56 + 0.18 * Math.sin(t * 2.2);
    this.haloMesh.rotation.z = 0.26 * Math.sin(t * 1.6);
    this.haloMesh.rotation.y = t * 1.8;
    this.haloMesh.scale.setScalar(0.85 + 0.22 * Math.sin(u * Math.PI));
    this.haloMat.opacity = fade * 0.55;

    // 3. Crimson Eclipse Moon behind character
    if (this.eclipseMesh.visible) {
      this.eclipseMat.uniforms.uTime.value = t;
      this.eclipseMat.uniforms.uFade.value = fade;
      const sc = 0.70 + 0.36 * THREE.MathUtils.smoothstep(u, 0.05, 0.28);
      this.eclipseMesh.scale.setScalar(sc);
    }

    // 4. Spatial sword slashes
    for (const s of this.slashMeshes) {
      if (!s.mesh.visible) continue;
      const st = (t - s.delay) / s.dur;
      if (st < 0 || st > 1) {
        s.mat.uniforms.uAlpha.value = 0;
      } else {
        const env = THREE.MathUtils.smoothstep(st, 0, 0.15) * (1 - THREE.MathUtils.smoothstep(st, 0.35, 1.0));
        s.mat.uniforms.uAlpha.value = env * fade;
        s.mesh.scale.set(s.baseScaleX * (0.45 + 0.95 * st), 0.7 + 0.6 * (1 - st), 1);
      }
    }

    // 5. Spiralling foxfire / hydro light orbs
    for (const o of this.orbMeshes) {
      if (!o.mesh.visible) continue;
      const ang = o.phase + t * 2.4;
      const r = 0.52 + 0.12 * Math.sin(t * 2.8 + o.phase);
      o.mesh.position.set(Math.cos(ang) * r, o.baseY + 0.14 * Math.sin(t * 2.1 + o.phase), Math.sin(ang) * r);
      o.mat.opacity = fade * 0.85;
    }

    // 6. GPU Particles
    const posAttr = this.particleGeo.attributes.position as THREE.BufferAttribute;
    const colAttr = this.particleGeo.attributes.aColor as THREE.BufferAttribute;
    const sizeAttr = this.particleGeo.attributes.aSize as THREE.BufferAttribute;
    const alphaAttr = this.particleGeo.attributes.aAlpha as THREE.BufferAttribute;
    const pArr = posAttr.array as Float32Array;
    const cArr = colAttr.array as Float32Array;
    const sArr = sizeAttr.array as Float32Array;
    const aArr = alphaAttr.array as Float32Array;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      p.age += h;
      if (p.age >= p.life) {
        p.age = 0;
        const ang = (i * 2.39996 + t * 3.1) % (Math.PI * 2);
        const rad = 0.28 + ((i * 0.61803) % 1) * 0.64;
        p.pos.set(Math.cos(ang) * rad, cue.id === 'ult-eclipse' ? 1.65 : 0.08 + ((i * 0.37) % 0.8), Math.sin(ang) * rad);
      }
      const rot = p.swirl * h;
      const cs = Math.cos(rot);
      const sn = Math.sin(rot);
      const nx = p.pos.x * cs - p.pos.z * sn;
      const nz = p.pos.x * sn + p.pos.z * cs;
      p.pos.x = nx + p.vel.x * h * 0.35;
      p.pos.y += p.vel.y * h;
      p.pos.z = nz + p.vel.z * h * 0.35;

      const lifeU = p.age / p.life;
      const pAlpha = Math.sin(lifeU * Math.PI) * fade;
      pArr[i * 3] = p.pos.x;
      pArr[i * 3 + 1] = p.pos.y;
      pArr[i * 3 + 2] = p.pos.z;
      cArr[i * 3] = p.color.r;
      cArr[i * 3 + 1] = p.color.g;
      cArr[i * 3 + 2] = p.color.b;
      sArr[i] = p.size * (0.7 + 0.5 * Math.sin(lifeU * Math.PI));
      aArr[i] = pAlpha;
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.sigilMesh.geometry.dispose();
    this.sigilMat.dispose();
    this.haloMesh.geometry.dispose();
    this.haloMat.dispose();
    this.eclipseMesh.geometry.dispose();
    this.eclipseMat.dispose();
    for (const s of this.slashMeshes) s.mat.dispose();
    this.slashMeshes[0]?.mesh.geometry.dispose();
    for (const o of this.orbMeshes) o.mat.dispose();
    this.orbMeshes[0]?.mesh.geometry.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
  }
}
