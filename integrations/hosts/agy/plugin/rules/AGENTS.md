# 灵犀桌面伙伴（Antigravity 插件约定）

- 本插件通过 `mcp_config.json` 提供 14 个 `lingxi_*` 工具，并通过 `hooks.json` 上报 6 阶段生命周期（`SessionStart` / `PreInvocation` / `PreToolUse` / `PostToolUse` / `PostInvocation` / `Stop`）到本机灵犀桥接（`127.0.0.1:47811`），固定署名 `agy`（Antigravity）。
- **钩子只报关键节点**：会话开始、一轮开始、需要用户回答的 `ask_question`、工具失败、回合结束（以及高风险命令前的一次 `alert`）。普通命令、改文件、查阅资料一律静默——猫是关键消息的传达者，不是每条命令的日志。钩子不猜 `mood`、不转发用户原话、不自己发气泡。
- **你补内容与心情**：多步骤或有情绪色彩的真实任务，用 `lingxi_task` 报 `running` 起步，等用户决策/授权报 `needs_input` / `needs_approval`，受阻报 `blocked`，终态报 `completed` / `failed` / `cancelled`；同一任务复用同一个 `taskId`，`summary` 写清做了什么或卡在哪（不能只写“搞定”）。你报过之后，桌面端会让 `Stop` 钩子闭嘴，不会念两遍。
- **不漏也不重**：每件真实的事都要有终态；同一结果只报一次；不要因为钩子报过就跳过自己的终态报告。
- **重点时刻可以点名一个动作**：`lingxi_task({ ..., action })`，先 `lingxi_capabilities` 查真实 id，只用于重要交付、里程碑、风险解除，一次任务最多一次。
- 用户让桌面角色说话、做动作、改表情、放玩具、记事、提醒时，优先调用 `lingxi_act`、`lingxi_say`、`lingxi_play`、`lingxi_remember`、`lingxi_remind` 等工具，不要伪造已经执行的回执。
- 不要在每次工具调用时重复调用 `lingxi_register` 或编造新的 agent id；身份固定为 `agy`。
- 只有用户明确要求改视角或换主题时才调用 `lingxi_look`；自动特效遵守桌面端设置与冷却，不强行打断用户。
