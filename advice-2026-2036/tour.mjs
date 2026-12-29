// Scroll tour: screenshot a page at named stops, the way a reader scrolls it.
//
//   Copy this file into a scratch dir and `npm i playwright-core` there (ESM resolves the
//   import next to the script, not the cwd), then:
//   NO_PROXY='*' node tour.mjs <url> <stops.json> <outdir> [width=1440] [height=900]
//
// stops.json: [{ "name": "hero", "wait": 2500 },
//              { "name": "agents", "y": "document.querySelector('.agents').offsetTop + innerHeight", "wait": 1800 },
//              { "name": "toy", "click": ".toy[data-toy=yarn]", "wait": 2500 },
//              { "name": "hover", "mouse": [900, 700] },
//              { "name": "held", "hold": "#hold", "wait": 1800 },   // press and keep holding while the shot is taken
//              { "name": "typed", "fill": ["#input", "some text"], "submit": "#form button", "wait": 3000 },
//              { "name": "mid-transition", "y": "document.querySelector('#two').offsetTop", "wait": 600 }]
// `y` is a JS expression evaluated in the page. WebGL: on macOS the real GPU (Metal) is used, so
// simulations run at full frame rate; GPU=0 forces SwiftShader (≈10 fps, misleading for animation).
// DPR=2 shoots at device pixel ratio 2, which is the only way to judge hairlines and type weight.
// FIRST_WAIT (ms) sets the pause after load. Prints console errors and a horizontal-overflow check.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

const [,, url, stopsFile, out, w = '1440', h = '900'] = process.argv;
if (!url || !stopsFile || !out) { console.error('usage: node tour.mjs <url> <stops.json> <outdir> [w] [h]'); process.exit(2); }
const stops = JSON.parse(readFileSync(stopsFile, 'utf8'));
const gpu = process.env.GPU ? process.env.GPU !== '0' : process.platform === 'darwin';
const args = gpu ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
// Prefer the installed Chrome; without one, fall back to Playwright's Chromium (`npx playwright-core install chromium`).
const browser = await chromium.launch({ channel: 'chrome', headless: true, args })
  .catch(() => chromium.launch({ headless: true, args }));
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +(process.env.DPR ?? 1), hasTouch: +w < 700 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') if (!/GL Driver|\[vite\]/.test(m.text())) logs.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
// 'load', not 'networkidle': CJK web fonts arrive as dozens of unicode-range slices and keep the network busy.
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(+(process.env.FIRST_WAIT ?? 2500));
for (const s of stops) {
  if (s.y != null) {
    const target = await page.evaluate((e) => (0, eval)(e), String(s.y));
    const from = await page.evaluate(() => scrollY);
    const n = Math.max(1, Math.ceil(Math.abs(target - from) / 300));
    for (let i = 1; i <= n; i++) { await page.mouse.wheel(0, (target - from) / n); await page.waitForTimeout(60); }
    await page.waitForTimeout(400);
    await page.evaluate((t) => window.scrollTo(0, t), target);
  }
  if (s.click) await page.click(s.click);
  if (s.mouse) await page.mouse.move(s.mouse[0], s.mouse[1], { steps: 8 });
  if (s.fill) await page.fill(s.fill[0], s.fill[1]);
  if (s.submit) await page.click(s.submit);
  if (s.hold) { const b = await page.locator(s.hold).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); }
  await page.waitForTimeout(s.wait ?? 2000);
  await page.screenshot({ path: `${out}/${s.name}.png` });
  if (s.hold) await page.mouse.up();
  console.log('shot', s.name, Math.round(await page.evaluate(() => scrollY)));
}
const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }));
console.log(`overflow: ${JSON.stringify(overflow)}${overflow.scrollWidth > overflow.innerWidth ? '  <-- HORIZONTAL OVERFLOW' : ''}`);
if (logs.length) console.log(logs.slice(0, 30).join('\n'));
await browser.close();
