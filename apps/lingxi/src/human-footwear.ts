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

// The cuff can zigzag in height and double back in polar angle. Follow the
// boundary of the retained triangles, welding only coincident UV splits.
function cuffLoop(index: THREE.BufferAttribute, candidates: Map<number, THREE.Vector3>, removed: Int32Array) {
  const ids = new Map<string, number>();
  const canonical = new Map<number, number>();
  for (const [i, point] of candidates) {
    const key = point.toArray().map(x => Math.round(x * 1e6)).join(',');
    if (!ids.has(key)) ids.set(key, i);
    canonical.set(i, ids.get(key)!);
  }
  const adjacent = new Map<number, Set<number>>();
  function toggle(a: number, b: number) {
    if (!adjacent.has(a)) adjacent.set(a, new Set());
    const neighbors = adjacent.get(a)!;
    if (!neighbors.delete(b)) neighbors.add(b);
  }
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t+1), c = index.getX(t+2);
    if (removed[a] >= 0 || removed[b] >= 0 || removed[c] >= 0) continue;
    if (!canonical.has(a) && !canonical.has(b)) continue;
    for (const [u,v] of [[a,b],[b,c],[c,a]]) {
      const i = canonical.get(u), j = canonical.get(v);
      if (i === undefined || j === undefined || i === j) continue;
      toggle(i,j);
      toggle(j,i);
    }
  }
  let longest = new Map<number, THREE.Vector3>();
  const seen = new Set<number>();
  for (const [first, neighbors] of adjacent) {
    if (seen.has(first) || neighbors.size !== 2) continue;
    const loop = new Map<number, THREE.Vector3>();
    let prev = -1, cur = first;
    while (!seen.has(cur) && adjacent.get(cur)?.size === 2) {
      seen.add(cur);
      loop.set(cur, candidates.get(cur)!);
      const [a,b] = adjacent.get(cur)!;
      const next = a === prev ? b : a;
      prev = cur;
      cur = next;
    }
    if (cur === first && loop.size > longest.size) longest = loop;
  }
  return longest;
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
  const shoeShadows = new Map<number, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>();
  const footBones = new Map<number, THREE.Bone>();
  let shoeShadowTex: THREE.DataTexture | null = null;
  function makeShoeShadowTexture(): THREE.DataTexture {
    if (shoeShadowTex) return shoeShadowTex;
    const sz = 64;
    const data = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const u = (x / (sz - 1)) * 2 - 1;
        const v = (y / (sz - 1)) * 2 - 1;
        const d = Math.hypot(u * 1.15, v * 0.72);
        const a = Math.max(0, 1 - d);
        data[(y * sz + x) * 4] = 14;
        data[(y * sz + x) * 4 + 1] = 12;
        data[(y * sz + x) * 4 + 2] = 24;
        data[(y * sz + x) * 4 + 3] = Math.round(a * a * 128);
      }
    }
    shoeShadowTex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
    shoeShadowTex.needsUpdate = true;
    return shoeShadowTex;
  }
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

    for(const side of [1,-1]){
      const candidates=cutEdges.get(side);
      const edge=candidates ? cuffLoop(idx,candidates,parent) : new Map<number,THREE.Vector3>();
      if(edge.size<3)continue;
      const center=new THREE.Box3().setFromPoints([...edge.values()]).getCenter(new THREE.Vector3());
      const nearest=(pattern:RegExp)=>{
        let result=-1,best=Infinity;
        for(let i=0;i<bones.length;i++){
          if(!pattern.test(bones[i].name))continue;
          const p=space.worldToLocal(bones[i].getWorldPosition(new THREE.Vector3()));
          const d=p.distanceToSquared(center);
          if(d<best){best=d;result=i}
        }
        return result;
      };
      const joint=nearest(/foot/i),calf=nearest(/calf|knee|lowerleg/i);
      if(joint<0)continue;
      const src={mesh,joint,calf,edge};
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
        // Standalone shoe rigs have no calf to cut or stitch.
        if(!cuts.has(side) && !shin.some(Boolean)){
          cuts.set(side,{mesh,joint:jointOf[i],calf:-1,edge:new Map()});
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
    const shoeHalfW = Math.max(0.032, (box.max.x - box.min.x) * 0.5);
    const shoeLen = Math.max(0.11, box.max.z - box.min.z);
    soleOffsets.set(side,bind.y-box.min.y);
    const ankle=space.worldToLocal(mesh.skeleton.bones[joint].getWorldPosition(_v));
    rest.set(side*(Math.max(.078,Math.abs(ankle.x))+shoeHalfW+.068),floor+bind.y-box.min.y,ankle.z-.06);
    // Soft grounded contact shadow resting cleanly beneath each removed shoe.
    const shGeo = new THREE.PlaneGeometry(shoeHalfW * 2.55, shoeLen * 1.28);
    shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: makeShoeShadowTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const shMesh = new THREE.Mesh(shGeo, shMat);
    shMesh.name = `stowed_shoe_shadow_${side > 0 ? 'pos' : 'neg'}`;
    shMesh.position.set(rest.x, floor + 0.0025, rest.z);
    shMesh.rotation.y = side * 0.14;
    shMesh.renderOrder = -1;
    shMesh.visible = false;
    space.add(shMesh);
    shoeShadows.set(side, { mesh: shMesh, mat: shMat });
  }

  if(indoor.size<2){
    for(const m of meshes){
      const fw=m.geometry.attributes._footwear;
      if(!fw)continue;
      for(let i=0;i<fw.count;i++)if(!indoor.has(fw.getX(i)))fw.setXY(i,0,0);
    }
  }

  function applyVisibility(): void {
    for (const [side, { mesh }] of indoor) {
      const p = progressBySide.get(side) ?? progress;
      mesh.visible = p > 0.035;
      const sh = shoeShadows.get(side);
      if (sh) {
        const rest = side > 0 ? uni.uShoeRestPos.value : uni.uShoeRestNeg.value;
        const offset = soleOffsets.get(side) ?? 0.04;
        sh.mesh.position.set(rest.x, rest.y - offset + 0.0025, rest.z);
        // Fade shadow in as the shoe reaches the floor, then fade completely out as the shoe vanishes.
        const fadeIn = Math.max(0, Math.min(1, (p - 0.44) / 0.20));
        const fadeOut = 1 - Math.max(0, Math.min(1, (p - 0.68) / 0.22));
        const alpha = fadeIn * fadeOut;
        sh.mesh.visible = alpha > 0.02 && p < 0.92;
        sh.mat.opacity = alpha * 0.85;
      }
    }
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
      for(const [side,offset] of soleOffsets){
        const rest = side>0?uni.uShoeRestPos:uni.uShoeRestNeg;
        rest.value.y=y+offset;
        const sh=shoeShadows.get(side);
        if(sh)sh.mesh.position.y=y+0.0025;
      }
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
      for (const { mesh, mat } of shoeShadows.values()) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
        mat.dispose();
      }
      shoeShadows.clear();
      shoeShadowTex?.dispose();
      shoeShadowTex = null;
      indoor.clear();
    },
  };
}
