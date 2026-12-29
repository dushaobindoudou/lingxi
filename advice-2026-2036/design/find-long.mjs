// 定位 audit.mjs 里 chars-per-line 最差的段落，避免凭猜测改 CSS
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:8848/', { waitUntil: 'load' });
const rows = await p.evaluate(() => {
  const cjkRe = /[\u3400-\u9fff\u3040-\u30ff]/g;
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width < 80) continue;
    const txt = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    if (txt.length < 40) continue;
    const st = getComputedStyle(el);
    const fs = parseFloat(st.fontSize) || 0;
    const w = r.width - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const cjk = (txt.match(cjkRe) || []).length / txt.length;
    const per = w / (fs * (0.5 + 0.5 * cjk));
    out.push({ tag: el.tagName, cls: el.className || '-', per: +per.toFixed(1), w: Math.round(w), fs, cjk: +cjk.toFixed(2), text: txt.slice(0, 26) });
  }
  return out.sort((a, b) => b.per - a.per).slice(0, 8);
});
console.table(rows);
await b.close();
