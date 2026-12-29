# 灵犀的织物与雨滴渲染

移植基线为 [LcL-SilkAndShade 773b9191](https://github.com/csdjk/LcL-SilkAndShade/tree/773b9191a9df2763b46e134e3028ae04369e994e)，原作者 Li ChangLong (csdjk)。[MIT 许可](LICENSE.txt) 随构建复制到 human-models/SilkAndShade-LICENSE.txt。上游的[第三方说明](https://github.com/csdjk/LcL-SilkAndShade/blob/773b9191a9df2763b46e134e3028ae04369e994e/THIRD_PARTY_NOTICES.md)单独说明了角色、录音及美术素材的权利归属。此模块移植代码与公开织物图集，读取项目现有 GLB。

| 上游文件 | 灵犀实现 | 适配范围 |
| --- | --- | --- |
| LegChart、WardrobeRain、Stocking、StockingThreads、HosieryMotif、ToonBody.ShadeHosiery | wardrobe.glsl 和 ../human-toon-shader.ts | WebGL 2 片元着色、腿部参数化、针织光照、袜口叠层、雨珠、吸水和反光。沿用灵犀骨骼、光源和色调映射 |
| ToonBody.HoseHemDisplacement / HoseHemShell / HoseCuffProfile | hem.ts 和 ../human-toon-shader.ts | 顶点级袜口卷边位移（沿绑定法线隆起、折叠与抓握张力），主着色器与描边同步；袜口到达脚踝后不再产生接触位移，改由 ShadeHosiery 输出程序化裸腿皮肤 |
| WardrobePanel.Atelier、HosieryCollection | wardrobe.ts、../data/hosiery-presets.ts 和 ../data/human-catalogue.ts | 速度切换保持相位，六项雨滴参数，七种织法和六种袜口；17 款丝袜（Look0..Look16）按 HOSIERY_STYLES 原值移植：pattern / design / dye / trim / density / gloss / roughness / elasticity / tearSize / weave 逐项一致。选中款式时密度、光泽与织法同步到控件，控件保持原值时把上游原始浮点值直接写入 `_Hose`、`_HoseTrim`、`_HoseDesign`。织物与花边贴图读取上游 three/assets/tex |
| TearProfile、StockingDamage | tear-profile.ts 和 ../human-fabric.ts | 拖动角度、拉力、轮廓噪声、抽丝长度和网眼对齐。用简化的 CPU 栅格算法生成 1024 × 2048 双腿图集，最多保留八次破损 |
| StockingHemDrag、HosieryCollection | cuff.ts 和 ../human-fabric.ts | 单侧拖动、材料坐标、松手保存和取消回滚。两端共用手势判断 |
| Resources/Stockings/Lining.shader | ../human-toon-shader.ts（uShaderKind == 5） | 裙衬/内衣衬里：蕾丝、缎面织纹、缝边、暗部底色与透明度混合；按 GLB 的 `_BriefStyle` / `_LaceBorder` / 颜色参数驱动 |
| CharacterLight Noon/Night + LerpCharacterLight | ../human-toon-shader.ts（LIGHT_NOON / LIGHT_NIGHT） | 四个光照氛围按原版主光、环境光、前缘光、色调查、泛光阈值沿正午→夜晚插值 |
| ToonBody 片元光照 + PackedShadowRampTex LUT | ../human-toon-shader.ts（uShaderKind == 0） | 逐像素采样打包阴影梯度图（10 行 = 5 材质带 × 冷暖）、AO/顶点色渐变宽度、主光/点光/环境光合成，与 three/app/toon.ts 的 Genshin 分支一致 |
| ToonBody.KnitRecovery | hem.ts（vKnitRecovery）和 ../human-toon-shader.ts | 顶点级撕裂恢复：读取撕裂图集压力场，按 `_KnitBreak.x` 渐入、按 `_KnitRelease` / `_KnitAnchor` 做接触衰减，主着色器与描边同步 |
| Stocking.KnitTransfer / ClipKnitTransfer | ../human-toon-shader.ts、../human-preview.ts、../human-renderer.ts | 拖拽时把提拉纱线壳层光栅化到独立 `WebGLRenderTarget`（`renderKnitTransfer`），R 通道写入连续抬升量（`smoothstep(.18,.78,vLiftMask)`）；基础身体片元按屏幕坐标采样它作为 `lift`，代入原版 `contactLift` / `baseAlpha` / `topAlpha` 公式，对应原版 `_KnitTransfer` 逐像素归属转移 |
| HosieryMotif.HoseStarMotif | wardrobe.glsl | 星月原款（pattern 0）的四角星芒网格。Unity 原版在 `_JoinedSkinTop == 0` 时从身体贴图 `albedo.r` 读取预绘星纹；导出的 GLB 图集不含该通道，因此始终走 `HoseStarMotif`（8 × 19 网格，`min(cell)*4 + max(cell)` 星形），与原版截图 `screenshots/01-keqing.png` 一致 |
| 布料碰撞与拉伸约束 | hem.ts（`vHoseCollide` / `vHoseStretchLimit`） | 位移后按腿部静止半径场做胶囊碰撞约束（不穿入腿内），并对提拉位移施加张力拉伸上限，主着色器与描边同步 |
| three/assets/tex 织物贴图 | public/human-models/*.png、wardrobe.ts | `fiber.png`、`floral.png`、`jacquard.png`、`laceborder.png` 直接加载上游公开仓库原始贴图，`mesh-knit.png`（RGBA：覆盖度 R、纱线法线 GB、交叉遮蔽 A）用于网眼；不再生成程序化花纹，纹理对象直接绑定到 `_FiberTile` / `_HosePattern` |

图集左右边缘按 U 环绕，W 为负的腿在下半区。W 为 2 的裙摆与普通衣料相邻时，插值会穿过 1，需先在顶点计算织物归属。换装、重载和撤销不应播放新破损动画。

拖动丝袜时，灵犀用共享身体几何的独立蒙皮壳层（`*_lifted`，`LIFTED_SHELL`）承载提拉网格，对应原版 `_KnitPull.w > .5` 的提拉通道：同一套身体三角形在顶点阶段加上提拉位移、只保留腿部区域（`ClipFittedHose` / `ClipLiftedKnit` 等价裁剪）并透明混合；该通道先光栅化到 `WebGLRenderTarget`，基础身体片元按屏幕坐标读取 R 通道决定纱线归属（原版 `_KnitTransfer`），同时 `_KnitPull` / `_KnitTravel` / `_KnitAnchor` 驱动接触投影。`_HosePressure`（贴合袜口、接触强度、中心隆起）、`_FittedHose`（连裤/长筒判定）与 `_KnitRelease`（松手接触释放衰减）由 `wardrobe.ts` 随下摆高度、织法和拖拽状态实时驱动。

拖拽时，提拉通道把连续抬升量写入 `WebGLRenderTarget`：基础身体片元按屏幕坐标采样该值作为 `KnitTransfer` 的 lift，代入原版 `contactLift` / `baseAlpha` 公式淡出自身纱线、露出下层程序化皮肤；提拉壳层以 `topAlpha = layerAlpha * lift` 作为混合透明度叠加在其上，因此抬起的布面保持薄纱透光。画面背景、相机交互和音频由灵犀宿主提供（本地舞台与桌面交互），渲染管线和材质参数均来自上游。

在 apps/lingxi 运行 `node --test test/silk-wardrobe.test.mjs test/human-fabric.test.mjs`。渲染验收需另用 WebGL 2 打开 management.html，逐一验证六个模型，尤其是过膝袜口、长靴边缘和转身后的破损位置。

发布前可在 apps/lingxi 下运行 `npm run build && node test/silk-webgl-smoke.mjs`，需要本机 Chrome。测试使用独立的浏览器配置，依次操作袜口、撕裂、撤销、六个雨滴参数和六个模型的鞋履。
