// Three.js adaptation of LcL-SilkAndShade BarefootMesh.cs (see LICENSE.txt).
// Build in the posed character frame and map each vertex back through its
// own inverse skin transform. The original exported bind poses vary by mesh.
import * as T from 'three';
import template from '../data/unity-feet.json' with {type:'json'};

export const dimensions:Record<string,number[]> = template.settings;
const {sin,cos,PI}=Math;
const {lerp,smoothstep}=T.MathUtils;
const sides=36;
// YaeLegMesh.Stocking.HeelCourses follows distance around the heel,
// independent of the vertical height of the surface in the bind pose.
const heelCourses=[.133,.125,.117,.110,.103,.096,.089,.082,.075,.069,.063,.057,.051,.046,.041,.036,.031,.026];

export function setToeCover(g:T.BufferGeometry,covered:boolean){
  const {bareCount,sharedCount,coverCount}=g.userData;
  g.setDrawRange(covered?bareCount:0,sharedCount+(covered?coverCount:bareCount));
}

export interface Cut {
  mesh:T.SkinnedMesh;
  joint:number;
  calf:number;
  edge:Map<number,T.Vector3>;
}

export function jointToRoot(root:T.Object3D,m:T.SkinnedMesh,j:number){
  return root.matrixWorld.clone().invert().multiply(m.skeleton.bones[j].matrixWorld)
    .multiply(m.skeleton.boneInverses[j]).multiply(m.bindMatrix);
}

export class SkinSurface {
  positions:number[]=[];
  indices:number[]=[];
  weights:number[]=[];
  joints:number[]=[];
  rest:number[]=[];
  transforms=new Map<number,T.Matrix4>();
  readonly root:T.Object3D;
  readonly mesh:T.SkinnedMesh;
  constructor(root:T.Object3D,mesh:T.SkinnedMesh){this.root=root;this.mesh=mesh}
  get count(){return this.positions.length/3}
  add(p:T.Vector3,j:number,k=j,blend=0){
    const inverse=(id:number)=>{
      let m=this.transforms.get(id);
      if(!m)this.transforms.set(id,m=jointToRoot(this.root,this.mesh,id).invert());
      return m;
    };
    // Invert the weighted palette, not a blend of inverse matrices.
    const v=p.clone();
    if(blend>0&&k!==j){
      const a=inverse(j).clone().invert(),b=inverse(k).clone().invert();
      for(let i=0;i<16;i++)a.elements[i]=lerp(a.elements[i],b.elements[i],blend);
      v.applyMatrix4(a.invert());
    }else v.applyMatrix4(inverse(j));
    this.positions.push(v.x,v.y,v.z);
    this.rest.push(p.x,p.y,p.z);
    this.joints.push(j,k,0,0);
    this.weights.push(1-blend,blend,0,0);
    return this.count-1;
  }
  copy(i:number,p:T.Vector3){
    const {position,skinIndex,skinWeight}=this.mesh.geometry.attributes;
    this.positions.push(position.getX(i),position.getY(i),position.getZ(i));
    this.rest.push(p.x,p.y,p.z);
    for(let c=0;c<4;c++){
      this.joints.push(skinIndex.getComponent(i,c));
      this.weights.push(skinWeight.getComponent(i,c));
    }
    return this.count-1;
  }
  shiftRest(i:number,off:T.Vector3){
    const acc=new Float64Array(16), tmp=new T.Matrix4();
    for(let c=0;c<4;c++){
      const w=this.weights[i*4+c]; if(!(w>1e-6))continue;
      tmp.copy(jointToRoot(this.root,this.mesh,this.joints[i*4+c]));
      for(let k=0;k<16;k++)acc[k]+=tmp.elements[k]*w;
    }
    const inv=new T.Matrix4(); for(let k=0;k<16;k++)inv.elements[k]=acc[k]; inv.invert();
    const o0=new T.Vector3().applyMatrix4(inv), o1=off.clone().applyMatrix4(inv).sub(o0);
    this.positions[i*3]+=o1.x; this.positions[i*3+1]+=o1.y; this.positions[i*3+2]+=o1.z;
    this.rest[i*3]+=off.x; this.rest[i*3+1]+=off.y; this.rest[i*3+2]+=off.z;
  }
  addWeighted(p:T.Vector3,js:number[],ws:number[]){
    let sum=0; for(const w of ws)sum+=w;
    if(!(sum>1e-8)){this.add(p,js[0],js[0],0);return this.count-1;}
    const pairs=js.map((j,i)=>({j,w:ws[i]/sum})).filter(q=>q.w>1e-5).sort((a,b)=>b.w-a.w).slice(0,4);
    let total=0; for(const q of pairs)total+=q.w;
    const acc=new Float64Array(16), tmp=new T.Matrix4();
    for(const q of pairs){
      tmp.copy(jointToRoot(this.root,this.mesh,q.j));
      for(let i=0;i<16;i++)acc[i]+=tmp.elements[i]*(q.w/total);
    }
    const M=new T.Matrix4(); for(let i=0;i<16;i++)M.elements[i]=acc[i];
    const v=p.clone().applyMatrix4(M.invert());
    this.positions.push(v.x,v.y,v.z);
    this.rest.push(p.x,p.y,p.z);
    for(let c=0;c<4;c++){
      this.joints.push(pairs[c]?.j??pairs[0].j);
      this.weights.push(pairs[c]?.w??0);
    }
    return this.count-1;
  }
  geometry(){
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3));
    g.setAttribute('skinIndex',new T.Uint16BufferAttribute(this.joints,4));
    g.setAttribute('skinWeight',new T.Float32BufferAttribute(this.weights,4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}

export function bareFoot(root:T.Object3D,cut:Cut,side:number,floor:number,size:number,turn:number){
  const {mesh,joint,edge,calf}=cut;
  const surface=new SkinSurface(root,mesh);
  const ankle=root.worldToLocal(mesh.skeleton.bones[joint].getWorldPosition(new T.Vector3()));
  const box=new T.Box3().setFromPoints([...edge.values()]);
  const cuff=edge.size?box.getCenter(new T.Vector3()):ankle.clone();
  const scale=.001*size, yaw=side*turn*PI/180;
  const lateral=new T.Vector3(side*cos(yaw),0,-side*sin(yaw));
  const forward=new T.Vector3(sin(yaw),0,cos(yaw));
  const origin=cuff.clone().setY(floor);
  origin.add(ankle.clone().setY(floor).sub(origin).clampLength(0,4*scale));
  const rise=(cuff.y-floor)/scale;
  const neck=Math.min(101,Math.max(91,rise-13));
  // Keep the actual edge walk. Sorting the cuff by atan2 would swap
  // vertices wherever the cut doubles back on a pleat or a UV split.
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  const rim=[...edge].map(([i,v])=>{
    const d=v.clone().sub(cuff).divideScalar(scale);
    const x=d.dot(lateral),z=d.dot(forward);
    let shin=0,foot=0;
    for(let k=0;k<4;k++){
      const bone=skinIndex.getComponent(i,k),weight=skinWeight.getComponent(i,k);
      if(bone===calf)shin+=weight;
      if(bone===joint)foot+=weight;
    }
    return {i,x,z,y:d.y,shin:shin+foot>0?shin/(shin+foot):1,a:(Math.atan2(z,x)+2*PI)%(2*PI)};
  });
  const area=rim.reduce((sum,v,i)=>{
    const next=rim[(i+1)%rim.length];
    return sum+v.x*next.z-v.z*next.x;
  },0);
  if(area<0)rim.reverse();
  const first=rim.reduce((best,v,i)=>v.a<rim[best].a?i:best,0);
  rim.push(...rim.splice(0,first));
  for(let i=1;i<rim.length;i++)rim[i].a=Math.max(rim[i-1].a,rim[i].a);

  const clearance=4;
  const low=rim.length?Math.min(...rim.map(v=>v.y)):0;
  function profile(angle:number){
    const i=rim.findIndex(q=>q.a>angle);
    const b=rim[i<0?0:i],a=rim[i<=0?rim.length-1:i-1];
    const span=b.a-a.a+(i<=0?2*PI:0);
    const t=(angle-a.a+(i===0?2*PI:0))/span;
    const x=lerp(a.x,b.x,t),z=lerp(a.z,b.z,t);
    // A cut can step down a full triangle row. For skin weights, give
    // the nearer endpoint more influence so a high edge cannot drag
    // the adjacent low part of the bridge away from its own calf.
    const d2=(v:typeof a)=>(v.x-x)**2+(v.z-z)**2+(v.y-low+clearance)**2;
    const weight=t*d2(a)/((1-t)*d2(b)+t*d2(a));
    return {a,b,t,lowerIndex:i<=0?rim.length-1:i-1,upperIndex:i<0?0:i,
      y:lerp(a.y,b.y,t),x,z,shin:lerp(a.shin,b.shin,weight)};
  }
  const profiles=Array.from({length:rim.length?sides:0},(_,i)=>profile(i*2*PI/sides));
  // Skin across the joint itself. Cuff height varies with the footwear
  // export and must not determine the pivot of dorsiflexion.
  const pivotY=(ankle.y-floor)/scale;
  const anatomy:number[]=[];
  const pushAnatomy=(archMask:number,nailMask:number,creaseAO:number)=>{
    anatomy.push(
      Math.max(0,Math.min(1,archMask)),
      Math.max(0,Math.min(1,nailMask)),
      Math.max(0,Math.min(1,creaseAO)),
    );
  };
  const face=(a:number,b:number,c:number)=>surface.indices.push(a,side>0?b:c,side>0?c:b);
  function point(x:number,y:number,z:number,r=0,archMask=0,nailMask=0,creaseAO=0,cuffWeight=1){
    const p=origin.clone().addScaledVector(lateral,x*scale).addScaledVector(forward,z*scale);
    p.y+=y*scale;
    if(r>0)p.addScaledVector(cuff.clone().setY(floor).sub(origin),r);
    pushAnatomy(archMask,nailMask,creaseAO);
    // Extend the imported calf/foot weight field through the first strip.
    // A fully calf-bound ring below a partially foot-bound edge buckles in flexion.
    const flex=smoothstep(y,pivotY-22,pivotY+43)*(1-smoothstep(z,28,66)*(1-r));
    const shin=flex*cuffWeight;
    return surface.add(p,joint,calf<0?joint:calf,shin);
  }
  // Pure geometry of one ankle/template ring sample (r = 0 sculpt, world-root local mm).
  function sectionPoint(w:number,by:number,bz:number,fy:number,fz:number,shift:number,arch:number,slope:number,i:number){
    const a=i*2*PI/sides,x=cos(a),s=sin(a),t=(s+1)/2;
    const baseZ=lerp(bz,fz,t),baseX=shift+w*x;
    let px=baseX,z=baseZ;
    let y=lerp(by,fy,t)+arch*(1-x)*(1-t)/2-slope*x*t;
    const medEnv=Math.max(0,-x)**4,latEnv=Math.max(0,x)**4;
    px+=2.5*(1-smoothstep(Math.abs(y-57),0,15))*(1-smoothstep(Math.abs(z+6),0,24))*latEnv
       -2.9*(1-smoothstep(Math.abs(y-69),0,16))*(1-smoothstep(Math.abs(z-5),0,24))*medEnv;
    const rearMask=Math.max(0,-s)**2;
    const achillesCurve=Math.exp(-(((y-54)/22)**2))*4.2*rearMask;
    const heelBulb=Math.exp(-(((y-18)/15)**2))*3.6*rearMask;
    const achillesRidge=Math.exp(-((x/.28)**2))*1.8*rearMask*(1-smoothstep(Math.abs(y-52),0,34));
    const achillesHollow=Math.exp(-(((Math.abs(x)-.52)/.24)**2))*2.0*rearMask*(1-smoothstep(Math.abs(y-52),0,34));
    z+=achillesCurve-heelBulb+achillesHollow-achillesRidge;
    y+=Math.exp(-(((y-3)/9)**2))*Math.max(0,-s)*1.2;
    const frontMask=Math.max(s,0)**2;
    const instepCrown=Math.exp(-(((z-56)/34)**2))*3.8*frontMask*(1-smoothstep(y,65,98));
    const instepEnv=(1-smoothstep(Math.abs(z-74),0,48))*frontMask;
    const tendonWave=instepEnv*(0.5+0.5*cos(x*13.0))*0.85;
    y+=instepCrown+instepEnv*(1-x)*2.4+tendonWave;
    const soleMask=Math.max(0,-s);
    const archMask=soleMask*(1-smoothstep(Math.abs(z-56),0,34))*smoothstep(-x,.05,.75);
    const hollowAO=Math.min(1,achillesHollow*.32+archMask*.58);
    return {x:px,y,z,archMask,hollowAO};
  }
  function section(w:number,by:number,bz:number,fy:number,fz:number,shift=0,arch=0,slope=0,r=0,matchRim=false){
    const start=surface.count;
    for(let i=0;i<sides;i++){
      if(!matchRim&&r===0){
        const q=sectionPoint(w,by,bz,fy,fz,shift,arch,slope,i);
        point(q.x,q.y,q.z,0,q.archMask,0,q.hollowAO,profiles[i]?.shin);
        if(start){const u=start+i,v=start+(i+1)%sides;face(u-sides,v-sides,u);face(u,v-sides,v);}
        continue;
      }
      const a=i*2*PI/sides,x=cos(a),s=sin(a),t=(s+1)/2;
      const baseZ=lerp(bz,fz,t);
      const baseX=shift+w*x;
      let px=baseX,z=baseZ;
      let y=lerp(by,fy,t)+arch*(1-x)*(1-t)/2-slope*x*t;
      const sculpt=matchRim?Math.max(0,1-r):1;
      if(matchRim&&r>0&&rim.length>=3){
        const rr=profiles[i];
        px=lerp(baseX,rr.x,r);
        z=lerp(baseZ,rr.z,r);
      }
      // Sculpted asymmetric ankle bones: medial (x<0) sits higher and slightly forward;
      // lateral (x>0) sits lower and slightly behind, matching real human anatomy.
      const medEnv=Math.max(0,-x)**4;
      const latEnv=Math.max(0,x)**4;
      const medBump=2.9*(1-smoothstep(Math.abs(y-69),0,16))*(1-smoothstep(Math.abs(z-5),0,24))*medEnv;
      const latBump=2.5*(1-smoothstep(Math.abs(y-57),0,15))*(1-smoothstep(Math.abs(z+6),0,24))*latEnv;
      px+=(latBump-medBump)*(1-r*.65)*sculpt;
      // Natural S-curve Achilles concavity -> softly rounded calcaneus heel bulb (no 90° vertical block!).
      const rearMask=Math.max(0,-s)**2*(1-r*.78)*sculpt;
      const achillesCurve=Math.exp(-(((y-54)/22)**2))*4.2*rearMask;
      const heelBulb=Math.exp(-(((y-18)/15)**2))*3.6*rearMask;
      const achillesRidge=Math.exp(-((x/.28)**2))*1.8*rearMask*(1-smoothstep(Math.abs(y-52),0,34));
      const achillesHollow=Math.exp(-(((Math.abs(x)-.52)/.24)**2))*2.0*rearMask*(1-smoothstep(Math.abs(y-52),0,34));
      z+=achillesCurve-heelBulb+achillesHollow-achillesRidge;
      // Graceful heel plantar tuck right at the floor so the back edge rolls naturally.
      const heelTuck=Math.exp(-(((y-3)/9)**2))*Math.max(0,-s)*2.2*(1-r);
      y+=heelTuck*sculpt;
      // Gentle convex dorsal instep arch + subtle extensor tendons running toward the toes.
      const frontMask=Math.max(s,0)**2*(1-r*.78)*sculpt;
      const instepCrown=Math.exp(-(((z-56)/34)**2))*3.8*frontMask*(1-smoothstep(y,65,98));
      const instepEnv=(1-smoothstep(Math.abs(z-74),0,48))*frontMask;
      const tendonWave=instepEnv*(0.5+0.5*cos(x*13.0))*0.85;
      y+=(instepCrown+instepEnv*(1-x)*2.4+tendonWave)*sculpt;
      // Subtle medial longitudinal arch cavity on underside (s<0, x<0).
      const soleMask=Math.max(0,-s);
      const archMask=soleMask*(1-smoothstep(Math.abs(z-56),0,34))*smoothstep(-x,.05,.75);
      y+=archMask*2.2*(1-r);
      const hollowAO=Math.min(1,achillesHollow*.32+archMask*.58);
      point(px,y,z,r,archMask,0,hollowAO,profiles[i]?.shin);
      if(start){
        const u=start+i,v=start+(i+1)%sides;
        face(u-sides,v-sides,u);face(u,v-sides,v);
      }
    }
  }
  // C1 loft from the authored cut ring down to the template ankle section:
  // cubic Hermite across the whole calf-to-ankle band using the body mesh's
  // own edge slopes above the cut, so the silhouette has no cuff step.
  const ankleRing=template.sections[0];
  const nextRing=template.sections[1];
  const ringY=ankleRing[1];
  let loftRows=0, lap=0;
  const topY=rim.length?rise+Math.max(...rim.map(v=>v.y)):neck;
  if(rim.length>=3&&topY-ringY>12){
    const edgeIdx=new Set(rim.map(q=>q.i));
    const nb=new Map<number,Set<number>>();
    for(const i of edgeIdx)nb.set(i,new Set());
    const idx=mesh.geometry.index;
    const link=(a:number,b:number)=>{
      if(edgeIdx.has(a))nb.get(a)!.add(b);
      if(edgeIdx.has(b))nb.get(b)!.add(a);
    };
    if(idx){
      for(let t=0;t<idx.count;t+=3){const a=idx.getX(t),b=idx.getX(t+1),c=idx.getX(t+2);link(a,b);link(b,c);link(c,a);}
    }else{
      const n=mesh.geometry.attributes.position.count;
      for(let t=0;t+2<n;t+=3){link(t,t+1);link(t+1,t+2);link(t+2,t);}
    }
    const toRoot=root.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const tv=new T.Vector3();
    const toLocal=(p:T.Vector3)=>{const d=p.clone().sub(cuff);return {x:d.dot(lateral)/scale,z:d.dot(forward)/scale,y:d.y/scale};};
    const slopes=new Map<number,{x:number,z:number}>();
    for(const [i,set] of nb){
      const p0v=edge.get(i); if(!p0v)continue;
      const p0=toLocal(p0v);
      let sx=0,sz=0,cnt=0;
      for(const j of set){
        const pj=edge.get(j);
        if(pj&&pj.distanceToSquared(p0v)<1e-12)continue;
        let p1:{x:number;z:number;y:number};
        try{ mesh.getVertexPosition(j,tv).applyMatrix4(toRoot); p1=toLocal(tv); }catch{ continue; }
        const dy=p1.y-p0.y;
        if(dy<1.2)continue;
        sx+=(p1.x-p0.x)/dy; sz+=(p1.z-p0.z)/dy; cnt++;
      }
      if(cnt)slopes.set(i,{x:Math.max(-.75,Math.min(.75,sx/cnt)),z:Math.max(-.75,Math.min(.75,sz/cnt))});
    }
    const rimWeights=profiles.map(pr=>{
      const m=new Map<number,number>();
      for(const [v,f] of [[pr.a,1-pr.t],[pr.b,pr.t]] as const){
        for(let k=0;k<4;k++){
          const w=skinWeight.getComponent(v.i,k); if(w<=0)continue;
          const j=skinIndex.getComponent(v.i,k);
          m.set(j,(m.get(j)??0)+w*f);
        }
      }
      return m;
    });
    const shift=cuff.clone().sub(origin);
    const ox=shift.dot(lateral)/scale, oz=shift.dot(forward)/scale;
    const rp=(v:number[],i:number)=>sectionPoint(v[0],v[1],v[2],v[3],v[4],v[5]??0,v[6]??0,v[7]??0,i);
    const cols=profiles.map((pr,i)=>{
      const sa0=slopes.get(pr.a.i), sb0=slopes.get(pr.b.i);
      const sx=lerp(sa0?.x??0,sb0?.x??0,pr.t);
      const sz=lerp(sa0?.z??0,sb0?.z??0,pr.t);
      const q0=rp(ankleRing,i), q1=rp(nextRing,i);
      const y0=rise+pr.y, dy=q0.y-y0, x0=pr.x+ox, z0=pr.z+oz;
      return {
        y0,x0,z0,bx:q0.x,bz:q0.z,byOff:q0.y-ringY,
        m0x:(q0.x-x0)*.75+sx*dy*.25,m0z:(q0.z-z0)*.75+sz*dy*.25,
        m1x:(q1.x-q0.x),m1z:(q1.z-q0.z),
      };
    });
    loftRows=Math.max(8,Math.min(32,Math.ceil((topY-ringY)/4)));
    lap=rim.length<24?0:5;
    for(let row=0;row<loftRows;row++){
      const f=row/loftRows;
      for(let i=0;i<sides;i++){
        const c=cols[i];
        const dY=ringY-c.y0, tTop=lap/dY;
        const t=lerp(tTop,1,f),t2=t*t,t3=t2*t;
        const h00=2*t3-3*t2+1,h10=t3-2*t2+t,h01=-2*t3+3*t2,h11=t3-t2;
        const shrink=1-0.04*(tTop<0?Math.max(0,t/tTop):0);
        const x=(h00*c.x0+h10*c.m0x+h01*c.bx+h11*c.m1x)*shrink;
        const z=(h00*c.z0+h10*c.m0z+h01*c.bz+h11*c.m1z)*shrink;
        const yv=c.y0+dY*t+c.byOff*f;
        const p=origin.clone().addScaledVector(lateral,x*scale).addScaledVector(forward,z*scale);
        p.y+=yv*scale;
        pushAnatomy(0,0,0);
        const flex=smoothstep(yv,pivotY-22,pivotY+43)*(1-smoothstep(z,28,66));
        const shin=flex*(profiles[i]?.shin??1);
        const wb=1-smoothstep(t,0,0.5);
        const acc=new Map<number,number>();
        acc.set(joint,(1-shin)*(1-wb));
        acc.set(calf<0?joint:calf,(acc.get(calf<0?joint:calf)??0)+shin*(1-wb));
        for(const [j,w] of rimWeights[i])acc.set(j,(acc.get(j)??0)+w*wb);
        const ent=[...acc].filter(q=>q[1]>1e-5).sort((a,b)=>b[1]-a[1]).slice(0,4);
        surface.addWeighted(p,ent.map(q=>q[0]),ent.map(q=>q[1]));
      }
      if(row){
        const base=surface.count-sides;
        for(let i=0;i<sides;i++){
          const u=base+i,v=base+(i+1)%sides;
          face(u-sides,v-sides,u);face(u,v-sides,v);
        }
      }
    }
  }else{
    const top=rim.length?rise+low-clearance:neck;
    const steps=rim.length?Math.max(2,Math.ceil((top-neck)/7)):0;
    for(let i=steps;i>0;i--){
      const t=i/steps,r=t*t*(2-t),y=lerp(neck,top,t);
      section(19.4,y,-26.8,y,26.8,0,0,0,r,true);
    }
    section(19.4,neck,-26.8,neck,26.8);
    loftRows=steps+1;
  }
  for(const v of template.sections)section(v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7]);
  const last=surface.count-sides, start=surface.count;
  const sharedEnd=surface.indices.length;
  const toes=side>0?template.YaeForefootL:template.YaeForefootR;
  // The original nail UV islands split identical positions. This material
  // has no UV discontinuity, so share their area normals across the splits.
  const weld=new Map<string,number>();
  const toeIndices:number[]=[];
  for(const [vx,vy,vz] of toes.vertices){
    // Subtle natural forefoot sculpting: gently arched ball/toe pads and distinct dorsal tips.
    const sx=.95*vx, sy=.95*vy, sz=.95*vz+6;
    const key=[vx,vy,vz].join(',');
    if(!weld.has(key))weld.set(key,surface.count);
    toeIndices.push(weld.get(key)!);
    const distal=smoothstep(sz,140,164);
    const dorsal=smoothstep(sy,5.5,12.5);
    // Natural toenail plates lie along the dorsal distal surface of each toe.
    const nail=distal*dorsal*(1-smoothstep(sz,168,174));
    // Inter-toe crease AO rests in recessed valleys between neighbouring toe ridges.
    const valley=smoothstep(sz,126,144)*(1-smoothstep(sz,164,172))*(1-smoothstep(sy,3.5,10.5))*0.75;
    // Slight upward relaxation on toe tips keeps toes organic instead of block-flat.
    const tipLift=smoothstep(sz,156,170)*0.45;
    point(sx,sy+tipLift,sz,0,0,nail,valley);
  }
  for(let i=0;i<toes.faces.length;i+=3)face(toeIndices[toes.faces[i]],toeIndices[toes.faces[i+1]],toeIndices[toes.faces[i+2]]);
  const pad=point(2,.05,108,0,0,0,0.12),arch=point(4,2.8,73,0,0.85,0,0.35);
  for(let i=0;i<14;i++)face(start+i+1,start+i,pad);
  face(pad,start,arch);face(start+14,pad,arch);face(start+19,start+21,start+20);
  const landmarks=[15,16,17,18,19,21,22,23,24,0,arch-start,14],arcs=[0,3,6,9,11,13,15,16,19,23,27,32,36];
  for(let k=0;k<landmarks.length;k++){
    const a=start+landmarks[k],b=start+landmarks[(k+1)%landmarks.length];
    const mid=Math.floor((arcs[k]+arcs[k+1])/2);
    for(let i=arcs[k];i<arcs[k+1];i++)face(last+i,last+(i+1)%sides,i<mid?a:b);
    face(a,last+mid,b);
  }
  const bareEnd=surface.indices.length;
  // Stitch by polar angle. Keep every authored edge position and all four
  // joint indices and weights, including split UV vertices.
  const seam=surface.count;
  if(rim.length>=3){
    for(const {i} of rim){
      surface.copy(i,edge.get(i)!);
      pushAnatomy(0,0,0);
    }
    // Follow the nearest angular sample on each ring. Their resolutions
    // differ, so advance at edge midpoints, including across the angle wrap.
    const da=2*PI/sides,firstColumn=Math.round(rim[0].a/da);
    let i=0,j=firstColumn;
    while(i<rim.length||j<firstColumn+sides){
      const a=seam+i%rim.length,b=j%sides;
      const next=rim[i+1]?.a??rim[0].a+2*PI;
      if(j===firstColumn+sides || (i<rim.length && (rim[i].a+next)*.5<(j+.5)*da)){
        face(a,seam+(i+1)%rim.length,b);i++;
      }else{face(a,(j+1)%sides,b);j++}
    }
  }
  if(!rim.length){
    const cap=point(0,neck,0);
    for(let j=0;j<sides;j++)face(cap,(j+1)%sides,j);
  }
  // Two mutually exclusive endings share the ankle and instep. The closed
  // toe pocket bridges the valleys, with a low seam across the toe tips.
  const coverStart=surface.count, coverOffset=surface.indices.length;
  const rows=[.20,.40,.59,.75,.86,.94,.985,1];
  let previous=last;
  for(const t of rows){
    const row=surface.count;
    for(let j=0;j<sides;j++){
      const a=2*PI*j/sides, u=cos(a), v=sin(a);
      const base=new T.Vector3().fromArray(surface.rest,3*(last+j)).sub(origin).divideScalar(scale);
      const x=lerp(base.dot(lateral),2+29*u,t)+2.2*u*sin(PI*t);
      const tip=169-.010*(x+14)**2;
      const z=lerp(base.dot(forward),tip,t);
      const mid=lerp(18,10,t)-1.6*u;
      const thickness=(mid-1.2)*Math.sqrt(1-t**10);
      const y=mid+thickness*Math.sign(v)*Math.abs(v)**.68;
      point(x,lerp(base.y,y,1-(1-t)**2),z);
    }
    for(let j=0;j<sides;j++){
      const k=(j+1)%sides;
      face(previous+j,previous+k,row+j);
      face(row+j,previous+k,row+k);
    }
    previous=row;
  }
  // Join the two lips of the final course by shared indices.
  const tipRow=previous;
  const pocket=surface.indices.splice(coverOffset);
  const cover:number[]=[];
  for(let k=0;k<pocket.length;k+=3){
    const [a,b,c]=pocket.slice(k,k+3).map(i=>i>tipRow+sides/2?2*tipRow+sides-i:i);
    if(a!==b&&b!==c&&c!==a)cover.push(a,b,c);
  }
  const bare=surface.indices.splice(sharedEnd,bareEnd-sharedEnd);
  const sharedCount=surface.indices.length;
  surface.indices=[...bare,...surface.indices,...cover];
  const g=surface.geometry();
  Object.assign(g.userData,{bareCount:bare.length,sharedCount,coverCount:cover.length,coverStart});
  setToeCover(g,false);

  const chart=new T.Float32BufferAttribute(new Float32Array(surface.count*4),4);
  const src=mesh.geometry.attributes._stocking_coords;
  function course(index:number,a:number,h:number,radius:number){
    chart.setXYZW(index,side*(.031+.047*h+radius*cos(a)),h,-.013+.05*h+radius*sin(a),side);
  }
  for(let i=0;i<rim.length;i++){
    const q=rim[i];
    if(src && Math.abs(src.getW(q.i))===1)chart.setXYZW(seam+i,src.getX(q.i),src.getY(q.i),src.getZ(q.i),src.getW(q.i));
    else course(seam+i,q.a,.142+(rise-neck+q.y)*scale,.021);
  }
  for(let i=0;i<start;i++){
    const row=Math.floor(i/sides), j=i%sides, a=j*2*PI/sides;
    if(row<loftRows){
      let h=.142;
      if(profiles[j]){
        const {lowerIndex,upperIndex,t}=profiles[j];
        const upper=lerp(chart.getY(seam+lowerIndex),chart.getY(seam+upperIndex),t);
        h=lerp(heelCourses[0],upper-clearance*scale,(loftRows-row)/loftRows);
      }
      course(i,a,h,.021);
    }else course(i,a,heelCourses[row-loftRows],.021);
  }
  for(let i=start;i<seam;i++){
    const d=new T.Vector3().fromArray(surface.rest,i*3).sub(origin).divideScalar(scale);
    course(i,Math.atan2(d.y-12,d.dot(lateral)),.026*(1-smoothstep(d.dot(forward),86,169)),.023);
  }
  for(let i=coverStart;i<surface.count;i++){
    const t=rows[Math.floor((i-coverStart)/sides)];
    course(i,(i-coverStart)%sides*2*PI/sides,lerp(.026,.0001,t),.023);
  }
  g.setAttribute('_stocking_coords',chart);
  g.setAttribute('_footAnatomy',new T.Float32BufferAttribute(anatomy,3));
  g.setAttribute('_restPos',new T.Float32BufferAttribute(surface.rest,3));
  // Seam-locked vertex normals: copy the authored body mesh's normals onto every
  // stitched ankle ring vertex so shading flows continuously with zero visible rim.
  const srcNormal=mesh.geometry.attributes.normal;
  const dstNormal=g.attributes.normal as T.BufferAttribute|undefined;
  if(srcNormal&&dstNormal&&rim.length>=3){
    const tmpN=new T.Vector3();
    // The sparse forefoot fans bias area-weighted normals. Continue the
    // instep tangents across the join, as in BarefootMesh.AddFoot.
    const at=(i:number)=>new T.Vector3().fromArray(surface.positions,3*i);
    for(let j=0;j<sides;j++){
      const across=at(last+(j+1)%sides).sub(at(last+(j+sides-1)%sides));
      const along=at(last+j).sub(at(last+j-sides));
      tmpN.crossVectors(across,along).normalize().multiplyScalar(side);
      dstNormal.setXYZ(last+j,tmpN.x,tmpN.y,tmpN.z);
    }
    for(let i=0;i<25;i++){
      if(i<15||i===20)continue;
      const [x,y]=toes.vertices[i];
      const crown=lateral.clone().multiplyScalar(x/34).addScaledVector(forward,.26);
      crown.y=Math.max(.1,(y-13)/15);
      crown.transformDirection(surface.transforms.get(joint)!);
      tmpN.fromBufferAttribute(dstNormal,start+i).lerp(crown,.65).normalize();
      dstNormal.setXYZ(start+i,tmpN.x,tmpN.y,tmpN.z);
    }
    for(let k=0;k<rim.length;k++){
      tmpN.fromBufferAttribute(srcNormal,rim[k].i).normalize();
      dstNormal.setXYZ(seam+k,tmpN.x,tmpN.y,tmpN.z);
    }
    // Carry the calf shading into the transition rings.
    const ringCount=loftRows;
    for(let ring=0;ring<ringCount;ring++){
      const blend=1-smoothstep(ring,0,ringCount);
      const offset=ring*sides;
      for(let j=0;j<sides;j++){
        const {a:p0,b:p1,t:frac}=profiles[j];
        const bx=lerp(srcNormal.getX(p0.i),srcNormal.getX(p1.i),frac);
        const by=lerp(srcNormal.getY(p0.i),srcNormal.getY(p1.i),frac);
        const bz=lerp(srcNormal.getZ(p0.i),srcNormal.getZ(p1.i),frac);
        tmpN.set(
          lerp(dstNormal.getX(offset+j),bx,blend),
          lerp(dstNormal.getY(offset+j),by,blend),
          lerp(dstNormal.getZ(offset+j),bz,blend),
        ).normalize();
        dstNormal.setXYZ(offset+j,tmpN.x,tmpN.y,tmpN.z);
      }
    }
    dstNormal.needsUpdate=true;
  }
  const seamY=cuff.y;
  const seamBlend=new Float32Array(surface.count);
  for(let i=0;i<surface.count;i++){
    if(i>=seam&&i<seam+rim.length)seamBlend[i]=2;
    else{
      // restY is the authored root-local height; bind-space y drifts by mesh
      // and kept every transition ring at 0 (a hard outline lip at the cuff).
      const yPos=surface.rest[i*3+1];
      seamBlend[i]=Number.isFinite(yPos)?(yPos>seamY+1e-4?2:Math.max(0,Math.min(1,1-(seamY-yPos)/(0.036*size)))):0;
    }
  }
  g.setAttribute('_seamBlend',new T.BufferAttribute(seamBlend,1));
  g.userData.sourceMesh=mesh.uuid;
  g.userData.seamStart=seam;
  g.userData.sourceRing=rim.map(v=>v.i);
  g.userData.side=side;
  g.userData.toeStart=start;
  g.userData.seamTopY=seamY;
  return g;
}
