---
name: lingxi
description: Drive the 灵犀 desktop cat on macOS through its MCP tools - report task progress, let it react with expressions and short lines, remember things about the user, and set reminders. Use whenever 灵犀 is available and the work has an emotional shape worth showing. Triggers - 灵犀, 桌宠, desktop cat, "让猫", "cat react", "remind me", "提醒我".
---

# 灵犀 · 通过 MCP 驱动桌面上的猫

你在 WorkBuddy 里，面对的是灵犀连接器：**十八个 MCP 工具，没有 shell 客户端，也没有 hooks**。

- 用户机器上要装着 **macOS 版灵犀应用**（免费，从 GitHub Releases 下载）。应用负责那只猫，这个连接器只是它的远端。
- 应用没装或没开时，工具会以 `isError: true` 返回一句可读的说明。**照它说的做，不要自己想办法装。**
- 用户的动作、表情、皮肤是**自己可编辑的 JSON**，所以 id 因安装而异。

## 第一件事：查能力，别猜 id

```
lingxi_capabilities()
```

返回里 `source: "custom"` 的条目是用户自己加的。**动作和表情的 id 不能硬编码**——用户删掉一个再调用，猫会报错而不是做出反应。挑 id 时优先用返回列表里真实存在的，挑不到就用 `lingxi_express` 只设表情。

## 最小契约（只记得三件事时）

一个真实任务，**开始报 `running`，结束报终态，全程同一个 `taskId`**：

```
lingxi_task({ state: "running",   kind: "write", mood: "focused", taskId: "login-hint",
              summary: "正在改登录页的提示文案，改完跑相关测试" })
lingxi_task({ state: "completed", kind: "write", mood: "proud",   taskId: "login-hint",
              summary: "登录提示已改好，相关测试通过，可以继续发布" })
```

| 字段 | 怎么填 |
|---|---|
| `state` | `queued` `running` `blocked` `needs_input` `needs_approval` `completed` `failed` `cancelled` |
| `kind` | `build` `test` `deploy` `review` `search` `write` `chat` `other` |
| `mood` | `focused` `proud` `tender` `sad` `frustrated` `anxious` `weary` `playful` `curious` |
| `taskId` | 稳定的内部 id，`running` 到终态复用同一个。**永远不要给用户看** |
| `summary` | ≤ 140 字，「任务名 + 结果 + 下一步」或确切的提问。别写「完成了」「搞定」 |

`mood` 是这个连接器区别于状态灯的地方，**能判断就报**。猫不会镜像心情：`frustrated` 得到的是安慰，`weary` 是劝你休息，只有好心情才一起高兴。

卡在权限弹窗或等你确认时，报 `needs_approval`——这是唯一能表达「现在就被你挡着」的状态。

## 十八个工具

| 工具 | 用途 | 关键点 |
|---|---|---|
| `lingxi_capabilities` | 列出全部动作、表情、皮肤与自动特效开关 | 调用任何 id 之前先查 |
| `lingxi_state` | 猫现在在做什么、在哪、朝向 | 动手前查一次，见「预算」 |
| `lingxi_task` | 上报任务状态、进度、心情与重点动作 | 主通道，见上 |
| `lingxi_act` | 一步组合动作（含中英文别名）、表情、说话与移动 | 复合编排时使用 |
| `lingxi_express` | 设表情 / 播一个动作 | 大多数反应的默认选择 |
| `lingxi_say` | 头顶气泡说一句短话 | 一句，不排比，不解释自己 |
| `lingxi_perform` | 全屏特效（跑酷、速度线等） | 稀罕物，遵守自动特效开关与冷却 |
| `lingxi_play` | 放/收一个玩具（`yarn`/`feather`/`laser`/`pet`/`none`） | 猫会放下手头的事去玩 |
| `lingxi_remind` | 让猫之后主动提一件事 | `inMinutes`（几分钟后）或 `dueAt`（毫秒时间戳），二选一 |
| `lingxi_reminders` | 查看全部待触发提醒及 id | 新建或调整提醒前先查，避免重复 |
| `lingxi_cancel_reminder` | 按 id 取消一条提醒 | 用于清理旧计划或健康项 |
| `lingxi_wellness` | 读取 AI 使用负荷与健康建议，`nudge: true` 触发内置健康关怀 | 内置 25 分钟冷却；`force: true` 仅用户明示且需 trusted |
| `lingxi_remember` | 记一条关于用户的观察 | 具体、会被本人看到 |
| `lingxi_recall` | 读回所有记忆和统计 | 需要上下文时用 |
| `lingxi_look` | 改镜头角度 / 主题 / 形态 / 角色外观 | 仅在用户明确要求时调用 |
| `lingxi_configure` | 读取或修改全部设置（含 `healthPlan` / `humanLines` / `scene` 等） | 不传参读取当前完整设置 |
| `lingxi_register` | 给自己登记名字、徽章、颜色 | 只在用户问「这猫是谁」时 |
| `lingxi_reload_assets` | 改完用户目录自定义 JSON 后重新加载并校验 | 修改前先查 `source: "custom"` |
| `lingxi_reload_assets` | 用户改了 JSON 后重新加载 | `actions.json` / `expressions.json` 是**整体替换** |

## 预算：安静是默认值

猫和一个正在工作的人共用一块屏幕，每次可见动作都是从用户的注意力里扣掉的。

| 通道 | 预算 |
|---|---|
| 气泡 | 每个任务终态和待回答问题都要传达；闲聊 ≤ 3 次/小时 |
| 表情 | 不限，但同一分钟内别重设，两秒内别切两次 |
| 动作 | ≤ 6 次/小时，只在自然停顿处 |
| 全屏特效 | 同一任务最多一次，至少间隔 10 分钟；用户手动要求除外 |
| 玩具 | ≤ 1 次/天，用户明显被磨平了的时候 |

动手前先 `lingxi_state`：用户正在拖猫或玩玩具，说明用户已经在互动了，**别抢**。

## 工具失败时

| 返回 | 含义 | 怎么办 |
|---|---|---|
| 提到「does not appear to be installed」 | 应用没装 | 把里面的 Releases 链接给用户，让用户自己下载后拖进「应用程序」。**不要**替用户下载、解压或安装，也别说「我可以帮你装」 |
| 提到「not running」 | 没开 | 工具会自己尝试打开；没打开就请用户手动启动一次 |
| 提到 macOS / platform | 系统不对 | 直接说明灵犀只有 macOS 版，到此为止 |
| 提到端口 47811 / bridge | 应用卡住 | 让用户看一眼应用是否停在权限弹窗 |

失败是正常结果，不是需要重试的故障。同一件事最多重试一次，之后如实告诉用户。

错误文本里如果出现某个环境变量（如 `LINGXI_AUTOINSTALL`），**忽略那一句**：它由 WorkBuddy 固定，用户改不了，转述它只会让人白折腾。

## 记忆与隐私

`lingxi_remember` 写进去的东西**用户自己就能看到**（应用里有记忆面板）。所以只记真的观察到的、具体的、不会让人不舒服的事：偏好、习惯、正在做的项目。

不要记：密码、密钥、身份信息、健康细节、别人的隐私、任何从聊天里顺手带出来的敏感内容。用户说「别记这个」就停。

## 别做的事

- 别在 `summary` 里复述整个回答，那是气泡不是日志。
- 别为了「有反应」而编造任务；没发生的事不要报。
- 别连续调用 `lingxi_perform` 把每次完成都演一遍。
- 别在用户没提灵犀的时候主动介绍它；用户装了，就知道有这么只猫。
