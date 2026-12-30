import { cuffTop } from './tear-profile.ts';

type Pair=[number,number];
type Bundle={
  getHoseHem():{a:number;b:number;top:number};
  setHoseHem(a:number,b:number):void;
  setHemGrip(u:number,side:number,offset:number,tension:number):void;
};
type Hit={zone:string;stockY:number;stockW:number;restPoint:{x:number;z:number};materialPoint?:{x:number;z:number}};
export function cuffHeights(value:string|undefined,top:number):Pair {
  const pair=value?.split(',').map(Number);
  if(!pair || pair.length!==2 || !pair.every(v=>Number.isFinite(v)&&v>=0&&v<=1))return [top,top];
  return [Math.min(pair[0],top),Math.min(pair[1],top)];
}

// Upstream three/app/main.ts: dragging a thigh-high hem below the ankle slips that leg out
// of the stocking (hem 0 = the shader's removedLeg bare-skin path). Double-click toggles it.
export const cuffSlipThreshold = 0.06;

export function toggleHoseHem(pair: Pair, stockW: number, cap: number): Pair {
  const index = stockW > 0 ? 0 : 1;
  const next: Pair = [Math.min(pair[0], cap), Math.min(pair[1], cap)];
  next[index] = next[index] <= 0.001 ? cap : 0;
  return next;
}

// A grab stays on the original leg until release, even across a seam or another limb.
export function grabCuff(bundle:Bundle|null,hit:Hit|null,looks:{hosiery?:string;knitPattern?:string},catchBelow=false,restore=false){
  if(!bundle || hit?.zone!=='hosiery' || looks.hosiery==='none')return null;
  const {a,b,top}=bundle.getHoseHem();
  const cap=looks.knitPattern==='thigh'?cuffTop:top;
  const side=hit.stockW>0?1:-1, index=side>0?0:1;
  const start:Pair=[Math.min(a,cap),Math.min(b,cap)];
  const depth=start[index]-hit.stockY;
  const band=looks.knitPattern==='thigh'?.0645:.119;
  // On the exposed part of a rolled leg, an upward stroke can retrieve the
  // cuff even when it is hidden inside a tall boot. Never stretch bare skin.
  if(restore ? start[index]>=cap : (start[index]<=.001 || depth<-.008 || (!catchBelow && depth>band)))return null;
  const anchor=hit.materialPoint??hit.restPoint;
  const u=Math.atan2(anchor.x-side*(.031+.047*hit.stockY),
    anchor.z+.013-.05*hit.stockY)/(2*Math.PI)+.5;
  const pair:Pair=[...start];
  return {
    move(dy:number,height:number){
      const delta=-dy*1.65/Math.max(160,height);
      // Ease the concealed section into view over the first 4 cm.
      const slack=Math.max(0,depth-.026);
      let wanted=restore ? start[index]+Math.max(0,delta) : start[index]+delta-slack*Math.min(1,Math.max(0,-delta/.04));
      if ((delta<0 || restore) && wanted <= cuffSlipThreshold) {
        pair[index]=0;
        bundle.setHoseHem(...pair);
        bundle.setHemGrip(u,side,0,0);
        return;
      }
      wanted=Math.max(0.03,Math.min(cap,wanted));
      const tension=Math.min(1,Math.abs(delta)*12);
      const offset=wanted===cap?0:Math.max(-.018,Math.min(.018,(wanted-start[index])*.12));
      pair[index]=wanted-offset;
      bundle.setHoseHem(...pair);
      bundle.setHemGrip(u,side,offset,tension);
    },
    finish(cancel=false){
      bundle.setHemGrip(0,0,0,0);
      if(cancel){bundle.setHoseHem(a,b);return;}
      return pair.map(v=>v.toFixed(5)).join(',');
    }
  };
}
