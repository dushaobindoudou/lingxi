// Run from apps/lingxi with Chrome installed. Exercise actual desktop projection,
// grounding and root correction in a private Vite instance at a fixed simulation dt.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';
import {dimensions} from '../src/silk/anatomy.ts';

const server=await createServer({
  configFile:false,server:{host:'127.0.0.1',port:0,open:false,hmr:false},
  plugins:[{
    name:'measure-desktop-gait',enforce:'pre',
    transform(source,id){
      if(!id.endsWith('/human-renderer.ts'))return;
      // Sample after the real pose and canvas transform. Skip rasterization
      // for the thousands of simulated frames. No production debug globals.
      const draw='bundle?.renderKnitTransfer(webgl, camera);';
      assert.ok(source.includes(draw),'Desktop draw call changed');
      return source.replace(draw,`
        if (window.captureGait && animator && grounding && bundle) {
          window.captureGait(animator,grounding,bundle.root,camera,canvasLeft,canvasW,loco);
          return;
        }
        ${draw}`);
    },
  }],
});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:960,height:680}});
  await page.route('**/empty.html',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/empty.html');
  for(const model of Object.keys(dimensions)){
    const results=await page.evaluate(async model=>{
      const {createHumanRenderer}=await import('/src/human-renderer.ts');
      const actor=createHumanRenderer(console.error,{model,scale:.85,looks:{shoes:'on',hosiery:'on'}});
      actor.mount(document.body);
      try{
        await actor.ready;
        actor.cancelAction();
        let x=320;
        const results=[];
        for(const pace of ['locomotionPace','sprintPace']){
          let prev=null,frame=0;
          const distances=[],landings=[];
          const counts=[0,0];
          window.captureGait=(animator,contact,root,camera,left,width,loco)=>{
            const a=root.localToWorld(contact.footL.clone());
            const b=root.localToWorld(contact.footR.clone());
            const side=a.y<b.y?-1:1;
            const ankle=side===animator.armLeftSign?'footL':'footR';
            const marker=animator.anchor(ankle,root.position.clone()).project(camera);
            const screenX=left+width*(1+marker.x)/2;
            // Measure only continuous, single-foot stance after acceleration.
            if(frame>=60 && Math.abs(a.y-b.y)>.008 && loco.airborneHeight===0){
              if(prev?.side===side){
                const shift=Math.abs(screenX-prev.screenX);
                if(prev.support){
                  distances.push(shift);
                  counts[side>0?1:0]++;
                }else landings.push(shift);
              }
              prev={side,screenX,support:true};
            }else prev={side,screenX,support:false};
          };
          const speed=actor[pace]();
          for(;frame<240;frame++){
            x+=speed/60;
            actor.render({state:'wander',facing:1,position:{x,y:540}},1/60,null);
          }
          results.push({pace,speed,counts,peak:Math.max(...distances),landing:Math.max(0,...landings),
            mean:distances.reduce((s,v)=>s+v,0)/distances.length});
        }
        return results;
      }finally{
        delete window.captureGait;
        actor.dispose();
      }
    },model);
    for(const {pace,speed,counts,peak,landing,mean} of results){
      const msg=model+' '+pace+' '+speed+'px/s samples='+counts+' mean='+mean.toFixed(3)+' peak='+peak.toFixed(3)+' landing='+landing.toFixed(3);
      console.log(msg);
      assert.ok(counts.every(n=>n>=12),'Insufficient foot contacts: '+msg);
      assert.ok(mean<.15 && Math.max(peak,landing)<(pace==='sprintPace'?2.5:.75),msg);
    }
  }
}finally{
  await browser?.close();
  await server.close();
}
