import { defineConfig } from "vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { fileURLToPath, URL } from "node:url";
// @ts-expect-error build-time Node module, kept outside the browser sources
import { copyVoicePack } from "../../scripts/copy-voice-pack.mjs";
const host = process.env.TAURI_DEV_HOST;
const resolve = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// public/ is dev-only (publicDir: false on build), so the human companion GLBs and kitten coat
// thumbnails need their own explicit copy step - same idea as the voice pack below.
//
// Lightweight companion UI assets (avatars, prebaked .pcloud silhouettes, weave atlases,
// hosiery thumbs, sfx — ~1.5 MB total) always ship inside the app so all 6 partners and
// 3D particle morphs work on frame 0.
// Large GLB binaries (~74 MB) are hosted on https://lingxi.vyagent.com/models/human-models/
// and auto-synced incrementally on first launch (keeping installer small and Rust LTO fast).
// Set LINGXI_INCLUDE_THIRD_PARTY=1 to additionally embed the 6 GLB files inside dist/.
const includeBundledGlbs = process.env.LINGXI_INCLUDE_THIRD_PARTY === "1";
// Keep humanoid companion UI enabled even for slim builds so post-install auto-sync unlocks
// every companion seamlessly. Set LINGXI_DISABLE_HUMAN_MODELS=1 to hide humanoid UI entirely.
const enableHumanModelsUi = process.env.LINGXI_DISABLE_HUMAN_MODELS !== "1";

async function copyHumanModels(dist: string): Promise<void> {
  const fs = await import("node:fs");
  const source = resolve("public/human-models");
  if (!fs.existsSync(source)) {
    console.warn("[human-models] public/human-models is missing; app will auto-sync from lingxi.vyagent.com");
    return;
  }
  const destination = resolve("dist/human-models");
  fs.mkdirSync(destination, { recursive: true });
  for (const name of fs.readdirSync(source)) {
    if (name.endsWith(".glb")) {
      if (includeBundledGlbs) fs.copyFileSync(`${source}/${name}`, `${destination}/${name}`);
    } else if (name.endsWith(".png") || name.endsWith(".webp")) {
      fs.copyFileSync(`${source}/${name}`, `${destination}/${name}`);
    }
  }
  for (const sub of ["avatars", "hosiery", "sfx", "clouds"]) {
    const subSrc = `${source}/${sub}`;
    const subDst = `${destination}/${sub}`;
    if (fs.existsSync(subSrc)) {
      fs.mkdirSync(subDst, { recursive: true });
      for (const name of fs.readdirSync(subSrc)) {
        if (sub === "clouds" ? name.endsWith(".pcloud") : name.endsWith(".png") || name.endsWith(".webp") || name.endsWith(".wav") || name.endsWith(".ogg") || name.endsWith(".mp3")) {
          fs.copyFileSync(`${subSrc}/${name}`, `${subDst}/${name}`);
        }
      }
    }
  }
  if (!includeBundledGlbs) {
    console.log("[human-models] bundled lightweight UI/clouds/avatars; 6 GLBs auto-sync from lingxi.vyagent.com on launch");
  }
}

async function copyKittenCoats(dist: string): Promise<void> {
  const fs = await import("node:fs");
  const source = resolve("public/kitten-coats");
  if (!fs.existsSync(source)) return;
  const destination = resolve("dist/kitten-coats");
  fs.mkdirSync(destination, { recursive: true });
  for (const name of fs.readdirSync(source)) {
    if (name.endsWith(".webp") || name.endsWith(".png")) {
      fs.copyFileSync(`${source}/${name}`, `${destination}/${name}`);
    }
  }
}

// https://vite.dev/config/
export default defineConfig(async ({ command }) => ({
  // Local look-dev files in public/ must never enter a release bundle.
  define: { 'import.meta.env.LINGXI_PRIVATE_MODELS': JSON.stringify(command === 'serve' || enableHumanModelsUi) },
  publicDir: command === "build" ? false : "public",
  plugins: [
    // @ts-expect-error local Node-only preview plugin
    command === 'serve' && process.env.VITE_LINGXI_KITTEN === '1' && (await import('./kitten-bridge.mjs')).kittenPlugin(),
    {
    name: "production-cat-assets",
    apply: "build",
    async closeBundle() {
      const dist = resolve("dist");
      copyVoicePack(dist);
      await copyHumanModels(dist);
      await copyKittenCoats(dist);
    },
  }],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    // Loopback, but IPv4 loopback specifically - NOT Vite's `false`/"localhost" default.
    //
    // `localhost` is resolved, and on a machine whose resolver returns ::1 first that binds
    // [::1]:1420 and nothing else. Everything that reaches the dev server by name still works
    // (Tauri's devUrl, a browser opening /probe-gait.html) because those fall back across
    // addresses - but anything naming 127.0.0.1 gets connection-refused with no second address
    // to try, and an HTTP proxy in the environment (http_proxy pointing at a local Clash-style
    // listener is the common case) connects over IPv4 and answers 502 for the dev server while
    // every other local port works.
    //
    // Binding 127.0.0.1 is strictly wider: a name still resolves to ::1 first, fails, and falls
    // back to this - so `localhost:1420` keeps working - while the literal 127.0.0.1 now works
    // too. `true`/0.0.0.0 would also fix it but puts the dev server on the LAN, which is not a
    // trade a desktop pet's build needs to make. TAURI_DEV_HOST still overrides for the
    // real-device case, which is the one time reaching it from off-machine is the point.
    host: host || '127.0.0.1',
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
    fs: {
      // the frontend imports shared logic from ../../packages/* (life engine, the
      // desktop-host contract types) which sit outside this app's own directory -
      // Vite's default fs.allow only covers the app root, so widen it to the repo.
      allow: ["../.."],
    },
  },
  build: {
    rollupOptions: {
      // Only product windows ship. Vite still serves debug/probe HTML during development.
      input: {
        main: resolve("index.html"),
        management: resolve("management.html"),
      },
    },
  },
}));
