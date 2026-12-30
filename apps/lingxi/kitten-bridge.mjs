// Opt-in development only. No mirrored assets in public/, dist or the app package.
// Run an isolated local WebGPU page and return one frame per desktop request.
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const wardrobe = fileURLToPath(new URL('../../../3d-cat-run/megyo-wardrobe/', import.meta.url));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const VALID_MODELS = new Set(['lingxi', 'a', 'b', 'c', 'e']);

function pageUrlFor(origin, model) {
  const params = new URLSearchParams({
    cat: model,
    desktop: '1',
    look: 'film',
    paused: '1',
    testDriver: '1',
  });
  if (model === 'lingxi') params.set('pose', 'full');
  return `${origin}/?${params}`;
}

export async function openKitten(root = wardrobe, initialModel = 'lingxi') {
  if (!existsSync(join(root, 'catb/assets/cat.bin'))) throw Error('找不到本地奶猫模型，请检查 LINGXI_WARDROBE');
  const browser = await chromium.launch({
    executablePath: process.env.LINGXI_CHROME || chrome,
    chromiumSandbox: true,
    args: ['--mute-audio'],
    timeout: 30000,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 576, height: 384 }, serviceWorkers: 'block' });
    page.on('pageerror', error => console.warn('[kitten] page', error.message));
    // Virtual origin. Only the local model, its modules and maps can be fetched.
    const origin = 'http://127.0.0.1:8917';
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      const name = url.pathname.slice(1) || 'index.html';
      if (url.origin === origin && name === 'lingxi-player.js') {
        return route.fulfill({ path: fileURLToPath(new URL('./src-tauri/src/kitten-player.js', import.meta.url)) });
      }
      if (
        url.origin !== origin
        || !/^(?:index\.html|[\w.-]+\.(?:js|json)|(?:cat[bce]\/)?assets\/[\w.-]+\.(?:json|bin|avif)|icons\/[\w.-]+\.(?:png|avif))$/.test(name)
      ) {
        return route.abort();
      }
      return route.fulfill({ path: join(root, name) }).catch(() => route.abort().catch(() => {}));
    });

    let activeModel = '';
    async function loadModel(model) {
      const next = VALID_MODELS.has(model) ? model : 'lingxi';
      await page.goto(pageUrlFor(origin, next), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => window.__catToy?.ready || !document.querySelector('#error')?.hidden,
        null,
        { timeout: 75000, polling: 200 },
      );
      const init = await page.evaluate(async moduleUrl => {
        const cat = window.__catToy;
        if (!cat?.desktop) throw Error(document.querySelector('#error')?.innerText || '原型缺少透明桌面模式');
        window.applyKitten = (await import(moduleUrl)).drive(cat);
        await cat.frames(5);
        if (cat.errors.length) throw Error(cat.errors[0]);
        return cat.info;
      }, origin + '/lingxi-player.js');
      activeModel = next;
      console.log('[kitten] WebGPU ready', next, init);
      return init;
    }

    const info = await loadModel(initialModel);
    return {
      info,
      get model() { return activeModel; },
      close: () => browser.close(),
      async frame(input) {
        const wantedModel = VALID_MODELS.has(input.model) ? input.model : 'lingxi';
        if (wantedModel !== activeModel) await loadModel(wantedModel);
        const { data, part } = await page.evaluate(async input => {
          const cat = window.__catToy;
          const { dt } = input;
          if (input.preview) {
            const view = document.getElementById('view');
            view.style.width = '1296px';
            view.style.height = '864px';
          }
          window.applyKitten(input);
          // Request the snapshot in the same task as submit, before the WebGPU
          // canvas is presented. A snapshot after a later RAF can be empty.
          const submitted = cat.frames(1, dt);
          const data = document.getElementById('view').toDataURL('image/png');
          await submitted;
          if (cat.errors.length) throw Error(cat.errors[0]);
          return { data, part: cat.pet.part };
        }, input);
        return { bytes: Buffer.from(data.split(',')[1], 'base64'), part };
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export function kittenPlugin() {
  return {
    name: 'lingxi-local-kitten',
    apply: 'serve',
    configureServer(server) {
      for (const preview of [false, true]) {
        let running, idle, busy = false;
        const stop = () => {
          clearTimeout(idle);
          const old = running;
          running = null;
          old?.then(cat => cat.close()).catch(() => {});
        };
        server.httpServer?.once('close', stop);
        server.middlewares.use(preview ? '/__kitten/preview' : '/__kitten/frame', async (req, res) => {
          const host = req.headers.host;
          if (
            req.method !== 'POST'
            || !/^(localhost|127\.0\.0\.1):\d+$/.test(host)
            || req.headers.origin !== 'http://' + host
            || req.headers['x-lingxi-preview'] !== '1'
          ) {
            res.writeHead(403).end();
            return;
          }
          if (busy) { res.writeHead(429).end(); return; }
          const args = new URL(req.url, 'http://' + host).searchParams;
          const coat = args.get('coat') || 'lingxi';
          const model = args.get('model') || 'lingxi';
          const input = {
            x: Number(args.get('x')),
            y: Number(args.get('y')),
            dt: Number(args.get('dt')),
            model,
            coat,
            nap: args.get('nap') === '1',
          };
          if (
            ![input.x, input.y, input.dt].every(Number.isFinite)
            || input.dt <= 0
            || input.dt > 0.125
            || !VALID_MODELS.has(model)
            || !/^(lingxi|original|[0-9]|[12]\d|3[0-5])$/.test(coat)
          ) {
            res.writeHead(400).end();
            return;
          }
          busy = true;
          clearTimeout(idle);
          let watchdog;
          try {
            let raw = '';
            for await (const chunk of req) {
              raw += chunk;
              if (raw.length > 16000) throw Error('Invalid motion');
            }
            const { petting, offsets, face, blink, voiceOpen, action, walk, travel, gait, speed, turn, heading, turnHeading, dragged, elevation, toyMode, toyDrawLocal, toyActive, toyTap } = JSON.parse(raw || '{}');
            Object.assign(input, { preview, petting, offsets, face, blink, voiceOpen, action, walk, travel, gait, speed, turn, heading, turnHeading, dragged, elevation, toyMode, toyDrawLocal, toyActive, toyTap });
            const current = running ? await running : null;
            const switching = current && current.model !== model;
            const timeout = !current || switching ? 95000 : 10000;
            running ??= openKitten(process.env.LINGXI_WARDROBE, model);
            const result = await Promise.race([
              running.then(cat => cat.frame(input)),
              new Promise((_, reject) => {
                watchdog = setTimeout(() => reject(Error('奶猫渲染超时')), timeout);
              }),
            ]);
            res.writeHead(200, {
              'content-type': 'image/png',
              'cache-control': 'no-store',
              'x-kitten-touch': result.part || '',
            });
            res.end(result.bytes);
          } catch (error) {
            stop();
            console.error('[kitten]', error.message);
            res.writeHead(503).end('奶猫渲染失败，请检查开发终端');
          } finally {
            clearTimeout(watchdog);
            busy = false;
            idle = setTimeout(stop, 15000);
          }
        });
      }
    },
  };
}
