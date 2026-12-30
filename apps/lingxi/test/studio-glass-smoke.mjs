// Run against the compiled management window. This test has no desktop IPC.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const server = await preview({configFile:false, preview:{port:0,host:'127.0.0.1',open:false}});
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const page = await browser.newPage({viewport:{width:960,height:680},deviceScaleFactor:2});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/management.html');
  await page.click('button[data-page=settings]');
  for (const name of ['mist','dusk','night','atelier']) {
    await page.click('#themes');
    await page.click('[data-theme='+name+']');
    await page.waitForFunction(name => document.querySelector('.studio').dataset.scene === name &&
      document.querySelector('#journal canvas:not([hidden])')?.width > 0, name);
    await page.hover('#journal');
    await page.waitForTimeout(440);
    if (process.env.LINGXI_SCREENSHOTS) {
      await page.screenshot({path:process.env.LINGXI_SCREENSHOTS+'/'+name+'-sheet.png',scale:'css'});
      await page.locator('.dock').screenshot({path:process.env.LINGXI_SCREENSHOTS+'/'+name+'-dock.png'});
    }
    const result = await page.evaluate(() => {
      const lenses = [...document.querySelectorAll('.lg-refract-layer')].filter(c => c.getClientRects().length && c.width);
      const centers = lenses.map(c => {
        const ctx = c.getContext('2d');
        return ctx.getImageData(c.width/2,c.height/2,1,1).data[3];
      });
      return {
        centers,
        extra: document.querySelectorAll('.dock-lens,.lg-control-edge').length,
        blur: [...document.querySelectorAll('.studio .glass, .studio .glass *')].some(el =>
          getComputedStyle(el).backdropFilter.includes('blur(')),
      };
    });
    assert.ok(result.centers.length >= 7);
    assert.ok(result.centers.every(alpha => alpha === 0));
    assert.equal(result.extra,0);
    assert.equal(result.blur,false);
  }
  assert.deepEqual(errors,[]);
  console.log('Clear centers, single dock and no backdrop blur in all four scenes.');
} finally {
  await browser.close();
  await server.close();
}
