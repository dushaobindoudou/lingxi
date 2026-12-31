# lingxi-cursor — 灵犀的 Cursor 本地插件

Cursor 接入是一个原生本地插件（`.cursor-plugin/plugin.json`），安装到
`~/.cursor/plugins/local/lingxi/`。规则、技能、hooks 与 MCP 都由 Cursor 插件系统一起加载。

| 插件内路径 | 作用 |
|---|---|
| `.cursor-plugin/plugin.json` | 插件清单：声明 `rules` / `skills` / `hooks` / `mcpServers` |
| `rules/lingxi.mdc` | `alwaysApply: true` 常驻规则，让模型知道每个真实任务要调 `lingxi_*` 工具 |
| `skills/` | 系统层 `lingxi`、`lingxi-authoring`、`lingxi-health`、`lingxi-dance`、`lingxi-lines` + 宿主层 `lingxi-cursor` |
| `hooks/hooks.json` + `hooks/lingxi-cursor.sh` | 会话开始、提交、回合结束必报给猫（确定性的一半） |
| `mcp.json` + `mcp/` | 18 个 `lingxi_*` MCP 工具；自带 server 副本，`LINGXI_AGENT=cursor` |
| `bin/lingxi-emit.mjs` | 事件上报脚本副本 |

旧版是散装接入（`~/.cursor/hooks.json`、`~/.cursor/mcp.json`、`~/.cursor/skills/` 软链）。
旧方案 hooks 虽然能上报事件，但技能清单从不进入 Cursor 会话上下文，模型也不会调用
`lingxi_*` 工具，所以桌面上「没有提示消息」。安装器会把旧版配置备份（`.bak-lingxi-*`）
后清理灵犀自己的条目，其他工具的 hooks 与 MCP server 原样保留。

## 行为约定

`stop` 只代表这一轮 Agent 回复结束，不证明用户的任务已经完成。会话名是打开聊天时起的，
后面的话题会离开它，所以 hook **不用会话名当摘要**。

提交事件只传达「新一轮开始」，不发送用户正文。`afterAgentResponse` 携带回复 `text`，
应用从中截一句结论，末尾问题则转为 `needs_input`；模型的具体 task 报告仍优先。
`stop` 本身只有状态，新安装的完成 stop 会让位于回复事件，避免把等待回答覆盖成 completed。
失败或取消仍由 stop 更新；旧的 stop-only 配置继续只更新状态。

输入契约依据 [Cursor 官方 Hooks 文档](https://cursor.com/docs/hooks)：公共字段
`conversation_id` / `session_id` 标识会话；`afterAgentResponse.text` 是回复正文；
`stop.status` 为 `completed` / `error` / `aborted`。命令参数补 `hook_event_name`，
回复只放在不落盘的 `result`，`summary` 保持生命周期描述。当前公开事件中没有通用授权弹窗通知。

身份**不写** `~/.lingxi/agent.json`。那个文件是机器级的，这台机器上可能已经签给别的宿主。
插件的 MCP 与 hook 各自带 `LINGXI_AGENT=cursor`，env 优先于那个文件。

## 安装

```bash
./integrations/hosts/cursor/install.sh --dry-run
./integrations/hosts/cursor/install.sh
```

安装器把 `integrations/hosts/cursor/plugin/` **复制**到 `~/.cursor/plugins/local/lingxi/`
（Cursor 不加载指向该目录之外的符号链接），并清理旧版散装配置。

装完在 Cursor 里 **Developer: Reload Window**，然后：

- Customize → Rules 应能看到 lingxi 规则（alwaysApply）
- Customize → Skills 应能看到 6 份灵犀技能
- Customize → MCP 里首次信任插件自带的 `lingxi` server，18 个工具才会出现

`sessionStart` 在猫没开时会后台 `open -g` 拉起；`LINGXI_AUTOSTART=0` 可关。

## 验收

```bash
~/.cursor/plugins/local/lingxi/hooks/lingxi-cursor.sh afterAgentResponse <<'EOF'
{"conversation_id":"cursor-e2e","text":"Cursor 通知链路检查通过。"}
EOF
lingxi events
```

最新一条应是 `provider=cursor`，摘要是「本轮回复结束」，实际气泡来自回复文本。
`beforeSubmitPrompt` 的 stdout 必须是 `{"continue":true}`，否则会拦住用户发消息。
Node 在每次执行时从 `LINGXI_NODE`、PATH、Homebrew 或 nvm 查找，支持从 Dock 启动的有限 PATH。

## 卸载

```bash
./integrations/hosts/cursor/install.sh --uninstall
```

只删 `~/.cursor/plugins/local/lingxi/` 并清理旧版散装条目，不改 `~/.lingxi/agent.json`。
