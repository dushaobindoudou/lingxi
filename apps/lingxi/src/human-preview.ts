import { HumanLoading } from './fx/human-loading.ts';
import { prewarmHumanBundle } from './human-prewarm.ts';
import { HumanStageFx } from './fx/human-stage.ts';
import { HumanBodyRain3D } from './fx/human-body-rain.ts';
import { HumanUltimateFx3D } from './fx/human-ultimate-fx.ts';
import { fxMusic } from './fx/fx-music.ts';
import { toggleHoseHem } from './silk/cuff.ts';
import { cuffTop } from './silk/tear-profile.ts';
import { FabricPullSpring, InteractionEscalator, getHumanFuryLine, pickHumanZone, reactionForZone, silkSfx } from './human-interactions.ts';
import { CLOTH_FURY_ON_PULL, playClothFury } from './fx/cloth-fury-fx.ts';
import { WardrobeGesture, coveredAt } from './wardrobe-gesture.ts';
import { RainOverlay, rainEnabled, rainParamsFromLooks } from './human-rain.ts';
import { GroundContact, type LookTarget } from './human-contact.ts';
// Live Anime Toon 3D preview stage for the management window (Home Hero, Characters, Play).
//
// Uses the exact same Silk & Shade cel/toon shader and procedural skeletal animator as the
// desktop companion renderer (`human-renderer.ts`), so what you preview and customize in
// the main interface matches the desktop companion 1:1.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HumanModelId } from './data/human-catalogue.ts';
import {
  upgradeGltfToAnimeToon,
  type HumanCharacterBundle,
  type HumanLookState,
} from './human-toon-shader.ts';
import { HumanRigAnimator } from './human-rig-animator.ts';
import { resolveModelAssetUrl } from './model-assets.ts';

export type HumanPreviewStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface HumanPreviewOptions {
  /** Drag horizontally / vertically to turn the character. */
  interactive?: boolean;
  /** Gentle idle sway so the character feels alive even when not dragged. */
  sway?: boolean;
  /** Subtle pointer look-at while hovering over the stage. */
  gaze?: boolean;
  /** Initial framing preset: 'upper' for half-body select card, 'full' for lightbox/showcase. */
  initialFocus?: 'full' | 'upper' | 'legs';
  onCuff?: (heights:string)=>void;
  onDamage?: (tears:string)=>void;
  onPick?: (target: LookTarget) => void;
  onStatus?: (status: HumanPreviewStatus, model: HumanModelId) => void;
  /** Fired when a cloth pull snaps: deliver the angry one-liner. */
  onFury?: (line: string) => void;
}

export const HUMAN_MODEL_URL: Record<HumanModelId, string> = {
  keqing: '/human-models/keqing.glb',
  huangquan: '/human-models/huangquan.glb',
  jinliu: '/human-models/jinliu.glb',
  yaemiko: '/human-models/yaemiko.glb',
  raiden: '/human-models/raiden.glb',
  furina: '/human-models/furina.glb',
};

const FOV = 22;
const loader = new GLTFLoader();

export class HumanPreview {
  private readonly container: HTMLElement;
  private readonly stage: HTMLDivElement;
  private readonly options: HumanPreviewOptions;
  private readonly renderer: THREE.WebGLRenderer | null = null;
  private readonly scene: THREE.Scene | null = null;
  private readonly camera: THREE.PerspectiveCamera | null = null;
  private readonly pivot = new THREE.Group();
  private readonly resizeObserver: ResizeObserver;

  private contact?: GroundContact;
  private shadows: HTMLElement[] = [];
  private currentId: HumanModelId | null = null;
  private currentBundle: HumanCharacterBundle | null = null;
  /**
   * Upgraded character bundles paired with their initialized animator, grounding sampler and
   * measured framing box. Keeping all 6 companions hot makes roster cycling instantaneous and
   * avoids re-running HumanRigAnimator (which previously compounded Keqing's leg scaling and
   * captured mid-pose bones as restQuats) or recompiling shaders.
   */
  private readonly bundleCache = new Map<
    HumanModelId,
    {
      bundle: HumanCharacterBundle;
      animator: HumanRigAnimator;
      contact: GroundContact;
      modelSize: THREE.Vector3;
      centerOffset: THREE.Vector3;
    }
  >();
  private static readonly BUNDLE_CACHE_LIMIT = 6;
  private currentAnimator: HumanRigAnimator | null = null;
  private currentLooks: HumanLookState = {};
  private cachedRainParams = rainParamsFromLooks({});
  private status: HumanPreviewStatus = 'idle';
  private token = 0;
  private raf = 0;
  private windowFocused = typeof document !== 'undefined' ? document.hasFocus() : true;
  private lastRenderAt = 0;
  private readonly intersectionObserver: IntersectionObserver | null = null;
  private readonly visibilityObserver: MutationObserver | null = null;
  private inViewport = true;
  private time = 0;
  private lastFrame = 0;
  private yaw = 0;
  private idleYaw = 0;
  private targetYaw = 0;
  private zoom = 1;
  private targetZoom = 1;
  private panY = 0;
  private targetPanY = 0;
  private paused = false;
  private readonly stageFx=new HumanStageFx();
  private gazeX = 0;
  private gazeY = 0;
  private dragging = false;
  private fabric = new FabricPullSpring();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly localPull = new THREE.Vector3();
  private zoneEscalator = new InteractionEscalator(6500);
  private hit: ReturnType<typeof pickHumanZone> = null;
  private clickTimer: ReturnType<typeof setTimeout> | null = null;
  private pointerId: number | null = null;
  private lastPointer = { x: 0, y: 0 };
  private gesture: WardrobeGesture | null = null;
  private readonly gripHint = document.createElement('span');
  private readonly morph: HumanLoading | null = null;
  private readonly loader = document.createElement('div');
  private readonly onBlur=()=>{ this.windowFocused = false; this.cancelGesture(); };
  private readonly onFocus=()=>{ this.windowFocused = true; this.wake(); };
  private readonly onVisibilityChange=()=>{ if (!document.hidden) this.wake(); else this.sleep(); };
  private cancelGesture() {
    this.gesture?.finish(true);
    this.fabric.cancel();
    this.gesture=null;
    this.dragging=false;
    this.pointerId=null;
    this.hit=null;
    this.container.classList.remove('is-dragging');
    this.gripHint.hidden=true;
    if(this.clickTimer)clearTimeout(this.clickTimer);
    this.clickTimer=null;
  }
  private modelSize = new THREE.Vector3(0.75, 1.65, 0.55);
  private cameraDistance = 4.8;
  private rain: RainOverlay | null = null;
  private bodyRain3D: HumanBodyRain3D | null = null;
  private ultimateFx3D: HumanUltimateFx3D | null = null;
  private disposed = false;

  constructor(container: HTMLElement, options: HumanPreviewOptions = {}) {
    this.container = container;
    this.options = options;
    this.stage = document.createElement('div');
    this.stage.className = 'hp-stage';
    this.gripHint.className='grip-hint';
    this.gripHint.hidden=true;
    this.stage.appendChild(this.gripHint);
    this.shadows = [0,1].map(() => {
      const el = document.createElement('i');
      el.className = 'sole-shadow';
      el.hidden = true;
      this.stage.appendChild(el);
      return el;
    });
    container.appendChild(this.stage);
    this.loader.className = 'cat-live-loader stage-loader';
    this.loader.setAttribute('aria-hidden', 'true');
    this.loader.innerHTML = '<span></span>';
    this.loader.hidden = true;
    container.appendChild(this.loader);

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor(0x000000, 0);
      renderer.debug.checkShaderErrors = import.meta.env.DEV && import.meta.env.VITE_SHADER_DEBUG !== '0';
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.domElement.className = 'hp-canvas';
      this.stage.appendChild(renderer.domElement);
      this.stageFx.mount(this.stage);
      this.renderer = renderer;
      this.rain = new RainOverlay(this.stage);

      const scene = new THREE.Scene();
      scene.add(this.pivot);
      this.bodyRain3D = new HumanBodyRain3D(scene);
      this.ultimateFx3D = new HumanUltimateFx3D(scene);
      this.ultimateFx3D.setScreenAnchorProvider(() => {
        const rect = renderer.domElement.getBoundingClientRect();
        return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.46 };
      });
      this.scene = scene;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.morph = new HumanLoading(scene, -0.815);
      }

      const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 40);
      camera.position.set(0, 0, 4.8);
      camera.lookAt(0, 0, 0);
      this.camera = camera;
    } catch (error) {
      console.warn('[lingxi-human-preview] WebGL unavailable', error);
      this.setStatus('error');
    }

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.disposed) {
        this.resize();
        if (this.isVisible()) this.wake();
      }
    });
    this.resizeObserver.observe(this.container);
    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver((entries) => {
        this.inViewport = entries.some((e) => e.isIntersecting);
        if (this.inViewport && this.isVisible()) this.wake();
        else if (!this.inViewport) this.sleep();
      });
      this.intersectionObserver.observe(this.container);
    }
    if (typeof MutationObserver !== 'undefined') {
      this.visibilityObserver = new MutationObserver(() => {
        if (this.isVisible()) this.wake();
        else this.sleep();
      });
      this.visibilityObserver.observe(this.container, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
    }
    window.addEventListener('focus', this.onFocus);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    if (this.options.interactive) this.attachPointerControls();
    this.wake();
  }

  private wake(): void {
    if (this.disposed || this.raf || !this.renderer) return;
    if (!this.isVisible()) return;
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private sleep(): void {
    if (!this.raf) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** Load (or keep) the given character and apply its current look options. */
  show(model: HumanModelId, looks?: HumanLookState, force = false): void {
    if (this.disposed || !this.renderer) return;
    if (looks) {
      this.currentLooks = { ...looks };
      this.cachedRainParams = rainParamsFromLooks(this.currentLooks);
    }
    this.wake();
    if (!force && this.currentId === model && (this.status === 'ready' || this.status === 'loading')) {
      if (this.currentBundle && looks) this.currentBundle.applyLook(this.currentLooks);
      return;
    }
    // Re-opening a cached character: swap synchronously, no network / decode / repair / compile.
    const cached = !force ? this.bundleCache.get(model) : undefined;
    if (cached && this.tryShowCached(model, cached)) return;
    this.cancelGesture();
    this.fabric = new FabricPullSpring();
    this.currentId = model;
    const token = ++this.token;
    this.setStatus('loading');
    this.stageFx.clear();
    this.morph?.begin(model, this.currentBundle);
    if (!this.morph) this.container.classList.add('is-swapping');

    loader.load(
      resolveModelAssetUrl(HUMAN_MODEL_URL[model]),
      async (gltf) => {
        if (this.disposed || token !== this.token) return;
        try {
          const bundle = await upgradeGltfToAnimeToon(gltf, model);
          if (this.disposed || token !== this.token) {
            bundle.dispose();
            return;
          }
          bundle.applyLook(this.currentLooks);
          // Patch + prewarm shaders while the particle state is on screen so the
          // particle -> solid handoff never stalls on program links / pick variants.
          this.morph?.prepare(bundle);
          if (this.renderer && this.camera) {
            await prewarmHumanBundle(this.renderer, this.camera, bundle, Boolean(this.options.interactive));
          }
          if (this.disposed || token !== this.token) {
            bundle.dispose();
            return;
          }
          this.attachBundle(bundle);
          if (this.morph) {
            this.pivot.rotation.y = 0;
            this.contact?.alignAndMeasure(this.pivot, bundle.root, -this.modelSize.y * .505);
            this.morph.attach(bundle);
          }
          this.container.classList.remove('is-swapping');
          this.setStatus('ready');
          this.wake();
        } catch (err) {
          if (this.disposed || token !== this.token) return;
          console.warn('[lingxi-human-preview] toon upgrade failed', model, err);
          this.container.classList.remove('is-swapping');
          this.setStatus('error');
        }
      },
      event => {
        if (!this.disposed && token === this.token) this.morph?.progress(event);
      },
      (error) => {
        if (this.disposed || token !== this.token) return;
        console.warn('[lingxi-human-preview] model load failed', model, error);
        this.container.classList.remove('is-swapping');
        this.setStatus('error');
      },
    );
  }

  /** Retry loading if the current character previously failed (e.g. while cloud sync was in flight). */
  retryIfError(): void {
    if (this.disposed || !this.currentId || this.status !== 'error') return;
    this.show(this.currentId, this.currentLooks, true);
  }

  /** Invalidate cached bundle for a freshly synced model and reload it if currently active & errored. */
  handleSyncedModel(model: HumanModelId): void {
    if (this.disposed) return;
    const cached = this.bundleCache.get(model);
    if (cached && this.currentId !== model) {
      try { cached.bundle.dispose(); } catch { /* ignore */ }
      this.bundleCache.delete(model);
    }
    if (this.currentId === model && this.status === 'error') {
      this.show(model, this.currentLooks, true);
    }
  }

  /**
   * Synchronously display an already-upgraded bundle + animator + grounding entry.
   * Returns false if the cached entry is unusable (caller falls back to normal GLB load).
   */
  private tryShowCached(
    model: HumanModelId,
    entry: {
      bundle: HumanCharacterBundle;
      animator: HumanRigAnimator;
      contact: GroundContact;
      modelSize: THREE.Vector3;
      centerOffset: THREE.Vector3;
    },
  ): boolean {
    try {
      const prevBundle = this.currentBundle;
      this.cancelGesture();
      this.fabric = new FabricPullSpring();
      this.currentId = model;
      ++this.token; // invalidate any in-flight load for another character
      this.stageFx.clear();
      this.container.classList.remove('is-swapping');
      const { bundle } = entry;
      this.morph?.prepare(bundle);
      bundle.applyLook(this.currentLooks);

      if (this.morph && prevBundle !== bundle) {
        // Keep outgoing mesh visible briefly while it dissolves into particles, then detach it.
        const shouldKeepPrev = Boolean(prevBundle && prevBundle.root.parent === this.pivot);
        if (shouldKeepPrev && prevBundle) {
          this.morph.prepare(prevBundle);
        }
        this.attachCachedEntry(entry, shouldKeepPrev);
        this.pivot.rotation.y = 0;
        this.contact?.alignAndMeasure(this.pivot, bundle.root, -this.modelSize.y * .505);
        this.morph.morphToCached(
          model,
          bundle,
          shouldKeepPrev ? prevBundle : null,
          shouldKeepPrev && prevBundle
            ? () => {
                if (this.currentBundle !== prevBundle && prevBundle.root.parent === this.pivot) {
                  this.pivot.remove(prevBundle.root);
                }
              }
            : undefined,
        );
      } else {
        this.morph?.cancel();
        bundle.root.visible = true;
        this.attachCachedEntry(entry, false);
        this.pivot.rotation.y = 0;
        this.contact?.alignAndMeasure(this.pivot, bundle.root, -this.modelSize.y * .505);
      }
      this.setStatus('ready');
      this.wake();
      return true;
    } catch (err) {
      console.warn('[lingxi-human-preview] cached bundle unusable, reloading', model, err);
      if (this.currentBundle !== entry.bundle && this.bundleCache.get(model) === entry) {
        this.bundleCache.delete(model);
        try { entry.bundle.dispose(); } catch { /* already broken */ }
      }
      return false;
    }
  }

  applyLooks(looks: HumanLookState): void {
    const prev = this.currentLooks;
    const initial = Object.keys(prev).length === 0;
    this.currentLooks = { ...looks };
    this.cachedRainParams = rainParamsFromLooks(this.currentLooks);
    this.currentBundle?.applyLook(this.currentLooks);
    if (initial || !this.currentAnimator) return;
    const prevHose = prev.hosiery ?? 'black';
    const nextHose = looks.hosiery ?? 'black';
    if (prevHose !== nextHose) {
      if (nextHose === 'none' && prevHose !== 'none') {
        this.currentAnimator.playAction('stocking-take-off');
      } else if (nextHose !== 'none' && prevHose === 'none') {
        this.currentAnimator.playAction('stocking-put-on');
      }
    }
    const prevShoes = prev.shoes ?? 'on';
    const nextShoes = looks.shoes ?? 'on';
    if (prevShoes !== nextShoes) {
      this.currentAnimator.playAction(nextShoes === 'off' ? 'take-off-shoes' : 'put-on-shoes');
    }
  }

  private triggerClothFury(): void {
    if (!this.currentId) return;
    // Animator only: the full-screen FX module owns the matching soundtrack cue.
    this.currentAnimator?.playAction('cloth-fury');
    const rect = this.container.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 10) {
      playClothFury({ x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.38 }, { durationMs: 2350 });
    } else {
      playClothFury(undefined, { durationMs: 2350 });
    }
    this.options.onFury?.(getHumanFuryLine(this.currentId));
  }

  playAction(id: string): boolean {
    const ok = this.currentAnimator?.playAction(id) ?? false;
    if (ok) fxMusic.playForAction(id);
    return ok;
  }

  playExpression(name: string, holdMs?: number): boolean {
    return this.currentAnimator?.playExpression(name, holdMs) ?? false;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  resetView(): void {
    this.targetYaw = 0;
    this.targetZoom = 1;
    this.targetPanY = 0;
  }

  focusPortrait(mode: 'full' | 'upper' | 'legs', immediate = false): void {
    if (mode === 'upper') {
      this.targetZoom = 0.56;
      this.targetPanY = this.modelSize.y * 0.23;
    } else if (mode === 'legs') {
      this.targetZoom = 0.62;
      this.targetPanY = -this.modelSize.y * 0.20;
    } else {
      this.targetYaw = 0;
      this.targetZoom = 1;
      this.targetPanY = 0;
    }
    if (immediate) {
      this.zoom = this.targetZoom;
      this.panY = this.targetPanY;
    }
  }

  get modelId(): HumanModelId | null {
    return this.currentId;
  }

  dispose(): void {
    this.cancelGesture();
    this.disposed = true;
    window.removeEventListener('blur',this.onBlur);
    window.removeEventListener('focus',this.onFocus);
    document.removeEventListener('visibilitychange',this.onVisibilityChange);
    this.sleep();
    if (this.clickTimer) {
      clearTimeout(this.clickTimer);
      this.clickTimer = null;
    }
    this.resizeObserver.disconnect();
    this.intersectionObserver?.disconnect();
    this.visibilityObserver?.disconnect();
    this.rain?.dispose();
    this.rain = null;
    this.bodyRain3D?.dispose();
    this.bodyRain3D = null;
    this.ultimateFx3D?.dispose();
    this.ultimateFx3D = null;
    this.morph?.dispose();
    const cachedBundles = new Set<HumanCharacterBundle>();
    for (const entry of this.bundleCache.values()) cachedBundles.add(entry.bundle);
    this.bundleCache.clear();
    if (this.currentBundle) cachedBundles.add(this.currentBundle);
    for (const bundle of cachedBundles) {
      try { bundle.dispose(); } catch { /* already disposed */ }
    }
    this.currentBundle = null;
    this.currentAnimator = null;
    this.renderer?.dispose();
    this.stageFx.dispose();
    this.stage.remove();
    this.loader.remove();
  }

  private setStatus(status: HumanPreviewStatus): void {
    this.status = status;
    this.container.dataset.previewStatus = status;
    this.container.classList.toggle('is-ready', status === 'ready');
    this.container.classList.toggle('is-error', status === 'error');
    this.loader.hidden = status !== 'loading' || !!this.morph;
    if (status === 'error') {
      this.morph?.cancel();
      this.renderer?.clear();
    }
    if (this.currentId) this.options.onStatus?.(status, this.currentId);
  }

  private rememberBundle(entry: {
    bundle: HumanCharacterBundle;
    animator: HumanRigAnimator;
    contact: GroundContact;
    modelSize: THREE.Vector3;
    centerOffset: THREE.Vector3;
  }): void {
    const id = entry.bundle.characterId as HumanModelId;
    this.bundleCache.delete(id);
    this.bundleCache.set(id, entry);
    for (const [key, item] of this.bundleCache) {
      if (this.bundleCache.size <= HumanPreview.BUNDLE_CACHE_LIMIT) break;
      if (item.bundle === this.currentBundle) continue;
      this.bundleCache.delete(key);
      try { item.bundle.dispose(); } catch { /* stale GPU resources */ }
    }
  }

  private attachCachedEntry(entry: {
    bundle: HumanCharacterBundle;
    animator: HumanRigAnimator;
    contact: GroundContact;
    modelSize: THREE.Vector3;
    centerOffset: THREE.Vector3;
  }, keepPrev = false): void {
    const { bundle, animator, contact, modelSize, centerOffset } = entry;
    if (!keepPrev && this.currentBundle && this.currentBundle !== bundle) {
      this.pivot.remove(this.currentBundle.root);
    }
    animator.resetForReuse();
    bundle.root.position.copy(centerOffset);
    bundle.root.visible = !keepPrev;
    animator.update({ dt: 0, gazeX: 0, gazeY: 0, walkAmount: 0, walkPhase: 0, voiceOpen: 0, dragged: false });
    bundle.root.updateMatrixWorld(true);
    this.modelSize.copy(modelSize);
    this.pivot.add(bundle.root);
    this.contact = contact;
    this.currentBundle = bundle;
    this.currentAnimator = animator;
    this.rememberBundle(entry);
    if (this.options.interactive && this.renderer && this.camera) bundle.preparePicking(this.renderer, this.camera);
    this.stageFx.entrance(animator);
    this.yaw = 0;
    this.targetYaw = 0;
    this.resize();
    if (this.options.initialFocus && this.options.initialFocus !== 'full') {
      this.focusPortrait(this.options.initialFocus, true);
    } else {
      this.zoom = 1;
      this.targetZoom = 1;
      this.panY = 0;
      this.targetPanY = 0;
    }
  }

  private attachBundle(bundle: HumanCharacterBundle): void {
    if (this.currentBundle && this.currentBundle !== bundle) {
      this.pivot.remove(this.currentBundle.root);
    }
    // A cached bundle keeps the centering offset from its previous attach; re-measure from 0.
    bundle.root.position.set(0, 0, 0);
    bundle.root.visible = true;
    const animator = new HumanRigAnimator(bundle);
    // Run one zero-dt update so relaxed bind-pose (e.g. Keqing) is factored into the bounding box
    animator.update({ dt: 0, gazeX: 0, gazeY: 0, walkAmount: 0, walkPhase: 0, voiceOpen: 0, dragged: false });
    bundle.root.updateMatrixWorld(true);

    // Measure visible geometry only (exclude hidden Furina_EffectHair / EyeStar from framing)
    const box = new THREE.Box3();
    bundle.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.visible || m.name === 'contact_shadow_disc' || m.name.endsWith('_outline')) return;
      m.geometry.computeBoundingBox();
      if (m.geometry.boundingBox) {
        const mb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
        box.union(mb);
      }
    });
    if (box.isEmpty()) box.setFromObject(bundle.root);

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const centerOffset = new THREE.Vector3(-center.x, -center.y, -center.z);
    bundle.root.position.copy(centerOffset);
    this.modelSize.set(
      Math.max(0.45, Math.min(1.15, size.x)),
      Math.max(1.25, Math.min(2.05, size.y)),
      Math.max(0.35, Math.min(0.95, size.z)),
    );
    this.pivot.add(bundle.root);
    const disc = bundle.root.getObjectByName('contact_shadow_disc');
    if (disc) disc.visible = false;
    const contact = new GroundContact(bundle.root);
    this.contact = contact;
    this.currentBundle = bundle;
    this.rememberBundle({
      bundle,
      animator,
      contact,
      modelSize: this.modelSize.clone(),
      centerOffset,
    });
    if (this.options.interactive && this.renderer && this.camera) bundle.preparePicking(this.renderer,this.camera);
    this.currentAnimator = animator;
    this.stageFx.entrance(animator);
    this.yaw = 0;
    this.targetYaw = 0;
    this.resize();
    if (this.options.initialFocus && this.options.initialFocus !== 'full') {
      this.focusPortrait(this.options.initialFocus, true);
    } else {
      this.zoom = 1;
      this.targetZoom = 1;
      this.panY = 0;
      this.targetPanY = 0;
    }
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width < 2 || height < 2) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const vFov = THREE.MathUtils.degToRad(FOV);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const fitHeight = this.modelSize.y * 1.16;
    const fitWidth = Math.max(this.modelSize.x, this.modelSize.z) * 1.16;
    const distHeight = fitHeight / 2 / Math.tan(vFov / 2);
    const distWidth = fitWidth / 2 / Math.tan(hFov / 2);
    this.cameraDistance = Math.max(distHeight, distWidth, 0.8);
    this.camera.position.set(0, 0.02, this.cameraDistance);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.rain?.resize();
  }

  private isVisible(): boolean {
    return (
      !document.hidden &&
      this.inViewport &&
      !this.container.hidden &&
      this.container.offsetParent !== null &&
      this.container.clientWidth > 1 &&
      this.container.clientHeight > 1
    );
  }

  private attachPointerControls(): void {
    const el = this.stage;
    let downX = 0, downY = 0, moved = false;
    el.addEventListener('contextmenu', e=>e.preventDefault());
    const showGrip=(event:PointerEvent)=>{
      const text=this.gesture?.hint;
      this.gripHint.hidden=!text;
      if(!text)return;
      const rect=el.getBoundingClientRect();
      this.gripHint.textContent=text;
      this.gripHint.style.left=THREE.MathUtils.clamp(event.clientX-rect.left,85,rect.width-85)+'px';
      this.gripHint.style.top=Math.max(8,event.clientY-rect.top-49)+'px';
    };
    const updateGesture=(event:PointerEvent)=>{
      const dx=event.clientX-downX, dy=event.clientY-downY;
      if(Math.hypot(dx,dy)>4)moved=true;
      this.gesture?.move(dx,dy);
      showGrip(event);
    };
    el.addEventListener('pointerdown', (event) => {
      if (this.dragging || (event.button !== 0 && event.button !== 2)) return;
      const rect = el.getBoundingClientRect();
      this.hit = event.button === 0 && this.currentBundle && this.camera && this.status === 'ready'
        ? pickHumanZone(this.currentBundle.root,this.camera,
          (event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height, this.renderer, this.currentBundle.pickSurface) : null;
      const hit = this.hit;
      if(hit && (this.currentAnimator?.cue?.bpm || this.currentAnimator?.cue?.id==='entrance'))this.currentAnimator.cancelAction();
      if(this.clickTimer)clearTimeout(this.clickTimer);
      this.clickTimer=null;
      if(hit && hit.zone!=='head' && this.currentBundle && this.camera){
        // Pixel length of 1.65 metres on the plane through the hit, including zoom.
        const depth=-hit.worldPoint.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
        const height=1.65*rect.height/(2*depth*Math.tan(THREE.MathUtils.degToRad(FOV/2)));
        this.gesture=new WardrobeGesture(hit,this.currentBundle,this.currentLooks,this.fabric,height);
        showGrip(event);
      }
      downX = event.clientX;
      downY = event.clientY;
      moved = false;
      this.dragging = true;
      this.pointerId = event.pointerId;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      el.setPointerCapture(event.pointerId);
      this.container.classList.add('is-dragging');
      event.preventDefault();
    });
    el.addEventListener('pointermove', (event) => {
      const rect = el.getBoundingClientRect();
      if (this.options.gaze !== false && rect.width > 0 && rect.height > 0) {
        const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
        this.gazeX = THREE.MathUtils.clamp(nx, -1, 1);
        this.gazeY = THREE.MathUtils.clamp(ny, -1, 1);
      }
      if (!this.dragging || event.pointerId !== this.pointerId) return;
      updateGesture(event);
      if(this.hit)return;
      const dx = event.clientX - this.lastPointer.x;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      // 只允许左右转（偏航）；竖直拖动不再让角色前后倾倒。
      this.targetYaw += dx * 0.012;
    });
    el.addEventListener('pointerleave', () => {
      this.gazeX = 0;
      this.gazeY = 0;
    });
    const hemSide = (hit: { zone: string; stockW: number; stockY: number } | null) => {
      const hem = this.currentBundle?.getHoseHem();
      if (!hit || hit.zone !== 'hosiery' || !hem || this.currentLooks.hosiery === 'none') return null;
      const index = hit.stockW > 0 ? 0 : 1;
      const cap = this.currentLooks.knitPattern === 'thigh' ? cuffTop : hem.top;
      const current = Math.min(index === 0 ? hem.a : hem.b, cap);
      // On the hem itself, or on a leg that is already bare (hem 0) so it can be pulled back on.
      return current <= 0.001 || Math.abs(current - hit.stockY) < 0.07 ? { index, current, cap } : null;
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== this.pointerId) return;
      if(event.type!=='pointerup'){this.cancelGesture();return;}
      updateGesture(event);
      this.dragging=false;
      this.pointerId=null;
      this.container.classList.remove('is-dragging');
      this.gripHint.hidden=true;
      const hit=this.hit;
      this.hit=null;
      const result=this.gesture?.finish();
      this.gesture=null;
      if(!hit||!this.currentId)return;
      if(moved){
        if(result?.shoes)this.options.onPick?.('shoes');
        if(result?.cuffHeights)this.options.onCuff?.(result.cuffHeights);
        if(result?.snapped){
          if (CLOTH_FURY_ON_PULL) this.triggerClothFury();
          else this.playAction('fabric-react');
        }
        if(result?.tears)this.options.onDamage?.(result.tears);
        return;
      }
      const reaction = reactionForZone(this.currentId, hit.zone, this.zoneEscalator.hit(hit.zone));
      // A click on the hem band belongs to the stocking-hem gesture (drag / double-click to
      // toggle that leg), never to the wear toggle.
      if (hit.zone === 'hosiery' && hemSide(hit)) return;
      if (hit.zone === 'hosiery') {
        // Wait out the double-click window so a double-click on a leg can restore its
        // stocking without the first click toggling the hosiery wear state.
        if (this.clickTimer) clearTimeout(this.clickTimer);
        const pendingHit = hit;
        this.clickTimer = setTimeout(() => {
          this.clickTimer = null;
          this.fireClick(pendingHit, reaction);
        }, 260);
        return;
      }
      this.fireClick(hit, reaction);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture',end);
    el.addEventListener('wheel', (event) => {
      event.preventDefault();
      const delta = event.deltaY > 0 ? 0.08 : -0.08;
      this.targetZoom = THREE.MathUtils.clamp(this.targetZoom + delta, 0.42, 1.35);
    }, { passive: false });
    el.addEventListener('dblclick', (event) => {
      if (this.clickTimer) {
        clearTimeout(this.clickTimer);
        this.clickTimer = null;
      }
      const rect = el.getBoundingClientRect();
      const hit = this.status === 'ready' && this.currentBundle && this.camera
        ? pickHumanZone(this.currentBundle.root, this.camera,
            ((event.clientX - rect.left) * 2) / rect.width - 1,
            1 - ((event.clientY - rect.top) * 2) / rect.height, this.renderer, this.currentBundle.pickSurface)
        : null;
      const side = hemSide(hit);
      const hem = this.currentBundle?.getHoseHem();
      if (side && hit && hem) {
        const next = toggleHoseHem([hem.a, hem.b], hit.stockW, side.cap);
        silkSfx.play(next[side.index] === 0 ? 'release' : 'pinch', 0.3);
        this.options.onCuff?.(next.map((v) => v.toFixed(5)).join(','));
        return;
      }
      this.resetView();
    });
  }

  private fireClick(
    hit: NonNullable<ReturnType<typeof pickHumanZone>>,
    reaction: ReturnType<typeof reactionForZone>,
  ): void {
    if(hit.zone==='hosiery' && this.currentBundle && !coveredAt(hit,this.currentBundle,this.currentLooks)){
      if(this.currentLooks.hosiery==='none')this.options.onPick?.('hosiery');
      return;
    }
    if (hit.zone === 'shoes') {
      const nextOff = this.currentLooks.shoes !== 'off';
      this.playAction(nextOff ? 'take-off-shoes' : 'put-on-shoes');
      this.currentAnimator?.playExpression(nextOff ? '害羞' : '开心', 2600);
    } else {
      this.playAction(reaction.action);
      this.currentAnimator?.playExpression(reaction.expression, 2200);
    }
    if (hit.zone !== 'head') this.options.onPick?.(hit.zone === 'torso' ? 'palette' : hit.zone);
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    if (this.disposed) return;
    if (!this.isVisible()) {
      this.lastFrame = now;
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
    if (!this.renderer || !this.scene || !this.camera || (!this.currentBundle && !this.morph?.active)) return;
    // Throttle background unfocused Studio window to ~20fps so it does not compete with desktop rendering.
    if (!this.windowFocused && !this.morph?.active && now - this.lastRenderAt < 50) return;
    this.lastRenderAt = now;
    const elapsed=Math.min(.25,Math.max(0,(now-this.lastFrame)/1000))||0;
    const dt=Math.min(.05,elapsed);
    this.lastFrame = now;
    this.morph?.update(elapsed);
    if (!this.currentBundle?.root.visible) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (!this.paused) this.time += dt;
    const prevYaw = this.yaw;
    const k = Math.min(1, dt * 10);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.zoom += (this.targetZoom - this.zoom) * k;
    this.panY += (this.targetPanY - this.panY) * k;
    const turnVelocity = dt > 0.001 ? (this.yaw - prevYaw) / dt : 0;

    const dist = this.cameraDistance * this.zoom;
    this.camera.position.set(0, 0.02 + this.panY, dist);
    this.camera.lookAt(0, this.panY, 0);

    const windNum = Number(this.currentLooks.wind);
    const windU = THREE.MathUtils.clamp((Number.isFinite(windNum) ? windNum : 45) / 100, 0, 1);
    const windStrength = windU <= 0.04 ? 0 : windU * windU * 1.45;

    const pull = this.fabric.step(dt);
    const delta = this.localPull.copy(pull.displacement).applyAxisAngle(this.upAxis, -this.pivot.rotation.y);
    this.currentBundle?.setFabricPull(pull.origin,delta,pull.strength, this.fabric.zone === 'hosiery' ? this.fabric.leg : 0, this.fabric.active);
    this.currentAnimator?.update({
      petHeadAmount: this.hit?.zone==='head'?0.85:0,
      petHeadSide: this.gazeX,
      pullForce: this.fabric.force(delta),
      dt: this.paused ? 0 : elapsed,
      gazeX: this.dragging ? 0 : this.gazeX,
      gazeY: this.dragging ? 0 : this.gazeY,
      walkAmount: 0,
      walkPhase: 0,
      voiceOpen: 0,
      dragged: false,
      windStrength,
      turnVelocity,
    });

    // Keep the exact orientation under the pointer throughout a gesture.
    // Resume gradually so releasing cloth never snaps the entire silhouette.
    if (!this.dragging) {
      const target = this.options.sway ? Math.sin(this.time * .55) * .06 : 0;
      this.idleYaw += (target - this.idleYaw) * (1 - Math.exp(-dt * 6));
    }
    const rainOn = rainEnabled(this.currentLooks);
    const rainParams = this.cachedRainParams;
    this.rain?.setParams(rainParams);
    this.rain?.update(this.paused ? 0 : dt, rainOn);
    const spinExtra = this.currentAnimator?.extraRootYaw ?? 0;
    this.pivot.rotation.y = this.yaw + this.idleYaw + spinExtra;
    // 保持角色竖直：禁止上下（俯仰）旋转，避免整个人向前后倾倒。
    this.pivot.rotation.x = 0;
    const floorY = -this.modelSize.y * .505;
    this.contact?.align(this.pivot, this.camera, this.shadows, this.currentBundle.getShoesProgress() > .035,
      this.zoom > .96, floorY);
    if(this.contact)this.currentBundle.setShoeFloor(this.contact.floorY);
    this.bodyRain3D?.update(this.paused ? 0 : dt, rainOn, rainParams, this.currentAnimator, windStrength);
    this.ultimateFx3D?.sync(this.currentAnimator?.cue ?? null, this.paused ? 0 : dt, 0, floorY, 0);
    this.currentBundle?.renderKnitTransfer(this.renderer, this.camera);
    this.renderer.render(this.scene, this.camera);
    if(this.currentId && this.currentAnimator)this.stageFx.draw(this.currentId,this.currentAnimator,this.camera,this.renderer.domElement);
  };
}
