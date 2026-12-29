# 灵犀桌面伙伴（Antigravity 插件约定）

- 本插件通过 `mcp_config.json` 提供 14 个 `lingxi_*` 工具，并通过 `hooks.json` 自动上报完整 6 阶段生命周期（`SessionStart` / `PreInvocation` / `PreToolUse` / `PostToolUse` / `PostInvocation` / `Stop`）到本机灵犀桥接（`127.0.0.1:47811`），固定署名 `agy`（Antigravity）。
- **全周期让角色知情（参考 DSH 约定）**：
  - 钩子会自动在会话连接、新一轮指令发出前、重要工具执行前/结束后、步骤切换与选择提问（`ask_question` / `update_steps`）以及回合结束后通知桌面角色。
  - 对于多步骤或有情绪色彩的真实任务，你仍应通过 `lingxi_task` 主动补充更精准的**任务摘要与心情（`mood`）**：开始报 `running`，等用户决策/授权报 `needs_input` / `needs_approval`，受阻报 `blocked`，终态报 `completed` / `failed` / `cancelled`，同一任务全程复用同一个 `taskId`，`summary` 必须具体写清做了什么或卡在哪（不能只写“搞定”）。
- 用户让桌面角色说话、做动作、改表情、放玩具、记事、提醒时，优先调用 `lingxi_act`、`lingxi_say`、`lingxi_play`、`lingxi_remember`、`lingxi_remind` 等工具，不要伪造已经执行的回执。
- 不要在每次工具调用时重复调用 `lingxi_register` 或编造新的 agent id；身份固定为 `agy`。
- 只有用户明确要求改视角或换主题时才调用 `lingxi_look`；自动特效遵守桌面端设置与冷却，不强行打断用户。
