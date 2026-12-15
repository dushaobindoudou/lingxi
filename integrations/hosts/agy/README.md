# lingxi-agy — 灵犀的 Antigravity（agy）原生插件

本目录提供符合 Antigravity（`agy`）原生插件规范的完整集成包，一次安装即可同时获得：

1. **14 个 `lingxi_*` MCP 工具**（通过 `plugin/mcp_config.json` 启动零依赖本机 MCP 服务，含最新组合控制工具 `lingxi_act`）；
2. **生命周期钩子**（`plugin/hooks.json` → `hooks/agy-event.mjs`）：
   - `SessionStart`：向灵犀登记 `agy`（`Antigravity` / `AG`）身份；若应用未启动且未设置 `LINGXI_AUTOSTART=0`，后台静默拉起桌面猫；
   - `PreInvocation`：上报 `running` 任务状态与当前输入摘要；
   - `Stop`：上报 `completed` 终态摘要；
   - 全部请求直连 `127.0.0.1:47811`（绕过系统代理，带本地 token 鉴权与 700ms 超时），始终输出合法空 JSON `{}`，绝不阻塞会话；
3. **规则与宿主技能**（`rules/AGENTS.md` + `skills/lingxi-agy/SKILL.md`）。

## 安装与校验

在仓库根目录执行：

```sh
agy plugin validate ./integrations/hosts/agy/plugin --strict
agy plugin install ./integrations/hosts/agy/plugin
agy plugin list
```

如需临时关闭或卸载：

```sh
agy plugin disable lingxi
agy plugin enable lingxi
agy plugin uninstall lingxi
```

## 验收

1. 运行 `agy plugin list`，确认 `lingxi` 已安装且为启用状态。
2. 新开一个 `agy` 会话，打开灵犀主界面 →「Agent 接入」→「Antigravity」，状态应显示「已登记」或「最近报告」。
3. 在会话中直接让 Antigravity 调用 `lingxi_state` 或 `lingxi_act`（例如“让桌上的小猫跟我招手打招呼”），桌面猫应立即响应并在气泡中带 Antigravity 标识。
