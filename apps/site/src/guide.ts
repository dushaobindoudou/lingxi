import * as THREE from 'three';
import {createProceduralAnimeCharacter} from './pilot';

export function mount(canvas: HTMLCanvasElement, reduced: MediaQueryList) {
  const renderer = new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
  const camera = new THREE.PerspectiveCamera(29,1,.01,20);
  const scene = new THREE.Scene();
  const pilot = createProceduralAnimeCharacter({
    uTransY:{value:0},uTransMode:{value:0},uTransStyle:{value:0},uTransBand:{value:.15},
    uTransProgress:{value:1},uTransTime:{value:0},
    uTransColorA:{value:new THREE.Color(0x56b1ff)},uTransColorB:{value:new THREE.Color(0xffdae1)}
  });
  scene.add(pilot.root);
  let x=-.18,y=.05,turn=-.09,active=false,prev=0,raf=0;
  const resize=()=>{
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.position.set(0,1.34,1.38);
    camera.updateProjectionMatrix();
    renderer.render(scene,camera);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  function frame(now:number){
    if(!active || document.hidden || reduced.matches){raf=0;return}
    if(now-prev>=32){
      const dt=Math.min(.05,(now-prev)/1000);
      pilot.update(dt,camera,x,y);
      pilot.root.rotation.y+=(turn-pilot.root.rotation.y)*Math.min(dt*6,1);
      renderer.render(scene,camera);
      prev=now;
    }
    raf=requestAnimationFrame(frame);
  }
  function resume(){if(!raf)raf=requestAnimationFrame(frame)}
  new IntersectionObserver(entries=>{active=entries[0].isIntersecting;resume()}).observe(canvas);
  document.addEventListener('visibilitychange',resume);
  reduced.addEventListener('change',resume);
  window.addEventListener('pointermove',event=>{
    if(!active)return;
    const rect=canvas.getBoundingClientRect();
    x=(event.clientX-rect.left-rect.width/2)/rect.width*.65;
    y=(rect.top+rect.height*.2-event.clientY)/rect.height;
  },{passive:true});
  canvas.onclick=()=>pilot.triggerBlink();
  canvas.dataset.ready='true';
  return (index:number)=>{turn=[-.09,.14,-.15,.04][index];pilot.triggerBlink();pilot.speak()};
}
