// Adapted from TearProfile.cs, StockingDamage.cs and HosieryCollection.cs.
// Copyright (c) 2026 Li ChangLong (csdjk), MIT, see LICENSE.txt.
import type { Tear } from '../human-fabric.ts';

const tau = Math.PI*2;
const clamp = (n:number, low=0, high=1)=>Math.max(low,Math.min(high,n));
const smooth = (x:number)=>x*x*(3-2*x);
const fract = (x:number)=>x-Math.floor(x);
export const cuffTop = 0.666*1.03;
export function materialHeight(y:number,hem:number,top=cuffTop){
  const travel=top-hem;
  if(y>=hem)return top+y-hem;
  const fold=.028+.026*smooth(clamp(travel/.16))+.020*smooth(clamp((travel-.12)/.33));
  const width=.12+(fold-.12)*smooth(clamp(travel/.22));
  const q=clamp((y-hem+width)/width);
  return y+travel*q*q;
}

export function random01(x:number,seed:number){
  let h=Math.imul(x,374761393)+Math.imul(seed,668265263);
  h=Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))&65535)/65535;
}

export function tearProfile(mark:Tear,seed:number,net=false){
  const [x,y,z,size,angle=Math.PI/2,leg=x<0?-1:1]=mark;
  const rx=x-leg*(.031+.047*y), rz=z+.013-.05*y;
  const u=Math.atan2(rx,rz)/tau+.5;
  const circumference=tau*clamp(Math.hypot(rx,rz),.029,.095);
  const strength=clamp((size-.028)/.034);
  const severity=smooth(strength);
  const px=Math.cos(angle),py=Math.sin(angle),h=Math.abs(px),v=Math.abs(py);
  const rand=(k:number)=>random01(k,seed);
  const phase=tau*rand(11);
  const width=clamp(1.2*(.0042+.0215*severity)*(.62+.6*h)*(.84+.32*rand(23)),.014,.032);
  const length=Math.max(.028,1.15*(.013+.027*severity)*(.87+.40*v)*(.84+.30*rand(37)));
  const lead=v>.28?Math.sign(py):rand(41)<.5?-1:1;
  const imbalance=lead*(.18+.24*rand(43));
  const fit=Math.min(1,.052/(length*(1+Math.abs(imbalance))));
  const upper=length*(1+imbalance)*fit,lower=length*(1-imbalance)*fit;
  const height=Math.max(upper,lower);
  const lean=(.12+.76*h*v)*px*(py<0?-1:1)+.10*(rand(53)-.5);
  const curve=.56*(rand(59)-.5),twist=.66*(rand(61)-.5);
  const limit=Math.min(.016,Math.abs(lean)*height+width*(Math.abs(curve)+.385*Math.abs(twist)+.26));
  const bias=.12*px+.22*(rand(83)-.5);
  function noise(t:number,salt:number){
    const k=Math.floor(t),a=random01(k,seed+salt),b=random01(k+1,seed+salt);
    return (a+(b-a)*smooth(fract(t)))*2-1;
  }
  function center(d:number){
    const tip=d<0?lower:upper;
    const t=clamp(d/tip,-1,1);
    const bend=curve*t*t+twist*t*(1-t*t)+.095*(noise(t*3.1+phase,17)-noise(phase,17))
      +.035*(noise(t*8.7+phase,39)-noise(phase,39));
    return clamp(lean*t*tip+width*bend,-limit,limit);
  }
  function border(d:number,side:number){
    const c=center(d),tip=d<0?lower:upper;
    if(Math.abs(d)>=tip)return c;
    const t=d/tip,shoulder=-.34+.68*rand(side<0?67:71);
    const distance=Math.abs(t-shoulder)/(1+(t<shoulder?shoulder:-shoulder));
    const sharpness=.58+.86*rand(t<shoulder?79:73)+.10*side+.16*(1-strength);
    const lobes=(.94+.32*noise(t*2.7+phase,side*23+101)+.17*noise(t*6.3+phase,side*41+151))*(1+side*bias);
    const bites=(.15+.28*severity)*Math.max(0,noise(t*10.7+phase,side*59+211));
    const stitches=.10*noise(d*380+phase,side*13+263)+.045*noise(d*810+phase,side*67+307);
    const span=width*Math.pow(Math.max(0,1-distance),sharpness)*clamp(lobes-bites+stitches,.12,1.35);
    if(!net)return c+side*span;
    const col=(u+(c+side*span)/circumference)*24,row=(y+d)*64;
    const a=Math.round(col+row)-row,b=Math.round(col-row)+row;
    const strand=Math.abs(a-col)<Math.abs(b-col)?a:b;
    return c+side*Math.max(0,span+side*(strand-col)*circumference/24);
  }
  function run(lane:number,sign:number){
    if(net)return 0;
    const t=lane*.00165/width,branch=(rand(97)<.5?-1:1)*(.40+.16*random01(sign,seed+109));
    const a=clamp(1-Math.abs(t-.16*Math.sin(phase+sign))/(.22+.18*strength));
    const b=clamp(1-Math.abs(t-branch)/(.11+.17*strength))*smooth(clamp((strength-.20)/.52));
    const c=clamp(1-Math.abs(t+.84*branch)/(.10+.10*strength))*smooth(clamp((strength-.62)/.34));
    const spread=Math.max(a,.86*b,.68*c);
    const r=random01(lane,seed+sign*31);
    if(!spread||r<.06+.09*(1-strength))return 0;
    const reach=.35*r+.65*random01(Math.floor(lane/3),seed+sign*137);
    return Math.min(.110,spread**.55*(.028+.102*reach*reach)*(.14+.86*severity)*(1+sign*(.12*py+.30*(rand(89)-.5))));
  }
  return {leg,u,y,circumference,height,upper,lower,center,border,run};
}

// R opening, G torn rim, B ladder, A relief. Two independent halves, periodic U.
export const atlasSize=1024;
export function drawTear(data:Uint8Array,mark:Tear,seed:number,net:boolean){
  const t=tearProfile(mark,seed,net),n=atlasSize;
  const start=Math.max(0,Math.floor((t.y-t.lower-.111)*n));
  const end=Math.min(n,Math.ceil((t.y+t.upper+.111)*n));
  const radius=Math.ceil(.071*n/t.circumference);
  for(let row=start;row<end;row++){
    const d=(row+.5)/n-t.y, left=t.border(d,-1),right=t.border(d,1);
    const beyond=d<0?-d-t.lower:d-t.upper;
    const tip=t.center(d);
    for(let j=-radius;j<=radius;j++){
      const col=Math.floor(t.u*n)+j;
      const x=((col+.5)/n-t.u)*t.circumference;
      const edge=Math.min(x-left,right-x);
      const lane=Math.round((x-tip)/.00165);
      const ladder=beyond>0 && Math.abs(x-tip)<.026 && t.run(lane,d<0?-1:1)>beyond;
      if(!ladder&&(edge<-.004||beyond>0))continue;
      const i=((row+(t.leg>0?n:0))*n+((col+n)%n))*4;
      const hole=ladder?.26:clamp(.5+edge*n/t.circumference);
      const rim=ladder?.38:clamp(1-Math.abs(edge)/.003);
      data[i]=Math.max(data[i],255*hole);
      data[i+1]=Math.max(data[i+1],255*rim);
      data[i+2]=Math.max(data[i+2],ladder?255:0);
      data[i+3]=Math.max(data[i+3],255*Math.max(hole,.4*rim));
    }
  }
  return t;
}
