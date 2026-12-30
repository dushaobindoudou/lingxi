// Run after npm run build. Exercise the actual user-facing buttons on the compiled page.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
const server=await preview({configFile:false,preview:{host:'127.0.0.1',port:0,open:false}});
let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:960,height:680},reducedMotion:'no-preference'});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',e=>{
    // Vite preview lacks the optional native cat frame endpoint.
    if(e.type()==='error'&&!e.location().url.includes('/__kitten/frame?'))errors.push(e.text());
  });
  page.setDefaultTimeout(55000);
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/management.html');
  const host=page.locator('#home-portrait-stage');
  // Observe each rendered frame locally, including while Chrome is busy
  // returning the click to Playwright during shader compilation.
  const watch=()=>page.evaluate(()=>{
    window.sawStageFx=false;
    const check=()=>{
      const layer=document.querySelector('#home-portrait-stage canvas.human-stage-fx');
      if(!layer||!layer.offsetWidth)return requestAnimationFrame(check);
      const pixels=layer.getContext('2d').getImageData(0,0,layer.width,layer.height).data;
      let count=0;
      for(let i=3;i<pixels.length;i+=4){
        if(pixels[i]>70 && ++count>150){
          window.sawStageFx=true;
          return;
        }
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  const active=()=>page.waitForFunction(()=>window.sawStageFx);
  for(let i=0;i<6;i++){
    await watch();
    await page.click('#next');
    await page.waitForSelector('#home-portrait-stage.is-ready');
    await active();
    // The stage has transparent padding. Test the actual projected shoe contacts.
    await page.waitForSelector('#home-portrait-stage .sole-shadow:not([hidden])');
    const clearance=await page.evaluate(()=>{
      const top=document.querySelector('.dock').getBoundingClientRect().top;
      return [...document.querySelectorAll('#home-portrait-stage .sole-shadow:not([hidden])')].map(el=>{
        const box=el.getBoundingClientRect();
        return top-(box.top+box.height*.48);
      });
    });
    assert.ok(clearance.length && clearance.every(distance=>distance>0), 'Sole clearance: '+clearance);
    await page.click('[data-page=play]');
    await page.click('#human-dance-grid [data-stage-action=dance-charleston]');
    assert.match(await page.innerText('#play-human-result'),/查尔斯顿舞/);
    await page.waitForTimeout(2350);
    await watch();
    await page.click('[data-stage-action=dance-charleston]');
    await page.waitForTimeout(2100);
    await active();
    assert.equal(await host.locator('.human-stage-fx').count(),1);
    await host.locator('.human-stage-fx').waitFor({state:'visible'});
    await page.click('[data-stage-action=entrance]');
    await watch();
    await active();
    await page.click('[data-page=play]');
    if(i<5)await host.locator('.human-stage-fx').waitFor({state:'hidden'});
    console.log('Squat, entrance and dance',i+1);
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await host.locator('.human-stage-fx').waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();await server.close();
}
