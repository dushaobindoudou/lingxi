// Run after a private build. All writes stay in a simulated Tauri session.
// Optionally use a real, locally rendered preview frame via LINGXI_TEST_CAT.
import {chromium} from 'playwright-core';
import {preview} from 'vite';
import assert from 'node:assert/strict';

const server=await preview({configFile:false,preview:{port:0,host:'127.0.0.1',open:false}});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage({viewport:{width:860,height:620}});
  const shot=async name=>{
    if(process.env.LINGXI_SCREENSHOTS) await page.screenshot({path:process.env.LINGXI_SCREENSHOTS+'/'+name+'.png'});
  };
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>{console.log(e.stack);errors.push(e.message)});
  page.on('console',msg=>{if(msg.text().includes('startup error')) console.error(msg.text());});
  await page.route('**/__kitten/preview?*',async route=>{
    const input=route.request().postDataJSON();
    assert.equal(input.preview,true);
    // Preview frames are rendered at the CSS size (capped at 768, 960 in the lightbox),
    // aligned to 48px multiples with an exact 3:2 aspect ratio.
    assert.ok(input.renderW>=528&&input.renderW<=960&&input.renderW%48===0&&input.renderH===Math.round(input.renderW*2/3),`unexpected preview render size ${input.renderW}x${input.renderH}`);
    assert.equal(input.walk,0);
    await route.fulfill({path:process.env.LINGXI_TEST_CAT || 'src/assets/app-icon.png',contentType:'image/png'});
  });
  await page.addInitScript(()=>{
    let reminders=[{id:'u1',text:'个人提醒',due:Date.now()+3600000}];
    window.commands=[];
    window.isTauri=true;
    window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async(cmd,args)=>{
      window.commands.push([cmd,args]);
      switch(cmd) {
        case 'get_status':return {form:'cat',kittenAvailability:'available',catName:'年糕',catPersonality:'',personalityTraits:{},humanModel:'furina',visible:true,scale:.5,voice:{}};
        case 'get_agent_activity':return {agents:[{id:'codex',name:'Codex',seen:true,lastSeen:Date.now()},{id:'claude',name:'Claude',seen:true,lastSeen:Date.now()}],
          activity:[{agent:'codex',provider:'codex',state:'running',summary:'',updatedAt:Date.now()}],
          permissions:[],log:[],settingsFields:[]};
        case 'get_reminders':return reminders;
        case 'set_health_plan':
          reminders=reminders.filter(r=>r.id==='u1');
          if(args.times) for(const time of args.times) reminders.push({id:'health:'+new Date(time).toTimeString().slice(0,5),text:'休息',due:time,repeat_every_minutes:1440});
          return;
        case 'get_perception':return {};
        case 'get_bridge_info':return {agents:[]};
        case 'kitten_frame':return (await fetch('/__kitten/preview?mock=1',{method:'POST',body:JSON.stringify(args.input)})).arrayBuffer();
        case 'get_task_events':return [];
        case 'plugin:app|version':return '2.0.0';
        default:return {};
      }
    }};
  });
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/management.html');
  await page.waitForSelector('#cat-live');
  await page.waitForTimeout(600);
  await shot('cat-stage');
  await page.click('#pet-expand-preview');
  assert.equal(await page.evaluate(()=>window.commands.some(([_,a])=>a?.event==='do-cute')),false);
  await page.click('#choose');
  await page.waitForTimeout(250);
  await shot('cat-nickname');
  assert.equal(await page.locator('#choose-avatar').evaluate(img=>getComputedStyle(img).objectFit),'contain');
  await page.fill('#cat-name-input','团子');
  await page.click('#save-identity');
  await page.waitForFunction(()=>document.querySelector('#sidebar-cat-name').textContent==='团子');
  await page.click('#health');
  await page.click('#health-toggle');
  await page.waitForTimeout(280);
  await shot('plan');
  assert.equal(await page.locator('.studio').evaluate(el=>el.scrollLeft),0);
  assert.equal(await page.locator('#health-list li:visible').count(),5);
  assert.equal(await page.locator('.home-reminder-row').count(),6);
  await page.click('#health-toggle');
  assert.equal(await page.locator('.home-reminder-row').count(),1);
  assert.equal(await page.locator('.live-agent').count(),2);
  await page.click('#health');
  await page.click('button[data-page=settings]');
  await page.waitForTimeout(480);
  await shot('cat-settings');
  assert.equal(await page.isVisible('#camera-section'),true);
  await page.click('#next');
  await page.waitForSelector('#home-portrait-stage.is-ready',{timeout:45000});
  await page.click('#scene-toggle');
  await page.waitForTimeout(400);
  await shot('human-settings');
  assert.equal(await page.isVisible('#scene-reset'),true);
  await page.click('#choose');
  assert.equal(await page.isVisible('#scene-reset'),false);
  await page.fill('#cat-name-input','阿晴');
  await page.click('#save-identity');
  await page.waitForFunction(()=>document.querySelector('#sidebar-cat-name').textContent==='阿晴');
  await page.click('#choose');
  assert.equal(await page.isVisible('#human-camera-section'),true);
  await page.click('#scene-toggle');
  assert.equal(await page.isVisible('#scene-reset'),true);
  const bounds=await page.evaluate(()=>{
    const content=document.querySelector('#page-settings'), head=document.querySelector('.sheet-bar');
    content.scrollTop=600;
    return [content.scrollTop,head.getBoundingClientRect().bottom,content.getBoundingClientRect().top,document.querySelector('main').scrollTop];
  });
  assert.ok(bounds[0]>0 && bounds[2]>=bounds[1] && !bounds[3],JSON.stringify(bounds));
  await page.click('#scene-toggle');
  assert.equal(await page.isVisible('#scene-reset'),false);
  await page.click('#themes');
  await page.click('[data-theme=night]');
  await page.waitForTimeout(440);
  await shot('night');
  assert.deepEqual(errors,[]);
  console.log('Passed studio smoke',bounds);
} finally {
  await browser.close();
  await server.close();
}
