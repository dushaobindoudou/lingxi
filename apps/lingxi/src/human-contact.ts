import * as THREE from 'three';

// One contact provider for preview and desktop. Build from indexed geometry
// only. A detached shoe can never take over as the support foot.
type Sample={mesh:THREE.SkinnedMesh;index:number;side:number;indoor:boolean};
export class GroundContact {
  private samples:Sample[]=[];
  private root:THREE.Group;
  private feet:(THREE.Mesh|undefined)[]=[];
  private soles=[new THREE.Vector3(),new THREE.Vector3()];
  private p=new THREE.Vector3();
  readonly footL=new THREE.Vector3();
  readonly footR=new THREE.Vector3();
  floorY=0;

  constructor(root:THREE.Group){
    this.root=root;
    root.traverse(obj=>{
      const mesh=obj as THREE.SkinnedMesh;
      if(!mesh.isSkinnedMesh||/_(outline|lifted|knitmask)$/.test(mesh.name))return;
      const {position,skinIndex}=mesh.geometry.attributes;
      if(!position||!skinIndex)return;
      const bones=mesh.skeleton.bones.map(b=>/foot|toe/i.test(b.name));
      if(!bones.some(Boolean))return;
      const indoor=mesh.name==='indoor-foot';
      const groups:Sample[][]=[[],[]];
      const idx=mesh.geometry.index;
      const seen=new Uint8Array(position.count);
      for(let i=0;i<(idx?.count??position.count);i++){
        const index=idx?idx.getX(i):i;
        if(seen[index]||!bones[skinIndex.getX(index)])continue;
        seen[index]=1;
        const side=(mesh.geometry.userData.side??position.getX(index))<0?0:1;
        if(indoor)this.feet[side]=mesh;
        groups[side].push({mesh,index,side,indoor});
      }
      for(const g of groups){
        // Preserve support extrema from heel through toe at arbitrary roll.
        const axes=[position.getX.bind(position),position.getZ.bind(position)];
        const selected=new Set<Sample>();
        for(const axis of axes){
          g.sort((a,b)=>axis(a.index)-axis(b.index));
          const stride=Math.max(1,Math.ceil(g.length/24));
          for(let i=0;i<g.length;i+=stride){
            let best=g[i];
            for(let k=i+1;k<Math.min(g.length,i+stride);k++)
              if(position.getY(g[k].index)<position.getY(best.index))best=g[k];
            selected.add(best);
          }
        }
        this.samples.push(...selected);
      }
    });
  }

  private place(pivot:THREE.Group,ground:number){
    pivot.position.y=0;
    pivot.updateMatrixWorld(true);
    for(const v of this.soles)v.set(0,Infinity,0);
    for(const {mesh,index,side,indoor} of this.samples){
      if(!mesh.visible||indoor!==Boolean(this.feet[side]?.visible))continue;
      mesh.getVertexPosition(index,this.p).applyMatrix4(mesh.matrixWorld);
      if(this.p.y<this.soles[side].y)this.soles[side].copy(this.p);
    }
    const y=Math.min(this.soles[0].y,this.soles[1].y);
    if(!Number.isFinite(y))return false;
    pivot.position.y=ground-y;
    for(const p of this.soles)p.y+=pivot.position.y;
    pivot.updateMatrixWorld(true);
    return true;
  }

  alignAndMeasure(pivot:THREE.Group,root:THREE.Group,lift:number){
    if(!this.place(pivot,lift))return {liftL:0,liftR:0};
    root.worldToLocal(this.footL.copy(this.soles[0]));
    root.worldToLocal(this.footR.copy(this.soles[1]));
    this.floorY=root.worldToLocal(this.p.set(0,0,0)).y;
    return {liftL:Math.max(0,this.soles[0].y),liftR:Math.max(0,this.soles[1].y)};
  }

  align(pivot:THREE.Group,camera:THREE.Camera,shadows:HTMLElement[],_off:boolean,full:boolean,floor:number){
    if(!this.place(pivot,floor))return;
    this.floorY=this.root.worldToLocal(this.p.set(0,floor,0)).y;
    camera.updateMatrixWorld();
    this.soles.forEach((v,i)=>{
      const shadow=shadows[1-i];
      const lift=v.y-floor;
      shadow.hidden=!full||lift>.065;
      if(shadow.hidden)return;
      v.y=floor;
      v.project(camera);
      shadow.style.left=(v.x+1)*50+'%';
      shadow.style.top=(1-v.y)*50+'%';
      shadow.style.opacity=String(Math.max(0,1-lift*14));
    });
  }
}

export type LookTarget = 'shoes' | 'hosiery' | 'palette' | 'hair' | 'greet';

export function pickLook(root: THREE.Group, camera: THREE.Camera, x:number, y:number): LookTarget | undefined {
  const ray=new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(x,y),camera);
  const meshes: THREE.Mesh[]=[];
  root.traverseVisible(obj=>{
    const m=obj as THREE.Mesh;
    if(m.isMesh && !m.name.endsWith('_outline') && m.name!=='contact_shadow_disc') meshes.push(m);
  });
  const hit=ray.intersectObjects(meshes,false)[0];
  if(!hit?.face) return;
  const m=hit.object as THREE.SkinnedMesh;
  if(m.name==='indoor-foot') return 'shoes';
  const i=hit.face.a;
  const bone=m.skeleton?.bones[m.geometry.attributes.skinIndex?.getX(i)]?.name ?? '';
  if(/foot|toe|legbag/i.test(bone)) return 'shoes';
  if(/calf|knee|thigh|upleg|lowerleg/i.test(bone)) return 'hosiery';
  if(/hair/i.test(bone)) return 'hair';
  if(/head|neck|eye|face/i.test(bone)) return 'greet';
  return 'palette';
}
