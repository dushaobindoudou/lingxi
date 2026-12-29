import * as THREE from 'three';

import { bareFoot, dimensions, type Cut } from './silk/anatomy.ts';

export interface ShoeUniforms {
  /** 0 = shoes on, 1 = shoes fully slipped off and resting beside the feet. */
  uShoeProgress: { value: number };
  /** Per-side progress (+x / -x), so the two shoes can come off one after the other. */
  uShoeProgressPos: { value: number };
  uShoeProgressNeg: { value: number };
  /** Posed foot pivot in character-root local space for side sign +1 / -1. */
  uShoePivotPos: { value: THREE.Vector3 };
  uShoePivotNeg: { value: THREE.Vector3 };
  /** Bind-space shoe centroid per side, used for the rigid stowed transform. */
  uShoeBindPos: { value: THREE.Vector3 };
  uShoeBindNeg: { value: THREE.Vector3 };
  /** Root-local resting position for the removed shoe beside each foot. */
  uShoeRestPos: { value: THREE.Vector3 };
  uShoeRestNeg: { value: THREE.Vector3 };
  /** Root-local slip direction (toe-ward and slightly down) while peeling off. */
  uShoeSlidePos: { value: THREE.Vector3 };
  uShoeSlideNeg: { value: THREE.Vector3 };
}

export interface FootwearRig {
  /**
   * Animated shoe taking-off / putting-on progress (0 = worn, 1 = removed).
   * Drives the shared vertex-shader uniform and reveals the bare indoor feet.
   */
  setProgress(pos: number, neg?: number): void;
  setFloor(y:number):void;
  /** Tint the indoor (bare / stocking-clad) feet for side sign +1 and -1. */
  setFootTint(pos: THREE.Color, neg: THREE.Color): void;
  /** Refresh posed foot pivots from the live skeleton (call once per frame while animating). */
  update(): void;
  dispose(): void;
}

const _v = new THREE.Vector3();

let footMatcap: THREE.DataTexture | null = null;
/** Soft warm wrap-lighting matcap so bare/stocking-clad feet read as skin, not gray clay. */
function footMatcapTexture(): THREE.DataTexture {
  if (footMatcap) return footMatcap;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2 - 1;
      const v = (y / (size - 1)) * 2 - 1;
      const r = Math.min(1.4, Math.hypot(u, v));
      const key = Math.max(0, 1 - Math.hypot(u + 0.32, v + 0.38) * 0.82);
      const rim = Math.max(0, Math.min(1, (r - 0.55) * 1.6));
      const shade = Math.max(0.52, Math.min(1.12, 0.64 + key * 0.46 - rim * 0.16 + v * -0.05));
      const p = (y * size + x) * 4;
      data[p] = Math.min(255, Math.round(shade * 245));
      data[p + 1] = Math.min(255, Math.round(shade * 236));
      data[p + 2] = Math.min(255, Math.round(shade * 230));
      data[p + 3] = 255;
    }
  }
  footMatcap = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  footMatcap.colorSpace = THREE.SRGBColorSpace;
  footMatcap.needsUpdate = true;
  return footMatcap;
}

export function prepareFootwear(
  meshes: THREE.Mesh[],
  id: string,
  uniforms?: ShoeUniforms,
  root?: THREE.Object3D,
): FootwearRig {
  const [cut,floor,size,turn]=dimensions[id]??[.18,.04,1,6];
  const space=root??meshes[0]?.parent??new THREE.Group();
  space.updateMatrixWorld(true);
  const uni: ShoeUniforms = uniforms ?? {
    uShoeProgress: { value: 0 },
    uShoeProgressPos: { value: 0 },
    uShoeProgressNeg: { value: 0 },
    uShoePivotPos: { value: new THREE.Vector3() },
    uShoePivotNeg: { value: new THREE.Vector3() },
    uShoeBindPos: { value: new THREE.Vector3() },
    uShoeBindNeg: { value: new THREE.Vector3() },
    uShoeRestPos: { value: new THREE.Vector3() },
    uShoeRestNeg: { value: new THREE.Vector3() },
    uShoeSlidePos: { value: new THREE.Vector3(0, -0.012, 0.055) },
    uShoeSlideNeg: { value: new THREE.Vector3(0, -0.012, 0.055) },
  };
  // Register any caller-provided uniforms that predate the slide vectors.
  if (!uni.uShoeSlidePos) uni.uShoeSlidePos = { value: new THREE.Vector3(0, -0.012, 0.055) };
  if (!uni.uShoeSlideNeg) uni.uShoeSlideNeg = { value: new THREE.Vector3(0, -0.012, 0.055) };
  if (!uni.uShoeProgressPos) uni.uShoeProgressPos = { value: 0 };
  if (!uni.uShoeProgressNeg) uni.uShoeProgressNeg = { value: 0 };

  const indoor = new Map<number, { mesh: THREE.SkinnedMesh; mat: THREE.MeshMatcapMaterial }>();
  const footBones = new Map<number, THREE.Bone>();
  // A separate shell leaves foot-weighted instep islands in the body.
  // The monolithic Unity export has its actual shoes in those same slots.
  const separateShell=meshes.some(m=>/^body_shoe$/i.test(m.name));
  const cuts=new Map<number,Cut>();
  const bounds=new Map<number,THREE.Box3>();
  const soleOffsets=new Map<number,number>();
  const progressBySide = new Map<number, number>();
  let progress=0;
  // Two masks share the authored triangle order. Positive vertices belong
  // to detached shoes. Negative vertices are the ankle/leg segment replaced
  // by the continuously skinned surface when that particular shoe comes off.
  for(const candidate of meshes){
    const mesh=candidate as THREE.SkinnedMesh;
    const geo=mesh.geometry,idx=geo.index;
    if(!mesh.isSkinnedMesh||!idx)continue;
    const {position,skinIndex,skinWeight}=geo.attributes;
    const bones=mesh.skeleton.bones;
    if(!skinIndex||!skinWeight||!bones.some(b=>/foot|toe/i.test(b.name)))continue;
    const foot=bones.map(b=>/foot|toe/i.test(b.name));
    const shin=bones.map(b=>/calf|knee|lowerleg/i.test(b.name));
    const toRoot=space.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const fw=new THREE.BufferAttribute(new Float32Array(position.count*2),2);
    geo.setAttribute('_footwear',fw);
    const pts=new Map<number,THREE.Vector3>();
    const parent=new Int32Array(position.count).fill(-1);
    const jointOf=new Int32Array(position.count);
    const sampled=new Uint8Array(position.count);
    const points=new Map<number,number[]>();
    const cutEdges=new Map<number,Map<number,THREE.Vector3>>();
    const find=(i:number):number=>{
      while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
      return i;
    };
    const sample=(i:number)=>{
      if(sampled[i])return;
      sampled[i]=1;
      let best=0;
      for(let k=1;k<4;k++)if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,best))best=k;
      const j=jointOf[i]=skinIndex.getComponent(i,best);
      if(!foot[j]&&!shin[j])return;
      const p=mesh.getVertexPosition(i,new THREE.Vector3()).applyMatrix4(toRoot);
      pts.set(i,p);
      if(p.y<cut)parent[i]=i;
    };
    for(let t=0;t<idx.count;t+=3){
      const a=idx.getX(t),b=idx.getX(t+1),c=idx.getX(t+2);
      sample(a);sample(b);sample(c);
      if(parent[a]>=0&&parent[b]>=0&&parent[c]>=0){
        parent[find(a)]=find(b);parent[find(c)]=find(b);
      }else if(parent[a]>=0||parent[b]>=0||parent[c]>=0){
        for(const v of [a,b,c]){
          const p=pts.get(v);
          if(!p||p.y<cut||p.y>cut+.14)continue;
          const side=position.getX(v)>0?1:-1;
          if(!cutEdges.has(side))cutEdges.set(side,new Map());
          cutEdges.get(side)!.set(v,p);
        }
      }
    }
    for(const [i] of pts){
      if(parent[i]<0)continue;
      const id=find(i);
      if(!points.has(id))points.set(id,[]);
      points.get(id)!.push(i);
    }
    const sources=new Map<number,Cut>();
    for(const side of [1,-1]){
      const edge=cutEdges.get(side)??new Map<number,THREE.Vector3>();
      const nearest=(pattern:RegExp)=>{
        let result=-1,best=Infinity;
        for(let i=0;i<bones.length;i++){
          if(!pattern.test(bones[i].name))continue;
          const p=space.worldToLocal(bones[i].getWorldPosition(new THREE.Vector3()));
          const d=Math.abs(p.x-side*.09);
          if(d<best){best=d;result=i}
        }
        return result;
      };
      const joint=nearest(/foot/i),calf=nearest(/calf|knee|lowerleg/i);
      if(joint<0)continue;
      const src={mesh,joint,calf,edge};
      sources.set(side,src);
      if(edge.size>(cuts.get(side)?.edge.size??0))cuts.set(side,src);
    }
    for(const group of points.values()){
      const side=position.getX(group[0])>0?1:-1;
      const shoe=!(separateShell&&mesh.name==='body') &&
        group.reduce((n,i)=>n+Number(foot[jointOf[i]]),0)>=group.length*.55;
      for(const i of group){
        fw.setXY(i,side,shoe?1:-1);
        if(!shoe)continue;
        if(!bounds.has(side))bounds.set(side,new THREE.Box3());
        bounds.get(side)!.expandByPoint(_v.fromBufferAttribute(position,i));
        if(!cuts.has(side)&&sources.has(side)){
          const src=sources.get(side)!;
          cuts.set(side,{...src,joint:foot[jointOf[i]]&&!/toe/i.test(bones[jointOf[i]].name)?jointOf[i]:src.joint});
        }
      }
    }
  }
  // Never cut away a limb unless its replacement was constructed. A rig
  // with no detachable shell must keep the source surface intact.
  for(const side of [1,-1]){
    const source=cuts.get(side),box=bounds.get(side);
    if(!source||!box)continue;
    const {mesh,joint}=source;
    if(!mesh.parent)continue;
    const bind=side>0?uni.uShoeBindPos.value:uni.uShoeBindNeg.value;
    box.getCenter(bind);
    const slide=side>0?uni.uShoeSlidePos.value:uni.uShoeSlideNeg.value;
    // Clear the instep before moving sideways. Use the profile's forward
    // axis and size for both the indoor surface and the slipper path.
    const yaw=side*turn*Math.PI/180;
    slide.set(.16*Math.sin(yaw),-.074,.16*Math.cos(yaw)).multiplyScalar(size);
    const material=new THREE.MeshMatcapMaterial({side:THREE.DoubleSide,matcap:footMatcapTexture()});
    const foot=new THREE.SkinnedMesh(bareFoot(space,source,side,floor,size,turn),material);
    foot.name='indoor-foot';
    foot.position.copy(mesh.position);
    foot.quaternion.copy(mesh.quaternion);
    foot.scale.copy(mesh.scale);
    foot.bind(mesh.skeleton,mesh.bindMatrix);
    foot.frustumCulled=false;
    foot.visible=false;
    foot.renderOrder=-.5;
    mesh.parent.add(foot);
    indoor.set(side,{mesh:foot,mat:material});
    footBones.set(side,mesh.skeleton.bones[joint]);
    const rest=side>0?uni.uShoeRestPos.value:uni.uShoeRestNeg.value;
    soleOffsets.set(side,bind.y-box.min.y);
    const ankle=space.worldToLocal(mesh.skeleton.bones[joint].getWorldPosition(_v));
    rest.set(side*(Math.max(.072,Math.abs(ankle.x))+.105),floor+bind.y-box.min.y,ankle.z-.08);
  }

  if(indoor.size<2){
    for(const m of meshes){
      const fw=m.geometry.attributes._footwear;
      if(!fw)continue;
      for(let i=0;i<fw.count;i++)if(!indoor.has(fw.getX(i)))fw.setXY(i,0,0);
    }
  }

  function applyVisibility(): void {
    for (const [side, { mesh }] of indoor) mesh.visible = (progressBySide.get(side) ?? progress) > 0.035;
  }

  function refreshPivots(): void {
    if (progress <= 0.0005) return;
    for (const [side, bone] of footBones) {
      if ((progressBySide.get(side) ?? progress) <= 0.0005) continue;
      bone.updateWorldMatrix(true, false);
      _v.setFromMatrixPosition(bone.matrixWorld);
      if (root) root.worldToLocal(_v);
      (side > 0 ? uni.uShoePivotPos.value : uni.uShoePivotNeg.value).copy(_v);
    }
  }

  return {
    setFloor(y:number){
      if(progress<=0||!Number.isFinite(y))return;
      for(const [side,offset] of soleOffsets)
        (side>0?uni.uShoeRestPos:uni.uShoeRestNeg).value.y=y+offset;
    },
    setProgress(pos: number, neg = pos) {
      const pPos = Math.max(0, Math.min(1, pos));
      const pNeg = Math.max(0, Math.min(1, neg));
      progressBySide.set(1, pPos);
      progressBySide.set(-1, pNeg);
      progress = Math.max(pPos, pNeg);
      uni.uShoeProgressPos.value = pPos;
      uni.uShoeProgressNeg.value = pNeg;
      uni.uShoeProgress.value = progress;
      if (progress > 0.0005) refreshPivots();
      applyVisibility();
    },
    setFootTint(pos: THREE.Color, neg: THREE.Color) {
      indoor.get(1)?.mat.color.copy(pos);
      indoor.get(-1)?.mat.color.copy(neg);
    },
    update: refreshPivots,
    dispose() {
      for (const { mesh, mat } of indoor.values()) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
        mat.dispose();
      }
      indoor.clear();
    },
  };
}
