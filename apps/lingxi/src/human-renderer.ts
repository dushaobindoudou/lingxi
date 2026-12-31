import { HumanLoading } from './fx/human-loading.ts';
import { prewarmHumanBundle } from './human-prewarm.ts';
import { GroundContact } from './human-contact.ts';
import { HumanStageFx } from './fx/human-stage.ts';
import { HumanBodyRain3D } from './fx/human-body-rain.ts';
import { HumanUltimateFx3D } from './fx/human-ultimate-fx.ts';
import { CLOTH_FURY_ON_PULL } from './fx/cloth-fury-fx.ts';
import { fxMusic } from './fx/fx-music.ts';
import { WardrobeGesture, coveredAt, type GestureResult } from './wardrobe-gesture.ts';
import { RainOverlay, rainEnabled, rainParamsFromLooks } from './human-rain.ts';
// Desktop companion WebGL renderer for humanoid characters (Silk & Shade Anime Toon v3).
//
// Upgraded from first principles for rock-solid grounding, zero foot skating & rich 3D interactivity:
//   - Live skinned sole-vertex GroundContact alignment every frame (eliminates the 14.3cm HuangQuan
//     float & walking hover completely; only lifts off floor during true run flight phase or drag!)
//   - Live dual-foot dynamic shadows tracking each foot's lift height independently
//   - Exact 3D skeletal Raycast zone picking (head / hair / torso / hosiery / shoes)
//   - Real-time Silk & Shade elastic pinch-pull-snap fabric deformation + authentic extracted WAV SFX
//   - Live voice lip-sync reading `state.voiceOpen`, live head-petting lean-in, and smooth hit-mask throttling
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PettingRegion, Renderer, RendererCapabilities } from '../../../packages/desktop-host-contract/index.d.ts';
import {
  DEFAULT_HUMAN_MODEL,
  normalizeHumanModel,
  type HumanModelId,
} from './data/human-catalogue.ts';
import { HUMAN_MODEL_URL } from './human-preview.ts';
import { resolveModelAssetUrl } from './model-assets.ts';
import {
  upgradeGltfToAnimeToon,
  type HumanCharacterBundle,
  type HumanLookState,
} from './human-toon-shader.ts';
import {
  HUMAN_ACTIONS,
  HUMAN_EXPRESSIONS,
  HumanRigAnimator,
} from './human-rig-animator.ts';
import { HumanLocomotionEngine } from './human-locomotion.ts';
import {
  FabricPullSpring,
  InteractionEscalator,
  pickHumanZone,
  reactionForZone,
  silkSfx,
  type HumanBodyZone,
  type HumanZoneReaction,
} from './human-interactions.ts';

const FOV = 22;
const CAMERA_ELEVATION: Record<string, number> = {
  'look-up': -0.08,
  'eye-level': 0.02,
  'game': 0.09,
  'shoulder': 0.16,
  'overhead': 0.25,
  'auto': 0.07,
};

const HIT_W = 64;
const HIT_H = 96;

const loader = new GLTFLoader();

export interface HumanRendererInit {
  model?: string;
  looks?: HumanLookState;
  scale?: number;
}

export interface HumanInteractiveBridge {
  /** Raycast exact 3D body zone at a logical desktop point. */
  pickZone(point: { x: number; y: number }): { zone: HumanBodyZone; localPoint: THREE.Vector3 } | null;
  /** Play a zone-specific tap/click reaction (action + expression + persona line + fabric flick). */
  interactAt(point: { x: number; y: number }): HumanZoneReaction | null;
  /** Live gentle head-petting feedback (character nestles toward hand & blushes). */
  setPetHead(amount: number, side?: number): void;
  /** Start interactive Silk & Shade fabric/hair/stocking elastic pull. */
  beginFabricPull(point: { x: number; y: number }): { zone: HumanBodyZone; anchor: { x: number; y: number } } | null;
  updateFabricPull(dx: number, dy: number): void;
  endFabricPull(cancel?:boolean): GestureResult | null;
  /** Boost wind or force raindrop sheen for humanoid interactive prop modes. */
  setPropEnvironment(opts: { breezeBoost?: number; forceRain?: boolean; sfxEnabled?: boolean }): void;
}

export type HumanDesktopRenderer = Renderer & {
  readonly ready: Promise<void>;
  readonly humanInteractive: HumanInteractiveBridge;
};

export function createHumanRenderer(
  onFailure?: (error: unknown) => void,
  initial?: HumanRendererInit,
): HumanDesktopRenderer {
  let currentModel: HumanModelId = normalizeHumanModel(initial?.model ?? DEFAULT_HUMAN_MODEL);
  let currentLooks: HumanLookState = { ...(initial?.looks ?? {}) };
  let userScale = Math.max(0.2, Number.isFinite(initial?.scale) ? initial!.scale! : 0.5);
  let perfHeightFraction: number | null = null;
  let viewportW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440;
  let viewportH = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
  let cameraPreset = 'game';
  let targetCamPitch = CAMERA_ELEVATION.game;
  let camPitch = targetCamPitch;

  let container: HTMLElement | null = null;
  let bundle: HumanCharacterBundle | null = null;
  let animator: HumanRigAnimator | null = null;
  let grounding: GroundContact | null = null;
  let loadToken = 0;
  let disposed = false;
  let needsRebuild = false;
  // Cached upgraded bundles paired with initialized animator & grounding so switching
  // back skips GLB parse, texture decode, skin repair, rig rebuild and shader compilation.
  const BUNDLE_CACHE_LIMIT = 6;
  interface CachedHumanEntry {
    bundle: HumanCharacterBundle;
    animator: HumanRigAnimator;
    grounding: GroundContact;
    modelHeight: number;
    modelWidth: number;
    centerOffset: THREE.Vector3;
  }
  const bundleCache = new Map<HumanModelId, CachedHumanEntry>();
  let cachedRainParams = rainParamsFromLooks(currentLooks);
  const _upAxis = new THREE.Vector3(0, 1, 0);
  const _localPull = new THREE.Vector3();
  let lastMaskCursorX = -9999;
  let lastMaskCursorY = -9999;

  // Interactive prop / petting / fabric state
  let gesture: WardrobeGesture | null = null;
  const fabricSpring = new FabricPullSpring();
  let petHeadAmount = 0;
  let petHeadSide = 0;
  let propBreezeBoost = 0;
  let propForceRain = false;
  let rainOverlay: RainOverlay | null = null;

  // Fitted transparent canvas following the character
  const canvas = document.createElement('canvas');
  canvas.dataset.renderStyle = 'human';
  canvas.style.position = 'absolute';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '2';
  canvas.style.willChange = 'transform';

  let webgl: THREE.WebGLRenderer | null = null;
  const scene = new THREE.Scene();
  const morph = matchMedia('(prefers-reduced-motion: reduce)').matches ? null : new HumanLoading(scene);
  const pivot = new THREE.Group();
  scene.add(pivot);
  const bodyRain3D = new HumanBodyRain3D(scene);
  const ultimateFx3D = new HumanUltimateFx3D(scene);
  const camera = new THREE.PerspectiveCamera(FOV, 2 / 3, 0.1, 40);

  // Offscreen CPU alpha mask for O(1) click-through hitTest
  const hitCanvas = document.createElement('canvas');
  hitCanvas.width = HIT_W;
  hitCanvas.height = HIT_H;
  const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true })!;
  let hitAlpha: Uint8Array | null = null;
  let lastHitMaskAt = 0;

  let canvasW = 280;
  let canvasH = 420;
  let canvasLeft = 0;
  let canvasTop = 0;
  ultimateFx3D.setScreenAnchorProvider(() => ({
    x: canvasLeft + canvasW * 0.5,
    y: canvasTop + canvasH * 0.46,
  }));
  let footAnchorY = 0.90;
  let modelHeight = 1.65;
  let modelWidth = 0.72;
  let visibleCharHeightPx = 320;
  let footOffset = 0;
  let previousContact: {left:boolean; x:number} | null = null;
  const ankleL = new THREE.Vector3(), ankleR = new THREE.Vector3();

  // Smooth desktop kinematics & foot-locked bipedal locomotion
  let pos = { x: viewportW * 0.5, y: viewportH * 0.78 };
  let lastHeadingPos: { x: number; y: number } | null = null;
  let lastMoveHeading = 0;
  const locomotion = new HumanLocomotionEngine();
  const stageFx=new HumanStageFx();
  let lastGait = 'idle';
  let voiceOpen = 0;
  let headScreen = { x: pos.x, y: pos.y - 260 };

  const _projVec = new THREE.Vector3();
  const _projHead = new THREE.Vector3();

  silkSfx.preload();

  try {
    webgl = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    webgl.setClearColor(0x000000, 0);
    // Shader error logs force a synchronous GPU diagnostic read on first use of every
    // program (~hundreds of ms across the toon/outline variants); only needed in dev.
    webgl.debug.checkShaderErrors = import.meta.env.DEV && import.meta.env.VITE_SHADER_DEBUG !== '0';
    webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    webgl.outputColorSpace = THREE.SRGBColorSpace;
    webgl.toneMapping = THREE.NoToneMapping;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      needsRebuild = true;
    });
  } catch (error) {
    onFailure?.(error);
  }

  let looksPrimed = false;
  let primedAnimator: HumanRigAnimator | null = null;
  let prevShoesLook = 'on';
  let prevHoseLook = 'black';

  function applyEffectiveLooks(): void {
    cachedRainParams = rainParamsFromLooks(currentLooks);
    if (!bundle) return;
    const merged: HumanLookState = propForceRain
      ? { ...currentLooks, raindrops: 'on' }
      : currentLooks;
    bundle.applyLook(merged);
    const shoes = currentLooks.shoes ?? 'on';
    const hose = currentLooks.hosiery ?? 'black';
    if (!looksPrimed || primedAnimator !== animator) {
      looksPrimed = true;
      primedAnimator = animator;
    } else {
      if (shoes !== prevShoesLook) {
        animator?.playAction(shoes === 'off' ? 'take-off-shoes' : 'put-on-shoes');
      }
      if (hose !== prevHoseLook) {
        if (hose === 'none' && prevHoseLook !== 'none') animator?.playAction('stocking-take-off');
        else if (hose !== 'none' && prevHoseLook === 'none') animator?.playAction('stocking-put-on');
      }
    }
    prevShoesLook = shoes;
    prevHoseLook = hose;
  }

  function computeCanvasMetrics(): void {
    const baseH = perfHeightFraction != null
      ? viewportH * perfHeightFraction
      : viewportH * (0.17 + 0.29 * Math.pow(userScale, 0.72));
    const h = Math.round(THREE.MathUtils.clamp(baseH, 200, Math.min(640, viewportH * 0.82)));
    const w = Math.round(h * 1.06);
    if (w !== canvasW || h !== canvasH) {
      canvasW = w;
      canvasH = h;
      canvas.style.width = `${canvasW}px`;
      canvas.style.height = `${canvasH}px`;
      webgl?.setSize(canvasW, canvasH, false);
      updateCameraFraming();
    }
  }

  function updateCameraFraming(): void {
    const aspect = canvasW / Math.max(1, canvasH);
    camera.aspect = aspect;
    const vFov = THREE.MathUtils.degToRad(FOV);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const fitH = modelHeight * 1.15;
    const fitW = Math.max(modelWidth, 0.82) * 1.30;
    const dist = Math.max(fitH / 2 / Math.tan(vFov / 2), fitW / 2 / Math.tan(hFov / 2), 1.45);
    const targetY = modelHeight * 0.50;
    camera.position.set(0, targetY + Math.sin(camPitch) * dist, Math.cos(camPitch) * dist);
    camera.lookAt(0, targetY, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    // Measure exact projected head-to-sole pixel height & exact ground footAnchorY!
    _projVec.set(0, 0, 0).project(camera);
    _projHead.set(0, modelHeight, 0).project(camera);
    footAnchorY = THREE.MathUtils.clamp(0.5 - _projVec.y * 0.5, 0.78, 0.96);
    const headCanvasY = THREE.MathUtils.clamp(0.5 - _projHead.y * 0.5, 0.02, 0.35);
    visibleCharHeightPx = Math.max(140, (footAnchorY - headCanvasY) * canvasH);
  }

  function applyCanvasTransform(): void {
    canvasLeft = pos.x + footOffset - canvasW * 0.5;
    canvasTop = pos.y - canvasH * footAnchorY;
    canvas.style.transform = `translate3d(${canvasLeft.toFixed(1)}px,${canvasTop.toFixed(1)}px,0)`;
    // Desktop rain overlay follows the fitted character box instead of the whole overlay window.
    rainOverlay?.setFrame(canvasLeft, canvasTop, canvasW, canvasH);
  }

  function refreshHitMask(): void {
    if (!webgl || disposed) return;
    try {
      hitCtx.globalCompositeOperation = 'copy';
      hitCtx.drawImage(canvas, 0, 0, HIT_W, HIT_H);
      const data = hitCtx.getImageData(0, 0, HIT_W, HIT_H).data;
      if (!hitAlpha) hitAlpha = new Uint8Array(HIT_W * HIT_H);
      for (let i = 0, p = 3; i < hitAlpha.length; i++, p += 4) {
        hitAlpha[i] = data[p];
      }
    } catch {
      // ignore transient context errors
    }
  }

  function rememberBundle(entry: CachedHumanEntry): void {
    const id = entry.bundle.characterId as HumanModelId;
    bundleCache.delete(id);
    bundleCache.set(id, entry);
    for (const [key, item] of bundleCache) {
      if (bundleCache.size <= BUNDLE_CACHE_LIMIT) break;
      if (item.bundle === bundle) continue;
      bundleCache.delete(key);
      try { item.bundle.dispose(); } catch { /* stale GPU resources */ }
    }
  }

  /** Install a (re)loaded bundle, re-align it and refresh every derived metric. */
  function applyLoadedBundle(
    nextBundle: HumanCharacterBundle,
    nextAnim: HumanRigAnimator,
    nextGrounding: GroundContact,
    viaMorph: boolean | 'deferred',
    cachedMetrics?: { modelHeight: number; modelWidth: number; centerOffset: THREE.Vector3 },
  ): void {
    bundle = nextBundle;
    animator = nextAnim;
    grounding = nextGrounding;
    applyEffectiveLooks();

    pivot.add(bundle.root);
    pivot.position.set(0, 0, 0);
    pivot.rotation.set(0, 0, 0);
    bundle.root.visible = !viaMorph;

    let centerOffset: THREE.Vector3;
    if (cachedMetrics) {
      nextAnim.resetForReuse();
      centerOffset = cachedMetrics.centerOffset;
      bundle.root.position.copy(centerOffset);
      nextAnim.update({ dt: 0, gazeX: 0, gazeY: 0, walkAmount: 0, walkPhase: 0, voiceOpen: 0, dragged: false });
      pivot.updateMatrixWorld(true);
      nextGrounding.alignAndMeasure(pivot, bundle.root, 0);
      modelHeight = cachedMetrics.modelHeight;
      modelWidth = cachedMetrics.modelWidth;
    } else {
      // Measure live skinned bounding dimensions (NOT raw bind-pose BBox!)
      bundle.root.position.set(0, 0, 0);
      nextAnim.update({ dt: 0, gazeX: 0, gazeY: 0, walkAmount: 0, walkPhase: 0, voiceOpen: 0, dragged: false });
      pivot.updateMatrixWorld(true);

      // Horizontally center pelvis/feet and measure true skinned height
      const headW = nextAnim.getHeadWorldPosition(new THREE.Vector3());
      nextGrounding.alignAndMeasure(pivot, bundle.root, 0);
      const centerX = (nextGrounding.footL.x + nextGrounding.footR.x) * 0.5;
      const centerZ = (nextGrounding.footL.z + nextGrounding.footR.z) * 0.5;
      centerOffset = new THREE.Vector3(-centerX, 0, -centerZ);
      bundle.root.position.copy(centerOffset);
      nextGrounding.alignAndMeasure(pivot, bundle.root, 0);
      const groundedHead = nextAnim.getHeadWorldPosition(new THREE.Vector3());
      modelHeight = THREE.MathUtils.clamp(Math.max(groundedHead.y + 0.08, headW.y), 1.38, 1.95);
      modelWidth = 0.74;
    }

    if (viaMorph === true) morph?.attach(bundle);
    stageFx.entrance(nextAnim);
    previousContact=null; footOffset=0;
    locomotion.reset(pos);
    computeCanvasMetrics();
    updateCameraFraming();
    applyCanvasTransform();
    if (webgl) {
      if (bundle.root.visible) bundle.renderKnitTransfer(webgl, camera);
      webgl.render(scene, camera);
      if (!morph?.active) refreshHitMask();
      bundle.preparePicking(webgl,camera);
    }
    rememberBundle({
      bundle,
      animator: nextAnim,
      grounding: nextGrounding,
      modelHeight,
      modelWidth,
      centerOffset,
    });
  }

  function loadModel(id: HumanModelId): Promise<void> {
    gesture?.finish(true);
    gesture=null;
    fabricSpring.cancel();
    currentModel = id;
    const token = ++loadToken;
    stageFx.clear();

    // Re-opening a cached character: skip GLB decode/compile, and play the smooth GPU starlight morph!
    const cached = !disposed ? bundleCache.get(id) : undefined;
    if (cached && cached.bundle !== bundle) {
      const prevBundle = bundle;
      try {
        morph?.prepare(cached.bundle);
        if (morph && prevBundle && prevBundle.root.parent === pivot) {
          morph.prepare(prevBundle);
          applyLoadedBundle(cached.bundle, cached.animator, cached.grounding, 'deferred', {
            modelHeight: cached.modelHeight,
            modelWidth: cached.modelWidth,
            centerOffset: cached.centerOffset,
          });
          morph.morphToCached(id, cached.bundle, prevBundle, () => {
            if (bundle !== prevBundle && prevBundle.root.parent === pivot) {
              pivot.remove(prevBundle.root);
            }
          });
        } else {
          if (prevBundle) pivot.remove(prevBundle.root);
          applyLoadedBundle(cached.bundle, cached.animator, cached.grounding, morph ? 'deferred' : false, {
            modelHeight: cached.modelHeight,
            modelWidth: cached.modelWidth,
            centerOffset: cached.centerOffset,
          });
          if (morph) morph.morphToCached(id, cached.bundle, null);
        }
        return Promise.resolve();
      } catch (error) {
        console.warn('[lingxi-human-renderer] cached bundle unusable, reloading', id, error);
        if (bundleCache.get(id) === cached) bundleCache.delete(id);
        if (prevBundle && bundle !== prevBundle && !prevBundle.root.parent) {
          pivot.add(prevBundle.root);
          bundle = prevBundle;
        }
        if (cached.bundle !== bundle) {
          try { cached.bundle.dispose(); } catch { /* already broken */ }
        }
        // Fall through to the normal load path below.
      }
    }

    morph?.begin(id, bundle);
    return new Promise<void>((resolve, reject) => {
      loader.load(
        resolveModelAssetUrl(HUMAN_MODEL_URL[id]),
        async (gltf) => {
          if (disposed || token !== loadToken) {
            resolve();
            return;
          }
          try {
            const nextBundle = await upgradeGltfToAnimeToon(gltf, id);
            if (disposed || token !== loadToken) {
              nextBundle.dispose();
              resolve();
              return;
            }
            // Patch the transition shader before anything compiles, then prewarm every
            // program (toon, outline and pick variants) while the particle state runs.
            // Otherwise the first materialize frame blocks the main thread on shader links.
            morph?.prepare(nextBundle);
            await prewarmHumanBundle(webgl, camera, nextBundle, true);
            if (disposed || token !== loadToken) {
              nextBundle.dispose();
              resolve();
              return;
            }
            const nextAnim = new HumanRigAnimator(nextBundle);
            const nextGrounding = new GroundContact(nextBundle.root);

            if (bundle) {
              pivot.remove(bundle.root);
            }
            applyLoadedBundle(nextBundle, nextAnim, nextGrounding, true);
            resolve();
          } catch (error) {
            if (disposed || token !== loadToken) { resolve(); return; }
            morph?.cancel();
            onFailure?.(error);
            reject(error);
          }
        },
        event => {
          if (!disposed && token === loadToken) morph?.progress(event);
        },
        (error) => {
          if (disposed || token !== loadToken) {
            resolve();
            return;
          }
          morph?.cancel();
          onFailure?.(error);
          reject(error);
        },
      );
    });
  }

  const ready = loadModel(currentModel);
  // Prevent unhandledrejection when boot starts directly in human form (errors still route via onFailure).
  void ready.catch(() => {});

  let wasPettingContact = false;
  let renderedFrames = 0;

  const capabilities: RendererCapabilities = {
    locomotion: true,
    facing: true,
    idleAnimation: true,
    preciseHitTest: true,
  };

  function localUV(point: { x: number; y: number }): { u: number; v: number } {
    return {
      u: (point.x - canvasLeft) / Math.max(1, canvasW),
      v: (point.y - canvasTop) / Math.max(1, canvasH),
    };
  }

  function hitTest(point: { x: number; y: number }, precise = false): boolean {
    if (morph?.active) return false;
    const { u, v } = localUV(point);
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
    if (!hitAlpha) {
      return u >= 0.24 && u <= 0.76 && v >= 0.08 && v <= 0.94;
    }
    const cx = Math.min(HIT_W - 1, Math.max(0, Math.floor(u * HIT_W)));
    const cy = Math.min(HIT_H - 1, Math.max(0, Math.floor(v * HIT_H)));
    if (precise) return hitAlpha[cy * HIT_W + cx] > 38;
    const x0 = Math.max(0, cx - 1);
    const x1 = Math.min(HIT_W - 1, cx + 1);
    const y0 = Math.max(0, cy - 1);
    const y1 = Math.min(HIT_H - 1, cy + 1);
    for (let y = y0; y <= y1; y++) {
      const row = y * HIT_W;
      for (let x = x0; x <= x1; x++) {
        if (hitAlpha[row + x] > 28) return true;
      }
    }
    return false;
  }

  function pickZoneAtPoint(point: { x: number; y: number }) {
    if (!bundle || morph?.active) return null;
    const { u, v } = localUV(point);
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const ndcX = u * 2 - 1;
    const ndcY = 1 - v * 2;
    return pickHumanZone(bundle.root, camera, ndcX, ndcY, webgl, bundle.pickSurface);
  }

  function pettingHitTest(point: { x: number; y: number }, _bellyExposed: boolean): PettingRegion | null {
    if (!hitTest(point,false)) return null;
    const picked = pickZoneAtPoint(point);
    if (picked) {
      return picked.zone === 'head' || picked.zone === 'hair' ? 'head' : 'body';
    }
    return null;
  }

  const zoneEscalator = new InteractionEscalator(6500);

  function interactAt(point: { x: number; y: number }): HumanZoneReaction | null {
    const picked = pickZoneAtPoint(point);
    if (!picked) return null;
    const zone = picked.zone;
    if(picked && picked.zone==='hosiery' && bundle && !coveredAt(picked,bundle,currentLooks))return null;
    let reaction = reactionForZone(currentModel, zone, zoneEscalator.hit(zone));
    if (zone === 'shoes') {
      const nextOff = currentLooks.shoes !== 'off';
      reaction = {
        ...reaction,
        action: nextOff ? 'take-off-shoes' : 'put-on-shoes',
        expression: (reaction.hitCount ?? 1) >= 3 ? '委屈' : nextOff ? '害羞' : '开心',
      };
    }
    animator?.playAction(reaction.action);
    animator?.playExpression(reaction.expression, 3400);
    if (picked && (zone === 'hosiery' || zone === 'hair' || zone === 'torso')) {
      const sideDir = picked.localPoint.x >= 0 ? 1 : -1;
      fabricSpring.leg = picked.stockW < 0 ? -1 : 1;
      picked.selectCloth?.();
      fabricSpring.flick(picked.materialPoint ?? picked.restPoint, zone, sideDir, picked.localPoint);
    }
    return reaction;
  }

  function boopAt(point: { x: number; y: number }): 'nose' | 'paw' | 'body' | null {
    const res = interactAt(point);
    if (!res) return null;
    if (res.zone === 'head' || res.zone === 'hair') return 'nose';
    if (res.zone === 'hosiery' || res.zone === 'shoes') return 'paw';
    return 'body';
  }

  const humanInteractive: HumanInteractiveBridge = {
    pickZone(point) {
      const picked = pickZoneAtPoint(point);
      return picked ? { zone: picked.zone, localPoint: picked.localPoint } : null;
    },
    interactAt,
    setPetHead(amount, side = 0) {
      petHeadAmount = THREE.MathUtils.clamp(amount, 0, 1);
      petHeadSide = THREE.MathUtils.clamp(side, -1, 1);
    },
    beginFabricPull(point) {
      const picked = pickZoneAtPoint(point);
      if(!picked||!bundle||picked.zone==='head')return null;
      gesture?.finish(true);
      if(animator?.cue?.bpm||animator?.cue?.id==='entrance')animator.cancelAction();
      gesture=new WardrobeGesture(picked,bundle,currentLooks,fabricSpring,visibleCharHeightPx);
      return {zone:picked.zone,anchor:{...point}};
    },
    updateFabricPull(dx,dy) {
      // Dragging cloth only deforms the cloth shell; the body stays put so the
      // garment reads as a separate layer instead of dragging the whole character.
      gesture?.move(dx,dy);
    },
    endFabricPull(cancel=false) {
      const result=gesture?.finish(cancel);
      gesture=null;
      if(result?.snapped)animator?.playAction(CLOTH_FURY_ON_PULL ? 'cloth-fury' : 'fabric-react');
      return result??null;
    },
    setPropEnvironment(opts) {
      if (typeof opts.breezeBoost === 'number') propBreezeBoost = opts.breezeBoost;
      if (typeof opts.forceRain === 'boolean' && opts.forceRain !== propForceRain) {
        propForceRain = opts.forceRain;
        applyEffectiveLooks();
      }
      if (typeof opts.sfxEnabled === 'boolean') {
        silkSfx.enabled = opts.sfxEnabled;
        fxMusic.enabled = opts.sfxEnabled;
        if (!opts.sfxEnabled) fxMusic.stop();
      }
    },
  };

  return {
    ready,
    capabilities,
    humanInteractive,
    get needsRebuild() {
      return needsRebuild;
    },
    mount(target: HTMLElement) {
      container = target;
      container.appendChild(canvas);
      stageFx.mount(container);
      rainOverlay?.dispose();
      rainOverlay = new RainOverlay(container);
      computeCanvasMetrics();
      applyCanvasTransform();
    },
    resize(width: number, height: number) {
      if (width > 0 && height > 0) {
        viewportW = width;
        viewportH = height;
        computeCanvasMetrics();
        applyCanvasTransform();
      }
    },
    setScale(scale: number) {
      userScale = Math.max(0.2, Math.min(2.0, Number.isFinite(scale) ? scale : 0.5));
      computeCanvasMetrics();
      applyCanvasTransform();
    },
    setPerformanceScale(heightFraction: number | null) {
      perfHeightFraction = heightFraction;
      computeCanvasMetrics();
      applyCanvasTransform();
    },
    setHumanModel(model: string) {
      const next = normalizeHumanModel(model);
      if (next === currentModel) return;
      hitAlpha = null;
      void loadModel(next).catch(() => {});
    },
    setHumanLooks(looks: Record<string, string>) {
      currentLooks = { ...looks };
      applyEffectiveLooks();
    },
    setCameraPreset(id: string) {
      cameraPreset = id;
      targetCamPitch = CAMERA_ELEVATION[id] ?? CAMERA_ELEVATION.game;
    },
    playAction(id: string) {
      const ok = animator?.playAction(id) ?? false;
      if (ok) fxMusic.playForAction(id);
      return ok;
    },
    cancelAction() {
      animator?.cancelAction();
      fxMusic.stop();
    },
    playExpression(name: string, holdMs?: number) {
      return animator?.playExpression(name, holdMs) ?? false;
    },
    get playingAction() {
      return animator?.playingAction ?? null;
    },
    get currentExpression() {
      return animator?.currentExpression ?? { name: '安然', held: false };
    },
    get headYaw() {
      return animator?.headYaw ?? 0;
    },
    visualPosition() {
      return { x: pos.x, y: pos.y };
    },
    headScreenPoint() {
      return { x: headScreen.x, y: headScreen.y };
    },
    screenExtent() {
      return {
        above: Math.round(canvasH * footAnchorY * 0.94),
        below: Math.round(canvasH * (1 - footAnchorY) + 10),
        halfWidth: Math.round(canvasW * 0.34),
      };
    },
    locomotionPace() {
      const base = HumanLocomotionEngine.walkPaceForHeight(visibleCharHeightPx);
      const scale = Math.hypot(Math.cos(lastMoveHeading), Math.sin(lastMoveHeading) * 0.56);
      return base * scale;
    },
    sprintPace() {
      const base = HumanLocomotionEngine.sprintPaceForHeight(visibleCharHeightPx);
      const scale = Math.hypot(Math.cos(lastMoveHeading), Math.sin(lastMoveHeading) * 0.62);
      return base * scale;
    },
    pettingHitTest,
    boopAt,
    hitTest,
    describeCapabilities() {
      const actionExpr: Record<string, string> = {
        wave: '开心', 'wink-tilt': '开心', nod: '温柔', shake: '好奇',
        bow: '温柔', cheer: '开心', think: '好奇', shy: '害羞',
        relax: '困倦', spin: '开心', 'pet-happy': '开心', 'fabric-react': '害羞',
        'take-off-shoes': '害羞', 'put-on-shoes': '开心', 'stocking-pull': '害羞',
        'stocking-take-off': '害羞', 'stocking-put-on': '温柔',
      };
      const actionCat: Record<string, string> = {
        wave: '互动', 'wink-tilt': '互动', nod: '回应', shake: '回应',
        bow: '礼仪', cheer: '情绪', think: '神态', shy: '情绪',
        relax: '休息', spin: '展示', 'pet-happy': '互动', 'fabric-react': '互动',
        'take-off-shoes': '互动', 'put-on-shoes': '互动', 'stocking-pull': '互动',
        'stocking-take-off': '互动', 'stocking-put-on': '互动',
      };
      return {
        form: 'human',
        model: currentModel,
        camera: cameraPreset,
        gait: lastGait,
        frames: renderedFrames,
        actions: HUMAN_ACTIONS.filter((a) => CLOTH_FURY_ON_PULL || a.id !== 'cloth-fury').map((a) => ({
          id: a.id,
          name: a.label,
          label: a.label,
          category: a.id.startsWith('ult-') ? '大招' : a.id.startsWith('dance-')?'舞蹈':a.id==='entrance'?'展示':actionCat[a.id] ?? '互动',
          duration: Number((a.durationMs / 1000).toFixed(1)),
          expression: a.id.startsWith('ult-')?'专注':a.id.startsWith('dance-')||a.id==='entrance'?'开心':actionExpr[a.id] ?? '安然',
          description: a.label,
          source: 'builtin',
        })),
        expressions: HUMAN_EXPRESSIONS.map((name) => ({ name, source: 'builtin' })),
        cameras: [
          { id: 'look-up', name: '仰视', elevationDeg: -5, description: '微微仰视伙伴' },
          { id: 'eye-level', name: '平视', elevationDeg: 1, description: '自然平视目光' },
          { id: 'game', name: '标准视角', elevationDeg: 5, description: '经典全身陪伴视角' },
          { id: 'shoulder', name: '俯视', elevationDeg: 9, description: '轻度俯看桌面视角' },
        ],
      };
    },
    render(state, deltaSeconds, cursor) {
      if (disposed || !webgl) return;
      // Pass real wall-clock dt (capped at 0.25s) to locomotion so low-FPS frames never inflate velocity;
      // clamp simulation dt to 0.05s for spring stability.
      const realDt = Math.min(0.25, Math.max(0.001, deltaSeconds || 0.016));
      const dt = Math.min(0.05, realDt);

      if (lastHeadingPos) {
        const hdx = state.position.x - lastHeadingPos.x;
        const hdy = state.position.y - lastHeadingPos.y;
        if (Math.hypot(hdx, hdy) > 0.25) {
          lastMoveHeading = Math.atan2(hdy, hdx);
        }
      }
      lastHeadingPos = { x: state.position.x, y: state.position.y };

      pos.x = state.position.x;
      pos.y = state.position.y;

      morph?.update(realDt);
      if (morph?.active && !bundle?.root.visible) {
        applyCanvasTransform();
        webgl.render(scene, camera);
        return;
      }

      const playing = animator?.playingAction ?? null;
      const loco = locomotion.step({
        dt: realDt,
        position: pos,
        engineState: state.state,
        facing: state.facing,
        engineSpeed: (state as { speed?: number }).speed,
        characterHeightPx: visibleCharHeightPx,
        plantOffsetPx:footOffset,
        legLengthPx: animator ? animator.legLength*visibleCharHeightPx/modelHeight : undefined,
        cursor,
        pinnedByAction: Boolean(playing && !playing.legFree) || fabricSpring.active || Boolean(gesture),
      });
      if (loco.moveBlend < 0.04) {
        lastMoveHeading = 0;
      }
      lastGait = loco.gait;

      if (Math.abs(targetCamPitch - camPitch) > 0.0005) {
        camPitch += (targetCamPitch - camPitch) * (1 - Math.exp(-dt * 7));
        updateCameraFraming();
      }

      // Live voice lip-sync: read authoritative state.voiceOpen passed from main.ts!
      const rawVoice = typeof (state as { voiceOpen?: number }).voiceOpen === 'number'
        ? (state as { voiceOpen?: number }).voiceOpen!
        : 0;
      const fallbackVoice = (window as { __LINGXI_VOICE_OPEN__?: number }).__LINGXI_VOICE_OPEN__ ?? 0;
      const speaking = Math.max(rawVoice, fallbackVoice);
      voiceOpen += (speaking - voiceOpen) * (1 - Math.exp(-dt * 20));

      let gazeX = 0;
      let gazeY = 0;
      if (cursor) {
        gazeX = THREE.MathUtils.clamp((cursor.x - pos.x) / Math.max(260, viewportW * 0.26), -1, 1);
        gazeY = THREE.MathUtils.clamp((headScreen.y - cursor.y) / Math.max(220, viewportH * 0.26), -1, 1);
      }

      // Edge-triggered petting blush: only trigger once on entering pettingContact (never clobbering
      // other expressions every frame or hanging for 900ms after release!)
      const pettingNow = Boolean(state.pettingContact);
      if (pettingNow && !wasPettingContact) {
        animator?.playExpression('害羞', 1600);
      }
      wasPettingContact = pettingNow;

      // Decay head petting smoothly if not actively fed
      if (!pettingNow) {
        petHeadAmount *= Math.exp(-dt * 5.5);
      }

      // Step Silk & Shade elastic pull spring
      const pull = fabricSpring.step(dt);

      if (animator && bundle) {
        const windNum = Number(currentLooks.wind);
        const windU = THREE.MathUtils.clamp((Number.isFinite(windNum) ? windNum : 45) / 100, 0, 1);
        const baseWind = windU <= 0.04 ? 0 : windU * windU * 1.45;
        const windStrength = baseWind + propBreezeBoost;

        const localPull = _localPull.copy(pull.displacement).applyAxisAngle(_upAxis, -pivot.rotation.y);
        animator.update({
          dt:realDt,
          gazeX,
          gazeY,
          walkAmount: loco.moveBlend,
          walkPhase: loco.phase,
          voiceOpen,
          dragged: state.state === 'dragged',
          windStrength,
          turnVelocity: loco.turnVelocity,
          locomotion: loco,
          petHeadAmount: state.pettingContact ? Math.max(0.75, petHeadAmount) : petHeadAmount,
          petHeadSide,
          pullForce: fabricSpring.force(localPull),
        });

        bundle.setFabricPull(pull.origin, localPull, pull.strength, fabricSpring.zone === 'hosiery' ? fabricSpring.leg : 0, fabricSpring.active);
        pivot.rotation.y = loco.bodyYaw + animator.extraRootYaw;
        pivot.rotation.x = 0;

        // Live skinned sole grounding: feet stay 100% glued to floor y=0 during idle/walk/stopping,
        // lifting ONLY during true run flight phase or when picked up by mouse!
        const dragged = state.state === 'dragged';
        const flightLiftMeters = dragged ? 0.09 : loco.airborneHeight * 0.065;
        if (grounding) {
          const { liftL, liftR } = grounding.alignAndMeasure(
            pivot,
            bundle.root,
            flightLiftMeters,
          );
          // Track the supporting ankle, not the lowest vertex (it jumps from heel to toe).
          // Ground samples are ordered by bind-space X. The skeleton uses
          // anatomical names, reversed for some imported rigs.
          const left = (liftL < liftR) === (animator.armLeftSign < 0);
          if(loco.moveBlend>0.75 && Math.abs(loco.turnVelocity)<1.25 &&
            Math.abs(Math.sin(loco.bodyYaw))>0.8 && Math.abs(liftL-liftR)>0.002 &&
            !dragged && flightLiftMeters<.008 && animator.getFeetRootLocalPositions(ankleL,ankleR)){
            const x = pos.x + bundle.root.localToWorld(left?ankleL:ankleR).project(camera).x*canvasW/2;
            const limit = visibleCharHeightPx*0.045;
            if(previousContact?.left===left && Math.abs(x-previousContact.x)<limit){
              footOffset = THREE.MathUtils.clamp(footOffset + previousContact.x-x,-limit,limit);
            }
            previousContact={left,x};
          }else{
            previousContact=null;
            // Carry the correction over the double-support handoff; decaying
            // it in that single frame makes the whole silhouette jump.
            const rate=flightLiftMeters>0?9:loco.moveBlend>.75?1:12;
            footOffset*=Math.exp(-realDt*rate);
          }
          bundle.setFeetShadow(
            grounding.footL,
            grounding.footR,
            liftL,
            liftR,
            grounding.floorY,
            dragged ? 0.22 : 1.0,
          );
        } else {
          bundle.setShadowHeight(dragged ? 1.0 : loco.airborneHeight);
        }

        applyCanvasTransform();
        // Exact projected head screen anchor for speech bubbles
        animator.getHeadWorldPosition(_projVec).project(camera);
        headScreen.x = canvasLeft + (_projVec.x * 0.5 + 0.5) * canvasW;
        headScreen.y = canvasTop + (0.5 - _projVec.y * 0.5) * canvasH;
      } else {
        applyCanvasTransform();
        headScreen.x = pos.x;
        headScreen.y = pos.y - canvasH * 0.78;
      }

      const rainOn = propForceRain || rainEnabled(currentLooks);
      const rainParams = cachedRainParams;
      rainOverlay?.setParams(rainParams);
      rainOverlay?.update(dt, rainOn);
      const windNumForFx = Number(currentLooks.wind);
      const windFxU = THREE.MathUtils.clamp((Number.isFinite(windNumForFx) ? windNumForFx : 45) / 100, 0, 1);
      const effWindFx = (windFxU <= 0.04 ? 0 : windFxU * windFxU * 1.45) + propBreezeBoost;
      bodyRain3D.update(dt, rainOn, rainParams, animator, effWindFx);
      ultimateFx3D.sync(animator?.cue ?? null, dt, 0, 0, 0);
      bundle?.renderKnitTransfer(webgl, camera);
      webgl.render(scene, camera);
      if(animator)stageFx.draw(currentModel,animator,camera,canvas,loco);
      renderedFrames++;
      if (morph?.active) return; // Particle pixels must never enter the click-through mask.

      // Throttle synchronous WebGL->2D getImageData readback to avoid 30Hz Metal/GPU stalls.
      const now = performance.now();
      const cursorNear = Boolean(cursor && cursor.x >= canvasLeft - 32 && cursor.x <= canvasLeft + canvasW + 32 && cursor.y >= canvasTop - 32 && cursor.y <= canvasTop + canvasH + 32);
      const cursorMoved = cursor ? (Math.abs(cursor.x - lastMaskCursorX) > 2 || Math.abs(cursor.y - lastMaskCursorY) > 2) : false;
      const maskInterval = cursorNear ? (cursorMoved ? 110 : 220) : loco.moveBlend > 0.1 ? 450 : 280;
      if (!hitAlpha || now - lastHitMaskAt > maskInterval) {
        lastHitMaskAt = now;
        if (cursor) {
          lastMaskCursorX = cursor.x;
          lastMaskCursorY = cursor.y;
        }
        refreshHitMask();
      }
    },
    dispose() {
      disposed = true;
      loadToken++;
      morph?.dispose();
      const cachedBundles = new Set<HumanCharacterBundle>();
      for (const item of bundleCache.values()) cachedBundles.add(item.bundle);
      bundleCache.clear();
      if (bundle) cachedBundles.add(bundle);
      for (const entry of cachedBundles) {
        try { entry.dispose(); } catch { /* already disposed */ }
      }
      bundle = null;
      animator = null;
      grounding = null;
      webgl?.dispose();
      webgl = null;
      rainOverlay?.dispose();
      rainOverlay = null;
      bodyRain3D.dispose();
      ultimateFx3D.dispose();
      stageFx.dispose();
      canvas.remove();
    },
  };
}
