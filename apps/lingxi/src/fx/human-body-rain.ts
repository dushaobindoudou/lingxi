// 3D Volumetric Body-Colliding Rain System for Lingxi Humanoid Companions.
// Raindrops fall in 3D space around the character, collide with live Head/Shoulders/Chest/Arms/Thighs,
// and burst into sparkling 3D water splashes directly on the body & floor!
import * as THREE from 'three';
import type { RainParams } from '../human-rain.ts';

const STREAK_COUNT = 260;
const SPLASH_COUNT = 180;

interface BodySphere {
  pos: THREE.Vector3;
  r: number;
}

interface SplashParticle {
  alive: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
}

const SPLASH_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (240.0 / max(-mv.z, 0.45)), 1.5, 13.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SPLASH_FRAG = /* glsl */ `
precision highp float;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.01) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float core = smoothstep(1.0, 0.15, r);
  float ring = smoothstep(0.98, 0.72, r) * smoothstep(0.45, 0.78, r) * 0.65;
  float a = clamp((core * 0.75 + ring) * vAlpha, 0.0, 0.92);
  vec3 col = mix(vec3(0.76, 0.89, 1.0), vec3(1.0, 1.0, 1.0), core);
  gl_FragColor = vec4(col * a, a);
}
`;

export interface RainColliderAnchor {
  anchor(part: 'head' | 'chest' | 'handL' | 'handR' | 'footL' | 'footR' | 'hips', out: THREE.Vector3): THREE.Vector3;
}

export class HumanBodyRain3D {
  readonly group = new THREE.Group();
  private readonly streakGeo: THREE.BufferGeometry;
  private readonly streakMat: THREE.LineBasicMaterial;
  private readonly splashGeo: THREE.BufferGeometry;
  private readonly splashMat: THREE.ShaderMaterial;

  private readonly dropPos = new Float32Array(STREAK_COUNT * 3);
  private readonly dropSpeed = new Float32Array(STREAK_COUNT);
  private readonly dropLen = new Float32Array(STREAK_COUNT);
  private readonly splashes: SplashParticle[] = [];
  private splashCursor = 0;

  private readonly bodySpheres: BodySphere[] = Array.from({ length: 7 }, () => ({
    pos: new THREE.Vector3(),
    r: 0.12,
  }));
  private readonly _vA = new THREE.Vector3();
  private readonly _vB = new THREE.Vector3();
  private floorY = 0;
  private centerPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.name = 'HumanBodyRain3D';
    this.group.visible = false;

    const linePos = new Float32Array(STREAK_COUNT * 2 * 3);
    for (let i = 0; i < STREAK_COUNT; i++) {
      this.respawnDrop(i, true);
    }
    this.streakGeo = new THREE.BufferGeometry();
    this.streakGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    this.streakMat = new THREE.LineBasicMaterial({
      color: 0xd8ecff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const streakLines = new THREE.LineSegments(this.streakGeo, this.streakMat);
    streakLines.frustumCulled = false;
    streakLines.renderOrder = 8;
    this.group.add(streakLines);

    for (let i = 0; i < SPLASH_COUNT; i++) {
      this.splashes.push({
        alive: false,
        age: 0,
        life: 0.24,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
      });
    }
    this.splashGeo = new THREE.BufferGeometry();
    this.splashGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPLASH_COUNT * 3), 3));
    this.splashGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(SPLASH_COUNT), 1));
    this.splashGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(SPLASH_COUNT), 1));
    this.splashMat = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERT,
      fragmentShader: SPLASH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const splashPoints = new THREE.Points(this.splashGeo, this.splashMat);
    splashPoints.frustumCulled = false;
    splashPoints.renderOrder = 9;
    this.group.add(splashPoints);

    scene.add(this.group);
  }

  private respawnDrop(i: number, randomY: boolean): void {
    const nearBody = i < STREAK_COUNT * 0.65;
    const spread = nearBody ? 0.38 : 0.95;
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spread;
    this.dropPos[i * 3] = this.centerPos.x + Math.cos(ang) * rad;
    this.dropPos[i * 3 + 1] = this.floorY + (randomY ? Math.random() * 2.1 : 1.75 + Math.random() * 0.65);
    this.dropPos[i * 3 + 2] = this.centerPos.z + Math.sin(ang) * rad;
    this.dropSpeed[i] = 2.8 + Math.random() * 2.0;
    this.dropLen[i] = 0.048 + Math.random() * 0.052;
  }

  private emitSplash(x: number, y: number, z: number, nx: number, ny: number, nz: number, count = 3): void {
    for (let k = 0; k < count; k++) {
      const sp = this.splashes[this.splashCursor];
      this.splashCursor = (this.splashCursor + 1) % SPLASH_COUNT;
      sp.alive = true;
      sp.age = 0;
      sp.life = 0.16 + Math.random() * 0.15;
      sp.pos.set(x, y, z);
      const spread = 0.30 + Math.random() * 0.42;
      sp.vel.set(
        nx * 0.38 + (Math.random() - 0.5) * spread,
        Math.max(0.24, ny * 0.48 + Math.random() * 0.38),
        nz * 0.38 + (Math.random() - 0.5) * spread,
      );
    }
  }

  private updateColliders(rig: RainColliderAnchor | null): number {
    if (!rig) return 0;
    const hips = rig.anchor('hips', this._vA);
    const footL = rig.anchor('footL', this._vB);
    this.centerPos.set(hips.x, 0, hips.z);
    this.floorY = Math.min(footL.y, hips.y - 0.85);

    let c = 0;
    const set = (p: THREE.Vector3, oy: number, r: number) => {
      if (c >= this.bodySpheres.length) return;
      this.bodySpheres[c].pos.set(p.x, p.y + oy, p.z);
      this.bodySpheres[c].r = r;
      c++;
    };
    set(rig.anchor('head', this._vB), 0.04, 0.13);
    set(rig.anchor('chest', this._vB), 0.03, 0.145);
    set(rig.anchor('handL', this._vB), 0.16, 0.085);
    set(rig.anchor('handR', this._vB), 0.16, 0.085);
    set(hips, -0.02, 0.16);
    const footR = rig.anchor('footR', this._vB);
    this.bodySpheres[c].pos.lerpVectors(hips, footL, 0.42);
    this.bodySpheres[c].r = 0.092;
    c++;
    this.bodySpheres[c].pos.lerpVectors(hips, footR, 0.42);
    this.bodySpheres[c].r = 0.092;
    c++;
    return c;
  }

  update(dt: number, enabled: boolean, params: RainParams, rig: RainColliderAnchor | null, windStrength = 0.4): void {
    const active = enabled && params.density > 0.02;
    this.group.visible = active;
    if (!active) return;

    const h = Math.min(0.04, Math.max(0.001, dt));
    const density01 = THREE.MathUtils.clamp(params.density * 0.55, 0.12, 1.0);
    const activeCount = Math.max(36, Math.floor(STREAK_COUNT * density01));
    const speedMul = 0.55 + params.speed * 0.72;
    const lenMul = 0.55 + params.trail * 0.75;
    const windX = 0.22 + THREE.MathUtils.clamp(windStrength, 0, 2.0) * 0.55;
    const windZ = 0.10;

    const sphereCount = this.updateColliders(rig);
    const lineAttr = this.streakGeo.attributes.position as THREE.BufferAttribute;
    const lineArr = lineAttr.array as Float32Array;
    this.streakMat.opacity = THREE.MathUtils.clamp(0.16 + density01 * 0.28, 0.14, 0.46);

    for (let i = 0; i < STREAK_COUNT; i++) {
      const base = i * 6;
      if (i >= activeCount) {
        lineArr[base] = lineArr[base + 1] = lineArr[base + 2] = 0;
        lineArr[base + 3] = lineArr[base + 4] = lineArr[base + 5] = 0;
        continue;
      }
      const spd = this.dropSpeed[i] * speedMul;
      const x = this.dropPos[i * 3] + windX * h;
      const y = this.dropPos[i * 3 + 1] - spd * h;
      const z = this.dropPos[i * 3 + 2] + windZ * h;

      let collided = false;
      for (let s = 0; s < sphereCount; s++) {
        const sp = this.bodySpheres[s];
        const dx = x - sp.pos.x;
        const dy = y - sp.pos.y;
        const dz = z - sp.pos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < sp.r * sp.r && dy > -sp.r * 0.25) {
          const inv = 1 / Math.max(1e-4, Math.sqrt(d2));
          const nx = dx * inv;
          const ny = dy * inv;
          const nz = dz * inv;
          this.emitSplash(sp.pos.x + nx * sp.r, sp.pos.y + ny * sp.r, sp.pos.z + nz * sp.r, nx, ny, nz, 3);
          this.respawnDrop(i, false);
          collided = true;
          break;
        }
      }

      if (!collided && y <= this.floorY + 0.01) {
        if (Math.hypot(x - this.centerPos.x, z - this.centerPos.z) < 0.72 && Math.random() < 0.55) {
          this.emitSplash(x, this.floorY + 0.012, z, 0, 1, 0, 2);
        }
        this.respawnDrop(i, false);
        collided = true;
      }

      if (!collided) {
        this.dropPos[i * 3] = x;
        this.dropPos[i * 3 + 1] = y;
        this.dropPos[i * 3 + 2] = z;
      }

      const px = this.dropPos[i * 3];
      const py = this.dropPos[i * 3 + 1];
      const pz = this.dropPos[i * 3 + 2];
      const l = this.dropLen[i] * lenMul;
      lineArr[base] = px;
      lineArr[base + 1] = py;
      lineArr[base + 2] = pz;
      lineArr[base + 3] = px - windX * 0.016;
      lineArr[base + 4] = py + l;
      lineArr[base + 5] = pz - windZ * 0.016;
    }
    lineAttr.needsUpdate = true;

    const spPosAttr = this.splashGeo.attributes.position as THREE.BufferAttribute;
    const spAlphaAttr = this.splashGeo.attributes.aAlpha as THREE.BufferAttribute;
    const spSizeAttr = this.splashGeo.attributes.aSize as THREE.BufferAttribute;
    const pArr = spPosAttr.array as Float32Array;
    const aArr = spAlphaAttr.array as Float32Array;
    const sArr = spSizeAttr.array as Float32Array;

    for (let i = 0; i < SPLASH_COUNT; i++) {
      const sp = this.splashes[i];
      if (!sp.alive) {
        aArr[i] = 0;
        continue;
      }
      sp.age += h;
      if (sp.age >= sp.life) {
        sp.alive = false;
        aArr[i] = 0;
        continue;
      }
      sp.vel.y -= 3.8 * h;
      sp.pos.addScaledVector(sp.vel, h);
      const u = sp.age / sp.life;
      pArr[i * 3] = sp.pos.x;
      pArr[i * 3 + 1] = sp.pos.y;
      pArr[i * 3 + 2] = sp.pos.z;
      aArr[i] = (1 - u) * (1 - u) * Math.min(1, 0.55 + params.highlight * 0.45);
      sArr[i] = (0.014 + 0.018 * (1 - u)) * Math.max(0.6, params.size);
    }
    spPosAttr.needsUpdate = true;
    spAlphaAttr.needsUpdate = true;
    spSizeAttr.needsUpdate = true;
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.streakGeo.dispose();
    this.streakMat.dispose();
    this.splashGeo.dispose();
    this.splashMat.dispose();
  }
}
