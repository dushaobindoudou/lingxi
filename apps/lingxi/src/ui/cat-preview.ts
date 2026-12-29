// Live 3D kitten preview for the Studio stage (#cat-live / #cat-live-large).
//
// 1. Prefers zero-cost mirrored frames from the companion desktop window over BroadcastChannel.
// 2. If no mirrored frame arrives within 450ms (e.g. just switched from human -> cat, desktop
//    companion is hidden, or standalone browser preview with kitten-bridge), drives the same
//    native WebGPU `kitten_frame` renderer directly so switching to Cat always displays a live,
//    interactive 3D cat instead of a static placeholder image.

import { invoke, isTauri } from '@tauri-apps/api/core';

const channelName = 'lingxi.kitten.preview.v1';

export function serveCatPreview() {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName) : null;
  let requested = false;
  if (channel) channel.onmessage = (e) => { requested = e.data === 'frame'; };
  return {
    send(blob: Blob) {
      if (!requested) return;
      requested = false;
      channel?.postMessage(blob);
    },
    dispose() { channel?.close(); },
  };
}

export interface CatPreviewController {
  setAppearance(model: string, coat: string): void;
  setActive(active: boolean): void;
  triggerPet(): void;
}

export function setupCatPreview(): CatPreviewController {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName) : null;
  const host = document.getElementById('pet-expand-preview') as HTMLElement | null;
  const canvas = document.querySelector<HTMLCanvasElement>('#cat-live');
  const still = document.querySelector<HTMLImageElement>('#home-cat-image');
  const large = document.querySelector<HTMLCanvasElement>('#cat-live-large');
  const poster = document.querySelector<HTMLImageElement>('#lightbox-pet-img');
  const loader = document.getElementById('cat-live-loader');
  const context = canvas?.getContext('2d') ?? null;

  let currentModel = 'lingxi';
  let currentCoat = 'lingxi';
  let active = true;
  let busy = false;
  let directBusy = false;
  let hasLiveFrame = false;
  let lastMirrorAt = 0;
  let lastFrameAt = 0;
  let visibleSince = performance.now();
  let directDisabled = false;
  let directFailCount = 0;
  let gazeX = 0.5;
  let gazeY = 0.44;
  let petUntil = 0;
  let prevTickAt = performance.now();

  const isVisible = () => Boolean(active && host && !host.hidden && !document.hidden);

  function showLiveCanvas() {
    hasLiveFrame = true;
    if (canvas) canvas.hidden = false;
    if (still) still.hidden = true;
    if (loader) loader.hidden = true;
  }

  function showLoader(show: boolean) {
    if (!loader) return;
    loader.hidden = !show || hasLiveFrame;
  }

  function showFallbackStill() {
    if (hasLiveFrame) return;
    if (loader) loader.hidden = true;
    if (canvas) canvas.hidden = true;
    if (still) still.hidden = false;
  }

  async function drawBlob(blob: Blob): Promise<boolean> {
    if (!canvas || !context) return false;
    const url = URL.createObjectURL(blob);
    try {
      const frame = new Image();
      frame.src = url;
      await frame.decode();
      if (!isVisible()) return false;
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }
      context.globalCompositeOperation = 'copy';
      context.drawImage(frame, 0, 0);
      if (large && large.parentElement && large.parentElement.getClientRects().length) {
        if (large.width !== frame.width || large.height !== frame.height) {
          large.width = frame.width;
          large.height = frame.height;
        }
        const enlarged = large.getContext('2d');
        if (enlarged) {
          enlarged.globalCompositeOperation = 'copy';
          enlarged.drawImage(frame, 0, 0);
          large.hidden = false;
          if (poster) poster.hidden = true;
        }
      }
      lastFrameAt = performance.now();
      showLiveCanvas();
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (channel) {
    channel.onmessage = async (event) => {
      if (busy || !isVisible() || !(event.data instanceof Blob)) return;
      busy = true;
      try {
        const ok = await drawBlob(event.data);
        if (ok) {
          lastMirrorAt = performance.now();
          directFailCount = 0;
          directDisabled = false;
        }
      } finally {
        busy = false;
      }
    };
  }

  async function renderDirectFrame() {
    if (directBusy || directDisabled || !isVisible()) return;
    const now = performance.now();
    // If companion BroadcastChannel is actively streaming, let it lead to save GPU work.
    if (now - lastMirrorAt < 500) return;

    directBusy = true;
    const dt = Math.max(0.016, Math.min(0.12, (now - prevTickAt) / 1000));
    prevTickAt = now;

    const petting = now < petUntil;
    const petProgress = petting ? Math.max(0, Math.min(1, 1 - (petUntil - now) / 1800)) : 0;
    const payload = {
      x: gazeX,
      y: gazeY,
      dt,
      model: currentModel,
      coat: currentCoat,
      walk: 0,
      stand: 0,
      run: 0,
      heading: 0,
      turn: 0,
      elevation: 0.22,
      nap: false,
      dragged: false,
      petting,
      action: petting ? { id: 'pet-head', progress: petProgress } : null,
      renderW: 576,
      renderH: 384,
      toyMode: false,
      toyDrawLocal: false,
      toyActive: false,
      toyTap: 0,
    };

    try {
      let blob: Blob;
      if (isTauri()) {
        const bytes = await invoke<ArrayBuffer>('kitten_frame', { input: payload });
        const head = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
        const isWebp = head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46;
        blob = new Blob([bytes], { type: isWebp ? 'image/webp' : 'image/png' });
      } else {
        const params = new URLSearchParams({
          x: String(gazeX),
          y: String(gazeY),
          dt: String(dt),
          model: currentModel,
          coat: currentCoat,
          nap: '0',
        });
        const response = await fetch(`/__kitten/frame?${params.toString()}`, {
          method: 'POST',
          headers: { 'X-Lingxi-Preview': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        blob = await response.blob();
      }
      directFailCount = 0;
      await drawBlob(blob);
    } catch {
      directFailCount += 1;
      if (!isTauri() || directFailCount >= 4) {
        directDisabled = true;
        showFallbackStill();
      }
    } finally {
      directBusy = false;
    }
  }

  // Interactive gaze & gentle tap petting right on the studio stage
  if (host) {
    host.addEventListener('pointermove', (e) => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      gazeX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
      gazeY = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    });
    host.addEventListener('pointerleave', () => {
      gazeX = 0.5;
      gazeY = 0.44;
    });
  }

  // Hide static still by default while attempting live 3D stream
  if (still) still.hidden = true;
  showLoader(true);

  const timer = window.setInterval(() => {
    if (!isVisible()) return;
    const now = performance.now();
    if (channel && !busy) channel.postMessage('frame');

    if (!hasLiveFrame && !directDisabled) {
      showLoader(now - visibleSince > 120);
    }

    // Fall back to direct WebGPU kitten_frame when companion channel hasn't delivered a frame yet
    if (now - lastMirrorAt > 450 && now - lastFrameAt > 75) {
      void renderDirectFrame();
    }
  }, 80);

  window.addEventListener('pagehide', () => {
    clearInterval(timer);
    channel?.close();
  }, { once: true });

  return {
    setAppearance(model: string, coat: string) {
      currentModel = model;
      currentCoat = coat;
      directDisabled = false;
      directFailCount = 0;
      if (isVisible()) {
        channel?.postMessage('frame');
        void renderDirectFrame();
      }
    },
    setActive(nextActive: boolean) {
      active = nextActive;
      if (active) {
        visibleSince = performance.now();
        directDisabled = false;
        directFailCount = 0;
        if (!hasLiveFrame && still) still.hidden = true;
        showLoader(!hasLiveFrame);
        channel?.postMessage('frame');
        void renderDirectFrame();
      }
    },
    triggerPet() {
      petUntil = performance.now() + 1800;
      if (isVisible()) void renderDirectFrame();
    },
  };
}
