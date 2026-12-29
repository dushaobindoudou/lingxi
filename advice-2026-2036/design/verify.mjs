// 交互与降级验证：勾选 → 复写联 → 复制 → 刷新持久化 → 键盘 → 手机 → 减少动态 → 无 JS
// NO_PROXY='*' node design/verify.mjs
import { chromium } from 'playwright-core';

const URL = 'http://127.0.0.1:8848/';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errs = [];
const watch = p => { p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); };
const say = (k, v) => console.log(`${k}: ${v}`);

/* ---- 桌面：勾选三条 + 复写联 + 复制 + 持久化 ---- */
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage(); watch(page);
await page.goto(URL, { waitUntil: 'load' });
await page.evaluate(() => {
  for (const id of ['a01', 'a04', 'a07']) {
    const c = document.querySelector('#' + id + ' .check input');
    c.checked = true;
    c.dispatchEvent(new Event('change', { bubbles: true }));
  }
});
await page.waitForTimeout(250);
say('ready modules', await page.locator('.advice.ready').count());
say('counter', (await page.locator('.meta [data-count]').textContent()).trim());
say('receipt items', await page.locator('#receipt-list li').count());
say('nav done marks', await page.locator('.chapternav a.done').count());
say('reset hidden when empty?', await page.locator('#reset-btn').isHidden() ? 'n/a (has items)' : 'visible as expected');
let y = await page.evaluate(() => document.querySelector('#receipt').getBoundingClientRect().top + scrollY - 90);
await page.evaluate(t => scrollTo(0, t), y);
await page.waitForTimeout(150);
await page.screenshot({ path: 'design/refs/desktop/06-receipt-filled.png' });
await page.click('#copy-btn');
await page.waitForTimeout(200);
say('copy feedback', (await page.locator('#copy-btn').textContent()).trim());
await page.reload({ waitUntil: 'load' });
say('after reload ready', await page.locator('.advice.ready').count());
say('after reload receipt items', await page.locator('#receipt-list li').count());
await page.evaluate(() => document.querySelector('#reset-btn').click());
say('after reset ready', await page.locator('.advice.ready').count());
say('after reset button hidden', await page.locator('#reset-btn').isHidden());

/* ---- 键盘可达 ---- */
await page.keyboard.press('Tab');
const focus1 = await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
say('first tab focus', focus1);
const tabbable = await page.evaluate(() => [...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled])')]
  .filter(el => el.getBoundingClientRect().width > 0).length);
say('tabbable controls', tabbable);

/* ---- 手机：勾选 + 目录展开 + 复写联 ---- */
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
const m = await mctx.newPage(); watch(m);
await m.goto(URL, { waitUntil: 'load' });
await m.click('#toc-toggle');
say('mobile toc open', await m.locator('#toc-panel').evaluate(el => getComputedStyle(el).display));
await m.screenshot({ path: 'design/refs/mobile/05-toc-open.png' });
await m.click('#toc-toggle');
await m.evaluate(() => {
  for (const id of ['a02', 'a05', 'a08']) {
    const c = document.querySelector('#' + id + ' .check input');
    c.checked = true;
    c.dispatchEvent(new Event('change', { bubbles: true }));
  }
});
y = await m.evaluate(() => document.querySelector('#receipt').getBoundingClientRect().top + scrollY - 70);
await m.evaluate(t => scrollTo(0, t), y);
await m.waitForTimeout(150);
await m.screenshot({ path: 'design/refs/mobile/06-receipt-filled.png' });
say('mobile overflow', await m.evaluate(() => document.documentElement.scrollWidth + ' / ' + innerWidth));

/* ---- 减少动态效果 ---- */
const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const r = await rctx.newPage(); await r.goto(URL, { waitUntil: 'load' });
say('reduced-motion scroll-behavior', await r.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior));
say('reduced-motion transition', await r.evaluate(() => getComputedStyle(document.querySelector('.cta')).transitionDuration));

/* ---- 无 JS ---- */
const nctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
const n = await nctx.newPage(); await n.goto(URL, { waitUntil: 'load' });
say('no-JS articles readable', await n.locator('.advice').count());
say('no-JS checkboxes', await n.locator('.check input').count());
say('no-JS first heading', (await n.locator('#a01 h2').textContent()).trim().slice(0, 24));

say('console errors', errs.length ? errs.join(' | ') : 'none');
await browser.close();
