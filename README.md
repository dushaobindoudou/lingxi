**中文** · [English](README.en.md)

<p align="center">
  <img src="assets/brand/lingxi-icon-v3.png" width="136" alt="灵犀的品牌形象：露出白爪的灰棕色小猫" />
</p>
<h1 align="center">灵犀 Lingxi</h1>
<p align="center"><strong>你忙你的，我在这里。</strong></p>
<p align="center">一只住在 Mac 桌面上的小猫。会自己散步、打盹，也会追着你的逗猫棒跑。</p>
<p align="center"><a href="https://github.com/dushaobindoudou/lingxi/releases/latest"><strong>↓ 下载 macOS 版</strong></a> · <a href="#接入-ai-工具可选">接入 AI 工具</a></p>
<p align="center">macOS 12 或更新版本 · Apple 芯片与 Intel · 当桌宠用，无需账号或配置 Agent</p>

<p align="center">
  <a href="assets/brand/lingxi-demo.mp4"><img src="assets/brand/lingxi-demo.webp" width="640" alt="浏览器渲染演示：小猫睁眼张望、被摸时回应，最后蜷起来睡着。" /></a>
</p>

[观看 11 秒完整演示（MP4）](assets/brand/lingxi-demo.mp4) · *2.0 开发预览，由项目的浏览器渲染器录制，非 macOS 安装包实录。*

## 安装并第一次见面

1. 从 [GitHub Releases](https://github.com/dushaobindoudou/lingxi/releases/latest) 下载应用版本的 `Lingxi-<版本>-universal.dmg`。已发布安装包和 `main` 上的开发版本是两回事，请以发布页为准。
2. 打开 DMG，把「灵犀」拖进「应用程序」，再启动。只用桌面应用不需要 Node.js 或 Rust。
3. 点击菜单栏里的猫咪图标 →「打开灵犀…」，进入小窝。想立刻互动，可以先在「玩法」里试试毛线球。

**首次打开：**下载前先看发布页的签名说明。未经过 Apple 公证的版本可能被 macOS 拦下。先核对下载来自这个仓库，并把 `shasum -a 256 ~/Downloads/Lingxi-*-universal.dmg` 的结果与同一版本的 `SHA256SUMS.txt` 比对。了解风险并选择信任该版本后，可按 [Apple 的说明](https://support.apple.com/zh-cn/102445) 在「系统设置 → 隐私与安全性」为这一个应用选择「仍要打开」。无需关闭系统安全保护；校验不符就不要打开。

## 桌面上能做什么

- **一起待一会儿。** 小猫会沿着屏幕边缘走动、休息和睡觉。不想被打扰时，菜单栏可以藏起它。
- **找它玩。** 双击小猫打招呼，或者在「玩法」里摸摸头、抛毛线球、晃逗猫棒。再给它换个体型、性格或外观。
- **让它避开正在写字的地方。** 「设置 → 输入时不打扰」可选用辅助功能权限，让猫绕开输入框与编辑器当前行。只检测位置，不读取输入文字。
- **记得休息。** 可以安排喝水、伸懒腰等提醒，也支持每日重复。日常互动不需要联网。

## 接入 AI 工具（可选）

用 Claude Code、Codex 或其他 Agent 写代码时，可以让小猫在任务完成、出错或需要你处理时，用动作和气泡给个信号。不接入也不影响桌宠功能。

| 你在用 | 从这里开始 |
| --- | --- |
| Claude Code | [Claude Code 插件](integrations/hosts/claude/README.md) |
| Codex | [Codex 插件](integrations/hosts/codex/README.md) |
| Cursor、WorkBuddy / CodeBuddy、豆包、DeepSeek Harness | [各宿主接入方式](integrations/README.md) |
| 其他 MCP 客户端 | [通用接入说明](integrations/README.md)，Node.js 22+，入口 `npx -y lingxi-mcp` |

这些是本仓库提供的集成，官方目录审核与上架是独立流程。插件的自动下载和启动可分别用 `LINGXI_AUTOINSTALL=0` 和 `LINGXI_AUTOSTART=0` 关闭。启用自动特效前，可以先在「玩法」里用手动点播体验。

## 开发预览与隐私

- **2.0 开发分支**包含新的毛绒形态。实验性的绒毛 3D 奶猫另需匹配的本地模型包和支持 WebGPU 的 Chrome；公开安装包不附带该第三方模型。已有匹配资源可用 [`install-kitten-pack.mjs`](scripts/install-kitten-pack.mjs) 安装。预览画面不代表当前 DMG 已提供同样外观。
- **本地优先。** 设置、记忆和提醒保存在本机，可选桥接服务仅监听 `127.0.0.1:47811`，写入接口需要本机令牌。配置了 `edge-tts` 并启用气泡朗读时，未收录台词可能发送到在线语音服务；若只想使用本地音效，关闭气泡朗读。
- **自己做一套装扮。** 在「装扮」里导出资源模板，编辑 JSON 或贴图后重新加载。见[自定义规范](integrations/skills/lingxi-authoring/SKILL.md)。

[已知问题](docs/KNOWN_ISSUES.md) · [更新日志](CHANGELOG.md) · [参与开发](CONTRIBUTING.md) · [发布指南](docs/RELEASING.md) · [报告问题](https://github.com/dushaobindoudou/lingxi/issues) · [安全报告](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)

## 许可

[PolyForm Noncommercial 1.0.0](LICENSE.md)。非商业使用、修改与分发须遵守许可证；商业使用需另行授权。按许可证附加条款标明来源「灵犀 lingxi」，并附仓库链接。
