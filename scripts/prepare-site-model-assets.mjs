#!/usr/bin/env node
// Mirror verified model packs into apps/site/public/models/ so the Cloudflare Workers deployment
// serves every model pack at https://lingxi.vyagent.com/models/<pack>/ for both build-time
// preparation and post-install runtime auto-sync inside the desktop app.
//
// Hosted packs:
//   - kitten-v2     (3D WebGPU cats; auto-detects v2 with model E or legacy manifest)
//   - human-models  (6 humanoid companion GLBs, weave atlases, avatars, hosiery, sfx, clouds)
//   - kitten-coats  (optional coat thumbnails if present locally)
//
// Files stay git-ignored under apps/site/public/models/.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modelsOutRoot = join(root, 'apps/site/public/models');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const nowIso = new Date().toISOString();
const MAX_CF_ASSET_BYTES = 25 * 1024 * 1024; // Cloudflare Workers static assets per-file limit (25 MiB)

function swapDir(stage, dest) {
  const backup = `${dest}.prev-${Date.now()}`;
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest)) renameSync(dest, backup);
  try {
    renameSync(stage, dest);
    rmSync(backup, { recursive: true, force: true });
  } catch (err) {
    if (existsSync(backup) && !existsSync(dest)) renameSync(backup, dest);
    throw err;
  }
}

function assertUnderCfLimit(filePath, rel) {
  const bytes = statSync(filePath).size;
  if (bytes > MAX_CF_ASSET_BYTES) {
    throw new Error(
      `Model file ${rel} (${(bytes / 1024 / 1024).toFixed(2)} MiB) exceeds Cloudflare's 25 MiB static asset limit`,
    );
  }
  return bytes;
}

function mirrorKittenPack() {
  const assetManifest = JSON.parse(
    readFileSync(join(root, 'apps/lingxi/src/data/kitten-pack-assets.json'), 'utf8'),
  );
  const packDir = join(root, 'apps/lingxi/src-tauri', assetManifest.directory);
  const siteDir = join(modelsOutRoot, assetManifest.directory);
  const probe = 'catb/assets/cat.json';
  const candidates = [
    {
      label: 'v2',
      manifest: JSON.parse(readFileSync(join(root, 'apps/lingxi/src-tauri/src/kitten-pack.json'), 'utf8')),
    },
    {
      label: 'legacy',
      manifest: JSON.parse(readFileSync(join(root, 'apps/lingxi/src-tauri/src/kitten-pack-legacy.json'), 'utf8')),
    },
  ];

  function detectMatching(dir) {
    if (!existsSync(join(dir, 'index.html')) || !existsSync(join(dir, probe))) return null;
    const sig = sha256(readFileSync(join(dir, probe)));
    for (const candidate of candidates) {
      if (candidate.manifest[probe] !== sig) continue;
      let ok = true;
      for (const [rel, hash] of Object.entries(candidate.manifest)) {
        const full = join(dir, rel);
        if (!existsSync(full) || sha256(readFileSync(full)) !== hash) {
          ok = false;
          break;
        }
      }
      if (ok) return candidate;
    }
    return null;
  }

  let matched = detectMatching(packDir);
  if (!matched) {
    execFileSync(process.execPath, [join(root, 'scripts/prepare-kitten-pack-assets.mjs')], {
      stdio: 'inherit',
    });
    matched = detectMatching(packDir);
  }
  if (!matched) throw new Error('Kitten model pack is missing or invalid after preparation');

  const stage = `${siteDir}.new-${Date.now()}`;
  rmSync(stage, { recursive: true, force: true });
  const sizes = {};
  let totalBytes = 0;
  for (const rel of Object.keys(matched.manifest)) {
    const src = join(packDir, rel);
    const bytes = assertUnderCfLimit(src, `kitten-v2/${rel}`);
    sizes[rel] = bytes;
    totalBytes += bytes;
    const to = join(stage, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(src, to);
  }
  const version = matched.label === 'v2' ? `v2-${nowIso.slice(0, 10)}` : assetManifest.version;
  writeFileSync(
    join(stage, 'manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        directory: assetManifest.directory,
        variant: matched.label,
        version,
        generatedAt: nowIso,
        totalBytes,
        // Keep files as { [rel]: sha256 } for backward compatibility with prepare-kitten-pack-assets.mjs.
        files: matched.manifest,
        sizes,
        archive: assetManifest.archive,
      },
      null,
      2,
    ) + '\n',
  );
  swapDir(stage, siteDir);
  console.log(
    `Site model assets [kitten-v2/${matched.label}]: mirrored ${Object.keys(matched.manifest).length} files (${(totalBytes / 1024 / 1024).toFixed(1)} MB) to ${siteDir}`,
  );
  return {
    directory: assetManifest.directory,
    variant: matched.label,
    version,
    fileCount: Object.keys(matched.manifest).length,
    totalBytes,
    manifest: `/models/${assetManifest.directory}/manifest.json`,
  };
}

function collectHumanModelFiles(sourceDir) {
  const collected = [];
  for (const name of readdirSync(sourceDir).sort()) {
    if (name.endsWith('.glb') || name.endsWith('.png') || name.endsWith('.webp')) {
      collected.push({ rel: name, src: join(sourceDir, name) });
    }
  }
  for (const sub of ['avatars', 'hosiery', 'sfx', 'clouds']) {
    const subDir = join(sourceDir, sub);
    if (!existsSync(subDir)) continue;
    for (const name of readdirSync(subDir).sort()) {
      const ok =
        sub === 'clouds'
          ? name.endsWith('.pcloud')
          : name.endsWith('.png') ||
            name.endsWith('.webp') ||
            name.endsWith('.wav') ||
            name.endsWith('.ogg') ||
            name.endsWith('.mp3');
      if (ok) collected.push({ rel: `${sub}/${name}`, src: join(subDir, name) });
    }
  }
  return collected;
}

function mirrorHumanModels() {
  const config = JSON.parse(
    readFileSync(join(root, 'apps/lingxi/src/data/human-models-assets.json'), 'utf8'),
  );
  const sourceDir = join(root, 'apps/lingxi/public', config.directory);
  const siteDir = join(modelsOutRoot, config.directory);

  const hasRequired = () =>
    existsSync(sourceDir) && (config.required ?? []).every((rel) => existsSync(join(sourceDir, rel)));

  if (!hasRequired()) {
    try {
      execFileSync(process.execPath, [join(root, 'scripts/prepare-human-models.mjs')], {
        stdio: 'inherit',
      });
    } catch {
      // Allow website builds in CI (where human-models are git-ignored and not yet deployed)
      // to succeed with a warning instead of breaking unrelated site PRs.
    }
  }

  if (!hasRequired()) {
    console.warn(
      `Site model assets [human-models]: skipped because ${sourceDir} is missing required files. ` +
        `Run \`npm --prefix apps/site run deploy\` from a machine that has apps/lingxi/public/human-models to publish them.`,
    );
    return null;
  }

  const entries = collectHumanModelFiles(sourceDir);
  const stage = `${siteDir}.new-${Date.now()}`;
  rmSync(stage, { recursive: true, force: true });
  const files = {};
  let totalBytes = 0;
  for (const { rel, src } of entries) {
    const bytes = assertUnderCfLimit(src, `human-models/${rel}`);
    const content = readFileSync(src);
    files[rel] = { sha256: sha256(content), bytes };
    totalBytes += bytes;
    const to = join(stage, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(src, to);
  }
  const version = config.version || nowIso.slice(0, 10);
  writeFileSync(
    join(stage, 'manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        directory: config.directory,
        version,
        generatedAt: nowIso,
        totalBytes,
        required: config.required ?? [],
        files,
      },
      null,
      2,
    ) + '\n',
  );
  swapDir(stage, siteDir);
  console.log(
    `Site model assets [human-models]: mirrored ${entries.length} files (${(totalBytes / 1024 / 1024).toFixed(1)} MB) to ${siteDir}`,
  );
  return {
    directory: config.directory,
    version,
    fileCount: entries.length,
    totalBytes,
    manifest: `/models/${config.directory}/manifest.json`,
  };
}

function mirrorKittenCoats() {
  const sourceDir = join(root, 'apps/lingxi/public/kitten-coats');
  if (!existsSync(sourceDir)) return null;
  const siteDir = join(modelsOutRoot, 'kitten-coats');
  const names = readdirSync(sourceDir)
    .filter((name) => name.endsWith('.webp') || name.endsWith('.png'))
    .sort();
  if (!names.length) return null;

  const stage = `${siteDir}.new-${Date.now()}`;
  rmSync(stage, { recursive: true, force: true });
  const files = {};
  let totalBytes = 0;
  for (const name of names) {
    const src = join(sourceDir, name);
    const bytes = assertUnderCfLimit(src, `kitten-coats/${name}`);
    files[name] = { sha256: sha256(readFileSync(src)), bytes };
    totalBytes += bytes;
    const to = join(stage, name);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(src, to);
  }
  const version = nowIso.slice(0, 10);
  writeFileSync(
    join(stage, 'manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        directory: 'kitten-coats',
        version,
        generatedAt: nowIso,
        totalBytes,
        files,
      },
      null,
      2,
    ) + '\n',
  );
  swapDir(stage, siteDir);
  console.log(
    `Site model assets [kitten-coats]: mirrored ${names.length} files (${(totalBytes / 1024 / 1024).toFixed(1)} MB) to ${siteDir}`,
  );
  return {
    directory: 'kitten-coats',
    version,
    fileCount: names.length,
    totalBytes,
    manifest: '/models/kitten-coats/manifest.json',
  };
}

mkdirSync(modelsOutRoot, { recursive: true });
const packs = {};
const kittenSummary = mirrorKittenPack();
if (kittenSummary) packs[kittenSummary.directory] = kittenSummary;
const humanSummary = mirrorHumanModels();
if (humanSummary) packs[humanSummary.directory] = humanSummary;
const coatsSummary = mirrorKittenCoats();
if (coatsSummary) packs[coatsSummary.directory] = coatsSummary;

writeFileSync(
  join(modelsOutRoot, 'index.json'),
  JSON.stringify(
    {
      schemaVersion: 1,
      baseUrl: 'https://lingxi.vyagent.com/models',
      generatedAt: nowIso,
      packs,
    },
    null,
    2,
  ) + '\n',
);
console.log(`Site model assets: wrote ${join(modelsOutRoot, 'index.json')} (${Object.keys(packs).join(', ')})`);
