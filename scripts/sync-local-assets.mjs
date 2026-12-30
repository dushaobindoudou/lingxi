#!/usr/bin/env node
// 本机专用大资产（第三方角色模型、Silk Studio 导出副本、解包源工程与宣传素材）不入 git 历史。
// 它们按清单打包在私有仓库的固定 Release 上，新机器运行本脚本即可还原。
//
//   node scripts/sync-local-assets.mjs              # 补齐缺失的资产
//   node scripts/sync-local-assets.mjs --check      # 只检查，不下载
//   node scripts/sync-local-assets.mjs --only human-models,characters-lab
//   node scripts/sync-local-assets.mjs --from /path/to/dir   # 本地已有压缩包时离线还原
//   node scripts/sync-local-assets.mjs --force      # 已有目录也重新解压
//
// 下载走 `gh release download`；私有仓库需要先 `gh auth login` 并拥有该仓库读权限。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(root, 'scripts/local-assets.json'), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');
const force = argv.includes('--force');
const fromDir = argv.includes('--from') ? resolve(argv[argv.indexOf('--from') + 1]) : null;
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',').filter(Boolean) : null;

const packs = manifest.packs.filter(pack => !only || only.includes(pack.id));
if (!packs.length) {
  console.error(`没有匹配的资产包：${only?.join(', ')}。可选：${manifest.packs.map(p => p.id).join(', ')}`);
  process.exit(2);
}

function hasFiles(directory) {
  try { return readdirSync(directory, { withFileTypes: true }).some(entry => entry.isFile() || entry.isDirectory()); }
  catch { return false; }
}

function download(pack, destination) {
  if (fromDir) {
    const local = join(fromDir, pack.archive);
    if (!existsSync(local)) throw new Error(`本地没有 ${local}`);
    mkdirSync(destination, { recursive: true });
    execFileSync('cp', [local, join(destination, pack.archive)]);
    return;
  }
  mkdirSync(destination, { recursive: true });
  execFileSync('gh', ['release', 'download', manifest.release.tag, '--repo', manifest.release.repo,
    '--pattern', pack.archive, '--dir', destination, '--clobber'], { stdio: ['ignore', 'inherit', 'inherit'] });
}

let missing = 0;
for (const pack of packs) {
  const target = join(root, pack.target);
  if (hasFiles(target) && !force) {
    console.log(`已存在  ${pack.target}`);
    continue;
  }
  if (checkOnly) {
    missing++;
    console.warn(`缺失    ${pack.target}  (${pack.files} 个文件)`);
    continue;
  }
  const staging = mkdtempSync(join(tmpdir(), `lingxi-${pack.id}-`));
  try {
    console.log(`下载    ${pack.archive}`);
    download(pack, staging);
    const archive = join(staging, pack.archive);
    const bytes = readFileSync(archive);
    if (bytes.byteLength !== pack.bytes || sha256(bytes) !== pack.sha256) {
      throw new Error(`${pack.archive} 校验失败（大小或 sha256 与清单不符）`);
    }
    execFileSync('tar', ['-xzf', archive, '-C', join(root, pack.extractTo)], { stdio: 'inherit' });
    if (!hasFiles(target)) throw new Error(`解压后没有找到 ${pack.target}`);
    console.log(`已还原  ${pack.target}  (${pack.files} 个文件)`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (checkOnly && missing) {
  console.error(`\n有 ${missing} 个资产包未同步。执行 node scripts/sync-local-assets.mjs 补齐。`);
  process.exit(1);
}
