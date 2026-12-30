import {unzlibSync} from 'three/examples/jsm/libs/fflate.module.js';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

// These WebPs store emission in ALPH. WebKit premultiplies before upload,
// destroying even opaque skin colors where emission is zero. Decode the
// original VP8 stream separately, without resampling or re-encoding it.
export function opaqueWebP(buffer: ArrayBuffer): Blob | null {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57454250) return null;
  let alpha = false;
  for (let i = 12; i + 8 <= buffer.byteLength;) {
    const tag = view.getUint32(i);
    const size = view.getUint32(i + 4, true);
    const end = i + 8 + size + (size & 1);
    if (end > buffer.byteLength) return null;
    if (tag === 0x414c5048) alpha = true; // ALPH
    if (alpha && tag === 0x56503820) { // VP8
      const header = buffer.slice(0, 12);
      new DataView(header).setUint32(4, 4 + end - i, true);
      return new Blob([header, buffer.slice(i, end)], { type: 'image/webp' });
    }
    i = end;
  }
  return null;
}

// Unity packs emission into alpha, including zero for much of the face.
// Read the RGBA8 atlas before a browser can premultiply away skin colour.
export function unityPng(buffer:ArrayBuffer){
  const bytes=new Uint8Array(buffer), v=new DataView(buffer);
  if(bytes.length<45||v.getUint32(0)!==0x89504e47||v.getUint32(4)!==0x0d0a1a0a||
    v.getUint32(8)!==13||v.getUint32(12)!==0x49484452||v.getUint32(24)!==0x08060000||v.getUint8(28)!==0)return null;
  const width=v.getUint32(16),height=v.getUint32(20);
  if(!width||!height||width>4096||height>4096)return null;
  const stride=width*4, compressed=new Uint8Array(bytes.length);
  let size=0,done=false;
  for(let i=8;i+12<=bytes.length;){
    const n=v.getUint32(i),type=v.getUint32(i+4);
    if(i+12+n>bytes.length)return null;
    if(type===0x49444154){compressed.set(bytes.subarray(i+8,i+8+n),size);size+=n}
    if(type===0x49454e44){done=true;break}
    i+=n+12;
  }
  if(!done||!size)return null;
  const count=(stride+1)*height;
  let rows:Uint8Array;
  try{rows=unzlibSync(compressed.subarray(0,size),{out:new Uint8Array(count+1)})}
  catch{return null}
  if(rows.length!==count)return null;
  const pixels=new Uint8Array(stride*height);
  for(let y=0,i=0,k=0;y<height;y++){
    const filter=rows[i++];
    if(filter>4)return null;
    for(let x=0;x<stride;x++,k++){
      const a=x>=4?pixels[k-4]:0,b=y?pixels[k-stride]:0,c=y&&x>=4?pixels[k-stride-4]:0;
      let predict=0;
      if(filter===1)predict=a;
      if(filter===2)predict=b;
      if(filter===3)predict=(a+b)>>>1;
      if(filter===4){
        const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c);
        predict=da<=db&&da<=dc?a:db<=dc?b:c;
      }
      pixels[k]=rows[i++]+predict;
    }
  }
  return {pixels,width,height};
}

function atlas(pixels:Uint8Array<ArrayBuffer>,width:number,height:number,original:THREE.Texture){
  const tex=new THREE.DataTexture(pixels,width,height);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.wrapS=original.wrapS;
  tex.wrapT=original.wrapT;
  tex.generateMipmaps=original.generateMipmaps;
  tex.minFilter=original.minFilter;
  tex.magFilter=original.magFilter;
  tex.needsUpdate=true;
  return tex;
}

export async function decodeAlbedo(gltf: GLTF, index: number, original: THREE.Texture) {
  const json = gltf.parser.json;
  const image = json.images?.[json.textures?.[index]?.source];
  if (image?.bufferView == null) return original;
  if(image.mimeType==='image/png'){
    const rgba=unityPng(await gltf.parser.getDependency('bufferView',image.bufferView));
    return rgba?atlas(rgba.pixels,rgba.width,rgba.height,original):original;
  }
  if (image.mimeType !== 'image/webp') return original;
  const blob = opaqueWebP(await gltf.parser.getDependency('bufferView', image.bufferView));
  if (!blob) return original;
  const rgb = await createImageBitmap(blob);
  try {
    const {width, height} = rgb;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) return original;
    ctx.drawImage(original.image as CanvasImageSource, 0, 0);
    const mask = ctx.getImageData(0, 0, width, height).data;
    ctx.drawImage(rgb, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = mask[i];
    return atlas(new Uint8Array(pixels.buffer),width,height,original);
  } finally {
    rgb.close();
  }
}
