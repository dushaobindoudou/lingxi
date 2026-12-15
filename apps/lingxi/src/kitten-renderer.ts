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
  KITTEN_MODELS,
  isValidKittenCoat,
  nextKittenCoat,
  nextKittenModel,
  normalizeKittenCoat,
  normalizeKittenModel,
  type KittenModelId,
} from './data/kitten-catalogue.ts';

export { nextKittenCoat, nextKittenModel };

type Point = { x: number; y: number };

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth01 = (u: number) => {
  const v = Math.max(0, Math.min(1, u));
  return v * v * (3 - 2 * v);
};

// Canvas CSS width at zoom=1.0 is scaled by 1.16x (444 vs 384) to match FRAME_PAD = 1.16
// in kitten-player.js: identical on-screen cat size with +16% invisible safety margin
// so ears, paws, tail tips, stretches, and belly rolls never get truncated.
const BASE_WIDTH = 444;

// Distance threshold for global foxtail wand to switch between desktop chase (far)
// and native 3D CatToyGame close-range pounce/somersault/pin play (near).
const WAND_ENTER_CLOSE_PX = 215;
const WAND_EXIT_CLOSE_PX = 285;

function footAnchorY(model: KittenModelId, stand: number): number {
  const idle = model === 'lingxi' ? 0.77 : 0.85;
  const walk = model === 'lingxi' ? 0.77 : model === 'a' ? 0.89 : 0.87;
  return idle + (walk - idle) * stand;
}

function strideFractionOfWidth(model: KittenModelId): number {
  if (model === 'lingxi') return 0.249;
  if (model === 'a') return 0.318;
  return 0.288;
}

const LOADER_STYLE_ID = 'lingxi-kitten-loader-style';
function ensureLoaderStyles() {
  if (document.getElementById(LOADER_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = LOADER_STYLE_ID;
  style.textContent = `
    .lx-kitten-loader {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 9500;
      pointer-events: none;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(255, 250, 243, 0.92);
      border: 1px solid rgba(196, 146, 108, 0.32);
      box-shadow: 0 8px 22px rgba(64, 38, 22, 0.16);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: #5C3D28;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      transition: opacity 160ms ease;
    }
    .lx-kitten-loader[hidden] { display: none; }
    .lx-kitten-spinner {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 2px solid rgba(214, 128, 68, 0.28);
      border-top-color: #D68044;
      animation: lx-kitten-spin 0.72s linear infinite;
      flex-shrink: 0;
    }
    @keyframes lx-kitten-spin {
      to { transform: rotate(360deg); }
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
  let gaitCycles = 0;
  let smoothSpeed = 0;
  let screenHeading = Math.PI;
  let estimatedYaw = 0.36;
  let headingTurnRate = 0;
  let engineHeading: number | undefined;
  let turnHeading: number | undefined;
  let voiceOpen = 0;
  let isDragged = false;
  let isMoving = false;
  let movingLatchUntil = 0;

  // Active action progress tracking so kitten-player.js can animate rich 3D actions cleanly!
  let trackedActionId: string | null = null;
  let trackedActionDurationMs = 1000;

  // Global desktop wand -> dual-zone close native 3D CatToyGame vs far desktop chase
  let wandCloseMode = false;
  let toyTapSeq = 0;

  const driver = createThreeRenderer({
    fitCanvasToCat: true,
    driveKitten(frame) {
      sample = frame;
    },
  });

  const canvas = document.createElement('canvas');
  canvas.dataset.renderStyle = 'kitten';
  Object.assign(canvas.style, {
    position: 'absolute',
    pointerEvents: 'none',
    left: '0',
    top: '0',
    willChange: 'transform',
    transition: 'opacity 180ms ease',
  });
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
  const abort = new AbortController();

  ensureLoaderStyles();
  const loader = document.createElement('div');
  loader.className = 'lx-kitten-loader';
  loader.hidden = true;
  loader.innerHTML = '<span class="lx-kitten-spinner"></span><span class="lx-kitten-loader-text">切换猫咪中…</span>';
  const loaderText = loader.querySelector('.lx-kitten-loader-text') as HTMLElement;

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

  function setLoadingVisual(loading: boolean, targetModel: KittenModelId) {
    if (loading === loadingShown) return;
    loadingShown = loading;
    if (loading) {
      const spec = KITTEN_MODELS.find((m) => m.id === targetModel);
      loaderText.textContent = spec ? `正在换装「${spec.name}」…` : '切换猫咪中…';
      loader.hidden = false;
      canvas.style.opacity = '0.72';
      positionLoader();
    } else {
      loader.hidden = true;
      canvas.style.opacity = '1';
    }
    if (isTauri()) {
      void emit('kitten-model-loading', { model: targetModel, loading }).catch(() => {});
    }
  }

  function positionLoader() {
    if (loader.hidden) return;
    const cx = Math.max(84, Math.min(window.innerWidth - 84, left + width * 0.5));
    const cy = Math.max(28, top + height * 0.26);
    loader.style.transform = `translate(${Math.round(cx)}px,${Math.round(cy)}px) translate(-50%,-50%)`;
  }

  function applyCanvasTransform(pos: Point) {
    const anchorY = wandCloseMode ? 0.84 : footAnchorY(renderedModel, renderedStand);
    left = pos.x - width * 0.5;
    top = pos.y - height * anchorY;
    canvas.style.transform = `translate3d(${left.toFixed(1)}px,${top.toFixed(1)}px,0)`;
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

  async function draw(p: Point, dt: number, nap = false) {
    const requestedModel = model;
    const requestedCoat = coat;
    const switchingModel = requestedModel !== renderedModel;
    const frameWalk = wandCloseMode ? 0 : walkAmount;
    const safeDt = Math.max(0.014, Math.min(0.12, dt));

    if (switchingModel) setLoadingVisual(true, requestedModel);

    // Mirror kitten-player.js's critically damped S-curve sit <-> stand spring
    // (~0.72s unhurried rise, ~1.05s gentle settle) so locomotion waits until standing!
    let nextStance = playerStance;
    let nextStanceVel = playerStanceVel;
    if (switchingModel || wandCloseMode) {
      nextStance = 0;
      nextStanceVel = 0;
    } else {
      const targetStance = frameWalk > 0.04 ? 1 : 0;
      const rising = targetStance > nextStance + 0.01;
      const stOmega = rising ? 4.6 : 3.4;
      const stMax = rising ? 1.55 : 1.05;
      const stAccel = (targetStance - nextStance) * stOmega * stOmega - 2 * stOmega * nextStanceVel;
      nextStanceVel = Math.max(-stMax, Math.min(stMax, nextStanceVel + stAccel * safeDt));
      nextStance = Math.max(0, Math.min(1, nextStance + nextStanceVel * safeDt));
      if (Math.abs(targetStance - nextStance) < 0.002 && Math.abs(nextStanceVel) < 0.015) {
        nextStance = targetStance;
        nextStanceVel = 0;
      }
    }

    let framePos = visualPos ? { ...visualPos } : targetPos ? { ...targetPos } : null;
    let frameTravel = travelNorm;
    let frameGait = gaitCycles;
    let stepSpeed = 0;

    if (!isDragged && !switchingModel && !wandCloseMode && isMoving && playerStance >= 0.80 && framePos && targetPos) {
      const gapX = targetPos.x - framePos.x;
      const gapY = targetPos.y - framePos.y;
      const gapDist = Math.hypot(gapX, gapY);
      if (gapDist > 0.25) {
        const dirX = gapX / gapDist;
        const dirY = gapY / gapDist;
        const verticalRatio = Math.abs(dirY);
        const speedScale = 1 - 0.32 * verticalRatio;
        const maxStep = Math.max(8, Math.min(44, Math.max(smoothSpeed, 76) * speedScale * safeDt * 1.40));
        const stepPx = Math.min(gapDist, maxStep);
        const stepX = dirX * stepPx;
        const stepY = dirY * stepPx;
        framePos = {
          x: framePos.x + stepX,
          y: framePos.y + stepY,
        };
        const groundStepPx = Math.hypot(stepX, stepY / 0.68);
        const deltaTravel = groundStepPx / Math.max(64, width);
        frameTravel = travelNorm + deltaTravel;
        const strideFrac = strideFractionOfWidth(requestedModel);
        frameGait = gaitCycles + deltaTravel / strideFrac;
        stepSpeed = groundStepPx / safeDt;

        const prevHeading = screenHeading;
        const desiredHeading = gapDist > 4
          ? Math.atan2(gapY, gapX)
          : Number.isFinite(engineHeading) ? engineHeading! : screenHeading;
        const deltaH = wrapAngle(desiredHeading - screenHeading);
        screenHeading = wrapAngle(screenHeading + deltaH * (1 - Math.exp(-safeDt / 0.11)));
        const rawTurn = wrapAngle(screenHeading - prevHeading) / safeDt;
        headingTurnRate += (rawTurn - headingTurnRate) * (1 - Math.exp(-safeDt / 0.14));
      }
    } else if (!isMoving) {
      headingTurnRate *= Math.exp(-safeDt / 0.14);
    }

    const wantYaw = nextStance > 0.05
      ? wrapAngle(screenHeading - Math.PI / 2)
      : Number.isFinite(turnHeading)
        ? wrapAngle(turnHeading! - Math.PI / 2)
        : estimatedYaw < 0 ? -0.36 : 0.36;
    estimatedYaw = wrapAngle(estimatedYaw + wrapAngle(wantYaw - estimatedYaw) * (1 - Math.exp(-safeDt * 6)));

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
        action: currentActionChannel(),
        walk: frameWalk,
        travel: frameTravel,
        gait: frameGait,
        speed: (stepSpeed || smoothSpeed) / stridePx,
        turn: -headingTurnRate,
        heading: screenHeading,
        turnHeading: !isMoving && Number.isFinite(turnHeading) ? turnHeading : undefined,
        dragged: isDragged,
        elevation,
        toyMode: wandCloseMode,
        // Global desktop-toys overlay draws the full-screen foxtail wand smoothly without clipping.
        toyDrawLocal: false,
        toyActive: wandCloseMode,
        toyTap: toyTapSeq,
      };
      let blob: Blob;
      if (native) {
        const bytes = await invoke<ArrayBuffer>('kitten_frame', {
          input: { ...payload, x: p.x, y: p.y, dt: safeDt, model: requestedModel, coat: requestedCoat, nap },
        });
        blob = new Blob([bytes], { type: 'image/png' });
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
        refreshHitMask(image);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (!frames && (!hit({ x: left + width / 2, y: top + height / 2 }, true) || hit({ x: left, y: top }, true))) {
        throw Error('Missing cat or opaque backdrop');
      }
      renderedModel = requestedModel;
      playerStance = nextStance;
      playerStanceVel = nextStanceVel;
      renderedStand = smooth01(playerStance);
      travelNorm = frameTravel;
      gaitCycles = frameGait;
      if (!isDragged && framePos) {
        visualPos = framePos;
        if (!displayPos) displayPos = { ...framePos };
      }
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
      elevation = id === 'overhead' ? 0.42 : id === 'look-up' ? -0.1 : id === 'eye-level' ? -0.06 : 0;
      driver.setCameraPreset?.(id);
    },
    setPerformanceScale(fraction, seconds) {
      performanceWidth = fraction ? fraction * viewport * 2.55 : 0;
      driver.setPerformanceScale?.(fraction, seconds);
    },
    locomotionPace() {
      const w = performanceWidth || BASE_WIDTH * zoom;
      return Math.max(46, Math.min(115, w * 0.19));
    },
    sprintPace() {
      const w = performanceWidth || BASE_WIDTH * zoom;
      return Math.max(110, Math.min(260, w * 0.56));
    },
    playAction(id) {
      const resolved = resolveActionAlias(id);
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
    toyInteraction: (request) => driver.toyInteraction?.(request) ?? null,
    takeLunge: () => driver.takeLunge?.() ?? null,
    // Region-aware tap/boop for crisp single-click interactions & global wand flicks!
    boopAt(point) {
      if (wandCloseMode) {
        toyTapSeq += 1;
        activeUntil = performance.now() + 2200;
        return null;
      }
      if (!hit(point)) return null;
      const uv = local(point);
      const headOnRight = Math.sin(estimatedYaw) < -0.15;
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
      targetPos = { x: state.position.x, y: state.position.y };
      const extraState = state as { heading?: number; turning?: number; voiceOpen?: number };
      engineHeading = extraState.heading;
      voiceOpen = Number.isFinite(extraState.voiceOpen) ? extraState.voiceOpen! : 0;

      if (!visualPos) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        lastEnginePos = { ...targetPos };
        applyCanvasTransform(displayPos);
      }

      // Dual-zone global foxtail wand:
      // - Far away -> chase across the entire desktop using full 3D walk/trot!
      // - Within reach (with hysteresis) -> engage native 3D CatToyGame (peek, crouch, somersault, pin, swat)!
      const isFeather = state.toy?.kind === 'feather';
      const wandPt = isFeather ? (cursor ?? state.toy!.position) : null;
      const wandDist = wandPt ? Math.hypot(wandPt.x - visualPos.x, wandPt.y - visualPos.y) : Infinity;
      const nextCloseWand = isFeather && (wandCloseMode ? wandDist <= WAND_EXIT_CLOSE_PX : wandDist <= WAND_ENTER_CLOSE_PX);
      if (nextCloseWand !== wandCloseMode) {
        wandCloseMode = nextCloseWand;
        activeUntil = now + 2600;
      }

      const baseW = performanceWidth || BASE_WIDTH * zoom;
      const nextWidth = wandCloseMode ? baseW * 1.12 : baseW;
      const sizeChanged = Math.abs(nextWidth - width) > 0.5;
      width = nextWidth;
      height = (width * 2) / 3;

      if (state.state === 'idle' && Number.isFinite(extraState.turning) && Math.abs(extraState.turning!) > 0.05 && Number.isFinite(engineHeading)) {
        turnHeading = engineHeading;
      } else if (state.state !== 'idle' || wandCloseMode) {
        turnHeading = undefined;
      }

      const engineMoved = lastEnginePos
        ? Math.hypot(targetPos.x - lastEnginePos.x, targetPos.y - lastEnginePos.y)
        : 0;
      lastEnginePos = { ...targetPos };

      isDragged = state.state === 'dragged';
      const movingState =
        !wandCloseMode && (state.state === 'wander' || state.state === 'ai_directed' || state.state === 'play_toy');

      if (isDragged) {
        visualPos = { ...targetPos };
        displayPos = { ...targetPos };
        applyCanvasTransform(displayPos);
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
      } else if (wandCloseMode) {
        displayPos = { ...visualPos };
        if (sizeChanged) applyCanvasTransform(displayPos);
        movingLatchUntil = 0;
        smoothSpeed = 0;
        isMoving = false;
      } else {
        const gapDist = Math.hypot(targetPos.x - visualPos.x, targetPos.y - visualPos.y);
        if (gapDist > 380 && !movingState) {
          visualPos = { ...targetPos };
          displayPos = { ...targetPos };
          applyCanvasTransform(displayPos);
          movingLatchUntil = 0;
        } else {
          // 60Hz/120Hz GPU-composited smoothing of screen position between WebGPU frames!
          if (!displayPos) displayPos = { ...visualPos };
          const posAlpha = 1 - Math.exp(-safeDt * 22);
          displayPos.x += (visualPos.x - displayPos.x) * posAlpha;
          displayPos.y += (visualPos.y - displayPos.y) * posAlpha;
          if (Math.hypot(visualPos.x - displayPos.x, visualPos.y - displayPos.y) > 0.12 || sizeChanged) {
            applyCanvasTransform(displayPos);
          }
        }

        const instSpeed = engineMoved < 240 ? engineMoved / safeDt : 0;
        smoothSpeed += (instSpeed - smoothSpeed) * (1 - Math.exp(-safeDt / 0.10));

        if (movingState && (engineMoved > 0.02 || gapDist > 2.5)) {
          movingLatchUntil = now + 260;
        }
        const finishingWalk = !movingState && gapDist > 3.5 && playerStance >= 0.78;
        isMoving = now < movingLatchUntil || finishingWalk;

        if (isMoving && playerStance < 0.80 && gapDist > 4) {
          const desired = Math.atan2(targetPos.y - visualPos.y, targetPos.x - visualPos.x);
          screenHeading = wrapAngle(screenHeading + wrapAngle(desired - screenHeading) * (1 - Math.exp(-safeDt / 0.14)));
        }
      }

      // Smooth walk intent gate (the S-curve rise/sit lives in kitten-player.js & playerStance).
      const targetWalk = isMoving ? 1 : 0;
      const walkTau = targetWalk > walkAmount ? 0.10 : 0.18;
      walkAmount += (targetWalk - walkAmount) * (1 - Math.exp(-safeDt / walkTau));
      if (walkAmount < 0.005 && targetWalk === 0) walkAmount = 0;

      if (disposed || pending || failed || document.hidden) return;
      const wandTarget = wandCloseMode && wandPt ? local(wandPt) : null;
      const p = wandTarget
        ? { x: Math.max(0.05, Math.min(0.95, wandTarget.x)), y: Math.max(0.35, Math.min(0.88, wandTarget.y)) }
        : cursor && !isDragged ? local(cursor) : away;

      if (
        wandCloseMode
        || walkAmount > 0.01
        || (playerStance > 0.005 && playerStance < 0.995)
        || Math.abs(playerStanceVel) > 0.01
        || voiceOpen > 0.01
        || isDragged
        || driver.playingAction
        || inside(p)
        || model !== renderedModel
      ) {
        activeUntil = now + 1500;
      }
      const elapsed = now - last;
      // Active mode: 13ms gate fires cleanly on every 60Hz vsync (no forced skip!).
      // Idle mode: 48ms (~20fps) keeps breathing/blinking silky without choppy 8fps jitter.
      if (elapsed < (now < activeUntil ? 13 : 48)) return;
      last = now;
      if (inside(p)) napUntil = 0;
      const nap = !wandCloseMode && (now < napUntil || (state.state === 'sleep' && !inside(p)));
      void draw(wandCloseMode || inside(p) ? p : away, Math.min(0.12, elapsed / 1000), nap).catch((error) => {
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
      const headOnRight = Math.sin(estimatedYaw) < -0.15;
      const headSide = headOnRight ? uv.x > 0.42 : uv.x < 0.58;
      if (exposed && !headSide) return 'belly';
      return headSide ? 'head' : 'body';
    },
    headScreenPoint: () => {
      const dirX = -Math.sin(estimatedYaw) * 0.14;
      return { x: left + width * (0.5 + dirX), y: top + height * 0.34 };
    },
    rumpScreenPoint: () => {
      const dirX = Math.sin(estimatedYaw) * 0.16;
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
      toyMode: wandCloseMode,
    }),
    dispose() {
      disposed = true;
      abort.abort();
      loader.remove();
      canvas.remove();
      driver.dispose();
      if (native) void invoke('stop_kitten').catch(() => {});
    },
  };
}
