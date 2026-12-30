#!/usr/bin/env node
// Build-time model asset preparation: prefer the verified directory mirrored on
// lingxi.vyagent.com/models/kitten-v2/, fall back to a local pack or the pinned GitHub archive,
// and stage the result under apps/lingxi/src-tauri/kitten-v2 so Tauri bundles it into
// Resources/kitten-v2. Standalone .app builds load the model offline; a user-supplied
// app-config pack still takes precedence at runtime.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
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
const forceSite = process.env.LINGXI_FORCE_SITE === '1';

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

function curlToFile(url, output) {
  const args = ['--fail', '--location', '--silent', '--show-error', '--retry', '2', '--retry-delay', '1',
    '--connect-timeout', '20', '--max-time', '300', '--output', output, url];
  try {
    execFileSync('curl', args, { stdio: 'inherit' });
  } catch (err) {
    rmSync(output, { force: true });
    try {
      execFileSync('curl', [...args, '--http1.1'], { stdio: 'inherit' });
    } catch {
      throw err;
    }
  }
}

function trySiteDirectory() {
  const site = manifest.site;
  if (!site?.baseUrl || !site?.manifest) return null;
  const staging = mkdtempSync(join(tmpdir(), 'lingxi-kitten-site-'));
  try {
    const manifestPath = join(staging, 'manifest.json');
    console.log(`Fetching kitten model manifest from ${site.manifest}…`);
    curlToFile(site.manifest, manifestPath);
    const remote = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!remote?.files || typeof remote.files !== 'object') {
      throw new Error('Site model manifest has no files map');
    }
    const base = site.baseUrl.replace(/\/+$/, '');
    const extract = join(staging, manifest.directory);
    mkdirSync(extract, { recursive: true });
    for (const [rel, expected] of Object.entries(remote.files)) {
      if (rel.includes('..') || rel.startsWith('/')) throw new Error(`Unsafe model path: ${rel}`);
      const out = join(extract, rel);
      mkdirSync(dirname(out), { recursive: true });
      curlToFile(`${base}/${rel.split('/').map(encodeURIComponent).join('/')}`, out);
      if (sha256(readFileSync(out)) !== expected) {
        throw new Error(`Site model file failed SHA256 verification: ${rel}`);
      }
    }
    const model = compatibleManifest(extract);
    if (!model) throw new Error('Site model directory does not match the embedded pack manifest');
    installFrom(extract, model);
    return site.baseUrl;
  } catch (err) {
    console.warn(`Site model directory unavailable (${err.message}); trying fallback archive`);
    return null;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function tryDownload() {
  const archive = manifest.archive;
  const urls = archive.urls ?? (archive.url ? [archive.url] : []);
  if (!urls.length) return null;
  const staging = mkdtempSync(join(tmpdir(), 'lingxi-kitten-pack-'));
  try {
    let lastError = null;
    for (const url of urls) {
      const file = join(staging, 'pack.tar.gz');
      try {
        console.log(`Downloading pinned kitten model pack from ${url}…`);
        curlToFile(url, file);
        const bytes = readFileSync(file);
        if (bytes.byteLength !== archive.bytes || sha256(bytes) !== archive.sha256) {
          throw new Error(`Archive failed size/SHA256 verification: ${url}`);
        }
        const extractDir = join(staging, 'extract-' + Date.now());
        mkdirSync(extractDir, { recursive: true });
        execFileSync('tar', ['-xzf', file, '-C', extractDir], { stdio: 'inherit' });
        const extracted = join(extractDir, manifest.directory);
        const model = compatibleManifest(extracted);
        if (!model) throw new Error('Kitten model archive contents do not match the embedded manifest');
        installFrom(extracted, model);
        return url;
      } catch (err) {
        lastError = err;
        console.warn(`Archive source failed (${err.message}); trying next source`);
      }
    }
    if (lastError) throw lastError;
    return null;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function prepare() {
  if (!forceSite && existsSync(target)) {
    const model = compatibleManifest(target);
    if (model) {
      console.log(`Kitten pack: verified ${readdirSync(target).length} entries in ${target}`);
      return;
    }
  }
  if (!forceSite) {
    const local = tryLocalInstalled();
    if (local) {
      console.log(`Kitten pack: prepared from ${local}`);
      return;
    }
  }
  const site = trySiteDirectory();
  if (site) {
    console.log(`Kitten pack: synced ${Object.keys(manifests[1]).length} files from ${site}`);
    return;
  }
  const downloaded = tryDownload();
  if (!downloaded) throw new Error('Could not prepare kitten-v2 model pack');
  console.log(`Kitten pack: downloaded and verified ${downloaded}`);
}

await prepare();
