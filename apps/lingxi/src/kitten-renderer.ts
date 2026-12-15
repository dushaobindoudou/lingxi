// Local model adapter. The desktop clock requests a frame from a local,
// isolated Chrome instance. World coordinates never leave the desktop window.
import type { Renderer } from '../../../packages/desktop-host-contract/index.d.ts';

import { invoke, isTauri } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { createThreeRenderer } from './renderer.ts';
import type { DirectorFrame } from './anim/director.ts';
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
  computeAlignedStep,
  evaluateKittenToyContact,
  headingToBodyYaw,
  shortestTurnDelta,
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

// Canvas CSS width at zoom=1.0 calibrated to kitten-player.js's constant studio camera distance
// (fixedCamDist = 2.46 * 1.16 for lingxi) so ears, paws, tail tips, and leaps stay crisp and unclipped.
const BASE_WIDTH = 468;

// Close-range play radius for the global foxtail wand (stayed in unified desktop view — no jarring back-camera flip).
const FEATHER_PLAY_ENTER_RATIO = 0.42;
const FEATHER_PLAY_EXIT_RATIO = 0.56;

const STRIKE_ACTIONS = new Set(['toy-swat', 'pounce', 'hop-catch', 'paw-reach']);

function footAnchorY(model: KittenModelId, _stand: number): number {
  // With constant studio camera distance in kitten-player.js, the floor plane stays rock-solid
  // across sitting, rising, walking, and settling — zero vertical hopping!
  return model === 'lingxi' ? 0.78 : 0.85;
}

function strideFractionOfWidth(model: KittenModelId): number {
  // Exact 1:1 match to kitten-player.js fixedCamDist & baseStride / duty:
  // - lingxi (size 1.08): (0.42 / 0.66) * (2/3) / (2 * 2.46 * 1.16 * tan(14 deg)) = 0.2981
  // - adult a (size 1.00): (0.50 / 0.66) * (2/3) / (2 * 2.42 * 1.16 * tan(14 deg)) = 0.3608
  // - adult b/c (size 1.13): (0.50 / 0.66) * (2/3) / (2 * (2.2*1.13+0.22) * 1.16 * tan(14 deg)) = 0.3226
  if (model === 'lingxi') return 0.298;
  if (model === 'a') return 0.361;
  return 0.323;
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
      will-change: transform, filter, opacity;
      transition: opacity 220ms ease, filter 240ms ease;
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

export function createKittenRenderer(
  onFailure: (error: unknown) => void,
  initial?: { model?: string; coat?: string },
): Renderer & { ready: Promise<void> } {
  const native = isTauri() && !(import.meta.env.DEV && import.meta.env.VITE_LINGXI_KITTEN === '1');
  let sample: DirectorFrame | undefined;
  let elevation = 0;
  let zoom = 1;
  let viewport = 720;

  let visualPos: Point | null = null;
  let displayPos: Point | null = null;
  let targetPos: Point | null = null;
  let lastEnginePos: Point | null = null;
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
  let screenHeading = Math.PI;
  // Mirrors kitten-player.js's world-space bodyYaw spring (omega = 8.6, max = 6.2 rad/s) & live cam pitch.
  let estimatedBodyYaw = -0.38;
  let estimatedYawVel = 0;
  let estimatedCamPitch = 0.14;
  let idleFacingSide: 1 | -1 = -1;
  let headingTurnRate = 0;
  let engineHeading: number | undefined;
  let turnHeading: number | undefined;
  let voiceOpen = 0;
  let isDragged = false;
  let isMoving = false;
  let stayStanding = false;
  let sitGraceUntil = 0;
  let movingLatchUntil = 0;
  let activeToySnapshot: { kind: string; position: Point; held?: boolean } | null = null;
  let featherCloseMode = false;
  let lastFeatherPlayAt = 0;
  let lastStateName = 'idle';
  let lastDiagLogAt = 0;

  // Active action progress tracking so kitten-player.js can animate rich 3D actions cleanly!
  let trackedActionId: string | null = null;
  let trackedActionDurationMs = 1000;

  const driver = createThreeRenderer({
    fitCanvasToCat: true,
    driveKitten(frame) {
      sample = frame;
    },
  });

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

  let width = BASE_WIDTH;
  let height = (BASE_WIDTH * 2) / 3;
  let left = 0;
  let top = 0;
  let model: KittenModelId = normalizeKittenModel(initial?.model ?? DEFAULT_KITTEN_MODEL);
  let renderedModel: KittenModelId = model;
  let coat = normalizeKittenCoat(initial?.coat ?? DEFAULT_KITTEN_COAT);
  let last = 0;
  let activeUntil = 0;
  let pending = false;
  let failed = false;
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

  function applyCanvasTransform(pos: Point) {
    const anchorY = footAnchorY(renderedModel, renderedStand);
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
      return hitAlpha[cy * HIT_W + cx] > 56;
    }
    const x0 = Math.max(0, cx - 1);
    const x1 = Math.min(HIT_W - 1, cx + 1);
    const y0 = Math.max(0, cy - 1);
    const y1 = Math.min(HIT_H - 1, cy + 1);
    for (let y = y0; y <= y1; y++) {
      const row = y * HIT_W;
      for (let x = x0; x <= x1; x++) {
        if (hitAlpha[row + x] > 48) return true;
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

  // Runs at full 60/120Hz rAF so screen position glides smoothly with ZERO 25Hz staircase jitter,
  // while accumulating exact (travelX, travelY) for kitten-player.js's live 3D projection odometer!
  function stepKinematics(safeDt: number) {
    const requestedModel = model;
    const switchingModel = requestedModel !== renderedModel;
    const action = currentActionChannel();
    const striking = Boolean(action && STRIKE_ACTIONS.has(action.id) && action.progress < 0.92);
    const frameWalk = striking ? 0 : walkAmount;

    if (switchingModel) {
      playerStance = 0;
      playerStanceVel = 0;
    } else {
      const standForAction = Boolean(action && (STRIKE_ACTIONS.has(action.id) || action.id === 'stalk-crouch'));
      const targetStance = frameWalk > 0.04 || stayStanding || standForAction || isDragged ? 1 : 0;
      const rising = targetStance > playerStance + 0.01;
      const stOmega = rising ? 6.8 : 3.8;
      const stMax = rising ? 2.4 : 1.15;
      const stAccel = (targetStance - playerStance) * stOmega * stOmega - 2 * stOmega * playerStanceVel;
      playerStanceVel = Math.max(-stMax, Math.min(stMax, playerStanceVel + stAccel * safeDt));
      playerStance = Math.max(0, Math.min(1, playerStance + playerStanceVel * safeDt));
      if (Math.abs(targetStance - playerStance) < 0.002 && Math.abs(playerStanceVel) < 0.015) {
        playerStance = targetStance;
        playerStanceVel = 0;
      }
    }
    renderedStand = smooth01(playerStance);

    // Mirror kitten-player.js's live 3/4 camera pitch lift (stays locked during mid-walk stayStanding pauses!)
    const standMix = smooth01((playerStance - 0.42) / 0.36);
    const pitchMix = Math.max(frameWalk > 0.06 ? standMix * frameWalk : 0, stayStanding ? standMix : 0);
    const baseCamPitch = requestedModel === 'lingxi' ? 0.14 : 0.12;
    const targetCamPitch = baseCamPitch + elevation + pitchMix * (0.14 + 0.44 * Math.abs(Math.sin(screenHeading)));
    estimatedCamPitch += (targetCamPitch - estimatedCamPitch) * (1 - Math.exp(-safeDt * 9.0));

    let stepDx = 0;
    let stepDy = 0;
    let stepSpeed = 0;
    let stepAlign = 1;
    let reverseBlocked = false;

    if (!isDragged && !switchingModel && !striking && isMoving && playerStance >= 0.42 && visualPos && targetPos) {
      const gapX = targetPos.x - visualPos.x;
      const gapY = targetPos.y - visualPos.y;
      const gapDist = Math.hypot(gapX, gapY);
      if (gapDist > 0.05) {
        const stepRamp = smooth01((playerStance - 0.42) / 0.36);
        const catchup = gapDist > 16 ? Math.min(1.28, 1 + (gapDist - 16) / 160) : 1;
        const minScreenSpeed = Math.max(20, width * strideFractionOfWidth(requestedModel) * 0.45);
        const desiredSpeed = Math.max(smoothSpeed, minScreenSpeed) * catchup * (0.45 + 0.65 * stepRamp);
        const maxStep = Math.max(0.5, Math.min(48, desiredSpeed * safeDt));

        const aligned = computeAlignedStep({
          visualPos,
          targetPos,
          bodyYaw: estimatedBodyYaw,
          maxStepPx: maxStep,
          camPitch: estimatedCamPitch,
        });
        stepDx = aligned.stepX;
        stepDy = aligned.stepY;
        stepAlign = aligned.alignment;
        reverseBlocked = aligned.reverseBlocked;

        const prevHeading = screenHeading;
        // Prefer smooth engineHeading when close so sub-pixel gap noise never jitters heading!
        const desiredHeading = gapDist > 10
          ? aligned.desiredHeading
          : Number.isFinite(engineHeading) ? engineHeading! : aligned.desiredHeading;
        const deltaH = wrapAngle(desiredHeading - screenHeading);
        screenHeading = wrapAngle(screenHeading + deltaH * (1 - Math.exp(-safeDt / 0.08)));
        const rawTurn = wrapAngle(screenHeading - prevHeading) / safeDt;
        headingTurnRate += (rawTurn - headingTurnRate) * (1 - Math.exp(-safeDt / 0.12));

        if (!reverseBlocked && (Math.abs(stepDx) > 1e-5 || Math.abs(stepDy) > 1e-5)) {
          visualPos = {
            x: visualPos.x + stepDx,
            y: visualPos.y + stepDy,
          };
          displayPos = { ...visualPos };
          const safeW = Math.max(64, width);
          travelX += stepDx / safeW;
          travelY += stepDy / safeW;
          const deltaTravel = aligned.groundStepPx / safeW;
          travelNorm += deltaTravel;
          const strideFrac = strideFractionOfWidth(requestedModel);
          gaitCycles += deltaTravel / strideFrac;
          stepSpeed = aligned.groundStepPx / safeDt;
        }
      }
    } else if (!isMoving || striking) {
      headingTurnRate *= Math.exp(-safeDt / 0.12);
    }

    // Mirror kitten-player.js's exact true 360-degree bodyYaw turning spring (omega = 8.6, max = 6.2).
    // Keep travel heading locked during brief mid-walk pauses (`stayStanding`) so the cat never twists sideways mid-stroll!
    let wantBodyYaw: number;
    if (frameWalk > 0.04 || (stayStanding && !Number.isFinite(turnHeading))) {
      wantBodyYaw = headingToBodyYaw(screenHeading);
      if (Math.abs(Math.sin(wantBodyYaw)) > 0.16) idleFacingSide = Math.sin(wantBodyYaw) >= 0 ? 1 : -1;
    } else if (Number.isFinite(turnHeading)) {
      wantBodyYaw = headingToBodyYaw(turnHeading!);
      if (Math.abs(Math.sin(wantBodyYaw)) > 0.18) idleFacingSide = Math.sin(wantBodyYaw) >= 0 ? 1 : -1;
    } else {
      const side = Math.abs(estimatedBodyYaw) > 0.08 && Math.abs(estimatedBodyYaw) < Math.PI - 0.08
        ? (estimatedBodyYaw < 0 ? -1 : 1)
        : idleFacingSide;
      wantBodyYaw = side * 0.38;
    }
    const dYaw = shortestTurnDelta(estimatedBodyYaw, wantBodyYaw);
    const yOmega = 8.6;
    const yAccel = dYaw * yOmega * yOmega - 2 * yOmega * estimatedYawVel;
    estimatedYawVel = Math.max(-6.2, Math.min(6.2, estimatedYawVel + yAccel * safeDt));
    const yStep = estimatedYawVel * safeDt;
    estimatedBodyYaw = wrapAngle(
      estimatedBodyYaw + (Math.abs(dYaw) < 0.004 && Math.abs(estimatedYawVel) < 0.02 ? dYaw : yStep),
    );

    const stridePxNow = Math.max(24, width * strideFractionOfWidth(requestedModel));
    const effWalkPace = Math.max(28, Math.min(120, stridePxNow * 0.86));
    lastStepDx = stepDx;
    lastStepDy = stepDy;
    lastStepSpeed = stepSpeed;
    lastStepAlign = stepAlign;
    lastReverseBlocked = reverseBlocked;
    lastRunIntent = frameWalk > 0.1 && !reverseBlocked
      ? (lastStateName === 'play_toy' ? 1 : Math.max(0, Math.min(1, ((stepSpeed || smoothSpeed) / effWalkPace - 1.38) / 0.85)))
      : 0;
  }

  async function draw(p: Point, dt: number, nap = false) {
    const requestedModel = model;
    const requestedCoat = coat;
    const switchingModel = requestedModel !== renderedModel;
    const action = currentActionChannel();
    const striking = Boolean(action && STRIKE_ACTIONS.has(action.id) && action.progress < 0.92);
    const frameWalk = striking ? 0 : walkAmount;
    const safeDt = Math.max(0.014, Math.min(0.12, dt));

    if (switchingModel) setLoadingVisual(true, requestedModel);

    // Lightweight throttled motion diagnostic telemetry (~5Hz while active) for offline gait/turn audits.
    const nowDiag = performance.now();
    if (
      native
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
        walk: Number(frameWalk.toFixed(2)),
        run: Number(lastRunIntent.toFixed(2)),
        gait: Number(gaitCycles.toFixed(2)),
        act: action?.id ?? null,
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
    const timeout = setTimeout(() => abort.abort(), cold ? 100000 : 12000);
    pending = true;
    try {
      const stridePx = Math.max(28, width * strideFractionOfWidth(requestedModel));
      const payload = {
        offsets: sample?.offsets,
        face: sample?.face,
        blink: sample?.blink,
        voiceOpen,
        action,
        walk: frameWalk,
        stand: stayStanding,
        run: lastRunIntent,
        travel: travelNorm,
        travelX,
        travelY,
        gait: gaitCycles,
        speed: (lastStepSpeed || smoothSpeed) / stridePx,
        turn: -headingTurnRate,
        heading: screenHeading,
        turnHeading: !isMoving && Number.isFinite(turnHeading) ? turnHeading : undefined,
        dragged: isDragged,
        elevation,
        // Keep unified desktop view for all toys (never snap to back-view CatToyGame camera).
        toyMode: false,
        toyDrawLocal: false,
        toyActive: false,
        toyTap: 0,
      };
      let blob: Blob;
      if (native) {
        const bytes = await invoke<ArrayBuffer>('kitten_frame', {
          input: { ...payload, x: p.x, y: p.y, dt: safeDt, model: requestedModel, coat: requestedCoat, nap },
        });
        const head = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
        const isWebp = head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46;
        blob = new Blob([bytes], { type: isWebp ? 'image/webp' : 'image/png' });
      } else {
        const response = await fetch('/__kitten/frame?' + args, {
          method: 'POST',
          headers: { 'X-Lingxi-Preview': '1' },
          signal: abort.signal,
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
        if (abort.signal.aborted) throw Error('Kitten frame cancelled');
        if (canvas.width !== image.width || canvas.height !== image.height) {
          canvas.width = image.width;
          canvas.height = image.height;
        }
        g.globalCompositeOperation = 'copy';
        g.drawImage(image, 0, 0);
        const maskNow = performance.now();
        if (!hitAlpha || switchingModel || lastCursorInsideCanvas || maskNow - lastHitMaskAt >= 120) {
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
      frames++;
    } finally {
      clearTimeout(timeout);
      pending = false;
    }
  }

  const away = { x: -1, y: -1 };
  const ready = draw(away, 1 / 60);
  let disposed = false;
  let performanceWidth = 0;

  return {
    ready,
    capabilities: driver.capabilities,
    mount(target) {
      target.prepend(canvas);
      target.append(burst);
      target.append(loader);
      driver.mount(target);
    },
    resize(w, h) {
      viewport = h;
      driver.resize(w, h);
    },
    setScale(scale) {
      zoom = Math.max(0.15, scale);
      driver.setScale(scale);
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
      elevation = id === 'overhead' ? 0.36 : id === 'look-up' ? -0.08 : id === 'eye-level' ? -0.04 : 0;
      driver.setCameraPreset?.(id);
    },
    setPerformanceScale(fraction, seconds) {
      performanceWidth = fraction ? fraction * viewport * 2.55 : 0;
      driver.setPerformanceScale?.(fraction, seconds);
    },
    locomotionPace() {
      const w = performanceWidth || BASE_WIDTH * zoom;
      const stridePx = w * strideFractionOfWidth(model);
      // Calm, natural feline walk rhythm (~0.86 cycles/sec) across all scales,
      // foreshortened on screen Y by live sin(camPitch) so vertical & horizontal legs step at identical cadence!
      const baseWorldSpeed = Math.max(28, Math.min(120, stridePx * 0.86));
      if (!isMoving) return baseWorldSpeed;
      const baseCamPitch = model === 'lingxi' ? 0.14 : 0.12;
      const steadyPitch = baseCamPitch + elevation + 0.14 + 0.44 * Math.abs(Math.sin(screenHeading));
      const projY = verticalProjectionScale(Math.max(estimatedCamPitch, steadyPitch));
      return baseWorldSpeed * Math.hypot(Math.cos(screenHeading), Math.sin(screenHeading) * projY);
    },
    sprintPace() {
      const w = performanceWidth || BASE_WIDTH * zoom;
      const stridePx = w * strideFractionOfWidth(model);
      // Energetic feline bounding gallop (~2.45 cycles/sec) scaled with cat size & 3D perspective projection.
      const baseSprint = Math.max(135, Math.min(340, stridePx * 2.45));
      if (!isMoving) return baseSprint;
      const baseCamPitch = model === 'lingxi' ? 0.14 : 0.12;
      const steadyPitch = baseCamPitch + elevation + 0.14 + 0.44 * Math.abs(Math.sin(screenHeading));
      const projY = verticalProjectionScale(Math.max(estimatedCamPitch, steadyPitch));
      return baseSprint * Math.hypot(Math.cos(screenHeading), Math.sin(screenHeading) * projY);
    },
    playAction(id) {
      const resolved = resolveActionAlias(id);
      if (STRIKE_ACTIONS.has(resolved)) {
        // Plant feet immediately when swatting/pouncing a toy so the 3D strike plays crisply!
        movingLatchUntil = 0;
        isMoving = false;
      }
      activeUntil = performance.now() + 2600;
      return driver.playAction?.(resolved) ?? false;
    },
    get playingAction() {
      return driver.playingAction;
    },
    playExpression(name, holdMs = 5000) {
      if (name === '闭眼休息') napUntil = performance.now() + holdMs;
      activeUntil = performance.now() + 1400;
      return driver.playExpression?.(name, holdMs) ?? false;
    },
    get currentExpression() {
      return driver.currentExpression;
    },
    get needsRebuild() {
      return driver.needsRebuild;
    },
    applyCustomAssets: (payload) => driver.applyCustomAssets?.(payload) ?? [],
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
    takeLunge: () => driver.takeLunge?.() ?? null,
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
      // bodyYaw > 0 faces screen right (+X), so head is on the right when sin(bodyYaw) > 0.15!
      const headOnRight = Math.sin(estimatedBodyYaw) > 0.15;
      const onHead = headOnRight ? uv.x > 0.50 && uv.y < 0.62 : uv.x < 0.50 && uv.y < 0.62;
      const onRump = headOnRight ? uv.x < 0.36 : uv.x > 0.64;
      activeUntil = performance.now() + 1800;
      if (onHead) return 'nose';
      if (onRump) return 'paw';
      return 'body' as 'nose';
    },
    render(state, dt, cursor) {
      driver.render(state, dt, cursor);
      const now = performance.now();
      const safeDt = dt > 1e-4 ? Math.min(0.12, dt) : 1 / 60;
      lastStateName = state.state;
      targetPos = { x: state.position.x, y: state.position.y };
      const extraState = state as { heading?: number; turning?: number; voiceOpen?: number };
      engineHeading = extraState.heading;
      voiceOpen = Number.isFinite(extraState.voiceOpen) ? extraState.voiceOpen! : 0;
      activeToySnapshot = state.toy ? { kind: state.toy.kind, position: state.toy.position, held: (state.toy as { held?: boolean }).held } : null;

      if (!visualPos) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        lastEnginePos = { ...targetPos };
        applyCanvasTransform(displayPos);
      }

      const baseW = performanceWidth || BASE_WIDTH * zoom;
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

      // Smoothly orient cat toward active toy when standing still / watching held yarn ball / close to wand.
      const toyWatchPt = state.toy && state.toy.kind !== 'pet' ? state.toy.position : null;
      const toyWatchDist = toyWatchPt ? Math.hypot(toyWatchPt.x - visualPos.x, toyWatchPt.y - visualPos.y) : Infinity;
      const watchingToy = Boolean(
        toyWatchPt
        && (
          featherCloseMode
          || (state.toy?.kind === 'yarn' && ((state.toy as { held?: boolean }).held || toyWatchDist < width * 0.9))
          || (state.toy?.kind === 'laser' && toyWatchDist < width * 0.85)
        ),
      );

      if (watchingToy && toyWatchPt && toyWatchDist > 8) {
        turnHeading = Math.atan2(toyWatchPt.y - visualPos.y, toyWatchPt.x - visualPos.x);
        if (featherCloseMode && !driver.playingAction && now - lastFeatherPlayAt > 2400) {
          lastFeatherPlayAt = now;
          driver.playAction?.(wandDist < width * 0.28 ? 'hop-catch' : 'stalk-crouch');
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
      const activeStrike = Boolean(driver.playingAction && STRIKE_ACTIONS.has(driver.playingAction.id));
      const inTravelState = state.state === 'wander' || state.state === 'ai_directed' || state.state === 'play_toy';
      const movingState =
        !activeStrike
        && !featherCloseMode
        && inTravelState;

      // Stay standing calmly on all four paws during mid-walk observation pauses (naturalWander)
      // and for a calm 650ms settle beat after arriving, so the cat NEVER sits down only to pop right back up!
      if (inTravelState && !featherCloseMode) {
        sitGraceUntil = now + 650;
      } else if (state.state === 'sleep' || state.state === 'dragged') {
        sitGraceUntil = 0;
      }
      stayStanding = !isDragged && !featherCloseMode && (inTravelState || now < sitGraceUntil);

      const switchingNow = model !== renderedModel || loadingShown;
      if (isDragged) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        applyCanvasTransform(displayPos);
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
      } else if (switchingNow) {
        // Freeze the cat completely in place while switching 3D models so it never drifts under the morph loader!
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
        stayStanding = false;
        walkAmount = 0;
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

        if (movingState && (engineMoved > 0.02 || gapDist > 2.0)) {
          movingLatchUntil = now + 180;
        }
        // Finish any walk gap cleanly without abandoning mid-stand!
        const finishingWalk = !activeStrike && !featherCloseMode && gapDist > 2.2;
        isMoving = !activeStrike && (now < movingLatchUntil || finishingWalk);

        if (isMoving && playerStance < 0.45 && gapDist > 4) {
          const desired = Math.atan2(targetPos.y - visualPos.y, targetPos.x - visualPos.x);
          screenHeading = wrapAngle(screenHeading + wrapAngle(desired - screenHeading) * (1 - Math.exp(-safeDt / 0.12)));
        }
      }

      // Smooth walk intent gate (zero delay when a strike action fires!).
      const targetWalk = isMoving ? 1 : 0;
      const walkTau = activeStrike ? 0.04 : (targetWalk > walkAmount ? 0.09 : 0.14);
      walkAmount += (targetWalk - walkAmount) * (1 - Math.exp(-safeDt / walkTau));
      if (walkAmount < 0.005 && targetWalk === 0) walkAmount = 0;

      // Advance locomotion, stance, heading & odometer at full 60/120Hz rAF for butter-smooth glide!
      stepKinematics(safeDt);
      if (visualPos && (isMoving || sizeChanged || Math.abs(lastStepDx) > 1e-5 || Math.abs(lastStepDy) > 1e-5)) {
        applyCanvasTransform(visualPos);
      }

      if (disposed || pending || failed || document.hidden) return;

      // Gaze target: track active toy smoothly even when outside the cat's canvas, or track cursor when nearby!
      let p = away;
      lastCursorInsideCanvas = Boolean(cursor && inside(local(cursor)));
      if (toyWatchPt && !isDragged && !isMoving) {
        const uv = local(toyWatchPt);
        // Clamp to edges so pet.js turns head/eyes smoothly toward the toy without false skin-petting contact.
        p = {
          x: Math.max(0.05, Math.min(0.95, uv.x)),
          y: Math.max(0.14, Math.min(0.86, uv.y)),
        };
      } else if (cursor && !isDragged && lastCursorInsideCanvas) {
        p = local(cursor);
      }

      const fastMotion =
        walkAmount > 0.02
        || Math.abs(estimatedYawVel) > 0.08
        || (playerStance > 0.008 && playerStance < 0.992)
        || Math.abs(playerStanceVel) > 0.015
        || isDragged
        || switchingNow;
      const actNow = driver.playingAction?.id ?? null;
      const calmRestAct = actNow === 'loaf' || actNow === 'curled-sleep' || actNow === 'side-nap' || actNow === 'purr-settle' || actNow === 'slow-blink';
      const mediumMotion =
        watchingToy
        || voiceOpen > 0.01
        || lastCursorInsideCanvas
        || (Boolean(actNow) && !calmRestAct);

      if (fastMotion) activeUntil = now + 900;

      // Smart adaptive WebGPU frame interval (screen translation still glides at native 120Hz CSS rAF!):
      //   - fast motion / walk / turn / transition: ~35 FPS (28ms)
      //   - cursor hover / toy watch / active clip: ~22 FPS (46ms)
      //   - calm sitting / loaf / sleep / idle:     ~9 FPS  (112ms) -> cuts idle Chrome GPU/CPU drastically!
      const minFrameMs = fastMotion || now < activeUntil
        ? 28
        : mediumMotion
          ? 46
          : 112;
      const elapsed = now - last;
      if (elapsed < minFrameMs) return;
      last = now;
      if (inside(p)) napUntil = 0;
      const nap = !watchingToy && (now < napUntil || (state.state === 'sleep' && !inside(p)));
      void draw(inside(p) ? p : away, Math.min(0.12, elapsed / 1000), nap).catch((error) => {
        if (!disposed) {
          failed = true;
          setLoadingVisual(false, model);
          onFailure(error);
        }
      });
    },
    hitTest: hit,
    pettingHitTest(p, exposed) {
      if (!hit(p)) return null;
      const uv = local(p);
      const headOnRight = Math.sin(estimatedBodyYaw) > 0.15;
      const headSide = headOnRight ? uv.x > 0.42 : uv.x < 0.58;
      if (exposed && !headSide) return 'belly';
      return headSide ? 'head' : 'body';
    },
    headScreenPoint: () => {
      const dirX = Math.sin(estimatedBodyYaw) * 0.14;
      return { x: left + width * (0.5 + dirX), y: top + height * 0.34 };
    },
    rumpScreenPoint: () => {
      const dirX = -Math.sin(estimatedBodyYaw) * 0.16;
      return { x: left + width * (0.5 + dirX), y: top + height * 0.62 };
    },
    screenExtent: () => ({ above: height * 0.68, below: height * 0.10, halfWidth: width * 0.36 }),
    describeCapabilities: () => ({
      ...(driver.describeCapabilities?.() as object),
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
