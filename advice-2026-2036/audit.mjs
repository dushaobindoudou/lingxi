// Measure the things the review otherwise scores by eye, so a round is not just opinion.
//
//   Copy this file into the same scratch dir as tour.mjs (`npm i playwright-core` there — ESM
//   resolves imports next to the script and ignores NODE_PATH), then:
//   NO_PROXY='*' node audit.mjs <url> [w=1440] [h=900] [--json]
//
// Prints one line per check with the measured value; FAIL lines are the ones to fix. Exit 2 when
// anything fails, 0 when clean, 1 when the page could not be measured.
//
// These are measurements, not scores: a value inside range never means the page is good. Ranges come
// from references/baseline.md, so keep the two in step. Line length for CJK is an estimate (glyph
// advance assumed at 1.0em); treat ±2 chars as noise. Contrast against images, video and WebGL is
// not measurable here — that stays a human check.
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const json = args.includes('--json');
const pos = args.filter((a) => !a.startsWith('--'));
const [url, w = '1440', h = '900'] = pos;
if (!url) { console.error('usage: node audit.mjs <url> [w] [h] [--json]'); process.exit(1); }

const browser = await chromium.launch({ channel: 'chrome', headless: true })
  .catch(() => chromium.launch({ headless: true }));
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, hasTouch: +w < 700 });
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.evaluate(() => document.fonts?.ready).catch(() => {});
await page.waitForTimeout(+(process.env.FIRST_WAIT ?? 2000));

const raw = await page.evaluate((vw) => {
  const out = { rows: [], notes: [] };
  const add = (dim, name, value, ok, hint) => out.rows.push({ dim, name, value, ok, hint });
  const px = (v) => parseFloat(v) || 0;
  const rgb = (s) => { const m = s.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : null; };
  const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const all = [...document.querySelectorAll('body *')].filter(visible);
  const textEls = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));

  // 1 typography: body size, heading/body ratio, type scale steps
  const sizes = {};
  for (const el of textEls) {
    const s = px(getComputedStyle(el).fontSize);
    if (s) sizes[s] = (sizes[s] || 0) + 1;
  }
  // Body size = the size used by the paragraph carrying the most characters. Taking the most
  // frequent size picks whatever chrome happens to repeat (captions, table cells).
  const prose = [...document.querySelectorAll('p, li, dd')].filter((el) => visible(el) && !el.closest('footer, .foot, small'))
    .map((el) => ({ el, n: el.textContent.trim().length }))
    .sort((a, b) => b.n - a.n)[0];
  const bodyMain = prose ? px(getComputedStyle(prose.el).fontSize) : 0;
  const h1 = document.querySelector('h1');
  const h1s = h1 ? px(getComputedStyle(h1).fontSize) : 0;
  add('typography', 'body font-size', `${bodyMain}px`, bodyMain >= 16 && bodyMain <= 19, '正文 16–19px');
  // The 4× display ratio presumes a desktop canvas (canonical 1280 and up); at 390 it would mean a
  // 68px headline, which no phone layout survives. Narrower viewports print the number, no verdict.
  const ratioEnforced = vw >= 1280;
  if (h1s) {
    const ratio = h1s / bodyMain;
    add('typography', 'h1 / body', `${ratio.toFixed(2)}×${ratioEnforced ? '' : ' (仅桌面判定)'}`,
      ratio >= 4 || !ratioEnforced, '标题 ≥ 正文 4 倍（≥1280px 才算）');
  }
  const contentEls = [...document.querySelectorAll('h1,h2,h3,h4,p,li,dd')].filter(visible);
  const steps = [...new Set(contentEls.map((el) => px(getComputedStyle(el).fontSize)).filter(Boolean))].sort((a, b) => b - a);
  add('typography', 'distinct sizes', steps.slice(0, 7).join(' / '), steps.length <= 7, '正文与标题 6–8 档（界面小字不计），超过就是没定系统');
  const families = [...new Set(all.map((el) => getComputedStyle(el).fontFamily.split(',')[0].replace(/["']/g, '').trim()))].filter(Boolean);
  add('typography', 'font families', families.join(' / '), families.length <= 3, '最多两款 + 一款等宽');

  // 2 line length, per paragraph (chars per line, CJK-aware estimate)
  const cjkRe = /[\u3400-\u9fff\u3040-\u30ff]/;
  let worst = null;
  for (const el of textEls) {
    const st = getComputedStyle(el);
    const txt = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    if (txt.length < 40) continue;
    const width = el.getBoundingClientRect().width - px(st.paddingLeft) - px(st.paddingRight);
    if (width < 80) continue;
    const fs = px(st.fontSize);
    const cjk = (txt.match(new RegExp(cjkRe.source, 'g')) || []).length / txt.length;
    const per = width / (fs * (0.5 + 0.5 * cjk));   // latin ≈ .5em avg, CJK = 1em
    const isCjk = cjk > 0.3;
    // glyph-advance is an estimate, so the band is ±2 chars wide (see the note at the top)
    const limit = isCjk ? 38 : 75;
    const sev = per / limit;                        // >1 means too long
    if (!worst || sev > worst.sev) worst = { per, sev, isCjk, cjk, w: Math.round(width), fs, limit };
  }
  if (worst) add('typography', 'chars per line', `${Math.round(worst.per)} (${worst.isCjk ? 'CJK' : 'latin'}, ${worst.w}px @${worst.fs}px)`, worst.per <= worst.limit + 2, '英文 45–75，中文 22–38（±2 字为估算余量）');

  // 3 whitespace: spacing values on a 4px grid
  const off = new Map();
  const gridChk = ['marginTop', 'marginBottom', 'paddingTop', 'paddingBottom', 'rowGap', 'columnGap'];
  for (const el of all) {
    const st = getComputedStyle(el);
    for (const p of gridChk) {
      const v = px(st[p]);
      if (v > 0 && v % 4 !== 0) off.set(`${p}:${v}`, (off.get(`${p}:${v}`) || 0) + 1);
    }
  }
  const offList = [...off.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  add('whitespace', 'off-grid spacing', offList.length ? offList.map(([k, n]) => `${k}×(n=${n})`.replace(': ', ':')).join(', ') : 'none', offList.reduce((s, [, n]) => s + n, 0) <= all.length * 0.15, '间距落在 4 的倍数上');
  const sections = [...document.querySelectorAll('section, [data-section]')]
    .filter((el) => el.getBoundingClientRect().height < innerHeight * 0.85)
    .map((el) => px(getComputedStyle(el).paddingTop) + px(getComputedStyle(el).marginBottom));
  if (sections.length > 1) add('whitespace', 'scene gaps', sections.slice(0, 8).map((v) => Math.round(v)).join(' / '), Math.min(...sections) >= (innerHeight * 0.06), `桌面场景间距 ≥ 12vh（≈${Math.round(innerHeight * 0.12)}px）`);

  // 4 color: palette size, accent count, contrast
  const cols = new Map();
  for (const el of all) {
    const st = getComputedStyle(el);
    for (const p of ['color', 'backgroundColor', 'borderTopColor']) {
      const c = rgb(st[p]);
      if (!c || st[p].startsWith('rgba(0, 0, 0, 0)')) continue;
      const k = c.join(',');
      cols.set(k, (cols.get(k) || 0) + 1);
    }
  }
  add('color', 'distinct colors', `${cols.size}`, cols.size <= 14, 'token 化，通常 ≤14');
  const sat = [...cols.entries()].filter(([k]) => { const [r, g, b] = k.split(',').map(Number); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx - mn > 40 && mx > 60; });
  add('color', 'saturated colors', sat.map(([k]) => `rgb(${k})`).slice(0, 6).join(' '), sat.length <= 2, '只有一个强调色');

  // Walk every ancestor that paints a background, then composite root→leaf so alpha is honoured
  // (a 6% white wash is not a white background).
  const rgba = (s) => { const m = s.match(/[\d.]+/g); return m ? [ +m[0], +m[1], +m[2], m[3] === undefined ? 1 : +m[3] ] : null; };
  const bgOf = (el) => {
    const chain = [];
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) chain.push(c);
    }
    let base = [255, 255, 255];
    for (const c of chain.reverse()) base = [0, 1, 2].map((i) => c[i] * c[3] + base[i] * (1 - c[3]));
    return base;
  };
  let low = [];
  for (const el of textEls) {
    const st = getComputedStyle(el);
    if (st.webkitTextFillColor === 'rgba(0, 0, 0, 0)' || st.color.includes('0, 0, 0, 0')) continue;
    const fg = rgb(st.color); if (!fg) continue;
    const r = ratio(fg, bgOf(el));
    const large = px(st.fontSize) >= 24 || (px(st.fontSize) >= 18.66 && +st.fontWeight >= 700);
    if (r < (large ? 3 : 4.5)) low.push(`${Math.round(r * 100) / 100}:1 "${el.textContent.trim().slice(0, 18)}"`);
  }
  add('color', 'contrast failures', low.length ? `${low.length} — ${low.slice(0, 3).join(' | ')}` : 'none', low.length === 0, '正文 ≥4.5:1，大字 ≥3:1（背景有图/WebGL 时此项不可信）');

  // 5 motion: how many distinct durations and easings
  const durs = new Map(), eases = new Map();
  for (const el of all) {
    const st = getComputedStyle(el);
    for (const d of st.transitionDuration.split(',').map((s) => s.trim())) if (d && d !== '0s') durs.set(d, (durs.get(d) || 0) + 1);
    for (const e of st.transitionTimingFunction.split(/,(?![^(]*\))/).map((s) => s.trim())) if (e && e !== 'ease') eases.set(e, (eases.get(e) || 0) + 1);
    if (st.animationName !== 'none') { durs.set(`anim:${st.animationDuration}`, 1); eases.set(`anim:${st.animationTimingFunction}`, 1); }
  }
  add('motion', 'durations', [...durs.keys()].slice(0, 10).join(' ') || 'none', durs.size <= 6, '同一族，0.4–1.6s');
  add('motion', 'easings', [...eases.keys()].slice(0, 10).join(' ') || 'none', eases.size <= 4, '一种动效语言');
  const anim = all.filter((el) => { const st = getComputedStyle(el); return st.animationName !== 'none' && (st.animationIterationCount === 'infinite' || parseFloat(st.animationIterationCount) > 1); });
  add('motion', 'looping animations', `${anim.length}`, anim.length <= 2, '循环动画要有理由');

  // 6 hierarchy: what shares the first screen, and how big the primary action is
  const first = all.filter((el) => el.getBoundingClientRect().top < innerHeight && !el.closest('[aria-hidden="true"]'));
  add('hierarchy', 'elements in first viewport', `${first.length}`, first.length <= 40, '首屏只有一个视觉重心');
  const acts = [...document.querySelectorAll('a, button, [role=button]')].filter(visible).map((el) => ({ el, r: el.getBoundingClientRect() }));
  const big = acts.map((a) => Math.round(a.r.width * Math.min(a.r.height, 120))).sort((a, b) => b - a)[0] || 0;
  add('hierarchy', 'largest clickable', `${big}px²`, big > 4000, '主动作在首屏最显眼');
  const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((el) => +el.tagName[1]);
  let skip = null;
  for (let i = 1; i < hs.length; i++) if (hs[i] - hs[i - 1] > 1) skip = `h${hs[i - 1]} → h${hs[i]}`;
  add('hierarchy', 'heading levels', skip ? `skipped: ${skip}` : 'ok', !skip, '不跳级');

  // 7 responsive: overflow and touch targets
  add('responsive', 'horizontal overflow', `${document.documentElement.scrollWidth} vs ${innerWidth}`, document.documentElement.scrollWidth <= innerWidth, 'scrollWidth === innerWidth');
  if (vw < 700) {
    const small = acts.filter((a) => (a.r.width < 44 || a.r.height < 44) && a.r.width > 4).map((a) => `${(a.el.textContent || a.el.getAttribute('aria-label') || a.el.tagName).trim().slice(0, 14)} ${Math.round(a.r.height)}px`);
    add('responsive', 'touch targets < 44px', small.length ? `${small.length} — ${small.slice(0, 4).join(', ')}` : 'none', small.length === 0, '触控目标 ≥44px');
  }

  // 8 micro-interaction: hover state, and whether focus was reset without a replacement
  // Walk grouping rules too: @media / @supports / @layer / @container all hold CSSStyleRules.
  const walk = (rules, out = []) => {
    for (const r of rules) {
      if (r.cssRules && !r.selectorText) { out.push(r); walk(r.cssRules, out); } else out.push(r);
    }
    return out;
  };
  const css = [...document.styleSheets].flatMap((s) => { try { return walk([...s.cssRules]); } catch { return []; } });
  const sel = (r) => r.selectorText || '';
  const hover = css.filter((r) => sel(r).includes(':hover')).length;
  const hoverWrapped = css.filter((r) => r.conditionText && /hover: hover/.test(r.conditionText)).length;
  add('micro-interaction', ':hover rules', `${hover}`, hover > 0, '悬停要有状态');
  add('micro-interaction', 'hover gated by pointer', hover === 0 ? 'n/a' : `${hoverWrapped} media block(s)`, hover === 0 || hoverWrapped > 0, '放进 @media (hover:hover) and (pointer:fine)');
  let reset = 0, fv = 0;
  for (const r of css) {
    if (!r.style) continue;
    if (sel(r).includes(':focus-visible')) fv++;
    if (/focus|^\*$|(^|,\s*)(a|button|input)(\s|,|$)|:hover/.test(sel(r)) && /none|0px|^0$/.test(r.style.outline || r.style.outlineWidth || '')) {
      reset++;
    }
  }
  add('micro-interaction', 'outline reset on focus', `${reset}`, reset === 0, '抹掉 outline 就要给一个替代的焦点环');
  add('micro-interaction', ':focus-visible rules', `${fv}`, fv > 0 || reset === 0, '焦点状态要显式写出来');

  // notes: things a measurement cannot judge
  if (document.querySelector('canvas')) out.notes.push('canvas 存在：文字压在动态背景上的对比度无法测量，按 baseline 第 4 条人工看最亮帧');
  const hidden = textEls.filter((el) => +getComputedStyle(el).opacity === 0).length;
  if (hidden) out.notes.push(`${hidden} 个文字元素 opacity:0（进场未播放的章节属正常，滚完还这样就坏了）`);
  return out;
}, +w);

await browser.close();

const fails = raw.rows.filter((r) => !r.ok);
if (json) {
  console.log(JSON.stringify({ url, viewport: `${w}x${h}`, rows: raw.rows, notes: raw.notes, failed: fails.length }, null, 2));
} else {
  const dim = { typography: '字体', whitespace: '留白', color: '颜色', motion: '动效', hierarchy: '层级', responsive: '响应式', 'micro-interaction': '微交互' };
  let cur = '';
  for (const r of raw.rows) {
    if (r.dim !== cur) { cur = r.dim; console.log(`\n${dim[r.dim] || r.dim}`); }
    console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name.padEnd(26)} ${r.value}${r.ok ? '' : `\n       → ${r.hint}`}`);
  }
  if (raw.notes.length) console.log(`\n需人工判断\n  - ${raw.notes.join('\n  - ')}`);
  console.log(`\n${raw.rows.length} 项，${fails.length} 项不合格`);
}
process.exit(fails.length ? 2 : 0);
