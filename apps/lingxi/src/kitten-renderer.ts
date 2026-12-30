// Local model adapter. The desktop clock requests a frame from a local,
// isolated Chrome instance. World coordinates never leave the desktop window.
import type { Renderer } from '../../../packages/desktop-host-contract/index.d.ts';

import { invoke, isTauri } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { createKittenDirectorDriver } from './kitten-director.ts';
import type { DirectorFrame, PetState } from './anim/director.ts';
import { resolveActionAlias } from './anim/action-aliases.ts';
import {
  DEFAULT_KITTEN_COAT,
  DEFAULT_KITTEN_MODEL,
  isValidKittenCoat,
  nextKittenCoat,
  nextKittenModel,
  normalizeKittenCoat,
  normalizeKittenModel,
  type KittenModelId,
} from './data/kitten-catalogue.ts';
import {
  GROUNDED_PIN_ACTIONS,
  LYING_ACTIONS,
  actionCameraFraming,
  bodyYawToHeading,
  computeAlignedStep,
  computeLocalToyAim,
  evaluateKittenToyContact,
  headingToBodyYaw,
  kittenCanvasWidthForViewport,
  projectKittenPoint,
  projectedFloorAnchorY,
  resolveTravelHeading,
  shortestTurnDelta,
  stepCriticallyDamped,
  verticalProjectionScale,
  wrapAngle,
  type KittenToyRequest,
} from './kitten-toy-contact.ts';

export { nextKittenCoat, nextKittenModel };

type Point = { x: number; y: number };

const smooth01 = (u: number) => {
  const v = Math.max(0, Math.min(1, u));
  return v * v * (3 - 2 * v);
};

// Tight close-range play radius for the global feather wand so the cat walks all the way into paw reach
// before stopping to crouch, rear up, or leap-catch (zero 130-215px dead zone!).
const FEATHER_PLAY_ENTER_RATIO = 0.28;
const FEATHER_PLAY_EXIT_RATIO = 0.38;

const STRIKE_ACTIONS = new Set(['toy-swat', 'pounce', 'hop-catch', 'paw-reach', 'stalk-crouch']);
// Must mirror STAND_ACTIONS in kitten-player.js so stance stays 100% synchronized.
// Note: 'pet-back' is intentionally excluded so stroking a seated cat's back never forces it to stand up!
const STAND_ACTIONS = new Set([
  'stand-alert', 'spin', 'stretch-front', 'stretch-back', 'bow', 'play-bow',
  'stalk-crouch', 'pounce', 'hop-catch', 'toy-swat', 'paw-reach', 'hiss',
  'startle', 'shake-fur', 'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig', 'sniff-floor',
  'claw-screen', 'kiss-nuzzle',
]);
// Close-up set-piece actions that MUST face squarely toward the viewer (bodyYaw = 0).
const FRONT_STAGING_ACTIONS = new Set(['claw-screen', 'kiss-nuzzle']);
// Stage potty performances at a clear 3/4 rear-side profile showing both the cute squat & unobstructed rump/floor FX,
// then turn around 180 deg during potty-dig so the cat actually faces the poop while raking sand!
const POTTY_STAGING_YAW: Record<string, number> = {
  'potty-poop': Math.PI - 0.96,
  'potty-squat': Math.PI - 0.96,
  'potty-pee': Math.PI - 0.82,
  'potty-dig': -0.96,
};

function catHeightRatioOfWidth(model: KittenModelId): number {
  // Exact visible cat standing height / canvas CSS width for kitten-player.js fixedCamDist (FOV=28deg).
  if (model === 'a') return 0.500;
  if (model === 'e') return 0.472;
  if (model === 'lingxi') return 0.459;
  return 0.462;
}

function baseCamDistForModel(model: KittenModelId): number {
  if (model === 'lingxi') return 3.00;
  if (model === 'a') return 2.66;
  if (model === 'e') return 2.74;
  return 2.88;
}

function baseCamPitchForModel(model: KittenModelId): number {
  return model === 'lingxi' ? 0.14 : 0.12;
}

function sitTargetYForModel(model: KittenModelId): number {
  return model === 'lingxi' ? 0.34 : 0.38;
}

function standTargetYForModel(model: KittenModelId): number {
  if (model === 'lingxi') return 0.30;
  if (model === 'a') return 0.36;
  return 0.32;
}

function renderDimensionsForWidth(cssWidth: number): { w: number; h: number } {
  // Proportional 3:2 WebGPU render tiers (~1.4x-1.8x Retina supersampled) so smaller scales
  // keep GPU hair shading, WebP encode, and IPC fast while large scales stay razor sharp!
  if (cssWidth <= 200) return { w: 336, h: 224 };
  if (cssWidth <= 300) return { w: 432, h: 288 };
  if (cssWidth <= 420) return { w: 504, h: 336 };
  if (cssWidth <= 560) return { w: 576, h: 384 };
  return { w: 672, h: 448 };
}

function strideFractionOfWidth(model: KittenModelId): number {
  // Exact 1:1 match to kitten-player.js fixedCamDist + floor paw depth & per-model baseStride / duty (0.66):
  // - lingxi (stride 0.36, dist 3.00, pawDepth ~3.12): 0.234
  // - adult a (stride 0.38, dist 2.66, pawDepth ~2.78): 0.277
  // - adult e (stride 0.35, dist 2.74, pawDepth ~2.86): 0.248
  // - adult b/c (stride 0.38, dist 2.88, pawDepth ~3.00): 0.256
  if (model === 'lingxi') return 0.234;
  if (model === 'a') return 0.277;
  if (model === 'e') return 0.248;
  return 0.256;
}

const LOADER_STYLE_ID = 'lingxi-kitten-loader-style';
function ensureLoaderStyles() {
  if (document.getElementById(LOADER_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = LOADER_STYLE_ID;
  style.textContent = `
    .lx-kitten-canvas {
      position: absolute;
      pointer-events: none;
      left: 0;
      top: 0;
      z-index: 2;
      will-change: transform, filter, opacity;
      transition: opacity 220ms ease, filter 240ms ease;
      user-select: none;
      -webkit-user-select: none;
      -webkit-user-drag: none;
      touch-action: none;
      cursor: grab;
    }
    .lx-kitten-canvas.is-orbiting {
      cursor: grabbing;
    }
    .lx-kitten-canvas.lx-kitten-morphing {
      opacity: 0.62;
      filter: blur(2.6px) brightness(1.09) saturate(1.12);
    }
    .lx-kitten-loader {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 9500;
      pointer-events: none;
      width: 72px;
      height: 72px;
      box-sizing: border-box;
      transition: opacity 200ms ease;
    }
    .lx-kitten-loader *, .lx-kitten-loader *::before, .lx-kitten-loader *::after {
      box-sizing: border-box;
    }
    .lx-kitten-loader[hidden] { display: none; }
    .lx-morph-aura {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 64px;
      height: 64px;
      margin-left: -32px;
      margin-top: -32px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(255, 224, 178, 0.52) 0%, rgba(238, 158, 96, 0.22) 52%, rgba(238, 158, 96, 0) 74%);
      animation: lx-morph-breathe 1.3s ease-in-out infinite;
    }
    .lx-morph-ring {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 56px;
      height: 56px;
      margin-left: -28px;
      margin-top: -28px;
      display: block;
      animation: lx-morph-spin 1.15s cubic-bezier(0.45, 0.08, 0.55, 0.92) infinite;
    }
    .lx-morph-badge {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 34px;
      height: 34px;
      margin-left: -17px;
      margin-top: -17px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(255, 250, 243, 0.94);
      border: 1.5px solid rgba(214, 134, 72, 0.42);
      box-shadow: 0 6px 20px rgba(138, 72, 32, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.85);
      color: #D0783E;
      animation: lx-morph-pop 1.1s ease-in-out infinite;
    }
    .lx-morph-badge svg {
      display: block;
    }
    .lx-morph-spark {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 10px;
      height: 10px;
      margin-left: -5px;
      margin-top: -5px;
      display: block;
      color: #F4B35B;
      filter: drop-shadow(0 0 4px rgba(244, 179, 91, 0.7));
      animation: lx-morph-orbit 1.8s linear infinite;
    }
    .lx-morph-spark.s2 {
      width: 8px;
      height: 8px;
      margin-left: -4px;
      margin-top: -4px;
      color: #FFE4B8;
      animation-delay: -0.6s;
      animation-duration: 1.5s;
    }
    .lx-morph-spark.s3 {
      width: 7px;
      height: 7px;
      margin-left: -3.5px;
      margin-top: -3.5px;
      color: #E88A54;
      animation-delay: -1.15s;
      animation-duration: 2.1s;
    }
    .lx-kitten-burst {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 9499;
      pointer-events: none;
      width: 108px;
      height: 108px;
      border-radius: 50%;
      border: 2.5px solid rgba(242, 168, 98, 0.85);
      box-shadow: 0 0 24px rgba(255, 206, 146, 0.65), inset 0 0 18px rgba(255, 232, 196, 0.45);
      opacity: 0;
    }
    .lx-kitten-burst.play {
      animation: lx-morph-burst 460ms cubic-bezier(0.16, 0.86, 0.3, 1) forwards;
    }
    @keyframes lx-morph-spin {
      to { transform: rotate(360deg); }
    }
    @keyframes lx-morph-breathe {
      0%, 100% { transform: scale(0.88); opacity: 0.72; }
      50% { transform: scale(1.16); opacity: 1; }
    }
    @keyframes lx-morph-pop {
      0%, 100% { transform: scale(0.92) rotate(-4deg); }
      50% { transform: scale(1.06) rotate(4deg); }
    }
    @keyframes lx-morph-orbit {
      0% { transform: rotate(0deg) translateX(28px) scale(0.75); opacity: 0.45; }
      50% { transform: rotate(180deg) translateX(30px) scale(1.15); opacity: 1; }
      100% { transform: rotate(360deg) translateX(28px) scale(0.75); opacity: 0.45; }
    }
    @keyframes lx-morph-burst {
      0% { transform: translate(-50%, -50%) scale(0.32); opacity: 0.95; }
      70% { opacity: 0.5; }
      100% { transform: translate(-50%, -50%) scale(1.45); opacity: 0; }
    }
  `;
  document.head.appendChild(style);
}

export interface KittenOrbitBridge {
  readonly isOrbiting: boolean;
  beginOrbit(): void;
  updateOrbit(dx: number, dy: number): void;
  endOrbit(): void;
  resetOrbit(): void;
}

export function createKittenRenderer(
  onFailure: (error: unknown) => void,
  initial?: { model?: string; coat?: string; scale?: number },
): Renderer & { ready: Promise<void>; kittenOrbit: KittenOrbitBridge } {
  const native = isTauri() && !(import.meta.env.DEV && import.meta.env.VITE_LINGXI_KITTEN === '1');
  let sample: DirectorFrame | undefined;
  let elevation = 0;
  let baseElevation = 0;
  let manualYaw: number | null = null;
  let orbitDragging = false;
  let orbitStartYaw = -0.38;
  let orbitStartElev = 0;
  let zoom = 0.62 * Math.max(0.10, Number.isFinite(initial?.scale) ? initial!.scale! : 1);
  let viewportW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440;
  let viewportH = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
  let isPettingContact = false;

  let visualPos: Point | null = null;
  let displayPos: Point | null = null;
  let targetPos: Point | null = null;
  let lastEnginePos: Point | null = null;
  let lastKinematicsAt = 0;
  let walkAmount = 0;
  let playerStance = 0;
  let playerStanceVel = 0;
  let renderedStand = 0;
  let travelNorm = 0;
  let travelX = 0;
  let travelY = 0;
  let gaitCycles = 0;
  let smoothSpeed = 0;
  let lastStepSpeed = 0;
  let lastStepDx = 0;
  let lastStepDy = 0;
  let lastStepAlign = 1;
  let lastReverseBlocked = false;
  let lastRunIntent = 0;
  let estimatedRunBlend = 0;
  let estimatedLyingBlend = 0;
  let isSleepingState = false;
  let screenHeading = Math.PI;
  // Mirrors kitten-player.js's exact world-space bodyYaw spring & live 3D camera projection!
  let estimatedBodyYaw = -0.38;
  let estimatedYawVel = 0;
  let estimatedCamPitch = baseCamPitchForModel(normalizeKittenModel(initial?.model ?? DEFAULT_KITTEN_MODEL));
  let estimatedCamDist = baseCamDistForModel(normalizeKittenModel(initial?.model ?? DEFAULT_KITTEN_MODEL));
  let estimatedTargetY = sitTargetYForModel(normalizeKittenModel(initial?.model ?? DEFAULT_KITTEN_MODEL));
  let estimatedTargetZ = -0.02;
  let renderedAnchorY = projectedFloorAnchorY(estimatedTargetY, estimatedTargetZ, estimatedCamPitch, estimatedCamDist);
  let idleFacingSide: 1 | -1 = -1;
  let headingTurnRate = 0;
  let engineHeading: number | undefined;
  let engineTurning = 0;
  let engineTarget: Point | null = null;
  let turnHeading: number | undefined;
  let voiceOpen = 0;
  let isDragged = false;
  let groundAltitude = 0;
  let isMoving = false;
  let stayStanding = false;
  let sitGraceUntil = 0;
  let movingLatchUntil = 0;
  let activeToySnapshot: { kind: string; position: Point; held?: boolean } | null = null;
  let featherCloseMode = false;
  let lastFeatherPlayAt = 0;
  let lastStateName = 'idle';
  let lastDiagLogAt = 0;
  let lastFrameMs = 0;

  // Active action progress tracking so kitten-player.js can animate rich 3D actions cleanly!
  let trackedActionId: string | null = null;
  let trackedActionDurationMs = 1000;

  const driver = createKittenDirectorDriver();

  const canvas = document.createElement('canvas');
  canvas.dataset.renderStyle = 'kitten';
  canvas.className = 'lx-kitten-canvas';
  const g = canvas.getContext('2d', { alpha: true })!;
  // Downsampled CPU alpha mask (96x64) refreshed once per received frame so 60Hz hitTest()
  // does O(1) RAM lookups with ZERO Metal GPU-to-CPU getImageData stalls!
  const HIT_W = 96;
  const HIT_H = 64;
  const hitCanvas = document.createElement('canvas');
  hitCanvas.width = HIT_W;
  hitCanvas.height = HIT_H;
  const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true })!;
  let hitAlpha: Uint8Array | null = null;
  let lastHitMaskAt = 0;
  let lastCursorInsideCanvas = false;
  const abort = new AbortController();

  ensureLoaderStyles();
  // Pure icon + cat-morph aura loader (ZERO text!).
  const loader = document.createElement('div');
  loader.className = 'lx-kitten-loader';
  loader.hidden = true;
  loader.setAttribute('aria-label', '切换猫咪中');
  loader.innerHTML = `
    <span class="lx-morph-aura"></span>
    <svg class="lx-morph-ring" viewBox="0 0 56 56" fill="none">
      <circle cx="28" cy="28" r="24" stroke="rgba(232,146,84,0.22)" stroke-width="2.5"/>
      <path d="M28 4 A24 24 0 0 1 50.5 19.5" stroke="#E08242" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M28 52 A24 24 0 0 1 7.2 39.8" stroke="#F4B66E" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
    <span class="lx-morph-badge">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
        <path d="M6.4 9.9 7.5 5.6l3.1 2.3h2.8l3.1-2.3 1.1 4.3a5.4 5.4 0 0 1-1.1 7.2 6.8 6.8 0 0 1-9 0 5.4 5.4 0 0 1-1.1-7.2Z"/>
        <circle cx="9.6" cy="13" r="1.05" fill="#FFF9F2"/>
        <circle cx="14.4" cy="13" r="1.05" fill="#FFF9F2"/>
        <path d="M11.2 15.1q.8.7 1.6 0" stroke="#FFF9F2" stroke-width="1.2" stroke-linecap="round" fill="none"/>
      </svg>
    </span>
    <svg class="lx-morph-spark s1" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>
    <svg class="lx-morph-spark s2" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>
    <svg class="lx-morph-spark s3" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>
  `;
  const burst = document.createElement('div');
  burst.className = 'lx-kitten-burst';

  let model: KittenModelId = normalizeKittenModel(initial?.model ?? DEFAULT_KITTEN_MODEL);
  let renderedModel: KittenModelId = model;
  let coat = normalizeKittenCoat(initial?.coat ?? DEFAULT_KITTEN_COAT);
  let width = kittenCanvasWidthForViewport(viewportW, viewportH, zoom, model);
  let height = (width * 2) / 3;
  let left = 0;
  let top = 0;
  let last = 0;
  let activeUntil = 0;
  let pending = false;
  let consecutiveFailures = 0;
  let retryAfter = 0;
  let pivotBlockedSince = 0;
  let prevDesiredSpeed = 0;
  let frames = 0;
  let contact = '';
  let napUntil = 0;
  let receivedAt = 0;
  let loadingShown = false;

  function triggerMorphBurst() {
    const cx = Math.max(64, Math.min(window.innerWidth - 64, left + width * 0.5));
    const cy = Math.max(64, Math.min(window.innerHeight - 64, top + height * 0.5));
    burst.style.left = `${Math.round(cx)}px`;
    burst.style.top = `${Math.round(cy)}px`;
    burst.classList.remove('play');
    void burst.offsetWidth;
    burst.classList.add('play');
  }

  function setLoadingVisual(loading: boolean, targetModel: KittenModelId) {
    if (loading === loadingShown) return;
    loadingShown = loading;
    if (loading) {
      loader.hidden = false;
      canvas.classList.add('lx-kitten-morphing');
      positionLoader();
    } else {
      loader.hidden = true;
      canvas.classList.remove('lx-kitten-morphing');
      if (frames > 0) triggerMorphBurst();
    }
    if (isTauri()) {
      void emit('kitten-model-loading', { model: targetModel, loading }).catch(() => {});
    }
  }

  function positionLoader() {
    if (loader.hidden) return;
    const cx = Math.max(56, Math.min(window.innerWidth - 56, left + width * 0.5));
    const cy = Math.max(56, Math.min(window.innerHeight - 56, top + height * 0.48));
    loader.style.transform = `translate(${Math.round(cx)}px,${Math.round(cy)}px) translate(-50%,-50%)`;
  }

  function currentFootAnchorY(): number {
    return projectedFloorAnchorY(estimatedTargetY, estimatedTargetZ, estimatedCamPitch, estimatedCamDist);
  }

  /**
   * Draw a physically grounded soft ambient-occlusion contact shadow directly under the 3D cat's
   * paws/belly on the transparent desktop canvas. Adapts dynamically to sit/stand/lie posture,
   * yaw orientation, jump apex lift, and drag/falling altitude so the cat reads as genuinely
   * resting on the desktop rather than floating over it.
   */
  function drawGroundContactShadow(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    anchorY: number,
    action: { id: string; progress: number } | undefined,
  ) {
    const actFrame = actionCameraFraming(action?.id, action?.progress ?? 0);
    const jumpLift = Math.max(0, Math.min(1, actFrame.panY / 0.18));
    const dragLift = isDragged ? 0.85 : Math.max(0, Math.min(1, groundAltitude / 140));
    const airFactor = Math.max(jumpLift, dragLift);
    const contactAlpha = (1 - airFactor * 0.78) * (0.30 + 0.08 * estimatedLyingBlend - 0.04 * renderedStand);
    if (contactAlpha <= 0.015) return;

    const sideProj = Math.abs(Math.sin(estimatedBodyYaw));
    const rxBase = w * (0.145 + 0.045 * renderedStand * sideProj + 0.040 * estimatedLyingBlend);
    const ryBase = h * (0.042 + 0.012 * estimatedLyingBlend - 0.006 * renderedStand * sideProj);
    const spread = 1 + airFactor * 0.24;
    const rx = rxBase * spread;
    const ry = ryBase * spread;
    const cx = w * 0.5;
    // Slight downward shift (+0.012*h) places the shadow cleanly under the paw pads on the floor.
    const cy = h * Math.min(0.95, anchorY + 0.012);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / Math.max(1, rx));
    const grad = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    grad.addColorStop(0, `rgba(18, 13, 10, ${(contactAlpha * 0.95).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(18, 13, 10, ${(contactAlpha * 0.42).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(18, 13, 10, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function applyCanvasTransform(pos: Point, anchorY = renderedAnchorY) {
    renderedAnchorY = anchorY;
    left = pos.x - width * 0.5;
    top = pos.y - height * anchorY;
    canvas.style.transform = `translate3d(${left.toFixed(2)}px,${top.toFixed(2)}px,0)`;
    if (canvas.style.width !== width + 'px') {
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
    }
    positionLoader();
  }

  function refreshHitMask(source: CanvasImageSource) {
    hitCtx.globalCompositeOperation = 'copy';
    hitCtx.drawImage(source, 0, 0, HIT_W, HIT_H);
    const data = hitCtx.getImageData(0, 0, HIT_W, HIT_H).data;
    if (!hitAlpha) hitAlpha = new Uint8Array(HIT_W * HIT_H);
    for (let i = 0, p = 3; i < hitAlpha.length; i++, p += 4) {
      hitAlpha[i] = data[p];
    }
  }

  const local = (p: Point) => ({
    x: (p.x - left) / width,
    y: (p.y - top) / height,
  });
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < 1 && p.y < 1;

  // Zero-stall O(1) CPU alpha hit-test on cached 96x64 mask (+-1 cell ~= +-5px tolerance)
  // so fluffy ears, paws, and tails click reliably without ever stalling the GPU compositor.
  function hit(p: Point, strict = false) {
    const uv = local(p);
    if (!inside(uv) || !hitAlpha) return false;
    const cx = Math.min(HIT_W - 1, Math.max(0, Math.floor(uv.x * HIT_W)));
    const cy = Math.min(HIT_H - 1, Math.max(0, Math.floor(uv.y * HIT_H)));
    if (strict) {
      return hitAlpha[cy * HIT_W + cx] > 44;
    }
    const x0 = Math.max(0, cx - 1);
    const x1 = Math.min(HIT_W - 1, cx + 1);
    const y0 = Math.max(0, cy - 1);
    const y1 = Math.min(HIT_H - 1, cy + 1);
    for (let y = y0; y <= y1; y++) {
      const row = y * HIT_W;
      for (let x = x0; x <= x1; x++) {
        if (hitAlpha[row + x] > 32) return true;
      }
    }
    return false;
  }

  function currentActionChannel(): { id: string; progress: number } | undefined {
    const playing = driver.playingAction;
    if (!playing) {
      trackedActionId = null;
      return undefined;
    }
    if (playing.id !== trackedActionId) {
      trackedActionId = playing.id;
      trackedActionDurationMs = Math.max(250, playing.remainingMs);
    } else if (playing.remainingMs > trackedActionDurationMs) {
      trackedActionDurationMs = playing.remainingMs;
    }
    const progress = Math.max(0, Math.min(1, 1 - playing.remainingMs / trackedActionDurationMs));
    return { id: playing.id, progress };
  }

  // Runs in exact lockstep with each WebGPU frame so screen translation, rendered 3D pose,
  // and camera floor anchor NEVER drift apart (zero skating, zero lying drift, zero jump clip!).
  function stepKinematics(safeDt: number) {
    const requestedModel = model;
    const switchingModel = requestedModel !== renderedModel;
    const action = currentActionChannel();
    const actId = action?.id ?? '';
    const actU = action?.progress ?? 0;
    const groundedPin = Boolean(action && GROUNDED_PIN_ACTIONS.has(actId) && actU < (actId === 'toy-swat' ? 0.72 : 0.96));
    const lyingPin = isSleepingState || Boolean(action && LYING_ACTIONS.has(actId) && actU < 0.96);
    const targetLying = lyingPin && !isDragged ? 1 : 0;
    estimatedLyingBlend += (targetLying - estimatedLyingBlend) * (1 - Math.exp(-safeDt * (targetLying > estimatedLyingBlend ? 12 : 7)));
    if (estimatedLyingBlend < 0.004 && targetLying === 0) estimatedLyingBlend = 0;
    const stationaryLock = groundedPin || lyingPin || estimatedLyingBlend > 0.04;
    const frameWalk = stationaryLock ? 0 : walkAmount;

    if (switchingModel) {
      playerStance = 0;
      playerStanceVel = 0;
      estimatedRunBlend = 0;
      estimatedLyingBlend = 0;
      estimatedCamPitch = baseCamPitchForModel(requestedModel) + elevation;
      estimatedCamDist = baseCamDistForModel(requestedModel);
      estimatedTargetY = sitTargetYForModel(requestedModel);
      estimatedTargetZ = -0.02;
    } else {
      const standForAction = Boolean(action && STAND_ACTIONS.has(actId) && actU < 0.96);
      const targetStance = lyingPin && !isDragged
        ? 0
        : (frameWalk > 0.04 || stayStanding || standForAction || isDragged ? 1 : 0);
      const rising = targetStance > playerStance + 0.01;
      const stOmega = rising ? 6.8 : 3.8;
      const stMax = rising ? 2.4 : 1.15;
      const stStep = stepCriticallyDamped(targetStance - playerStance, playerStanceVel, stOmega, safeDt, stMax);
      playerStanceVel = stStep.vel;
      playerStance = Math.max(0, Math.min(1, playerStance + stStep.step));
      if (Math.abs(targetStance - playerStance) < 0.002 && Math.abs(playerStanceVel) < 0.015) {
        playerStance = targetStance;
        playerStanceVel = 0;
      }
    }
    renderedStand = smooth01(playerStance);

    // 1. Update desired travel heading first so bodyYaw, camera framing, and step alignment agree 100% on the same frame!
    let gapDistNow = 0;
    if (!isDragged && !switchingModel && !stationaryLock && isMoving && visualPos && targetPos) {
      gapDistNow = Math.hypot(targetPos.x - visualPos.x, targetPos.y - visualPos.y);
      if (gapDistNow > 0.05) {
        const prevHeading = screenHeading;
        const desiredHeading = resolveTravelHeading({
          visualPos,
          targetPos,
          engineTarget,
          engineHeading,
          engineTurning,
          currentHeading: screenHeading,
          justStartedMoving: false,
        });
        const deltaH = wrapAngle(desiredHeading - screenHeading);
        const headTau = lastReverseBlocked ? 0.05 : 0.11;
        screenHeading = wrapAngle(screenHeading + deltaH * (1 - Math.exp(-safeDt / headTau)));
        const rawTurn = wrapAngle(screenHeading - prevHeading) / safeDt;
        headingTurnRate += (rawTurn - headingTurnRate) * (1 - Math.exp(-safeDt / 0.14));
      }
    } else if (!isMoving || stationaryLock) {
      headingTurnRate *= Math.exp(-safeDt / 0.12);
    }

    // 2. Advance world-space bodyYaw BEFORE camera & step so screen translation, rendered facing,
    // and camera framing stay in exact single-frame lockstep (and NEVER spin while lying down or sleeping!).
    if (switchingModel || isDragged || (frameWalk > 0.04 && !orbitDragging)) {
      manualYaw = null;
    }
    let wantBodyYaw: number;
    if (orbitDragging && manualYaw !== null) {
      wantBodyYaw = manualYaw;
    } else if (lyingPin && !isDragged) {
      wantBodyYaw = manualYaw !== null ? manualYaw : estimatedBodyYaw;
    } else if (frameWalk > 0.04 || (stayStanding && manualYaw === null && !Number.isFinite(turnHeading))) {
      wantBodyYaw = headingToBodyYaw(screenHeading);
      if (Math.abs(Math.sin(wantBodyYaw)) > 0.16) idleFacingSide = Math.sin(wantBodyYaw) >= 0 ? 1 : -1;
    } else if (Number.isFinite(turnHeading) && manualYaw === null) {
      wantBodyYaw = headingToBodyYaw(turnHeading!);
      if (Math.abs(Math.sin(wantBodyYaw)) > 0.18) idleFacingSide = Math.sin(wantBodyYaw) >= 0 ? 1 : -1;
    } else if (manualYaw !== null) {
      wantBodyYaw = manualYaw;
    } else {
      const side = Math.abs(estimatedBodyYaw) > 0.08 && Math.abs(estimatedBodyYaw) < Math.PI - 0.08
        ? (estimatedBodyYaw < 0 ? -1 : 1)
        : idleFacingSide;
      wantBodyYaw = side * 0.38;
    }
    if (orbitDragging && manualYaw !== null) {
      estimatedBodyYaw = wrapAngle(manualYaw);
      estimatedYawVel = 0;
    } else if (lyingPin && !isDragged) {
      estimatedYawVel = 0;
    } else {
      const dYaw = shortestTurnDelta(estimatedBodyYaw, wantBodyYaw);
      const stanceYawGate = isDragged ? 1 : smooth01((playerStance - 0.28) / 0.34);
      const inPlaceTurn = (lastReverseBlocked ? 0 : frameWalk) <= 0.06;
      const yOmega = inPlaceTurn ? 4.4 : 6.0;
      const yMax = (inPlaceTurn ? 2.55 : 3.6) * (0.12 + 0.88 * stanceYawGate);
      const ySpring = stepCriticallyDamped(dYaw, estimatedYawVel, yOmega, safeDt, yMax);
      estimatedYawVel = ySpring.vel;
      estimatedBodyYaw = wrapAngle(
        estimatedBodyYaw + (Math.abs(dYaw) < 0.004 && Math.abs(estimatedYawVel) < 0.02 ? dYaw : ySpring.step),
      );
    }

    // 3. Mirror kitten-player.js's exact body-driven camera pitch, jump framing, distance margin, and floor target
    // so footAnchorY keeps planted paws pixel-locked across sit/stand, vertical walks, AND jumps!
    const actFrame = actionCameraFraming(actId, actU);
    const standMix = smooth01((playerStance - 0.55) / 0.30);
    const walkStandMix = smooth01((playerStance - 0.62) / 0.16);
    const pitchMix = Math.max(frameWalk > 0.06 ? walkStandMix * frameWalk : 0, stayStanding ? standMix : 0);
    const vertFacing = Math.abs(Math.cos(estimatedBodyYaw));
    const baseCamPitch = baseCamPitchForModel(requestedModel);
    const targetCamPitch = baseCamPitch + elevation + pitchMix * (0.16 + 0.14 * vertFacing);
    const elevDistMargin = elevation > 0.12 ? 0.10 * Math.max(0, Math.min(1, (elevation - 0.12) / 0.24)) : 0;
    estimatedRunBlend += (lastRunIntent - estimatedRunBlend) * (1 - Math.exp(-safeDt * 8));
    const targetCamDist = baseCamDistForModel(requestedModel) * (1 + standMix * (0.10 * vertFacing + 0.06 * estimatedRunBlend) + elevDistMargin + actFrame.distBoost);
    const wantTargetY = sitTargetYForModel(requestedModel) + (standTargetYForModel(requestedModel) - sitTargetYForModel(requestedModel)) * renderedStand + (isDragged ? 0.03 : 0) + actFrame.panY;
    const wantTargetZ = -0.02 * (1 - renderedStand);
    const framingActive = actFrame.panY > 0.01 || actFrame.distBoost > 0.01;
    const camAlpha = 1 - Math.exp(-safeDt * (framingActive ? 18.0 : 6.5));
    const camPitchAlpha = 1 - Math.exp(-safeDt * 7.5);
    estimatedCamPitch += (targetCamPitch - estimatedCamPitch) * camPitchAlpha;
    estimatedCamDist += (targetCamDist - estimatedCamDist) * camAlpha;
    estimatedTargetY += (wantTargetY - estimatedTargetY) * camAlpha;
    estimatedTargetZ += (wantTargetZ - estimatedTargetZ) * camAlpha;

    let stepDx = 0;
    let stepDy = 0;
    let stepSpeed = 0;
    let stepAlign = 1;
    let reverseBlocked = false;

    // 4. Advance screen translation strictly along `estimatedBodyYaw` ONLY once fully standing (`playerStance >= 0.78`)
    // and NOT locked in any lying/crouching/potty/strike posture — ZERO start-up skating & ZERO lying drift!
    const stridePxNow = Math.max(24, width * strideFractionOfWidth(requestedModel));
    if (!isDragged && !switchingModel && !stationaryLock && isMoving && playerStance >= 0.78 && visualPos && targetPos && gapDistNow > 0.05) {
      const stepRamp = smooth01((playerStance - 0.78) / 0.14);
      const catchup = gapDistNow > 16 ? Math.min(1.28, 1 + (gapDistNow - 16) / 120) : 1;
      const minScreenSpeed = Math.max(22, stridePxNow * 0.48);
      // Cap screen speed to match the upgraded bounding gallop (~2.1-2.4 full bounds/sec with +34% stride
      // & 0.42 duty = 2.1x walk distance per cycle), and keep speed brisk across large engine gaps so
      // sprints/zoomies/charges NEVER bog down into slow-motion creeping after the engine reaches the goal!
      const maxAgileSpeed = Math.max(210, Math.min(480, stridePxNow * 4.45));
      const gapDrivenSpeed = gapDistNow > 22
        ? Math.min(maxAgileSpeed, stridePxNow * 1.25 + gapDistNow * 1.85)
        : 0;
      const rawDesiredSpeed = Math.min(maxAgileSpeed, Math.max(smoothSpeed * catchup, gapDrivenSpeed, minScreenSpeed)) * stepRamp;
      // Smooth acceleration clamp prevents sudden 330px/s burst-and-slam spikes before arrival
      const maxAccelDelta = 520 * safeDt;
      const desiredSpeed = prevDesiredSpeed + Math.max(-maxAccelDelta * 1.6, Math.min(maxAccelDelta, rawDesiredSpeed - prevDesiredSpeed));
      prevDesiredSpeed = desiredSpeed;
      const maxStep = desiredSpeed > 0.05
        ? Math.min(stridePxNow * (0.64 + 0.46 * estimatedRunBlend), desiredSpeed * safeDt)
        : 0;

      const gapHeading = Math.atan2(targetPos.y - visualPos.y, targetPos.x - visualPos.x);
      const aligned = computeAlignedStep({
        visualPos,
        targetPos,
        bodyYaw: estimatedBodyYaw,
        maxStepPx: maxStep,
        camPitch: estimatedCamPitch,
        camTargetY: estimatedTargetY,
        camDist: estimatedCamDist,
        inMotion: frameWalk > 0.35 && playerStance >= 0.82,
        wasPivotBlocked: lastReverseBlocked,
        preferredHeading: gapDistNow > 12 || Math.abs(engineTurning) > 0.5 ? screenHeading : gapHeading,
      });
      stepDx = aligned.stepX;
      stepDy = aligned.stepY;
      stepAlign = aligned.alignment;
      reverseBlocked = aligned.reverseBlocked;

      // Break arrival pivot deadlocks: if turning in place stays blocked > 0.55s, allow a gentle
      // 28% creeping turn-step toward the goal instead of freezing motionless for 5 seconds!
      const nowPivot = performance.now();
      if (reverseBlocked) {
        if (pivotBlockedSince === 0) pivotBlockedSince = nowPivot;
        if (nowPivot - pivotBlockedSince > 550 && maxStep > 0.1) {
          const creep = Math.min(gapDistNow, maxStep * 0.28);
          stepDx = Math.cos(gapHeading) * creep;
          stepDy = Math.sin(gapHeading) * creep;
          reverseBlocked = false;
        }
      } else {
        pivotBlockedSince = 0;
      }

      if (!reverseBlocked && (Math.abs(stepDx) > 1e-5 || Math.abs(stepDy) > 1e-5)) {
        visualPos = {
          x: visualPos.x + stepDx,
          y: visualPos.y + stepDy,
        };
        displayPos = { ...visualPos };
        const safeW = Math.max(64, width);
        travelX += stepDx / safeW;
        travelY += stepDy / safeW;
        const deltaTravel = aligned.groundStepPx > 1e-5 ? aligned.groundStepPx / safeW : Math.hypot(stepDx, stepDy) / safeW;
        travelNorm += deltaTravel;
        const strideFrac = strideFractionOfWidth(requestedModel);
        gaitCycles += deltaTravel / strideFrac;
        stepSpeed = (deltaTravel * safeW) / safeDt;
      }
    } else {
      pivotBlockedSince = 0;
      prevDesiredSpeed *= Math.exp(-safeDt * 12);
    }

    const effWalkPace = Math.max(54, Math.min(138, stridePxNow * 1.18));
    lastStepDx = stepDx;
    lastStepDy = stepDy;
    lastStepSpeed = stepSpeed;
    lastStepAlign = stepAlign;
    lastReverseBlocked = reverseBlocked;
    // Drive gallop blend purely from real ground speed (with clean ramp above 1.24x walk pace so
    // brisk chases & zoomies visibly transition into athletic gallop!).
    const actualSpeed = stepSpeed > 1 ? stepSpeed : (stationaryLock ? 0 : smoothSpeed);
    const speedRatio = actualSpeed / effWalkPace;
    const rawRun = frameWalk > 0.12 && !reverseBlocked && !stationaryLock && gapDistNow > 14
      ? Math.max(0, Math.min(1, (speedRatio - 1.24) / 0.80))
      : 0;
    lastRunIntent += (rawRun - lastRunIntent) * (1 - Math.exp(-safeDt * (rawRun > lastRunIntent ? 10 : 7)));
    if (lastRunIntent < 0.01 && rawRun === 0) lastRunIntent = 0;
  }

  async function draw(p: Point, dt: number, nap = false) {
    const requestedModel = model;
    const requestedCoat = coat;
    const switchingModel = requestedModel !== renderedModel;
    const action = currentActionChannel();
    const groundedPin = Boolean(action && GROUNDED_PIN_ACTIONS.has(action.id) && action.progress < (action.id === 'toy-swat' ? 0.72 : 0.96));
    const lyingPin = isSleepingState || Boolean(action && LYING_ACTIONS.has(action.id) && action.progress < 0.96);
    const stationaryLock = groundedPin || lyingPin || estimatedLyingBlend > 0.04;
    const frameWalk = stationaryLock ? 0 : walkAmount;
    const sendWalk = lastReverseBlocked ? Math.min(frameWalk, 0.22) : frameWalk;
    const sendStand = !lyingPin && (stayStanding || lastReverseBlocked);
    const safeDt = Math.max(0.006, Math.min(0.18, dt));
    const renderDim = renderDimensionsForWidth(width);
    const toyAim = activeToySnapshot && activeToySnapshot.kind !== 'pet' && visualPos
      ? computeLocalToyAim(
          visualPos,
          activeToySnapshot.position,
          width,
          estimatedBodyYaw,
          estimatedCamPitch,
          estimatedCamDist,
          estimatedTargetY,
        )
      : undefined;
    // Snapshot the exact visualPos AND projected floor anchor whose travelX/travelY/gait/bodyYaw
    // we are sending to Chrome, and commit applyCanvasTransform(framePos, frameAnchorY) on the exact
    // same paint as g.drawImage(image) so planted paws NEVER slide or drift vertically!
    const framePos = visualPos ? { x: visualPos.x, y: visualPos.y } : null;
    const frameAnchorY = currentFootAnchorY();

    if (switchingModel) setLoadingVisual(true, requestedModel);

    // Lightweight throttled motion diagnostic telemetry (DEV-only so production never writes 5Hz disk logs)
    const nowDiag = performance.now();
    if (
      import.meta.env.DEV
      && native
      && nowDiag - lastDiagLogAt >= 200
      && (isMoving || Math.abs(estimatedYawVel) > 0.12 || (playerStance > 0.02 && playerStance < 0.98) || Boolean(action) || Boolean(activeToySnapshot))
    ) {
      lastDiagLogAt = nowDiag;
      const gapNow = visualPos && targetPos ? Math.hypot(targetPos.x - visualPos.x, targetPos.y - visualPos.y) : 0;
      const line = JSON.stringify({
        ts: Math.round(Date.now()),
        model: requestedModel,
        state: lastStateName,
        toy: activeToySnapshot?.kind ?? null,
        engPos: targetPos ? [Math.round(targetPos.x), Math.round(targetPos.y)] : null,
        visPos: visualPos ? [Math.round(visualPos.x), Math.round(visualPos.y)] : null,
        gap: Number(gapNow.toFixed(1)),
        step: [Number(lastStepDx.toFixed(2)), Number(lastStepDy.toFixed(2))],
        heading: Number(screenHeading.toFixed(3)),
        bodyYaw: Number(estimatedBodyYaw.toFixed(3)),
        align: Number(lastStepAlign.toFixed(2)),
        revBlk: lastReverseBlocked,
        stance: Number(playerStance.toFixed(2)),
        walk: Number(sendWalk.toFixed(2)),
        run: Number(lastRunIntent.toFixed(2)),
        gait: Number(gaitCycles.toFixed(2)),
        act: action?.id ?? null,
        ms: Math.round(lastFrameMs),
      });
      void invoke('log_motion_diag', { line }).catch(() => {});
    }

    const args = new URLSearchParams({
      x: String(p.x),
      y: String(p.y),
      dt: String(safeDt),
      model: requestedModel,
      coat: requestedCoat,
      nap: nap ? '1' : '0',
    });
    const cold = !frames || switchingModel || performance.now() - receivedAt >= 110000;
    const frameTimeoutMs = cold ? 95000 : 12000;
    const frameAbort = new AbortController();
    const onGlobalAbort = () => frameAbort.abort();
    abort.signal.addEventListener('abort', onGlobalAbort, { once: true });
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    pending = true;
    const frameStart = performance.now();
    try {
      const stridePx = Math.max(28, width * strideFractionOfWidth(requestedModel));
      const payload = {
        offsets: sample?.offsets,
        face: sample?.face,
        blink: sample?.blink,
        voiceOpen,
        action,
        walk: sendWalk,
        stand: sendStand,
        run: lastRunIntent,
        travel: travelNorm,
        travelX,
        travelY,
        gait: gaitCycles,
        speed: (lastStepSpeed || smoothSpeed) / stridePx,
        turn: -headingTurnRate,
        heading: screenHeading,
        turnHeading: !isMoving && manualYaw === null && Number.isFinite(turnHeading) ? turnHeading : undefined,
        syncBodyYaw: estimatedBodyYaw,
        syncYawVel: estimatedYawVel,
        toyAim,
        dragged: isDragged,
        petting: isPettingContact,
        elevation,
        // Keep unified desktop view for all toys (never snap to back-view CatToyGame camera).
        renderW: renderDim.w,
        renderH: renderDim.h,
        toyMode: false,
        toyDrawLocal: false,
        toyActive: false,
        toyTap: 0,
      };
      let blob: Blob;
      if (native) {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            frameAbort.abort();
            void invoke('stop_kitten').catch(() => {});
            reject(new Error(`Kitten frame timed out after ${frameTimeoutMs}ms`));
          }, frameTimeoutMs);
        });
        const bytes = await Promise.race([
          invoke<ArrayBuffer>('kitten_frame', {
            input: { ...payload, x: p.x, y: p.y, dt: safeDt, model: requestedModel, coat: requestedCoat, nap },
          }),
          timeoutPromise,
        ]);
        const head = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
        const isWebp = head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46;
        blob = new Blob([bytes], { type: isWebp ? 'image/webp' : 'image/png' });
      } else {
        timeoutHandle = setTimeout(() => frameAbort.abort(), frameTimeoutMs);
        const response = await fetch('/__kitten/frame?' + args, {
          method: 'POST',
          headers: { 'X-Lingxi-Preview': '1' },
          signal: frameAbort.signal,
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw Error('Kitten WebGPU bridge HTTP ' + response.status);
        contact = response.headers.get('x-kitten-touch') || '';
        blob = await response.blob();
      }
      // Use Image + decode() (reliable across macOS WKWebView; createImageBitmap(pngBlob) can hang in WebKit).
      const url = URL.createObjectURL(blob);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (abort.signal.aborted || frameAbort.signal.aborted) throw Error('Kitten frame cancelled');
        if (canvas.width !== image.width || canvas.height !== image.height) {
          canvas.width = image.width;
          canvas.height = image.height;
        }
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.globalCompositeOperation = 'source-over';
        drawGroundContactShadow(g, canvas.width, canvas.height, frameAnchorY, action);
        g.drawImage(image, 0, 0);
        if (framePos && !isDragged) {
          displayPos = framePos;
          applyCanvasTransform(framePos, frameAnchorY);
        }
        const maskNow = performance.now();
        // Skip synchronous CPU getImageData readback during active walking unless cursor is over
        // the canvas (eliminates WKWebView hit-mask stalls while keeping hover/click crisp).
        const maskInterval = isMoving && !lastCursorInsideCanvas ? 450 : 140;
        if (!hitAlpha || switchingModel || lastCursorInsideCanvas || maskNow - lastHitMaskAt >= maskInterval) {
          refreshHitMask(image);
          lastHitMaskAt = maskNow;
        }
      } finally {
        URL.revokeObjectURL(url);
      }
      if (!frames && (!hit({ x: left + width / 2, y: top + height / 2 }, true) || hit({ x: left, y: top }, true))) {
        throw Error('Missing cat or opaque backdrop');
      }
      const modelChanged = renderedModel !== requestedModel;
      renderedModel = requestedModel;
      if (modelChanged && visualPos) applyCanvasTransform(visualPos);
      if (renderedModel === model) setLoadingVisual(false, renderedModel);
      receivedAt = performance.now();
      lastFrameMs = receivedAt - frameStart;
      consecutiveFailures = 0;
      retryAfter = 0;
      frames++;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      abort.signal.removeEventListener('abort', onGlobalAbort);
      pending = false;
    }
  }

  const away = { x: -1, y: -1 };
  const ready = draw(away, 1 / 60);
  let disposed = false;
  // Smooth dolly-in / dolly-out performance zoom (angry-claw, kiss-rush, potty set-pieces).
  let performanceWidth: number | null = null;
  let performanceTargetWidth: number | null = null;
  let performanceRelease = false;
  let performanceTau = 0.35;

  const currentLiveWidth = () =>
    performanceWidth ?? kittenCanvasWidthForViewport(viewportW, viewportH, zoom, renderedModel);

  const kittenOrbit: KittenOrbitBridge = {
    get isOrbiting() {
      return orbitDragging;
    },
    beginOrbit() {
      orbitDragging = true;
      orbitStartYaw = estimatedBodyYaw;
      orbitStartElev = elevation;
      manualYaw = estimatedBodyYaw;
      canvas.classList.add('is-orbiting');
      activeUntil = performance.now() + 1200;
    },
    updateOrbit(dx, dy) {
      if (!orbitDragging) return;
      manualYaw = wrapAngle(orbitStartYaw + dx * 0.012);
      elevation = Math.max(-0.10, Math.min(0.42, orbitStartElev + dy * 0.0022));
      estimatedBodyYaw = manualYaw;
      estimatedYawVel = 0;
      if (Math.abs(Math.sin(manualYaw)) > 0.16) {
        idleFacingSide = Math.sin(manualYaw) >= 0 ? 1 : -1;
      }
      activeUntil = performance.now() + 1200;
    },
    endOrbit() {
      orbitDragging = false;
      canvas.classList.remove('is-orbiting');
      if (manualYaw !== null) {
        estimatedBodyYaw = manualYaw;
        estimatedYawVel = 0;
      }
      activeUntil = performance.now() + 900;
    },
    resetOrbit() {
      orbitDragging = false;
      manualYaw = null;
      elevation = baseElevation;
      canvas.classList.remove('is-orbiting');
      activeUntil = performance.now() + 1200;
    },
  };

  return {
    ready,
    kittenOrbit,
    capabilities: {
      locomotion: true,
      facing: true,
      idleAnimation: true,
      preciseHitTest: true,
    },
    mount(target) {
      target.prepend(canvas);
      target.append(burst);
      target.append(loader);
    },
    resize(w, h) {
      viewportW = Math.max(1, w);
      viewportH = Math.max(1, h);
    },
    setScale(scale) {
      zoom = 0.62 * Math.max(0.10, scale);
    },
    setSkin(id) {
      if (isValidKittenCoat(id)) {
        coat = id;
        activeUntil = performance.now() + 1200;
      }
    },
    setKittenModel(next) {
      const normalized = normalizeKittenModel(next);
      if (normalized === model) return;
      model = normalized;
      setLoadingVisual(true, model);
      activeUntil = performance.now() + 4000;
    },
    setKittenCoat(next) {
      const normalized = normalizeKittenCoat(next);
      if (normalized === coat) return;
      coat = normalized;
      activeUntil = performance.now() + 1200;
    },
    setCameraPreset(id) {
      baseElevation = id === 'overhead'
        ? 0.36
        : id === 'shoulder'
          ? 0.22
          : id === 'game'
            ? 0.06
            : id === 'look-up'
              ? -0.09
              : id === 'eye-level'
                ? -0.04
                : 0;
      if (!orbitDragging && manualYaw === null) elevation = baseElevation;
    },
    setBehaviorProfile(profile) {
      driver.setBehaviorProfile(profile);
    },
    setPerformanceScale(fraction, seconds = 0.5) {
      performanceTau = Math.max(0.06, seconds * 0.42);
      if (fraction == null) {
        if (performanceWidth != null) {
          performanceRelease = true;
          performanceTargetWidth = kittenCanvasWidthForViewport(viewportW, viewportH, zoom, renderedModel);
        }
      } else {
        const clamped = Math.max(0.08, Math.min(0.88, fraction));
        const targetH = clamped * viewportH;
        const targetW = targetH / catHeightRatioOfWidth(renderedModel);
        if (performanceWidth == null) {
          performanceWidth = kittenCanvasWidthForViewport(viewportW, viewportH, zoom, renderedModel);
        }
        performanceRelease = false;
        performanceTargetWidth = Math.max(110, Math.min(viewportW * 1.15, targetW));
      }
      activeUntil = performance.now() + Math.max(1200, seconds * 1200);
    },
    locomotionPace() {
      const w = currentLiveWidth();
      const stridePx = w * strideFractionOfWidth(model);
      // Natural brisk feline stroll (~1.18 cycles/sec) across all scales,
      // foreshortened on screen Y by exact 3D perspective floor projection so vertical & horizontal legs match 1:1!
      const baseWorldSpeed = Math.max(54, Math.min(138, stridePx * 1.18));
      if (!isMoving) return baseWorldSpeed;
      const vertFacing = Math.abs(Math.cos(estimatedBodyYaw));
      const steadyPitch = baseCamPitchForModel(model) + elevation + 0.16 + 0.14 * vertFacing;
      const projY = verticalProjectionScale(Math.max(estimatedCamPitch, steadyPitch), estimatedTargetY, estimatedCamDist);
      return baseWorldSpeed * Math.hypot(Math.cos(screenHeading), Math.sin(screenHeading) * projY);
    },
    sprintPace() {
      const w = currentLiveWidth();
      const stridePx = w * strideFractionOfWidth(model);
      // Energetic feline bounding gallop (~2.0-2.35 full bounds/sec with +34% stride & 0.42 duty):
      // genuinely brisk & athletic yet strictly proportional to cat size so every paw plants with ZERO slip!
      const baseSprint = Math.max(210, Math.min(480, stridePx * 4.35));
      if (!isMoving) return baseSprint;
      const vertFacing = Math.abs(Math.cos(estimatedBodyYaw));
      const steadyPitch = baseCamPitchForModel(model) + elevation + 0.16 + 0.14 * vertFacing;
      const projY = verticalProjectionScale(Math.max(estimatedCamPitch, steadyPitch), estimatedTargetY, estimatedCamDist);
      return baseSprint * Math.hypot(Math.cos(screenHeading), Math.sin(screenHeading) * projY);
    },
    playAction(id) {
      const resolved = resolveActionAlias(id);
      if (STRIKE_ACTIONS.has(resolved) || GROUNDED_PIN_ACTIONS.has(resolved)) {
        // Plant feet IMMEDIATELY when lying down, crouching, squatting, or striking so the cat NEVER slides!
        movingLatchUntil = 0;
        isMoving = false;
        walkAmount = 0;
        smoothSpeed = 0;
        if (LYING_ACTIONS.has(resolved)) {
          stayStanding = false;
          sitGraceUntil = 0;
          estimatedYawVel = 0;
        }
      }
      activeUntil = performance.now() + 2600;
      return driver.playAction(resolved);
    },
    cancelAction() {
      driver.cancelAction();
      trackedActionId = null;
      activeUntil = performance.now() + 900;
    },
    get playingAction() {
      return driver.playingAction;
    },
    playExpression(name, holdMs = 5000) {
      if (name === '闭眼休息') napUntil = performance.now() + holdMs;
      activeUntil = performance.now() + 1400;
      return driver.playExpression(name, holdMs);
    },
    get currentExpression() {
      return driver.currentExpression;
    },
    get needsRebuild() {
      return false;
    },
    applyCustomAssets: (payload) => driver.applyCustomAssets(payload),
    get customBubbleStyle() {
      return driver.customBubbleStyle;
    },
    // Real 3D-calibrated swept toy collision using the visible 3D cat's actual position & front paws!
    toyInteraction(request) {
      const curPos = displayPos ?? visualPos ?? request.petPosition;
      return evaluateKittenToyContact(request as KittenToyRequest, {
        visualPos: curPos,
        width,
        bodyYaw: estimatedBodyYaw,
        stance: playerStance,
      });
    },
    takeLunge: () => null,
    // Region-aware tap/boop for crisp single-click interactions & global wand flicks!
    boopAt(point) {
      if (activeToySnapshot?.kind === 'feather') {
        // Flicking the wand near the cat triggers a crisp playful hop-catch or paw-reach!
        const curPos = displayPos ?? visualPos;
        const dist = curPos ? Math.hypot(point.x - curPos.x, point.y - curPos.y) : Infinity;
        if (dist <= width * 0.65) {
          driver.playAction?.(dist < width * 0.34 ? 'hop-catch' : 'paw-reach');
          movingLatchUntil = 0;
          activeUntil = performance.now() + 2200;
        }
        return null;
      }
      if (!hit(point)) return null;
      const uv = local(point);
      const sinYaw = Math.sin(estimatedBodyYaw);
      const onHead = Math.abs(sinYaw) <= 0.18
        ? uv.y < 0.54 && uv.x > 0.24 && uv.x < 0.76
        : sinYaw > 0.18
          ? uv.x > 0.48 && uv.y < 0.62
          : uv.x < 0.52 && uv.y < 0.62;
      const onRump = Math.abs(sinYaw) <= 0.18
        ? uv.y > 0.64 && (uv.x < 0.36 || uv.x > 0.64)
        : sinYaw > 0.18
          ? uv.x < 0.36
          : uv.x > 0.64;
      activeUntil = performance.now() + 1800;
      if (onHead) return 'nose';
      if (onRump) return 'paw';
      return 'body' as 'nose';
    },
    render(state, dt, cursor) {
      // Pure headless director update (ZERO WebGL overhead!). Keep the director synchronized
      // with the visible 3D cat so seated idle clips never start while visualPos is still catching up!
      const effectiveState: PetState = (isMoving && state.state === 'idle' ? 'wander' : state.state) as PetState;
      const now = performance.now();
      const safeDt = dt > 1e-4 ? Math.min(0.12, dt) : 1 / 60;
      sample = driver.update(safeDt, effectiveState, isMoving);
      lastStateName = state.state;
      targetPos = { x: state.position.x, y: state.position.y };
      const extraState = state as {
        heading?: number;
        turning?: number;
        voiceOpen?: number;
        target?: Point | null;
        pettingContact?: boolean;
        groundAltitude?: number;
      };
      engineHeading = extraState.heading;
      engineTurning = Number.isFinite(extraState.turning) ? extraState.turning! : 0;
      engineTarget = extraState.target && Number.isFinite(extraState.target.x) && Number.isFinite(extraState.target.y)
        ? { x: extraState.target.x, y: extraState.target.y }
        : null;
      voiceOpen = Number.isFinite(extraState.voiceOpen) ? extraState.voiceOpen! : 0;
      isPettingContact = Boolean(extraState.pettingContact);
      groundAltitude = Number.isFinite(extraState.groundAltitude) ? Math.max(0, extraState.groundAltitude!) : 0;
      activeToySnapshot = state.toy ? { kind: state.toy.kind, position: state.toy.position, held: (state.toy as { held?: boolean }).held } : null;

      if (!visualPos) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        lastEnginePos = { ...targetPos };
        applyCanvasTransform(displayPos);
      }

      // Smooth dolly-in / dolly-out easing for set-piece performances (angry-claw, kiss-rush, potty).
      const normalW = kittenCanvasWidthForViewport(viewportW, viewportH, zoom, renderedModel);
      if (performanceWidth != null) {
        if (performanceRelease) performanceTargetWidth = normalW;
        const targetW = performanceTargetWidth ?? normalW;
        performanceWidth += (targetW - performanceWidth) * (1 - Math.exp(-safeDt / performanceTau));
        if (performanceRelease && Math.abs(performanceWidth - normalW) < 1.2) {
          performanceWidth = null;
          performanceTargetWidth = null;
          performanceRelease = false;
        }
      }
      const baseW = performanceWidth ?? normalW;
      const sizeChanged = Math.abs(baseW - width) > 0.5;
      width = baseW;
      height = (width * 2) / 3;

      // Feather wand close-play detection (stays in unified desktop view — smooth crouch/leap without camera flip).
      const isFeather = state.toy?.kind === 'feather';
      const wandPt = isFeather ? state.toy!.position : null;
      const wandDist = wandPt ? Math.hypot(wandPt.x - visualPos.x, wandPt.y - visualPos.y) : Infinity;
      const enterR = width * FEATHER_PLAY_ENTER_RATIO;
      const exitR = width * FEATHER_PLAY_EXIT_RATIO;
      featherCloseMode = isFeather && (featherCloseMode ? wandDist <= exitR : wandDist <= enterR);

      // Smoothly orient cat toward active toy when standing still / watching held yarn ball / laser anywhere / close to wand.
      const toyWatchPt = state.toy && state.toy.kind !== 'pet' ? state.toy.position : null;
      const toyWatchDist = toyWatchPt ? Math.hypot(toyWatchPt.x - visualPos.x, toyWatchPt.y - visualPos.y) : Infinity;
      const watchingToy = Boolean(
        toyWatchPt
        && (
          featherCloseMode
          || state.toy?.kind === 'laser'
          || (state.toy?.kind === 'yarn' && ((state.toy as { held?: boolean }).held || toyWatchDist < width * 1.35))
        ),
      );

      const activePlayActionId = driver.playingAction?.id ?? '';
      const activePottyYaw = activePlayActionId ? POTTY_STAGING_YAW[activePlayActionId] : undefined;
      if (activePlayActionId && FRONT_STAGING_ACTIONS.has(activePlayActionId) && !isDragged) {
        // Face squarely toward the viewer during close-up claw-screen / kiss-nuzzle performances!
        turnHeading = bodyYawToHeading(0);
      } else if (activePottyYaw !== undefined && !isDragged) {
        // Turn rump toward viewer during potty-poop / potty-pee, and turn AROUND to face the poop during potty-dig!
        turnHeading = bodyYawToHeading(activePottyYaw);
      } else if (watchingToy && toyWatchPt && toyWatchDist > 8) {
        turnHeading = Math.atan2(toyWatchPt.y - visualPos.y, toyWatchPt.x - visualPos.x);
        if (featherCloseMode && !driver.playingAction && now - lastFeatherPlayAt > 2400) {
          lastFeatherPlayAt = now;
          driver.playAction(wandDist < width * 0.28 ? 'hop-catch' : 'stalk-crouch');
        }
      } else if (state.state === 'idle' && Number.isFinite(extraState.turning) && Math.abs(extraState.turning!) > 0.05 && Number.isFinite(engineHeading)) {
        turnHeading = engineHeading;
      } else {
        turnHeading = undefined;
      }

      const engineMoved = lastEnginePos
        ? Math.hypot(targetPos.x - lastEnginePos.x, targetPos.y - lastEnginePos.y)
        : 0;
      lastEnginePos = { ...targetPos };

      isDragged = state.state === 'dragged';
      isSleepingState = state.state === 'sleep';
      const activePlayId = driver.playingAction?.id ?? '';
      const activePinned = Boolean(activePlayId && GROUNDED_PIN_ACTIONS.has(activePlayId));
      const activeLying = isSleepingState || Boolean(activePlayId && LYING_ACTIONS.has(activePlayId)) || estimatedLyingBlend > 0.04;
      const inTravelState = !activePinned && !activeLying && (state.state === 'wander' || state.state === 'ai_directed' || state.state === 'play_toy');
      const movingState =
        !activePinned
        && !activeLying
        && !featherCloseMode
        && inTravelState;

      // Stay standing calmly on all four paws during mid-walk observation pauses,
      // and when arriving at idle, turn smoothly toward the front 3/4 view WHILE still standing
      // BEFORE lowering into a sit — eliminating mid-sit twisting and wobbling!
      if (inTravelState && !featherCloseMode) {
        sitGraceUntil = now + 520;
      } else if (activeLying || isDragged) {
        sitGraceUntil = 0;
      }
      const idleSettleSide = Math.abs(estimatedBodyYaw) > 0.08 && Math.abs(estimatedBodyYaw) < Math.PI - 0.08
        ? (estimatedBodyYaw < 0 ? -1 : 1)
        : idleFacingSide;
      const idleFrontYaw = idleSettleSide * 0.38;
      const needsPreSitTurn = !isDragged
        && manualYaw === null
        && !activePinned
        && !activeLying
        && !featherCloseMode
        && !inTravelState
        && !isMoving
        && !watchingToy
        && playerStance > 0.55
        && walkAmount <= 0.04
        && Math.abs(shortestTurnDelta(estimatedBodyYaw, idleFrontYaw)) > 0.26;
      if (needsPreSitTurn && !Number.isFinite(turnHeading)) {
        turnHeading = bodyYawToHeading(idleFrontYaw);
      }
      stayStanding = !isDragged && !activeLying && !featherCloseMode && (inTravelState || now < sitGraceUntil || needsPreSitTurn);

      const switchingNow = model !== renderedModel || loadingShown;
      if (isDragged) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        applyCanvasTransform(displayPos);
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
      } else if (switchingNow || activePinned || activeLying) {
        // Hard-lock cat completely in place while switching 3D models OR lying/crouching/sleeping/squatting!
        // Never allow residual gapDist (`finishingWalk`) to drag a lying or crouched cat across the desktop!
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
        walkAmount = 0;
        if (switchingNow || activeLying) stayStanding = false;
      } else {
        const gapDist = Math.hypot(targetPos.x - visualPos.x, targetPos.y - visualPos.y);
        if (gapDist > 420 && !movingState) {
          visualPos = { ...targetPos };
          displayPos = { ...targetPos };
          applyCanvasTransform(displayPos);
          movingLatchUntil = 0;
        }

        const instSpeed = engineMoved < 240 ? engineMoved / safeDt : 0;
        smoothSpeed += (instSpeed - smoothSpeed) * (1 - Math.exp(-safeDt / 0.09));

        const goalDist = engineTarget ? Math.hypot(engineTarget.x - visualPos.x, engineTarget.y - visualPos.y) : 0;
        if (movingState && (engineMoved > 0.02 || gapDist > 2.0 || goalDist > 8)) {
          movingLatchUntil = now + 180;
        }
        // Finish any walk gap cleanly without abandoning mid-stand, but absorb tiny sub-8px
        // post-arrival residuals directly so a stopped cat never pivots 180° in place for 4px!
        const wasMoving = isMoving;
        if (!movingState && gapDist > 0 && gapDist <= 8) {
          visualPos = { ...targetPos };
          displayPos = { ...targetPos };
          applyCanvasTransform(displayPos);
        }
        const remainingGap = Math.hypot(targetPos.x - visualPos.x, targetPos.y - visualPos.y);
        const finishingWalk = !activePinned && !activeLying && !featherCloseMode && remainingGap > 8;
        isMoving = !activePinned && !activeLying && (now < movingLatchUntil || finishingWalk);

        // On a fresh walk start after idle/sleep, immediately align screenHeading to the true
        // destination (`engineTarget`) instead of dragging a stale pre-idle heading (prevents
        // spinning 180 deg backward and whipping back!).
        if (!wasMoving && isMoving) {
          manualYaw = null;
          elevation = baseElevation;
          screenHeading = resolveTravelHeading({
            visualPos,
            targetPos,
            engineTarget,
            engineHeading,
            engineTurning,
            currentHeading: screenHeading,
            justStartedMoving: true,
          });
          headingTurnRate = 0;
        } else if (isMoving && playerStance < 0.45) {
          const desired = resolveTravelHeading({
            visualPos,
            targetPos,
            engineTarget,
            engineHeading,
            engineTurning,
            currentHeading: screenHeading,
            justStartedMoving: false,
          });
          screenHeading = wrapAngle(screenHeading + wrapAngle(desired - screenHeading) * (1 - Math.exp(-safeDt / 0.12)));
        }
      }

      // Smooth walk intent gate (instant zero when pinned/lying/striking!).
      const targetWalk = isMoving ? 1 : 0;
      const walkTau = (activePinned || activeLying) ? 0.02 : (targetWalk > walkAmount ? 0.07 : 0.12);
      walkAmount += (targetWalk - walkAmount) * (1 - Math.exp(-safeDt / walkTau));
      if (walkAmount < 0.005 && targetWalk === 0) walkAmount = 0;

      if (sizeChanged && (displayPos ?? visualPos)) {
        applyCanvasTransform((displayPos ?? visualPos)!);
      }

      if (disposed || pending || document.hidden) return;
      if (retryAfter > 0 && now < retryAfter) return;

      // Gaze & petting target: track active toy smoothly, or track cursor when seated OR standing/strolling nearby.
      let p = away;
      lastCursorInsideCanvas = Boolean(cursor && inside(local(cursor)));
      const cursorOnCat = Boolean(cursor && lastCursorInsideCanvas && hit(cursor));
      if (toyWatchPt && !isDragged && !isMoving) {
        const uv = local(toyWatchPt);
        p = {
          x: Math.max(0.05, Math.min(0.95, uv.x)),
          y: Math.max(0.14, Math.min(0.86, uv.y)),
        };
      } else if (cursor && !isDragged && !isMoving && playerStance < 0.25 && lastCursorInsideCanvas) {
        p = local(cursor);
      } else if (cursor && !isDragged && lastRunIntent < 0.25) {
        // Gentle edge-clamped look-at while standing or strolling slowly so the cat notices you!
        const uv = local(cursor);
        if (uv.x > -0.8 && uv.x < 1.8 && uv.y > -0.6 && uv.y < 1.6) {
          p = {
            x: Math.max(0.04, Math.min(0.96, uv.x)),
            y: Math.max(0.12, Math.min(0.84, uv.y)),
          };
        }
      }

      const actNow = driver.playingAction?.id ?? null;
      const calmRestAct = actNow === 'loaf' || actNow === 'curled-sleep' || actNow === 'side-nap' || actNow === 'purr-settle' || actNow === 'slow-blink';
      const activePlayClip = Boolean(actNow) && !calmRestAct;
      const fastMotion =
        walkAmount > 0.02
        || orbitDragging
        || Math.abs(estimatedYawVel) > 0.08
        || (playerStance > 0.008 && playerStance < 0.992)
        || Math.abs(playerStanceVel) > 0.015
        || isDragged
        || isPettingContact
        || cursorOnCat
        || switchingNow
        || activePlayClip;
      const mediumMotion =
        watchingToy
        || voiceOpen > 0.01
        || lastCursorInsideCanvas;

      if (fastMotion) activeUntil = now + 900;

      // Smart adaptive WebGPU frame interval locked 1:1 with visualPos kinematics:
      //   - fast motion / walk / turn / active petting: ~35-40 FPS cap (22ms) -> avoids skipping vblanks on 28ms frames!
      //   - cursor nearby / toy watch / active clip:    ~20 FPS (50ms)
      //   - calm sitting / loaf / sleep / idle:         ~8 FPS  (120ms)
      const minFrameMs = fastMotion || now < activeUntil
        ? 22
        : mediumMotion
          ? 50
          : 120;
      const elapsed = now - last;
      if (elapsed < minFrameMs) return;
      last = now;

      // Advance kinematics in exact lockstep with the frame we are about to render & paint!
      // Eliminates CSS-ahead-of-bitmap skating completely at every framerate, while allowing up
      // to 0.18s per step so a brief system busy spell never leaves visualPos trailing far behind.
      const kinDt = lastKinematicsAt > 0
        ? Math.max(0.006, Math.min(0.18, (now - lastKinematicsAt) / 1000))
        : safeDt;
      lastKinematicsAt = now;
      stepKinematics(kinDt);

      if (inside(p)) napUntil = 0;
      const nap = !watchingToy && (now < napUntil || (state.state === 'sleep' && !inside(p)));
      void draw(inside(p) ? p : away, kinDt, nap).catch((error) => {
        if (!disposed) {
          consecutiveFailures += 1;
          const backoffMs = Math.min(30000, 2500 * Math.pow(2, Math.min(4, consecutiveFailures - 1)));
          retryAfter = performance.now() + backoffMs;
          setLoadingVisual(false, model);
          if (native) {
            void invoke('debug_log', {
              message: `[kitten] frame error #${consecutiveFailures} (retry in ${Math.round(backoffMs / 1000)}s): ${error instanceof Error ? error.message : String(error)}`,
            }).catch(() => {});
          }
          if (consecutiveFailures === 1 || consecutiveFailures === 3) {
            onFailure(error);
          }
        }
      });
    },
    hitTest: hit,
    pettingHitTest(p, exposed) {
      if (!hit(p)) return null;
      const uv = local(p);
      const headOnRight = Math.sin(estimatedBodyYaw) > 0.15;
      const headHoriz = headOnRight ? uv.x > 0.44 : uv.x < 0.56;
      const onHead = headHoriz && uv.y < 0.58;
      if (exposed && !onHead) return 'belly';
      return onHead ? 'head' : 'body';
    },
    visualPosition: () => (displayPos ? { ...displayPos } : visualPos ? { ...visualPos } : null),
    headScreenPoint: () => {
      const dirX = Math.sin(estimatedBodyYaw) * 0.14;
      const headY = Math.max(0.14, renderedAnchorY - (playerStance > 0.5 ? 0.50 : 0.52));
      return { x: left + width * (0.5 + dirX), y: top + height * headY };
    },
    rumpScreenPoint: (onGround = false) => {
      // Exact 3D perspective projection of the cat's actual rump under the tail root (or the floor directly beneath it)
      // at the live world-space `estimatedBodyYaw`, squat height, and studio camera!
      // Note: lingxi's lumbar shortening in play.js pulls its rump slightly closer to rotPivot (-0.21 vs -0.34).
      const actId = driver.playingAction?.id ?? '';
      const rumpZ = renderedModel === 'lingxi' ? -0.22 : -0.34;
      const rumpY = onGround
        ? 0.01
        : (actId === 'potty-poop' || actId === 'potty-squat')
          ? 0.14
          : actId === 'potty-pee'
            ? 0.18
            : 0.36;
      const wx = Math.sin(estimatedBodyYaw) * rumpZ;
      const wz = Math.cos(estimatedBodyYaw) * rumpZ;
      const proj = projectKittenPoint(wx, rumpY, wz, estimatedTargetY, estimatedTargetZ, estimatedCamPitch, estimatedCamDist);
      return {
        x: left + width * Math.max(0.08, Math.min(0.92, proj.canvasX)),
        y: top + height * Math.max(0.18, Math.min(0.96, proj.canvasY)),
      };
    },
    screenExtent: () => ({
      above: height * Math.max(0.58, renderedAnchorY - 0.08),
      below: height * Math.max(0.24, 1 - renderedAnchorY + 0.02),
      halfWidth: width * 0.36,
    }),
    describeCapabilities: () => ({
      ...driver.describeCapabilities(),
      frames,
      contact,
      model,
      coat,
      walk: Number(playerStance.toFixed(2)),
      toyMode: featherCloseMode,
    }),
    dispose() {
      disposed = true;
      abort.abort();
      loader.remove();
      burst.remove();
      canvas.remove();
      driver.dispose();
      if (native) void invoke('stop_kitten').catch(() => {});
    },
  };
}
