# Silk Studio v3 · 纯原生 100% 迁移 & 全能舞蹈引擎

独立工程目录（完全隔离，不影响 `apps/lingxi/`），彻底脱离 Unity WebGL 运行时，基于 **Three.js WebGL2 HDR 多 Pass 渲染 + 零依赖 Rust→WASM 统一物理核 + Canonical Humanoid 通用舞蹈重定向引擎**，100% 迁移并还原 Silk & Shade 的视觉、丝袜物理、真鞋履拆解与交互音频，同时支持复刻任意高动态舞蹈（内置 32 拍复杂编舞 + MMD `.vmd` + BVH 动捕拖入即跳）。

## 架构概览

| 模块 | 路径 | 核心能力 |
|---|---|---|
| **v3 资产导出管线** | `scripts/export_assets_v3.py` | 全员 6 角色无损 PNG 高清 GLB v3 + 原版 `YaeForefootL/R` 688 顶点足模 + `YaeToeAtlas` + 手套 `Hover/Pinch/Release` + 全部 12 份原版 `.m4a` 音频 + 刻晴 CC0 待机 CSV + 52 骨标准人形元数据 |
| **Rust→WASM 物理核** | `wasm-physics/src/lib.rs` | 零依赖编译 98 KB `silk_physics_wasm.wasm`：60Hz XPBD 裙摆（动态 5 胶囊防穿腿 + 4 枚 Pin 钉住）、60Hz 长发/袖摆/飘带弹簧链（躯干胶囊碰撞 + 锥角约束）、120Hz 局部细分丝袜提拉网（应变失效撕裂）、60Hz 落地 3D 折叠丝袜软体 |
| **去 Hack 忠实渲染 v3** | `src/engine/shaders/` + `src/engine/render/pipeline.ts` | 零硬编码画鞋/调色补丁；Genshin 10 行冷暖 LUT + StarRail 真 8×8 Float `_MaterialValuesPackLUT` + 1:1 `ToonOutlineCore` 视空间恒定描边 + `HalfFloat` HDR 真 `UnrealBloomPass` + `PlanarReflection` 地面实时倒影 + `StarBackground` 无缝星空 + 一键透明桌面浮窗模式 |
| **真鞋履拆解与裸足** | `src/engine/footwear/assembler.ts` | 按 `EmbeddedHose` 连通岛分离外鞋与刻晴鞋饰，真实拼接 `YaeForefootL/R` + `Barefoot.shader` |
| **全能舞蹈引擎** | `src/engine/rig/` + `src/engine/motion/` | 异构骨架统一四元数重定向（Genshin/StarRail 零歪斜通用）+ 双脚防滑解析 IK + 原生二进制 MMD `.vmd` 与 `.bvh` 解析器 + 32 拍高难复合验证编舞 + 原版刻晴 `AttentiveIdle` |
| **交互与物理音频** | `src/engine/interaction/` | `PinchGlove` 形变手套光标 + `YaeHover` 站/浮空/坐三姿态 + WebAudio 3-Take 连续摩擦音轨与自动闪避 + 6 参数雨滴 |

## 快速启动与验证

```bash
cd apps/silk-studio

# 启动独立开发与鉴赏台 (默认 http://localhost:5190)
npm run dev

# 生产构建 (tsc + vite)
npm run build

# 运行单元测试 (Rust WASM 物理核 / VMD 双向编解码 / BVH / 资产完整性)
npm run test:unit

# 运行真实 Chrome WebGL2 端到端验证 (6 角色全检 + 全部丝袜/鞋履/Pin/透明模式 + 双异构骨架 32 拍复杂舞蹈逐帧验证)
npm run test:e2e
```

## 重编 WASM 或重导资产（可选）

```bash
# 重新编译 Rust -> WASM 物理核
npm run build:wasm

# 重新从本地解包 bundle 导出全量 v3 资产
npm run export:assets
```
