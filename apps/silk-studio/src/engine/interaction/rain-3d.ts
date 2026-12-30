import * as THREE from 'three';
import type { StandardHumanoidRig } from '../rig/humanoid.ts';
import type { RainParams } from '../types.ts';

/**
 * 3D Volumetric Body-Colliding Rain System:
 *   - 420 perspective 3D rain streaks falling around the character
 *   - Real-time collision checks against live Head, Shoulders, Chest, Upper Arms, Thighs & Floor
 *   - Spawns sparkling 3D water splashes & micro-mist droplets right on the character's skin/outfit!
 */

const STREAK_COUNT = 420;
const SPLASH_COUNT = 260;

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
  gl_PointSize = clamp(aSize * (280.0 / max(-mv.z, 0.4)), 1.5, 16.0);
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
  vec3 col = mix(vec3(0.76, 0.88, 1.0), vec3(1.15, 1.22, 1.35), core);
  gl_FragColor = vec4(col, (core * 0.75 + ring) * vAlpha);
}
`;

export class BodyRain3DSystem {
  readonly group = new THREE.Group();
  private readonly streakGeo: THREE.BufferGeometry;
  private readonly streakMat: THREE.LineBasicMaterial;
  private readonly streakLines: THREE.LineSegments;

  private readonly splashGeo: THREE.BufferGeometry;
  private readonly splashMat: THREE.ShaderMaterial;
  private readonly splashPoints: THREE.Points;

  private readonly dropPos = new Float32Array(STREAK_COUNT * 3);
  private readonly dropSpeed = new Float32Array(STREAK_COUNT);
  private readonly dropLen = new Float32Array(STREAK_COUNT);
  private readonly splashes: SplashParticle[] = [];
  private splashCursor = 0;

  private readonly bodySpheres: BodySphere[] = Array.from({ length: 10 }, () => ({
    pos: new THREE.Vector3(),
    r: 0.12,
  }));
  private readonly _vA = new THREE.Vector3();
  private readonly _vB = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.name = 'BodyRain3D';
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
      opacity: 0.38,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.streakLines = new THREE.LineSegments(this.streakGeo, this.streakMat);
    this.streakLines.frustumCulled = false;
    this.group.add(this.streakLines);

    for (let i = 0; i < SPLASH_COUNT; i++) {
      this.splashes.push({
        alive: false,
        age: 0,
        life: 0.25,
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
    this.splashPoints = new THREE.Points(this.splashGeo, this.splashMat);
    this.splashPoints.frustumCulled = false;
    this.splashPoints.renderOrder = 14;
    this.group.add(this.splashPoints);

    scene.add(this.group);
  }

  private respawnDrop(i: number, randomY: boolean): void {
    // Concentrate 55% of raindrops directly above the character's silhouette so hits on shoulders/hair/arms are vivid!
    const nearBody = i < STREAK_COUNT * 0.55;
    const spread = nearBody ? 0.44 : 2.1;
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spread;
    this.dropPos[i * 3] = Math.cos(ang) * rad;
    this.dropPos[i * 3 + 1] = randomY ? Math.random() * 2.6 : 2.0 + Math.random() * 0.85;
    this.dropPos[i * 3 + 2] = Math.sin(ang) * rad;
    this.dropSpeed[i] = 3.2 + Math.random() * 2.4;
    this.dropLen[i] = 0.055 + Math.random() * 0.065;
  }

  private emitSplash(x: number, y: number, z: number, nx: number, ny: number, nz: number, count = 3): void {
    for (let k = 0; k < count; k++) {
      const sp = this.splashes[this.splashCursor];
      this.splashCursor = (this.splashCursor + 1) % SPLASH_COUNT;
      sp.alive = true;
      sp.age = 0;
      sp.life = 0.16 + Math.random() * 0.16;
      sp.pos.set(x, y, z);
      const spread = 0.35 + Math.random() * 0.45;
      sp.vel.set(
        nx * 0.45 + (Math.random() - 0.5) * spread,
        Math.max(0.28, ny * 0.55 + Math.random() * 0.45),
        nz * 0.45 + (Math.random() - 0.5) * spread,
      );
    }
  }

  private updateBodyColliders(rig: StandardHumanoidRig | null): number {
    if (!rig) return 0;
    const b = rig.bones;
    let count = 0;
    const add = (obj: THREE.Object3D | undefined, oy: number, r: number) => {
      if (!obj || count >= this.bodySpheres.length) return;
      obj.getWorldPosition(this.bodySpheres[count].pos);
      this.bodySpheres[count].pos.y += oy;
      this.bodySpheres[count].r = r;
      count++;
    };
    add(b.head, 0.09, 0.13);
    add(b.chest ?? b.spine, 0.05, 0.145);
    add(b.leftUpperArm, 0.01, 0.085);
    add(b.rightUpperArm, 0.01, 0.085);
    add(b.leftLowerArm, 0.0, 0.072);
    add(b.rightLowerArm, 0.0, 0.072);
    add(b.hips, -0.02, 0.165);
    if (b.leftUpperLeg && b.leftLowerLeg) {
      b.leftUpperLeg.getWorldPosition(this._vA);
      b.leftLowerLeg.getWorldPosition(this._vB);
      this.bodySpheres[count].pos.lerpVectors(this._vA, this._vB, 0.45);
      this.bodySpheres[count].r = 0.095;
      count++;
    }
    if (b.rightUpperLeg && b.rightLowerLeg) {
      b.rightUpperLeg.getWorldPosition(this._vA);
      b.rightLowerLeg.getWorldPosition(this._vB);
      this.bodySpheres[count].pos.lerpVectors(this._vA, this._vB, 0.45);
      this.bodySpheres[count].r = 0.095;
      count++;
    }
    return count;
  }

  tick(dt: number, rain: RainParams, rig: StandardHumanoidRig | null, windStrength = 0.35, windYawDeg = 25): void {
    const active = rain.enabled && rain.amount > 0.02;
    this.group.visible = active;
    if (!active) return;

    const h = Math.min(0.04, dt);
    const activeCount = Math.max(40, Math.floor(STREAK_COUNT * THREE.MathUtils.clamp(rain.amount, 0.1, 1)));
    const speedMul = 0.65 + rain.speed * 0.95;
    const lenMul = 0.55 + rain.streak * 1.1;
    const wRad = THREE.MathUtils.degToRad(windYawDeg);
    const windMag = 0.25 + THREE.MathUtils.clamp(windStrength, 0, 2.0) * 1.35;
    const windX = Math.cos(wRad) * windMag;
    const windZ = Math.sin(wRad) * windMag;

    const sphereCount = this.updateBodyColliders(rig);
    const lineArr = (this.streakGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    this.streakMat.opacity = THREE.MathUtils.clamp(0.18 + rain.amount * 0.34, 0.16, 0.55);

    for (let i = 0; i < STREAK_COUNT; i++) {
      const base = i * 6;
      if (i >= activeCount) {
        lineArr[base] = lineArr[base + 1] = lineArr[base + 2] = 0;
        lineArr[base + 3] = lineArr[base + 4] = lineArr[base + 5] = 0;
        continue;
      }
      const spd = this.dropSpeed[i] * speedMul;
      let x = this.dropPos[i * 3] + windX * h;
      let y = this.dropPos[i * 3 + 1] - spd * h;
      let z = this.dropPos[i * 3 + 2] + windZ * h;

      let collided = false;
      // Check impact against character body spheres (head, shoulders, arms, chest, thighs!)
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

      if (!collided && y <= 0.005) {
        if (Math.hypot(x, z) < 1.35 && Math.random() < 0.65) {
          this.emitSplash(x, 0.01, z, 0, 1, 0, 2);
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
      lineArr[base + 3] = px - windX * (l / Math.max(1, spd));
      lineArr[base + 4] = py + l;
      lineArr[base + 5] = pz - windZ * (l / Math.max(1, spd));
    }
    this.streakGeo.attributes.position.needsUpdate = true;

    // Advance 3D surface splash particles
    const spPos = (this.splashGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const spAlpha = (this.splashGeo.attributes.aAlpha as THREE.BufferAttribute).array as Float32Array;
    const spSize = (this.splashGeo.attributes.aSize as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < SPLASH_COUNT; i++) {
      const sp = this.splashes[i];
      if (!sp.alive) {
        spAlpha[i] = 0;
        continue;
      }
      sp.age += h;
      if (sp.age >= sp.life) {
        sp.alive = false;
        spAlpha[i] = 0;
        continue;
      }
      sp.vel.y -= 5.8 * h;
      sp.pos.addScaledVector(sp.vel, h);
      if (sp.pos.y < 0.004) sp.pos.y = 0.004;
      const frac = sp.age / sp.life;
      spPos[i * 3] = sp.pos.x;
      spPos[i * 3 + 1] = sp.pos.y;
      spPos[i * 3 + 2] = sp.pos.z;
      spAlpha[i] = (1 - frac) * (0.55 + 0.45 * rain.glint);
      spSize[i] = (0.045 + 0.055 * rain.size) * (1.2 - 0.5 * frac);
    }
    this.splashGeo.attributes.position.needsUpdate = true;
    this.splashGeo.attributes.aAlpha.needsUpdate = true;
    this.splashGeo.attributes.aSize.needsUpdate = true;
  }

  dispose(): void {
    this.streakGeo.dispose();
    this.streakMat.dispose();
    this.splashGeo.dispose();
    this.splashMat.dispose();
    this.group.removeFromParent();
  }
}
