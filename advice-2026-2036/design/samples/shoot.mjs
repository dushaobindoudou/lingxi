// 小样对照截图：两方案 × 桌面/手机 × 首屏/第一条，DPR=2
// node design/samples/shoot.mjs
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

const here = dirname(new URL(import.meta.url).pathname);
const out = resolve(here, '../refs');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const cases = [
  { id: 'A', file: 'a-checklist.html', sel: '.advice' },
  { id: 'B', file: 'b-editorial.html', sel: '.chapter' },
];
const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];

for (const c of cases) {
  for (const v of viewports) {
    const page = await browser.newPage({
      viewport: { width: v.width, height: v.height },
      deviceScaleFactor: 2,
      hasTouch: v.width < 700,
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(pathToFileURL(resolve(here, c.file)).href, { waitUntil: 'load' });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/sample-${c.id}-${v.name}-hero.png` });

    const y = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? Math.max(0, el.getBoundingClientRect().top + scrollY - 80) : 0;
    }, c.sel);
    await page.evaluate((t) => window.scrollTo(0, t), y);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/sample-${c.id}-${v.name}-mid.png` });

    const ov = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    console.log(`${c.id} ${v.name}: scrollWidth=${ov[0]} innerWidth=${ov[1]}${ov[0] > ov[1] ? '  OVERFLOW' : '  ok'} errors=${errors.length ? errors.join(' | ') : 'none'}`);
    await page.close();
  }
}
await browser.close();
