import { Vector3, type Camera } from 'three';
import type { HumanModelId } from '../data/human-catalogue.ts';
import type { HumanRigAnimator } from '../human-rig-animator.ts';
import type { HumanLocomotionPose } from '../human-locomotion.ts';

export const humanStageThemes={
  furina:   ['#66dfff','#e1fcff','bubble'],
  keqing:   ['#ae88ff','#fff1be','star'],
  jinliu:   ['#84dbff','#efffff','snow'],
  huangquan:['#9757ff','#ffb4da','shard'],
  yaemiko:  ['#ff84b1','#ffddd4','petal'],
  raiden:   ['#a57bff','#e6dfff','bolt'],
} as const;
type Theme=typeof humanStageThemes[HumanModelId];
type Point={x:number;y:number};
type Trail=Point&{t:number};
const tau=Math.PI*2;
const ease=(u:number)=>Math.min(1,Math.max(0,u));
const phase=(x:number)=>x-Math.floor(x);

function glyph(c:CanvasRenderingContext2D,theme:Theme,x:number,y:number,r:number,a:number,angle:number){
  if(a<.01||r<.3)return;
  c.save();
  c.translate(x,y);c.rotate(angle);
  c.globalAlpha=ease(a);c.fillStyle=theme[1];c.strokeStyle=theme[1];c.lineWidth=Math.max(.7,r*.12);
  c.beginPath();
  switch(theme[2]){
    case 'bubble':
      c.arc(0,0,r,0,tau);c.stroke();
      c.beginPath();c.arc(-r*.35,-r*.4,r*.2,0,tau);c.fill();
      c.strokeStyle=theme[0];c.beginPath();c.arc(0,0,r*.76,.1,1.9);c.stroke();break;
    case 'petal':
      c.fillStyle=theme[0];c.moveTo(0,r);
      c.bezierCurveTo(-r*1.3,-r*.2,-r*.5,-r*1.5,0,-r*.72);
      c.bezierCurveTo(r*.5,-r*1.5,r*1.3,-r*.2,0,r);c.fill();
      c.beginPath();c.moveTo(0,r);c.quadraticCurveTo(-r*.28,.2*r,0,-.35*r);c.stroke();break;
    case 'snow':
      for(let i=0;i<6;i++){
        c.rotate(tau/6);c.moveTo(0,0);c.lineTo(0,-r);
        c.moveTo(-r*.27,-r*.75);c.lineTo(0,-r*.54);c.lineTo(r*.27,-r*.75);
      }
      c.stroke();break;
    case 'bolt':
      c.moveTo(.42*r,-1.3*r);c.lineTo(-.5*r,.12*r);c.lineTo(0,.04*r);
      c.lineTo(-.44*r,1.35*r);c.lineTo(.58*r,-.18*r);c.lineTo(.1*r,-.08*r);c.fill();break;
    case 'shard':
      c.moveTo(0,-r*1.6);c.lineTo(r*.38,0);c.lineTo(0,r*1.6);c.lineTo(-r*.38,0);
      c.closePath();c.stroke();break;
    case 'star':
      c.moveTo(0,-r);
      for(let i=0;i<4;i++){c.quadraticCurveTo(.1*r,-.1*r,r,0);c.rotate(tau/4);}
      c.fill();break;
  }
  c.restore();
}

// Separate compositing keeps luminous pixels out of the desktop hit mask.
// Particle positions are evaluated from the animation clock, not frame counts.
export class HumanStageFx {
  private readonly layer=document.createElement('canvas');
  private readonly c=this.layer.getContext('2d');
  private readonly p=new Vector3();
  private readonly trails:Trail[][]=[[],[]];
  private last='';
  private time=0;
  private readonly reduce=matchMedia('(prefers-reduced-motion: reduce)');
  mount(host:HTMLElement){
    this.layer.className='human-stage-fx';
    this.layer.setAttribute('aria-hidden','true');
    this.layer.style.cssText='position:absolute;left:0;top:0;pointer-events:none;z-index:3;display:none';
    host.appendChild(this.layer);
  }
  entrance(rig:HumanRigAnimator){
    this.clear();
    if(!this.reduce.matches)rig.playAction('entrance');
  }
  clear(){
    this.layer.style.display='none';
    this.trails[0].length=this.trails[1].length=0;
    this.last='';
  }
  dispose(){this.layer.remove()}
  draw(model:HumanModelId,rig:HumanRigAnimator,camera:Camera,canvas:HTMLCanvasElement,loco?:HumanLocomotionPose){
    const cue=rig.cue, c=this.c;
    const running=loco&&loco.runBlend>.55&&loco.moveBlend>.72;
    const dance=!!cue?.bpm;
    const entry=cue?.id==='entrance';
    const active=cue&&(dance||entry||['spin','cheer','wave','wink-tilt','pet-happy'].includes(cue.id));
    if(!c||this.reduce.matches||(!active&&!running)){
      if(this.last)this.clear();
      return;
    }
    const id=active?cue!.id:'run';
    const t=active?cue!.time:loco!.phase/tau;
    if(this.last!==id||t<this.time)this.clear();
    this.last=id;this.time=t;
    const layer=this.layer;
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,2);
    if(!w||!h)return;
    if(layer.width!==Math.round(w*dpr)||layer.height!==Math.round(h*dpr)){
      layer.width=Math.round(w*dpr);layer.height=Math.round(h*dpr);
      layer.style.width=w+'px';layer.style.height=h+'px';
    }
    layer.style.display='block';
    if(loco)layer.style.transform=canvas.style.transform;
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    const project=(part:Parameters<HumanRigAnimator['anchor']>[0])=>{
      const v=rig.anchor(part,this.p).project(camera);
      return {x:(v.x+1)*w*.5,y:(1-v.y)*h*.5};
    };
    const theme=humanStageThemes[model];
    const l=project('footL'),r=project('footR'),hip=project('hips');
    const y=Math.max(l.y,r.y);
    const size=Math.min(h*1.16,Math.max(h*.46,(y-hip.y)*2));
    const x=(l.x+r.x)/2;
    const floor=y+.049*size;
    const ring=(cx:number,cy:number,radius:number,alpha:number)=>{
      c.globalAlpha=ease(alpha);
      c.strokeStyle=theme[0];c.lineWidth=Math.max(1,size*.005);c.beginPath();
      c.ellipse(cx,cy,radius,radius*.18,0,0,tau);c.stroke();
      c.lineWidth=1;c.strokeStyle=theme[1];c.stroke();
    };
    if(!active){
      // Two quiet contact ripples per stride. Never emit a burst mid-flight.
      const age=phase(t*2);
      if(age<.58){
        const foot=t<.5?l:r;
        ring(foot.x,floor,size*(.014+.126*age),(.58-age)*.85);
      }
      return;
    }
    const u=cue!.u,beat=t*cue!.bpm/60;
    const gain=ease(u*10)*ease((1-u)*6);
    const pulse=dance?(1-phase(beat))**3:0;
    if(entry||dance||id==='spin'){
      // Two counter-rotating comets with tapered luminous tails. Their
      // projected paths stay low in the foreground and break behind the body.
      for(const sign of [-1,1]){
        const phi=(entry?u*1.35:beat*.19+t*.33)*tau+sign*Math.PI/2;
        let last:Point|undefined;
        for(let j=0;j<=42;j++){
          const f=j/42;
          const angle=phi-(1-f)*2.8;
          const width=(.305+.035*Math.cos(2*angle+t))*size;
          const px=x+Math.cos(angle)*width;
          const rise=entry?.035+.68*(1-(1-u)**2):.19+.085*Math.sin(beat*.81);
          const py=floor-size*(rise+.125*Math.sin(angle)+.09*(f-1))+.13*(px-x)*sign;
          if(Math.sin(angle)<0&&Math.abs(px-x)<size*.18){last=undefined;continue;}
          if(last){
            c.beginPath();c.moveTo(last.x,last.y);c.lineTo(px,py);c.lineCap='round';
            c.globalAlpha=gain*f*f*.17;c.strokeStyle=theme[0];c.lineWidth=size*(.008+.015*f);c.stroke();
            c.globalAlpha=gain*f*f*.88;c.strokeStyle=theme[1];c.lineWidth=.55+size*.003*f;c.stroke();
          }
          if(j===42)glyph(c,theme,px,py,size*.022,gain,angle);
          last={x:px,y:py};
        }
      }
      const spread=entry?1-(1-u)**4:.88+pulse*.12;
      ring(x,floor,size*.30*spread,gain*(entry?.84:.35+pulse*.38));
      ring(x,floor,size*.245*spread,gain*.46);
      for(let i=0;i<10;i++){
        const a=i*tau/10+t*.72;
        glyph(c,theme,x+Math.cos(a)*size*.27*spread,floor+Math.sin(a)*size*.049*spread,size*(.005+pulse*.005),gain*.88,a);
      }
      // A rising helix splits around the face. Draw its rear arcs only
      // outside the body silhouette so it reads as wrapping around the rig.
      const n=entry?32:16;
      for(let i=0;i<n;i++){
        const z=phase(i*.61803);
        const life=entry?ease(u*1.5-z*.5):phase(t*.38+z);
        const a=i*2.4+life*3.5+z*4.8;
        const dx=Math.cos(a)*(.23+.13*z)*size;
        const alpha=Math.sin(life*Math.PI)*gain;
        if(Math.abs(dx)<size*(life>.66?.19:.135)&& (Math.sin(a)<0||life>.66))continue;
        const cy=floor-size*(life*.97+.036*Math.sin(a));
        glyph(c,theme,x+dx,cy,size*(.006+.014*z),alpha*(entry?1:.72),a*.65);
      }
    }
    const hands=[project('handL'),project('handR')];
    hands.forEach((hand,index)=>{
      if(id==='wave'&&index===0)return;
      const trail=this.trails[index];
      if(!trail.length||trail[trail.length-1].t!==t)trail.push({...hand,t});
      while(trail.length && (t-trail[0].t>.24||trail.length>36))trail.shift();
      c.lineCap='round';
      for(let j=1;j<trail.length;j++){
        const a=trail[j-1],b=trail[j],v=j/trail.length;
        if(Math.hypot(b.x-a.x,b.y-a.y)>size*.22)continue;
        c.globalAlpha=gain*v*.55;c.strokeStyle=theme[0];c.lineWidth=size*.011*v;
        c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();
        c.globalAlpha=gain*v*.85;c.strokeStyle=theme[1];c.lineWidth=size*.0025*v;c.stroke();
      }
      const rad=size*(.049+pulse*.036);
      const glow=c.createRadialGradient(hand.x,hand.y,0,hand.x,hand.y,rad);
      glow.addColorStop(0,theme[1]);glow.addColorStop(.34,theme[0]+'99');glow.addColorStop(1,theme[0]+'00');
      c.globalAlpha=gain*.65;c.fillStyle=glow;c.fillRect(hand.x-rad,hand.y-rad,rad*2,rad*2);
      for(let j=0;j<5;j++){
        const life=phase(t*1.43+j*.2);
        glyph(c,theme,hand.x+Math.cos(j*2.4+t)*size*life*.088,hand.y-life*size*.122,
          size*(.006+.006*life),gain*Math.sin(life*Math.PI),life*3+j);
      }
    });
    c.globalAlpha=1;
  }
}
