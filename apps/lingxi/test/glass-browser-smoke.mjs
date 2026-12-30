// Run after building. Check the composed DOM as well as the lens maths.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server=await preview({configFile:false,preview:{host:'127.0.0.1',port:0,open:false}});
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:980,height:680},deviceScaleFactor:2});
  page.setDefaultTimeout(55000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/management.html');
  const check=async selector=>{
    const layer=page.locator(selector+' > canvas.lg-refract-layer').first();
    await layer.waitFor({state:'visible'});
    const data=await layer.evaluate(el=>{
      const w=el.width,h=el.height;
      const pixels=el.getContext('2d').getImageData(0,0,w,h).data;
      let edge=0;
      for(let i=3;i<pixels.length;i+=4)if(pixels[i]>25)edge++;
      return {edge,alpha:pixels[(Math.floor(h/2)*w+Math.floor(w/2))*4+3],
        width:w,expected:el.parentElement.offsetWidth*window.devicePixelRatio,
        events:getComputedStyle(el).pointerEvents,hash:el.toDataURL()};
    });
    assert.equal(data.events,'none');
    assert.equal(data.width,data.expected);
    assert.equal(data.alpha,0);
    assert.ok(data.edge>data.width);
    return data.hash;
  };
  const day=await check('#choose');
  await check('#next');
  await check('.dock');
  await page.click('#themes');
  await page.click('[data-theme=night]');
  await page.waitForFunction(prev=>{
    const layer=document.querySelector('#choose > canvas.lg-refract-layer');
    return document.querySelector('.studio').dataset.scene==='night'&&!layer.hidden&&layer.toDataURL()!==prev;
  },day);
  assert.notEqual(await check('#choose'),day);
  await page.click('[data-page=play]');
  await page.waitForSelector('main button > .lg-control-edge');
  await page.setViewportSize({width:850,height:640});
  await check('.dock-lens');
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  await page.locator('#choose .lg-refract-layer').waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
  console.log('Glass passed at 2x, including theme change, side panel, resize and reduced transparency.');
} finally {
  await browser?.close();
  await server.close();
}
