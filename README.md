**中文** · [English](README.en.md)

[![CI](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml/badge.svg)](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml)

# 灵犀 Lingxi

> 你忙你的，我在这里。

一只安静住在 macOS 桌面上的 **Live2D 2.5D 超毛绒治愈奶猫**。
与品牌 Logo 一脉相承的细腻绒毛与水汪汪大眼睛，会随着你的鼠标转头追视、缓慢信任眨眼、耳尖轻抖、尾巴慢摇；鼠标直接划过毛发就能享受**指尖凹陷绒毛**的真实撸猫手感，摸着摸着它会眯成 `^ ^` 笑眼呼噜、甚至开心到翻肚皮露粉色小肉垫。**右键小猫**即可喂小鱼干、逗猫棒、毛线球、翻肚皮或蜷成毛球安睡。

<img src="assets/brand/fluffy-showcase.png" width="880" alt="灵犀 Live2D 2.5D 超毛绒奶猫实机渲染展示：11 种姿态与 7 种原画表情" />

*以上均为实时 WebGL 实机渲染效果。默认使用 **毛绒奶猫（Live2D 2.5D）**，同时支持在「装扮 → 风格」中随时切换 **软萌 3D 猫**、**方块猫** 与 **写实猫**。*

支持 **macOS 12 及以上（Apple 芯片 & Intel）**。

## 为什么你会喜欢它

- **与 Logo 一样的极致萌毛绒奶猫**：11 种发丝级无白边精抠原画姿态（揣手看你、毛绒面包趴、伸爪懒趴、蜷成毛球安睡、翻肚皮露粉肉垫、舔爪、洗脸、挠耳、立身扑抓、抬爪贴贴、炸毛哈气）× 7 种无缝原画表情（`^ ^` 开心笑眼、安然闭眼、困困半睁、俏皮眨眼、星星眼、张嘴打哈欠、吐小舌头），实时 WebGL 64×64 Live2D 网格呼吸与 2.5D 视差驱动，60fps 轻盈流畅、低占用。
- **真正想每天看一看、摸一摸的真实手感**：鼠标直接划过就能撸猫，指尖下的毛发会随抚摸真实凹陷、耳朵放松下垂、脸颊微红并响起轻柔奶猫呼噜声；连续轻抚还会开心翻肚皮，轻点粉鼻子会害羞缩头，轻点爪爪会和你击掌。
- **桌面右键随手互动**：不用反复打开设置窗口——直接在桌面上**右键小猫**即可喂小鱼干、摸摸头、丢毛线球、挥逗猫棒、玩激光笔、翻肚皮、蜷团睡、洗脸舔爪或一键开关呼噜喵声；双击小猫它会蹭蹭你并冒爱心。
- **无压力治愈陪伴**：记录相伴天数、今日陪伴时长、投喂与贴贴次数，逐步解锁「初遇小团子 → 桌边好朋友 → 黏人小跟班 → 暖心小太阳 → 灵魂小暖炉」称号；不同时间段给你温柔问候，绝不饿死、绝不催促。
- **输入时不打扰**：在「设置 → 输入时不打扰」开启并授权辅助功能后，打字写文档时自动绕开输入框与当前行（只检测位置，绝不读取输入内容）。
- **贴心生活提醒 & 柔和音效**：支持喝水、伸懒腰、站会等日常与每日重复提醒；可选开启柔和的喵喵、呼噜音效与可爱朗读配音。
- **自由 DIY**：动作、表情、毛色与气泡样式均支持本地 JSON 与贴图自定义。

## 2.0 的绒毛 3D 奶猫

安装包内置毛绒、软萌 3D、方块、写实四种形态。在「装扮」中可查看第五种绒毛 3D 奶猫的可用状态。它使用独立的本地模型包和支持 WebGPU 的 Google Chrome，公开发行包不包含第三方模型与原型脚本。缺少资源时其他形态仍可使用。

> 真人伙伴使用的第三方角色模型与提取音频（刻晴、芙宁娜、镜流、黄泉、八重神子、雷电将军等）不属于本仓库，也不会进入默认构建与发行包，仅作为本机开发验证素材存在。详见 [ASSETS-LICENSE.md](ASSETS-LICENSE.md)。

已经拥有匹配资源的用户可从仓库根目录执行 `node scripts/install-kitten-pack.mjs /path/to/pack`，安装程序会按版本清单核对文件。重启灵犀后再选择「绒毛 3D」。只有选用该形态时才会通过隔离的 Chrome 实例在本机渲染，资源开销较高。10 套内置配色、动作和表情按新骨架近似映射，暂不支持自定义贴图和配饰。

在设置中可分别开启猫叫与气泡朗读。常用台词随应用提供。若另行安装 edge-tts，开启朗读后未收录的台词会交给在线语音服务合成，内容可能包括任务消息。需要仅使用本地音效时请关闭气泡朗读。

## 下载与安装

1. 打开 [GitHub Releases](https://github.com/dushaobindoudou/lingxi/releases/latest)，下载最新版本的 `Lingxi-<版本>-universal.dmg`。
2. 打开磁盘映像，将「灵犀」拖入「应用程序」并启动。
3. **右键桌面伙伴**即可互动。点击菜单栏图标 →「打开灵犀…」进入主界面。
4. 点击顶部名字查看全部伙伴，或用左右箭头直接切换。右上角「主题」可切换暖白影棚和湖畔空间。点击左上角铃铛查看陪伴记录和提醒。
5. 底栏可打开装扮、互动、性格和设置。「设置 → 扩展联动」管理 AI 工具。点击「到桌面」显示当前伙伴并收起主界面。

> 直接使用桌面应用不需要安装 Node.js 或 Rust。未经过 Apple 公证的构建首次启动时，按发布说明在「系统设置 → 隐私与安全性」中点击「仍要打开」即可。每个版本附 `SHA256SUMS.txt` 可供校验。

## 进阶：可选 AI 工具联动

如果你同时使用编程或 AI 工具，灵犀也支持接入 **Claude Code、Codex、Cursor、WorkBuddy / CodeBuddy、豆包、DeepSeek Harness** 及任意 MCP 客户端——任务完成、出错或需要确认时，小猫会用表情和头顶气泡提醒你。日常单纯当治愈系桌宠使用完全不需要配置这些。

- **Claude Code**：`claude plugin marketplace add dushaobindoudou/lingxi && claude plugin install lingxi@lingxi`
- **Codex**：`codex plugin marketplace add dushaobindoudou/lingxi && codex plugin add lingxi@lingxi`
- **通用 MCP 客户端**：使用 `npx -y lingxi-mcp`
- 更多宿主说明见 [完整接入文档](integrations/README.md)。

## 数据与隐私边界

- 全部日常陪伴、毛色、配饰与提醒数据均保存在本机，不上传云端。
- 输入区避让仅读取光标/输入框几何位置，不读取文字内容、不记录按键。
- 可选的本地 HTTP 桥仅监听 `127.0.0.1:47811` 并受本机令牌保护。详见[配置目录说明](apps/lingxi/src-tauri/README-config.md)与[已知问题](docs/KNOWN_ISSUES.md)。

## 自定义与开发

在主界面「装扮 → 导出内置资源为模板」即可导出可编辑的 JSON 与贴图模板，修改后点击「重新加载自定义资源」立即生效。[自定义规范](integrations/skills/lingxi-authoring/SKILL.md)。

技术栈：Tauri 2 · Rust · TypeScript · Three.js。开发与测试见[参与开发](CONTRIBUTING.md)，打包与发布见[发布指南](docs/RELEASING.md)。

[文档索引](docs/README.md) · [English docs](docs/en/README.md) · [更新日志](CHANGELOG.md) ·
[报告问题](https://github.com/dushaobindoudou/lingxi/issues) · [安全报告](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)

## 许可

[PolyForm Noncommercial 1.0.0](LICENSE.md)：非商业使用、修改与分发遵守许可证；商业使用需另行授权。
使用、修改、分发或衍生项目须按许可证附加条件标注来源「灵犀 lingxi」并附仓库链接。

代码许可不覆盖任何第三方角色素材。[ASSETS-LICENSE.md](ASSETS-LICENSE.md) 逐项列出第三方素材的来源、权利归属与分发状态；未列入该项目的不随仓库或发行包提供。
