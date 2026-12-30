# 第三方素材与许可说明

本仓库的代码适用 [PolyForm Noncommercial 1.0.0](LICENSE.md)。代码许可**不覆盖**任何第三方素材；
下表逐项记录第三方内容/参考实现的来源、权利归属与本仓库的分发状态。

结论先行：**六套第三方角色模型、其头像与提取音频不是本项目资产，未进入 git 历史，也不进入默认构建与发行包。**
它们只作为本机开发验证素材存在。把本机素材复制到任何对外发布的产物（dmg、app、压缩包、公开 Release 资产、网盘分享）前，
必须先取得权利人的书面授权并更新本文件。

> 唯一的例外通道是**私有仓库的固定 Release**：供已授权的开发机还原本机素材，清单与还原脚本是
> `scripts/local-assets.json` 与 `scripts/sync-local-assets.mjs`。这不是对外分发，不得把该 Release
> 设为公开、转发其附件，或把附件放进任何公开产物。一旦失去授权，应删除该 Release 及其附件。

## 1. 第三方角色数据（仅本机，不分发）

位置（均已被 `.gitignore` 排除）：

- `apps/lingxi/public/human-models/*.glb`、`avatars/`、`sfx/`、`hosiery/`（17 款丝袜缩略图 `look0..16.png`）
- `characters-lab/`（本地解包与参考工程）
- `apps/silk-studio/public/assets/`（导出副本）

| 内容 | 来源 | 权利归属 | 本仓库状态 |
| --- | --- | --- | --- |
| 刻晴 / 芙宁娜 / 镜流 / 黄泉 / 八重神子 / 雷电将军 角色 GLB、贴图、头像 | 从本机 `characters-lab/silk-and-shade` 的本地解包 bundle 解析导出（`scripts/`、`export_glb.py`） | 米哈游（miHoYo）/ 各自作品权利人 | 仅本机，不入库，默认构建排除 |
| `public/human-models/sfx/*.wav`（pinch / release / skirtrub / snap） | 本地解包提取 | 同上 | 仅本机，不入库，默认构建排除 |

构建开关：`apps/lingxi/vite.config.ts` 的 `copyHumanModels()` 默认直接跳过，只有显式设置
`LINGXI_INCLUDE_THIRD_PARTY=1` 的本地私有构建才会复制到 `dist/human-models/`。
公开构建（`npm run build` / `npm run tauri build` / `scripts/release.sh`）不包含上述文件。

> 目前**没有**取得第三方角色数据的书面再分发授权。仓库日志里出现的口头确认不作为授权依据。
> 若后续取得授权，请在此处补充：授权主体、授权范围（角色/用途/地区）、授权期限、凭证路径与日期。

## 2. LcL-SilkAndShade（移植的参考实现）

- 上游：<https://github.com/csdjk/LcL-SilkAndShade>，基线提交 `773b9191`，作者 Li ChangLong (csdjk)。
- 许可：上游仓库根目录 [MIT LICENSE](https://github.com/csdjk/LcL-SilkAndShade/blob/773b9191/LICENSE) 覆盖其程序代码；
  副本见 [`apps/lingxi/src/silk/LICENSE.txt`](apps/lingxi/src/silk/LICENSE.txt)。
  上游 `NOTICE.txt` 另对「原创程序、交互设计及原创素材」声明保留权利，并声明第三方角色、商标、素材归各自权利人所有。
- 本仓库移植范围：织物/雨滴/袜口/撕裂等着色器与参数化逻辑（`apps/lingxi/src/silk/`、
  `apps/lingxi/src/human-toon-shader.ts` 等），沿用上游 MIT 代码并保留版权声明。
- 上游 `three/assets/tex` 的公开织物贴图（`fiber.png`、`floral.png`、`jacquard.png`、`laceborder.png`、
  `mesh-knit.png`）同样来自该公开仓库，按 MIT 引用；如权利人另行说明其素材不在 MIT 范围内，应移除并替换。

## 3. 字体与音效

- `apps/lingxi/public/fonts/LXGW-WenKai-*.woff2`：霞鹜文楷（LXGW WenKai），SIL Open Font License 1.1。
  许可证副本见同目录 `LXGW-WenKai-OFL.txt`。
- `apps/lingxi/public/sfx/cat/*.mp3`：精选自 Mixkit 的真实猫叫/呼噜录音（Mixkit Free License，允许在项目中
  免费使用，禁止把原始音频单独再分发）。来源索引见 `apps/lingxi/src/voice.ts` 中的注释。

## 4. 本项目原创素材

- 猫 / 奶猫模型、动作、贴图、音效、图标、品牌图，以及内置的 `kitten-v2` WebGPU 奶猫模型包：本项目原创，适用 [LICENSE.md](LICENSE.md)。安装包会将该模型包打包进应用 Resources 以支持离线加载。
- `apps/lingxi/src/assets/scenes/*.jpg`、`assets/marketing/`：本项目自制渲染/宣传素材（宣传大图不入库，保留在检出的同级目录）。

## 维护规则

1. 新增任何外部素材时，在本表增加一行，写清来源、许可、分发状态。
2. 没有明确许可的外部素材一律放 `.gitignore`，不提交、不打包。
3. 对外发布前检查：`git ls-files` 不应包含上述第三方目录；构建产物不应包含 `human-models/`（除非该次构建取得授权并在此登记）。
