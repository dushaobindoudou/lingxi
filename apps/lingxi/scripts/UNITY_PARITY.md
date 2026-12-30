# 从 Unity 到 Three.js 的角色验收

灵犀在桌面和主界面使用同一套骨架与身体数据。当前基准覆盖刻晴、芙宁娜、镜流、黄泉、八重神子和雷电将军。渲染和角色素材的来源、许可见 [织物模块](../src/silk/README.md)。

## 重建脚部模板

日常构建直接使用 [unity-feet.json](../src/data/unity-feet.json)。只有更换上游模板或模型时才需要重新提取。请在仓库根目录准备已有的两个本地来源。

- `characters-lab/_ref/LcL-SilkAndShade/Assets/Scripts/Stockings` 中的 `Footwear.cs` 提供各角色的截断高度、脚底高度、尺寸和外转角，`BarefootMesh.cs` 提供 18 个截面。
- `characters-lab/silk-and-shade/unpacked/scene.bundle` 提供 `YaeForefootL` 和 `YaeForefootR`，每侧 688 个顶点、1079 个三角形。左右脚分别读取。第三方角色数据的再分发需要单独核对授权。

在装有 UnityPy 的 Python 环境中执行以下命令。脚本会重写 JSON，核对生成差异后再构建。

```sh
cd apps/lingxi
python3 scripts/bake-unity-feet.py
node --test test/unity-body.test.mjs test/human-albedo.test.mjs
```

## 运行时的对应关系

| 环节 | 实现和验收重点 |
| --- | --- |
| 图集 | [human-albedo.ts](../src/human-albedo.ts) 保留带透明通道的原始颜色。检查透明像素中仍有意义的 RGB 值，避免脸部变黑。 |
| 鞋与身体 | [human-footwear.ts](../src/human-footwear.ts) 按蒙皮权重和索引连通性分离鞋面与接缝，可处理独立鞋层和合并图集。逐侧切换，缺少可用脚部时保留原网格。 |
| 脚踝与手臂 | [anatomy.ts](../src/silk/anatomy.ts) 根据截面拼接前脚掌和小腿边界，边界保留原始权重。六套角色都保留原生手臂及袖子蒙皮。[garment-pick.ts](../src/garment-pick.ts) 按顶点的原始骨骼权重混合拖拽幅度，锚定手和锁骨，限制贴身上臂及前臂位移，保留宽松袖摆的活动范围。 |
| 关节 | [human-rig-animator.ts](../src/human-rig-animator.ts) 区分起始脊柱关节为 Spine 和 Spine1 的骨架。[human-kinematics.ts](../src/human-kinematics.ts) 用实际骨长求膝肘位置，穿鞋和脱鞋反向交替抬脚。 |
| 接地 | [human-contact.ts](../src/human-contact.ts) 使用当前可见的鞋底或脚底采样，排除脱下的鞋和描边。桌面移动时跟踪支撑脚踝，抬脚和腾空阶段独立处理。 |

## 发布前回归

在 apps/lingxi 下执行，后四项需要本机 Chrome。浏览器测试使用独立配置。

```sh
node --test --test-concurrency=2 test/*.test.mjs
LINGXI_INCLUDE_THIRD_PARTY=1 npm run build
node test/silk-webgl-smoke.mjs
node test/wardrobe-desktop-smoke.mjs
node test/dance-webgl-smoke.mjs
node test/desktop-gait-smoke.mjs
```

- 几何测试直接载入六份 GLB。脚踝接缝采样误差须低于 0.01 毫米，装配鞋履时只允许添加两只脚部网格，避免重复创建手臂。下蹲期间脚踝相对静止姿势的水平偏移须低于 5 毫米。距离均按模型单位换算。
- 换鞋按每秒 60 帧推进，分别采样第 43 和 99 帧。对应侧抬脚超过 13 厘米，手腕位于脚踝外侧，距离小于 14 厘米。手指是否握住鞋沿需要逐帧看。
- 桌面步态测试在 60 Hz 下按实际步速和跑速分别推进 240 帧，略过前 60 帧。支撑脚连续两帧相同、双脚高度差超过 8 毫米且没有腾空时，检查脚踝投影加画布位移后的水平变化。每侧至少取 12 个样本，平均低于 0.15 像素，步行峰值低于 0.75 像素，跑步峰值低于 2.5 像素。它不覆盖转向、双脚交换、脚尖滚动或操作系统窗口合成。
- 在互动面板播放「下蹲起身」，从侧面观察脚跟、膝盖、裙摆和头发。再从正面逐侧检查换鞋，点击当前脚面或放在地上的鞋穿回。桌面检查慢走、转向、跑步和停止。

## 尚待对齐

四套角色涉及的 Unity 整腿重建逻辑仍有差异。灵犀保留 GLB 的原小腿，再拼接脚部。上肢沿用源模型可见表面，不假设每个袖口下都有可独立脱下的完整内层。脚部材质尚未逐像素复刻。长衣摆跟随骨骼，深蹲时仍可能穿过地面或膝盖。换鞋使用时间曲线和关节目标，尚无手指与鞋面的完整碰撞约束。

要判断画面还原度，需要在 Unity 和 Three.js 使用相同角色、镜头、灯光、服饰和时间点，分别导出彩色帧、轮廓与关节位置。单端回归通过只能确认这些功能和误差阈值，无法给出整套 Unity 工程的迁移百分比。
