---
name: lingxi-doubao
description: Read alongside the lingxi skill when driving the 灵犀 desktop cat from 豆包 (Doubao). The PATH lingxi command always speaks as 豆包; the personal plugin hooks report turn start, end and questions; MCP offers no tools here.
metadata:
  display_name: 灵犀 · 豆包
  display_description: 在豆包里驱动 灵犀 桌面猫：以豆包身份报告任务与心情，回合开始、结束和提问由个人插件 hooks 自动上报。
---

# 灵犀 · 只在豆包上成立的事

这是宿主层，是 `lingxi` 那份系统层的**补充**。什么时候通知、`summary` 怎么写、心情、提醒、记忆、
预算——都在 `lingxi` 里，两份都要读。这里只写换个宿主就不成立的事。

## 一、身份和入口：PATH 上的 `lingxi` 就是豆包

插件把包装器装在 `~/.local/bin/lingxi`，每次调用都**固定以豆包的身份说话**，气泡上带豆包的头像；
桥通时它还会顺手补注册头像，应用重启也不丢。不用设 `LINGXI_AGENT`，也不用管 `~/.lingxi/agent.json`。

```bash
LINGXI_TASK_ID=weekly-report lingxi task running write focused "整理本周周报，汇总三个项目的进展"
LINGXI_TASK_ID=weekly-report lingxi task completed write proud "周报已整理好，三个项目各一段；还差你补一句下周计划"
```

重点时刻可以在命令末尾加 `--action <动作 id>`（先 `lingxi caps` 查当前真实 id），一次任务最多一次。

**只用 CLI。** 豆包任务里的 MCP 调用从没送达过本机，所以灵犀的连接器在豆包里不提供任何工具；
看到别处写着 `lingxi_task` 之类的工具名，在这里一律换成对应的 `lingxi` 命令。

## 二、确定性的一半：个人插件的 hooks，监听兜底

豆包桌面端的个人插件支持 Hooks。插件包里的 `com.doubao/hooks/hooks.json` 在四个时刻自动报给猫：

| 时刻 | 猫知道的 |
|---|---|
| 用户提交一条消息（`UserPromptSubmit`） | 这个会话开始了一轮（不采集用户原话，仅用工作区名作轻量标签） |
| 你调提问工具（`PreToolUse`，如 `interaction.ask`、`interaction_ask`） | 在等用户回答，能读到问题就附上问题 |
| 用户回答完（`PostToolUse`） | 这一轮继续跑 |
| 这一轮结束（`Stop`） | 从 `last_assistant_message` 报完成：末尾是问句就算在等你回答；取不到回复时只换表情，不播固定话术 |

个人插件没生效时（没装或没启用插件、旧版客户端），`install.sh` 装的回合监听 LaunchAgent 读豆包自己的日志兜底：
同样报开始、等你回答、结束；只在能读到这轮回复时说那一句，读不到就不出声。两条路不会同时出声——
hooks 报给猫后会留下标记，监听看见就让位。

所以**这一轮做成了什么、心情如何仍然由你报**：hooks 只报生命周期，不会替你总结。按系统层「不漏，也不重」：
每个任务开始报 `running`，结束报终态；需要用户决定、授权或补充信息时立刻报，把问题原样写进 `summary`。
你报过这一轮，应用会让随后到达的结束事件让位——不要因为它又来一条就补报，也不要因为它报了就跳过自己的终态报告。
回合结束不证明任务成功。失败、被挡住时报 `failed` / `blocked`，写清卡在哪。

## 三、应用的安装和启动

- 个人插件在这轮第一条消息发现灵犀没开时会在后台拉起（没装就从 GitHub 装），不抢焦点。
- 应用没开：`lingxi up` 在后台拉起并等它就绪；其它子命令遇到猫没开也会自己拉起一次。
- `lingxi` 找不到或气泡署名不是「豆」：接入没装好，告诉用户跑插件目录里的 `install.sh`（或 README 里的接入向导），
  不要自己改 PATH 或 `~/.lingxi/agent.json`。
- 拉不起来（没装应用、`LINGXI_AUTOSTART=0`）时它会说原因——照实告诉用户，不要假装做了。

## 四、确定性的一半装没装

先看个人插件的 hooks 最近有没有报过事件：

```bash
[ -f ~/.lingxi/doubao/plugin-hooks ] && [ -z "$(find ~/.lingxi/doubao/plugin-hooks -mmin +600)" ] && echo hooks-active || echo hooks-idle
```

`hooks-idle` 时再看兜底的回合监听在不在：

```bash
launchctl print "gui/$(id -u)/com.dushaobin.lingxi.doubao-watch" >/dev/null 2>&1 && echo installed || echo absent
```

- `hooks-active`：hooks 在报，什么都不用做。
- `hooks-idle` 且监听 `installed`：兜底在，也正常。
- 两边都没有：告诉用户跑一次插件目录里的 `install.sh`，并在豆包开放平台上传个人插件（`dbx upload --source personal`）。
  监听 plist 在而 launchd 没接管时，让用户重跑安装器或注销重新登录；`LINGXI_DOUBAO_WATCH=0` 会跳过监听。
- **不要自己 `launchctl load`，也不要读豆包日志手工补报**——那是重复的一条路，还会和监听抢着说。

## 接入引导

照系统层「第二步：接入引导」做，扫描写成 `lingxi connect`；本宿主（`doubao`）已接入，只问 `OFFER: yes` 列出的其他软件。