#!/usr/bin/env bash
# 灵犀 · DSH (DeepSeek Harness) 专用安装器（幂等）。
#
# 将本仓库的 dsh-lingxi 插件（18 个 lingxi_* 工具，含内置健康提醒 nudge）
# 以 link: 方式接入 ~/.dsh/profiles/*（web / headless 等），并替换 node_modules 链接。
#
#   ./install.sh                      # 所有已存在的 profile
#   ./install.sh --profile web        # 只装某个 profile
#   ./install.sh --dry-run
#   ./install.sh --uninstall
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DSH_DIR="${LINGXI_DSH_DIR:-${HOME}/.dsh}"
PLUGIN_DIR="${REPO}/integrations/hosts/dsh/plugin"
DRY_RUN=0
UNINSTALL=0
TARGET=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --profile) TARGET="${2:-}"; shift ;;
    -*) echo "unknown option: $1" >&2; exit 1 ;;
    *) TARGET="$1" ;;
  esac
  shift
done

log()  { if [ "${DRY_RUN}" = 1 ]; then echo "  [dry] $*"; else echo "  ✓ $*"; fi; }
note() { echo "  · $*"; }

[ -d "${DSH_DIR}" ] || { echo "✗ ${DSH_DIR} 不存在——先装好并打开一次 DSH 再来" >&2; exit 1; }
[ -d "${PLUGIN_DIR}" ] || { echo "✗ 找不到 ${PLUGIN_DIR}" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "✗ 需要 node" >&2; exit 1; }

PROFILES=""
if [ -n "${TARGET}" ]; then
  PROFILES="${TARGET}"
else
  for d in "${DSH_DIR}"/profiles/*; do
    [ -d "$d" ] || continue
    [ -f "$d/package.json" ] || continue
    PROFILES="${PROFILES} $(basename "$d")"
  done
fi
PROFILES="${PROFILES# }"
[ -n "${PROFILES}" ] || { echo "✗ 没有找到 DSH profile（${DSH_DIR}/profiles/*/package.json）" >&2; exit 1; }

for profile in ${PROFILES}; do
  PROFILE_DIR="${DSH_DIR}/profiles/${profile}"
  [ -f "${PROFILE_DIR}/package.json" ] || { echo "✗ profile ${profile} 不存在：${PROFILE_DIR}/package.json" >&2; exit 1; }
  echo "profile: ${profile}"

  if [ "${DRY_RUN}" = 1 ]; then
    if [ "${UNINSTALL}" = 1 ]; then
      note "会从 ${PROFILE_DIR}/package.json 移除 dsh-lingxi 依赖与 bundle"
    else
      note "会设置 dependencies.dsh-lingxi = link:${PLUGIN_DIR} 并确保 dsh.profile.bundles 含 dsh-lingxi"
      note "会软链 ${PROFILE_DIR}/node_modules/dsh-lingxi → ${PLUGIN_DIR}"
    fi
    continue
  fi

  cp -n "${PROFILE_DIR}/package.json" "${PROFILE_DIR}/package.json.bak-lingxi-$(date +%Y%m%d-%H%M%S)" 2>/dev/null || true

  if [ "${UNINSTALL}" = 1 ]; then
    node - "${PROFILE_DIR}/package.json" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
if (pkg.dependencies) delete pkg.dependencies['dsh-lingxi'];
if (pkg.dsh?.profile?.bundles) pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== 'dsh-lingxi');
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
NODE
    link="${PROFILE_DIR}/node_modules/dsh-lingxi"
    if [ -L "${link}" ]; then rm -f "${link}"; fi
    log "已移除 dsh-lingxi（依赖、bundle 与 node_modules 软链）"
    continue
  fi

  node - "${PROFILE_DIR}/package.json" "${PLUGIN_DIR}" <<'NODE'
const fs = require('node:fs');
const [file, pluginDir] = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
pkg.dependencies ||= {};
pkg.dependencies['dsh-lingxi'] = `link:${pluginDir}`;
pkg.dsh ||= {};
pkg.dsh.profile ||= {};
pkg.dsh.profile.bundles ||= [];
if (!pkg.dsh.profile.bundles.includes('dsh-lingxi')) pkg.dsh.profile.bundles.push('dsh-lingxi');
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
NODE
  log "${PROFILE_DIR}/package.json: dsh-lingxi → link:${PLUGIN_DIR}"

  NM_DIR="${PROFILE_DIR}/node_modules"
  LINK="${NM_DIR}/dsh-lingxi"
  mkdir -p "${NM_DIR}"
  if [ -d "${LINK}" ] && [ ! -L "${LINK}" ]; then
    mv "${LINK}" "${NM_DIR}/.dsh-lingxi.bak-lingxi-$(date +%Y%m%d-%H%M%S)"
  fi
  ln -sfn "${PLUGIN_DIR}" "${LINK}"
  log "${LINK} → ${PLUGIN_DIR}（18 个工具，含 lingxi_wellness nudge / humanLines）"
done

echo
echo "完成。重启 DSH profile（或新开会话）后生效；可用 \`dsh --profile web --dump-config | grep lingxi\` 确认。"
