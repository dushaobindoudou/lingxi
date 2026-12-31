---
name: lingxi-agy
description: >-
  Read alongside the lingxi skill when driving 灵犀 desktop companions from Antigravity (agy):
  通过 lingxi_* MCP 工具与 6 阶段生命周期钩子，在会话开始、一轮开始、需要用户回答、工具失败与回合结束时同步状态；
  钩子只报关键节点，其余由模型补内容与心情。
---

# lingxi-agy — 灵犀桌面伙伴的 Antigravity 宿主技能

当用户在 Antigravity 会话中提到「灵犀」「桌面猫」「小猫」「小伙伴」或希望和桌面角色互动、设提醒、查状态，或执行重要多步任务时激活本技能；通用契约与互动预算以共享 `lingxi` 技能为准。

## 钩子已经报了什么（只报关键节点）

本插件的 `hooks.json` + `hooks/agy-event.mjs` 接管 Antigravity 全部 6 个周期节点，但**只在要紧的时刻开口**：

| 周期 | 角色收到的信息 |
|---|---|
| `SessionStart` | 登记 `agy`（Antigravity / `AG`）身份；应用没开时后台拉起；上报 `queued` |
| `PreInvocation` | 一轮开始时上报一次 `running`（**不带用户原话**）；刚答完选择题时再报一次 `running` |
| `PreToolUse` | 只有 `ask_question` 报 `needs_input`（带上问题原文）；高风险命令前发**一次** `alert` 提醒；其余工具调用静默 |
| `PostToolUse` | 只有工具**失败**时报 `failed`（写清哪一步、什么错）；选择题答完切回 `running`；正常完成不报 |
| `PostInvocation` | 不报——回合怎么结束由 `Stop` 说 |
| `Stop` | 正常结束读 transcript 末条结论句作为 `result`；`ERROR`→`failed`；`USER_CANCELED`→`cancelled`；达到上限→`needs_input`（等你指示是否继续） |

钩子**不猜 `mood`**（它没读内容）、**不转发用户原话**、**不自己发气泡**（唯一例外是高风险命令那一条 alert）。
普通命令、改文件、查阅资料一律静默——猫是关键消息的传达者，不是每条命令的日志。

## 你要补的：内容、心情、等待

钩子给的是「发生了哪一类事」，只有你读得懂**这件事是什么、做得怎么样**：

1. **开始长任务**：`lingxi_task({ state: 'running', taskId, kind, mood, summary })`，写清目标与语气（`anxious` / `curious` / `tender` …）。
2. **需要用户决定、授权或补充信息**：`lingxi_task({ state: 'needs_input' | 'needs_approval', taskId, summary })`，把问题原样写清楚。钩子只覆盖 `ask_question`，其余等待（授权、外部流程）只有你知道。
3. **结束**：`lingxi_task({ state: 'completed' | 'failed' | 'cancelled', taskId, mood, summary })`，写「任务名 + 具体结果 + 下一步」，同一 `taskId`，最多 140 字，不写「搞定」。你报过之后，桌面端会自动让 `Stop` 钩子闭嘴，不会念两遍。
4. **不漏也不重**：每件真实的事都要有终态；同一结果只报一次；不要因为钩子报过就跳过自己的终态报告，也不要因为它又来一条就补报。
5. **重点时刻可以点名一个动作**：`lingxi_task({ ..., action })`，先 `lingxi_capabilities` 查真实 id；只用于重要交付、里程碑、风险解除，一次任务最多一次。不认识的 id 会被忽略并回退到默认动作。

## 工具速查（18 个 MCP 工具）

| 工具 | 用途 |
|---|---|
| `lingxi_task` | 上报任务状态、进度、阻塞、需选择/授权、心情与最终摘要（固定 `agent: "agy"`） |
| `lingxi_act` | 一步组合触发动作（支持中英文别名）、表情、说话或移动 |
| `lingxi_say` | 让桌面角色在头顶气泡说一句话 |
| `lingxi_express` | 设置表情或播放单个动作 |
| `lingxi_play` | 放下或收走玩具（`yarn` 毛线球、`feather` 逗猫棒、`laser` 激光笔、`pet`/`petting` 撸猫、`none` 收走） |
| `lingxi_perform` | 触发特效（遵守自动特效开关与冷却） |
| `lingxi_state` | 查看角色当前位置、姿态、心情与附近状态 |
| `lingxi_capabilities` | 列出当前可用的全部动作、表情、主题与特效 |
| `lingxi_remember` / `lingxi_recall` | 写入或读取记住的主人信息 |
| `lingxi_remind` / `lingxi_reminders` / `lingxi_cancel_reminder` | 设定、查看与取消稍后提醒（含健康计划项） |
| `lingxi_wellness` | 读取健康负荷/冷却与建议；`nudge: true` 真正驱动内置健康关怀（气泡+表情+动作+通知，写入 25 分钟冷却） |
| `lingxi_configure` | 读取或修改全部设置，含 `healthPlan` 自动健康节律与 `humanLines` 角色台词 |
| `lingxi_look` | 调整视角或主题（仅在用户明确要求时调用） |
| `lingxi_register` | 更新 Antigravity 的名称/徽标（id 固定 `agy`） |
| `lingxi_reload_assets` | 重新加载用户自定义资源 |

## 互动原则

1. **先读状态再决定**：不确定角色正在做什么时先调 `lingxi_state`；不确定动作名时先调 `lingxi_capabilities`。
2. **稳定身份**：插件钩子已在 `SessionStart` 注册 `agy`（`Antigravity` / `AG`），无需新建临时 agent id。
3. **桥接不可达时如实说明**：如果工具返回桥接不可达，提示用户确认 `/Applications/灵犀.app` 是否正在运行（默认监听 `127.0.0.1:47811`），不要假装执行成功。

## 接入引导

遵循系统层 `lingxi` 的接入引导规则：需要检查或连通本机其他 AI 宿主时运行 `lingxi connect`（不要手改其他宿主配置）。
