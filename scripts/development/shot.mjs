// Look-dev capture: drives the app harness in headless Chrome over the DevTools protocol and
// saves a PNG. Zero dependencies - Node 22's global WebSocket talks CDP directly, so nothing
// has to be installed into the repo to look at the cat.
//
//   node scripts/development/shot.mjs --url "http://127.0.0.1:1420/app-harness.html?style=realistic&still=1" \
//        --out reviews/lookdev/baseline.png --width 900 --height 700
//
// --ready <js>  polled until it evaluates truthy (default: the harness's first frame)
// --settle <ms> quiet time after ready, before the shot (default 1500)
// --eval <js>   run once, after settle, before the shot (its JSON result is printed)
// --dpr <n>     device pixel ratio (default 2, as the app runs on a Retina desktop)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith('--')) args[a.slice(2)] = true;
  else { args[a.slice(2)] = next; i++; }
}
const url = args.url;
const out = args.out;
if (!url || (!out && !args.shots)) { console.error('usage: shot.mjs --url <url> (--out <png> | --shots \'[{"out":"a.png"}]\') [--width 900] [--height 700] [--dpr 2] [--ready <js>] [--settle 1500] [--eval <js>] [--log]'); process.exit(2); }
const width = Number(args.width ?? 900), height = Number(args.height ?? 700), dpr = Number(args.dpr ?? 2);
const settle = Number(args.settle ?? 1500);
const readyExpr = args.ready ?? "document.getElementById('log')?.textContent.includes('first frame ok')";
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = mkdtempSync(join(tmpdir(), 'lingxi-shot-'));
// A fixed port: with --remote-debugging-port=0 this Chrome build does not report its endpoint.
const port = 9300 + (process.pid % 500);
// --no-sandbox: this script only ever loads 127.0.0.1, and Chrome's own nested sandbox cannot
// initialise inside an already-sandboxed dev shell. Set LINGXI_SHOT_SANDBOX=1 to keep it.
const sandbox = process.env.LINGXI_SHOT_SANDBOX === '1' ? [] : ['--no-sandbox'];

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--window-size=${width},${height}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--force-device-scale-factor=' + dpr, ...sandbox, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wsUrl = await new Promise((ok, fail) => {
  let buf = '';
  const timer = setTimeout(() => fail(new Error('Chrome never reported a DevTools endpoint:\n' + buf.slice(-2000))), 30000);
  chrome.stderr.on('data', (d) => {
    buf += d.toString();
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) { clearTimeout(timer); ok(m[1]); }
  });
  chrome.on('exit', (code) => { clearTimeout(timer); fail(new Error(`Chrome exited (${code}) before listening:\n${buf}`)); });
});

const ws = new WebSocket(wsUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('cannot open the DevTools socket')); });

let seq = 0;
const pending = new Map();
const problems = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id != null && pending.has(msg.id)) {
    const { ok, fail } = pending.get(msg.id); pending.delete(msg.id);
    if (msg.error) fail(new Error(`${msg.error.message}`)); else ok(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    problems.push(`exception: ${d.exception?.description ?? d.text}`);
  } else if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
    problems.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  }
};
const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
  const id = ++seq;
  pending.set(id, { ok, fail });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false }, sessionId);
await send('Page.navigate', { url }, sessionId);

const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
};

const deadline = Date.now() + Number(args.timeout ?? 90000);
let ready = false;
while (Date.now() < deadline) {
  try { if (await evaluate(`!!(${readyExpr})`)) { ready = true; break; } } catch { /* the page is still booting */ }
  await new Promise((r) => setTimeout(r, 400));
}
if (!ready) {
  console.error(`never became ready: ${readyExpr}`);
  try { console.error('harness log:\n' + await evaluate("document.getElementById('log')?.textContent ?? document.body.innerText")); }
  catch (e) { console.error('could not read the page: ' + e.message); }
  for (const p of problems.slice(0, 20)) console.error('  ' + p);
  chrome.kill(); process.exit(1);
}
await new Promise((r) => setTimeout(r, settle));
if (args.eval) console.log('eval:', JSON.stringify(await evaluate(String(args.eval))));

// --shots '<json>': [{ "eval": "<js>", "settle": <ms>, "out": "<png>" }, ...] - several frames from ONE page
// load (the model alone is 26 MB and the groom 79 MB, so reloading per frame is the slow part).
const shots = args.shots ? JSON.parse(String(args.shots)) : [{ out }];
const shoot = async (name) => {
  // A heavy frame (the cat filling the window draws several times the strands) can leave the compositor with
  // nothing to hand back; ask again rather than losing the whole run.
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
      writeFileSync(resolve(name), Buffer.from(png.data, 'base64'));
      console.log(`wrote ${name} (${width}x${height} @${dpr}x)`);
      return;
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 4000)); }
  }
  throw last;
};
for (const step of shots) {
  if (step.eval) {
    const value = await evaluate(step.eval);
    if (value !== undefined && value !== null) console.log(`eval ${step.out ?? ''}:`, JSON.stringify(value));
  }
  await new Promise((r) => setTimeout(r, Number(step.settle ?? settle)));
  if (step.out) await shoot(step.out);
}
if (args.log) console.log('harness log:\n' + await evaluate("document.getElementById('log')?.textContent ?? ''"));
if (problems.length) { console.log('page problems:'); for (const p of problems.slice(0, 20)) console.log('  ' + p); }
ws.close();
chrome.kill();
await new Promise((r) => setTimeout(r, 300));
try { rmSync(profile, { recursive: true, force: true }); } catch { /* the profile is disposable */ }
