import atelier from '../assets/scenes/atelier.jpg';
import mist from '../assets/scenes/mist.jpg';
import dusk from '../assets/scenes/dusk.jpg';
import night from '../assets/scenes/night.jpg';
import guofeng from '../assets/scenes/guofeng.jpg';
import { cover, lensMap, refract, type LensKind } from './glass-optics.ts';

const backgrounds:Record<string,string>={atelier,mist,dusk,night,guofeng};

export interface LiquidGlassController {
  sync(): void;
}

interface Surface {
  el:HTMLElement;
  kind:LensKind;
  layer:HTMLCanvasElement;
  shell?:HTMLDivElement;
  key?:string;
  map?:ReturnType<typeof lensMap>;
  frame?:ImageData;
  last?:string;
}

// WebKit cannot reliably use an SVG displacement filter on the live backdrop.
// Read only the selected local theme. Geometry is cached per control and the
// animation loop sleeps between UI changes, independently of the 3D renderer.
export function mountLiquidGlass(studio:HTMLElement):LiquidGlassController {
  const reduced=matchMedia('(prefers-reduced-transparency: reduce)');
  const still=matchMedia('(prefers-reduced-motion: reduce)');
  const dock=studio.querySelector<HTMLElement>('.dock');
  const entries:Surface[]=[];
  const sheet=studio.querySelector<HTMLElement>('main.glass');
  let scene='',pixels:ImageData|undefined;
  let raf=0,until=0;

  function schedule(ms=0){
    until=Math.max(until,performance.now()+(still.matches?0:ms));
    if(!raf)raf=requestAnimationFrame(draw);
  }

  function load(name:string){
    scene=name;
    pixels=undefined;
    for(const e of entries){
      e.last=undefined;
      e.layer.hidden=true;
    }
    const image=new Image();
    image.onload=()=>{
      if(name!==scene||reduced.matches)return;
      const source=document.createElement('canvas');
      const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight));
      source.width=Math.round(image.naturalWidth*scale);
      source.height=Math.round(image.naturalHeight*scale);
      const ctx=source.getContext('2d',{willReadFrequently:true});
      if(!ctx)return;
      ctx.drawImage(image,0,0,source.width,source.height);
      try{
        pixels=ctx.getImageData(0,0,source.width,source.height);
        schedule();
      }catch(error){
        console.warn('Unable to sample the scene for lens refraction',error);
      }finally{source.width=source.height=0}
    };
    image.src=backgrounds[name]??atelier;
  }

  const resize=new ResizeObserver(()=>schedule(80));
  resize.observe(studio);
  function register(el:HTMLElement|null,kind:LensKind,z?:number){
    if(!el)return;
    const layer=document.createElement('canvas');
    layer.className='lg-refract-layer';
    layer.setAttribute('aria-hidden','true');
    let shell:HTMLDivElement|undefined;
    if(z){
      // A sheet scrolls internally, but its optical edge must stay fixed.
      shell=document.createElement('div');
      shell.className='lg-pane-refract-shell';
      shell.style.zIndex=String(z);
      shell.setAttribute('aria-hidden','true');
      shell.hidden=true;
      shell.append(layer);
      studio.append(shell);
    }else{
      el.classList.add('lg-refractive');
      el.prepend(layer);
      el.addEventListener('pointermove',event=>{
        if(still.matches)return;
        const box=el.getBoundingClientRect();
        el.style.setProperty('--lg-mx',(event.clientX-box.left)+'px');
        el.style.setProperty('--lg-my',(event.clientY-box.top)+'px');
      });
      el.addEventListener('pointerleave',()=>{
        el.style.removeProperty('--lg-mx');
        el.style.removeProperty('--lg-my');
      });
    }
    entries.push({el,layer,shell,kind});
    resize.observe(el);
  }
  for(const id of ['journal','choose','themes','health','agent-strip','scene-tools'])register(document.getElementById(id),'pill');
  for(const id of ['previous','next'])register(document.getElementById(id),'round');
  register(dock,'dock');
  register(sheet,'sheet',8);
  for(const id of ['roster','scenes','health-panel'])register(document.getElementById(id),'popover',11);

  function draw(){
    raf=0;
    if(reduced.matches)return;
    const name=studio.dataset.scene??'atelier';
    if(scene!==name)load(name);
    if(!pixels)return;
    const base=studio.getBoundingClientRect();
    if(!base.width||!base.height)return;
    const rect=cover(base.width,base.height,pixels.width,pixels.height);
    const dark=studio.dataset.appearance==='dark';
    const dpr=Math.min(2.5,Math.max(1,devicePixelRatio));
    const boxes=entries.map(e=>e.el.getBoundingClientRect());
    for(const [i,e] of entries.entries()){
      const {el,layer,shell,kind}=e;
      const b=boxes[i];
      const hidden=el.hidden||b.width<4||b.height<4;
      if(shell)shell.hidden=hidden;
      if(hidden){
        // Release hidden sheets at Retina sizes. Rebuild on demand.
        if(e.map){
          layer.width=layer.height=0;
          e.frame=undefined;
          e.map=undefined;
          e.last=undefined;
        }
        continue;
      }
      const x=b.left-base.left,y=b.top-base.top;
      // Ignore transforms when building the lens. Hover/press already scales
      // the entire element, so a second resize would soften its outline.
      const w=el.offsetWidth,h=el.offsetHeight;
      const key=[w,h,dpr,dark].join('/');
      const place=[key,scene,x.toFixed(2),y.toFixed(2),base.width,base.height].join('/');
      if(shell)shell.style.opacity=getComputedStyle(el).opacity;
      if(place===e.last)continue;
      if(shell){
        shell.style.transform='translate3d('+x+'px,'+y+'px,0)';
        shell.style.width=b.width+'px';
        shell.style.height=b.height+'px';
      }
      const ctx=layer.getContext('2d');
      if(!ctx||!w||!h)continue;
      if(e.key!==key||!e.map||!e.frame){
        const br=getComputedStyle(el).borderTopLeftRadius;
        const radius=br.endsWith('%')?Math.min(w,h)/2:parseFloat(br);
        e.map=lensMap(w,h,radius,dpr,kind,dark);
        layer.width=e.map.w;layer.height=e.map.h;
        e.frame=ctx.createImageData(layer.width,layer.height);
        e.key=key;
      }
      refract(e.map,e.frame.data,pixels,rect,x,y);
      ctx.putImageData(e.frame,0,0);
      layer.hidden=false;
      e.last=place;
    }
    if(performance.now()<until)schedule();
  }
  const changes=new MutationObserver(()=>schedule(380));
  changes.observe(studio,{attributes:true,attributeFilter:['data-scene','data-page','data-appearance']});
  for(const {el,shell} of entries){
    if(shell||el.id==='scene-tools')changes.observe(el,{attributes:true,attributeFilter:['hidden','class']});
  }
  studio.addEventListener('animationend',event=>{
    if((event.target as Element).matches('main.glass,.popover.glass'))schedule();
  });
  window.addEventListener('resize',()=>schedule(120));
  reduced.addEventListener('change',()=>{scene='';pixels=undefined;schedule()});
  schedule();
  return {sync:()=>schedule(380)};
}
