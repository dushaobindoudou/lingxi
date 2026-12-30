import {MathUtils, Object3D, Quaternion, Vector3} from 'three';

const V=Vector3;
const {smoothstep,clamp}=MathUtils;
const forward=new V(0,0,1),armPole=new V(),xAxis=new V(1,0,0);
const q=new Quaternion(),parentQ=new Quaternion(),inv=new Quaternion();
const temp=new V(),start=new V(),axis=new V(),pole=new V(),knee=new V(),target=new V(),from=new V(),to=new V();

// Rigs have different pre-rotations, segment lengths and heel heights.
// Solve in character space, then convert each delta to the actual parent.
export class LimbChain {
  readonly root:Object3D;
  readonly proximal:Object3D;
  readonly middle:Object3D;
  readonly tip:Object3D;
  readonly rest=new V();
  readonly orientation=new Quaternion();
  readonly restPole=new V();
  private baseA=new Quaternion();
  private baseB=new Quaternion();
  readonly upper:number;
  readonly lower:number;
  readonly side:number;
  constructor(root:Object3D,a:Object3D,b:Object3D,c:Object3D){
    this.root=root;this.proximal=a;this.middle=b;this.tip=c;
    this.read(c,this.rest);
    this.read(a,start);this.read(b,knee);
    this.upper=start.distanceTo(knee);
    this.lower=knee.distanceTo(this.rest);
    this.side=this.rest.x<0?-1:1;
    axis.subVectors(this.rest,start).normalize();
    this.restPole.subVectors(knee,start);
    this.restPole.addScaledVector(axis,-this.restPole.dot(axis)).normalize();
    this.orientation.copy(root.getWorldQuaternion(q)).invert().multiply(c.getWorldQuaternion(parentQ));
  }
  read(node:Object3D,out:Vector3){return this.root.worldToLocal(node.getWorldPosition(out))}
  private aim(a:Object3D,b:Object3D,end:Vector3){
    this.read(a,temp);
    this.read(b,from).sub(temp).normalize();
    to.copy(end).sub(temp).normalize();
    q.setFromUnitVectors(from,to);
    parentQ.copy(a.parent!.getWorldQuaternion(inv)).invert().multiply(this.root.getWorldQuaternion(inv));
    q.premultiply(parentQ).multiply(inv.copy(parentQ).invert()).multiply(a.quaternion);
    a.quaternion.copy(q);
  }
  solve(end:Vector3,bend:Vector3,blend:number){
    this.read(this.proximal,start);
    axis.subVectors(end,start);
    const d=clamp(axis.length(),Math.abs(this.upper-this.lower)+1e-5,this.upper+this.lower-1e-5);
    axis.normalize();
    pole.copy(bend).addScaledVector(axis,-axis.dot(bend)).normalize();
    const along=(this.upper**2-this.lower**2+d*d)/(2*d);
    knee.copy(start).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,this.upper**2-along**2)));
    this.baseA.copy(this.proximal.quaternion);
    this.baseB.copy(this.middle.quaternion);
    this.aim(this.proximal,this.middle,knee);
    this.aim(this.middle,this.tip,end);
    // Both endpoints must come from the same complete solve.
    this.proximal.quaternion.slerp(this.baseA,1-blend);
    this.middle.quaternion.slerp(this.baseB,1-blend);
  }
  placeFoot(walk:number,squat:number,lift:number,hip:number,flex:number,ankle:number,plant=false){
    const mix=smoothstep(walk,.02,.85);
    // The pelvis already follows the descent curve. Applying that curve
    // to the ankle constraint a second time makes the feet skate backwards.
    const weight=plant?1:Math.max(mix,smoothstep(squat,0,.045));
    if(weight<1e-5)return;
    this.read(this.proximal,target);
    // Mid-swing clearance and forward travel are authored independently.
    // Keep the ankle path symmetric even when the exported stance is crossed.
    const reach=(this.upper+this.lower)*Math.sin(hip+flex*.5)*Math.cos(flex*.5);
    target.z-=reach;
    target.y-=Math.sqrt(Math.max(0,this.upper**2+this.lower**2+2*this.upper*this.lower*Math.cos(flex)-reach*reach));
    // Rolling over a real forefoot lifts the ankle. Without this term a
    // long boot drives its toe through the floor during early swing.
    const pitch=hip+flex+ankle;
    target.y+=(this.upper+this.lower)*.158*Math.sin(Math.max(0,pitch));
    target.x*=.72;
    if(plant||squat>0){
      target.copy(this.rest);
      target.x+=this.side*.042*lift;
      target.y+=lift*.185;
      target.z+=lift*(this.upper+this.lower)*.25;
    }
    // Keep the authored knee plane while unloading. Rotating a nearly
    // straight limb toward an unrelated pole makes it snap on release.
    const bend=plant||squat>0?armPole.copy(this.restPole).lerp(forward,smoothstep(squat,0,.28)):forward;
    if(lift>0)bend.x+=this.side*.95*lift;
    this.solve(target,bend,weight);
    this.tip.parent!.getWorldQuaternion(parentQ).invert();
    q.setFromAxisAngle(xAxis,plant||squat>0?-.14*lift:hip+flex+ankle);
    q.multiply(this.orientation).premultiply(this.root.getWorldQuaternion(inv)).premultiply(parentQ);
    this.tip.quaternion.slerp(q,weight);
  }
  reachFor(leg:LimbChain,amount:number){
    if(amount<=0)return;
    leg.read(leg.tip,target);
    target.x+=leg.side*.074;
    target.z+=.047;
    target.y+=.052;
    this.solve(target,armPole.set(leg.side*1.6,-.1,-.65),amount);
  }
}

export function shoeMotion(u:number,off:boolean){
  const pulse=(a:number,b:number,c:number,d:number)=>smoothstep(u,a,b)*(1-smoothstep(u,c,d));
  const first=pulse(.125,.226,.325,.443);
  const second=pulse(.451,.55,.66,.806);
  const bend=pulse(.012,.226,.691,.989);
  const firstReach=pulse(.06,.207,.316,.45);
  const secondReach=pulse(.38,.54,.655,.857);
  return {bend,positive:off?first:second,negative:off?second:first,
    reachPositive:off?firstReach:secondReach,reachNegative:off?secondReach:firstReach};
}
