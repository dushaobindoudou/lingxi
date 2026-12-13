// Runs inside the isolated local model page. The host sends sampled joint
// channels, never code. Apply offsets before the model solves its leg IK.
import { TIDY, blend } from './play.js?v=21';
const clamp = (x, lo=0, hi=1) => Math.max(lo, Math.min(hi,x));

export function drive(cat) {
  const pet = cat.pet, solve = pet.body.evaluate.bind(pet.body);
  const mouth = cat.meows.update.bind(cat.meows);
  const base = {...cat.cam};
  let input = {}, gait = 0, walking = 0, open = 0;
  cat.meows.update = (...args) => Math.max(open, mouth(...args));
  pet.body.evaluate = (pose, options = {}) => {
    const o = input.offsets || {}, v = name => o[name] || 0;
    const face = input.face || {};
    const sit = v('pose.sit'), curl = v('pose.curl'), stretch = v('pose.stretch');
    const tuck = v('pose.tuck'), roll = v('root.rotation.z');
    const stand = clamp(walking + stretch + v('pose.crouch')*.4);
    let p = blend(structuredClone(pose), TIDY.stand, stand);
    p = blend(p, TIDY.sit, sit);
    p = blend(p, TIDY.tuck, tuck*.6);
    p.y += v('root.position.y')*.032 - v('pose.loaf')*.02;
    p.z += v('root.position.z')*.028;
    p.bend[1] += v('spine1.rotation.y') + curl*.55;
    p.spine[0] += v('spine1.rotation.x') - stretch*.24;
    p.spine[1] += v('spine2.rotation.x') + stretch*.32;
    p.roll += v('hipC.rotation.z')*.65;
    for (let j=0;j<=6;j++) {
      const segment = p.tail[Math.min(2,Math.floor(j/2.5))];
      segment[0] += v('tail'+j+'.rotation.x')*.56;
      segment[1] += v('tail'+j+'.rotation.y')*.56;
    }
    for (let i=0;i<4;i++) {
      const leg=p.legs[i], side=i%2?'R':'L';
      const swing=gait + [0,Math.PI,Math.PI*.5,Math.PI*1.5][i];
      const upper=v(i<2?'upperF'+side+'.rotation.x':'thigh'+side+'.rotation.x');
      const lower=v(i<2?'lowerF'+side+'.rotation.x':'shin'+side+'.rotation.x');
      const grooming=i===0?Math.max(v('groom.paw'),v('groom.wash')):0;
      leg.g[1]+=walking*.069*Math.max(0,Math.sin(swing)) + Math.abs(upper)*.13 + grooming*.24;
      leg.g[2]+=walking*.092*Math.cos(swing) - upper*.081 - lower*.045;
      leg.g[0]+=v(i<2?'pawF'+side+'.rotation.z':'thigh'+side+'.rotation.z')*.10;
      leg.foot+=v(i<2?'pawF'+side+'.rotation.x':'foot'+side+'.rotation.x')*.65 + lower*.42 + grooming*.62;
    }
    const extra=[...(options.extra||[])];
    const gaze={...options.gaze};
    gaze.pitch -= clamp(v('head.rotation.x')+v('neck1.rotation.x')+v('neck2.rotation.x')+v('groom.paw')*.36-v('nose.position.y')*.08,-.85,.85);
    gaze.yaw += clamp(v('head.rotation.y')+v('neck1.rotation.y')+v('groom.wash')*.3,-1,1);
    extra.push(['Head_0',[0,0,1],v('head.rotation.z')+(face.symbol==='question'?.14:0)]);
    pet.ears.forEach((ear,i)=>{
      const angle=v(i?'earR.rotation.z':'earL.rotation.z')+({forward:.09,airplane:.42,back:.55}[face.ear]||0)*(i?1:-1);
      extra.push([ear.bones[0],[0,0,1],angle]);
    });
    // Roll the whole solved skeleton as one unit. Rotating before IK would
    // pin all four paws to the floor while the torso flipped.
    const matrices=solve(p,{...options,gaze,extra});
    const dx=v('root.position.x')*.03;
    if (roll || dx) {
      const c=Math.cos(roll), s=Math.sin(roll);
      for(let i=0;i<matrices.length;i+=4){
        const pos=i%16===12, x=matrices[i], y=matrices[i+1]-(pos?.24:0);
        matrices[i]=x*c-y*s+(pos?dx:0);
        matrices[i+1]=x*s+y*c+(pos?.24:0);
      }
    }
    return matrices;
  };
  const update=pet.update.bind(pet);
  pet.update=(...args)=>{
    const world=update(...args);
    const eye=input.face?.eye;
    world.lid=clamp(Math.max(world.lid,input.blink?1:0,input.offsets?.['face.blink']||0,
      ({closed:1,happy:.75,half:.50,soft:.22,'wink-left':.55,'wink-right':.55})[eye]||0));
    return world;
  };
  return next=>{
    input=next;
    const {x,y,dt,coat,offsets={},face={}}=input;
    const select=document.getElementById('coat');
    if(coat && select.value!==coat){select.value=coat;select.dispatchEvent(new Event('change'));}
    Object.assign(cat.mouse,{x,y,inside:x>=0&&x<=1&&y>=0&&y<=1});
    pet.napping=!!input.nap;
    walking+=((input.walk?1:0)-walking)*(1-Math.exp(-dt*10));
    gait+=dt*9;
    open=clamp(Math.max(offsets['face.open']||0,(offsets['face.tongue']||0)*.62,({open:.45,hiss:.61,tongue:.38})[face.mouth]||0));
    const high=clamp(Math.max(walking,offsets['pose.sit']||0,offsets['pose.stretch']||0,offsets['pose.tuck']||0));
    cat.cam.dist=base.dist+high*.85;
    cat.cam.pan=[0,high*.21,0];
    cat.cam.pitch=base.pitch+(input.elevation||0);
    const target=base.yaw+walking*.61;
    cat.cam.yaw+=(target-cat.cam.yaw)*(1-Math.exp(-dt*8));
  };
}

async function run() {
  while(!window.__catToy?.ready){
    const error=document.querySelector('#error');
    if(error && !error.hidden) throw Error(error.textContent);
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  const cat=window.__catToy, apply=drive(cat), canvas=document.querySelector('#view');
  canvas.style.width='576px';canvas.style.height='384px';
  await cat.frames(4);
  let body=new Uint8Array();
  for(;;){
    const response=await fetch('./frame',{method:'POST',body});
    if(!response.ok) return;
    const input=await response.json();
    apply(input);
    const done=cat.frames(1,input.dt);
    body=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    await done;
    if(cat.errors.length || !body) throw Error(cat.errors[0]||'frame failed');
  }
}
if(!location.search.includes('testDriver'))run().catch(e=>fetch('./frame',{method:'POST',body:String(e)}).catch(()=>{}));
