---
name: lingxi-health
description: >-
  灵犀自适应健康关怀与节律规划技能：根据用户当前使用 AI 的连续时长、今日累计时长、
  交互频率与连续报错/挫败情绪，自动推断并温柔提醒喝口水、站一下伸懒腰、起来走走、
  远眺护眼、深呼吸别生气或深夜收工；并可直接驱动灵犀应用内置的健康关怀通道
  （气泡、表情、动作、系统通知、25 分钟冷却与自动节律开关），也支持结合长期记忆定制每日低打扰健康提醒。
  用户提到健康提醒、作息规划、喝水/起身/走走/护眼、久坐、情绪烦躁或需要伙伴按使用节奏关怀时使用。
---

# 灵犀自适应健康关怀与节律规划

本技能让 Agent 真正根据**用户当下与 AI 协作的真实负荷**（连续时长、交互频率、报错挫败密度、时段），
推断此刻最应该做的一个健康动作（喝口水、站一下、起来走走、远眺护眼、深呼吸别生气、深夜早歇），
并**驱动灵犀应用内置的健康能力**以低打扰、可跳过、零愧疚感的方式轻提醒；同时也支持为用户定制长期每日健康节律。

> [!NOTE]
> 默认静态模板 [assets/plan.json](assets/plan.json) 仅用于主界面「健康」一键开关（`health:*`）。
> 当 Agent 在工作流中触发健康判断或用户要求个性化规划时，优先走下面的实时推断与内置提醒流程。
> **不要只靠 `lingxi_say` / `lingxi_act` 口头提示**：有 MCP/CLI 时，用 `lingxi_wellness` 的 `nudge` 能力真正驱动应用的健康通道。

## 模式零：直接驱动内置健康提醒（优先，默认路径）

灵犀自带一条「健康关怀」送达通道：调用后由桌面伙伴统一播放**健康关怀气泡 + 温柔表情 + 对应动作 + 隐藏时系统通知**，自动写入 25 分钟冷却并同步给自动节律与其它已接入 Agent。

### 1. 读取实时状态

调用 `lingxi_wellness`（CLI：`lingxi wellness`），同时关注：

- `adaptiveHealth`：应用内置的自动健康节律是否开启。
- `shouldNudgeNow` / `cooldownRemainingMinutes`：现在能否提醒、冷却还剩几分钟。
- `primaryRecommendation` / `recommendations`：系统推断出的建议动作与内置话术。
- `nudgeableKinds`：可显式点名的六种 `kind`。

### 2. 用内置通道送达

| 场景 | MCP 调用 | CLI 调用 |
|---|---|---|
| 自然停顿处，按推断建议提醒 | `lingxi_wellness({ nudge: true })` | `lingxi wellness --nudge` |
| 用户明确点名某项（“提醒我喝口水 / 站起来 / 看看远处 / 该睡了 / 深呼吸”） | `lingxi_wellness({ nudge: true, kind: "hydrate" })` | `lingxi wellness --nudge --kind hydrate` |
| 用户要求“现在就提醒”，但仍在冷却期或离开检测中 | 追加 `force: true`（需 trusted 权限） | 追加 `--force` |
| 需要更贴切的个性化短句 | 追加 `text: "……"`（≤120 字） | 追加 `--text "……"` |

- `kind` 取值：`calm_down`（深呼吸别生气）、`wind_down`（深夜收工）、`walk_around`（起来走走）、`stand_stretch`（站一下伸懒腰）、`hydrate`（喝口水）、`eye_rest`（远眺护眼）。不传 `kind` 时用推断出的 `primaryRecommendation`。
- 成功后**不要**再用 `lingxi_say` / `lingxi_act` 重说一遍；冷却已由内置通道记录。
- 返回 `ok: false` / `delivered: false` 时按 `reason` 处理：
  - `cooldown`：用户没有明确要求就安静跳过，不要 `force`；用户明确说“现在提醒我”才带 `force: true`。
  - `away`：用户不在屏幕前，等回来或由自动节律送达；只有明确要求立刻发系统通知才 `force`。
  - `no_recommendation`：当前状态平稳；用户没点名就跳过，用户点名了就传对应 `kind`。
  - `unknown_kind`：改用上表六种之一。
  - `permission`：提示用户去「主界面 → Agent 接入 → 权限与日志」把当前 Agent 设为 trusted，或不带 `force` 调用。

### 3. 控制自动健康节律

- 用户希望“自动健康关怀 / 健康提醒常驻”时，确认/开启应用自动节律：
  - MCP：`lingxi_configure({ healthPlan: true })`
  - CLI：`lingxi config '{"healthPlan":true}'`
- 需要关闭时传 `false`。开启后应用每 30 秒结合实时负荷自动走**同一条健康通道**（每天/每轮受 25 分钟冷却与离开检测约束）。
- 用户完成休息后，可调用 `lingxi_wellness({ ackKind: "break" })`（CLI：`lingxi wellness --ack break`）记录休息并刷新冷却。

### 4. 文案铁律

- 简短、自然、第一人称口语，12–28 字，朗读顺耳。
- **绝对禁止角色名前缀**（禁止 `灵犀：`、`小猫说：`、`刻晴：`），直接说关心。
- **可跳过、零愧疚感**（用「方便的话喝两口温水」而不是「你怎么还不喝水」）。
- **不做医疗诊断、不推断疾病、不给治疗或用药建议**。

---

## 模式一：基于 AI 时长与交互频率的实时健康推断（核心默认）

### 1. 读取实时负荷指标

先调用 `lingxi_wellness`（CLI 用 `lingxi wellness`），必要时并行读取 `lingxi_state`（确认用户未在拖猫或玩玩具）：

| 字段 | 含义 |
|---|---|
| `adaptiveHealth` | 应用内置自动健康节律是否开启 |
| `continuousActiveMinutes` | 当前这轮连续使用 AI 的分钟数（中断 ≥ 20 分钟或离开屏幕 ≥ 10 分钟自动归零） |
| `todayActiveMinutes` | 今日累计活跃使用 AI 分钟数 |
| `interactionsLast15m` / `interactionsLast60m` | 近 15 分钟 / 近 1 小时交互次数（衡量对话与操作密集度） |
| `recentFailuresLast20m` / `frustratedStreak` | 近 20 分钟报错、挫败或焦虑信号数与连续次数 |
| `cadence` | 当前节奏档位：`idle` / `steady` / `intense` / `overheated` |
| `cooldownRemainingMinutes` / `shouldNudgeNow` | 距离下次自动轻提醒的冷却分钟数（默认 25 分钟冷却，避免打扰） |
| `primaryRecommendation` / `recommendations` | 系统按优先级推断出的建议动作列表 |
| `nudgeableKinds` | 可传给 `nudge` 的六种 `kind` |

### 2. 健康行为推断矩阵（一次只挑最贴切的一件事）

详细阈值、话术库与组合判断见 [references/planning-guide.md](references/planning-guide.md)：

| 行为 `kind` | 触发信号（时长 / 频率 / 情绪） | 伙伴表达方式与 `mood` |
|---|---|---|
| `calm_down`（别生气 / 稳一稳） | 连续挫败/报错 ≥ 2 次、近 20 分钟失败 ≥ 3 次，或高频交互（15 分钟 ≥ 12 次）伴随报错 | `mood: tender`，动作 `head-bump` / `purr-settle`：先接住情绪，提醒深呼吸、喝口温水、离报错页半分钟 |
| `wind_down`（深夜收工） | 本地 23:00–05:00 且连续使用 ≥ 25 分钟 | `mood: weary`，动作 `yawn`：提醒存好关键改动，早点歇着别硬扛 |
| `walk_around`（起来走走） | 连续使用 ≥ 90 分钟，或今日累计 ≥ 180 分钟 | `mood: weary`，动作 `stretch-front`：提醒离开座位走动 3–5 分钟、换换脑子 |
| `stand_stretch`（站一下 / 松肩颈） | 连续使用 ≥ 55 分钟，或近 15 分钟高频交互 ≥ 10 次 | `mood: playful`，动作 `stretch-front`：提醒站起身转转肩膀、活动手腕和脖子 |
| `hydrate`（喝口水） | 连续使用 ≥ 35 分钟，或近 1 小时交互 ≥ 10 次 | `mood: tender`，动作 `slow-blink`：提醒顺手喝两口温水润润嗓子 |
| `eye_rest`（远眺护眼） | 连续使用 ≥ 25 分钟且近 15 分钟交互 ≥ 7 次（盯屏密集） | `mood: tender`，动作 `slow-blink`：提醒抬头看远处 20 秒、多眨眨眼 |

### 3. 克制触达与冷却闭环

1. **先查状态再开口**：若 `shouldNudgeNow === false`（仍在冷却期或状态平稳），或用户正在拖猫/玩玩具，**安静跳过**，不刷屏（用户明确要求立即提醒时才用 `force: true` + `kind`）。
2. **用内置通道送一次**：在当前任务刚告一段落、或用户情绪明显紧绷时，调用 `lingxi_wellness({ nudge: true })`（CLI：`lingxi wellness --nudge`），可附 `text` 个性化短句；内置通道会自动播放气泡/表情/动作、写入 25 分钟冷却并置 `shouldNudgeNow=false`。**只有旧版应用没有 `nudge` 能力时**，才退回 `lingxi_act`/`lingxi_say` 后再 `lingxi_wellness({ ackKind: "<kind>" })`。
3. **顺手加一条延时兜底**：若用户正在冲刺回复「忙完这段再歇」，可用 `lingxi_remind({ inMinutes: 20, text: "...", mood: "tender" })` 约好 20 分钟后再轻提醒一次。
4. **文案铁律**：
   - 简短、自然、第一人称口语，12–28 字，朗读顺耳。
   - **绝对禁止角色名前缀**（禁止 `灵犀：`、`小猫说：`、`刻晴：`），直接说关心。
   - **可跳过、零愧疚感**（用「方便的话喝两口温水」而不是「你怎么还不喝水」）。
   - **不做医疗诊断、不推断疾病、不给治疗或用药建议**。

---

## 模式二：长期每日健康节律规划（五步流程）

当用户明确说「帮我规划每日健康提醒 / 调整作息计划」时执行：

1. **并行读现状**：调用 `lingxi_recall`、`lingxi_wellness`、`lingxi_reminders`，摸清用户作息、日常高峰时段和现有提醒（识别默认开关 `health:*`）。仅在核心未知项缺失时追问 2–3 个短问题（开工/午休/收工窗口、最想改善的 1–2 点、免打扰时段）。
2. **生成 3–6 条低打扰锚点**：结合已知习惯与实时高峰频率，常规间隔 ≥ 60 分钟，绕开深度心流与会议块。
3. **先给草案表确认**：展示「时间 / 提醒内容 / 情绪 / 安排理由」表格及冲突清理说明，经用户确认后再写入。
4. **落地写入并沉淀非医疗偏好**：
   - 用 `lingxi_cancel_reminder` 清理重复旧项；
   - 按本地时间计算 `dueAt`（毫秒时间戳，已过或不足 2 分钟顺延明天），逐条 `lingxi_remind({ text, dueAt, mood, repeatEveryMinutes: 1440 })`；
   - 用 `lingxi_remember({ kind: "owner", text: "..." })` 记录 1–2 条非医疗作息偏好（严禁写病史、症状、体检数值或隐私凭据）。
5. **周期复盘调整**：用户反馈太吵或节奏变化时，优先删减/平移现有条目，而非持续叠加。

## 兼容说明

- 未启用 MCP 的宿主可直接使用 CLI：`lingxi wellness` / `lingxi wellness --nudge [--kind <kind>] [--text "..."] [--force]` / `lingxi wellness --ack <kind>` / `lingxi recall` / `lingxi reminders` / `lingxi remind` / `lingxi config '{"healthPlan":true}'`。
- 内置健康通道会自动遵守 25 分钟冷却、用户离开屏幕等待遇，并同步给自动节律（`adaptiveHealth`）与所有接入的 Agent。
- 锁屏或离开电脑时，灵犀会自动暂缓到期提醒，并在离开超过 10 分钟后重置本轮连续久坐计时。
