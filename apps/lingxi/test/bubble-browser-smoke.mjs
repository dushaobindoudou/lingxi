import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({
  configFile:false, publicDir:'dist',
  server:{host:'127.0.0.1', port:0, open:false, hmr:false},
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({channel:'chrome',headless:true});
  const page = await browser.newPage({viewport:{width:380,height:450}});
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  const fontUrls=[];
  page.on('response', response=>{
    if(response.url().endsWith('.woff2') && response.ok())fontUrls.push(response.url());
  });
  await page.route('**/bubble-check.html',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><html lang="zh-CN"><body style="margin:0"><main style="position:fixed;inset:0"></main></body></html>'}));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/bubble-check.html');
  const checks=await page.evaluate(async()=>{
    const {createStageFx}=await import('/src/fx/stage-fx.ts');
    const {resolveBubbleStyle,HUMAN_BUBBLE_PRESETS}=await import('/src/ui/human-bubble-themes.ts');
    const fx=createStageFx({getBubbleAnchor:()=>({x:190,y:260})});
    fx.mount(document.querySelector('main'));
    const show=(humanModel,scene)=>{
      fx.setBubbleStyle(resolveBubbleStyle({form:'human',humanModel,scene}));
      fx.say('灵犀 LX · 天色渐晚，记得休息一下。明天的事，明天再说。',30000);
      return document.querySelector('.lingxi-fx-bubble');
    };
    window.testShow=show;
    show('jinliu','mist');
    await document.fonts.ready;
    const entries=[];
    for(const [i,id] of Object.keys(HUMAN_BUBBLE_PRESETS).entries()){
      const el=show(id,i%2?'night':'dusk');
      const css=getComputedStyle(el);
      const name=css.animationName;
      const pointer=!!el.querySelector('[class*="tail"], .lingxi-bubble-ornament');
      for(const a of el.getAnimations({subtree:true}))a.finish();
      const rects=[];
      for(const [x,y] of [[1,2],[379,430],[10,400],[365,8]]){
        fx.anchorBubble(x,y);
        rects.push(el.getBoundingClientRect().toJSON());
      }
      entries.push({id,name,pointer,rects,filter:css.backdropFilter,font:css.fontFamily});
    }
    return entries;
  });
  assert.equal(fontUrls.length,0);
  assert.equal(new Set(checks.map(c=>c.name)).size,6);
  for(const {id,name,pointer,rects,filter,font} of checks){
    assert.notEqual(name,'none',id);
    assert.equal(pointer,false,id);
    assert.match(font,/system-ui/);
    assert.doesNotMatch(filter,/blur\([1-9]/);
    for(const r of rects){
      assert.ok(r.left>=15 && r.right<=365 && r.top>=0 && r.bottom<=450,JSON.stringify({id,r}));
      assert.ok(r.height>46,'Long line must wrap');
    }
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  const count=await page.evaluate(()=>window.testShow('furina','night').getAnimations({subtree:true}).length);
  assert.equal(count,0);
  assert.deepEqual(errors,[]);
  console.log('Verified system font, six entrances, wrapped text, all four edges and reduced motion.');
} finally {
  await browser?.close();
  await server.close();
}
