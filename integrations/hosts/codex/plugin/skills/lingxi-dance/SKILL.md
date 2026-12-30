---
name: lingxi-dance
description: 给灵犀 Three.js 人形桌面伙伴编舞，把用户提供的单人视频、BVH 或关节点数据转为可播放的舞谱，校正节拍和脚步，检查角色特效。用于给灵犀加舞蹈、编排舞步、动作重定向和舞蹈回归。猫咪动作、纯音乐和普通换装不适用。
---

# 灵犀舞蹈编排

在灵犀仓库的 `apps/lingxi` 目录工作。若从已链接的技能进入，解析 SKILL.md 的实际路径，从 `integrations/skills/lingxi-dance` 回到仓库。使用项目已有的 Three.js 和 Node。演示动作是 `dance-charleston`，参考 [Stanford 的 Charleston 基本点步](https://socialdance.stanford.edu/syllabi/Charleston_Madison.pdf)，手势与收势在项目内编排。

## 选取素材

- 有原始 BVH 时优先读取关节。输入应为 Y 向上、左右按舞者本人、正面时左髋在画面右侧、正 Z 朝前。检查关节名称和初始朝向。
- 有本地视频时，选固定机位、单人、头脚完整、无遮挡的连续片段。裁掉剪辑点、长空白和重复段。macOS 14 及以上使用 Swift 和 Vision 离线提取，仅读画面。镜像自拍先确认左右。记录起拍、节拍速度和需要保留的停顿。
- 仅有舞步说明时，按四拍或八拍拆分，逐拍标记支撑脚、摆动脚、手势、躯干朝向、停顿和收势。照 `src/human-dance.ts` 的样例编写舞谱。没有参考素材时可编排原创动作，并说明来源。

## 生成与检查

先试算。示例中的输入路径、名称、速度和 ID 需换成实际值。

```sh
node scripts/import-dance.mjs /path/solo.mov --id dance-solo --label 独舞 --bpm 116 --fps 24 > /tmp/solo-score.json
```

同一命令接受 BVH，或按时间递增的 JSON 数组。JSON 每项有秒数 `t` 与 `joints`，其中 `head` 以及 `shoulder/elbow/wrist/hip/knee/ankle` 各加 `L/R` 后缀的点均为三维坐标数组。脚本会换算骨段方向、解开过 ±180° 的转身并居中平滑。视频识别率不足六成或连续时间断档超过 0.4 秒时，检查遮挡，切分片段或用 BVH 补齐。不要把识别率当动作还原度。

检查临时 JSON 的 `keys`，每项为 `[拍号, 姿态]`。首拍和末拍回中，未填写的通道回零。角度使用度，`sway` 与 `travel` 使用米。输入 BPM 用于将秒换成拍和同步特效，生成后单独改变 BPM 才会改变动作速度。导入会额外留 0.75 拍准备和 1 拍收势。

- 对照重拍看髋、膝、脚踝，站立时膝盖微屈，支撑脚保持在同一点。检查 `hip + knee + ankle`，平踩时总和接近零。需要时逐帧修正 `side`、`toe`、`sway` 和 `travel`，不要用整体漂移补偿错脚。
- 快速抬手和转圈最容易左右翻转。先核对骨骼别名与坐标轴，再调 `open/reach/elbow/wave`。当前实现按骨段方向近似，手指、脚尖细节、跳跃高度和大范围走位需要手调。旋转的收势应保留完整圈数，避免倒转。
- 确认无误后对原命令加 `--install`，将舞谱追加到 `src/data/dance-library.json`。如果已经手改临时舞谱，把校正后的对象追加到该数组，避免用原素材重算覆盖。重复 ID 会被拒绝。保持其他曲目不变。库在编译时加载，新增舞蹈会进入「互动 → 舞蹈」独立模块和桌面动作列表。
- 光效以 `src/fx/human-stage.ts` 的手腕锚点、舞蹈时钟和当前角色主题为准。检查头部无遮挡、脚下光环没有漂离、动作打断时光效消失。不要把特效画布加入拾取遮罩。

## 验证

```sh
node --test test/human-dance.test.mjs test/human-locomotion.test.mjs
npm run build
node test/dance-webgl-smoke.mjs
node test/wardrobe-desktop-smoke.mjs
```

在 Chrome 和目标桌面端直接播放导入的舞蹈，检查六个模型。重点复查镜像骨架、长裙、高靴、不同缩放、低帧率和中途点击。自动测试覆盖基础舞、动作曲线和交互，不代表每段新舞的视觉质量。交付时写明动作 ID、素材与时间段、手工调整、实测平台、已知误差。仅在需要更新应用时使用项目的构建流程。
