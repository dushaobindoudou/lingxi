# 灵犀奶猫桌面预览

这条路径让没有 WebGPU 的 WKWebView 可以显示实时 3D 幼猫。仅用于本机开发验证，依赖隔壁目录中的原型和已安装的 Google Chrome。不会把模型复制到灵犀的发布包，也不会打开系统的实验性功能。

## 运行

从灵犀仓库根目录执行以下命令。首次在新工作区运行前，先在应用目录按锁文件安装依赖。

```sh
cd apps/lingxi
npm run kitten
```

预览会启动独立标识为 `com.dushaobin.lingxi-kitten-preview` 的 Tauri 开发窗口。初始保留原猫，收到第一帧并验证猫身和背景透明度后切换。预览跳过 Agent 端口和钩子迁移。移动指针靠近头顶，轻扫头和下巴，拖动调整位置。右键可换花色、摸头、打盹或退回之前的风格。退出预览会切回该开发实例原来的猫，彻底关闭开发实例可在启动终端按 Ctrl+C。

- 默认模型路径为 `../3d-cat-run/megyo-wardrobe`，相对于灵犀仓库根目录。用 `LINGXI_WARDROBE` 指向其他本地副本。需要本次修改过的 `main.js`、`shaders.js`、`pet.js`、`play.js`、`kitten.js`、`coat-shader.js` 以及原型的配套文件。
- Chrome 路径可用 `LINGXI_CHROME` 覆盖。浏览器进程使用隔离的临时配置和 Chromium 沙箱。无需启动原型的 8917 服务。不要将预览开发服务开放到局域网或公网。
- 桌面、独立检查和浏览器测试轮流运行。每个预览服务只驱动一只猫，避免多个客户端争抢同一个输入和动画时钟。

## 实现边界

1. [开发桥接](../apps/lingxi/kitten-bridge.mjs)仅在显式启用的 Vite 开发服务中加载。Playwright 启动独立 Chrome，在请求拦截器中从指定目录读取本地资源。没有外传桌面截图，传入原型的是猫画布内的相对鼠标位置、时间步、睡眠标记和花色。
2. 原型增加 `?cat=lingxi&desktop=1&pose=full`。移除棚拍地面与背景，按毛发覆盖率累积预乘色，TAA 历史权重使用独立 r16float 贴图，合成时保留透明毛边。原始展示模式仍保留棚景。
3. [桌面适配器](../apps/lingxi/src/kitten-renderer.ts)由宿主驱动，单次只请求一帧。指针离开后降频，隐藏时不请求，服务 15 秒未使用即释放浏览器。按 PNG 的 alpha 判断命中。运行中断会回退到保存的风格。十个内置外观映射到近似花色，暂未重定向原有全部骨骼动作、物理玩具、配饰及表情。
4. 该路径保留原型的 WebGPU 画质，但要付出独立浏览器、GPU 读回、PNG 编码、进程间传输和解码开销。不能据此推断持续 60 fps、电池表现或其他机型兼容。长期发布前，需对比同一资产在直接 WebGPU、兼容渲染方案中的性能与画质，确认来源和授权。参见[商业接入评审](NEW-CAT-COMMERCIAL-PLAN-2026-12-13.md)。

## 复测

先关闭桌面开发实例，再从仓库根目录执行 `npm --prefix apps/lingxi run kitten:preview`。等本地 1420 端口就绪后，在另一终端依次执行以下检查。

```sh
probe_dir="$(mktemp -d)"
clang -fobjc-arc -framework Cocoa -framework WebKit scripts/development/probe-kitten-webkit.m -o "$probe_dir/probe-kitten"
"$probe_dir/probe-kitten" --bridge
node apps/lingxi/test/kitten-smoke.mjs
```

WKWebView 检查会短暂显示非激活窗口，测试连续帧、透明像素、半透明毛边和头部反馈。不带 `--bridge` 时为原生 WebGPU 对照，此时需另行提供原型的 8917 服务。浏览器检查还会切换花色、缩放，模拟 HTTP 503，验证失败后原猫仍可用。

## 本机实测记录

macOS 14.6、Apple Silicon，独立 WKWebView 返回 `webgpu:false`。接入后 576 × 384 的透明画面在一次 2.5 秒摸头测试中更新 61 帧，头部命中，空白未命中，有 9,687 个半透明像素。浏览器检查确认换色前后不透明区域的红通道均值由约 180 降至 83，缩放后仍可命中头部，模拟 503 时回退及再次切入失败均通过。独立 Tauri 开发实例日志确认 `render style kitten` 已应用。以上均为开发验证，没有跑长期电池或内存稳定性测试。

首次启动遇到过高负载超时。启动和帧更新使用不同等待上限，启动过程中保持旧猫可见。若开发终端报告 Chrome 或 WebGPU 初始化错误，查看模型目录、Chrome 路径和设备能力。无需调整浏览器安全设置。
