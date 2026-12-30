#!/usr/bin/env bash
# 灵犀 · Hermes Agent 专用安装器（幂等）。
#
# 三件事：
#   1. 原生插件 ~/.hermes/plugins/lingxi → 本仓库 integrations/hosts/hermes/plugin
#      提供 18 个工具（与 MCP 同名同语义）与 on_session_start / pre_llm_call / post_llm_call hooks
#   2. 全部共享技能 + lingxi-hermes 宿主层复制到 ~/.hermes/skills/
#   3. 在 ~/.hermes/config.yaml 的 plugins.enabled 里启用 lingxi，并安装 lingxi-hermes CLI 包装
#
#   ./install.sh
#   ./install.sh --dry-run
#   ./install.sh --uninstall
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
HERMES_DIR="${LINGXI_HERMES_DIR:-${HOME}/.hermes}"
PLUGIN_DIR="${HERMES_DIR}/plugins/lingxi"
PLUGIN_SRC="${REPO}/integrations/hosts/hermes/plugin"
SKILLS_DIR="${HERMES_DIR}/skills"
SKILL_SRC="${REPO}/integrations/skills"
HOST_SKILL_SRC="${REPO}/integrations/hosts/hermes/skills/lingxi-hermes"
CONFIG="${HERMES_DIR}/config.yaml"
BIN_DIR="${HOME}/.local/bin"
WRAPPER="${BIN_DIR}/lingxi-hermes"
SKILL_NAMES="lingxi lingxi-authoring lingxi-health lingxi-dance lingxi-lines lingxi-hermes"

DRY_RUN=0
UNINSTALL=0
for arg in "$@"; do
  case "${arg}" in
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    *) echo "unknown option: ${arg}" >&2; exit 1 ;;
  esac
done

log()  { if [ "${DRY_RUN}" = 1 ]; then echo "  [dry] $*"; else echo "  ✓ $*"; fi; }
note() { echo "  · $*"; }

[ -d "${HERMES_DIR}" ] || { echo "✗ ${HERMES_DIR} 不存在——先安装并打开一次 Hermes Agent 再来" >&2; exit 1; }
[ -d "${PLUGIN_SRC}" ] || { echo "✗ 找不到 ${PLUGIN_SRC}" >&2; exit 1; }

hermes_python() {
  if [ -x "${HERMES_DIR}/hermes-agent/venv/bin/python" ]; then
    printf '%s' "${HERMES_DIR}/hermes-agent/venv/bin/python"
  elif command -v python3 >/dev/null 2>&1; then
    command -v python3
  fi
}

backup_once() {
  local src="$1"
  [ -f "${src}" ] || return 0
  if ls "${src}".bak-lingxi-* >/dev/null 2>&1; then return 0; fi
  local dest="${src}.bak-lingxi-$(date +%Y%m%d-%H%M%S)"
  if [ "${DRY_RUN}" = 1 ]; then note "会备份 ${src} → ${dest}"; return 0; fi
  cp "${src}" "${dest}"
  log "已备份 ${src} → ${dest}"
}

set_plugin_enabled() {
  local enabled="$1" # true|false
  local py; py="$(hermes_python)"
  if [ -z "${py}" ] || [ ! -f "${HERMES_DIR}/hermes-agent/hermes_cli/config.py" ]; then
    note "找不到 Hermes 源码，跳过 plugins.enabled 更新；请手动在 ${CONFIG} 的 plugins.enabled 里${enabled:+设置} lingxi"
    return 0
  fi
  if [ "${DRY_RUN}" = 1 ]; then
    note "会在 ${CONFIG} 的 plugins.enabled 里${enabled} lingxi"
    return 0
  fi
  PYTHONPATH="${HERMES_DIR}/hermes-agent${PYTHONPATH:+:${PYTHONPATH}}" HERMES_HOME="${HERMES_DIR}" \
    "${py}" - "${enabled}" <<'PY'
import sys
want = sys.argv[1] == "true"
from hermes_cli.config import load_config, save_config
cfg = load_config() or {}
plugins = cfg.get("plugins")
if not isinstance(plugins, dict):
    plugins = {}
    cfg["plugins"] = plugins
enabled = plugins.get("enabled")
if not isinstance(enabled, list):
    enabled = []
if want and "lingxi" not in enabled:
    enabled.append("lingxi")
if not want and "lingxi" in enabled:
    enabled = [x for x in enabled if x != "lingxi"]
plugins["enabled"] = enabled
save_config(cfg)
PY
  log "${CONFIG}: plugins.enabled ${enabled} lingxi"
}

if [ "${UNINSTALL}" = 1 ]; then
  echo "撤销 Hermes 接入："
  if [ -L "${PLUGIN_DIR}" ]; then
    if [ "${DRY_RUN}" = 1 ]; then note "会删除软链 ${PLUGIN_DIR}"; else rm -f "${PLUGIN_DIR}"; log "已删除软链 ${PLUGIN_DIR}"; fi
  elif [ -d "${PLUGIN_DIR}" ]; then
    if [ "${DRY_RUN}" = 1 ]; then note "会删除目录 ${PLUGIN_DIR}"; else rm -rf "${PLUGIN_DIR}"; log "已删除 ${PLUGIN_DIR}"; fi
  fi
  set_plugin_enabled false
  if [ "${DRY_RUN}" = 1 ]; then
    note "会删除 ${WRAPPER} 和 ~/.hermes/skills 下的 ${SKILL_NAMES}"
  else
    rm -f "${WRAPPER}"
    for s in ${SKILL_NAMES}; do
      if [ -d "${SKILLS_DIR}/${s}" ] || [ -L "${SKILLS_DIR}/${s}" ]; then rm -rf "${SKILLS_DIR}/${s}"; fi
    done
    log "已清理 ${WRAPPER} 与 lingxi 技能"
  fi
  echo "重启 Hermes 会话后插件与工具消失。"
  exit 0
fi

echo "1. 原生插件（${PLUGIN_DIR}）"
if [ "${DRY_RUN}" = 1 ]; then
  note "会软链 ${PLUGIN_DIR} → ${PLUGIN_SRC}"
elif [ -L "${PLUGIN_DIR}" ]; then
  ln -sfn "${PLUGIN_SRC}" "${PLUGIN_DIR}"
  log "${PLUGIN_DIR} → ${PLUGIN_SRC}"
elif [ -e "${PLUGIN_DIR}" ]; then
  mv "${PLUGIN_DIR}" "${PLUGIN_DIR}.bak-lingxi-$(date +%Y%m%d-%H%M%S)"
  ln -sfn "${PLUGIN_SRC}" "${PLUGIN_DIR}"
  log "已备份旧目录并软链 ${PLUGIN_DIR} → ${PLUGIN_SRC}"
else
  mkdir -p "${HERMES_DIR}/plugins"
  ln -sfn "${PLUGIN_SRC}" "${PLUGIN_DIR}"
  log "${PLUGIN_DIR} → ${PLUGIN_SRC}"
fi

echo "2. 技能（${SKILLS_DIR}/）"
for s in ${SKILL_NAMES}; do
  dest="${SKILLS_DIR}/${s}"
  if [ "${s}" = "lingxi-hermes" ]; then src="${HOST_SKILL_SRC}"; else src="${SKILL_SRC}/${s}"; fi
  if [ "${DRY_RUN}" = 1 ]; then
    note "会安装 ${dest} ← ${src}"
  else
    mkdir -p "${SKILLS_DIR}"
    rm -rf "${dest}"
    cp -R "${src}" "${dest}"
    log "${dest}"
  fi
done

echo "3. 启用插件（${CONFIG}）"
backup_once "${CONFIG}"
set_plugin_enabled true

echo "4. CLI 包装（${WRAPPER}）"
if [ "${DRY_RUN}" = 1 ]; then
  note "会写入 ${WRAPPER}（固定 LINGXI_AGENT=hermes）"
else
  mkdir -p "${BIN_DIR}"
  cat > "${WRAPPER}" <<'SH'
#!/usr/bin/env bash
# 灵犀 · Hermes 专用 CLI 包装：始终以 hermes 身份说话。
BASE_CLI="${HOME}/.local/bin/lingxi"
[ -x "${BASE_CLI}" ] || BASE_CLI="${HOME}/Library/Application Support/com.dushaobin.lingxi-desktop/bin/lingxi"
export LINGXI_AGENT=hermes
export LINGXI_AGENT_NAME="${LINGXI_AGENT_NAME:-Hermes}"
export LINGXI_AGENT_BADGE="${LINGXI_AGENT_BADGE:-⚡}"
export LINGXI_AGENT_COLOR="${LINGXI_AGENT_COLOR:-#7C5CFF}"
exec "${BASE_CLI}" "$@"
SH
  chmod +x "${WRAPPER}"
  log "${WRAPPER}"
fi

echo
echo "完成。重启 Hermes 会话后生效；可用 \`hermes plugins list\` 确认 lingxi 为 enabled。"
