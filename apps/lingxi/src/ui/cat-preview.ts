import { invoke, isTauri } from '@tauri-apps/api/core';
import { affection } from '../fx/affection.ts';

export interface CatPreviewController {
  setAppearance(model: string, coat: string): void;
  setActive(active: boolean): void;
  triggerPet(): void;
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
  let model = 'lingxi', coat = 'lingxi';
  const supported = isTauri() || import.meta.env.VITE_LINGXI_KITTEN === '1';
  let active = false, busy = false, ready = false;
  let generation = 0, failures = 0, previous = 0, petUntil = 0;
  let x = .5, y = .44;
  const visible = () => active && !host.hidden && !document.hidden;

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
    if (now - previous < (failures ? 1500 : 40)) return;
    busy = true;
    const start = generation;
    const dt = Math.max(.016, Math.min(.12, (now - previous) / 1000));
    previous = now;
    const petting = now < petUntil;
    const input = {
      preview: true, model, coat, x, y, dt, elevation: .22, walk: 0, stand: 0, run: 0,
      heading: 0, turn: 0, nap: false, dragged: false, petting,
      action: petting ? { id:'pet-head', progress:1 - (petUntil-now)/1800 } : null,
      renderW: 1296, renderH: 864, toyMode: false, toyDrawLocal: false, toyActive: false, toyTap: 0,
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
        still.hidden = ready;
      }
    } finally {
      if (url) URL.revokeObjectURL(url);
      busy = false;
    }
  }

  function restart() {
    generation++;
    petUntil = failures = previous = 0;
    x = .5;
    y = .44;
    ready = false;
    if (large) large.hidden = true;
    canvas.hidden = true;
    still.hidden = !visible();
    loader.hidden = !visible() || !supported;
    if (visible()) void render();
    else if (isTauri()) void invoke('stop_kitten').catch(() => {});
  }
  host.addEventListener('pointermove', e => {
    const rect = host.getBoundingClientRect();
    x = Math.max(.05, Math.min(.95, (e.clientX - rect.left) / rect.width));
    y = Math.max(.05, Math.min(.95, (e.clientY - rect.top) / rect.height));
  });
  host.addEventListener('pointerleave', () => { x = .5; y = .44; });
  host.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); }
  });
  document.addEventListener('visibilitychange', () => { if (active) restart(); });
  const timer = window.setInterval(render, 42);
  window.addEventListener('pagehide', () => {
    clearInterval(timer);
    if (active) { active = false; restart(); }
  }, {once:true});

  return {
    setAppearance(nextModel, nextCoat) {
      if (model === nextModel && coat === nextCoat) return;
      model = nextModel;
      coat = nextCoat;
      if (active) restart();
    },
    setActive(next) {
      if (active === next) return;
      active = next;
      restart();
    },
    triggerPet() {
      if (!visible() || petUntil - performance.now() > 1250) return;
      if (failures >= 4) restart();
      petUntil = performance.now() + 1800;
      affection(host, host.clientWidth * .5, host.clientHeight * .28);
      void render();
    },
  };
}
