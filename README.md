<div align="center">
<img src="apps/site/public/icon.png" width="82" alt="Lingxi">

# 灵犀 · Lingxi

一只住在 Mac 桌面上的 3D 小猫。陪你工作，提醒你休息，也帮你留意 AI 任务。

[![Release](https://img.shields.io/github/v/release/dushaobindoudou/lingxi?color=276659)](https://github.com/dushaobindoudou/lingxi/releases/latest)
[![CI](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml/badge.svg)](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-12%2B-303943)

**[下载通用版](https://github.com/dushaobindoudou/lingxi/releases/latest) · [官网](https://lingxi.vyagent.com/?lang=zh) · [看 20 秒演示](https://lingxi.vyagent.com/?lang=zh#film) · [English](README.en.md)**

<img src="apps/site/public/studio/home.png" width="800" alt="灵犀 2.1 的陪伴界面">
</div>

> **使用 3D 伙伴前**，请准备支持 WebGPU 的 Google Chrome 和已获授权的匹配模型包。公开下载不含外部角色模型和角色音频。

## 把休息排进工作日

在「健康」里一键开启日程。错过超过 30 分钟的提醒会自动跳过，唤醒电脑后不会补发一串消息。关闭这套计划时，自己添加的提醒会保留。

| 10:00 | 11:30 | 14:30 | 16:00 | 17:30 |
| --- | --- | --- | --- | --- |
| 喝水、放松肩膀 | 让眼睛休息 | 伸展身体 | 给杯子续水 | 起身走走 |

<img src="apps/site/public/studio/health.png" width="720" alt="健康计划">

想按自己的节奏安排休息？可以用可选的 [健康助手](integrations/skills/lingxi-health/SKILL.md) 定制提醒。

## 选一只猫，陪它玩一会儿

| ![](apps/site/public/cats/lingxi.webp) | ![](apps/site/public/cats/a.webp) | ![](apps/site/public/cats/b.webp) | ![](apps/site/public/cats/c.webp) |
|:---:|:---:|:---:|:---:|
| 灵犀奶猫 | 修长短毛猫 | 圆润短毛猫 | 长毛巴厘猫 |

在「装扮」里试试 38 种毛色。模型包包含第五种体型时，还可以选择狸花加白猫。右键点击小猫，拿出毛线球、逗猫棒或激光笔。

<img src="apps/site/public/studio/play.png" width="720" alt="和小猫互动">

_截图和无声演示来自新版界面的浏览器实录，使用实时 WebGPU 模型，桌面服务由模拟数据提供。_

## 十位桌面伙伴

从四只桌面猫到六位真人 3D 伙伴，每一位都有自己的主题色、造型和脾气。打开[官网](https://lingxi.vyagent.com/?lang=zh)，芙宁娜会陪你滚动逛完整个灵犀。

| ![](apps/site/public/showcase/keqing.webp) | ![](apps/site/public/showcase/huangquan.webp) | ![](apps/site/public/showcase/jinliu.webp) |
|:---:|:---:|:---:|
| **刻晴** · 玉衡星 | **黄泉** · 虚无令使 | **镜流** · 罗浮剑首 |
| ![](apps/site/public/showcase/yaemiko.webp) | ![](apps/site/public/showcase/raiden.webp) | ![](apps/site/public/showcase/furina.webp) |
| **八重神子** · 鸣神大社宫司 | **雷电将军** · 鸣神 | **芙宁娜** · 枫丹大明星 |

| ![](apps/site/public/showcase/cat-lingxi.webp) | ![](apps/site/public/showcase/cat-a.webp) | ![](apps/site/public/showcase/cat-b.webp) | ![](apps/site/public/showcase/cat-c.webp) |
|:---:|:---:|:---:|:---:|
| **灵犀奶猫** · 初始伙伴 | **修长短毛猫** · 橘色虎斑 | **圆润短毛猫** · 蓝灰短毛 | **长毛巴厘猫** · 重点色长毛 |

六位真人伙伴各有衣装、丝袜图案与光照选项，以及动作、舞蹈和奥义特效（如芙宁娜的「圣泉星澜」）。3D 伙伴需支持 WebGPU 的 Chrome 与已获授权的匹配本地模型包。

## 安装与升级

1. 从 [GitHub Releases](https://github.com/dushaobindoudou/lingxi/releases/latest) 下载通用 DMG，适用于 Apple 芯片和 Intel Mac。可用同页的 `SHA256SUMS.txt` 核对下载。2.1.0 使用本地临时签名，未经 Apple 公证，macOS 可能阻止首次打开。
2. 退出旧版，将「灵犀」拖入「应用程序」并替换旧副本。已有匹配模型包可以继续使用。
3. 首次安装模型包时，下载对应版本的源码，在仓库根目录用 Node.js 22+ 运行下方命令，将路径替换为本地模型包目录。校验通过后重启灵犀。

```sh
node scripts/install-kitten-pack.mjs "/path/to/pack"
```

在「设置 → 语言 / Language」中切换中英文。部分系统菜单仍为中文，自定义内容保留原文。

## 连接 AI 工具

任务结束、失败或等待确认时，让灵犀用气泡和动作通知你。在「设置」里查看权限和最近调用。

- [Codex · Claude Code · Cursor · WorkBuddy · Antigravity · DSH · Doubao](integrations/README.md)
- [MCP · 16 个工具](packages/mcp-server/README.md) · 本地桥接地址 `127.0.0.1:47811`
- 可选的 edge-tts 语音需要联网，朗读文本会发送给语音服务。

## 参与项目

[更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [Discussions](https://github.com/dushaobindoudou/lingxi/discussions) · [Issues](https://github.com/dushaobindoudou/lingxi/issues) · [安全报告](SECURITY.md)

[PolyForm Noncommercial 1.0.0](LICENSE.md) · [素材授权与分发范围](ASSETS-LICENSE.md)
