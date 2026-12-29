// Run with node test/wardrobe-desktop-smoke.mjs. Exercises the actual desktop
// skinned meshes and pointer bridge without touching a running pet or its settings.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server=await createServer({
  configFile:false,server:{host:'127.0.0.1',port:0,open:false,hmr:false},
});
let browser;
try {
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:960,height:680}});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
  await page.route('**/empty.html',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/empty.html');
  for(const model of ['keqing','huangquan','jinliu','yaemiko','raiden','furina']){
    const results=await page.evaluate(async model=>{
      const {createHumanRenderer}=await import('/src/human-renderer.ts');
      const renderer=createHumanRenderer(console.error,{
        model,scale:.85,looks:{shoes:'on',hosiery:'on',knitPattern:'plain'},
      });
      try {
        renderer.mount(document.body);
        await renderer.ready;
        const render=()=>renderer.render({state:'idle',facing:1,position:{x:480,y:510}},1/30,null);
        render();
        const bridge=renderer.humanInteractive;
        // Poses change between gestures. Reacquire each target at its visible location.
        function drag(zone,y0,dx,dy){
          for(let i=0;i<11;i++)for(const x of [471,489,480,463,498,456,512]){
            const y=y0+(i%2?1:-1)*Math.ceil(i/2)*7;
            if(bridge.pickZone({x,y})?.zone!==zone)continue;
            if(bridge.beginFabricPull({x,y})?.zone!==zone)throw Error(model+' lost '+zone);
            bridge.updateFabricPull(dx,dy);
            render();
            return bridge.endFabricPull();
          }
          throw Error(model+' cannot pick '+zone);
        }
        return {
          tear:drag('hosiery',380,48,0),cuff:drag('hosiery',380,0,54),
          dress:drag('torso',331,48,0),shoe:drag('shoes',503,48,0),
        };
      } finally { renderer.dispose(); }
    },model);
    assert.equal(JSON.parse(results.tear.tears).length,1,model);
    assert.ok(results.cuff.cuffHeights,model);
    assert.equal(results.cuff.tears,undefined,model);
    assert.equal(results.dress.snapped,true,model);
    assert.equal(results.dress.tears,undefined,model);
    assert.equal(results.shoe.shoes,'off',model);
    console.log(model,'passed');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  await server.close();
}
