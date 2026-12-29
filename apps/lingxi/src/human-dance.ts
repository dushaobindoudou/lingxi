import library from './data/dance-library.json' with {type:'json'};

// Radians in the animator, degrees in the score. Sway/travel are metres.
// Keys are in beats so tempo can change without resampling authored poses.
export type DanceId = `dance-${string}`;
type Channel='sway'|'travel'|'turn'|'lean'|'roll'|'twist'|'look'|'tilt'|
  'reachL'|'reachR'|'openL'|'openR'|'elbowL'|'elbowR'|'waveL'|'waveR'|
  'hipL'|'hipR'|'sideL'|'sideR'|'kneeL'|'kneeR'|'ankleL'|'ankleR'|'toeL'|'toeR';
type Pose=Partial<Record<Channel,number>>;
type Key=[number,Pose];
export interface DanceScore { id:DanceId; label:string; bpm:number; keys:Key[] }

// A compact solo variation on the Charleston basic. Alternate toe taps,
// weight transfers, and a higher kick phrase, then open the arms to finish.
function charleston():DanceScore {
  const keys:Key[]=[[0,{}]];
  for(let bar=0;bar<4;bar++){
    const turn=[-22,23,-30,16][bar];
    for(let j=0;j<8;j++){
      const beat=1+bar*4+j*.5;
      const hit=j%2===0, front=j<3||j===7;
      const accent=bar>=2, lead=front?1:-1;
      const step=[1,0,-1,0,1,0,-1,0][j];
      const open=accent?45:22;
      const right=[-22,-27,7,2,-11,-14,-8,-32][j];
      const left=[-8,-12,-10,-18,11,-24,-15,-12][j];
      const kr=[23,52,8,28,23,22,14,57][j];
      const kl=[16,20,21,54,27,60,13,20][j];
      const kick=accent&&j===0;
      keys.push([beat,{
        turn:turn+step*6,twist:-step*16,look:-turn*.55+lead*6,tilt:lead*(hit?7:3),
        sway:lead*.039,travel:(j===0||j>=6?.035:-.035),roll:-lead*5,lean:hit?4:10,
        hipR:kick?-45:right,hipL:left,kneeL:kl,kneeR:kick?12:kr,
        ankleR:kick?19:-(right+kr)+(j===0?10:0),ankleL:-(left+kl)+(j===4?20:0),
        toeL:hit?10:-8,toeR:hit?10:-8,sideL:j===4?8:0,sideR:j===0?9:0,
        openL:open+step*14,openR:open-step*14,
        reachL:-step*32,reachR:step*32,elbowL:-27+step*16,elbowR:-27-step*16,
        waveL:accent&&front?39:12,waveR:accent&&!front?39:12,
      }]);
    }
  }
  keys.push([17,{openL:68,openR:90,waveL:17,waveR:42,tilt:10,turn:-12,twist:15,hipL:-15,kneeL:30,ankleL:-15}],
    [18,{lean:16,openL:22,openR:30,kneeL:14,kneeR:14,hipL:-7,hipR:-7,ankleL:-7,ankleR:-7}],[19,{}]);
  return {id:'dance-charleston',label:'查尔斯顿舞',bpm:116,keys};
}

export const dances:DanceScore[]=[charleston(),...(library as unknown as DanceScore[])];
export function danceFor(id:string){return dances.find(d=>d.id===id)}
export function danceDuration(d:DanceScore){return d.keys[d.keys.length-1][0]*60/d.bpm}

// Nonuniform monotone Hermite tangents avoid overshooting a locked knee or
// elbow at a beat accent, without stopping at every intermediate key.
export function sampleDance(d:DanceScore,seconds:number){
  const t=seconds*d.bpm/60, keys=d.keys;
  let i=0,end=keys.length-1;
  while(end-i>1){
    const mid=(i+end)>>1;
    if(keys[mid][0]<=t)i=mid;
    else end=mid;
  }
  const a=keys[i],b=keys[i+1],prev=keys[i-1],next=keys[i+2];
  const span=b[0]-a[0],u=Math.max(0,Math.min(1,(t-a[0])/span));
  const slope=(x:number,y:number)=>x*y<=0?0:2*x*y/(x+y);
  return (key:Channel)=>{
    const x=a[1][key]??0,y=b[1][key]??0,v=(y-x)/span;
    const m=prev?slope((x-(prev[1][key]??0))/(a[0]-prev[0]),v):0;
    const n=next?slope(v,((next[1][key]??0)-y)/(next[0]-b[0])):0;
    const value=x+(y-x)*u*u*(3-2*u)+span*u*(1-u)*((1-u)*m-u*n);
    return key==='sway'||key==='travel'?value:value*Math.PI/180;
  };
}
