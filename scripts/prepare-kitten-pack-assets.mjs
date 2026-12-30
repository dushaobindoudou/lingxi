#!/usr/bin/env node
// Build-time model asset preparation: download/verify the pinned kitten-v2 pack and stage it
// under apps/lingxi/src-tauri/kitten-v2 so Tauri bundles it into Resources/kitten-v2.
// Standalone .app builds then load the model offline; a user-supplied app-config pack still wins.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'apps/lingxi/src/data/kitten-pack-assets.json'), 'utf8'));
const target = join(root, 'apps/lingxi/src-tauri', manifest.directory);
const probe = 'catb/assets/cat.json';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifests = ['kitten-pack.json', 'kitten-pack-legacy.json'].map((name) =>
  JSON.parse(readFileSync(join(root, 'apps/lingxi/src-tauri/src', name), 'utf8')));

function compatibleManifest(dir) {
  const probePath = join(dir, probe);
  if (!existsSync(probePath)) return null;
  const signature = sha256(readFileSync(probePath));
  const model = manifests.find((m) => m[probe] === signature);
  if (!model) return null;
  for (const [name, hash] of Object.entries(model)) {
    const file = join(dir, name);
    if (!existsSync(file)) return null;
    if (sha256(readFileSync(file)) !== hash) return null;
  }
  if (!existsSync(join(dir, 'index.html')) || !existsSync(join(dir, 'catb/assets/cat.bin'))) return null;
  return model;
}

function installFrom(source, model) {
  const stage = join(target + '.new-' + Date.now());
  rmSync(stage, { recursive: true, force: true });
  for (const name of Object.keys(model)) {
    const to = join(stage, name);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(source, name), to);
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  renameSync(stage, target);
}

function tryLocalInstalled() {
  const candidates = [
    process.env.LINGXI_KITTEN_PACK_DIR,
    join(homedir(), 'Library/Application Support/com.dushaobin.lingxi-desktop/kitten-v2'),
    join(homedir(), '.lingxi/kitten-v2'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    const model = compatibleManifest(dir);
    if (model) {
      installFrom(dir, model);
      return `local pack (${dir})`;
    }
  }
  return null;
}

function tryDownload() {
  if (existsSync(target) && compatibleManifest(target)) return null;
  const staging = mkdtempSync(join(tmpdir(), 'lingxi-kitten-pack-'));
  try {
    const archive = join(staging, 'pack.tar.gz');
    console.log('Downloading pinned kitten model pack…');
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '3',
      '--connect-timeout', '20', '--max-time', '300', '--output', archive, manifest.archive.url], { stdio: 'inherit' });
    const bytes = readFileSync(archive);
    if (bytes.byteLength !== manifest.archive.bytes || sha256(bytes) !== manifest.archive.sha256) {
      throw new Error('Kitten model archive failed size/SHA256 verification');
    }
    execFileSync('tar', ['-xzf', archive, '-C', staging], { stdio: 'inherit' });
    const extracted = join(staging, manifest.directory);
    const model = compatibleManifest(extracted);
    if (!model) throw new Error('Kitten model archive contents do not match the embedded manifest');
    installFrom(extracted, model);
    return manifest.archive.url;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function prepare() {
  if (existsSync(target)) {
    const model = compatibleManifest(target);
    if (model) {
      console.log(`Kitten pack: verified ${readdirSync(target).length} entries in ${target}`);
      return;
    }
  }
  const local = tryLocalInstalled();
  if (local) {
    console.log(`Kitten pack: prepared from ${local}`);
    return;
  }
  const downloaded = tryDownload();
  if (!downloaded) throw new Error('Could not prepare kitten-v2 model pack');
  console.log(`Kitten pack: downloaded and verified ${downloaded}`);
}

await prepare();
