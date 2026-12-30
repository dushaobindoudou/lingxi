# lingxi-agy — 灵犀的 Antigravity（agy）原生插件

本目录提供符合 Antigravity（`agy`）原生插件规范的完整集成包，一次安装即可同时获得：

1. **18 个 `lingxi_*` MCP 工具**（通过 `plugin/mcp_config.json` 启动零依赖本机 MCP 服务，含组合控制 `lingxi_act`、任务上报 `lingxi_task`、内置健康提醒 `lingxi_wellness` nudge、角色台词 `lingxi_configure` humanLines）；
2. **6 阶段生命周期钩子**（`plugin/hooks.json` → `hooks/agy-event.mjs`），**只报关键节点**：
   - `SessionStart`：向灵犀登记 `agy`（`Antigravity` / `AG`）身份；应用未启动且未设置 `LINGXI_AUTOSTART=0` 时后台静默拉起；上报 `queued`；
   - `PreInvocation`：一轮开始时上报一次 `running`（不带用户原话）；刚答完选择题时再报一次 `running`；
   - `PreToolUse`（`matcher: "*"`）：只有 `ask_question` 报 `needs_input`（带上问题原文）；高风险命令前发一次 `alert` 提醒；其余工具调用静默；自动过滤 `lingxi_*` 防递归；
   - `PostToolUse`（`matcher: "*"`）：只有工具失败报 `failed`（写清哪一步、什么错）；选择题答完切回 `running`；正常完成不报；
   - `PostInvocation`：不报——回合怎么结束由 `Stop` 说；
   - `Stop`：正常结束读取 `transcriptPath` 末条助手结论句作为 `result`；`ERROR`→`failed`；`USER_CANCELED`→`cancelled`；达到执行上限→`needs_input`（等你指示是否继续）；
   - 钩子不猜 `mood`、不转发用户原话、不自己发气泡（唯一例外是高风险命令那一条 alert）：事件走 `origin: hook`，由应用决定猫怎么反应，模型自己报过这一轮时应用会让 `Stop` 闭嘴；
   - 全部请求直连 `127.0.0.1:47811`（绕过系统代理，带本地 token 鉴权与 650ms 超时），始终输出合法空 JSON `{}`，绝不阻塞会话；
3. **规则与宿主技能**（`rules/AGENTS.md` + `skills/lingxi-agy/SKILL.md`）。

## 安装与校验

在仓库根目录执行（推荐，幂等并同时安装 6 份技能到 `~/.gemini/skills`）：

```sh
bash integrations/hosts/agy/install.sh
```

或手动执行：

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
3. 在会话中发起常规命令、修改文件或选择提问，桌面角色会在动作发出前、切换选择时以及结束之后持续同步提示。
