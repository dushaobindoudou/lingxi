import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The landing page and playground run the app's real cats: they import apps/lingxi/src/renderer.ts
// and packages/life-engine directly. Those resolve `three` from apps/lingxi/node_modules, and the
// site's own code never imports three, so there is exactly one copy in the bundle.
export default defineConfig({
  server: {
    host: '127.0.0.1',
    fs: { allow: ['../..'] },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 8192,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        playground: resolve(__dirname, 'playground/index.html'),
      },
    },
  },
});
