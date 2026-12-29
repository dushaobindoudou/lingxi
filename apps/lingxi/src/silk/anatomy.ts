// Three.js adaptation of LcL-SilkAndShade BarefootMesh.cs (see LICENSE.txt).
// Build in the posed character frame and map each vertex back through its
// own inverse skin transform. The original exported bind poses vary by mesh.
import * as T from 'three';
import template from '../data/unity-feet.json' with {type:'json'};

export const dimensions:Record<string,number[]> = template.settings;
const {sin,cos,PI}=Math;
const {lerp,smoothstep}=T.MathUtils;
const sides=36;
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
    this.joints.push(j,k,0,0);
    this.weights.push(1-blend,blend,0,0);
    return this.count-1;
  }
  copy(i:number){
    const {position,skinIndex,skinWeight}=this.mesh.geometry.attributes;
    this.positions.push(position.getX(i),position.getY(i),position.getZ(i));
    for(let c=0;c<4;c++){
      this.joints.push(skinIndex.getComponent(i,c));
      this.weights.push(skinWeight.getComponent(i,c));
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
  const rim=[...edge].map(([i,v])=>{
    const d=v.clone().sub(cuff).divideScalar(scale);
    const x=d.dot(lateral),z=d.dot(forward);
    return {i,x,z,a:(Math.atan2(z*.75,x)+2*PI)%(2*PI)};
  }).sort((a,b)=>a.a-b.a);
  const widths=new T.Box2().setFromPoints(rim.map(v=>new T.Vector2(v.x,v.z))).getSize(new T.Vector2()).multiplyScalar(.5);
  const face=(a:number,b:number,c:number)=>surface.indices.push(a,side>0?b:c,side>0?c:b);
  function point(x:number,y:number,z:number,r=0){
    const p=origin.clone().addScaledVector(lateral,x*scale).addScaledVector(forward,z*scale);
    p.y+=y*scale;
    if(r>0)p.addScaledVector(cuff.clone().setY(floor).sub(origin),r);
    return surface.add(p,joint,calf<0?joint:calf,r);
  }
  function section(w:number,by:number,bz:number,fy:number,fz:number,shift=0,arch=0,slope=0,r=0){
    const start=surface.count;
    for(let i=0;i<sides;i++){
      const a=i*2*PI/sides,x=cos(a),s=sin(a),t=(s+1)/2;
      const z=lerp(bz,fz,t);
      let y=lerp(by,fy,t)+arch*(1-x)*(1-t)/2-slope*x*t;
      const relief=2.1*(1-smoothstep(Math.abs(y-63+6*x),0,18))*x**6;
      y+=(1-smoothstep(Math.abs(z-74),0,54))*Math.max(s,0)**2*(1-x)*2.4;
      point(shift+(w+relief)*x,y,z,r);
      if(start){
        const u=start+i,v=start+(i+1)%sides;
        face(u-sides,v-sides,u);face(u,v-sides,v);
      }
    }
  }
  // Fade the ankle weights into the calf. A rigid shoe-shaped insert would
  // detach as soon as the ankle flexes in a squat.
  if(rim.length>=3){
    const steps=Math.max(2,Math.ceil((rise-neck)/11));
    for(let i=steps;i>0;i--){
      const t=i/steps,r=t*t*(2-t),y=lerp(neck,rise-4,t),d=lerp(26.8,widths.y,r);
      section(lerp(19.4,widths.x,r),y,-d,y,d,0,0,0,r);
    }
  }
  section(19.4,neck,-26.8,neck,26.8);
  for(const v of template.sections)section(v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7]);
  const last=surface.count-sides, start=surface.count;
  const toes=side>0?template.YaeForefootL:template.YaeForefootR;
  for(const [x,y,z] of toes.vertices)point(.94*x,.94*y,.94*z+6);
  for(let i=0;i<toes.faces.length;i+=3)face(start+toes.faces[i],start+toes.faces[i+1],start+toes.faces[i+2]);
  const pad=point(2,.05,108),arch=point(4,2.5,73);
  for(let i=0;i<14;i++)face(start+i+1,start+i,pad);
  face(pad,start,arch);face(start+14,pad,arch);face(start+19,start+21,start+20);
  const landmarks=[15,16,17,18,19,21,22,23,24,0,arch-start,14],arcs=[0,3,6,9,11,13,15,16,19,23,27,32,36];
  for(let k=0;k<landmarks.length;k++){
    const a=start+landmarks[k],b=start+landmarks[(k+1)%landmarks.length];
    const mid=Math.floor((arcs[k]+arcs[k+1])/2);
    for(let i=arcs[k];i<arcs[k+1];i++)face(last+i,last+(i+1)%sides,i<mid?a:b);
    face(a,last+mid,b);
  }
  // Stitch by polar angle. Keep every authored edge position and all four
  // joint indices and weights, including split UV vertices.
  const seam=surface.count;
  if(rim.length>=3){
    for(const {i} of rim)surface.copy(i);
    let i=0,j=0;
    while(i<rim.length||j<sides){
      const a=seam+i%rim.length,b=j%sides;
      if(j===sides || (i<rim.length && (rim[i+1]?.a??rim[0].a+2*PI)<(j+1)*2*PI/sides)){
        face(a,seam+(i+1)%rim.length,b);i++;
      }else{face(a,(j+1)%sides,b);j++}
    }
  }
  const g=surface.geometry();
  g.userData.sourceMesh=mesh.uuid;
  g.userData.seamStart=seam;
  g.userData.sourceRing=rim.map(v=>v.i);
  g.userData.side=side;
  g.userData.toeStart=start;
  return g;
}
