// Opt-in development only. No mirrored assets in public/, dist or the app package.
// Run an isolated local WebGPU page and return one frame per desktop request.
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const wardrobe = fileURLToPath(new URL('../../../3d-cat-run/megyo-wardrobe/', import.meta.url));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function openKitten(root = wardrobe) {
  if (!existsSync(join(root, 'catb/assets/cat.bin'))) throw Error('找不到本地奶猫模型，请检查 LINGXI_WARDROBE');
  const browser = await chromium.launch({
    executablePath: process.env.LINGXI_CHROME || chrome, chromiumSandbox: true,
    args: ['--mute-audio'], timeout: 30000,
  });
  try {
    const page = await browser.newPage({ viewport: {width: 576, height: 384}, serviceWorkers: 'block' });
    page.on('pageerror', error => console.warn('[kitten] page', error.message));
    // Virtual origin. Only the local model, its modules and maps can be fetched.
    const origin = 'http://127.0.0.1:8917';
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      const name = url.pathname.slice(1) || 'index.html';
      if(url.origin === origin && name==='lingxi-player.js') return route.fulfill({path:fileURLToPath(new URL('./src-tauri/src/kitten-player.js',import.meta.url))});
      if (url.origin !== origin || !/^(?:index\.html|[\w.-]+\.(?:js|json)|(?:catb\/)?assets\/[\w.-]+\.(?:json|bin|avif)|icons\/[\w.-]+\.png)$/.test(name))
        return route.abort();
      return route.fulfill({path: join(root, name)}).catch(() => route.abort().catch(() => {}));
    });
    await page.goto(origin + '/?cat=lingxi&desktop=1&look=film&paused=1&pose=full&testDriver=1', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.__catToy?.ready || !document.querySelector('#error')?.hidden, null, { timeout: 75000, polling: 200 });
    const init = await page.evaluate(async moduleUrl => {
      const cat = window.__catToy;
      if (!cat?.desktop) throw Error(document.querySelector('#error')?.innerText || '原型缺少透明桌面模式');
      window.applyKitten=(await import(moduleUrl)).drive(cat);
      await cat.frames(5);
      if (cat.errors.length) throw Error(cat.errors[0]);
      return cat.info;
    },origin+'/lingxi-player.js');
    console.log('[kitten] WebGPU ready', init);
    return {
      info: init,
      close: () => browser.close(),
      async frame(input) {
        const {data,part} = await page.evaluate(async input => {
          const cat = window.__catToy, {dt}=input;
          window.applyKitten(input);
          // Request the snapshot in the same task as submit, before the WebGPU
          // canvas is presented. A snapshot after a later RAF can be empty.
          const submitted = cat.frames(1, dt);
          const data = document.getElementById('view').toDataURL('image/png');
          await submitted;
          if (cat.errors.length) throw Error(cat.errors[0]);
          return {data, part:cat.pet.part};
        }, input);
        return { bytes:Buffer.from(data.split(',')[1], 'base64'), part };
      }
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
      let running, idle, busy = false;
      const stop = () => {
        clearTimeout(idle);
        const old = running;
        running = null;
        old?.then(cat => cat.close()).catch(() => {});
      };
      server.httpServer?.once('close', stop);
      server.middlewares.use('/__kitten/frame', async (req, res) => {
        const host = req.headers.host;
        if (req.method !== 'POST' || !/^(localhost|127\.0\.0\.1):\d+$/.test(host) ||
            req.headers.origin !== 'http://' + host || req.headers['x-lingxi-preview'] !== '1') {
          res.writeHead(403).end(); return;
        }
        if (busy) { res.writeHead(429).end(); return; }
        const args = new URL(req.url, 'http://' + host).searchParams;
        const coat = args.get('coat');
        const input = {x:Number(args.get('x')), y:Number(args.get('y')), dt:Number(args.get('dt')), coat, nap:args.get('nap') === '1'};
        if (![input.x,input.y,input.dt].every(Number.isFinite) || input.dt <= 0 || input.dt > 0.125 ||
            !/^(lingxi|[0-9]|[12]\d|3[0-5])$/.test(coat)) { res.writeHead(400).end(); return; }
        busy = true;
        clearTimeout(idle);
        let watchdog;
        try {
          let raw='';
          for await(const chunk of req){raw+=chunk;if(raw.length>16000)throw Error('Invalid motion');}
          const {offsets,face,blink,walk,elevation}=JSON.parse(raw||'{}');
          Object.assign(input,{offsets,face,blink,walk,elevation});
          const timeout = running ? 10000 : 95000;
          running ??= openKitten(process.env.LINGXI_WARDROBE);
          const result = await Promise.race([
            running.then(cat => cat.frame(input)),
            new Promise((_, reject) => { watchdog = setTimeout(() => reject(Error('奶猫渲染超时')), timeout); })
          ]);
          res.writeHead(200, {'content-type':'image/png', 'cache-control':'no-store', 'x-kitten-touch':result.part || ''});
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
  };
}
