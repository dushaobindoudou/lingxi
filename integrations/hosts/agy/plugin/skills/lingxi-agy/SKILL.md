---
name: lingxi-agy
description: >-
  在 Antigravity（agy）中驱动灵犀桌面猫伴侣：通过 lingxi_* MCP 工具控制动作、表情、气泡、玩具、记忆与提醒，并配合生命周期钩子汇报任务状态。
---

# lingxi-agy — 灵犀桌面猫的 Antigravity 宿主技能

当用户在 Antigravity 会话中提到「灵犀」「桌面猫」「小猫」或希望和桌上的小猫互动、设提醒、查状态时激活本技能。

## 工具速查（14 个 MCP 工具）

| 工具 | 用途 |
|---|---|
| `lingxi_act` | 一步组合触发动作（支持中英文别名）、表情、说话或移动 |
| `lingxi_say` | 让小猫在头顶气泡说一句话 |
| `lingxi_express` | 设置表情或播放单个动作 |
| `lingxi_play` | 放下或收走玩具（`yarn` 毛线球、`feather` 逗猫棒、`laser` 激光笔、`pet` 撸猫） |
| `lingxi_perform` | 触发特效（遵守自动特效开关与冷却） |
| `lingxi_state` | 查看小猫当前位置、姿态、心情与附近状态 |
| `lingxi_capabilities` | 列出当前可用的全部动作、表情、主题与特效 |
| `lingxi_remember` / `lingxi_recall` | 写入或读取小猫记住的主人信息 |
| `lingxi_remind` | 设定稍后提醒 |
| `lingxi_task` | 手动上报长任务进度、阻塞、需确认或完成摘要（固定 `agent: "agy"`） |
| `lingxi_look` | 调整视角或主题（仅在用户明确要求时调用） |
| `lingxi_register` | 更新 Antigravity 的名称/徽标（id 固定 `agy`） |
| `lingxi_reload_assets` | 重新加载用户自定义资源 |

## 互动原则

1. **先读状态再决定**：如果不确定小猫正在做什么，先调 `lingxi_state`；不确定动作名时先调 `lingxi_capabilities` 或直接传中文动作名给 `lingxi_act`。
2. **稳定身份**：插件钩子已在 `SessionStart` 注册 `agy`（`Antigravity` / `AG`），日常只需自然交互，无需新建临时 agent id。
3. **桥接不可达时如实说明**：如果工具返回桥接不可达，提示用户确认 `/Applications/灵犀.app` 是否正在运行（默认监听 `127.0.0.1:47811`），不要假装执行成功。
