// Offline dance compiler. Preview JSON on stdout, or explicitly add it to
// the project's dance library. No source media is included in the app.
import { readFileSync,writeFileSync,renameSync } from 'node:fs';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { Vector3 } from 'three';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';

const RAD=180/Math.PI;
const limit=(v,r)=>Math.max(-r,Math.min(r,v));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const v=p=>new Vector3().fromArray(p);
const middle=(a,b)=>a.clone().lerp(b,.5);
const up=new Vector3(0,1,0);
const names={head:['head']};
for(const [s,prefix] of [['L','left'],['R','right']]){
  for(const [part,terms] of Object.entries({
    shoulder:['arm','upperarm'],elbow:['forearm','lowerarm','elbow'],wrist:['hand','wrist'],
    hip:['upleg','upperleg','thigh','hip'],knee:['leg','lowerleg','calf','knee'],ankle:['foot','ankle']
  }))names[part+s]=terms.flatMap(t=>[prefix+t,s.toLowerCase()+t,t+s.toLowerCase()]);
}

export function readBvh(text,fps){
  const {skeleton,clip}=new BVHLoader().parse(text);
  const bones=skeleton.bones,root=bones[0];
  const norm=s=>s.toLowerCase().replace(/^(mixamorig:|bip001)/,'').replace(/[^a-z]/g,'');
  const mapped={};
  for(const [key,aliases] of Object.entries(names)){
    const b=bones.find(b=>aliases.includes(norm(b.name)));
    if(!b)throw Error('Missing BVH joint '+key+' among '+bones.map(o=>o.name).join(', '));
    mapped[key]=b;
  }
  const tracks=clip.tracks.map(track=>{
    const n=track.name.lastIndexOf('.'),bone=bones.find(b=>b.name===track.name.slice(0,n));
    return {target:bone[track.name.slice(n+1)],curve:track.createInterpolant()};
  });
  const frames=[];
  for(let i=0;i<=Math.ceil(clip.duration*fps);i++){
    const t=Math.min(i/fps,clip.duration);
    if(i && t-frames[i-1].t<1e-4)break;
    for(const {target,curve} of tracks)target.fromArray(curve.evaluate(t));
    root.updateMatrixWorld(true);
    frames.push({t,joints:Object.fromEntries(Object.entries(mapped).map(([k,b])=>[k,b.getWorldPosition(new Vector3()).toArray()]))});
  }
  return frames;
}

// Estimate joint angles in a pelvis-relative frame. This removes source
// proportions and root drift. Capture in a Y-up space, L to camera right.
export function retarget(frames,{id,label,bpm,video=false}){
  if(!/^dance-[a-z0-9-]+$/.test(id)||id==='dance-charleston'||!label||!(bpm>=25&&bpm<=300))
    throw Error('Expected a new dance-... id, label and BPM between 25 and 300');
  if(frames.length<3)throw Error('At least three full poses are needed');
  const keys=[[0,{}]];
  let prevAngle,turn=0;
  for(const [index,frame] of frames.entries()){
    if(!Number.isFinite(frame.t)||index&&(frame.t<=frames[index-1].t||frame.t-frames[index-1].t>.4))
      throw Error('Non-monotone time or missing poses at frame '+index);
    const p={};
    for(const k of Object.keys(names)){
      const a=frame.joints[k];
      if(a?.length!==3||!a.every(Number.isFinite))throw Error('Invalid '+k+' at '+index);
      p[k]=v(a);
    }
    const hip=middle(p.hipL,p.hipR),neck=middle(p.shoulderL,p.shoulderR);
    const across=p.hipL.clone().sub(p.hipR).setY(0);
    if(across.lengthSq()<1e-9)throw Error('Collapsed hip axis at '+index);
    across.normalize();
    const forward=across.clone().cross(up);
    const yaw=Math.atan2(-across.z,across.x);
    if(prevAngle!=null)turn+=wrap(yaw-prevAngle);
    prevAngle=yaw;
    const local=(a,b)=>{
      const d=b.clone().sub(a);
      if(d.lengthSq()<1e-10)throw Error('Zero-length bone at '+index);
      d.normalize();
      return new Vector3(d.dot(across),d.y,d.dot(forward));
    };
    const torso=local(hip,neck),head=local(neck,p.head),shoulders=local(p.shoulderR,p.shoulderL);
    const pose={
      turn:turn*RAD,lean:limit(Math.atan2(torso.z,torso.y)*RAD,55),
      roll:limit(-Math.asin(torso.x)*RAD,38),twist:limit(-Math.atan2(shoulders.z,shoulders.x)*RAD,68),
      tilt:limit(-Math.asin(head.x)*RAD,30),sway:limit(-torso.x*.12,.06),
    };
    for(const s of ['L','R']){
      const sign=s==='L'?1:-1;
      const arm=local(p['shoulder'+s],p['elbow'+s]),fore=local(p['elbow'+s],p['wrist'+s]);
      const leg=local(p['hip'+s],p['knee'+s]),shin=local(p['knee'+s],p['ankle'+s]);
      const bend=arm.angleTo(fore)*RAD, knee=Math.min(133,leg.angleTo(shin)*RAD);
      const lateral=sign*arm.x;
      // Separate arm elevation from forward reach, including overhead poses.
      const lifted=arm.y>0 && Math.abs(arm.z)<.45;
      pose['open'+s]=limit((lifted?Math.PI-Math.asin(lateral):Math.asin(lateral))*RAD-11,151);
      pose['reach'+s]=limit(-Math.atan2(arm.z,lifted?arm.y:-arm.y)*RAD+pose.lean,145);
      const curl=limit(-sign*(arm.x*fore.y-arm.y*fore.x),1);
      pose['wave'+s]=-curl*bend;
      pose['elbow'+s]=-Math.min(135,bend*Math.sqrt(1-curl*curl));
      pose['side'+s]=limit(Math.asin(leg.x)*RAD*sign,65);
      pose['hip'+s]=limit(-Math.atan2(leg.z,-leg.y)*RAD,110);
      pose['knee'+s]=knee;
      pose['ankle'+s]=limit(-knee-pose['hip'+s],55);
    }
    const beat=.75+(frame.t-frames[0].t)*bpm/60;
    keys.push([beat,pose]);
  }
  if(video){
    // Monocular depth can flip for one frame. Use a centered median on
    // unwrapped headings, keeping sustained rotations and the source timing.
    const samples=keys.slice(1);
    const radius=Math.max(1,Math.round(.16*(frames.length-1)/(frames.at(-1).t-frames[0].t)));
    const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
    const yaw=samples.map(([beat],i)=>median(samples.slice(Math.max(0,i-radius),i+radius+1)
      .filter(([t])=>Math.abs(t-beat)<=.22*bpm/60).map(([,pose])=>pose.turn)));
    let heading=0;
    for(let i=0;i<samples.length;i++){
      if(i)heading+=limit(yaw[i]-yaw[0]-heading,360*(frames[i].t-frames[i-1].t));
      samples[i][1].turn=heading;
    }
    turn=heading/RAD;
  }
  // Centered filter instead of a causal lag on accented beats.
  const out=keys.map(([beat,pose],i)=>{
    const result={};
    for(const [key,x] of Object.entries(pose)){
      const y=((keys[i-1]?.[1][key]??x)+2*x+(keys[i+1]?.[1][key]??x))/4;
      if(!Number.isFinite(y))throw Error('Invalid angle at '+i);
      result[key]=+y.toFixed(4);
    }
    return [+beat.toFixed(5),result];
  });
  // Keep complete turns, so the exit doesn't rewind the whole dance.
  out.push([out.at(-1)[0]+1,{turn:360*Math.round(turn/(2*Math.PI))}]);
  return {id,label,bpm,keys:out};
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const {positionals:[file],values}=parseArgs({allowPositionals:true,options:{
    id:{type:'string'},label:{type:'string'},bpm:{type:'string'},fps:{type:'string',default:'24'},install:{type:'boolean'}
  }});
  const fps=Number(values.fps);
  if(!file||!(fps>=5&&fps<=60))throw Error('Usage: node scripts/import-dance.mjs FILE --id dance-... --label NAME --bpm 116 [--fps 24] [--install]');
  const frames=/\.bvh$/i.test(file)?readBvh(readFileSync(file,'utf8'),fps):
    /\.json$/i.test(file)?JSON.parse(readFileSync(file,'utf8')):
    JSON.parse(execFileSync('swift',[fileURLToPath(new URL('dance-vision.swift',import.meta.url)),file,String(fps)],
      {encoding:'utf8',stdio:['ignore','pipe','inherit'],maxBuffer:128*1024*1024}));
  const clip=retarget(frames,{id:values.id,label:values.label,bpm:Number(values.bpm),video:!/[.](bvh|json)$/i.test(file)});
  if(!values.install)console.log(JSON.stringify(clip));
  else {
    const path=fileURLToPath(new URL('../src/data/dance-library.json',import.meta.url));
    const library=JSON.parse(readFileSync(path,'utf8'));
    if(library.some(d=>d.id===clip.id))throw Error('Dance already exists: '+clip.id);
    const temp=path+'.'+process.pid+'.tmp';
    writeFileSync(temp,JSON.stringify([...library,clip])+'\n',{flag:'wx'});
    renameSync(temp,path);
    console.log(clip.id,clip.keys.length,'keys');
  }
}
