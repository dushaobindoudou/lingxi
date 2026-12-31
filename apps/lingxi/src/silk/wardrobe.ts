import * as THREE from 'three';
import type { HumanLookState } from '../human-toon-shader.ts';
import { tearsOf } from '../human-fabric.ts';
import { drawTear, atlasSize, cuffTop } from './tear-profile.ts';
import { resolveModelAssetUrl } from '../model-assets.ts';

// Preset order matches HosieryCollection.cs.
const patterns=['stars','plain','gradient','lace','diamond','net','thigh'];
const designs=['lace','satin','stripe','gradient','diamond','dots'];
const factor=(v?:string,min=0,max=200)=>Number.isFinite(Number(v))?THREE.MathUtils.clamp(Number(v),min,max)/100:1;

function atlas(size:number) {
  const texture=new THREE.DataTexture(new Uint8Array(8*size*size),size,2*size);
  texture.wrapS=THREE.RepeatWrapping;
  texture.generateMipmaps=size>1;
  texture.minFilter=size>1?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}
const empty=atlas(1);

// The public upstream repository ships the real fibre, floral, jacquard and
// mesh-knit atlases (three/assets/tex). Share one module-level instance per
// atlas across all Wardrobe/character instances so switching characters never
// re-downloads, re-decodes or leaks GPU textures.
function loadAtlas(file:string){
  return new THREE.TextureLoader().load(resolveModelAssetUrl('/human-models/'+file));
}
function configureAtlas(t:THREE.Texture){
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.colorSpace=THREE.NoColorSpace;
  t.anisotropy=4;
  return t;
}
let sharedAtlases:{
  fiber:THREE.Texture;
  floral:THREE.Texture;
  jacquard:THREE.Texture;
  meshknit:THREE.Texture;
}|null=null;
export function resetSharedWardrobeAtlases(){
  if(!sharedAtlases)return;
  sharedAtlases.fiber.dispose();
  sharedAtlases.floral.dispose();
  sharedAtlases.jacquard.dispose();
  sharedAtlases.meshknit.dispose();
  sharedAtlases=null;
}
function getSharedAtlases(){
  if(sharedAtlases)return sharedAtlases;
  sharedAtlases={
    fiber:configureAtlas(loadAtlas('fiber.png')),
    floral:configureAtlas(loadAtlas('floral.png')),
    jacquard:configureAtlas(loadAtlas('jacquard.png')),
    // RGBA MeshKnit (coverage R, yarn normals GB, crossing occlusion A).
    meshknit:configureAtlas(loadAtlas('mesh-knit.png')),
  };
  return sharedAtlases;
}

export class Wardrobe {
  private time=0;
  private started=-1;
  private previous='';
  private pattern=1;
  private design=0;
  private weave:''|'floral'|'jacquard'|'meshknit'='';
  private hemA=0;
  private hemB=0;
  private releaseAt=-1;
  private currentAtlas:THREE.DataTexture=empty;
  private lastAtlas:THREE.DataTexture=empty;
  private realFiber:THREE.Texture|null=null;
  private realFloral:THREE.Texture|null=null;
  private realJacquard:THREE.Texture|null=null;
  private realMeshknit:THREE.Texture|null=null;
  readonly uniforms={
    _RainDrops:{value:new THREE.Vector4(0,1,1,0)}, _RainSurface:{value:new THREE.Vector4(1,1,1,0)},
    _Hose:{value:new THREE.Vector4()}, _HoseTrim:{value:new THREE.Vector4()},
    _HoseDesign:{value:0}, _HoseTop:{value:cuffTop}, _HoseHemGrip:{value:new THREE.Vector4(0,0,0,0)},
    _FiberTile:{value:empty as THREE.Texture}, _HosePattern:{value:empty as THREE.Texture},
    _KnitDamage:{value:empty}, _KnitPrevious:{value:empty},
    _KnitBreak:{value:new THREE.Vector4(1,0,0,0)}, _KnitEnabled:{value:0},
    _KnitAnchor:{value:new THREE.Vector4()},
    _FittedHose:{value:0}, _KnitRelease:{value:0},
    _HosePressure:{value:new THREE.Vector4(.001,.7,0,0)},
    _KnitPull:{value:new THREE.Vector4(.085,0,0,0)},
    _KnitTravel:{value:new THREE.Vector3(0,0,0)}
  };
  constructor(){
    // Node unit tests construct Wardrobe without a DOM; atlases stay blank there.
    if(typeof document==='undefined')return;
    const u=this.uniforms;
    const shared=getSharedAtlases();
    this.realFiber=shared.fiber;
    this.realFloral=shared.floral;
    this.realJacquard=shared.jacquard;
    this.realMeshknit=shared.meshknit;
    u._FiberTile.value=this.realFiber;
    u._HosePattern.value=this.hosePattern();
  }
  private hosePattern():THREE.Texture{
    const kind=this.hosePatternKind();
    return kind==='net'?this.realMeshknit! : kind==='diamond'?this.realJacquard! : this.realFloral!;
  }
  private hosePatternKind():'net'|'diamond'|'lace'{
    if(this.weave==='meshknit')return 'net';
    if(this.weave==='jacquard')return 'diamond';
    if(this.weave==='floral')return 'lace';
    if(this.pattern===5)return 'net';
    if(this.pattern===4)return 'diamond';
    if(this.pattern===6 && this.design===4)return 'diamond';
    return 'lace';
  }
  /**
   * `style` carries values that the upstream wardrobe palette writes directly
   * to the material (_Hose.y density, _Hose.w roughness, _HoseTrim, weave
   * atlas) instead of deriving them from the local slider labels.
   */
  apply(looks:HumanLookState,net:THREE.Texture,top:number,density:number,gloss:number,style?:{
    pattern:number;design:number;roughness:number;trim:[number,number,number,number];weave?:''|'floral'|'jacquard'|'meshknit';
  }){
    const u=this.uniforms, rain=u._RainDrops.value;
    const speed=factor(looks.rainSpeed), bias=factor(looks.rainDensity)-1;
    rain.set(bias<0?bias:bias*.6,factor(looks.rainSize,50,150),speed,rain.w+(rain.z-speed)*this.time);
    u._RainSurface.value.set(factor(looks.rainTrail),factor(looks.rainWetness),factor(looks.rainHighlights),0);
    const design=style?style.design:Math.max(0,designs.indexOf(looks.cuffDesign??'lace'));
    const pattern=style?style.pattern:patterns.indexOf(looks.knitPattern??'plain');
    u._Hose.value.set(pattern<0?1:pattern,density,gloss,style?style.roughness:1-gloss);
    u._HoseTrim.value.fromArray(style?style.trim:(looks.hosiery==='white'?[.13,.12,.21,1]:[.42,.31,.51,1]));
    u._HoseDesign.value=design;
    u._HoseTop.value=pattern===6?cuffTop:top;
    this.pattern=pattern;
    this.design=design;
    this.weave=style?.weave??'';
    const kind=this.hosePatternKind();
    u._HosePattern.value=this.realFloral?this.hosePattern()
      :kind==='net'?net:empty;
    u._FiberTile.value=this.realFiber??empty;
    this.syncState();
    const marks=tearsOf(looks.tears);
    const key=JSON.stringify([pattern===5,...marks]);
    if(this.previous===key)return;
    const animate=marks.length>0 && this.previous===JSON.stringify([pattern===5,...marks.slice(0,-1)]);
    this.previous=key;
    u._KnitEnabled.value=marks.length?1:0;
    this.started=animate?this.time:-1;
    u._KnitBreak.value.set(animate?0:1,0,animate && marks.length>1?1:0,0);
    if(!marks.length)return;
    if(this.currentAtlas===empty){
      this.currentAtlas=atlas(atlasSize);
      this.lastAtlas=atlas(atlasSize);
    }
    [this.lastAtlas,this.currentAtlas]=[this.currentAtlas,this.lastAtlas];
    const data=this.currentAtlas.image.data as Uint8Array;
    data.fill(0);
    marks.forEach((mark,i)=>{
      const t=drawTear(data,mark,i+1,pattern===5);
      u._KnitAnchor.value.set(mark[0],mark[1],mark[2],t.leg);
      u._KnitBreak.value.y=t.height;
    });
    this.currentAtlas.needsUpdate=true;
    u._KnitDamage.value=this.currentAtlas;
    u._KnitPrevious.value=this.lastAtlas;
  }
  /** Live hem heights drive the fitted-cuff / closed-stocking flags. */
  setHemState(a:number,b:number){
    this.hemA=a; this.hemB=b;
    this.syncState();
  }
  private syncState(){
    const u=this.uniforms;
    const top=u._HoseTop.value;
    // Thigh-high (pattern 6) is an open stocking with a fitted soft cuff;
    // every other knit is a closed stocking that turns around the foot.
    u._FittedHose.value=this.pattern===6?0:1;
    const fitted=this.pattern===6 && top>0 && Math.abs(this.hemA-top)<.004 && Math.abs(this.hemB-top)<.004;
    u._HosePressure.value.z=fitted?1:0;
    u._HosePressure.value.w=0;
  }
  /** Holding a pinch raises yarn contact pressure under the fingers. */
  beginContact(strength:number){
    const u=this.uniforms, s=Math.max(0,Math.min(1,strength));
    u._HosePressure.value.x=.001+.0024*s;
    u._HosePressure.value.y=.7+.16*s;
    this.releaseAt=-1;
    u._KnitRelease.value=0;
  }
  /** Letting go releases contact around the anchor, fading back over ~0.55 s. */
  releaseContact(){
    this.releaseAt=this.time;
    this.uniforms._KnitRelease.value=1;
  }
  tick(seconds:number){
    this.time=seconds;
    if(this.started>=0)this.uniforms._KnitBreak.value.x=Math.max(0,seconds-this.started);
    if(this.releaseAt>=0){
      const t=Math.max(0,Math.min(1,(seconds-this.releaseAt)/.55));
      const u=this.uniforms;
      u._KnitRelease.value=(1-t)*(1-t);
      u._HosePressure.value.x=.001+.0024*(1-t)*(1-t);
      u._HosePressure.value.y=.7+.16*(1-t)*(1-t);
      if(t>=1)this.releaseAt=-1;
    }
  }
  dispose(){
    for(const t of [this.currentAtlas,this.lastAtlas])if(t!==empty)t.dispose();
  }
}
