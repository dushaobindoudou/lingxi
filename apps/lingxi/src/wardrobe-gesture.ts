import type { HumanCharacterBundle, HumanLookState } from './human-toon-shader.ts';
import { FabricPullSpring, silkSfx, type pickHumanZone } from './human-interactions.ts';
import { grabCuff } from './silk/cuff.ts';
import { cuffTop } from './silk/tear-profile.ts';
import { recordPull, tearThreshold } from './human-fabric.ts';

type Hit = NonNullable<ReturnType<typeof pickHumanZone>>;
type Outfit = Pick<HumanCharacterBundle,'getHoseHem'|'setHoseHem'|'setHemGrip'|'setShoeDrag'|'getShoesProgress'>;
export type GestureResult = { snapped: boolean; tears?: string; cuffHeights?: string; shoes?: 'on'|'off' };
type Mode = 'pending'|'shoe'|'cuff'|'cloth'|'stretch'|'bare';

export function coveredAt(hit: Hit, bundle: Outfit, looks: HumanLookState) {
  const {a,b,top} = bundle.getHoseHem();
  const hem = Math.min(hit.stockW>0?a:b,looks.knitPattern==='thigh'?cuffTop:top);
  return looks.hosiery!=='none' && hem>0.001 && hit.stockY<=hem+.004;
}

// Both hosts lock the pressed limb, the gesture axis and the camera scale.
// A click never starts a spring or changes a saved cuff.
export class WardrobeGesture {
  mode: Mode = 'pending';
  private cuff: ReturnType<typeof grabCuff> = null;
  private shoeStart: number;
  private shoeTravel = 0;
  private readonly hit: Hit;
  private readonly model: Outfit;
  private readonly looks: HumanLookState;
  private readonly spring: FabricPullSpring;
  private readonly height: number;
  constructor(hit: Hit, model: Outfit, looks: HumanLookState, spring: FabricPullSpring, height: number) {
    spring.cancel();
    this.hit=hit;
    this.model=model;
    this.looks=looks;
    this.spring=spring;
    this.height=Math.max(160,height);
    this.shoeStart=model.getShoesProgress();
  }
  get hint() {
    switch(this.mode){
      case 'shoe': return this.shoeTravel>=.48 ? (this.looks.shoes==='off'?'松手穿鞋':'松手脱鞋') : '拖动鞋子';
      case 'stretch': return this.spring.distance>=tearThreshold(this.looks.hosieryPreset)?'松手撕开':'横向拉伸';
      case 'cuff': return '调整袜口';
      case 'cloth': return this.hit.zone==='hair'?'松手回弹':'拉动衣料';
      case 'bare': return '';
      default: return this.hit.zone==='hosiery' && coveredAt(this.hit,this.model,this.looks)?'横拉撕开 · 下拉袜口':'';
    }
  }
  move(dx:number,dy:number){
    const {hit,model,looks,spring,height}=this;
    const distance=Math.hypot(dx,dy);
    if(this.mode==='pending'){
      if(distance<=4)return;
      if(hit.zone==='shoes') this.mode='shoe';
      else if(hit.zone==='hosiery'){
        const covered=coveredAt(hit,model,looks);
        // Even a full-length cuff can be hidden under a skirt. Dragging down
        // catches the cloth at the visible grab point. A lateral pull always stretches it.
        if(Math.abs(dy)>Math.abs(dx)*1.15 && (covered || dy<0)){
          this.cuff=grabCuff(model,hit,looks,dy>0,!covered);
        }
        if(!covered && !this.cuff){this.mode='bare';return;}
        this.mode=this.cuff?'cuff':'stretch';
      }else this.mode='cloth';
      if(this.mode==='cloth'||this.mode==='stretch'){
        const anchor=hit.zone==='hosiery' ? hit.materialPoint ?? hit.restPoint : hit.restPoint;
        spring.begin(anchor,hit.zone,anchor,hit.stockW,hit.localPoint);
        hit.selectCloth?.();
      }else silkSfx.play('pinch',.25);
    }
    if(this.mode==='shoe'){
      this.shoeTravel=Math.min(1,distance/Math.max(28,height*.105));
      const target=looks.shoes==='off'?0:1;
      model.setShoeDrag(this.shoeStart+(target-this.shoeStart)*this.shoeTravel);
    }else if(this.cuff)this.cuff.move(dy,height);
    else if(this.mode!=='bare')spring.drag(dx,dy,height);
  }
  finish(cancel=false):GestureResult{
    const result:GestureResult={snapped:false};
    if(this.mode==='shoe'){
      const commit=!cancel && this.shoeTravel>=.48;
      const off=(this.looks.shoes==='off')!==commit;
      this.model.setShoeDrag(null,off);
      if(commit)result.shoes=off?'off':'on';
    }else if(this.cuff){
      result.cuffHeights=this.cuff.finish(cancel);
      if(!cancel)silkSfx.play('release',.35);
    }else if(this.mode==='cloth'||this.mode==='stretch'){
      if(cancel)this.spring.cancel();
      else{
        result.snapped=this.spring.release();
        if(this.mode==='stretch')result.tears=recordPull(this.looks,this.spring,this.model.getHoseHem());
      }
    }
    return result;
  }
}
