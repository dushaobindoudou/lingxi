#!/usr/bin/env node
// Mirror the verified kitten-v2 model directory into apps/site/public/models/kitten-v2 so the
// Cloudflare deployment serves it at https://lingxi.vyagent.com/models/kitten-v2/.
// The files stay git-ignored; this is the same pinned pack the desktop build bundles.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assetManifest = JSON.parse(readFileSync(join(root, 'apps/lingxi/src/data/kitten-pack-assets.json'), 'utf8'));
const packDir = join(root, 'apps/lingxi/src-tauri', assetManifest.directory);
const siteDir = join(root, 'apps/site/public/models', assetManifest.directory);
const probe = 'catb/assets/cat.json';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const packManifest = JSON.parse(readFileSync(join(root, 'apps/lingxi/src-tauri/src/kitten-pack-legacy.json'), 'utf8'));

function matches(dir) {
  if (!existsSync(join(dir, 'index.html')) || !existsSync(join(dir, probe))) return false;
  if (sha256(readFileSync(join(dir, probe))) !== packManifest[probe]) return false;
  for (const [rel, hash] of Object.entries(packManifest)) {
    if (!existsSync(join(dir, rel)) || sha256(readFileSync(join(dir, rel))) !== hash) return false;
  }
  return true;
}

if (!matches(packDir)) {
  execFileSync(process.execPath, [join(root, 'scripts/prepare-kitten-pack-assets.mjs')], { stdio: 'inherit' });
}
if (!matches(packDir)) throw new Error('Kitten model pack is missing or invalid after preparation');

const stage = siteDir + '.new-' + Date.now();
rmSync(stage, { recursive: true, force: true });
for (const rel of Object.keys(packManifest)) {
  const to = join(stage, rel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(packDir, rel), to);
}
writeFileSync(join(stage, 'manifest.json'), JSON.stringify({
  schemaVersion: 1,
  directory: assetManifest.directory,
  version: assetManifest.version,
  generatedAt: new Date().toISOString(),
  files: packManifest,
  archive: assetManifest.archive,
}, null, 2) + '\n');
rmSync(siteDir, { recursive: true, force: true });
mkdirSync(dirname(siteDir), { recursive: true });
renameSync(stage, siteDir);
console.log(`Site model assets: mirrored ${Object.keys(packManifest).length} files + manifest.json to ${siteDir}`);
