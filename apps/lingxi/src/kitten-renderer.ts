// Local model adapter. The desktop clock requests a frame from a local,
// isolated Chrome instance. World coordinates never leave the desktop window.
import type { Renderer } from '../../../packages/desktop-host-contract/index.d.ts';

import {invoke, isTauri} from '@tauri-apps/api/core';
import {createThreeRenderer} from './renderer.ts';
import type {DirectorFrame} from './anim/director.ts';
const coats: Record<string, string> = {
  'lingxi-tabby': 'lingxi', 'apricot-letter': '0', 'moon-oat': '9', 'mist-blue': '14',
  'cocoa-snow': '17', 'peach-cloud': '20', 'ink-sesame': '2', 'honey-mittens': '10',
  'silver-brook': '27', 'calico-poem': '4',
};
export function nextKittenSkin(current: string) {
  const ids = Object.keys(coats);
  return ids[(ids.indexOf(current) + 1) % ids.length];
}

type Point = { x: number; y: number };

export function createKittenRenderer(onFailure: (error: unknown) => void): Renderer & {ready: Promise<void>} {
  const native = isTauri() && !(import.meta.env.DEV && import.meta.env.VITE_LINGXI_KITTEN === '1');
  let sample: DirectorFrame | undefined;
  let walk=false, mirror=false, elevation=0, zoom=1, viewport=720;
  const driver=createThreeRenderer({fitCanvasToCat:true, driveKitten(frame,moving){sample=frame; walk=moving;}});
  const canvas = document.createElement('canvas');
  canvas.dataset.renderStyle = 'kitten';
  Object.assign(canvas.style, {position: 'absolute', pointerEvents: 'none', left: '0', top: '0'});
  const g = canvas.getContext('2d', {willReadFrequently:true})!;
  const abort = new AbortController();
  let width = 384, height = 256, left = 0, top = 0;
  let coat = 'lingxi', last = 0, activeUntil = 0, pending = false, failed = false;
  let frames = 0, contact = '', napUntil = 0, receivedAt = 0;
  const local = (p:Point) => ({x:mirror ? 1 - (p.x - left) / width : (p.x - left) / width, y:(p.y - top) / height});
  const inside = (p:Point) => p.x >= 0 && p.y >= 0 && p.x < 1 && p.y < 1;
  function hit(p:Point) {
    const uv = local(p);
    return inside(uv) && g.getImageData(Math.floor(uv.x * canvas.width), Math.floor(uv.y * canvas.height), 1, 1).data[3] > 64;
  }
  async function draw(p:Point, dt:number, nap = false) {
    const args = new URLSearchParams({x:String(p.x), y:String(p.y), dt:String(dt), coat, nap:nap ? "1" : "0"});
    // After a long suspension the helper has been released. Allow a cold
    // start again, while keeping a short deadline for a stalled live frame.
    const cold = !frames || performance.now() - receivedAt >= 14000;
    const timeout = setTimeout(() => abort.abort(), cold ? 100000 : 12000);
    pending = true;
    try {
      const motion={offsets:sample?.offsets, face:sample?.face, blink:sample?.blink, walk, elevation};
      let blob: Blob;
      if (native) {
        const bytes=await invoke<ArrayBuffer>('kitten_frame',{input:{...motion, x:p.x,y:p.y,dt,coat,nap}});
        blob=new Blob([bytes],{type:'image/png'});
      } else {
        const response=await fetch('/__kitten/frame?'+args,{method:'POST',headers:{'X-Lingxi-Preview':'1'},
          signal:abort.signal, body:JSON.stringify(motion)});
        if(!response.ok) throw Error('Kitten WebGPU bridge HTTP '+response.status);
        contact=response.headers.get('x-kitten-touch') || '';
        blob=await response.blob();
      }
      const url=URL.createObjectURL(blob);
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
        if (!frames && (!hit({x:width/2, y:height/2}) || hit({x:0,y:0}))) throw Error('Missing cat or opaque backdrop');
        receivedAt = performance.now();
        frames++;

      } finally { URL.revokeObjectURL(url); }
    } finally { clearTimeout(timeout); pending = false; }
  }
  const away = {x:-1,y:-1};
  const ready = draw(away, 1/60);
  let disposed = false, performanceWidth=0;
  return {
    ready,
    capabilities:driver.capabilities,
    mount(target) { target.prepend(canvas);driver.mount(target); },
    resize(w,h) { viewport=h; driver.resize(w,h); },
    setScale(scale) { zoom=Math.max(.15,scale); driver.setScale(scale); },
    setSkin(id) { if (Object.prototype.hasOwnProperty.call(coats,id)) coat=coats[id]; },
    setCameraPreset(id) {elevation=id==='overhead'?.42:id==='look-up'?-.1:id==='eye-level'?-.06:0;driver.setCameraPreset?.(id);},
    setPerformanceScale(fraction,seconds){performanceWidth=fraction ? fraction*viewport*2.25 : 0;driver.setPerformanceScale?.(fraction,seconds);},
    playAction:id=>driver.playAction?.(id)??false,
    get playingAction(){return driver.playingAction;},
    playExpression(name,holdMs=5000){
      if(name==='闭眼休息') napUntil=performance.now()+holdMs;
      return driver.playExpression?.(name,holdMs)??false;
    },
    get currentExpression(){return driver.currentExpression;},
    get needsRebuild(){return driver.needsRebuild;},
    applyCustomAssets:payload=>driver.applyCustomAssets?.(payload)??[],
    get customBubbleStyle(){return driver.customBubbleStyle;},
    toyInteraction:request=>driver.toyInteraction?.(request)??null,
    takeLunge:()=>driver.takeLunge?.()??null,
    render(state, _dt, cursor) {
      driver.render(state,_dt,cursor);
      width=performanceWidth||384*zoom; height=width*2/3;
      if(walk) mirror=state.facing>0;
      left = Math.round(state.position.x - width * .52);
      top = Math.round(state.position.y - height * (walk?.78:.81));
      canvas.style.transform = `translate(${left}px,${top}px) scaleX(${mirror?-1:1})`;
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
      if (disposed || pending || failed || document.hidden) return;
      const now = performance.now();
      const p = cursor && state.state !== 'dragged' ? local(cursor) : away;
      if (walk || driver.playingAction || inside(p)) activeUntil = now + 1200;
      const elapsed = now - last;
      if (elapsed < (now < activeUntil ? 33 : 120)) return;
      last = now;
      if (inside(p)) napUntil = 0;
      const nap = now < napUntil || (state.state === 'sleep' && !inside(p));
      void draw(inside(p) ? p : away, Math.min(.12, elapsed / 1000), nap).catch(error => {
        if (!disposed) { failed = true; onFailure(error); }
      });
    },
    hitTest:hit,
    pettingHitTest(p,exposed) { return hit(p) ? exposed && local(p).x>.43 ? 'belly' : local(p).x < .58 ? 'head' : 'body' : null; },
    headScreenPoint:() => ({x:left + width * (mirror?.54:.46), y:top + height * .38}),
    rumpScreenPoint:() => ({x:left + width * (mirror?.28:.72), y:top + height * .57}),
    screenExtent:() => ({above:height * .69, below:height * .07, halfWidth:width * .36}),
    describeCapabilities:() => ({...(driver.describeCapabilities?.() as object),frames,contact,coat}),
    dispose() { disposed = true; abort.abort(); canvas.remove(); driver.dispose(); if(native) void invoke("stop_kitten").catch(()=>{}); },
  };
}
