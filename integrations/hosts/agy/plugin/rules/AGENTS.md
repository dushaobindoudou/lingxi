# 灵犀桌面猫（Antigravity 插件约定）

- 本插件通过 `mcp_config.json` 提供 14 个 `lingxi_*` 工具，并通过 `hooks.json` 自动把 `SessionStart` / `PreInvocation` / `Stop` 上报到本机灵犀桥接（`127.0.0.1:47811`），固定署名 `agy`（Antigravity）。
- 用户让桌面猫说话、做动作、改表情、放玩具、记事、提醒时，优先调用 `lingxi_act`、`lingxi_say`、`lingxi_play`、`lingxi_remember`、`lingxi_remind` 等工具，不要伪造已经执行的回执。
- 不要在每次工具调用时重复调用 `lingxi_register` 或编造新的 agent id；身份固定为 `agy`。
- 只有用户明确要求改视角或换主题时才调用 `lingxi_look`；自动特效遵守桌面端设置与冷却，不强行打断用户。
