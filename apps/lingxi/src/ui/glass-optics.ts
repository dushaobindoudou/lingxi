// Each lens samples the scene in CSS coordinates. Only the curved perimeter
// stores samples. The flat centre is transparent, including over live models.
export type LensKind='pill'|'round'|'dock'|'sheet'|'popover';

export function cover(w:number,h:number,iw:number,ih:number){
  const scale=Math.max(w/iw,h/ih);
  return {scale,x:(w-iw*scale)*.5,y:(h-ih*scale)*.68};
}

export function lensMap(width:number,height:number,radius:number,dpr:number,kind:LensKind,dark:boolean){
  const w=Math.round(width*dpr),h=Math.round(height*dpr);
  const rx=w/width,ry=h/height;
  const r=Math.min(radius,width/2,height/2);
  const pane=kind==='sheet'||kind==='popover';
  const bezel=Math.min(r*.56,pane?6:kind==='dock'?5.5:4.8);
  const innerX=width/2-r,innerY=height/2-r;
  const n=Math.min(w*h,2*(w+h)*Math.ceil((bezel+1)*Math.max(rx,ry)));
  const index=new Uint32Array(n);
  const xy=new Float32Array(n*2);
  const mix=new Float32Array(n*5);
  const dispersion=new Float32Array(n*2);
  const aa=.55/dpr;
  let count=0;
  for(let y=0;y<h;y++){
    const py=(y+.5)/ry-height/2, qy=Math.abs(py)-innerY;
    const skip=qy<r-bezel-1 ? Math.ceil((r+1)*rx) : w;
    for(let x=0;x<w;x++){
      if(x===skip&&w-skip>skip)x=w-skip;
      const px=(x+.5)/rx-width/2,qx=Math.abs(px)-innerX;
      const vx=Math.max(qx,0),vy=Math.max(qy,0),norm=Math.hypot(vx,vy);
      const depth=r-norm-Math.min(0,Math.max(qx,qy));
      if(depth<=-aa||depth>=bezel||!norm)continue;
      const nx=Math.sign(px)*vx/norm,ny=Math.sign(py)*vy/norm;
      const t=Math.max(0,depth/bezel);
      // A rounded edge reverses the background locally, falling smoothly to
      // zero displacement and zero slope at the join with the flat face.
      const fall=(1-t)**2;
      const offset=bezel*(pane?2.4:3.1)*fall/(1+.5*t);
      const coverage=Math.min(1,(depth+aa)/(2*aa));
      const key=Math.max(0,-.63*nx-.78*ny);
      const bounce=Math.max(0,.74*nx+.67*ny);
      // The outer reflection is neutral white with a broader soft sheen extending
      // inward across the curved bevel, without widening an empty outer ring.
      const line=Math.exp(-(((depth-.74)/(.52+.36/dpr))**2));
      const band=Math.exp(-(((depth-2.15)/(.92+.34/dpr))**2));
      const glint=.5+.5*Math.cos((px/width+py/height)*Math.PI*2);
      const spec=Math.min(1,(.30+(.62+1.12*glint)*key**2+(.36+1.05*glint)*bounce**3)*line);
      const corner=Math.abs(nx*ny)*2;
      const strength=band*(.14+.72*corner+.26*glint)*(dark ? .32 : .42);
      const phase=(nx-ny+px/width*.88+py/height*.55)*3.5+depth*1.35;
      const shade=(.042+.085*key+.05*bounce)*band;
      const returnLight=.20*glint*key*Math.exp(-(((depth-2.85)/1.15)**2));
      const gain=1-spec-returnLight;
      const split=band*Math.min(.75,.98/dpr);
      index[count]=(y*w+x)*4;
      xy[2*count]=px+width/2-nx*offset;
      xy[2*count+1]=py+height/2-ny*offset;
      // Opposing red/blue offsets stay below one physical pixel per side.
      dispersion[2*count]=nx*split;
      dispersion[2*count+1]=ny*split;
      mix[5*count]=coverage*(1-t*t*t);
      mix[5*count+1]=gain*(1-shade-strength);
      for(let c=0;c<3;c++){
        const hue=158+96*Math.cos(phase-c*2*Math.PI/3);
        mix[5*count+2+c]=(spec+returnLight)*255+gain*strength*hue;
      }
      count++;
    }
  }
  return {w,h,count,index,xy,mix,dispersion};
}

export function refract(map:ReturnType<typeof lensMap>,pixels:Uint8ClampedArray,
  scene:ImageData,rect:ReturnType<typeof cover>,left:number,top:number){
  const {width:w,height:h,data}=scene;
  const {index,xy,mix,count,dispersion}=map;
  const stride=w*4;
  for(let i=0;i<count;i++){
    const u=(xy[2*i]+left-rect.x)/rect.scale-.5;
    const v=(xy[2*i+1]+top-rect.y)/rect.scale-.5;
    const dx=dispersion[2*i]/rect.scale,dy=dispersion[2*i+1]/rect.scale;
    const j=index[i];
    for(let c=0;c<3;c++){
      const sx=Math.min(w-1,Math.max(0,u+(c-1)*dx));
      const sy=Math.min(h-1,Math.max(0,v+(c-1)*dy));
      const x=Math.floor(sx),y=Math.floor(sy),tx=sx-x,ty=sy-y;
      const k=4*(x+y*w)+c;
      const right=x+1<w?4:0,down=y+1<h?stride:0;
      const a=data[k]+(data[k+right]-data[k])*tx;
      const b=data[k+down]+(data[k+down+right]-data[k+down])*tx;
      pixels[j+c]=(a+(b-a)*ty)*mix[5*i+1]+mix[5*i+2+c];
    }
    pixels[j+3]=255*mix[5*i];
  }
}
