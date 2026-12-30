# 接入灵犀

## 先看这一条：skill 会不会被调用？

**不一定。** skill 是**建议性**的——模型读到了，然后自己决定要不要用。大多数会话里它想不起来。

所以接入分两层，两层都要装：

| | 谁触发 | 会漏吗 | 知道 `state` | 知道 `mood` |
|---|---|---|---|---|
| **插件 / hook** | 宿主，确定性 | **不会** | ✅ | ❌ 看不到内容 |
| **skill / MCP** | 模型自己 | 会 | ✅ | ✅ **核心价值** |

> **插件是下限，skill 是上限。**
> 插件保证"有事发生猫就有反应"；skill 让那个反应**知道这件事是关于什么的**。

适配器**故意不猜** `mood`——插件编一个出来，就是在瞎编整个设计赖以成立的那一个字段，
而且会在没人看得见的地方错。它留空，应用按 `focused` 处理，模型真有话说时再覆盖。

> **装哪一份：`hosts/`。** `integrations/hosts/<宿主>/` 下每个目录只为一个宿主负责，
> 按那个宿主的真实形态来做，是唯一的接入路径。上一版的通用插件目录 `integrations/plugins/`
> 已删除；装过 `plugins/claude-code` 的话重装一次 `hosts/claude`。取舍对比见
> [`hosts/README.md`](hosts/README.md)。

```sh
# Claude Code：插件会自己检查、安装、打开灵犀（复用已有数据），带 hooks、skill、/lingxi:setup
claude plugin marketplace add dushaobindoudou/lingxi
claude plugin install lingxi@lingxi

# Codex：原生插件（hooks + skill + MCP），同样会在会话开始时检查、安装、打开灵犀。
# Codex 第一次启动时会让你审核插件的 hooks（"hooks need review"），批准一次即可
codex plugin marketplace add dushaobindoudou/lingxi
codex plugin add lingxi@lingxi
# 不想用插件、或者想保留已有 notify 的，仍可用安装器（notify fanout，不覆盖原有通知器）：
<repo>/integrations/hosts/codex/install.sh

# WorkBuddy / CodeBuddy：插件市场（hooks + skill，会话开始时自动装/开灵犀）
/plugin marketplace add dushaobindoudou/lingxi
/plugin install lingxi@lingxi
# 要 MCP 和真实图标再跑一次：<repo>/integrations/hosts/workbuddy/install.sh

# WorkBuddy 技能市场：无需 shell 命令，在市场里搜「灵犀桌宠」直接安装。
# 只带 skill（模型驱动猫），不带 hooks/MCP；要完整接入再跑上面那条 install.sh。
# 发布包与流程：<repo>/integrations/hosts/workbuddy/marketplace/PUBLISH-GUIDE.md

# Cursor：用户级 hooks + MCP + skill。不改机器级署名：
<repo>/integrations/hosts/cursor/install.sh

# 豆包（Doubao）：无 hooks、无可写的 MCP/连接器配置面，形态是 skill + CLI 包装器
#（身份用包装器钉住 doubao，不改机器级 agent.json）：
<repo>/integrations/hosts/doubao/install.sh

# 任何 MCP 宿主：npm 包 lingxi-mcp（13 个工具 + lingxi CLI，应用没装时同样从 GitHub 装）
npx -y lingxi-mcp
# 只认 skill 的宿主
npx skills add https://github.com/dushaobindoudou/lingxi/tree/main/integrations/skills
```

**每一条都不用先装应用。** 插件的会话开始检查、MCP server 的连接、`lingxi up`、各宿主的
`install.sh` 第 0 步，用的是同一个安装器 [`shared/install-app.sh`](shared/README.md)：发现 Mac 上没有灵犀，
就从 GitHub Releases 下载最新版，校验 SHA256、bundle id、代码签名后装进「应用程序」并打开；装了就复用。
`LINGXI_AUTOINSTALL=0` 关掉自动安装，`LINGXI_AUTOSTART=0` 连启动一起关掉。

事件的**契约**是 [`schema/task-event.schema.json`](schema/task-event.schema.json)。
所有接入——hook、notify、MCP、curl——都只产出这一个对象。
**再接一个新宿主 = 写一个适配器，不需要动应用。**

重点时刻可以在事件里带一个 `action`（`GET /capabilities` 里的动作 id），只覆盖这一条事件的动作；
平时交给反应映射，用户改一次所有 agent 一起变。CLI 是 `lingxi task … --action <id>`，MCP 是
`lingxi_task({ …, action })`；hook 的事件永远不带——它只看到生命周期，判断不了这个时刻特不特别。

**hook 只报关键节点**：会话开始、一轮开始、需要用户回答或授权、失败、回合结束。普通工具调用静默，
不自己发气泡、不猜 `mood`、不转发用户原话——气泡和去重由应用统一仲裁。

接入时还要按实际场景检查并更新气泡配置：默认样式不适合所有应用。检查气泡与文字是否居中、
icon 的位置，以及正文与强调文字的颜色；居中和 icon 位置目前没有配置字段，需要结合渲染实现优化。
**每轮对话都要根据最新上下文更新任务 `summary`，结束时总结实际结果，避免展示的任务标题偏离当前工作。**
详见[气泡配置与每轮任务总结要求](../docs/19-agent-integration.md#接入时必须检查并更新气泡配置)。

---

## 下面是手动的三条路，按摩擦成本从低到高

规范见 [`docs/19-agent-integration.md`](../docs/19-agent-integration.md)；
运行中的应用会用 `GET /integration` 把契约原样吐出来，**以它为准**。

---

## 一、Skill + CLI（推荐）

```sh
./integrations/install-skills.sh
export PATH="$PATH:$(pwd)/integrations/cli"   # 可选，见下
lingxi health
```

**不加 PATH 也能用,连仓库都不用有**——应用每次启动会把 CLI 写到:

```
~/Library/Application Support/com.dushaobin.lingxi-desktop/bin/lingxi
```

`curl -s localhost:47811/health` 返回里的 `cli` 字段就是它的绝对路径(这个接口免鉴权)。
依赖只有 `curl` + `python3`(或 `node`),**不需要 jq**。

### 能力对比:CLI 是 MCP 的超集

| | MCP | CLI |
|---|---|---|
| 说话/表情/动作/特效/玩具/视角 | ✅ | ✅ |
| 报告任务(含 `mood`)、记忆、提醒、重载资源 | ✅ | ✅ |
| `activity` 谁在干什么 | ❌ | ✅ |
| `events` 事件历史 | ❌ | ✅ |
| `unremind` 取消提醒 | ❌ | ✅ |
| `raw` 任何未包装接口 | ❌ | ✅ |

**所以只用 skill 就能驱动全部能力。** MCP 仍然有用(带类型的 schema、逐工具权限),
但不是必需的。

装好之后 **Claude Code 和 Codex 都能用**——两者都读 `<目录>/<技能名>/SKILL.md`。每个宿主装两层：
同一份系统层 `lingxi`（灵犀的行为规则，所有宿主一字不差），加上这个宿主自己的宿主层 `lingxi-<宿主>`
（身份、宿主已自动报了什么、应用由谁启动）。分层规则见 [`hosts/PLUGIN-STANDARD.md`](hosts/PLUGIN-STANDARD.md) 六。
目录各不相同：

| Agent | 位置 |
|---|---|
| Claude Code（用户级） | `~/.claude/skills/` |
| Codex（用户级） | `~/.codex/skills/` |
| 本仓库（项目级） | `./.claude/skills/`（加 `--project`） |

默认是**软链**，所以 `git pull` 一次，所有 agent 同时更新，不存在"哪份是最新的"。
要独立副本用 `--copy`。

### 为什么优先这条

MCP 的每个工具调用都是一次**授权面**——不少宿主会逐个工具弹确认，一轮里改三次表情就要过三次。
脚本只有一次。而且 `lingxi` 自己读 token，**没有任何要配置的东西**。

---

## 二、MCP server

宿主想要带类型的 schema、想逐工具控制权限时更合适。13 个工具。

**Claude Code / 任何 JSON 配置的客户端：**

```jsonc
{
  "mcpServers": {
    "lingxi": {
      "command": "node",
      "args": ["<repo>/packages/mcp-server/src/index.mjs"]
    }
  }
}
```

**不想要仓库的**：同一个 server 发布在 npm 上，`"command": "npx", "args": ["-y", "lingxi-mcp"]`，
应用没装时它会从 GitHub 装上（见 [`packages/mcp-server/README.md`](../packages/mcp-server/README.md)）。

**Codex**（`~/.codex/config.toml`，注意是 TOML 不是 JSON）：

```toml
[mcp_servers.lingxi]
command = "node"
args = ["<repo>/packages/mcp-server/src/index.mjs"]
```

token 由 server 自己从配置目录读，不用写进配置文件。
署名也不写在这里 —— 见下方「署名」，写进 `~/.lingxi/agent.json` 一次即可。

### 署名（`~/.lingxi/agent.json`，或 `LINGXI_AGENT`）

同一台机器上常常不止一个 agent 在驱同一只猫，而**猫只有一张脸**。应用按调用方自报的
`agent` 做仲裁并显示徽章，所以不报自己的调用会一律落成 `anonymous`（💻）——
用户分不清是谁在反应，`report` 也压不过 `anonymous` 的 `alert`。

**推荐做法：把身份写进机器级文件，一次配好，所有宿主共用。**

```json
// ~/.lingxi/agent.json
{ "id": "workbuddy", "name": "WorkBuddy", "badge": "🐧", "color": "#0AC89F" }
```

MCP server 与 `lingxi` CLI **读的是同一份文件**，所以两条路署名一致。
设了它，这个 server 的**每一次**调用都会带上这个 id，并在争夺舞台前自动
`POST /agents` 补注册（注册表是纯内存的，重启应用就没了，而 bridge token 是持久的
——所以"缓存一下已经注册过"这种优化在这里是错的）。

`LINGXI_AGENT` / `LINGXI_AGENT_NAME` / `LINGXI_AGENT_BADGE` / `LINGXI_AGENT_COLOR`
仍然有效，**优先级高于文件**，供单个宿主临时覆盖。

> ⚠️ **但不要把它们写进宿主的 MCP 配置里的 `env`。** 有些宿主（WorkBuddy 就是）
> 把第三方 MCP server 的授权按 `sha256(command|sorted(args)|sorted(env 的【键名】))` 记账，
> 往 `env` 里增删一个键就会换一个哈希、让已记录的信任失效，宿主于是**拒绝启动这个 server**
> ——工具在会话里凭空消失，而且因为进程没被拉起来，server 内部任何日志都不会执行，
> 从表象完全看不出是配置问题。身份放文件里，宿主的 `env` 就能一直留空，哈希永远有效。
> 细节见 `packages/mcp-server/src/bridge.mjs` 头部注释。

验证：

```sh
lingxi agents     # 应看到你的 id 带着你挑的徽章
```

---

## 三、直接 HTTP

```sh
TOKEN=$(cat "$HOME/Library/Application Support/com.dushaobin.lingxi-desktop/bridge-token")
curl -H "Authorization: Bearer $TOKEN" localhost:47811/integration
```

`GET /health` 是唯一免 token 的接口，它会告诉你 token 文件在哪。

**应用没开也不用手工去开。** 每个入口都带同一个检查模块：MCP server 在宿主连上时（`initialize`）、
Claude Code 的 `SessionStart` hook 在会话开始时、DSH 插件在加载时、CLI 在第一次请求前，发现桥不通就
`open -g -b com.dushaobin.lingxi-desktop`（不抢焦点），等桥起来再继续。`lingxi up` 是这个检查单独
拿出来的命令。不想要这个行为就设 `LINGXI_AUTOSTART=0`。接不通时先跑 `lingxi doctor`。
DSH 插件只负责尝试启动已安装的应用；缺失应用时由 [DSH skill](hosts/dsh/skills/lingxi-dsh/SKILL.md)
引导下载安装。只加载动态插件 JavaScript 不会自动加载 skill，需要在 DSH 的技能/profile 配置中加入两层 skill。
各入口什么时候查、为什么只在会话边界拉起，见 [docs/19](../docs/19-agent-integration.md)「零步之前」。

---

## Claude Code hooks（可选，额外的自动反应）

让猫对**每一轮对话**的开始和结束自动有反应，不需要模型主动调用：

主界面 →「Agent 接入」→「安装 Claude Code hooks」，或者：

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" localhost:47811/task-event \
  -H 'Content-Type: application/json' \
  -d '{"provider":"claude","state":"completed","kind":"chat","mood":"focused"}'
```

hook 走的是同一个 `/task-event`，只是形状不同（应用会自动识别两种）。

> hooks 报不出 `mood`——它们是对话生命周期事件，不知道内容。
> **想要猫真的懂在发生什么，让模型自己发 task event。** 这正是 skill 教它做的事。

---

## 装完检查

```sh
lingxi doctor          # 全部前置条件：应用 / 鉴权 / 署名 / 权限 / skill / 宿主
lingxi health          # 应用在不在、token 在哪
lingxi integration     # 完整契约
lingxi capabilities    # 全部动作 / 表情 / 主题，带 builtin/custom 来源标记
lingxi task completed test proud "接好了"    # 让猫反应一下
```
