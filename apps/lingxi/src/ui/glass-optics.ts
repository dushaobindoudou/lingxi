// Each lens samples the scene in CSS coordinates. Only the curved perimeter
// stores samples. The flat centre is transparent, including over live models.
export type LensKind='pill'|'round'|'dock'|'control'|'lens'|'sheet'|'popover';

export function cover(w:number,h:number,iw:number,ih:number){
  const scale=Math.max(w/iw,h/ih);
  return {scale,x:(w-iw*scale)*.5,y:(h-ih*scale)*.68};
}

export function lensMap(width:number,height:number,radius:number,dpr:number,kind:LensKind,dark:boolean){
  const w=Math.round(width*dpr),h=Math.round(height*dpr);
  const rx=w/width,ry=h/height;
  const r=Math.min(radius,width/2,height/2);
  const control=kind==='control';
  const pane=kind==='sheet'||kind==='popover';
  const bezel=Math.min(r*.78,control?4.8:pane?10:kind==='dock'?12:kind==='lens'?7:9);
  const innerX=width/2-r,innerY=height/2-r;
  const n=Math.min(w*h,2*(w+h)*Math.ceil((bezel+1)*Math.max(rx,ry)));
  const index=new Uint32Array(n);
  const xy=new Float32Array(n*2);
  const mix=new Float32Array(n*3);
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
      const offset=bezel*(pane?1.55:2.18)*fall/(1+.65*t);
      const coverage=Math.min(1,(depth+aa)/(2*aa));
      const key=Math.max(0,-.63*nx-.78*ny);
      const bounce=Math.max(0,.74*nx+.67*ny);
      const line=Math.exp(-(((depth-.57)/(.38+.26/dpr))**2));
      const inner=Math.exp(-(((depth-2.08)/1.05)**2));
      const caustic=Math.exp(-(((t-.48)/.19)**2));
      // One directional glint, with a narrower return reflection on the
      // opposite edge. Do not split RGB: fringing reads as fuzz at 1x.
      const glint=.5+.5*Math.cos((px/width+py/height)*Math.PI);
      const spec=Math.min(1,(.115+(.52+.62*glint)*key**2+(.49+.58*glint)*bounce**4)*line
        +(.08+.19*bounce**3)*caustic + .065*fall);
      const shade=(.038+.092*key+.057*bounce)*inner +.022*fall;
      index[count]=(y*w+x)*4;
      xy[2*count]=px+width/2-nx*offset;
      xy[2*count+1]=py+height/2-ny*offset;
      mix[3*count]=coverage*(1-t*t*(3-2*t))*(control ? .44 : pane ? .73 : kind==='lens' ? .79 : .97);
      mix[3*count+1]=(1-shade)*(1-spec);
      mix[3*count+2]=spec*(dark?219:255);
      count++;
    }
  }
  return {w,h,count,index,xy,mix};
}

export function refract(map:ReturnType<typeof lensMap>,pixels:Uint8ClampedArray,
  scene:ImageData,rect:ReturnType<typeof cover>,left:number,top:number){
  const {width:w,height:h,data}=scene;
  const {index,xy,mix,count}=map;
  for(let i=0;i<count;i++){
    const u=Math.min(w-1.001,Math.max(0,(xy[2*i]+left-rect.x)/rect.scale-.5));
    const v=Math.min(h-1.001,Math.max(0,(xy[2*i+1]+top-rect.y)/rect.scale-.5));
    const x=Math.floor(u),y=Math.floor(v),tx=u-x,ty=v-y;
    const j=index[i],k=4*(x+y*w),stride=w*4;
    for(let c=0;c<3;c++){
      const a=data[k+c]+(data[k+c+4]-data[k+c])*tx;
      const b=data[k+c+stride]+(data[k+c+stride+4]-data[k+c+stride])*tx;
      pixels[j+c]=(a+(b-a)*ty)*mix[3*i+1]+mix[3*i+2];
    }
    pixels[j+3]=255*mix[3*i];
  }
}
