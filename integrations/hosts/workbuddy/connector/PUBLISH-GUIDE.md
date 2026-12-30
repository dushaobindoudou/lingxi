# 把灵犀 MCP 连接器发布到 WorkBuddy 连接器市场

这份文档只讲连接器这条路。技能市场那条路在 `../marketplace/PUBLISH-GUIDE.md`，两者可以并存。
平台规则以 <https://open.workbuddy.cn/docs/connector> 为准。

## 零、这个连接器卖的是什么

| 能力 | 连接器 | 技能（另一条路） |
|---|---|---|
| 13 个带类型的 MCP 工具 | 有 | 没有（只能调 shell 客户端） |
| 工具级授权、参数校验 | 有 | 没有 |
| 每轮自动反应（hooks） | 没有（连接器不带 hooks） | 没有 |
| 装完即可用 | 要用户自己装灵犀应用 | 同 |

一句话：**连接器给的是"模型能准确调用"，不是"一定会自动反应"。**
详情页不要暗示后者，这是审核驳回率最高的一类。

## 一、包的结构

打包源是 `package/`，不是本目录。

```
package/
├── connector-meta.json       # 名称、描述、示例、source、版本
├── mcp.json                  # 唯一的 MCP Server
├── icon.png                  # 256×256，透明底，来自 assets/brand/lingxi-icon-v3.png
└── skills/lingxi/SKILL.md    # 教模型怎么用这 13 个工具
```

`mcp.json` 里这几件事是刻意的，改之前先读完：

| 字段 | 值 | 为什么 |
|---|---|---|
| `args` | `lingxi-mcp@1.2.2` | **钉死版本**。审核看到的就是这个版本，不会因为 npm 上了新版而变 |
| `runtime` | `node 22` | 用户不需要预装 Node；`packages/mcp-server` 要求 ≥ 22 |
| `staticEnv.LINGXI_AUTOINSTALL` | `0` | **禁止自动从 GitHub 下载安装 .app**。技能 v1.0.2 就是死在"主动代装"上 |
| `staticEnv.LINGXI_MCP_LOG` | `0` | 不往 `~/Library/Logs` 写访问日志，避免"静默落盘"的审查问题 |
| `staticEnv.LINGXI_AGENT*` | `workbuddy` / `WorkBuddy` / 🐧 / `#0AC89F` | 署名写死。不设就读 `~/.lingxi/agent.json`：只装连接器的人没署名，文件签给别的宿主时会顶着别人的名字。值与 `../install.sh` 一致 |
| `npmRegistries` | npmmirror → npmjs | 国内先走镜像。`pack.sh` 第 4 项会查**每个源**都有这一版，发新版后要等镜像同步 |

镜像没自动同步时可以手动触发，通常 1–2 分钟就到位：

```bash
curl -X PUT -H 'Content-Type: application/json' -d '{}' \
  https://registry.npmmirror.com/-/package/lingxi-mcp/syncs
# 返回 {"ok":true,"state":"waiting"}；然后轮询
curl -o /dev/null -w '%{http_code}\n' https://registry.npmmirror.com/lingxi-mcp/<版本>
```

## 二、本地校验

```bash
cd integrations/hosts/workbuddy/connector
./pack.sh --check      # 七项静态校验，不产出 zip
node smoke.mjs --call  # 按 mcp.json 真启动一次，握手 + 列工具 + 调一次 lingxi_state
```

想验「审核沙箱里长什么样」（应用不存在、桥不通）：

```bash
LINGXI_PORT=47899 LINGXI_APP_PATH=/nonexistent/lingxi.app node smoke.mjs --call
```

期望：握手正常、13 个工具列得出来、`lingxi_state` 返回一句人话 + Releases 链接。
**工具全报错是正常的**——审核员机器上没有那只猫，这里要验的是"报错可读、无副作用"。

## 三、打包

```bash
./pack.sh          # 连接器文件在 zip 第一层（先传这个）
./pack.sh --wrap   # 外面套一层 lingxi-cat-mcp/（上面那个解析失败再传）
```

产物在 `dist/`。校验不过不产出 zip。

## 四、提交

平台路径：**发布管理 → 连接器 → 右上角「创建」**。

| 步骤 | 做什么 | 注意 |
|---|---|---|
| 1 | 拖入 zip | 平台解包解析，生成连接器 ID |
| 2 | 补市场信息 | 分类、服务类目、图标；解析出来的字段改不了 |
| 3 | 提交审核 | 之后状态是「待审核」 |

### 可以直接抄的填写内容

**名称**：`灵犀桌宠`

**一句话介绍**：

> 让 macOS 桌面上的 3D 小猫复述任务进度、表达心情、提醒待办。需另装免费的灵犀应用。

**详细介绍**：

> 灵犀是一只住在 macOS 桌面上的 3D 小猫。这个连接器给它 13 个带类型的工具：
> 上报任务开始与结果、设置表情和动作、让猫说一句话、设置提醒、记录关于你的观察。
>
> 和通知的区别在于「心情」：模型可以判断这件事是得意、温柔、挫败、担心还是疲惫，
> 猫再决定怎么回应——失败得到的是安慰，不是又一条红色警告。
>
> **使用前需要**：macOS 12 及以上，以及灵犀桌面应用（免费，从官方 GitHub Releases 下载）。
> 连接器不下载、不安装任何软件，也不会改 WorkBuddy 的配置；
> 应用已安装但没开时，连接器会在后台把它打开；
> 应用没装时工具会返回一句说明和下载地址，由你自己决定装不装。

**分类**：`效率工具`、`桌面与系统`
**服务类目**：`工具-办公`

### 审核

- 连接器更新审核通过后 **10～15 分钟**同步生效。
- 驳回风险集中在两条：
  1. **沙箱里功能不可用**。审核机没有灵犀应用，13 个工具全返回错误。
     对策：错误信息可读（已改）、零副作用（`LINGXI_AUTOINSTALL=0` + 不写日志）、
     描述和 skill 都说清"需要另装应用"。**不要**为了"能演示"而让连接器自己去装。
  2. **描述与实际不符**。别写"每轮自动反应""自动安装"。
- 审核通过 ≠ 上架：回到 **发布管理 → 连接器**，点「发布」，选「公开发布」。

## 五、版本迭代

改了什么就按对应位置改：

| 改的是 | 改哪里 |
|---|---|
| 工具本身 | `packages/mcp-server` → 发 npm → 改 `mcp.json` 里的 `lingxi-mcp@x.y.z` |
| 介绍文案、示例 | `package/connector-meta.json`（`version` 加一） |
| 模型用法 | `package/skills/lingxi/SKILL.md` |

改完 `./pack.sh` 重新上传，后台点「更新版本」。

### npm 发布的一个坑

`lingxi-mcp` 在 npm 上的所有者是 **tudamu**。本机 `~/.npmrc` 里那条 npmjs 令牌属于
**dushaobindoudou**，不是 maintainer，`npm publish` 会 403 —— **不是缺令牌，是没权限**。

能发布的是 `~/.zshrc` 里的 `export NPM_TOKEN=...`（tudamu 的粒度令牌，
`package: write` + `bypass_2fa`）。但它只是个环境变量，`~/.npmrc` 里的
`_authToken` 仍然是 dushaobindoudou 那条，会覆盖它。所以要显式把令牌喂给 npm：

```bash
cd packages/mcp-server
tmp=$(mktemp) && chmod 600 "$tmp"
printf 'registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=%s\n' \
  "$(zsh -ic 'print -r -- $NPM_TOKEN')" > "$tmp"
npm publish --userconfig "$tmp" --registry https://registry.npmjs.org/
rm -f "$tmp"
```

别把 `NPM_TOKEN` 直接写进 `~/.npmrc`——那会让本机所有 npm 操作都以 tudamu 身份进行。

发完 `npm view lingxi-mcp@x.y.z version` 确认可见，再改 `package/mcp.json` 的 pin。
npm 会短暂显示「being processed」，registry 上要几十秒到几分钟才出现；
**没查到版本就别打包**，`pack.sh` 的第 4 项校验会拦住。

## 六、提交前自检

- [ ] `./pack.sh --check` 七项全绿
- [ ] `node smoke.mjs --call` 通过（真实环境）
- [ ] `LINGXI_PORT=47899 LINGXI_APP_PATH=... node smoke.mjs --call` 通过（沙箱环境）
- [ ] zip 第一层是 `connector-meta.json`（没有多套一层）
- [ ] `connector-meta.json` 的 `version` 与后台填的版本号一致
- [ ] 开发者信息四项（头像/昵称/简介/联系方式）已补齐
- [ ] 详情页写明「需要 macOS 与灵犀应用，从官方 Releases 下载」
- [ ] 提交后记得回来点「发布」
