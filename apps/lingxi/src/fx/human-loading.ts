import * as THREE from 'three';
import { HUMAN_MODELS, type HumanModelId } from '../data/human-catalogue.ts';
import type { HumanCharacterBundle } from '../human-toon-shader.ts';
import { attachTransitionToHumanBundle, createTransitionUniforms } from './avatar-transition.ts';
import { humanStageThemes } from './human-stage.ts';
import {
  clearFailedParticleCloudCache,
  getCachedParticleCloud,
  loadPrebakedParticleCloud,
  ParticleMorphLoader,
  prewarmParticleClouds,
  type SampledSurfaceCloud,
} from './particle-morph-loader.ts';
import { onModelsSynced, resolveModelAssetUrl } from '../model-assets.ts';

// Use each baked sample once. The larger lab view can still request extra points.
const POINTS = 10_000;
type CloudId = HumanModelId | 'kitten';
const ALL_CLOUD_IDS: readonly CloudId[] = [...HUMAN_MODELS.map((m) => m.id), 'kitten'];

function cloudUrlFor(id: CloudId): string {
  return resolveModelAssetUrl(`/human-models/clouds/${id}.pcloud`);
}

let cloudsPrewarmed = false;
function ensureCloudsPrewarmed(): void {
  if (cloudsPrewarmed) return;
  cloudsPrewarmed = true;
  prewarmParticleClouds(
    ALL_CLOUD_IDS.map((id) => ({ id, url: cloudUrlFor(id) })),
    POINTS,
  );
  onModelsSynced(({ addedPaths }) => {
    if (!addedPaths.some((p) => p.startsWith('human-models/clouds/'))) return;
    clearFailedParticleCloudCache();
    prewarmParticleClouds(
      ALL_CLOUD_IDS.map((id) => ({ id, url: cloudUrlFor(id) })),
      POINTS,
    );
  });
}

// ---------------------------------------------------------------------------
// Lightweight GPU-only Starlight Floor Sigil + Ascending Halo Ring + Shockwave
// Renders cleanly on both opaque Studio scenes and transparent desktop webview.
// ---------------------------------------------------------------------------
const SIGIL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SIGIL_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uOpacity;
uniform float uProgress;
uniform float uShock;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  if (uOpacity < 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // Outer celestial orbit ring + fine tick marks
  float outer = smoothstep(0.022, 0.0, abs(r - 0.78)) * 0.95;
  float ticks = step(0.55, sin(ang * 32.0 + uTime * 2.4))
    * smoothstep(0.036, 0.0, abs(r - 0.72)) * 0.65;

  // Dual counter-rotating 6-point starlight petal rings
  float star1 = 0.48 + 0.11 * cos(ang * 6.0 - uTime * 2.1);
  float star2 = 0.46 + 0.10 * cos(ang * 6.0 + uTime * 1.7 + 0.52);
  float glyph = (smoothstep(0.018, 0.0, abs(r - star1)) + smoothstep(0.015, 0.0, abs(r - star2)) * 0.75);

  // Expanding materialize shockwave ripple
  float waveR = mix(0.24, 0.96, uShock);
  float shock = smoothstep(0.055, 0.0, abs(r - waveR)) * sin(uShock * 3.14159) * 1.55;

  // Soft radiant center aura
  float core = smoothstep(0.45, 0.0, r) * (0.20 + 0.14 * sin(uTime * 5.0)) * (1.0 - uShock * 0.5);

  float lum = clamp(outer + ticks + glyph + shock + core, 0.0, 1.8);
  vec3 col = mix(uColorA, uColorB, clamp(glyph * 0.45 + shock * 0.8 + core * 0.7 + uProgress * 0.25, 0.0, 1.0));
  float alpha = clamp(lum * smoothstep(1.0, 0.84, r) * uOpacity, 0.0, 0.92);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col * (0.95 + 0.45 * lum), alpha);
}
`;

export class HumanLoading {
  private readonly uniforms = createTransitionUniforms();
  private readonly particles: ParticleMorphLoader;
  private readonly floorY: number;
  private readonly fxGroup = new THREE.Group();
  private readonly sigilMat: THREE.ShaderMaterial;
  private readonly sigilMesh: THREE.Mesh;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly haloMesh: THREE.Mesh;

  private generation = 0;
  private outgoing: THREE.Object3D | null = null;
  private onOutgoingDone: (() => void) | null = null;
  private target: THREE.Object3D | null = null;
  private targetCloud: SampledSurfaceCloud | null = null;
  private colors: readonly [string, string, string] = humanStageThemes.keqing;
  private fxAge = 0;
  private shockPhase = 0;

  constructor(scene: THREE.Scene, floorY = 0) {
    this.floorY = floorY;
    this.particles = new ParticleMorphLoader(scene, POINTS, floorY);

    // Starlight Arcane Floor Sigil + Ascending Materialize Halo Ring
    this.fxGroup.name = 'lingxi_switch_starlight_fx';
    this.fxGroup.visible = false;

    const sigilGeo = new THREE.PlaneGeometry(1.56, 1.56);
    sigilGeo.rotateX(-Math.PI / 2);
    this.sigilMat = new THREE.ShaderMaterial({
      vertexShader: SIGIL_VERT,
      fragmentShader: SIGIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uProgress: { value: 0 },
        uShock: { value: 0 },
        uColorA: { value: new THREE.Color('#ae88ff') },
        uColorB: { value: new THREE.Color('#fff1be') },
      },
    });
    this.sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.sigilMesh.position.y = floorY + 0.014;
    this.sigilMesh.renderOrder = 25;
    this.fxGroup.add(this.sigilMesh);

    const haloGeo = new THREE.TorusGeometry(0.44, 0.009, 10, 64);
    haloGeo.rotateX(Math.PI / 2);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xfff1be,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.y = floorY + 0.04;
    this.haloMesh.renderOrder = 28;
    this.fxGroup.add(this.haloMesh);

    scene.add(this.fxGroup);
    ensureCloudsPrewarmed();
  }

  get active(): boolean {
    return this.particles.isActive;
  }

  private applyFxTheme(a: string, b: string): void {
    this.sigilMat.uniforms.uColorA.value.set(a);
    this.sigilMat.uniforms.uColorB.value.set(b);
    this.haloMat.color.set(b);
    this.fxAge = 0;
    this.shockPhase = 0;
    this.sigilMat.uniforms.uShock.value = 0;
    this.sigilMat.uniforms.uOpacity.value = 0;
    this.haloMat.opacity = 0;
    this.fxGroup.visible = true;
  }

  begin(
    id: HumanModelId,
    previous: HumanCharacterBundle | null,
    options?: { fromKitten?: boolean; onOutgoingDone?: () => void },
  ): void {
    const outgoing = previous?.root.visible ? previous.root : null;
    this.cancel();
    this.outgoing = outgoing;
    this.onOutgoingDone = options?.onOutgoingDone ?? null;
    this.colors = humanStageThemes[id];
    const [a, b] = this.colors;
    const u = this.uniforms;
    u.uTransColorA.value.set(a);
    u.uTransColorB.value.set(b);
    u.uTransStyle.value = 2;
    u.uTransMode.value = outgoing ? -1 : 0;
    u.uTransProgress.value = 0;
    this.applyFxTheme(a, b);

    const url = cloudUrlFor(id);
    const cachedCloud = getCachedParticleCloud(id, url, POINTS);
    this.targetCloud = cachedCloud;
    const generation = this.generation;
    if (!cachedCloud) {
      void loadPrebakedParticleCloud(id, url, POINTS).then((cloud) => {
        if (!cloud || generation !== this.generation) return;
        this.targetCloud = cloud;
        if (this.active && this.particles.currentPhase !== 'coalesce') {
          this.particles.setTargetProxyCloud(cloud);
        }
      });
    }

    // Use previous character's pre-baked cloud when switching human -> human, or the 3D kitten
    // particle silhouette when transforming from the cat companion into a human partner!
    const prevId: CloudId | undefined = previous?.characterId
      ? (previous.characterId as HumanModelId)
      : (options?.fromKitten !== false ? 'kitten' : undefined);
    const outgoingCloud = prevId
      ? getCachedParticleCloud(prevId, cloudUrlFor(prevId), POINTS)
      : null;
    this.particles.beginLoadingState(outgoing, a, b, cachedCloud, outgoingCloud);
  }

  /**
   * Seamless GPU particle morph between two already-cached characters (0ms load wait,
   * zero CPU sampling, 60fps starlight morph + arcane floor sigil + materialize shockwave).
   */
  morphToCached(
    id: HumanModelId,
    incoming: HumanCharacterBundle,
    previous: HumanCharacterBundle | null,
    onOutgoingDone?: () => void,
  ): void {
    this.begin(id, previous, { fromKitten: !previous, onOutgoingDone });
    this.attach(incoming);
  }

  progress(event: ProgressEvent): void {
    if (event.total > 0) this.particles.setProgress(0.04 + 0.86 * event.loaded / event.total);
  }

  /**
   * Make sure a bundle's toon/outline materials carry the transition shader hooks.
   * Used when a cached bundle is shown without running the particle morph, so the next
   * morph that uses it as the outgoing model can still dissolve it.
   */
  prepare(bundle: HumanCharacterBundle): void {
    attachTransitionToHumanBundle(bundle, this.uniforms);
  }

  attach(bundle: HumanCharacterBundle): void {
    attachTransitionToHumanBundle(bundle, this.uniforms);
    this.target = bundle.root;
    bundle.root.visible = false;
    // Let the outgoing character dissolve into particles first if we are still scattering.
    if (this.particles.currentPhase !== 'scatter') {
      this.finishOutgoing();
      this.coalesce();
    }
  }

  private finishOutgoing(): void {
    if (this.outgoing) {
      this.outgoing.visible = false;
      this.outgoing = null;
    }
    const cb = this.onOutgoingDone;
    this.onOutgoingDone = null;
    cb?.();
  }

  private coalesce(): void {
    this.particles.coalesceIntoTarget(this.target!, this.colors[0], this.colors[1], this.targetCloud);
    this.uniforms.uTransMode.value = 1;
    this.uniforms.uTransProgress.value = 0;
    this.shockPhase = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    const u = this.uniforms;
    const { phase, materializeFactor } = this.particles.update(dt);
    this.fxAge += dt;
    u.uTransTime.value += dt;
    this.sigilMat.uniforms.uTime.value = this.fxAge;

    if (phase === 'scatter') {
      const sc = this.particles.scatterProgress;
      u.uTransProgress.value = sc;
      this.sigilMat.uniforms.uOpacity.value = Math.min(0.88, sc * 1.45);
      this.sigilMat.uniforms.uProgress.value = sc * 0.45;
      this.haloMesh.position.y = this.floorY + 0.06 + sc * 0.32;
      this.haloMesh.scale.setScalar(0.85 + sc * 0.25);
      this.haloMat.opacity = Math.sin(sc * Math.PI) * 0.55;
    } else if (phase === 'loading') {
      this.finishOutgoing();
      this.sigilMat.uniforms.uOpacity.value = 0.86;
      this.sigilMat.uniforms.uProgress.value = 0.5 + 0.12 * Math.sin(this.fxAge * 3.5);
      this.haloMesh.position.y = this.floorY + 0.22 + (0.5 + 0.5 * Math.sin(this.fxAge * 2.8)) * 1.25;
      this.haloMesh.scale.setScalar(0.82 + 0.14 * Math.cos(this.fxAge * 3.0));
      this.haloMat.opacity = 0.38;
      if (this.target) this.coalesce();
    } else if (phase === 'coalesce' && this.target) {
      this.finishOutgoing();
      this.target.visible = materializeFactor > 0.01;
      u.uTransProgress.value = materializeFactor;

      this.shockPhase = Math.min(1, this.shockPhase + dt * 1.85);
      this.sigilMat.uniforms.uShock.value = this.shockPhase;
      this.sigilMat.uniforms.uProgress.value = 0.5 + materializeFactor * 0.5;
      this.sigilMat.uniforms.uOpacity.value = (1 - THREE.MathUtils.smoothstep(materializeFactor, 0.38, 1.0)) * 0.92;

      // Ascending luminous halo ring sweeps smoothly from feet to crown as mesh solidifies
      this.haloMesh.position.y = this.floorY + 0.04 + materializeFactor * 1.66;
      this.haloMesh.scale.setScalar(0.96 - materializeFactor * 0.24 + Math.sin(materializeFactor * Math.PI) * 0.22);
      this.haloMat.opacity = Math.sin(materializeFactor * Math.PI) * 0.82;
    } else if (phase === 'idle') {
      this.cancel();
    }
  }

  cancel(): void {
    this.generation++;
    if (this.outgoing) {
      this.outgoing.visible = true;
      this.outgoing = null;
    }
    const cb = this.onOutgoingDone;
    this.onOutgoingDone = null;
    cb?.();
    if (this.target) {
      this.target.visible = true;
      this.target = null;
    }
    this.targetCloud = null;
    this.uniforms.uTransMode.value = 0;
    this.fxGroup.visible = false;
    this.sigilMat.uniforms.uOpacity.value = 0;
    this.haloMat.opacity = 0;
    this.particles.hide();
  }

  dispose(): void {
    this.cancel();
    this.particles.dispose();
    this.sigilMesh.geometry.dispose();
    this.sigilMat.dispose();
    this.haloMesh.geometry.dispose();
    this.haloMat.dispose();
    this.fxGroup.removeFromParent();
  }
}
