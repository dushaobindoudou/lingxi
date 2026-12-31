import { invoke, isTauri } from '@tauri-apps/api/core';
import { affection } from '../fx/affection.ts';

export interface CatPreviewController {
  setAppearance(model: string, coat: string): void;
  setActive(active: boolean): void;
  triggerPet(): void;
  isJustDragged(): boolean;
  openLightbox(): boolean;
  closeLightbox(): void;
}

const PET_CLIPS = ['pet-head', 'paw-wave', 'head-bump'] as const;

function wrapAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

// Measure the actual silhouette once per appearance. Using a fixed pose as the
// reference keeps the paws planted while the head tilts and the tail sways.
function fitCat(host: HTMLElement, frame: HTMLImageElement) {
  const probe = document.createElement('canvas');
  probe.width = 216;
  probe.height = 144;
  const ctx = probe.getContext('2d')!;
  ctx.drawImage(frame, 0, 0, 216, 144);
  const pixels = ctx.getImageData(0, 0, 216, 144).data;
  let left = 216, right = 0, top = 144, bottom = 0;
  for (let y = 0; y < 144; y++) {
    for (let x = 0; x < 216; x++) {
      if (pixels[(y * 216 + x) * 4 + 3] < 112) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (bottom - top < 15 || right <= left) return false;
  const width = Math.min(216 / (right - left) * 68, 165);
  const height = Math.min(144 / (bottom - top) * 70, 140);
  host.style.setProperty('--cat-width', `min(${width}cqw, ${height * 1.5}cqh)`);
  host.style.setProperty('--cat-floor', `${(bottom + 1) / 144 * 100}%`);
  host.style.setProperty('--cat-center', `${(left + right) / 432 * 100}%`);
  host.style.setProperty('--paw-width', `min(${width * (right-left) / 216}cqw, ${height * (right-left) / 144}cqh)`);
  return true;
}

export function setupCatPreview(): CatPreviewController {
  const host = document.getElementById('pet-expand-preview')!;
  const canvas = document.querySelector<HTMLCanvasElement>('#cat-live')!;
  const still = document.getElementById('home-cat-image')!;
  const large = document.querySelector<HTMLCanvasElement>('#cat-live-large')!;
  const poster = document.getElementById('lightbox-pet-img')!;
  const loader = document.getElementById('cat-live-loader')!;
  const largeLoader = document.getElementById('lightbox-cat-loader');
  let model = 'lingxi', coat = 'lingxi';
  const supported = isTauri() || import.meta.env.VITE_LINGXI_KITTEN === '1';
  let active = false, busy = false, ready = false;
  let generation = 0, failures = 0, previous = 0, petUntil = 0;
  let petClipIndex = 0;
  let activePetClip: (typeof PET_CLIPS)[number] = 'pet-head';
  let x = .5, y = .44;
  let orbitYaw = -0.38;
  let orbitElevation = 0.22;
  let dragPointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartYaw = orbitYaw;
  let dragStartElev = orbitElevation;
  let isDragging = false;
  let justDraggedUntil = 0;
  let loopTimer: ReturnType<typeof setTimeout> | null = null;
  const visible = () => active && !host.hidden && !document.hidden;

  function scheduleNext(delayMs = 42) {
    if (loopTimer !== null) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }
    if (!supported || !visible() || failures >= 4) return;
    loopTimer = window.setTimeout(() => {
      loopTimer = null;
      void render();
    }, delayMs);
  }

  function stopLoop() {
    if (loopTimer !== null) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }
  }

  function previewRenderDimensions(): { w: number; h: number } {
    const inLightbox = Boolean(large?.parentElement?.getClientRects().length);
    if (inLightbox) return { w: 960, h: 640 };
    const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
    const cssW = Math.max(360, host.clientWidth || 520);
    // Align to 48px multiples so 3:2 aspect stays exact without oversampling to 1296x864.
    const rawW = Math.min(768, Math.max(528, Math.ceil((cssW * dpr) / 48) * 48));
    return { w: rawW, h: Math.round((rawW * 2) / 3) };
  }

  function draw(target: HTMLCanvasElement, frame: HTMLImageElement) {
    if (target.width !== frame.width || target.height !== frame.height) {
      target.width = frame.width;
      target.height = frame.height;
    }
    const ctx = target.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(frame, 0, 0);
    target.hidden = false;
  }

  async function render() {
    if (!supported || !visible() || busy || failures >= 4) return;
    const now = performance.now();
    const minInterval = failures ? 1500 : isDragging ? 28 : 42;
    const wait = minInterval - (now - previous);
    if (wait > 4) {
      scheduleNext(wait);
      return;
    }
    busy = true;
    const start = generation;
    const dt = previous > 0 ? Math.max(.016, Math.min(.12, (now - previous) / 1000)) : 0.04;
    previous = now;
    const petting = now < petUntil;
    const dim = previewRenderDimensions();
    const input = {
      preview: true, model, coat, x, y, dt, elevation: orbitElevation, walk: 0, stand: 0, run: 0,
      heading: 0, turn: 0, nap: false, dragged: false, petting,
      syncBodyYaw: orbitYaw, syncYawVel: 0,
      action: petting ? { id: activePetClip, progress: 1 - (petUntil - now) / 1800 } : null,
      renderW: dim.w, renderH: dim.h, toyMode: false, toyDrawLocal: false, toyActive: false, toyTap: 0,
    };
    let url = '';
    try {
      let blob: Blob;
      if (isTauri()) {
        const bytes = await invoke<ArrayBuffer>('kitten_frame', {input});
        blob = new Blob([bytes], {type: new Uint8Array(bytes)[0] === 82 ? 'image/webp' : 'image/png'});
      } else {
        const query = new URLSearchParams({model, coat, x:String(x), y:String(y), dt:String(dt)});
        const response = await fetch('/__kitten/preview?' + query, {
          method:'POST', headers:{'X-Lingxi-Preview':'1','Content-Type':'application/json'}, body:JSON.stringify(input),
        });
        if (!response.ok) throw Error(String(response.status));
        blob = await response.blob();
      }
      if (start !== generation || !visible()) return;
      const frame = new Image();
      frame.src = url = URL.createObjectURL(blob);
      await frame.decode();
      if (start !== generation || !visible()) return;
      if (!ready && !fitCat(host, frame)) throw Error('empty kitten frame');
      draw(canvas, frame);
      if (large?.parentElement?.getClientRects().length) {
        draw(large, frame);
        poster.hidden = true;
        if (largeLoader) largeLoader.hidden = true;
      }
      failures = 0;
      if (!ready && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // Keep the contact point fixed during the entrance.
        canvas.animate([{opacity:.1}, {opacity:1}], {duration:360});
        host.classList.remove('cat-arrival');
        void host.offsetWidth;
        host.classList.add('cat-arrival');
      }
      ready = true;
      still.hidden = loader.hidden = true;
    } catch {
      if (start !== generation) return;
      failures = isTauri() ? failures + 1 : 4;
      if (failures >= 4) {
        loader.hidden = true;
        if (largeLoader) largeLoader.hidden = true;
        still.hidden = ready || !visible();
        if (poster && large?.parentElement?.getClientRects().length) poster.hidden = false;
      }
    } finally {
      if (url) URL.revokeObjectURL(url);
      busy = false;
      if (visible() && failures < 4) {
        scheduleNext(failures ? 1500 : isDragging ? 28 : 42);
      }
    }
  }

  function restart() {
    stopLoop();
    generation++;
    petUntil = failures = previous = 0;
    x = .5;
    y = .44;
    ready = false;
    if (large) large.hidden = true;
    if (largeLoader) largeLoader.hidden = true;
    canvas.hidden = true;
    still.hidden = true;
    loader.hidden = !visible() || !supported;
    // Keep the warm preview renderer alive (Rust reaps it on its own idle timer) so
    // reopening the preview or switching app/models reuses the Chrome/WebGPU session
    // instead of paying another cold start.
    if (visible()) void render();
  }

  host.addEventListener('selectstart', e => e.preventDefault());
  host.addEventListener('dragstart', e => e.preventDefault());
  host.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragPointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartYaw = orbitYaw;
    dragStartElev = orbitElevation;
    isDragging = false;
    host.setPointerCapture?.(e.pointerId);
  });
  host.addEventListener('pointermove', e => {
    if (dragPointerId === e.pointerId) {
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (!isDragging && Math.hypot(dx, dy) >= 5) {
        isDragging = true;
        host.classList.add('is-rotating');
      }
      if (isDragging) {
        orbitYaw = wrapAngle(dragStartYaw + dx * 0.012);
        orbitElevation = Math.max(-0.08, Math.min(0.45, dragStartElev + dy * 0.0022));
        void render();
        return;
      }
    }
    const rect = host.getBoundingClientRect();
    x = Math.max(.05, Math.min(.95, (e.clientX - rect.left) / rect.width));
    y = Math.max(.05, Math.min(.95, (e.clientY - rect.top) / rect.height));
  });
  const endDrag = (e: PointerEvent) => {
    if (dragPointerId !== e.pointerId) return;
    host.releasePointerCapture?.(e.pointerId);
    dragPointerId = null;
    host.classList.remove('is-rotating');
    if (isDragging) {
      justDraggedUntil = performance.now() + 260;
      isDragging = false;
    }
  };
  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', endDrag);
  host.addEventListener('pointerleave', () => {
    if (dragPointerId === null) { x = .5; y = .44; }
  });
  host.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) stopLoop();
    else restart();
  });
  window.addEventListener('pagehide', () => {
    stopLoop();
    if (active) { active = false; restart(); }
  }, {once:true});

  return {
    setAppearance(nextModel, nextCoat) {
      if (model === nextModel && coat === nextCoat) return;
      const modelChanged = model !== nextModel;
      model = nextModel;
      coat = nextCoat;
      if (modelChanged) {
        orbitYaw = -0.38;
        orbitElevation = 0.22;
        if (active) restart();
      } else if (active && visible()) {
        // Coat swaps only update shader uniforms + repaint pass (<5ms); keep the live frame
        // mounted with zero blank flash or silhouette re-measurement.
        failures = 0;
        previous = 0;
        void render();
      }
    },
    setActive(next) {
      if (active === next) return;
      active = next;
      if (next) {
        orbitYaw = -0.38;
        orbitElevation = 0.22;
      }
      restart();
    },
    triggerPet() {
      if (!visible() || petUntil - performance.now() > 600) return;
      if (failures >= 4) restart();
      activePetClip = PET_CLIPS[petClipIndex++ % PET_CLIPS.length];
      petUntil = performance.now() + 1800;
      affection(host, host.clientWidth * .5, host.clientHeight * .28);
      void render();
    },
    isJustDragged() {
      return performance.now() < justDraggedUntil;
    },
    openLightbox() {
      if (!visible() || !supported) return false;
      if (!large?.parentElement?.getClientRects().length) return false;
      if (large) large.hidden = true;
      poster.hidden = true;
      if (largeLoader) largeLoader.hidden = false;
      failures = 0;
      previous = 0;
      void render();
      return true;
    },
    closeLightbox() {
      if (largeLoader) largeLoader.hidden = true;
    },
  };
}
