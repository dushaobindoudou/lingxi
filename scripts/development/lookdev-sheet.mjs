// Contact sheet for a look-dev sweep: lays reviews/lookdev/<tag>-<n>.png side by side, labelled with the patch
// that produced each one, and writes one PNG to look at.
//
//   node scripts/development/lookdev-sheet.mjs keys '[{"keyIntensity":2.4},{"keyIntensity":4}]' /tmp/keys.png
import { readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const tag = process.argv[2] ?? 'sweep';
const patches = JSON.parse(process.argv[3] ?? '[{}]');
const out = resolve(process.argv[4] ?? `/tmp/${tag}-sheet.png`);
const dir = resolve('reviews/lookdev');
const files = readdirSync(dir).filter((f) => new RegExp(`^${tag}-\\d+\\.png$`).test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (!files.length) { console.error(`no frames for "${tag}" in ${dir}`); process.exit(1); }

const cells = files.map((f, i) => {
  const p = patches[i] ?? {};
  const label = Object.keys(p).length ? Object.entries(p).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`).join('  ') : 'preset';
  // The cat sits in the middle of a 900x700 frame; crop to it so each cell shows the coat rather than the page.
  return `<figure style="margin:0"><div style="aspect-ratio:1/1;overflow:hidden;border-radius:6px"><img src="file://${join(dir, f)}" style="width:100%;height:100%;object-fit:cover;object-position:50% 42%;display:block"></div><figcaption style="padding:6px 2px;font:12px ui-monospace,monospace;color:#cfd8e3">${i} · ${label}</figcaption></figure>`;
}).join('');
const columns = Math.min(2, files.length);
const html = `<body style="margin:0;background:#15181d;padding:10px"><div style="display:grid;grid-template-columns:repeat(${columns},1fr);gap:10px">${cells}</div></body>`;

const page = join(mkdtempSync(join(tmpdir(), 'lingxi-sheet-')), 'sheet.html');
writeFileSync(page, html);
const child = spawn(process.execPath, [resolve('scripts/development/shot.mjs'), '--url', `file://${page}`, '--out', out,
  '--width', '900', '--height', String(Math.ceil(files.length / columns) * 480 + 20), '--dpr', '1',
  '--ready', 'document.images.length > 0 && [...document.images].every((i) => i.complete)', '--settle', '600'], { stdio: 'inherit' });
child.on('exit', (code) => { try { rmSync(page, { force: true }); } catch { /* disposable */ } process.exit(code ?? 1); });
