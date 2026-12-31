#!/usr/bin/env bash
# 灵犀 · Cursor 插件安装器。
#
# Cursor 通过本地插件加载整只猫：~/.cursor/plugins/local/lingxi/
#   .cursor-plugin/plugin.json  插件清单
#   rules/lingxi.mdc            常驻规则（alwaysApply），让模型知道要调 lingxi_* 工具
#   skills/                     6 份技能（共享 5 份 + Cursor 宿主 1 份）
#   hooks/                      会话生命周期 hooks（确定性的一半）
#   mcp.json + mcp/             18 个 lingxi_* MCP 工具，自带 server 副本
#   bin/lingxi-emit.mjs         事件上报脚本副本
#
# 旧版是把 hooks / MCP / skills 散装写进 ~/.cursor/hooks.json、mcp.json、skills/。
# 那些配置会和新插件的 hooks 重复触发，所以安装时会先备份再清理。
# 身份写在插件 mcp.json / hook 的 env 里（LINGXI_AGENT=cursor），
# 不改 ~/.lingxi/agent.json——那是机器级共享文件，这台机器上已经签给了别的宿主。
#
#   ./install.sh
#   ./install.sh --dry-run
#   ./install.sh --uninstall
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CURSOR_DIR="${LINGXI_CURSOR_DIR:-${HOME}/.cursor}"
PLUGIN_SRC="${REPO}/integrations/hosts/cursor/plugin"
PLUGINS_DIR="${CURSOR_DIR}/plugins/local"
PLUGIN_DIR="${PLUGINS_DIR}/lingxi"
LEGACY_HOOKS_JSON="${CURSOR_DIR}/hooks.json"
LEGACY_MCP_JSON="${CURSOR_DIR}/mcp.json"
LEGACY_HOOK_LINK="${CURSOR_DIR}/hooks/lingxi-cursor.sh"
SKILLS_DIR="${CURSOR_DIR}/skills"
SKILL_NAMES="lingxi lingxi-authoring lingxi-health lingxi-dance lingxi-lines lingxi-cursor"
SERVER="${REPO}/packages/mcp-server/src/index.mjs"
MARK="${REPO}/integrations/hosts/cursor/cursor-mark.svg"
APP_BIN_DIR="${HOME}/Library/Application Support/com.dushaobin.lingxi-desktop"
AGENT_ID="cursor"
AGENT_NAME="Cursor"
AGENT_BADGE="▸"
AGENT_COLOR="#14120B"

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

[ -d "${CURSOR_DIR}" ] || { echo "✗ ${CURSOR_DIR} 不存在——先打开一次 Cursor 再来" >&2; exit 1; }
[ -f "${PLUGIN_SRC}/.cursor-plugin/plugin.json" ] || { echo "✗ 找不到 Cursor 插件源 ${PLUGIN_SRC}" >&2; exit 1; }
[ -f "${PLUGIN_SRC}/hooks/lingxi-cursor.sh" ] || { echo "✗ 找不到 ${PLUGIN_SRC}/hooks/lingxi-cursor.sh" >&2; exit 1; }
[ -f "${MARK}" ] || { echo "✗ 找不到 ${MARK}" >&2; exit 1; }

backup_once() {
  local src="$1"
  [ -f "${src}" ] || return 0
  if ls "${src}".bak-lingxi-* >/dev/null 2>&1; then
    note "已有备份，不覆盖（保留最早的 pre-lingxi 快照）"
    return 0
  fi
  local dest="${src}.bak-lingxi-$(date +%Y%m%d-%H%M%S)"
  if [ "${DRY_RUN}" = 1 ]; then note "会备份 ${src} → ${dest}"; return 0; fi
  cp "${src}" "${dest}"
  echo "  ✓ 已备份 ${src} → ${dest}"
}

# 清理旧版散装配置：只动灵犀自己的条目，其他工具的 hooks / MCP server 原样保留。
cleanup_legacy_config() {
  if [ "${DRY_RUN}" = 1 ]; then
    [ -f "${LEGACY_HOOKS_JSON}" ] && note "会从 ${LEGACY_HOOKS_JSON} 删掉含 lingxi-cursor.sh 的条目（其他 hooks 保留）"
    [ -f "${LEGACY_MCP_JSON}" ] && note "会从 ${LEGACY_MCP_JSON} 删掉旧版 mcpServers.lingxi（其他 server 保留）"
    return 0
  fi
  python3 - "${LEGACY_HOOKS_JSON}" "${LEGACY_MCP_JSON}" "${SERVER}" <<'PY'
import json, os, sys
hooks_path, mcp_path, server = sys.argv[1:4]

def load(path):
    if not os.path.exists(path):
        return None
    raw = open(path, encoding='utf-8').read().strip()
    if not raw:
        return {}
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise SystemExit(f'✗ {path} 的顶层不是一个对象')
    return data

def save(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')

hooks = load(hooks_path)
if isinstance(hooks, dict) and isinstance(hooks.get('hooks'), dict):
    changed = False
    for name, items in list(hooks['hooks'].items()):
        if not isinstance(items, list):
            continue
        kept = [item for item in items if 'lingxi-cursor.sh' not in str((item or {}).get('command', ''))]
        if len(kept) != len(items):
            changed = True
            if kept:
                hooks['hooks'][name] = kept
            else:
                hooks['hooks'].pop(name, None)
    if changed:
        save(hooks_path, hooks)
        print(f'  ✓ {hooks_path}: 已清理旧版 lingxi hook 条目（其他 hooks 保留）')

mcp = load(mcp_path)
if isinstance(mcp, dict) and isinstance(mcp.get('mcpServers'), dict):
    servers = mcp['mcpServers']
    entry = servers.get('lingxi')
    if entry is not None:
        args = [str(a) for a in ((entry or {}).get('args') or [])]
        env = (entry or {}).get('env') or {}
        if server in args or str(env.get('LINGXI_AGENT', '')) == 'cursor':
            servers.pop('lingxi', None)
            if not servers:
                mcp.pop('mcpServers', None)
            save(mcp_path, mcp)
            print(f'  ✓ {mcp_path}: 已删除旧版 mcpServers.lingxi（其他 server 保留）')
PY
}

# 清理旧版散装技能与 hook 软链；插件自己的技能在插件目录里，不受影响。
cleanup_legacy_skills() {
  if [ "${DRY_RUN}" = 1 ]; then
    note "会删除旧版 ${SKILLS_DIR} 下的灵犀技能软链/托管副本与 ${LEGACY_HOOK_LINK} 软链"
    return 0
  fi
  if [ -L "${LEGACY_HOOK_LINK}" ]; then
    rm -f "${LEGACY_HOOK_LINK}"
    log "已删除旧软链 ${LEGACY_HOOK_LINK}"
  elif [ -f "${LEGACY_HOOK_LINK}" ] && grep -qs -e 'lingxi-emit' -e 'LINGXI_AGENT' "${LEGACY_HOOK_LINK}"; then
    rm -f "${LEGACY_HOOK_LINK}"
    log "已删除旧副本 ${LEGACY_HOOK_LINK}"
  fi
  for s in ${SKILL_NAMES}; do
    local dest="${SKILLS_DIR}/${s}"
    if [ -L "${dest}" ]; then
      rm -f "${dest}"
      log "已删除旧软链 ${dest}"
    elif [ -d "${dest}" ] && [ -f "${dest}/.lingxi-installed" ] && cmp -s "${dest}/SKILL.md" "${dest}/.lingxi-installed"; then
      rm -rf "${dest}"
      log "已删除旧托管副本 ${dest}"
    elif [ -e "${dest}" ]; then
      note "${dest} 是用户自己的目录，保留不动"
    fi
  done
}

if [ "${UNINSTALL}" = 1 ]; then
  echo "撤销 Cursor 接入："
  if [ "${DRY_RUN}" = 1 ]; then
    note "会删除插件目录 ${PLUGIN_DIR}"
    cleanup_legacy_config
    cleanup_legacy_skills
  else
    if [ -d "${PLUGIN_DIR}" ]; then
      rm -rf "${PLUGIN_DIR}"
      log "已删除插件目录 ${PLUGIN_DIR}"
    else
      note "${PLUGIN_DIR} 不存在，跳过"
    fi
    backup_once "${LEGACY_HOOKS_JSON}"
    backup_once "${LEGACY_MCP_JSON}"
    cleanup_legacy_config
    cleanup_legacy_skills
  fi
  echo
  echo "未改 ~/.lingxi/agent.json。重载 Cursor 窗口后插件与 MCP 才会消失。"
  exit 0
fi

# ---------------------------------------------------------------- 0. 应用
# 接入的是一只猫：应用没装就先从 GitHub 装上最新版（校验 SHA256、bundle id、签名后才装，装好打开），
# 装了没开就在后台拉起，已经在跑就什么都不做。配置和数据跟着 bundle id 走，重装也沿用。
# 用的是 CLI 的 `up`，它和每个插件共用 integrations/shared/install-app.sh。失败不拦安装器：接入照装，
# 之后 `lingxi up` 重试。LINGXI_AUTOINSTALL=0 不装，LINGXI_AUTOSTART=0 不开。
echo "0. 应用"
if [ "${DRY_RUN}" = 1 ]; then
  echo "  [dry] 灵犀没装就从 GitHub 下载安装并打开，没开就后台拉起（LINGXI_AGENT=cursor lingxi up）"
elif LINGXI_AGENT=cursor bash "${REPO}/integrations/cli/lingxi" up 2>&1 | sed 's/^/  /'; then
  :
else
  echo "  ⚠️  灵犀没能装上或打开；接入照装，之后运行 lingxi up 重试（日志：~/.lingxi/cursor/install.log）"
fi

echo "1. 插件（${PLUGIN_DIR}）"
# 必须是真实副本而不是软链：Cursor 只加载目标落在 ~/.cursor/plugins/local 内部的插件。
if [ "${DRY_RUN}" = 1 ]; then
  note "会先删除 ${PLUGIN_DIR}，再复制 ${PLUGIN_SRC} 过去"
else
  rm -rf "${PLUGIN_DIR}"
  mkdir -p "${PLUGINS_DIR}"
  cp -R "${PLUGIN_SRC}" "${PLUGIN_DIR}"
  chmod 755 "${PLUGIN_DIR}/hooks/lingxi-cursor.sh" "${PLUGIN_DIR}/bin/lingxi-emit.mjs"
  log "已安装插件 ${PLUGIN_DIR}（rules + skills + hooks + MCP）"
fi

echo "2. 迁移旧版散装接入"
backup_once "${LEGACY_HOOKS_JSON}"
backup_once "${LEGACY_MCP_JSON}"
cleanup_legacy_config
cleanup_legacy_skills

echo "3. 注册身份（不改 ~/.lingxi/agent.json）"
note "机器级署名保持不动；Cursor 的 MCP 与 hook 用 LINGXI_AGENT=${AGENT_ID}"
CLI="$(command -v lingxi 2>/dev/null || true)"
[ -n "${CLI}" ] || CLI="${APP_BIN_DIR}/bin/lingxi"
if [ ! -x "${CLI}" ]; then
  note "找不到 lingxi CLI，跳过注册"
elif ! "${CLI}" health >/dev/null 2>&1; then
  note "灵犀没在跑，跳过注册。启动后补一次："
  note "LINGXI_AGENT=${AGENT_ID} lingxi register ${AGENT_ID} --logo \"${MARK}\" --name \"${AGENT_NAME}\" --color ${AGENT_COLOR} --badge \"${AGENT_BADGE}\""
elif [ "${DRY_RUN}" = 1 ]; then
  note "会注册 ${AGENT_BADGE} ${AGENT_NAME}"
else
  if LINGXI_AGENT="${AGENT_ID}" "${CLI}" register "${AGENT_ID}" --logo "${MARK}" \
      --name "${AGENT_NAME}" --color "${AGENT_COLOR}" --badge "${AGENT_BADGE}" >/dev/null; then
    log "已注册 ${AGENT_BADGE} ${AGENT_NAME}"
  else
    note "徽章注册失败；已安装的插件仍可用"
  fi
fi

echo
echo "完成。重载 Cursor 窗口（Developer: Reload Window）后生效："
echo "  - Customize → Rules 应能看到 lingxi 规则（alwaysApply）"
echo "  - Customize → Skills 应能看到 6 份灵犀技能"
echo "  - Customize → MCP 里信任一次插件自带的 lingxi server，18 个工具才会出现"
echo
echo "验收（不依赖 Cursor）："
echo "  ${PLUGIN_DIR}/hooks/lingxi-cursor.sh afterAgentResponse <<'EOF'"
echo "  {\"conversation_id\":\"cursor-e2e\",\"text\":\"Cursor 通知链路检查通过。\"}"
echo "  EOF"
echo "  lingxi events    # provider=cursor，summary=本轮回复结束"
