---
name: lingxi-agy
description: >-
  在 Antigravity（agy）中驱动灵犀桌面伙伴（猫与小伙伴角色）：通过 lingxi_* MCP 工具与完整 6 阶段生命周期钩子，在动作发出前、结束后及切换选择时同步状态、情绪、气泡、玩具、记忆与提醒。
---

# lingxi-agy — 灵犀桌面伙伴的 Antigravity 宿主技能

当用户在 Antigravity 会话中提到「灵犀」「桌面猫」「小猫」「小伙伴」或希望和桌面角色互动、设提醒、查状态，或执行重要多步任务时激活本技能。

## 全周期自动提示（6 大生命周期钩子）

本插件的 `hooks.json` + `hooks/agy-event.mjs` 已自动接管 Antigravity 全部 6 个周期节点：

| 周期 | 触发时机 | 角色收到的信息 |
|---|---|---|
| `SessionStart` | 新会话启动 | 自动登记 `agy`（Antigravity）身份，未启动时后台拉起，并提示已连接 |
| `PreInvocation` | 新一轮指令发出前 | 上报 `running` + 用户指令摘要，角色立刻知道即将开始处理 |
| `PreToolUse` | 必要动作发出前 / 切换选择时 | `ask_question` 立刻触发 `needs_input` 提醒选择；`update_steps` 播报步骤切换；命令/改文件/派子代理/联网在发出前给出明确提示（自动过滤 `lingxi_*` 防递归） |
| `PostToolUse` | 必要动作结束之后 | 工具失败立刻报 `failed` + 委屈安慰；选择确认后立刻切回 `running`；关键命令/修改完成后回执结果 |
| `PostInvocation` | 工具批次收尾 | 同步阶段进度，衔接下一轮思考 |
| `Stop` | 整个回合结束之后 | 区分正常完成（读取 transcript 末条结论句）、`ERROR`、`USER_CANCELED` 与步数上限，给出清晰收尾提示 |

## 配合 `lingxi_task` 补充任务语义与心情（参考 DSH）

钩子负责**确定性的全周期播报**；模型负责补充**只有你读得懂的任务内容与心情（`mood`）**：

1. **发之前 / 开始长任务**：调用 `lingxi_task({ state: 'running', taskId, kind, mood, summary })` 写清目标与语气（如 `anxious`、`curious`、`tender`）。
2. **需要用户切换 / 选择 / 授权**：调用 `lingxi_task({ state: 'needs_input' | 'needs_approval', taskId, summary })` 把核心问题原样写清楚。
3. **结束之后**：调用 `lingxi_task({ state: 'completed' | 'failed' | 'cancelled', taskId, mood, summary })` 写清「任务名 + 具体结果 + 下一步」（同一 `taskId`，最多 140 字；不写“搞定”）。模型主动上报后，桌面端会自动抑制 `Stop` 钩子的重复兜底，不会念两遍。

## 工具速查（14 个 MCP 工具）

| 工具 | 用途 |
|---|---|
| `lingxi_task` | 上报任务状态、进度、阻塞、需选择/授权、心情与最终摘要（固定 `agent: "agy"`） |
| `lingxi_act` | 一步组合触发动作（支持中英文别名）、表情、说话或移动 |
| `lingxi_say` | 让桌面角色在头顶气泡说一句话 |
| `lingxi_express` | 设置表情或播放单个动作 |
| `lingxi_play` | 放下或收走玩具（`yarn` 毛线球、`feather` 逗猫棒、`laser` 激光笔、`pet` 撸猫） |
| `lingxi_perform` | 触发特效（遵守自动特效开关与冷却） |
| `lingxi_state` | 查看角色当前位置、姿态、心情与附近状态 |
| `lingxi_capabilities` | 列出当前可用的全部动作、表情、主题与特效 |
| `lingxi_remember` / `lingxi_recall` | 写入或读取记住的主人信息 |
| `lingxi_remind` | 设定稍后提醒 |
| `lingxi_look` | 调整视角或主题（仅在用户明确要求时调用） |
| `lingxi_register` | 更新 Antigravity 的名称/徽标（id 固定 `agy`） |
| `lingxi_reload_assets` | 重新加载用户自定义资源 |

## 互动原则

1. **先读状态再决定**：不确定角色正在做什么时先调 `lingxi_state`；不确定动作名时先调 `lingxi_capabilities`。
2. **稳定身份**：插件钩子已在 `SessionStart` 注册 `agy`（`Antigravity` / `AG`），无需新建临时 agent id。
3. **桥接不可达时如实说明**：如果工具返回桥接不可达，提示用户确认 `/Applications/灵犀.app` 是否正在运行（默认监听 `127.0.0.1:47811`），不要假装执行成功。
