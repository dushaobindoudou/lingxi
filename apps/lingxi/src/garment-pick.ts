import * as THREE from 'three';

// Work in the same bind-space triangles used by the GPU. A nearby cheek,
// sleeve or leg must not get dragged along merely because it is close in 3D.
const selected = new WeakMap<THREE.Group, THREE.BufferAttribute[]>();
const pieces = new WeakMap<THREE.BufferGeometry, Int32Array>();
function components(g: THREE.BufferGeometry) {
  const cached=pieces.get(g);
  if(cached)return cached;
  const ids=Int32Array.from({length:g.attributes.position.count},(_,i)=>i);
  function find(i:number){
    while(i!==ids[i]){ids[i]=ids[ids[i]];i=ids[i];}
    return i;
  }
  const idx=g.index;
  const at=(i:number)=>idx?idx.getX(i):i;
  for(let i=0;i<(idx?.count??ids.length);i+=3){
    const a=find(at(i));
    ids[find(at(i+1))]=a;
    ids[find(at(i+2))]=a;
  }
  // UV and normal seams duplicate vertices along panel boundaries.
  // Weld for selection only, preserving all authored render attributes.
  const pos=g.attributes.position;
  const seams=new Map<string,number>();
  for(let i=0;i<ids.length;i++){
    const key=pos.getX(i)+','+pos.getY(i)+','+pos.getZ(i);
    const twin=seams.get(key);
    if(twin===undefined)seams.set(key,i);
    else ids[find(i)]=find(twin);
  }
  for(let i=0;i<ids.length;i++)ids[i]=find(i);
  pieces.set(g,ids);
  return ids;
}

export function selectGarment(root:THREE.Group,mesh:THREE.Mesh,vertex:number) {
  for(const old of selected.get(root)??[]){old.array.fill(0);old.needsUpdate=true;}
  const g=mesh.geometry;
  const weight=g.attributes._grabWeight as THREE.BufferAttribute;
  if(!weight)return;
  const { _stocking_coords: chart, _footwear:shoe }=g.attributes;
  const skirt=chart?.getW(vertex)===2 || /innerskirt/i.test(mesh.name);
  const active=[weight];
  // The back face of the dress is a separate mesh. Move both layers with
  // the same kernel or the dark facing pokes through the outer fabric.
  if(skirt)root.traverseVisible(obj=>{
    const part=obj as THREE.Mesh;
    if(!part.isMesh||part.geometry===g||part.name.endsWith('_outline')||part.name.endsWith('_lifted'))return;
    const attrs=part.geometry.attributes;
    const other=attrs._grabWeight as THREE.BufferAttribute;
    if(!other)return;
    if(/innerskirt/i.test(part.name))other.array.fill(other.normalized?255:1);
    else if(attrs._stocking_coords && part.name!=='indoor-foot'){
      for(let i=0;i<other.count;i++)other.setX(i,attrs._stocking_coords.getW(i)===2?1:0);
    }else return;
    other.needsUpdate=true;
    active.push(other);
  });
  const ids=components(g);
  // Tight sleeves share the arm surface in the GLBs. Keep that surface
  // attached to the original skeleton. Only the loose cloth bones should
  // travel the full drag distance, with a smooth transition at the seam.
  const {skinIndex,skinWeight}=g.attributes;
  const mobility=(mesh as THREE.SkinnedMesh).skeleton?.bones.map(({name})=>{
    if(/hand|finger|thumb|index|pinky|clavicle|shoulder/i.test(name))return 0;
    if(/upperarm|forearm|elbow|^arm[lr]$|armlets/i.test(name))return .10;
    return 1;
  });
  for(let i=0;i<weight.count;i++){
    // The skirt's panels and trim use disconnected UV islands.
    const sameSkirt=skirt && (!chart || chart.getW(i)===2);
    if(!sameSkirt && ids[i]!==ids[vertex])continue;
    if(shoe?.getY(i)>.5 || Math.abs(chart?.getW(i))===1)continue;
    let gain=1;
    if(mobility && skinIndex){
      gain=mobility[skinIndex.getX(i)]??1;
      if(skinWeight){
        gain=0;
        for(let j=0;j<skinWeight.itemSize;j++){
          const w=skinWeight.getComponent(i,j);
          if(w>0)gain+=w*(mobility[skinIndex.getComponent(i,j)]??1);
        }
      }
    }
    weight.setX(i,Math.min(1,gain));
  }
  weight.needsUpdate=true;
  selected.set(root,active);
}

// At rest the footwear shader draws rigid bind-space triangles beside the
// ankles. Cache only their indices and inverse-transform the ray per side.
const soles=new WeakMap<THREE.BufferGeometry,number[][]>();
export function shoeAt(ray:THREE.Ray,mesh:THREE.Mesh) {
  const geo=mesh.geometry, idx=geo.index;
  const {position,_footwear:fw}=geo.attributes;
  if(!fw||!idx||mesh.name==='indoor-foot')return;
  const mat=Array.isArray(mesh.material)?mesh.material[0]:mesh.material;
  const u=(mat as THREE.ShaderMaterial).uniforms;
  if(!(u?.uShoeProgress?.value>=.99)||u.uShoeTravel?.value>0)return;
  // Once shoes dissolve out completely (progress >= 0.94), invisible shoes no longer intercept clicks.
  const hiddenPos = (u.uShoeProgressPos?.value ?? u.uShoeProgress?.value ?? 0) >= 0.94;
  const hiddenNeg = (u.uShoeProgressNeg?.value ?? u.uShoeProgress?.value ?? 0) >= 0.94;
  if (hiddenPos && hiddenNeg) return;
  let tris=soles.get(geo);
  if(!tris){
    tris=[[],[]];
    for(let i=0;i<idx.count;i+=3){
      const a=idx.getX(i),b=idx.getX(i+1),c=idx.getX(i+2);
      if(fw.getY(a)>.5&&fw.getY(b)>.5&&fw.getY(c)>.5)
        tris[fw.getX(a)>0?0:1].push(a,b,c);
    }
    soles.set(geo,tris);
  }
  const a=new THREE.Vector3(),b=a.clone(),c=a.clone(),p=a.clone();
  let nearest:THREE.Vector3|undefined;
  for(const side of [1,-1]){
    const list=tris[side>0?0:1];
    if(!list.length)continue;
    const bind=side>0?u.uShoeBindPos.value:u.uShoeBindNeg.value;
    const rest=side>0?u.uShoeRestPos.value:u.uShoeRestNeg.value;
    const matrix=new THREE.Matrix4().makeTranslation(rest.x,rest.y,rest.z)
      .multiply(new THREE.Matrix4().makeRotationY(side*.08))
      .multiply(new THREE.Matrix4().makeTranslation(-bind.x,-bind.y,-bind.z))
      .premultiply(mesh.matrixWorld);
    const local=ray.clone().applyMatrix4(matrix.clone().invert());
    for(let i=0;i<list.length;i+=3){
      if(local.intersectTriangle(a.fromBufferAttribute(position,list[i]),b.fromBufferAttribute(position,list[i+1]),
        c.fromBufferAttribute(position,list[i+2]),false,p)){
        p.applyMatrix4(matrix);
        if(!nearest||ray.origin.distanceToSquared(p)<ray.origin.distanceToSquared(nearest))nearest=p.clone();
      }
    }
  }
  return nearest;
}
