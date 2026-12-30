#!/usr/bin/env bash
# 灵犀 · Antigravity (agy) 专用安装器（幂等）。
#
# 1. agy plugin validate --strict && agy plugin install integrations/hosts/agy/plugin
#    （18 个 MCP 工具 + 6 阶段 hooks + rules + 宿主技能）
# 2. 把共享技能（lingxi / lingxi-authoring / lingxi-health / lingxi-dance / lingxi-lines）
#    与宿主技能 lingxi-agy 软链进 ~/.gemini/skills
#
#   ./install.sh [--dry-run] [--uninstall]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
PLUGIN_DIR="${REPO}/integrations/hosts/agy/plugin"
SKILLS_DIR="${HOME}/.gemini/skills"
SHARED_SKILLS="${REPO}/integrations/skills"
HOST_SKILL="${PLUGIN_DIR}/skills/lingxi-agy"
SKILL_NAMES="lingxi lingxi-authoring lingxi-health lingxi-dance lingxi-lines lingxi-agy"
DRY_RUN=0
UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    *) echo "unknown option: $arg" >&2; exit 1 ;;
  esac
done
log()  { if [ "${DRY_RUN}" = 1 ]; then echo "  [dry] $*"; else echo "  ✓ $*"; fi; }
note() { echo "  · $*"; }

if ! command -v agy >/dev/null 2>&1; then
  echo "✗ 找不到 agy 命令——先安装 Antigravity CLI（agy）再来" >&2
  exit 1
fi

if [ "${UNINSTALL}" = 1 ]; then
  echo "撤销 Antigravity 接入："
  if [ "${DRY_RUN}" = 1 ]; then
    note "会执行 agy plugin uninstall lingxi 并删除 ~/.gemini/skills 下 ${SKILL_NAMES}"
  else
    agy plugin uninstall lingxi >/dev/null 2>&1 || true
    log "agy plugin uninstall lingxi"
    for s in ${SKILL_NAMES}; do
      if [ -L "${SKILLS_DIR}/${s}" ] || [ -d "${SKILLS_DIR}/${s}" ]; then rm -rf "${SKILLS_DIR}/${s}"; fi
    done
    log "已清理 ~/.gemini/skills 下的 lingxi 技能"
  fi
  exit 0
fi

echo "1. 校验并安装 Antigravity 插件"
if [ "${DRY_RUN}" = 1 ]; then
  note "会执行 agy plugin validate ${PLUGIN_DIR} --strict 和 agy plugin install ${PLUGIN_DIR}"
else
  agy plugin validate "${PLUGIN_DIR}" --strict >/dev/null
  agy plugin install "${PLUGIN_DIR}" >/dev/null
  version="$(agy plugin list 2>/dev/null | grep -i lingxi | head -1 || true)"
  log "antigravity 插件已安装：${version:-lingxi}"
fi

echo "2. 技能（${SKILLS_DIR}/）"
for s in ${SKILL_NAMES}; do
  dest="${SKILLS_DIR}/${s}"
  if [ "${s}" = "lingxi-agy" ]; then src="${HOST_SKILL}"; else src="${SHARED_SKILLS}/${s}"; fi
  if [ "${DRY_RUN}" = 1 ]; then
    note "会软链 ${dest} → ${src}"
  else
    mkdir -p "${SKILLS_DIR}"
    if [ -e "${dest}" ] && [ ! -L "${dest}" ]; then
      mv "${dest}" "${dest}.bak-lingxi-$(date +%Y%m%d-%H%M%S)"
    fi
    ln -sfn "${src}" "${dest}"
    log "${dest} → ${src}"
  fi
done

echo
echo "完成。新开一个 agy 会话生效；可用 \`agy plugin list\` 确认 lingxi 版本为 2.2.0。"
