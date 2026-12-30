<div align="center">
<img src="apps/site/public/icon.png" width="82" alt="Lingxi">

# Lingxi · 灵犀

A 3D cat for your Mac that keeps you company, reminds you to take breaks and lets you know when an AI task needs you.

[![Release](https://img.shields.io/github/v/release/dushaobindoudou/lingxi?color=276659)](https://github.com/dushaobindoudou/lingxi/releases/latest)
[![CI](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml/badge.svg)](https://github.com/dushaobindoudou/lingxi/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-12%2B-303943)

**[Download for Mac](https://github.com/dushaobindoudou/lingxi/releases/latest) · [Website](https://lingxi.vyagent.com/?lang=en) · [Watch the 20s demo](https://lingxi.vyagent.com/?lang=en#film) · [简体中文](README.md)**

<img src="apps/site/public/studio/home.png" width="800" alt="Lingxi 2.1 companion view">
</div>

> **For the 3D companion**, you need Google Chrome with WebGPU and a compatible model pack you have permission to use. Public downloads exclude external character models and character audio.

## Make room for breaks

Enable the schedule in Health. Lingxi skips reminders more than 30 minutes overdue so they won’t pile up after sleep. Switching the schedule off keeps your personal reminders intact.

| 10:00 | 11:30 | 14:30 | 16:00 | 17:30 |
| --- | --- | --- | --- | --- |
| Drink water and relax your shoulders | Rest your eyes | Stretch | Refill your glass | Take a walk |

<img src="apps/site/public/studio/english-health.png" width="720" alt="Health schedule">

Use the optional [health skill](integrations/skills/lingxi-health/SKILL.md) to design a schedule around your day.

## Choose a cat and play

| ![](apps/site/public/cats/lingxi.webp) | ![](apps/site/public/cats/a.webp) | ![](apps/site/public/cats/b.webp) | ![](apps/site/public/cats/c.webp) |
|:---:|:---:|:---:|:---:|
| Lingxi kitten | Lean shorthair | Round shorthair | Balinese |

Try 38 coats in Looks. Packs with the fifth model also unlock a white tabby. Right-click the cat to bring out a ball of yarn, a feather wand or a laser pointer.

<img src="apps/site/public/studio/play.png" width="720" alt="Playing with Lingxi">

_Screenshots and the silent demo show the app UI in a browser with live WebGPU rendering and simulated desktop services._

## Ten companions

Four desktop cats and six 3D companions, each with their own accent colours, looks and personality. Open the [website](https://lingxi.vyagent.com/?lang=en) and Furina will walk you through the whole of Lingxi as you scroll.

| ![](apps/site/public/showcase/keqing.webp) | ![](apps/site/public/showcase/huangquan.webp) | ![](apps/site/public/showcase/jinliu.webp) |
|:---:|:---:|:---:|
| **Keqing** · Yuheng of the Qixing | **Acheron** · Emanator of Nihility | **Jingliu** · Sword Champion of Luofu |
| ![](apps/site/public/showcase/yaemiko.webp) | ![](apps/site/public/showcase/raiden.webp) | ![](apps/site/public/showcase/furina.webp) |
| **Yae Miko** · Guuji of the Grand Narukami Shrine | **Raiden Shogun** · Narukami | **Furina** · Star of Fontaine |

| ![](apps/site/public/showcase/cat-lingxi.webp) | ![](apps/site/public/showcase/cat-a.webp) | ![](apps/site/public/showcase/cat-b.webp) | ![](apps/site/public/showcase/cat-c.webp) |
|:---:|:---:|:---:|:---:|
| **Lingxi kitten** · starter | **Lean shorthair** · orange tabby | **Round shorthair** · blue-grey | **Balinese** · colorpoint long coat |

The six 3D companions each come with outfits, hosiery patterns and lighting options, plus actions, dances and ultimate effects (such as Furina's “Fountain of Stars”). 3D companions need Chrome with WebGPU and a compatible local model pack you have permission to use.

## Install or upgrade

1. Download the universal DMG for Apple silicon and Intel from [GitHub Releases](https://github.com/dushaobindoudou/lingxi/releases/latest). Verify it against `SHA256SUMS.txt` on the same page. Version 2.1.0 is ad hoc signed and has no Apple notarization. macOS may block the first launch.
2. Quit the old app and drag 灵犀 into Applications, replacing the previous copy. You can keep an existing compatible pack.
3. To install a pack, get the matching source release. From the repository root, run the command below with Node.js 22+ and your pack directory. Restart Lingxi after verification.

```sh
node scripts/install-kitten-pack.mjs "/path/to/pack"
```

Select English under 设置 → 语言 / Language. Some system menus remain in Chinese. User content stays in its original language.

## Connect AI tools

Use bubbles and gestures to signal completion, errors or approval requests. Review permissions and recent calls in Settings.

- [Codex · Claude Code · Cursor · WorkBuddy · Antigravity · DSH · Doubao](integrations/README.md)
- [MCP · 16 tools](packages/mcp-server/README.md) · Local bridge `127.0.0.1:47811`
- Optional edge-tts speech sends the text to an online speech service.

## Get involved

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Discussions](https://github.com/dushaobindoudou/lingxi/discussions) · [Issues](https://github.com/dushaobindoudou/lingxi/issues) · [Security](SECURITY.md)

[PolyForm Noncommercial 1.0.0](LICENSE.md) · [Asset licenses and distribution](ASSETS-LICENSE.md)
