// Opt-in end-to-end test for a local WebGPU machine. Requires npm run kitten:preview.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: process.env.LINGXI_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  chromiumSandbox: true,
});
try {
  const page = await browser.newPage({viewport:{width:576,height:384}});
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('console', m => { if (m.text().startsWith('[harness]')) console.log(m.text()); });
  await page.goto('http://127.0.0.1:1420/app-harness.html?style=kitten&still=1&scale=1.5&bg=transparent&nolog');
  await page.waitForFunction(() => window.__lingxi?.renderer.activeStyle === 'kitten' || document.querySelector('#log')?.textContent.includes('"applied":false'), null, {timeout:105000});
  assert.equal(await page.evaluate(() => window.__lingxi.renderer.activeStyle), 'kitten');
  const result = await page.evaluate(() => {
    const r = window.__lingxi.renderer;
    const head = r.headScreenPoint();
    return {head, region:r.pettingHitTest(head), blank:r.hitTest({x:5,y:5})};
  });
  assert.equal(result.blank,false);
  assert.equal(result.region,'head');
  await page.mouse.move(result.head.x,result.head.y);
  await page.waitForFunction(() => window.__lingxi.renderer.describeCapabilities().contact === 'head');
  await page.mouse.move(3,3);
  const canvas = page.locator('[data-render-style=kitten]');
  const advance = async () => {
    const count = await page.evaluate(() => window.__lingxi.renderer.describeCapabilities().frames);
    await page.waitForFunction(n => window.__lingxi.renderer.describeCapabilities().frames > n + 8, count);
  };
  const pixels = () => canvas.evaluate(c => {
    const mask = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let red=0, edge=0, body=0;
    for (let i=3;i<mask.length;i+=4) {
      if (mask[i]===255) { red+=mask[i-3]; body++; }
      else if(mask[i]>0) edge++;
    }
    return {red:red/body, edge, body};
  });
  await advance();
  const before = await pixels();
  assert.ok(before.edge>100 && before.body>10000);
  if (process.env.KITTEN_CAPTURE) await page.screenshot({path:process.env.KITTEN_CAPTURE,omitBackground:true});
  await page.evaluate(() => window.__lingxi.renderer.setSkin('ink-sesame'));
  await advance();
  const after = await pixels();
  assert.ok(before.red - after.red > 10);
  await page.evaluate(() => window.__lingxi.renderer.setScale(.5));
  await page.waitForFunction(() => document.querySelector('[data-render-style=kitten]').offsetWidth === 192);
  assert.equal(await page.evaluate(() => {
    const r=window.__lingxi.renderer;
    return r.hitTest(r.headScreenPoint());
  }),true);
  const actions = await page.evaluate(() => window.__lingxi.renderer.describeCapabilities().actions);
  assert.equal(actions.length,55);
  for (const {id} of actions) {
    assert.ok(await page.evaluate(id=>window.__lingxi.renderer.playAction(id),id),id);
    const count=await page.evaluate(()=>window.__lingxi.renderer.describeCapabilities().frames);
    await page.waitForFunction(n=>window.__lingxi.renderer.describeCapabilities().frames>=n+3,count);
  }
  console.log('Sampled',actions.length,'actions');
  for(const kind of ['feather','yarn','laser','pet']){
    await page.evaluate(kind=>window.__lingxi.engine.setToy(kind),kind);
    await advance();
    assert.equal(await page.evaluate(()=>window.__lingxi.engine.toy?.kind),kind);
    console.log('Played',kind);
    await page.evaluate(()=>window.__lingxi.engine.clearToy());
  }
  // Simulate a dead helper both during steady state and during a new switch.
  await page.route('**/__kitten/frame?*', route => route.fulfill({status:503}));
  await page.waitForFunction(() => window.__lingxi.renderer.activeStyle === 'voxel');
  const failed = await page.evaluate(() => window.__lingxi.switchStyle('kitten'));
  assert.equal(failed.applied,false);
  assert.equal(await canvas.count(),0);
  assert.deepEqual(errors,[]);
  console.log({before,after,hit:result.region, fallback:failed.error});
} finally { await browser.close(); }
