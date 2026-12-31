import type * as THREE from 'three';
import type { HumanModelId } from '../data/human-catalogue.ts';
import type { HumanCharacterBundle } from '../human-toon-shader.ts';
import { attachTransitionToHumanBundle, createTransitionUniforms } from './avatar-transition.ts';
import { humanStageThemes } from './human-stage.ts';
import { loadPrebakedParticleCloud, ParticleMorphLoader } from './particle-morph-loader.ts';
import { resolveModelAssetUrl } from '../model-assets.ts';

// Use each baked sample once. The larger lab view can still request extra points.
const POINTS = 10_000;

export class HumanLoading {
  private readonly uniforms = createTransitionUniforms();
  private readonly particles: ParticleMorphLoader;
  private generation = 0;
  private outgoing: THREE.Object3D | null = null;
  private target: THREE.Object3D | null = null;
  private colors: readonly [string, string, string] = humanStageThemes.keqing;

  constructor(scene: THREE.Scene, floorY = 0) {
    this.particles = new ParticleMorphLoader(scene, POINTS, floorY);
  }

  get active(): boolean {
    return this.particles.isActive;
  }

  begin(id: HumanModelId, previous: HumanCharacterBundle | null): void {
    const outgoing = previous?.root.visible ? previous.root : null;
    this.cancel();
    this.outgoing = outgoing;
    this.colors = humanStageThemes[id];
    const [a, b] = this.colors;
    const u = this.uniforms;
    u.uTransColorA.value.set(a);
    u.uTransColorB.value.set(b);
    u.uTransStyle.value = 2;
    u.uTransMode.value = outgoing ? -1 : 0;
    u.uTransProgress.value = 0;
    const generation = this.generation;
    // The GLB and optional silhouette load independently. A slow/missing cloud never blocks the mesh.
    void loadPrebakedParticleCloud(id, resolveModelAssetUrl(`/human-models/clouds/${id}.pcloud`), POINTS).then(cloud => {
      if (cloud && generation === this.generation && this.active && this.particles.currentPhase !== 'coalesce') {
        this.particles.setTargetProxyCloud(cloud);
      }
    });
    this.particles.beginLoadingState(outgoing, a, b);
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
    this.outgoing = null;
    this.target = bundle.root;
    bundle.root.visible = false;
    // A cache hit can finish before the old character has dispersed.
    if (this.particles.currentPhase !== 'scatter') this.coalesce();
  }

  private coalesce(): void {
    this.particles.coalesceIntoTarget(this.target!, this.colors[0], this.colors[1]);
    this.uniforms.uTransMode.value = 1;
    this.uniforms.uTransProgress.value = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    const u = this.uniforms;
    const { phase, materializeFactor } = this.particles.update(dt);
    u.uTransTime.value += dt;
    if (phase === 'scatter') {
      u.uTransProgress.value = this.particles.scatterProgress;
    } else if (phase === 'loading') {
      if (this.outgoing) this.outgoing.visible = false;
      if (this.target) this.coalesce();
    } else if (phase === 'coalesce' && this.target) {
      this.target.visible = materializeFactor > 0.01;
      u.uTransProgress.value = materializeFactor;
    } else if (phase === 'idle') {
      this.cancel();
    }
  }

  cancel(): void {
    this.generation++;
    if (this.outgoing) this.outgoing.visible = true;
    if (this.target) this.target.visible = true;
    this.outgoing = this.target = null;
    this.uniforms.uTransMode.value = 0;
    this.particles.hide();
  }

  dispose(): void {
    this.cancel();
    this.particles.dispose();
  }
}
