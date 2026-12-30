#!/usr/bin/env node
/**
 * 灵犀 20 秒宣传短片 · 录制脚本
 *
 * 原理：film/index.html 是一个确定性的时间线舞台（window.__seek(t)），
 *      Playwright 逐帧把 1920×1080 / 30fps 的 600 帧截下来，
 *      再用 ffmpeg 合上 music.py 生成的配乐，编码为 H.264 + AAC 的 mp4。
 *
 * 用法（在仓库任意目录执行均可）：
 *   node apps/site/film/render.mjs --lang both
 * 可选参数：
 *   --lang zh|en|both      默认 both
 *   --ffmpeg <path>        默认取环境变量 FFMPEG，否则 PATH 里的 ffmpeg
 *   --out <dir>            默认 apps/site/public/desktop
 *   --fps 30               默认 30
 *   --crf 19               x264 质量，默认 19
 *   --keep-frames          保留中间帧（调试用）
 *
 * 依赖：Node 18+、playwright-core（apps/lingxi 已安装即可）、Chrome、python3（起静态服务）。
 * 配乐：先运行 `python3 apps/site/film/music.py`（需要 numpy）生成 apps/site/film/music.wav。
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const filmDir = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(filmDir, '..');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) {
    const v = process.argv[i + 1];
    return v && !v.startsWith('--') ? v : true;
  }
  return def;
}
const LANG = String(arg('lang', 'both'));
const FPS = Number(arg('fps', 30));
const CRF = String(arg('crf', '19'));
const OUT_DIR = path.resolve(String(arg('out', path.join(siteDir, 'public/desktop'))));
const KEEP = Boolean(arg('keep-frames', false));
const MUSIC = path.join(filmDir, 'music.wav');

function findFfmpeg() {
  const explicit = arg('ffmpeg', process.env.FFMPEG || '');
  if (explicit && explicit !== true && fs.existsSync(explicit)) return explicit;
  return 'ffmpeg';
}
const FFMPEG = findFfmpeg();

function loadPlaywright() {
  const roots = [process.cwd(), path.join(siteDir, '..', 'lingxi'), path.join(siteDir, '..'), siteDir];
  for (const r of roots) {
    try {
      const req = createRequire(path.join(path.resolve(r), '__resolve__.js'));
      return req('playwright-core');
    } catch { /* try next */ }
  }
  throw new Error('找不到 playwright-core：请先在 apps/lingxi 执行 npm install，或在仓库根目录安装。');
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '', err = '';
    p.stdout?.on('data', (d) => { out += d; });
    p.stderr?.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exited ${code}\n${err.slice(-1600)}`))));
  });
}

async function startServer() {
  const port = 5210 + Math.floor(Math.random() * 60);
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', siteDir], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${url}/film/index.html`, { method: 'HEAD' });
      if (r.ok) return { proc, url };
    } catch { /* waiting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error('本地静态服务没有启动成功');
}

async function renderLang(browser, baseUrl, lang) {
  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), `lingxi-film-${lang}-`));
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${baseUrl}/film/index.html?lang=${lang}`, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => window.__ready);
  const meta = await page.evaluate(() => window.__meta);
  const total = Math.round(meta.dur * FPS);
  process.stdout.write(`[${lang}] ${total} 帧 @ ${FPS}fps … `);
  const t0 = Date.now();
  for (let f = 0; f < total; f++) {
    const t = f / FPS;
    await page.evaluate((tt) => window.__seek(tt), t);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95, animations: 'allow' });
    fs.writeFileSync(path.join(framesDir, `f_${String(f).padStart(4, '0')}.jpg`), buf);
    if (f % 150 === 0 && f) process.stdout.write(`${f} `);
  }
  process.stdout.write(`${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
  if (errors.length) console.warn(`[${lang}] page warnings:`, errors.slice(0, 5));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outName = `Lingxi-X-${lang}`;
  const mp4 = path.join(OUT_DIR, `${outName}.mp4`);
  const jpg = path.join(OUT_DIR, `${outName}.jpg`);
  await run(FFMPEG, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-framerate', String(FPS), '-i', path.join(framesDir, 'f_%04d.jpg'),
    '-i', MUSIC,
    '-vf', 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', CRF, '-profile:v', 'high', '-level', '4.1', '-movflags', '+faststart',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-shortest',
    '-metadata', `title=Lingxi · 灵犀 (${lang})`,
    mp4,
  ]);
  // poster: 取主角入场后、标题完整的 2.85s 那一帧，缩到 1440 宽
  const posterFrame = path.join(framesDir, `f_${String(Math.round(2.85 * FPS)).padStart(4, '0')}.jpg`);
  await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', posterFrame, '-vf', 'scale=1440:-2:flags=lanczos', '-q:v', '3', jpg]);
  const mp4Size = fs.statSync(mp4).size / 1024 / 1024;
  console.log(`[${lang}] → ${mp4} (${mp4Size.toFixed(2)} MB), poster ${jpg}`);
  await page.close();
  if (!KEEP) fs.rmSync(framesDir, { recursive: true, force: true });
  else console.log(`[${lang}] frames kept at ${framesDir}`);
}

const main = async () => {
  if (!fs.existsSync(MUSIC)) {
    throw new Error(`缺少配乐 ${MUSIC}：先运行 python3 apps/site/film/music.py`);
  }
  const { chromium } = loadPlaywright();
  const { proc: server, url } = await startServer();
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--font-render-hinting=none'],
  });
  try {
    const langs = LANG === 'both' ? ['zh', 'en'] : [LANG];
    for (const lang of langs) await renderLang(browser, url, lang);
  } finally {
    await browser.close();
    server.kill();
  }
};

main().catch((e) => { console.error(e); process.exit(1); });
