# lingxi-agy — 灵犀的 Antigravity（agy）原生插件

本目录提供符合 Antigravity（`agy`）原生插件规范的完整集成包，一次安装即可同时获得：

1. **14 个 `lingxi_*` MCP 工具**（通过 `plugin/mcp_config.json` 启动零依赖本机 MCP 服务，含最新组合控制工具 `lingxi_act` 与任务上报 `lingxi_task`）；
2. **完整 6 阶段生命周期钩子**（`plugin/hooks.json` → `hooks/agy-event.mjs`）：
   - `SessionStart`：向灵犀登记 `agy`（`Antigravity` / `AG`）身份；若应用未启动且未设置 `LINGXI_AUTOSTART=0`，后台静默拉起桌面应用，并提示会话已连接；
   - `PreInvocation`：新一轮指令发出前上报 `running` 状态与任务摘要，并在用户刚完成选择后播报继续推进；
   - `PreToolUse`（`matcher: "*"`）：任何必要动作发出来之前提示角色（执行命令含高风险警觉、修改/写入文件、派出子代理、联网查阅）；遇到 `ask_question` 立刻上报 `needs_input` 提醒选择；遇到 `update_steps` / 协同模型切换及时播报阶段切换；自动过滤 `lingxi_*` 工具防递归；
   - `PostToolUse`（`matcher: "*"`）：必要动作结束之后汇报完成结果；工具失败立刻上报 `failed` + 委屈安慰；选择完成后立即切回 `running`；
   - `PostInvocation`：工具批次收尾时平滑刷新阶段进度；
   - `Stop`：回合结束后精准区分正常完成（自动读取 `transcriptPath` 末条助手结论句作为 `result`）、`ERROR`、`USER_CANCELED` 与上限阻塞，保证桌面角色清晰收尾；
   - 全部请求直连 `127.0.0.1:47811`（绕过系统代理，带本地 token 鉴权与 650ms 超时），始终输出合法空 JSON `{}`，绝不阻塞会话；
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
3. 在会话中发起常规命令、修改文件或选择提问，桌面角色会在动作发出前、切换选择时以及结束之后持续同步提示。
