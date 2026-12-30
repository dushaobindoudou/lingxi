---
name: lingxi-hermes
description: Hermes-only rules for the 灵犀 desktop cat - read alongside the lingxi skill whenever you drive the cat from Hermes: native lingxi plugin tools, lifecycle hooks and CLI identity. Triggers - 灵犀, 桌宠, desktop cat, "让猫", "cat react", "remind me", "提醒我".
---

# 灵犀 · 只在 Hermes 上成立的事

这是宿主层，是 `lingxi` 那份系统层的**补充**。什么时候通知、`summary` 怎么写、心情、提醒、记忆、
预算都在 `lingxi` 里，两份都要读。这里只写 Hermes 特有的事。

## 一、身份与工具入口

- **原生插件 `lingxi`**：提供 18 个与 MCP 同名同语义的工具（`lingxi_capabilities`、`lingxi_task`、
  `lingxi_wellness`、`lingxi_configure` 等），直接出现在 Hermes 工具列表里；身份固定为 `hermes`。
  插件由 `~/.hermes/plugins/lingxi` 加载，需在 `~/.hermes/config.yaml` 的 `plugins.enabled` 中有 `lingxi`。
- **CLI**：终端里使用 `lingxi-hermes`（已固定 `LINGXI_AGENT=hermes`），或每条命令前加
  `LINGXI_AGENT=hermes`，否则会借用 `~/.lingxi/agent.json` 里别的宿主身份。
- **健康提醒**：`lingxi_wellness({ nudge: true, kind?, text?, force? })` 会真正驱动灵犀内置健康关怀
  （气泡、表情、动作、隐藏时系统通知，并写入 25 分钟冷却）；`lingxi_configure({ healthPlan: true })`
  控制应用自动健康节律。

## 二、hooks 自动报了什么

插件注册了 Hermes 生命周期 hooks，不经过模型：

| 时刻 | 灵犀收到的 |
|---|---|
| `on_session_start` | 注册/刷新 `hermes` 身份徽标 |
| `pre_llm_call` | 本轮任务 `running`（taskId 绑定 Hermes 会话） |
| `post_llm_call` | 回复完成后 `completed`，摘要取回复首段前 110 字 |

完整任务名、结果和心情仍然只有你知道：关键节点用 `lingxi_task` 主动报 `running` / `needs_approval` /
`needs_input` / `completed` / `failed` / `cancelled`，复用同一 `taskId`，`summary` 要具体。
已知真实会话 id 时传 `session`，便于和 hooks 对齐。

## 三、接入与排查

- 接入由 `integrations/hosts/hermes/install.sh` 完成（幂等）：软链插件、安装共享 skills 到
  `~/.hermes/skills/`、启用 `plugins.enabled: [lingxi]`、安装 `~/.local/bin/lingxi-hermes`。
- 确认插件已被 Hermes 加载：`hermes plugins list` 中 `lingxi` 为 enabled；或
  `hermes plugins enable lingxi`。修改插件后重启 Hermes 会话生效。
- 灵犀没开时插件会尝试后台拉起；仍不可达就如实告诉用户启动 `/Applications/灵犀.app`，不要假装成功。

## 接入引导

照系统层「第二步：接入引导」做，扫描写成 `LINGXI_AGENT=hermes lingxi connect`；本宿主（`hermes`）已接入，只问 `OFFER: yes` 列出的其他软件。
