import { cuffTop, materialHeight } from './silk/tear-profile.ts';
import { HOSIERY_PRESET_BY_ID } from './data/hosiery-presets.ts';
// Rest-space positions keep the damage attached through pose changes.
export type Tear = [number,number,number,number,number?,number?];
export function tearThreshold(preset?:string) {
  return .065*(preset?HOSIERY_PRESET_BY_ID[preset]?.tearSize??1:1);
}
export const tearLimit = 8;

export function tearsOf(value?:string): Tear[] {
  if (!value || value.length > 4096) return [];
  try {
    const items: unknown = JSON.parse(value);
    if (!Array.isArray(items)) return [];
    return items.filter(t=>Array.isArray(t) && (t.length===4 || (t.length===6 && Math.abs(t[5])===1)) && t.every(Number.isFinite)
      && t[3]>=0.012 && t[3]<=0.065).slice(-tearLimit);
  } catch { return []; }
}

export function addTear(value:string|undefined, point:{x:number;y:number;z:number}, distance:number, angle=Math.PI/2, leg=point.x<0?-1:1, scale=1) {
  if(distance < 0.065*scale || !Number.isFinite(distance)) return;
  const mark:Tear = [point.x,point.y,point.z,Math.min(0.065,Math.max(0.012,(0.018+distance*0.27)*scale)),angle,leg];
  return JSON.stringify([...tearsOf(value),mark].slice(-tearLimit));
}

// New tears belong to the material, including when it has gathered below a rolled cuff.
export function recordPull(looks:{tears?:string;hosiery?:string;knitPattern?:string;hosieryPreset?:string},
  spring:{restPoint:{x:number;y:number;z:number};angle:number;distance:number;leg:number},
  state?:{a:number;b:number;top:number}){
  if(looks.hosiery==='none')return;
  const {restPoint:p,angle,distance,leg}=spring;
  const top=looks.knitPattern==='thigh'?cuffTop:(state?.top??1);
  const hem=Math.min(top,state?(leg>0?state.a:state.b):top);
  if(p.y>hem+.001)return;
  const dy=materialHeight(p.y,hem,top)-p.y;
  const tearSize=looks.hosieryPreset?HOSIERY_PRESET_BY_ID[looks.hosieryPreset]?.tearSize??1:1;
  return addTear(looks.tears,{x:p.x+leg*.047*dy,y:p.y+dy,z:p.z+.05*dy},distance,angle,leg,tearSize);
}
