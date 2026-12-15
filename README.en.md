[中文](README.md) · **English**

<p align="center">
  <img src="assets/brand/lingxi-icon-v3.png" width="136" alt="Lingxi brand illustration: a gray-brown kitten with white paws" />
</p>
<h1 align="center">Lingxi 灵犀</h1>
<p align="center"><strong>You do your thing. I’ll be here.</strong></p>
<p align="center">A little cat that lives on your Mac. It wanders, naps, and chases the toy you put down.</p>
<p align="center"><a href="https://github.com/dushaobindoudou/lingxi/releases/latest"><strong>↓ Download for macOS</strong></a> · <a href="#connect-an-ai-tool-optional">Connect an AI tool</a></p>
<p align="center">macOS 12 or later · Apple silicon and Intel · No account or agent needed to keep the cat</p>

<p align="center">
  <a href="assets/brand/lingxi-demo.mp4"><img src="assets/brand/lingxi-demo.webp" width="640" alt="Browser-rendered preview: the kitten looks around, reacts to petting, and curls up to sleep." /></a>
</p>

[Watch the 11-second demo (MP4)](assets/brand/lingxi-demo.mp4) · *2.0 development preview, recorded from the project’s browser renderer rather than the macOS app.*

## Install and meet your cat

1. On [GitHub Releases](https://github.com/dushaobindoudou/lingxi/releases/latest), download the latest app release’s `Lingxi-<version>-universal.dmg`. The download and the in-development version on `main` are separate.
2. Open the DMG, drag Lingxi into Applications, and launch it. The desktop app needs neither Node.js nor Rust.
3. Click the cat icon in the menu bar and choose **Open Lingxi**. For a quick hello, try the yarn ball under **Play**.

**First launch:** Check the signing notes on the release page. macOS may block a build that Apple hasn’t notarized. First verify the download came from this repository and compare the output of `shasum -a 256 ~/Downloads/Lingxi-*-universal.dmg` with `SHA256SUMS.txt` from the same release. If you understand the risk and choose to trust the build, [Apple explains how to use Open Anyway](https://support.apple.com/en-us/102445) for this app in **System Settings → Privacy & Security**. Don’t disable system protections or open a file that fails verification.

## Life on your desktop

- **Quiet company.** The cat wanders along the edge of your screen, settles down, and naps. Hide it from the menu bar when you need the space.
- **A little play.** Double-click to say hello, or open **Play** to pet the cat or try the yarn ball and feather wand. Customize its appearance, size, and personality.
- **Room to type.** Enable optional Accessibility access in Settings to have the cat steer clear of active input fields and the current editor line. It uses their position, not what you type.
- **Reminders.** Set a nudge to stretch or drink water, with daily repeats if you like. Everyday play works offline.

## Connect an AI tool (optional)

If you use Claude Code, Codex, or another agent, the cat can show task events with expressions, actions, or speech bubbles. It can get your attention when work finishes, hits an error, or needs input. If you just want a pet, skip setup.

| Your tool | Where to start |
| --- | --- |
| Claude Code | [Claude Code plugin](integrations/hosts/claude/README.md) |
| Codex | [Codex plugin](integrations/hosts/codex/README.md) |
| Cursor, WorkBuddy / CodeBuddy, Doubao, DeepSeek Harness | [Integration guide](integrations/README.md) |
| Other MCP clients | [Generic setup](integrations/README.md); Node.js 22+ and `npx -y lingxi-mcp` |

These integrations are distributed through this repository. Official directory review and listing are separate. Set `LINGXI_AUTOINSTALL=0` to turn off automatic installation or `LINGXI_AUTOSTART=0` to turn off automatic startup. You can try manual effects under **Play** before enabling optional automatic effects.

## Development preview and privacy

- **The 2.0 development branch** includes new fluffy looks. The experimental fluffy 3D kitten requires a compatible local model pack and WebGPU-capable Chrome. The third-party model is not bundled in the public installer. If you already have compatible assets, use [`install-kitten-pack.mjs`](scripts/install-kitten-pack.mjs). The preview is not a promise about the current DMG.
- **Local by default.** Memories, reminders, and settings are stored on your Mac. The optional bridge listens on `127.0.0.1:47811` and requires a local token for writes. If you configure `edge-tts` and enable bubble narration, lines outside the bundled set can be sent to an online voice service. Leave narration off for local sounds only.
- **Make it yours.** Export the built-in appearance templates, edit the JSON or textures, and reload your custom assets. See the [authoring guide](integrations/skills/lingxi-authoring/SKILL.md).

[Known limitations](docs/KNOWN_ISSUES.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Release guide](docs/RELEASING.md) · [Issues](https://github.com/dushaobindoudou/lingxi/issues) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). Commercial use requires separate permission. The additional attribution terms require credit to “灵犀 lingxi” and a link to this repository.
