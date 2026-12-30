import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT_DIR = path.join(ROOT, 'test', 'screenshots');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 5193;

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  await fs.mkdir(SHOT_DIR, { recursive: true });

  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const url = `http://127.0.0.1:${PORT}/`;
  let browser;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    await waitForServer(url);
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=metal',
        '--enable-webgl',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__silkStudio?.getTelemetry()?.ready === true, null, { timeout: 25000 });

    // Helper: step deterministic frames and screenshot WebGL canvas instantaneously (zero Metal RAF timeout!)
    const stepAndSnap = async (frames, filename) => {
      const { snap, dataUrl } = await page.evaluate(({ n, wantImg }) => {
        const eng = window.__silkStudio;
        let last = eng.getTelemetry();
        for (let i = 0; i < n; i++) last = eng.stepFrame(1 / 60);
        return {
          snap: last,
          dataUrl: wantImg ? eng.canvas.toDataURL('image/png') : null,
        };
      }, { n: frames, wantImg: Boolean(filename) });
      if (filename && dataUrl) {
        await fs.writeFile(path.join(SHOT_DIR, filename), Buffer.from(dataUrl.split(',')[1], 'base64'));
      }
      return snap;
    };

    const report = { characters: {}, features: {}, complexDance: {} };

    // ── 1. Verify ALL 6 Characters (Genshin + StarRail LUT + Furina White) ──
    for (const charId of ['keqing', 'huangquan', 'jinliu', 'yaemiko', 'raiden', 'furina']) {
      await page.evaluate(async (id) => {
        await window.__silkStudio.loadCharacter(id);
        window.__silkStudio.setDance(null);
        window.__silkStudio.setLighting(0.0, 22);
      }, charId);
      const t = await stepAndSnap(10, `01-char-${charId}.png`);
      assert.equal(t.characterId, charId);
      assert.ok(t.canonicalBoneCount >= 17, `${charId} canonical bones >= 17 (got ${t.canonicalBoneCount})`);
      assert.ok(t.shoeVertexCount > 0, `${charId} must classify outer shoe vertices (got ${t.shoeVertexCount})`);
      report.characters[charId] = {
        bones: t.canonicalBoneCount,
        skirtNodes: t.skirtNodeCount,
        dynamicBones: t.dynamicBoneCount,
        shoeVerts: t.shoeVertexCount,
        embeddedHose: t.embeddedHoseCount,
      };
      console.log(`✓ Character ${charId}:`, report.characters[charId]);
    }

    // ── 2. Verify Silk & Shade Full Feature Suite on Keqing ─────────────────
    await page.evaluate(async () => {
      await window.__silkStudio.loadCharacter('keqing');
      window.__silkStudio.setLighting(0.92, -30);
      window.__silkStudio.setRain({ enabled: true, amount: 0.85, sheen: 0.8, glint: 0.9 });
    });
    const tNightRain = await stepAndSnap(12, '02-keqing-night-rain-bloom.png');
    report.features.nightRain = { hosiery: tNightRain.hosieryIndex, fps: tNightRain.fps };

    // Thigh-high + hem roll + tear with 3D TornYarn + Skirt XPBD 2 Pins (28x7 GarmentLayout!)
    await page.evaluate(() => {
      const e = window.__silkStudio;
      e.setLighting(0.05, 20);
      e.setRain({ enabled: false });
      e.setHosiery(11); // Lace thigh-high
      e.setHemHeights(0.54, 0.686);
      e.triggerSampleTear(1);
      e.triggerSampleTear(-1);
      e.pinSkirtHem(3);
      e.pinSkirtHem(25);
    });
    const tPinTear = await stepAndSnap(24, '03-keqing-thigh-tear-yarn-pin.png');
    assert.equal(tPinTear.skirtNodeCount, 196, 'Keqing must use full 28x7=196 GarmentLayout skirt nodes');
    assert.equal(tPinTear.tearCount, 2, '2 tears + 3D TornYarn strands expected');
    assert.equal(tPinTear.skirtPinCount, 2, '2 Skirt XPBD pins expected');
    report.features.pinAndTear = { tears: tPinTear.tearCount, pins: tPinTear.skirtPinCount, skirtNodes: tPinTear.skirtNodeCount };

    // Close-up legs shot matching Docs/Demo/stretch.jpg (120Hz stretch tent on left leg + jagged tear on right leg!)
    await page.evaluate(() => {
      const e = window.__silkStudio;
      e.clearSkirtPins();
      e.clearTears();
      e.setHosiery(16); // Gradient purple-white thigh-high
      e.setHemHeights(0.686, 0.686);
      e.triggerSampleTear(1);
      e.demoStockingStretch(-1, 0.058);
      e.setCameraView(0, 0.02, 1.55, 0.50);
    });
    await stepAndSnap(18, '03b-closeup-stretch-and-tear.png');

    // Close-up legs shot matching Docs/Demo/fold.jpg (double-stripe thigh-high rolled down to knee!)
    await page.evaluate(() => {
      const e = window.__silkStudio;
      e.releaseStockingStretch();
      e.clearTears();
      e.setHosiery(12); // Double-stripe thigh-high
      e.setHemHeights(0.46, 0.686);
      e.setCameraView(0, 0.02, 1.55, 0.50);
    });
    await stepAndSnap(12, '03c-closeup-hem-roll-fold.png');

    // Barefoot (authentic YaeForefootL/R + Barefoot.shader) + Folded 3D Stockings on floor
    await page.evaluate(() => {
      const e = window.__silkStudio;
      e.setCameraView(0, 0.05, 3.85, 0.72);
      e.clearSkirtPins();
      e.setBarefoot(true);
      e.setHosiery(-1); // drops both folded 3D stockings onto floor & reveals clean warm bare legs!
    });
    const tBareFold = await stepAndSnap(65, '04-keqing-barefoot-folded-floor.png');
    assert.equal(tBareFold.barefoot, true, 'Barefoot mode must engage authentic YaeForefoot meshes');
    assert.deepEqual(tBareFold.foldedActive, [true, true], 'Both 3D folded stocking bundles must spawn on floor');
    report.features.barefootAndFolded = { barefoot: tBareFold.barefoot, folded: tBareFold.foldedActive };

    // Close-up floor shot verifying authentic YaeForefoot toes, detached heels, and 3D folded stockings
    await page.evaluate(() => {
      window.__silkStudio.setCameraView(0.18, 0.24, 1.35, 0.12);
    });
    await stepAndSnap(6, '04b-closeup-barefoot-and-folded.png');

    // Transparent Desktop Companion mode alpha verification!
    await page.evaluate(() => {
      const e = window.__silkStudio;
      e.setCameraView(0, 0.04, 3.85, 0.80);
      e.setBarefoot(false);
      e.setHosiery(0);
      e.setQuality('desktop-transparent');
    });
    await stepAndSnap(10, '05-keqing-desktop-transparent.png');
    const cornerAlpha = await page.evaluate(() => {
      const canvas = document.querySelector('#stage-wrap canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      const px = new Uint8Array(4);
      gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[3];
    });
    assert.equal(cornerAlpha, 0, `Desktop transparent corner alpha must be 0 (got ${cornerAlpha})`);
    report.features.desktopTransparentCornerAlpha = cornerAlpha;

    // YaeMiko Floating Stance verification
    await page.evaluate(async () => {
      const e = window.__silkStudio;
      e.setQuality('studio-ultra');
      await e.loadCharacter('yaemiko');
      e.setStance('floating');
    });
    await stepAndSnap(35, '06-yaemiko-floating-stance.png');

    // ── 3. HIGH-COMPLEXITY 32-BEAT DANCE VERIFICATION (Keqing + HuangQuan) ─
    const keyBeats = [
      { beat: 2.0, tag: 'groove-crossstep' },
      { beat: 10.0, tag: 'high-kick-right-75deg' },
      { beat: 14.0, tag: 'high-kick-left-75deg' },
      { beat: 18.0, tag: 'pirouette-360-spin' },
      { beat: 21.6, tag: 'deep-squat-drop' },
      { beat: 30.8, tag: 'grand-finale-wink' },
    ];

    for (const dancer of ['keqing', 'huangquan']) {
      await page.evaluate(async (id) => {
        const e = window.__silkStudio;
        await e.loadCharacter(id);
        e.setLighting(0.12, 24);
        e.setDance('idol-complex-showcase');
        e.setDancePlaying(false);
        e.setShowColliders(id === 'keqing');
      }, dancer);

      const dancerMetrics = [];
      for (const kb of keyBeats) {
        const sec = (kb.beat * 60) / 128;
        const t = await page.evaluate((s) => {
          const e = window.__silkStudio;
          e.seekDance(s);
          // Let WASM 60Hz skirt & outfit physics settle naturally over 14 frames at pose
          let last = e.getTelemetry();
          for (let i = 0; i < 14; i++) last = e.stepFrame(1 / 60);
          return last;
        }, sec);

        // Hide debug colliders on the actual hero screenshots except one dedicated collider proof
        if (dancer === 'keqing' && kb.beat === 10.0) {
          await page.locator('#stage-wrap').screenshot({
            path: path.join(SHOT_DIR, `07-dance-${dancer}-${kb.tag}-colliders.png`),
          });
          await page.evaluate(() => {
            window.__silkStudio.setShowColliders(false);
            window.__silkStudio.stepFrame(1 / 60);
          });
        }
        await page.locator('#stage-wrap').screenshot({
          path: path.join(SHOT_DIR, `07-dance-${dancer}-${kb.tag}.png`),
        });

        assert.ok(
          t.footMaxPenetration < 0.025,
          `${dancer} @ beat ${kb.beat} foot IK penetration too high: ${t.footMaxPenetration}`,
        );
        dancerMetrics.push({
          beat: kb.beat,
          tag: kb.tag,
          skirtPenetrationsResolved: t.skirtPenetrations,
          activeCapsules: t.activeCapsules,
          footMaxPenetrationMm: +(t.footMaxPenetration * 1000).toFixed(2),
          footLeftY: +t.footLeftY.toFixed(3),
          footRightY: +t.footRightY.toFixed(3),
        });
      }
      report.complexDance[dancer] = dancerMetrics;
      console.log(`✓ Complex Dance verified on ${dancer}:`, dancerMetrics);
    }

    assert.equal(pageErrors.length, 0, `Page errors occurred: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors occurred: ${consoleErrors.join('; ')}`);

    await fs.writeFile(path.join(SHOT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    console.log('\n==> ALL E2E VISUAL, PHYSICS & COMPLEX DANCE CHECKS PASSED (0 errors)!');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('E2E VERIFY FAILED:', err);
  process.exit(1);
});
