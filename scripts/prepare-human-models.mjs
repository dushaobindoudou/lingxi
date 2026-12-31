#!/usr/bin/env node
// Build-time human companion model preparation:
// 1. If apps/lingxi/public/human-models already has all required companion GLBs & weave atlases
//    (and LINGXI_FORCE_SITE !== '1'), reuse them directly.
// 2. Otherwise sync the verified directory from https://lingxi.vyagent.com/models/human-models/
//    (manifest.json + per-file SHA-256 verification) so CI or clean checkouts bundle every model.
// Set LINGXI_INCLUDE_THIRD_PARTY=0 to skip bundling human models (slim installer; the installed
// app will auto-sync models from https://lingxi.vyagent.com/models/ on first launch).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'apps/lingxi/src/data/human-models-assets.json'), 'utf8'));
const target = join(root, 'apps/lingxi/public', config.directory);
const skipBundle = process.env.LINGXI_INCLUDE_THIRD_PARTY === '0';
const forceSite = process.env.LINGXI_FORCE_SITE === '1';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

if (skipBundle) {
  console.log('Human models: skipped (LINGXI_INCLUDE_THIRD_PARTY=0; app will auto-sync from lingxi.vyagent.com)');
  process.exit(0);
}

function hasRequiredFiles(dir) {
  if (!existsSync(dir)) return false;
  return (config.required ?? []).every((rel) => existsSync(join(dir, rel)));
}

function curlToFile(url, output) {
  const args = [
    '--fail', '--location', '--silent', '--show-error',
    '--retry', '2', '--retry-delay', '1',
    '--connect-timeout', '20', '--max-time', '300',
    '--output', output, url,
  ];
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

function syncFromSite() {
  const site = config.site;
  if (!site?.baseUrl || !site?.manifest) return false;
  // Stage beside the destination (same volume): on Windows the OS temp dir is often on C:
  // while the checkout is on D:, and renameSync across volumes fails with EXDEV.
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.lingxi-human-models-'));
  try {
    const manifestPath = join(staging, 'manifest.json');
    console.log(`Fetching human models manifest from ${site.manifest}…`);
    curlToFile(site.manifest, manifestPath);
    const remote = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!remote?.files || typeof remote.files !== 'object') {
      throw new Error('Remote human-models manifest has no files map');
    }
    const base = site.baseUrl.replace(/\/+$/, '');
    const extract = join(staging, config.directory);
    mkdirSync(extract, { recursive: true });
    let downloaded = 0;
    let reused = 0;
    for (const [rel, entry] of Object.entries(remote.files)) {
      if (!rel || rel.includes('..') || rel.startsWith('/') || rel.includes('\\')) {
        throw new Error(`Unsafe model path: ${rel}`);
      }
      const expectedHash = typeof entry === 'string' ? entry : entry?.sha256;
      const out = join(extract, rel);
      mkdirSync(dirname(out), { recursive: true });
      const existing = join(target, rel);
      if (expectedHash && existsSync(existing) && sha256(readFileSync(existing)) === expectedHash) {
        writeFileSync(out, readFileSync(existing));
        reused++;
        continue;
      }
      curlToFile(`${base}/${rel.split('/').map(encodeURIComponent).join('/')}`, out);
      if (expectedHash && sha256(readFileSync(out)) !== expectedHash) {
        throw new Error(`Human model file failed SHA-256 verification: ${rel}`);
      }
      downloaded++;
    }
    if (!hasRequiredFiles(extract)) {
      throw new Error('Synced human-models directory is missing required files');
    }
    const backup = `${target}.prev-${Date.now()}`;
    if (existsSync(target)) renameSync(target, backup);
    try {
      mkdirSync(dirname(target), { recursive: true });
      renameSync(extract, target);
      rmSync(backup, { recursive: true, force: true });
    } catch (err) {
      if (existsSync(backup) && !existsSync(target)) renameSync(backup, target);
      throw err;
    }
    console.log(`Human models: synced from ${site.baseUrl} (${downloaded} downloaded, ${reused} reused)`);
    return true;
  } catch (err) {
    console.warn(`Human models site sync unavailable (${err.message})`);
    return false;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (!forceSite && hasRequiredFiles(target)) {
  console.log(`Human models: verified local assets in ${target}`);
  process.exit(0);
}

if (syncFromSite()) {
  process.exit(0);
}

if (hasRequiredFiles(target)) {
  console.log(`Human models: falling back to existing local assets in ${target}`);
  process.exit(0);
}

console.warn(
  `Human models: not found locally (${target}) and remote sync from ${config.site.manifest} failed.\n` +
  `Deploy apps/site first (\`npm --prefix apps/site run deploy\`) or restore local models before bundling.`,
);
process.exit(1);
