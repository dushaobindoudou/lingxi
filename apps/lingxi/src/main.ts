// Animation Director (docs/05-technical-architecture.md): the only module that knows
// about both the DesktopHost and the LifeEngine/Renderer. It converts host events into
// life-engine inputs, and life-engine snapshots into renderer calls. Swap any one of
// the three without touching the other two.
//
// It also owns the perception recorder wiring (packages/perception): DOM/host events in,
// an ActivitySummary out, pushed to Rust periodically so a local AI driver can poll it -
// see packages/perception-contract and docs/16-desktop-shell-prototype.md.
import './styles.css';
import { initModelAssets, onModelsSynced, resolveModelAssetUrl } from './model-assets.ts';
import { resetSharedWardrobeAtlases } from './silk/wardrobe.ts';
import { resetSharedMeshKnitTexture } from './human-toon-shader.ts';
import { createTauriDesktopHost } from './desktop-host.ts';
import {
  DEFAULT_KITTEN_COAT,
  DEFAULT_KITTEN_MODEL,
  KITTEN_COATS,
  KITTEN_MODELS,
  nextKittenCoat,
  nextKittenModel,
  normalizeKittenCoat,
  normalizeKittenModel,
  type KittenModelId,
} from './data/kitten-catalogue.ts';
import {
  DEFAULT_HUMAN_MODEL,
  HUMAN_MODELS,
  findHumanModel,
  normalizeHumanModel,
  type HumanModelId,
} from './data/human-catalogue.ts';
import {
  DEFAULT_HOSIERY_PRESET_BY_MODEL,
  HOSIERY_DESIGN_NAMES,
  HOSIERY_PATTERN_NAMES,
  HOSIERY_PRESETS,
  denierForDensity,
  glossPctForGloss,
} from './data/hosiery-presets.ts';
import { createHumanRenderer } from './human-renderer.ts';
import { InteractionEscalator, escalatedCatReaction, getHumanFuryLine, getHumanPersonaLine, type HumanPropMode } from './human-interactions.ts';
import { CLOTH_FURY_ON_PULL, playClothFury } from './fx/cloth-fury-fx.ts';
import { createHumanPropsLayer } from './fx/human-props.ts';
import { fxMusic } from './fx/fx-music.ts';
import {
  isAbstractAction,
  resolveCompanionAction,
  type AbstractActionId,
} from './anim/companion-actions.ts';
import { frameDelta } from './animation-clock.ts';
import { inputProtectedRegions } from './input-avoidance.ts';
import { createRendererSwitcher, type RenderStyle } from './renderer-switcher.ts';
import { createStageFx, type BubbleAttribution } from './fx/stage-fx.ts';
import { currentScene, desktopAppearance, sceneKey } from './ui/studio-scene.ts';
import { resolveBubbleStyle } from './ui/human-bubble-themes.ts';
import { createDesktopToys } from './fx/desktop-toys.ts';
import { GROUNDED_PIN_ACTIONS, LYING_ACTIONS, yarnBallRadiusForWidth } from './kitten-toy-contact.ts';
import { resolveActionAlias } from './anim/action-aliases.ts';
import { agentLook } from './ui/icons.ts';
import { createPerformanceGate } from './fx/performance-gate.ts';
import { createPerformanceRunner } from './fx/performances.ts';
import { pickToyReaction, pickPointerReaction, pickAffectionLine } from './anim/interactions.ts';
import { FIXED_LINES, PETTING_HINT, PETTING_LINES } from './data/voice-lines.ts';
import { createPettingSession, bellyIsExposed } from './anim/petting.ts';
import { createLifeEngine, DEFAULT_WANDER_SPEED, TOY_KINDS } from '../../../packages/life-engine/src/index.mjs';
import type { Personality } from '../../../packages/life-engine/src/index.d.mts';
import { createActivityRecorder } from '../../../packages/perception/src/index.mjs';
import type { WorkArea, FocusedInput } from '../../../packages/desktop-host-contract/index.d.ts';
import type { AIIntent } from '../../../packages/perception-contract/index.d.ts';
import { listen, emit } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { createVoice, DEFAULT_VOICE_SETTINGS, type VoiceSettings } from './voice.ts';
import {
  ACCESSORIES,
  DEFAULT_ACCESSORY_ID,
  nextAccessoryId,
  normalizeAccessoryId,
  type AccessoryId,
} from './rig/stylized-accessories.ts';
import {
  loadCompanionStats,
  pickCuteMoment,
  pickTimeGreeting,
  pickTreatLine,
  rolloverCompanionStats,
  saveCompanionStats,
} from './companion/healing.ts';
import { createDesktopQuickMenu, type QuickAction } from './ui/quick-menu.ts';

// TEMPORARY: mirrors checkpoints into the Rust process's stdout, since the real
// Tauri webview's console isn't otherwise reachable while debugging click-through.
// DEV builds only: the call sites include whole-object snapshots (the first-frame one alone
// is tens of KB of JSON), and every one of them used to run in production too - an invoke
// round-trip per checkpoint, per frame-adjacent event, in the build the user actually runs.
function dlog(message: string) {
  if (!import.meta.env.DEV) return;
  console.log(message);
  void invoke('debug_log', { message }).catch(() => {});
}

/**
 * Gap between the cat's anchor point and the left/right screen edges, in logical pixels. Matches
 * the life engine's own default so the horizontal look is unchanged; syncMargins() derives the
 * vertical margins from what this one produces.
 */
const EDGE_MARGIN = 24;

/** Shared by the startup report and every post-reload republish, so the two cannot drift. */
const TOY_CATALOGUE = [
  { kind: 'yarn', name: '毛线球', description: '会滚、会撞墙反弹；猫追上去拍一爪又飞出去，能自己玩下去' },
  { kind: 'feather', name: '逗猫棒', description: '握住棍尾挑动，羽毛在另一端摆动，靠近时猫会蓄力跳扑' },
  { kind: 'laser', name: '激光笔', description: '死死钉在光标上，拍到也抓不住（这就是笑点）' },
  { kind: 'pet', name: '撸猫', description: '按住左键轻抚头部和身体，翻肚后可摸腹部' },
];

const LAUNCH_STYLE_KEY = 'lingxi.launch-style';
const HUMAN_LOOKS_STORAGE_KEY = 'lingxi.human.looks.v1';

function loadSavedHumanLooks(modelId: HumanModelId): Record<string, string> {
  try {
    const raw = localStorage.getItem(HUMAN_LOOKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Record<string, string>>;
    return parsed && typeof parsed === 'object' && parsed[modelId] ? { ...parsed[modelId] } : {};
  } catch {
    return {};
  }
}

function parseRenderStyle(_value: string | null | undefined, form?: string | null): RenderStyle {
  if (form === 'human') return 'human';
  return 'kitten';
}

async function main() {
  // A rejected `void listen(...)` / `void invoke(...)` used to be an unhandled rejection:
  // invisible in release windows, and in dev a console error attributed to nothing. One
  // handler catches them all and puts them where every other startup/diagnostic line is read.
  // `listen()` from the Tauri API resolves to a disposer, and its promise is the thing that
  // rejects when the event name is wrong or the bridge is gone - the ~20 `void listen` sites
  // across the windows all share this safety net rather than each growing a .catch.
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? `${event.reason.name}: ${event.reason.message}` : String(event.reason);
    console.warn('[lingxi-desktop] unhandled rejection:', reason);
    // Handled here means logged, not escalated; the app keeps running and the specific
    // feature simply stays at whatever state its failed setup left it in.
    event.preventDefault();
  });
  dlog('main() start');
  const host = createTauriDesktopHost();
  // Fitted: the canvas follows the cat instead of covering the screen - see the renderer.
  interface HostStatus {
    scale: number;
    visible: boolean;
    mode: string;
    catName: string;
    activeAgent: string;
    behaviorPreset?: string;
    avoidRadius: number;
    skin: string;
    accessory?: string;
    camera: string;
    renderStyle?: string;
    kittenModelE?: boolean;
    kittenModel?: string;
    kittenCoat?: string;
    form?: string;
    humanModel?: string;
    humanLooks?: Record<string, Record<string, string>>;
    inputAvoidance?: boolean;
    autoEffects?: { enabled: boolean };
    scene?: string;
    /** The five sliders from 主界面. The engine reads these - see applyStatus. */
    personalityTraits?: Partial<Personality>;
    voice?: VoiceSettings;
  }

  // Query Rust's authoritative settings BEFORE creating the renderer so the companion boots
  // directly into the user's saved character (3D cat or Silk & Shade humanoid companion).
  const [initialStatus] = await Promise.all([
    invoke<HostStatus>('get_status').catch(() => null),
    initModelAssets(),
  ]);
  const hasModelE = initialStatus?.kittenModelE !== false;
  const preview = await import('./kitten-renderer.ts');
  let currentForm: 'cat' | 'human' = import.meta.env.LINGXI_PRIVATE_MODELS && initialStatus?.form === 'human' ? 'human' : 'cat';
  let currentKittenModel: KittenModelId = normalizeKittenModel(initialStatus?.kittenModel ?? DEFAULT_KITTEN_MODEL);
  let currentKittenCoat = normalizeKittenCoat(initialStatus?.kittenCoat ?? DEFAULT_KITTEN_COAT);
  let currentHumanModel: HumanModelId = normalizeHumanModel(initialStatus?.humanModel ?? DEFAULT_HUMAN_MODEL);
  let allHumanLooks: Record<string, Record<string, string>> = { ...(initialStatus?.humanLooks ?? {}) };
  let currentHumanLooks: Record<string, string> = {
    ...loadSavedHumanLooks(currentHumanModel),
    ...(allHumanLooks[currentHumanModel] ?? {}),
  };
  let currentScale = typeof initialStatus?.scale === 'number' && Number.isFinite(initialStatus.scale)
    ? initialStatus.scale
    : 0.5;
  const stationary = (_style: RenderStyle) => false;
  const launchStyle: RenderStyle = parseRenderStyle(initialStatus?.renderStyle, currentForm);
  try { localStorage.setItem(LAUNCH_STYLE_KEY, launchStyle); } catch { /* storage optional */ }
  const initialKittenBootRef: { active: boolean; ready: Promise<void> | null } = {
    active: true,
    ready: null,
  };
  const reportKittenError = (error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn('[kitten] render error:', detail);
    void emit('kitten-error', `3D 真实猫咪渲染异常（${detail}），请检查本地模型包与 Chrome 的 WebGPU 支持。`);
  };
  const renderer = createRendererSwitcher({
    kitten: () => {
      const created = preview.createKittenRenderer((error) => {
        reportKittenError(error);
      }, { model: currentKittenModel, coat: currentKittenCoat, scale: currentScale });
      if (initialKittenBootRef.active) {
        initialKittenBootRef.active = false;
        initialKittenBootRef.ready = created.ready;
      }
      return created;
    },
    human: () => {
      const created = createHumanRenderer((error) => {
        const detail = error instanceof Error ? error.message : String(error);
        console.warn('[human] render error:', detail);
        void invoke('debug_log', { message: `[human] render error (${currentHumanModel}): ${detail}` }).catch(() => {});
      }, { model: currentHumanModel, looks: currentHumanLooks, scale: currentScale });
      if (initialKittenBootRef.active) {
        initialKittenBootRef.active = false;
        initialKittenBootRef.ready = created.ready;
      }
      return created;
    },
  }, launchStyle);
  let styleMorphEl: HTMLDivElement | null = null;
  function setStyleMorphOverlay(active: boolean) {
    if (!active) {
      if (styleMorphEl) styleMorphEl.hidden = true;
      return;
    }
    if (!styleMorphEl) {
      if (!document.getElementById('lingxi-style-morph-css')) {
        const s = document.createElement('style');
        s.id = 'lingxi-style-morph-css';
        s.textContent = `
          .lx-style-morph {
            position: fixed; left: 0; top: 0; z-index: 9505; pointer-events: none;
            width: 72px; height: 72px; box-sizing: border-box;
          }
          .lx-style-morph * { box-sizing: border-box; }
          .lx-style-morph[hidden] { display: none; }
          .lx-style-morph .ring {
            position: absolute; left: 50%; top: 50%; width: 56px; height: 56px;
            margin-left: -28px; margin-top: -28px; display: block;
            animation: lx-sm-spin 1.1s cubic-bezier(.45,.08,.55,.92) infinite;
          }
          .lx-style-morph .badge {
            position: absolute; left: 50%; top: 50%; width: 34px; height: 34px;
            margin-left: -17px; margin-top: -17px; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            background: rgba(255,250,243,.94); border: 1.5px solid rgba(214,134,72,.42);
            box-shadow: 0 6px 20px rgba(138,72,32,.22); color: #D0783E;
            animation: lx-sm-pop 1.1s ease-in-out infinite;
          }
          .lx-style-morph .badge svg { display: block; }
          @keyframes lx-sm-spin { to { transform: rotate(360deg); } }
          @keyframes lx-sm-pop { 0%,100% { transform: scale(.92); } 50% { transform: scale(1.06); } }
        `;
        document.head.appendChild(s);
      }
      styleMorphEl = document.createElement('div');
      styleMorphEl.className = 'lx-style-morph';
      styleMorphEl.innerHTML = `
        <svg class="ring" viewBox="0 0 56 56" fill="none">
          <circle cx="28" cy="28" r="24" stroke="rgba(232,146,84,0.22)" stroke-width="2.5"/>
          <path d="M28 4 A24 24 0 0 1 50.5 19.5" stroke="#E08242" stroke-width="2.8" stroke-linecap="round"/>
          <path d="M28 52 A24 24 0 0 1 7.2 39.8" stroke="#F4B66E" stroke-width="2.4" stroke-linecap="round"/>
        </svg>
        <span class="badge">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
            <path d="M6.4 9.5 7.5 5.2l3.1 2.3h2.8l3.1-2.3 1.1 4.3a5.4 5.4 0 0 1-1.1 7.2 6.8 6.8 0 0 1-9 0 5.4 5.4 0 0 1-1.1-7.2Z"/>
            <circle cx="9.6" cy="12.6" r="1.05" fill="#FFF9F2"/>
            <circle cx="14.4" cy="12.6" r="1.05" fill="#FFF9F2"/>
            <path d="M11.2 14.7q.8.7 1.6 0" stroke="#FFF9F2" stroke-width="1.2" stroke-linecap="round" fill="none"/>
          </svg>
        </span>
      `;
      document.body.appendChild(styleMorphEl);
    }
    const anchor = renderer.headScreenPoint?.() ?? { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
    const cx = Math.max(56, Math.min(window.innerWidth - 56, anchor.x));
    const cy = Math.max(56, Math.min(window.innerHeight - 56, anchor.y + 18));
    styleMorphEl.style.transform = `translate(${Math.round(cx)}px,${Math.round(cy)}px) translate(-50%,-50%)`;
    styleMorphEl.hidden = false;
  }

  let modelLoadingLocked = initialKittenBootRef.ready !== null;
  let modelLoadingLockDeadline = initialKittenBootRef.ready !== null ? performance.now() + 25000 : 0;
  let switchLockUntil = 0;

  if (initialKittenBootRef.ready) {
    if (launchStyle !== 'human' || matchMedia('(prefers-reduced-motion: reduce)').matches) setStyleMorphOverlay(true);
    const bootMeta = launchStyle === 'human' ? currentHumanModel : `${currentKittenModel}/${currentKittenCoat}`;
    void invoke('debug_log', { message: `[style] cold-boot ${launchStyle} (${bootMeta})` }).catch(() => {});
    void initialKittenBootRef.ready.then(() => {
      setStyleMorphOverlay(false);
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      const now = performance.now();
      switchLockUntil = now + 800;
      engine.hold(800, now, true);
      void invoke('debug_log', { message: `render style ${launchStyle} (cold-boot): {"applied":true}` }).catch(() => {});
      syncFormLocomotionPolicy();
      syncMargins();
      publishCapabilities();
    }).catch((error: unknown) => {
      setStyleMorphOverlay(false);
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      switchLockUntil = 0;
      const msg = error instanceof Error ? error.message : String(error);
      void invoke('debug_log', { message: `render style ${launchStyle} (cold-boot): {"applied":false,"error":${JSON.stringify(msg)}}` }).catch(() => {});
      if (launchStyle === 'kitten') reportKittenError(error);
    });
  }

  function applyRenderStyle(style: string | undefined, formOverride?: 'cat' | 'human'): void {
    const effectiveForm = formOverride ?? currentForm;
    const wanted = parseRenderStyle(style, effectiveForm);
    try { localStorage.setItem(LAUNCH_STYLE_KEY, wanted); } catch { /* storage optional */ }
    if (wanted === 'human') {
      renderer.setHumanModel?.(currentHumanModel);
      renderer.setHumanLooks?.(currentHumanLooks);
    }
    if (wanted === renderer.requestedStyle) {
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      // Always republish capabilities when confirming style so Rust/MCP never serve stale snapshots
      if (wanted === renderer.activeStyle) publishCapabilities();
      return;
    }
    void invoke('debug_log', { message: `[style] requested ${style} (form=${effectiveForm}) -> ${wanted}, active ${renderer.activeStyle}` }).catch(() => {});
    // When transforming into a humanoid companion, let the 3D kitten-to-human starlight particle
    // morph take full stage instead of covering it with a flat CSS overlay.
    if (wanted !== 'human') setStyleMorphOverlay(true);
    void renderer.switchStyle(wanted).then((result) => {
      setStyleMorphOverlay(false);
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      void invoke('debug_log', { message: `render style ${wanted}: ${JSON.stringify(result)}` }).catch(() => {});
      if (result.error && wanted === 'kitten') reportKittenError(result.error);
      if (result.applied) {
        const now = performance.now();
        switchLockUntil = now + 900;
        engine.hold(900, now, true);
        if (wanted === 'human') {
          petting.setEnabled(false);
          engine.setPetting(false);
          engine.clearToy();
          void emit('play-mode', { kind: null });
          renderer.setHumanModel?.(currentHumanModel);
          renderer.setHumanLooks?.(currentHumanLooks);
          renderer.humanInteractive?.setPropEnvironment({
            breezeBoost: 0,
            forceRain: humanProps.mode === 'rain',
            sfxEnabled: currentVoiceSettings.sfx,
          });
          renderer.playAction?.('wave');
        } else {
          humanProps.setMode(null);
        }
        syncFormLocomotionPolicy();
        syncMargins();
        publishCapabilities();
      } else {
        switchLockUntil = 0;
      }
    }).catch((error: unknown) => {
      setStyleMorphOverlay(false);
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      switchLockUntil = 0;
      if (wanted === 'kitten') reportKittenError(error);
    });
  }
  let lastVoicedClip: string | undefined;
  const engineRecorder = createActivityRecorder();
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('index.html must contain #stage');
  renderer.mount(stage);
  // Effects layer goes on AFTER the renderer, so it sits above the canvas. Both are
  // pointer-events:none - hit-testing is done in world space by frame() below, never by the DOM.
  // 声音 (voice.ts): every bubble is read aloud when 设置 / 声音 says so, and the cat meows and purrs
  const voice = createVoice({
    synthesize: (text, name, rate, pitch) => invoke<string>('voice_synthesize', { text, voice: name, rate, pitch }),
    warm: () => invoke<void>('voice_warm'),
    log: dlog,
  });
  const fx = createStageFx({
    onSay: (text) => voice.speak(text),
    getBubbleAnchor: () => {
      const head = renderer.headScreenPoint?.();
      return head ? { x: head.x, y: head.y - 18 } : null;
    },
  });
  const desktopToys = createDesktopToys();
  const humanProps = createHumanPropsLayer();
  // what it says over and over and the pack does not have (another voice, a line added since): fetched ahead
  voice.prewarm(FIXED_LINES);
  desktopToys.mount(stage);
  humanProps.mount(stage);
  fx.mount(stage);
  // Reuse the active local portrait, including in builds with optional model packs.
  // The native side verifies the model again after image decoding.
  let trayModel = '';
  async function syncTrayPortrait() {
    const id = currentForm === 'human' ? currentHumanModel : '';
    if (trayModel === id) return;
    trayModel = id;
    if (!id) return;
    try {
      const portrait = new Image();
      portrait.crossOrigin = 'anonymous';
      portrait.src = resolveModelAssetUrl(findHumanModel(id).avatar);
      await portrait.decode();
      if (trayModel !== id) return;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 40;
      const ctx = canvas.getContext('2d')!;
      ctx.arc(20, 20, 19, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#eee5d9';
      ctx.fillRect(0, 0, 40, 40);
      ctx.drawImage(portrait, 0, 0, 40, 40);
      ctx.strokeStyle = '#ffffffbb';
      ctx.lineWidth = 2;
      ctx.stroke();
      await invoke('set_tray_avatar', {model:id, rgba:Array.from(ctx.getImageData(0,0,40,40).data)});
    } catch {
      if (trayModel === id) trayModel = '';
    }
  }
  function syncBubbleTheme(): void {
    void syncTrayPortrait();
    const scene = currentScene();
    fx.setBubbleStyle(resolveBubbleStyle({
      form: currentForm,
      humanModel: currentHumanModel,
      scene,
      appearance: desktopAppearance(scene),
      customStyle: renderer.customBubbleStyle,
    }));
  }
  syncBubbleTheme();
  onModelsSynced(({ addedPaths }) => {
    if (!addedPaths.length) return;
    if (addedPaths.some((p) => p.startsWith('human-models/avatars/'))) {
      trayModel = '';
      void syncTrayPortrait();
    }
    if (addedPaths.some((p) => p === 'human-models/mesh-knit.png')) {
      resetSharedMeshKnitTexture();
    }
    if (
      addedPaths.some((p) =>
        ['human-models/fiber.png', 'human-models/floral.png', 'human-models/jacquard.png', 'human-models/mesh-knit.png'].includes(p),
      )
    ) {
      resetSharedWardrobeAtlases();
    }
    if (currentForm === 'human' && addedPaths.includes(`human-models/${currentHumanModel}.glb`)) {
      renderer.setHumanModel?.(currentHumanModel);
    }
  });
  window.addEventListener('storage', event => {
    if (event.key === sceneKey || event.key === null) syncBubbleTheme();
  });
  const colorSchemeMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onColorSchemeChange = () => syncBubbleTheme();
  if (colorSchemeMedia?.addEventListener) {
    colorSchemeMedia.addEventListener('change', onColorSchemeChange);
  } else {
    colorSchemeMedia?.addListener?.(onColorSchemeChange);
  }
  dlog('renderer + fx layer mounted');

  let workArea: WorkArea = await host.ready();
  dlog(`workArea ready: ${JSON.stringify(workArea)}`);
  const workLogical = logicalSize(workArea);
  const startGrounded = launchStyle !== 'human';
  const startPos = startGrounded
    ? {
        x: Math.round(workLogical.width * 0.72),
        y: Math.max(40, workLogical.height - 10),
      }
    : {
        x: workLogical.width / 2,
        y: workLogical.height / 2,
      };
  const engine = createLifeEngine({
    bounds: workLogical,
    position: startPos,
    groundMode: startGrounded,
    toyInteraction: renderer.toyInteraction,
  });
  renderer.resize(logicalSize(workArea).width, logicalSize(workArea).height);
  desktopToys.resize(logicalSize(workArea).width, logicalSize(workArea).height);
  humanProps.resize(logicalSize(workArea).width, logicalSize(workArea).height);
  dlog(`resized to ${JSON.stringify(logicalSize(workArea))}`);

  /**
   * Teach the engine how much room the cat's BODY needs at each screen edge.
   *
   * The engine steers a point, and that point is the cat's FEET - so one scalar margin cannot be
   * right for all four edges. At the left edge the body sticks out sideways by half its width; at
   * the TOP the whole body sticks out upwards, because it is drawn above its own feet. A uniform
   * 24px margin therefore parks the cat against the top of the screen with all but its paws off
   * the display, which is what was reported ("太靠上边缘了").
   *
   * Two boxes come out of the same measurement, because how far the cat MAY go and how far it
   * CHOOSES to go are different questions:
   *
   *   limit  Half the body may leave the screen at any edge. Only extreme things get here - a
   *          performance charging the camera, the user dragging it, a toy that rolled into a
   *          corner - and being able to half-leave the frame is what sells those
   *          ("有时候有些操作我们需要更极致").
   *   roam   Where it puts itself when nothing is happening: whole cat on screen top and bottom,
   *          the approved 24px at the sides. This is the half that has to stay conservative,
   *          because a pet you cannot see is not a pet ("自由运动的时候，要一直能看到猫咪").
   *
   * Sideways and vertically stay deliberately different in the roam box. Letting the flank run
   * off the side costs nothing and is the look that was asked to be kept ("左右两侧只盖住一半
   * 身体我觉得是对的"). Applying that same share to the top would cost the head - the cat is
   * nearly 3x taller than wide, so it is 43px of flank but 124px of skull - and the face is the
   * entire point ("表情互动是核心").
   */
  function syncMargins() {
    const extent = renderer.screenExtent?.();
    if (!extent) return;
    const { above, below, halfWidth } = extent;
    const height = above + below;
    if (!(height > 0) || !(halfWidth > 0)) return;

    const wl = logicalSize(workArea);
    // Keep the entire companion inside the work area.
    // For the desktop cat, anchor its actual 3D paws right onto the bottom desktop floor
    // (above the Dock/taskbar) instead of adding the transparent bottom canvas padding (`below`),
    // which used to leave the cat hovering ~65px above the floor!
    const isHumanNow = renderer.activeStyle === 'human' || renderer.requestedStyle === 'human';
    const sideMargin = isHumanNow ? Math.max(EDGE_MARGIN, Math.round(halfWidth * 0.7)) : Math.max(EDGE_MARGIN, Math.round(halfWidth * 0.55));
    const catFloorMargin = Math.max(6, Math.min(18, Math.round(height * 0.035)));
    const bottomMargin = isHumanNow
      ? Math.min(below + 12, Math.max(below, wl.height - above - 40))
      : catFloorMargin;

    engine.setMargins({
      left: 0,
      right: 0,
      top: above - height * 0.5,
      bottom: isHumanNow ? below - height * 0.5 : Math.min(catFloorMargin, below - height * 0.5),
      roam: {
        left: sideMargin,
        right: sideMargin,
        top: above,
        bottom: bottomMargin,
      },
    });
  }

  const isWindows = navigator.userAgent.includes('Windows');
  function syncFormLocomotionPolicy() {
    const isHumanNow = renderer.activeStyle === 'human' || renderer.requestedStyle === 'human';
    engine.setGroundMode(!isHumanNow);
    if (isHumanNow) {
      // Full-screen roaming with balanced unobtrusive sides so companions do not crowd the bottom Dock/taskbar.
      engine.setEdgePreference(
        isWindows
          ? { right: 1.35, left: 1.45, bottom: 0.45, top: 0.75, worstCorner: { x: 1, y: 0 } }
          : { right: 1.5, left: 1.2, bottom: 0.55, top: 0.65, worstCorner: { x: 0, y: 0 } },
      );
    } else {
      engine.setEdgePreference(
        isWindows
          ? { right: 0.2, left: 0.2, bottom: 4.0, top: 0.0, worstCorner: { x: 1, y: 0 } }
          : { right: 0.2, left: 0.2, bottom: 4.0, top: 0.0, worstCorner: { x: 0, y: 0 } },
      );
    }
  }
  syncMargins();

  function applyBehaviorPresetIdleRange(preset?: string) {
    if (preset === 'quiet') engine.setIdleRange(12000, 26000);
    else if (preset === 'lively') engine.setIdleRange(4500, 10000);
    else engine.setIdleRange(7500, 17000);
  }
  applyBehaviorPresetIdleRange('balanced');
  syncFormLocomotionPolicy();

  // Pull the Rust-side current state once at startup instead of relying only on
  // broadcast events: persisted settings are restored (and the tray's checkmarks
  // set) during Rust setup, before this webview exists, so those events are lost.
  // get_status is the authoritative read - it keeps size/mode in sync with what
  // the tray shows even when the app just restored last session's choices.
  // Identity/agent selection ("首页"/"Agent 接入" in the management window): purely
  // descriptive for now (not yet read by rendering or behavior), surfaced here only so
  // the perception snapshot below can expose them to an external AI driver.
  let catName = '灵犀';
  let activeAgent = 'none';
  // The user's own chosen camera angle. Performances borrow the camera and must put it back,
  // so the value they restore to has to be tracked here rather than read back off the renderer.
  let userCamera = 'game';
  let currentSkinId = 'lingxi-tabby';
  let currentAccessoryId: AccessoryId = DEFAULT_ACCESSORY_ID;
  let currentVoiceSettings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
  let companionStats = loadCompanionStats();
  saveCompanionStats(companionStats);
  let lastTreatLine: string | null = null;
  let lastCuteLine: string | null = null;
  let inputAvoidanceEnabled = true;
  let autoEffectsEnabled = false;
  let syncAutoEffects: ((enabled: boolean) => void) | null = null;

  function bumpCompanionStats(delta: { treats?: number; pets?: number; minutes?: number }) {
    companionStats = rolloverCompanionStats(companionStats);
    if (delta.treats) {
      companionStats.todayTreats += delta.treats;
      companionStats.totalTreats += delta.treats;
    }
    if (delta.pets) {
      companionStats.todayPets += delta.pets;
      companionStats.totalPets += delta.pets;
    }
    if (delta.minutes) {
      companionStats.todayMinutes += delta.minutes;
    }
    saveCompanionStats(companionStats);
    void emit('companion-stats', companionStats);
  }

  function applyStatus(status: HostStatus): void {
    currentScale = status.scale;
    renderer.setScale(status.scale);
    currentSkinId = status.skin;
    renderer.setSkin?.(status.skin);
    if (status.accessory) {
      currentAccessoryId = normalizeAccessoryId(status.accessory);
      renderer.setAccessory?.(currentAccessoryId);
    }
    if (status.kittenModel) {
      currentKittenModel = normalizeKittenModel(status.kittenModel);
      renderer.setKittenModel?.(currentKittenModel);
      voice.setCatModel?.(currentKittenModel);
    }
    if (status.kittenCoat) {
      currentKittenCoat = normalizeKittenCoat(status.kittenCoat);
      renderer.setKittenCoat?.(currentKittenCoat);
    }
    if (status.humanLooks) {
      allHumanLooks = { ...status.humanLooks };
    }
    if (status.humanModel) {
      currentHumanModel = normalizeHumanModel(status.humanModel);
      currentHumanLooks = {
        ...loadSavedHumanLooks(currentHumanModel),
        ...(allHumanLooks[currentHumanModel] ?? {}),
      };
      renderer.setHumanModel?.(currentHumanModel);
      renderer.setHumanLooks?.(currentHumanLooks);
    }
    if (status.form === 'human' || status.form === 'cat') {
      currentForm = import.meta.env.LINGXI_PRIVATE_MODELS ? status.form : 'cat';
    }
    userCamera = status.camera;
    renderer.setCameraPreset?.(status.camera);
    applyRenderStyle(status.renderStyle, currentForm);
    if (typeof status.scene === 'string' && status.scene) {
      try { localStorage.setItem(sceneKey, status.scene); } catch { /* ignore */ }
    }
    syncBubbleTheme();
    inputAvoidanceEnabled = status.inputAvoidance !== false;
    autoEffectsEnabled = status.autoEffects?.enabled === true;
    syncAutoEffects?.(autoEffectsEnabled);
    if (status.voice) {
      currentVoiceSettings = { ...status.voice };
      voice.set(status.voice);
    }
    // Both the skin (proportions) and the camera (foreshortening) change how tall the cat draws.
    syncMargins();
    // In fluffy Live2D mode, let the user move their cursor right onto the kitten to pet it anytime
    // instead of making the kitten flee from your hand!
    engine.setAvoidRadius(stationary(renderer.requestedStyle) ? 0 : status.avoidRadius);
    applyBehaviorPresetIdleRange(status.behaviorPreset);
    // Reconciled here rather than only on the broadcast, for the same reason as everything
    // else in this function: an event can be dropped while the webview is suspended, and the
    // Rust side is the one that persists the truth.
    if (status.personalityTraits) engine.setPersonality(status.personalityTraits);
    renderer.setBehaviorProfile?.({
      preset: status.behaviorPreset,
      personality: status.personalityTraits,
    });
    // catName/activeAgent ride the same argument: they also arrive as one-shot events
    // (set-cat-identity / set-active-agent), a dropped event left the perception snapshot
    // attributing the cat's state to a stale name for a whole reconcile period.
    catName = status.catName;
    activeAgent = status.activeAgent;
  }

  try {
    const status = initialStatus ?? await invoke<HostStatus>('get_status');
    applyStatus(status);
    catName = status.catName;
    activeAgent = status.activeAgent;
    dlog(`initial status applied: ${JSON.stringify(status)}`);
  } catch (error) {
    dlog(`get_status failed at startup (defaults stay in effect): ${String(error)}`);
  }

  void listen<{ name: string; personality: string }>('set-cat-identity', (event) => {
    catName = event.payload.name;
  });
  void listen<string>('set-active-agent', (event) => {
    activeAgent = event.payload;
  });
  // "性格行为" behavior preset (安静/均衡/活泼) - see life-engine's setAvoidRadius doc
  // comment and src-tauri's avoid_radius_for_preset for why this is the one trait-adjacent
  // control that changes live behavior instead of only persisting a label.
  void listen<{ preset: string; avoidRadius: number }>('set-behavior-preset', (event) => {
    engine.setAvoidRadius(event.payload.avoidRadius);
    applyBehaviorPresetIdleRange(event.payload.preset);
    renderer.setBehaviorProfile?.({ preset: event.payload.preset });
  });
  // The five trait sliders. These used to be persisted and broadcast and nothing more - the
  // management window said so in as many words ("行为引擎本身还没有消费它们"). The engine now
  // reads them: they move how long the cat rests, how fast it walks, how hard it chases a toy,
  // and how sleepy it has to be before it lies down.
  void listen<Partial<Personality>>('set-personality-traits', (event) => {
    engine.setPersonality(event.payload);
    renderer.setBehaviorProfile?.({ personality: event.payload });
  });

  function logicalSize(area: WorkArea) {
    return { width: area.width / area.scaleFactor, height: area.height / area.scaleFactor };
  }

  function toLogicalCursor(physicalScreenX: number, physicalScreenY: number) {
    return {
      x: (physicalScreenX - workArea.x) / workArea.scaleFactor,
      y: (physicalScreenY - workArea.y) / workArea.scaleFactor,
    };
  }

  host.onWorkAreaChange((next) => {
    workArea = next;
    engine.setBounds(logicalSize(next));
    renderer.resize(logicalSize(next).width, logicalSize(next).height);
    desktopToys.resize(logicalSize(next).width, logicalSize(next).height);
    humanProps.resize(logicalSize(next).width, logicalSize(next).height);
    syncMargins();
  });

  let cursor: { x: number; y: number } | null = null;
  let focusedInput: FocusedInput | null = null;
  let focusedInputSeenAt = -Infinity;
  host.onFocusedInputChange?.(input => {
    focusedInput = input;
    focusedInputSeenAt = performance.now();
  });
  let isCaptured = false; // mirrors the host's click-through state, to avoid redundant IPC calls
  let isMouseDown = false;
  let dragStartedAt = 0;
  let dragStartPoint: { x: number; y: number } | null = null;
  let dragActive = false;
  let dragMoved = false;
  let fabricPullAnchor: { x: number; y: number } | null = null;
  let fabricPullCurrent: { x: number; y: number } | null = null;
  let catOrbitAnchor: { x: number; y: number } | null = null;
  let catOrbitActive = false;
  const catZoneEscalator = new InteractionEscalator(6500);
  let lastButterflyFollowAt = 0;
  let lastHumanPetBubbleAt = -Infinity;
  let lastTapBubbleAt = -Infinity;
  const DRAG_THRESHOLD_PX = 6;
  // Yarn-ball wind-up state. Separate from the cat-drag state above: they are different
  // gestures on different objects that happen to share a mouse button.
  let isChargingToy = false;
  let overToy = false;
  let lastAimSample: { x: number; y: number } | null = null;
  let aim: { x: number; y: number } | null = null;
  // Pointer affection state. `strokeDistance` is pointer TRAVEL over the cat, not time spent
  // there - a hand moving back and forth is a stroke, a parked mouse is not.
  // The most recent snapshot the frame loop produced, for the reporting interval to read.
  let lastEngineSnapshot: ReturnType<typeof engine.tick> | null = null;
  /** Previous frame's sleep flag, so waking can be detected as a transition rather than a state. */
  let wasAsleep = false;
  let hoverSince = 0;
  let strokeDistance = 0;
  let lastHoverSample: { x: number; y: number } | null = null;
  let pointerReactionUntil = 0;
  // A hand moving over the realistic cat's coat without pet mode: it leans into the hand until this time (see below)
  let hoverStrokeUntil = 0;
  let lastPurrAt = -Infinity;
  let lastAffectionLine: string | null = null;
  let toyReactionUntil = 0;
  const petting = createPettingSession();
  let lastPettingPointerAt = -Infinity;
  let bellyDurationMs = 0;
  let lastPettingRegion: string | null = null;

  // Generous slack around the work area, not a hard clip - covers edge rounding/DPI jitter
  // without accepting a genuinely bogus reading (a second monitor's coordinates, computed
  // wrong today since spawn_cursor_poller's y-flip only accounts for the primary screen -
  // known limitation, see docs/16). Feeding such a value straight to the engine as a real
  // cursor position used to make 'play' mode chase it and 'auto' mode react to it; treating
  // it as "unknown" (null) instead means both modes just fall back to their no-cursor
  // behavior, same as if the cursor had never been reported at all.
  const CURSOR_OUT_OF_BOUNDS_SLACK_PX = 200;

  /** How close the pointer has to get to the yarn ball to pick it up. Generous on purpose -
   *  the ball is small on screen and this is a game, not a precision test. */
  const TOY_GRAB_RADIUS_PX = 46;

  let cursorNearPet = false;
  host.onGlobalCursorMove((point) => {
    const next = toLogicalCursor(point.x, point.y);
    const size = logicalSize(workArea);
    const withinBounds =
      next.x >= -CURSOR_OUT_OF_BOUNDS_SLACK_PX &&
      next.x <= size.width + CURSOR_OUT_OF_BOUNDS_SLACK_PX &&
      next.y >= -CURSOR_OUT_OF_BOUNDS_SLACK_PX &&
      next.y <= size.height + CURSOR_OUT_OF_BOUNDS_SLACK_PX;
    // A delivered DOM event is newer than the asynchronous native cursor relay.
    if (!(petting.pressed && performance.now() - lastPettingPointerAt < 180)) {
      cursor = withinBounds ? next : null;
    }
    // Wake from 10Hz idle cursor polling the instant pointer approaches or leaves the companion's aura
    // (preserves battery while cursor is far away working, eliminates 100ms click/hover lag up close!)
    if (cursor && lastEngineSnapshot) {
      const p = renderer.visualPosition?.() ?? lastEngineSnapshot.position;
      const near = Math.hypot(cursor.x - p.x, cursor.y - p.y) < 240;
      if (near !== cursorNearPet) {
        cursorNearPet = near;
        if (near) markInteresting();
      }
    } else {
      cursorNearPet = false;
    }
  });

  void listen<boolean>('accessibility-permission', (event) => {
    if (!event.payload) {
      console.warn(
        '[lingxi-desktop] Accessibility permission not granted. Cursor tracking and dragging ' +
          'both work without it now (NSEvent.mouseLocation needs no entitlement) - this only ' +
          'affects a future global click/keystroke listener that does not exist yet.',
      );
    }
  });

  /** Set once createPerformanceRunner has run; read optionally before that. See publishCapabilities. */
  let performanceRunner: { list: () => unknown[] } | null = null;

  // 自定义资源: the user's own actions / expressions / themes, if they have written any. Loaded
  // before the first status apply, so a custom theme is already available when the persisted
  // theme id is restored. Errors are pushed to Rust so the management window can show them -
  // silently ignoring a file someone hand-edited is the worst possible behaviour here.
  /** Tell Rust what this renderer can do. Safe to call before `performances` exists. */
  function publishCapabilities() {
    void invoke('report_capabilities', {
      capabilities: {
        ...(renderer.describeCapabilities?.() ?? {}),
        performances: performanceRunner?.list() ?? [],
        toys: TOY_CATALOGUE,
      },
    }).catch((error) => dlog(`report_capabilities failed: ${String(error)}`));
  }

  async function loadCustomAssets() {
    try {
      const payload = await invoke<Record<string, unknown>>('get_custom_assets');
      const errors = renderer.applyCustomAssets?.(payload) ?? [];
      syncMargins();
      // The bubble lives in the fx layer, which is the host's, so the renderer hands the style
      // back rather than applying it. Human form layers per-character Liquid Glass underneath.
      syncBubbleTheme();
      await invoke('report_asset_errors', { errors }).catch(() => {});
      // Re-publish the capability lists: a reload can add actions, expressions and themes, and
      // GET /capabilities is what an agent validates its ids against. Without this the bridge
      // would keep rejecting a clip the user had just successfully installed.
      // Republished through the same helper the startup path uses. It used to inline
      // `performances.list()` here, and `performances` is declared 50 lines further down - so on
      // the FIRST call, which happens during startup, this threw a temporal-dead-zone
      // ReferenceError that loadCustomAssets' own catch swallowed. The visible symptom was that
      // none of the user's custom assets loaded at all, reported only as one line in a log.
      publishCapabilities();
      if (errors.length) dlog(`custom assets had problems: ${errors.join(' | ')}`);
      else if (payload?.available) dlog('custom assets loaded');
    } catch (error) {
      dlog(`get_custom_assets failed (built-in assets stay in effect): ${String(error)}`);
    }
  }
  await loadCustomAssets();
  // The applyStatus above ran while SKINS was still builtin-only (custom themes load here),
  // so a persisted custom skin silently no-op'd and the cat first painted in the default
  // theme until the periodic reconcile happened to re-apply status. Re-apply now that the
  // merge is done - a no-op when the id is unchanged, a mount when it is not.
  renderer.setSkin?.(currentSkinId);
  syncMargins();
  // Performances may speak later; direct speech carries the source in its own event.
  type SpeechSource = {
    agent: string; name: string; label?: string | null;
    badge: string; logo: string | null; color: string;
  };
  function bubbleSource(source: SpeechSource): BubbleAttribution {
    const { agent, name, label, badge, logo, color } = source;
    const look = agentLook({ id: agent, name, badge, logo, color });
    return {
      name: label || look.name,
      title: label ? `${look.name} · ${label}` : look.name,
      badge: look.badge,
      logo: null,
      markUrl: look.src ?? undefined,
      color: look.chip,
    };
  }
  void listen<SpeechSource>('agent-stage', (event) => {
    fx.setBubbleAttribution(bubbleSource(event.payload));
  });

  void listen('reload-custom-assets', () => {
    void loadCustomAssets().then(() => {
      renderer.setSkin?.(currentSkinId);
      // Tells the management window to rebuild its theme cards. Without it a user who adds a
      // theme and reloads is told it worked and still has nothing to click.
      void emit('custom-assets-reloaded', {});
    });
  });

  // 外观: theme ("主题"/皮肤) and viewing angle ("视角"). Both are live - the renderer
  // rebuilds/eases rather than requiring a restart - and both are persisted on the Rust side,
  function lockForAppearanceSwitch(durationMs: number, isModelLoad = false) {
    const now = performance.now();
    if (dragActive) {
      engine.endDrag(now);
      dragActive = false;
      isMouseDown = false;
    }
    engine.clearIntent();
    engine.hold(durationMs, now, true);
    switchLockUntil = Math.max(switchLockUntil, now + durationMs);
    if (isModelLoad) {
      modelLoadingLocked = true;
      modelLoadingLockDeadline = Math.max(modelLoadingLockDeadline, now + Math.max(durationMs, 18000));
    }
  }

  void listen<{ model: string; loading: boolean }>('kitten-model-loading', (event) => {
    const now = performance.now();
    if (event.payload.loading) {
      modelLoadingLocked = true;
      modelLoadingLockDeadline = now + 20000;
      engine.clearIntent();
      engine.hold(16000, now, true);
      switchLockUntil = Math.max(switchLockUntil, now + 16000);
    } else {
      modelLoadingLocked = false;
      modelLoadingLockDeadline = 0;
      // Keep a calm 1.2s showcase pause right after the new model appears so it doesn't bolt away!
      switchLockUntil = now + 1200;
      engine.hold(1200, now, true);
    }
  });

  // so these listeners also cover the startup restore broadcast.
  void listen<string>('set-skin', (event) => {
    currentSkinId = event.payload;
    lockForAppearanceSwitch(2400, false);
    renderer.setSkin?.(event.payload);
    syncMargins();
  });
  void listen<string>('set-kitten-model', (event) => {
    const next = normalizeKittenModel(event.payload);
    if (next !== currentKittenModel && renderer.activeStyle === 'kitten') {
      lockForAppearanceSwitch(16000, true);
    }
    currentKittenModel = next;
    renderer.setKittenModel?.(currentKittenModel);
    voice.setCatModel?.(currentKittenModel);
    syncMargins();
  });
  void listen<string>('set-kitten-coat', (event) => {
    const next = normalizeKittenCoat(event.payload);
    if (next !== currentKittenCoat) lockForAppearanceSwitch(2600, false);
    currentKittenCoat = next;
    renderer.setKittenCoat?.(currentKittenCoat);
  });
  void listen<string>('set-accessory', (event) => {
    currentAccessoryId = normalizeAccessoryId(event.payload);
    lockForAppearanceSwitch(2000, false);
    renderer.setAccessory?.(currentAccessoryId);
    syncMargins();
  });
  void listen<boolean>('input-avoidance-enabled', event => { inputAvoidanceEnabled = event.payload; });
  void listen<string>('set-form', (event) => {
    const nextForm: 'cat' | 'human' = import.meta.env.LINGXI_PRIVATE_MODELS && event.payload === 'human' ? 'human' : 'cat';
    const expectedStyle = parseRenderStyle(undefined, nextForm);
    const formChanged = nextForm !== currentForm;
    const styleMismatch = expectedStyle !== renderer.activeStyle || expectedStyle !== renderer.requestedStyle;
    currentForm = nextForm;
    syncBubbleTheme();
    if (formChanged || styleMismatch) {
      lockForAppearanceSwitch(nextForm === 'cat' ? 16000 : 1800, nextForm === 'cat');
      applyRenderStyle(undefined, nextForm);
    } else {
      publishCapabilities();
    }
  });
  void listen<string>('set-human-model', (event) => {
    const next = normalizeHumanModel(event.payload);
    currentHumanModel = next;
    currentHumanLooks = {
      ...loadSavedHumanLooks(next),
      ...(allHumanLooks[next] ?? {}),
    };
    renderer.setHumanModel?.(next);
    renderer.setHumanLooks?.(currentHumanLooks);
    syncBubbleTheme();
    if (currentForm === 'human') {
      // Revisiting a cached companion swaps almost instantly; a long movement lock reads as lag.
      lockForAppearanceSwitch(600, false);
      renderer.playAction?.('wave');
      syncMargins();
      publishCapabilities();
    }
  });
  function changeHumanLook(patch:Record<string,string>) {
    currentHumanLooks = {...currentHumanLooks,...patch};
    allHumanLooks[currentHumanModel] = {...currentHumanLooks};
    renderer.setHumanLooks?.(currentHumanLooks);
    void invoke('set_human_looks',{model:currentHumanModel,looks:currentHumanLooks}).catch(()=>{});
  }
  void listen<{ model: string; looks: Record<string, string> }>('set-human-looks', (event) => {
    const targetModel = normalizeHumanModel(event.payload?.model);
    allHumanLooks[targetModel] = { ...(event.payload?.looks ?? {}) };
    if (targetModel === currentHumanModel) {
      currentHumanLooks = { ...(event.payload?.looks ?? {}) };
      renderer.setHumanLooks?.(currentHumanLooks);
    }
  });
  void listen<string>('set-render-style', (event) => {
    const targetStyle = parseRenderStyle(event.payload, currentForm);
    if (targetStyle !== renderer.activeStyle) {
      lockForAppearanceSwitch(targetStyle === 'kitten' ? 16000 : 2500, targetStyle === 'kitten');
    }
    applyRenderStyle(event.payload, currentForm);
  });
  void listen<VoiceSettings>('set-voice', (event) => {
    currentVoiceSettings = { ...event.payload };
    voice.set(event.payload);
  });
  void listen<string>('set-camera', (event) => {
    userCamera = event.payload;
    renderer.setCameraPreset?.(event.payload);
    syncMargins();
  });

  // 调试台 / agent control surface. The companion window is the only process that owns a
  // renderer, so every "do X right now" request - whether it came from the debug console's
  // buttons or from an agent's HTTP POST - arrives here as an event and is applied the same
  // way. See src-tauri's spawn_perception_server for the HTTP half.
  function pinEngineForAction(now: number, forceIncludeToy = false) {
    const playing = renderer.playingAction ?? null;
    if (!playing) return;
    // Refresh while playing. A click or drag can interrupt a long performance
    // without leaving a hold for the unused remainder of the choreography.
    if(renderer.activeStyle==='human' && (playing.id==='entrance'||playing.id.startsWith('dance-')||playing.id.startsWith('ult-'))){
      if(engine.state!=='dragged')engine.hold(220,now,true);
      return;
    }
    if (!playing.legFree || GROUNDED_PIN_ACTIONS.has(playing.id)) {
      const isPinPose = LYING_ACTIONS.has(playing.id) || GROUNDED_PIN_ACTIONS.has(playing.id);
      const isExplicit = forceIncludeToy || playing.priority === 'command' || playing.priority === 'reaction' || isPinPose;
      // Add +420ms settle/blend cushion so the cat finishes standing back up before locomotion can ever resume!
      engine.hold(Math.max(playing.remainingMs + 420, 480), now, isExplicit);
    }
  }

  function performAbstractAction(actionId: AbstractActionId, sayLine = true) {
    const resp = resolveCompanionAction(
      currentForm,
      actionId,
      currentForm === 'human' ? currentHumanModel : currentKittenModel,
    );
    const resolvedClip = currentForm === 'cat' ? resolveActionAlias(resp.clip) : resp.clip;
    if (LYING_ACTIONS.has(resolvedClip) || GROUNDED_PIN_ACTIONS.has(resolvedClip)) {
      engine.clearIntent();
    }
    const ok = renderer.playAction?.(resolvedClip) ?? false;
    if (ok) pinEngineForAction(performance.now(), true);
    renderer.playExpression?.(resp.expression, resp.expressionMs);
    if (resp.fx === 'hearts') {
      const head = renderer.headScreenPoint?.();
      if (head) fx.hearts(head.x, head.y, 4);
    }
    if (currentForm === 'cat') {
      if (resp.sound === 'meow') voice.meow();
      else if (resp.sound === 'purr') lastPurrAt = performance.now();
    }
    if (sayLine && resp.line) {
      fx.say(resp.line, currentForm === 'human' ? undefined : 3000, null);
    }
    return ok;
  }

  void listen<{ id: string }>('play-action', (event) => {
    markInteresting();
    const rawId = event.payload.id;
    if (isAbstractAction(rawId)) {
      performAbstractAction(rawId, true);
      return;
    }
    const resolved = currentForm === 'cat' ? resolveActionAlias(rawId) : rawId;
    if (LYING_ACTIONS.has(resolved) || GROUNDED_PIN_ACTIONS.has(resolved)) {
      engine.clearIntent();
    }
    const ok = renderer.playAction?.(resolved) ?? false;
    if (ok) pinEngineForAction(performance.now(), true);
    else dlog(`play-action: unknown clip ${rawId}`);
  });
  void listen<{ name: string; holdMs?: number }>('play-expression', (event) => {
    markInteresting();
    const ok = renderer.playExpression?.(event.payload.name, event.payload.holdMs) ?? false;
    if (!ok) dlog(`play-expression: unknown expression ${event.payload.name}`);
  });

  // Agent activity (a task event from any integration) is household news: while work keeps
  // happening, a sleeping cat gets up - and a settled one stays up - instead of napping
  // through the user's working day. Every event pulses, terminal states included: a
  // completion is news too, and the engine's rolling window is what turns the last event into
  // a gentle wind-down rather than an abrupt switch-off. This is deliberately NOT gated on
  // whether the event earned a spoken reaction - silent progress still means someone is
  // working; waking is not narrating (see src-tauri's react_to_task_event).
  // Not markInteresting(): a busy agent sends a task event every few seconds for as long as it
  // works, which held the renderer at full rate all day for a cat sitting still. If the pulse gets
  // the cat moving, the frame loop goes back to full rate the moment it does (see step), and any
  // visible reaction arrives as its own play-*/say event, which does count.
  void listen<{ busy: boolean }>('agent-activity', () => {
    engine.activityPulse(performance.now());
  });

  // 特效编排 + 玩具. Both are "do something right now" surfaces, driven identically from the
  // debug console, the tray, the management window and an agent's HTTP POST.
  // Assigned to the forward declaration above so publishCapabilities can reach it once it
  // exists, and read as optional before then rather than throwing.
  const performances = createPerformanceRunner({
    engine,
    renderer,
    fx,
    viewport: () => logicalSize(workArea),
    petPosition: () => renderer.visualPosition?.() ?? engine.position,
    restoreCamera: () => renderer.setCameraPreset?.(userCamera),
    log: (entry) => {
      void invoke('log_motion_diag', { line: JSON.stringify(entry) }).catch(() => {});
    },
    now: () => performance.now(),
    dub: { say: (text) => voice.speak(text), sound: (name, durationMs) => voice.sound(name, durationMs) },
  });

  const performanceGate = createPerformanceGate(performances, () => {
    petting.setEnabled(false);
    engine.setPetting(false);
    markInteresting();
  }, () => !petting.enabled && !engine.toy && engine.state !== 'dragged');
  syncAutoEffects = enabled => performanceGate.setEnabled(enabled);
  syncAutoEffects(autoEffectsEnabled);
  let surpriseAmbientTimer = 0;
  const triggerHumanSurpriseFx = (preferUlt = false) => {
    const isHumanNow = currentForm === 'human' || renderer.activeStyle === 'human';
    if (!isHumanNow || renderer.playingAction) return false;
    if (preferUlt || Math.random() < 0.45) {
      const ult = HUMAN_ULT_BY_MODEL[currentHumanModel] ?? 'ult-electro';
      if (renderer.playAction?.(ult)) {
        markInteresting();
        pinEngineForAction(performance.now(), true);
        const head = renderer.headScreenPoint?.();
        if (head) humanProps.burst(head.x, head.y + 40, 'sparkle');
        return true;
      }
    }
    // Brief 12s ambient desktop FX game surprise (butterfly / stargaze / breeze) with music!
    if (!humanProps.mode && Math.random() < 0.35) {
      const modes: Array<'butterfly' | 'stargaze' | 'breeze'> = ['butterfly', 'stargaze', 'breeze'];
      const chosen = modes[Math.floor(Math.random() * modes.length)];
      humanProps.setMode(chosen);
      fxMusic.playForGame(chosen);
      renderer.humanInteractive?.setPropEnvironment({
        breezeBoost: chosen === 'breeze' ? 1.45 : 0,
        forceRain: false,
        sfxEnabled: currentVoiceSettings.sfx,
      });
      markInteresting();
      window.clearTimeout(surpriseAmbientTimer);
      surpriseAmbientTimer = window.setTimeout(() => {
        if (humanProps.mode === chosen) {
          humanProps.setMode(null);
          renderer.humanInteractive?.setPropEnvironment({ breezeBoost: 0, forceRain: false });
        }
      }, 12_000);
      return true;
    }
    const pick = pickWeighted(HUMAN_MINI_SURPRISES);
    if (renderer.playAction?.(pick.action)) {
      markInteresting();
      pinEngineForAction(performance.now(), false);
      renderer.playExpression?.(pick.expression, 3200);
      const head = renderer.headScreenPoint?.();
      if (head) humanProps.burst(head.x, head.y, pick.fx);
      if (pick.lineCategory && !fx.speaking && Math.random() < 0.35) {
        fx.say(getHumanPersonaLine(currentHumanModel, pick.lineCategory), undefined, null);
      }
      return true;
    }
    return false;
  };
  const triggerCatSurpriseFx = (preferPerformance = false) => {
    const isHumanNow = currentForm === 'human' || renderer.activeStyle === 'human';
    if (isHumanNow || renderer.playingAction || performances.active) return false;
    if (preferPerformance) {
      const quickShows = ['kiss-rush', 'zoomies', 'angry-claw'] as const;
      const chosen = quickShows[Math.floor(Math.random() * quickShows.length)];
      if (performanceGate.play(chosen, true)) {
        markInteresting();
        return true;
      }
    }
    const pick = CAT_MINI_SURPRISES[Math.floor(Math.random() * CAT_MINI_SURPRISES.length)];
    if (renderer.playAction?.(pick.action)) {
      markInteresting();
      pinEngineForAction(performance.now(), false);
      renderer.playExpression?.(pick.expression, 2800);
      fxMusic.playForAction('cheer');
      const head = renderer.headScreenPoint?.();
      if (head) fx.hearts(head.x, head.y, pick.hearts);
      return true;
    }
    return false;
  };
  void listen<boolean>('auto-effects-enabled', event => {
    const wasOff = !autoEffectsEnabled;
    autoEffectsEnabled = event.payload;
    performanceGate.setEnabled(event.payload);
    if (wasOff && autoEffectsEnabled) {
      nextHumanUltAt = Date.now() + minutes([3, 6]);
      nextMiniSurpriseAt = Date.now() + minutes([1.5, 3]);
      nextMischiefAt = Date.now() + minutes([3, 6]);
      // Play an immediate gentle signature FX + music preview when user enables surprises while idle!
      if ((engine.state === 'idle' || engine.state === 'wander') && !engine.toy && !performances.active) {
        if (!triggerHumanSurpriseFx(true)) {
          triggerCatSurpriseFx(true);
        }
      }
    }
  });
  void listen<{ id: string; automatic?: boolean }>('perform', event => {
    performanceGate.play(event.payload.id, event.payload.automatic !== false);
  });
  void listen('perform-stop', () => performances.stop());

  // Periodic surprises & micro-action FX (both cat and human forms).
  // Heavy cat set pieces still go through claim_auto_effect (shared cooldown + log);
  // lightweight ambient micro-surprises add living charm every few minutes when autoEffects is on.
  const MISCHIEF = {
    firstMin: [2.5, 5],
    everyMin: [8, 16],
    weights: { 'little-toot': 4, zoomies: 2, 'kiss-rush': 2, 'angry-claw': 1, 'pee-at-you': 1, 'poop-at-you': 1 },
  } as const;
  const HUMAN_MINI_SURPRISES: ReadonlyArray<{
    action: string;
    expression: string;
    fx: 'heart' | 'sparkle' | 'snap';
    weight: number;
    lineCategory?: 'doubleClick' | 'petting' | 'propBreeze';
  }> = [
    { action: 'wink-tilt', expression: '温柔', fx: 'heart', weight: 3 },
    { action: 'wave', expression: '开心', fx: 'sparkle', weight: 3, lineCategory: 'doubleClick' },
    { action: 'spin', expression: '开心', fx: 'sparkle', weight: 2 },
    { action: 'cheer', expression: '开心', fx: 'heart', weight: 2 },
    { action: 'bow', expression: '温柔', fx: 'sparkle', weight: 2 },
    { action: 'dance-super-shy', expression: '开心', fx: 'sparkle', weight: 1 },
    { action: 'dance-idol', expression: '开心', fx: 'heart', weight: 1 },
  ];
  const CAT_MINI_SURPRISES: ReadonlyArray<{ action: string; expression: string; hearts: number }> = [
    { action: 'stretch-front', expression: '满足', hearts: 3 },
    { action: 'play-bow', expression: '开心', hearts: 4 },
    { action: 'curious-tilt', expression: '好奇', hearts: 2 },
    { action: 'rear-up', expression: '期待', hearts: 3 },
    { action: 'wash-face', expression: '温柔', hearts: 2 },
    { action: 'head-bump', expression: '撒娇', hearts: 4 },
  ];
  const HUMAN_ULT_BY_MODEL: Record<string, string> = {
    keqing: 'ult-electro',
    raiden: 'ult-electro',
    huangquan: 'ult-eclipse',
    jinliu: 'ult-eclipse',
    furina: 'ult-hydro',
    yaemiko: 'ult-sakura',
  };
  const minutes = ([lo, hi]: readonly [number, number]) => (lo + Math.random() * (hi - lo)) * 60_000;
  const pickWeighted = <T extends { weight: number }>(items: readonly T[]): T => {
    let roll = Math.random() * items.reduce((sum, item) => sum + item.weight, 0);
    for (const item of items) if ((roll -= item.weight) < 0) return item;
    return items[0];
  };
  const pickMischief = () => {
    const entries = Object.entries(MISCHIEF.weights);
    let roll = Math.random() * entries.reduce((sum, [, w]) => sum + w, 0);
    for (const [id, w] of entries) if ((roll -= w) < 0) return id;
    return entries[0][0];
  };
  let nextMischiefAt = Date.now() + minutes(MISCHIEF.firstMin);
  let nextMiniSurpriseAt = Date.now() + minutes([1.5, 3]);
  let nextHumanUltAt = Date.now() + minutes([3.5, 6.5]);
  setInterval(() => {
    if (!autoEffectsEnabled || tier === 'dormant') return;
    if ((engine.state !== 'idle' && engine.state !== 'wander') || engine.toy || performances.active || petting.enabled || quickMenu.isOpen || fabricPullAnchor || catOrbitActive) return;
    if (lastEngineSnapshot?.inputAvoidance?.overlapping) return;
    const nowMs = Date.now();
    const isHumanNow = currentForm === 'human' || renderer.activeStyle === 'human';

    if (isHumanNow) {
      if (renderer.playingAction) return;
      if (nowMs >= nextHumanUltAt) {
        nextHumanUltAt = nowMs + minutes([6, 11]);
        nextMiniSurpriseAt = nowMs + minutes([2.5, 4.5]);
        triggerHumanSurpriseFx(true);
        return;
      }
      if (nowMs >= nextMiniSurpriseAt) {
        nextMiniSurpriseAt = nowMs + minutes([2, 4]);
        triggerHumanSurpriseFx(false);
      }
      return;
    }

    if (nowMs >= nextMischiefAt) {
      nextMischiefAt = nowMs + minutes(MISCHIEF.everyMin);
      nextMiniSurpriseAt = Math.max(nextMiniSurpriseAt, nowMs + minutes([3, 5]));
      const id = pickMischief();
      void invoke<boolean>('claim_auto_effect', { id }).then((ok) => { if (ok) performanceGate.play(id, true); }).catch(() => {});
      return;
    }
    if (nowMs >= nextMiniSurpriseAt && !renderer.playingAction) {
      nextMiniSurpriseAt = nowMs + minutes([2.5, 5]);
      triggerCatSurpriseFx(false);
    }
  }, 20_000);

  void listen<{ kind: string }>('set-toy', (event) => {
    markInteresting();
    if (event.payload.kind === 'pet' || event.payload.kind === 'petting') {
      performances.stop();
      engine.clearIntent();
      engine.setToy('pet');
      engine.setPetting(true);
      petting.setEnabled(true);
      lastPettingRegion = null;
      fx.say(PETTING_HINT, 2600);
      return;
    }
    // Validated here rather than trusted: this event can originate from an agent's HTTP POST,
    // and the engine treats an unknown kind as a no-op, which would look like a silent failure.
    const kind = event.payload.kind as (typeof TOY_KINDS)[number];
    if (!TOY_KINDS.includes(kind)) {
      dlog(`set-toy: unknown toy ${event.payload.kind}`);
      return;
    }
    if (stationary(renderer.requestedStyle)) {
      engine.clearToy();
      void emit('play-mode', { kind: null });
      fx.say('毛绒奶猫专注安静陪伴，想玩玩具可以切回 3D 猫咪哦～', 2600, null);
      return;
    }
    petting.setEnabled(false);
    engine.setPetting(false);
    engine.setToy(kind);
    if (kind === 'feather') { voice.sound('bell', 820); voice.sound('feather'); }
    else if (kind === 'yarn') voice.sound('yarn_bat');
    else if (kind === 'laser') voice.sound('laser_click');
  });
  void listen('clear-toy', () => {
    petting.setEnabled(false);
    engine.setPetting(false);
    engine.clearToy();
    if (humanProps.mode) {
      humanProps.setMode(null);
      renderer.humanInteractive?.setPropEnvironment({
        breezeBoost: 0,
        forceRain: false,
        sfxEnabled: currentVoiceSettings.sfx,
      });
    }
  });
  void listen<{ kind: string }>('set-human-game', (event) => {
    markInteresting();
    const kind = event.payload.kind;
    if (kind === 'none' || !kind) {
      fxMusic.stop();
      humanProps.setMode(null);
      renderer.humanInteractive?.setPropEnvironment({
        breezeBoost: 0,
        forceRain: false,
        sfxEnabled: currentVoiceSettings.sfx,
      });
      engine.clearIntent();
      return;
    }
    if (kind === 'butterfly' || kind === 'stargaze' || kind === 'breeze' || kind === 'rain' || kind === 'touch') {
      if (petting.enabled) petting.setEnabled(false);
      humanProps.setMode(kind);
      renderer.humanInteractive?.setPropEnvironment({
        breezeBoost: kind === 'breeze' ? 1.45 : 0,
        forceRain: kind === 'rain',
        sfxEnabled: currentVoiceSettings.sfx,
      });
      if (kind === 'butterfly') {
        fxMusic.playForGame('butterfly');
        renderer.playAction?.('wink-tilt');
        fx.say(getHumanPersonaLine(currentHumanModel, 'propButterfly'), undefined, null);
      } else if (kind === 'stargaze') {
        fxMusic.playForGame('stargaze');
        renderer.playAction?.('cheer');
        fx.say('流星落下来啦，一起把星愿接住吧！', undefined, null);
      } else if (kind === 'breeze') {
        fxMusic.playForGame('breeze');
        renderer.playExpression?.('温柔', 3000);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propBreeze'), undefined, null);
      } else if (kind === 'rain') {
        fxMusic.playForGame('rain');
        renderer.playExpression?.('温柔', 3200);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propRain'), undefined, null);
      } else if (kind === 'touch') {
        engine.hold(5000, performance.now(), false);
        renderer.playExpression?.('害羞', 3000);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propTouch'), undefined, null);
      }
    }
  });
  void listen<string>('scene-changed', (event) => {
    try { localStorage.setItem(sceneKey, event.payload); } catch { /* ignore */ }
    syncBubbleTheme();
  });
  void listen('request-play-mode', () => {
    void emit('play-mode', { kind: petting.enabled ? 'pet' : engine.toy?.kind ?? null });
  });
  void listen('petting-belly', () => {
    if (!petting.enabled) return;
    petting.release();
    if (renderer.playAction?.('belly-up')) bellyDurationMs = renderer.playingAction?.remainingMs ?? 0;
  });

  // 说话气泡: one line at a time, above the head, anchored every frame in frame() below.
  void listen<{ text: string; durationMs?: number; source?: SpeechSource }>('say', (event) => {
    markInteresting();
    // An empty text is the hush signal (the debug console's 收起 button, and anything else
    // that wants to withdraw a line); fx.say no-ops on empty, so it is routed explicitly.
    if (!event.payload.text.trim()) { fx.hush(); voice.stop(); }
    else fx.say(
      event.payload.text,
      event.payload.durationMs,
      event.payload.source ? bubbleSource(event.payload.source) : null,
    );
  });

  // Publish what this renderer can do, once, so GET /capabilities can answer an agent
  // without round-tripping through the webview - and so the debug console builds its grids
  // from the real clip library rather than a copy of it.
  performanceRunner = performances;
  publishCapabilities();

  void listen<number>('set-scale', (event) => {
    markInteresting();
    currentScale = event.payload;
    renderer.setScale(event.payload);
    syncMargins();
    engineRecorder.record({ type: 'scale_changed', at: performance.now(), scale: event.payload });
  });


  // Tray/management "重置位置" - a recovery action for "it wandered somewhere I can't
  // find it" (mostly relevant to 'auto' mode's avoidance behavior).
  void listen('reset-position', () => {
    engine.resetPosition();
  });

  // The one channel an external AI driver can use to nudge the pet - see
  // packages/perception-contract's AIIntent and LifeEngine.suggestMoveTo. Arrives via the
  // Rust-side local HTTP bridge's POST /intent (src-tauri/src/lib.rs). An intent's `mode` field
  // is accepted and ignored - there is only one mode now (see the life engine's
  // INTERACTION_MODES) - rather than rejected, so an agent written against the older build
  // still gets its movement suggestion honoured.
  void listen<AIIntent>('ai-intent', (event) => {
    dlog(`ai-intent received: ${JSON.stringify(event.payload)}`);
    const { targetPoint, holdMs } = event.payload;
    if (targetPoint) engine.suggestMoveTo(targetPoint, performance.now(), holdMs);
  });

  // --- Healing rituals: treat feeding ("喂小鱼干" / 人形贴心鼓励), cute moments, and desktop quick menu ---
  function feedTreat() {
    markInteresting();
    performances.stop();
    if (currentForm === 'human' || renderer.activeStyle === 'human') {
      renderer.playAction?.('cheer');
      renderer.playExpression?.('开心', 3200);
      const head = renderer.headScreenPoint?.();
      if (head) humanProps.burst(head.x, head.y, 'heart');
      fx.say(getHumanPersonaLine(currentHumanModel, 'doubleClick'), undefined, null);
      bumpCompanionStats({ treats: 1 });
      return;
    }
    renderer.playAction?.('hop-catch') || renderer.playAction?.('head-bump');
    renderer.playExpression?.('闪亮', 3200);
    const head = renderer.headScreenPoint?.();
    if (head) {
      fx.treats(head.x, head.y, 8);
      fx.hearts(head.x, head.y, 4);
    }
    voice.meow(Math.random() < 0.5 ? 'nya' : 'long_coax');
    voice.sound('sparkle');
    lastTreatLine = pickTreatLine(lastTreatLine);
    fx.say(lastTreatLine, 2800, null);
    bumpCompanionStats({ treats: 1 });
  }

  function doCuteMoment() {
    markInteresting();
    const moment = pickCuteMoment(lastCuteLine);
    lastCuteLine = moment.line;
    renderer.playAction?.(moment.clip);
    renderer.playExpression?.(moment.expression, 3000);
    const head = renderer.headScreenPoint?.();
    if (head) fx.hearts(head.x, head.y, 6);
    voice.meow();
    fx.say(moment.line, 2600, null);
    bumpCompanionStats({ pets: 1 });
  }

  function handleQuickAction(action: QuickAction) {
    markInteresting();
    if (action === 'kitten-coat') {
      const next = nextKittenCoat(currentKittenCoat);
      currentKittenCoat = next;
      lockForAppearanceSwitch(2600, false);
      renderer.setKittenCoat?.(next);
      void invoke('set_kitten_coat', { coat: next }).catch(() => {});
      const spec = KITTEN_COATS.find((item) => item.id === next);
      if (spec) fx.say(`换上「${spec.name}」花色啦～`, 2200, null);
      return;
    }
    if (action === 'kitten-model') {
      let next = nextKittenModel(currentKittenModel);
      if (next === 'e' && !hasModelE) next = nextKittenModel(next);
      currentKittenModel = next;
      lockForAppearanceSwitch(16000, true);
      renderer.setKittenModel?.(next);
      voice.setCatModel?.(next);
      void invoke('set_kitten_model', { model: next }).catch(() => {});
      const spec = KITTEN_MODELS.find((item) => item.id === next);
      if (spec) fx.say(`正在切换为「${spec.name}」…`, 2600, null);
      return;
    }
    if (action === 'feed') { feedTreat(); return; }
    if (action === 'cute') { doCuteMoment(); return; }
    if (action === 'open-home') { void invoke('open_management', { route: 'home' }).catch(() => {}); return; }
    if (action === 'pose-belly') {
      performances.stop();
      engine.clearIntent();
      renderer.playAction?.('belly-up');
      pinEngineForAction(performance.now(), true);
      renderer.playExpression?.('开心', 4200);
      const head = renderer.headScreenPoint?.();
      if (head) fx.hearts(head.x, head.y, 5);
      lastPurrAt = performance.now() + 1400;
      fx.say('给你摸软软的小肚皮～', 2600, null);
      bumpCompanionStats({ pets: 1 });
      return;
    }
    if (action === 'pose-sleep') {
      performances.stop();
      engine.clearIntent();
      renderer.playAction?.('curled-sleep');
      pinEngineForAction(performance.now(), true);
      renderer.playExpression?.('闭眼休息', 5000);
      lastPurrAt = performance.now() + 1800;
      return;
    }
    if (action === 'pose-groom') {
      performances.stop();
      engine.clearIntent();
      const clip = Math.random() < 0.5 ? 'lick-paw' : 'wash-face';
      renderer.playAction?.(clip);
      pinEngineForAction(performance.now(), true);
      renderer.playExpression?.('温柔', 3200);
      fx.say(clip === 'lick-paw' ? '舔舔粉色小肉垫，香香的～' : '洗洗小脸，要做最精致的奶猫～', 2600, null);
      return;
    }
    if (action === 'human-greet') {
      const spec = findHumanModel(currentHumanModel);
      renderer.playAction?.('wave');
      renderer.playExpression?.('开心', 3200);
      fx.say(spec.greeting, undefined, null);
      return;
    }
    if (action === 'human-wave') {
      renderer.playAction?.('wave');
      renderer.playExpression?.('开心', 2600);
      return;
    }
    if (action === 'human-cheer') {
      renderer.playAction?.('cheer');
      renderer.playExpression?.('开心', 2800);
      const head = renderer.headScreenPoint?.();
      if (head) humanProps.burst(head.x, head.y, 'heart');
      return;
    }
    if (action === 'human-bow') {
      renderer.playAction?.('bow');
      renderer.playExpression?.('温柔', 2800);
      return;
    }
    if (action === 'human-think') {
      renderer.playAction?.('think');
      renderer.playExpression?.('好奇', 2800);
      return;
    }
    if (action === 'human-dance' || action === 'human-entrance' || action === 'human-ultimate') {
      const dancePool = ['dance-super-shy', 'dance-whiplash', 'dance-idol', 'dance-charleston'];
      const defaultUltByChar: Record<string, string> = {
        keqing: 'ult-electro',
        raiden: 'ult-electro',
        huangquan: 'ult-eclipse',
        jinliu: 'ult-eclipse',
        furina: 'ult-hydro',
        yaemiko: 'ult-sakura',
      };
      const curPlaying = renderer.playingAction?.id ?? '';
      let targetClip = 'entrance';
      if (action === 'human-dance') {
        const curIdx = dancePool.indexOf(curPlaying);
        targetClip = dancePool[(curIdx + 1) % dancePool.length];
      } else if (action === 'human-ultimate') {
        const ultPool = ['ult-electro', 'ult-eclipse', 'ult-hydro', 'ult-sakura'];
        const curIdx = ultPool.indexOf(curPlaying);
        targetClip = curIdx >= 0 ? ultPool[(curIdx + 1) % ultPool.length] : (defaultUltByChar[currentHumanModel] ?? 'ult-electro');
      }
      if (renderer.playAction?.(targetClip)) {
        pinEngineForAction(performance.now(), true);
      }
      return;
    }
    if (action === 'human-spin') {
      renderer.playAction?.('spin');
      renderer.playExpression?.('开心', 2600);
      const head = renderer.headScreenPoint?.();
      if (head) humanProps.burst(head.x, head.y + 40, 'sparkle');
      return;
    }
    if (
      action === 'human-prop-butterfly' ||
      action === 'human-prop-stargaze' ||
      action === 'human-prop-touch' ||
      action === 'human-prop-breeze' ||
      action === 'human-prop-rain' ||
      action === 'human-prop-clear'
    ) {
      const nextMode: HumanPropMode =
        action === 'human-prop-butterfly' ? 'butterfly' :
        action === 'human-prop-stargaze' ? 'stargaze' :
        action === 'human-prop-touch' ? 'touch' :
        action === 'human-prop-breeze' ? 'breeze' :
        action === 'human-prop-rain' ? 'rain' : null;
      if(nextMode && petting.enabled) petting.setEnabled(false);
      humanProps.setMode(nextMode);
      renderer.humanInteractive?.setPropEnvironment({
        breezeBoost: nextMode === 'breeze' ? 1.45 : 0,
        forceRain: nextMode === 'rain',
        sfxEnabled: currentVoiceSettings.sfx,
      });
      if (nextMode === 'butterfly') {
        fxMusic.playForGame('butterfly');
        renderer.playAction?.('wink-tilt');
        fx.say(getHumanPersonaLine(currentHumanModel, 'propButterfly'), undefined, null);
      } else if (nextMode === 'stargaze') {
        fxMusic.playForGame('stargaze');
        renderer.playAction?.('cheer');
        fx.say('流星落下来啦，一起把星愿接住吧！', undefined, null);
      } else if (nextMode === 'breeze') {
        fxMusic.playForGame('breeze');
        renderer.playExpression?.('温柔', 3000);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propBreeze'), undefined, null);
      } else if (nextMode === 'rain') {
        fxMusic.playForGame('rain');
        renderer.playExpression?.('温柔', 3200);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propRain'), undefined, null);
      } else if (nextMode === 'touch') {
        engine.hold(5000, performance.now(), false);
        renderer.playExpression?.('害羞', 3000);
        fx.say(getHumanPersonaLine(currentHumanModel, 'propTouch'), undefined, null);
      } else {
        fxMusic.stop();
        engine.clearIntent();
        fx.say('收好道具啦，继续安静陪着你～', undefined, null);
      }
      return;
    }
    if (action === 'human-cycle-hosiery') {
      const cur = currentHumanLooks.hosieryPreset ?? DEFAULT_HOSIERY_PRESET_BY_MODEL[currentHumanModel] ?? 'p0';
      const index = HOSIERY_PRESETS.findIndex((p) => p.id === cur);
      const next = HOSIERY_PRESETS[(index + 1) % HOSIERY_PRESETS.length];
      const off = currentHumanLooks.hosiery === 'none';
      changeHumanLook({
        hosieryPreset: next.id,
        hosiery: off ? 'none' : 'on',
        knitPattern: HOSIERY_PATTERN_NAMES[next.pattern],
        cuffDesign: HOSIERY_DESIGN_NAMES[next.design],
        hosieryDenier: String(denierForDensity(next.density)),
        hosieryGloss: String(glossPctForGloss(next.gloss)),
        tears: '[]',
        cuffHeights: '',
      });
      renderer.playAction?.('spin');
      fx.say(off ? `已选好${next.title}，穿上再看看吧～` : `换上${next.title}啦，怎么样？`, undefined, null);
      return;
    }
    if (action === 'human-next-character') {
      const idx = HUMAN_MODELS.findIndex((m) => m.id === currentHumanModel);
      const next = HUMAN_MODELS[(idx + 1) % HUMAN_MODELS.length];
      currentHumanModel = next.id;
      currentHumanLooks = {
        ...loadSavedHumanLooks(next.id),
        ...(allHumanLooks[next.id] ?? {}),
      };
      void invoke('set_human_model', { model: next.id }).catch(() => {});
      renderer.setHumanModel?.(next.id);
      renderer.setHumanLooks?.(currentHumanLooks);
      syncBubbleTheme();
      renderer.playAction?.('wave');
      fx.say(next.greeting, undefined, null);
      return;
    }
    if (action === 'switch-to-cat') {
      humanProps.setMode(null);
      currentForm = 'cat';
      syncBubbleTheme();
      void invoke('set_form', { form: 'cat' }).catch(() => {});
      applyRenderStyle('kitten', 'cat');
      return;
    }
    if (action === 'toggle-sfx') {
      const next: VoiceSettings = { ...currentVoiceSettings, sfx: !currentVoiceSettings.sfx };
      currentVoiceSettings = next;
      voice.set(next);
      fxMusic.enabled = next.sfx;
      fxMusic.volume = next.volume;
      if (!next.sfx) fxMusic.stop();
      renderer.humanInteractive?.setPropEnvironment({ sfxEnabled: next.sfx });
      void invoke('set_voice_settings', { settings: next }).catch(() => {});
      if (next.sfx) {
        if (currentForm === 'cat') voice.meow();
        fx.say(currentForm === 'human' ? '互动织物音效已开启～' : '呼噜声和奶猫叫声已开启～', 2400, null);
      } else {
        fx.say('已切回安静陪伴模式啦', 2200, null);
      }
      return;
    }
    if (action === 'cycle-accessory') {
      const next = nextAccessoryId(currentAccessoryId);
      currentAccessoryId = next;
      renderer.setAccessory?.(next);
      void invoke('set_accessory', { accessory: next }).catch(() => {});
      const spec = ACCESSORIES.find((item) => item.id === next);
      renderer.playExpression?.('开心', 2400);
      const head = renderer.headScreenPoint?.();
      if (head) fx.hearts(head.x, head.y, 4);
      fx.say(next === 'none' ? '摘掉配饰啦，清爽毛茸茸～' : `换上${spec?.name ?? '新配饰'}啦，好看吗？`, 2400, null);
      return;
    }
    if (action === 'clear-toy') {
      petting.setEnabled(false);
      engine.setPetting(false);
      engine.clearToy();
      void emit('play-mode', { kind: null });
      return;
    }
    if (action === 'pet') {
      performances.stop();
      engine.clearIntent();
      engine.setToy('pet');
      engine.setPetting(true);
      petting.setEnabled(true);
      lastPettingRegion = null;
      fx.say(PETTING_HINT, 2600, null);
      void emit('play-mode', { kind: 'pet' });
      return;
    }
    if (stationary(renderer.requestedStyle)) {
      engine.clearToy();
      void emit('play-mode', { kind: null });
      fx.say('毛绒奶猫专注安静陪伴，想玩玩具可以切回 3D 猫咪哦～', 2600, null);
      return;
    }
    petting.setEnabled(false);
    engine.setPetting(false);
    engine.setToy(action);
    if (renderer.activeStyle === 'kitten' && action === 'feather') {
      voice.sound('bell', 820);
      voice.sound('feather');
      fx.say('铃铛羽毛逗猫棒上线！挥动鼠标小猫就会追着扑腾啦～', 2600, null);
    } else if (renderer.activeStyle === 'kitten' && action === 'yarn') {
      voice.sound('yarn_bat');
      fx.say('毛绒球来啦！按住鼠标可蓄力甩飞哦～', 2400, null);
    } else if (renderer.activeStyle === 'kitten' && action === 'laser') {
      voice.sound('laser_click');
      fx.say('激光笔准备就绪，看看小猫扑不扑得到～', 2400, null);
    }
    void emit('play-mode', { kind: action });
  }

  const quickMenu = createDesktopQuickMenu(handleQuickAction, (open) => {
    if (open) {
      isCaptured = true;
      void host.setClickThrough(false);
    }
  });
  quickMenu.mount(stage);

  void listen('feed-treat', () => feedTreat());
  void listen('do-cute', () => {
    if (currentForm === 'human') performAbstractAction('cute', true);
    else doCuteMoment();
  });

  // Gentle 1-minute companionship ticker while visible + warm time-of-day greeting once after startup
  setInterval(() => {
    if (tier !== 'dormant') bumpCompanionStats({ minutes: 1 });
  }, 60_000);
  setTimeout(() => {
    if (tier !== 'dormant' && !fx.speaking && !performances.active) {
      renderer.playExpression?.('温柔', 3200);
      if (currentForm === 'human') {
        const spec = findHumanModel(currentHumanModel);
        renderer.playAction?.('wave');
        fx.say(spec.greeting, undefined, null);
      } else {
        fx.say(pickTimeGreeting(new Date().getHours(), catName), 3400, null);
      }
    }
  }, 3800);

  // Right-click on the desktop companion opens the warm frosted-glass quick menu
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    if (renderer.hitTest(point) || wasHit) {
      const displayName = currentForm === 'human' ? findHumanModel(currentHumanModel).name : catName;
      quickMenu.open(point, {
        petting: petting.enabled,
        activeToy: engine.toy?.kind ?? null,
        humanProp: humanProps.mode,
        accessory: currentAccessoryId,
        catName: displayName,
        form: currentForm,
        renderStyle: renderer.activeStyle,
        sfxEnabled: currentVoiceSettings.sfx,
      });
    } else {
      quickMenu.close();
    }
  });

  const isEditableTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement && Boolean(target.closest('input, textarea, [contenteditable="true"]'));
  window.addEventListener('selectstart', (event) => {
    if (!isEditableTarget(event.target)) event.preventDefault();
  });
  window.addEventListener('dragstart', (event) => {
    if (!isEditableTarget(event.target)) event.preventDefault();
  });

  window.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    if (petting.enabled) {
      const point = { x: event.clientX, y: event.clientY };
      if (renderer.pettingHitTest?.(point, false) != null) {
        cursor = point;
        lastPettingPointerAt = performance.now();
        petting.press();
        isCaptured = true;
        void host.setClickThrough(false);
        markInteresting();
        engineRecorder.record({ type: 'click_on_pet', at: lastPettingPointerAt, position: point });
      }
      return;
    }
    if (!isCaptured || !cursor) return;
    // Lock interaction while switching 3D model from management box or quick menu so it stays pinned in place.
    if (modelLoadingLocked) return;
    // Global 3D foxtail wand in kitten mode: clicking flicks the wand & stimulates CatToyGame!
    if (renderer.activeStyle === 'kitten' && engine.toy?.kind === 'feather') {
      markInteresting();
      const pt = { x: event.clientX, y: event.clientY };
      desktopToys.onWandFlick(pt.x, pt.y);
      renderer.boopAt?.(pt);
      return;
    }
    // Clicking the yarn ball picks it UP and starts winding a throw, rather than grabbing the
    // cat. Whichever of the two the pointer is actually over wins - see the hit test in frame().
    if (overToy && engine.toy?.kind === 'yarn') {
      isChargingToy = engine.beginCharge(performance.now());
      if (isChargingToy) return;
    }
    // Keep the head and Alt-drag available for moving the whole companion.
    if (renderer.activeStyle === 'human' && !event.altKey) {
      const pt = { x: event.clientX, y: event.clientY };
      const pullStart = renderer.humanInteractive?.beginFabricPull(pt);
      if (pullStart) {
        isMouseDown = true;
        fabricPullAnchor = pt;
        fabricPullCurrent = pt;
        dragStartedAt = performance.now();
        dragMoved = false;
        engine.hold(4000, dragStartedAt, false);
        markInteresting();
        return;
      }
    }
    // Desktop kitten: left-drag rotates the 3D cat 360 degrees in place; Alt+drag moves the cat across the screen.
    if (renderer.activeStyle === 'kitten' && !event.altKey) {
      event.preventDefault();
      isMouseDown = true;
      catOrbitAnchor = { x: event.clientX, y: event.clientY };
      catOrbitActive = false;
      dragStartedAt = performance.now();
      dragMoved = false;
      markInteresting();
      engineRecorder.record({ type: 'click_on_pet', at: dragStartedAt, position: catOrbitAnchor });
      return;
    }
    isMouseDown = true;
    markInteresting();
    dragStartedAt = performance.now();
    dragStartPoint = { x: event.clientX, y: event.clientY };
    dragActive = false;
    dragMoved = false;
    engineRecorder.record({ type: 'click_on_pet', at: dragStartedAt, position: dragStartPoint });
  });
  window.addEventListener('mousemove', (event) => {
    if (petting.enabled) {
      cursor = { x: event.clientX, y: event.clientY };
      lastPettingPointerAt = performance.now();
      markInteresting();
      return;
    }
    if (isChargingToy) {
      const at = { x: event.clientX, y: event.clientY };
      if (lastAimSample) {
        aim = { x: at.x - lastAimSample.x, y: at.y - lastAimSample.y };
      }
      lastAimSample = at;
      return;
    }
    if (fabricPullAnchor && isMouseDown) {
      const at = { x: event.clientX, y: event.clientY };
      fabricPullCurrent = at;
      const dx = at.x - fabricPullAnchor.x;
      const dy = at.y - fabricPullAnchor.y;
      if (Math.hypot(dx, dy) > 4) dragMoved = true;
      renderer.humanInteractive?.updateFabricPull(dx, dy);
      markInteresting();
      return;
    }
    if (catOrbitAnchor && isMouseDown) {
      const at = { x: event.clientX, y: event.clientY };
      const dx = at.x - catOrbitAnchor.x;
      const dy = at.y - catOrbitAnchor.y;
      if (!catOrbitActive && Math.hypot(dx, dy) >= 5) {
        catOrbitActive = true;
        dragMoved = true;
        renderer.kittenOrbit?.beginOrbit();
      }
      if (catOrbitActive) {
        renderer.kittenOrbit?.updateOrbit(dx, dy);
        engine.hold(1500, performance.now(), false);
        markInteresting();
      }
      return;
    }
    if (!isMouseDown) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!dragActive && dragStartPoint) {
      if (Math.hypot(at.x - dragStartPoint.x, at.y - dragStartPoint.y) < DRAG_THRESHOLD_PX) return;
      dragActive = true;
      dragMoved = true;
      engine.beginDrag(dragStartPoint);
    }
    engine.updateDrag(at);
  });
  window.addEventListener('dblclick', () => {
    if (petting.enabled) return;
    if (!isCaptured || !wasHit) return;
    const now = performance.now();
    if (renderer.activeStyle === 'human') {
      const showActions = ['cheer', 'spin', 'wink-tilt'] as const;
      renderer.playAction?.(showActions[Math.floor(Math.random() * showActions.length)]);
      renderer.playExpression?.('开心', 3200);
      const head = renderer.headScreenPoint?.();
      if (head) humanProps.burst(head.x, head.y, 'heart');
      fx.say(getHumanPersonaLine(currentHumanModel, 'doubleClick'), undefined, null);
      lastTapBubbleAt = now;
      bumpCompanionStats({ pets: 1 });
      engineRecorder.record({ type: 'click_on_pet', at: now, position: cursor ?? { x: 0, y: 0 } });
      return;
    }
    renderer.playAction?.('head-bump');
    renderer.playExpression?.('撒娇', 2600);
    const head = renderer.headScreenPoint?.();
    if (head) fx.hearts(head.x, head.y, 6);
    lastAffectionLine = pickAffectionLine(lastAffectionLine);
    voice.meow(Math.random() < 0.5 ? 'purr_meow' : 'tender');
    fx.say(lastAffectionLine, 2100, null);
    lastTapBubbleAt = now;
    bumpCompanionStats({ pets: 1 });
    engineRecorder.record({ type: 'click_on_pet', at: now, position: cursor ?? { x: 0, y: 0 } });
  });

  window.addEventListener('mouseup', (event) => {
    petting.release();
    if (isChargingToy) {
      engine.releaseCharge(performance.now(), aim);
      isChargingToy = false;
      lastAimSample = null;
      aim = null;
      return;
    }
    if (fabricPullAnchor) {
      const dx=event.clientX-fabricPullAnchor.x, dy=event.clientY-fabricPullAnchor.y;
      if(Math.hypot(dx,dy)>4)dragMoved=true;
      renderer.humanInteractive?.updateFabricPull(dx,dy);
      const pulled = renderer.humanInteractive?.endFabricPull();
      if(pulled?.shoes)changeHumanLook({shoes:pulled.shoes});
      const snapPos = fabricPullCurrent ?? fabricPullAnchor;
      fabricPullAnchor = null;
      fabricPullCurrent = null;
      isMouseDown = false;
      const now = performance.now();
      if (pulled?.cuffHeights && dragMoved) changeHumanLook({cuffHeights:pulled.cuffHeights});
      if (pulled?.tears) changeHumanLook({tears:pulled.tears});
      if (pulled?.snapped) {
        humanProps.burst(snapPos.x, snapPos.y, 'snap');
        if (CLOTH_FURY_ON_PULL) {
          const head = renderer.headScreenPoint?.();
          const furyAnchor = head
            ? { x: (head.x + snapPos.x) * 0.5, y: head.y + (snapPos.y - head.y) * 0.45 }
            : { x: snapPos.x, y: snapPos.y };
          playClothFury(furyAnchor, { durationMs: 2350 });
          if (now - lastTapBubbleAt >= 2600) {
            fx.say(getHumanFuryLine(currentHumanModel), undefined, null);
            lastTapBubbleAt = now;
          }
        } else if (now - lastTapBubbleAt >= 2600) {
          fx.say(getHumanPersonaLine(currentHumanModel, 'pullSnap'), undefined, null);
          lastTapBubbleAt = now;
        }
        bumpCompanionStats({ pets: 1 });
      } else if (!dragMoved && now - dragStartedAt < 280 && event.detail<2) {
        const tapPoint = { x: event.clientX, y: event.clientY };
        const reacted = renderer.humanInteractive?.interactAt(tapPoint);
        if (reacted) {
          if(reacted.zone==='shoes')changeHumanLook({shoes:currentHumanLooks.shoes==='off'?'on':'off'});
          humanProps.burst(tapPoint.x, tapPoint.y, reacted.zone === 'head' ? 'heart' : 'sparkle');
          if (now - lastTapBubbleAt >= 2600) {
            fx.say(reacted.line, undefined, null);
            lastTapBubbleAt = now;
          }
          bumpCompanionStats({ pets: 1 });
        }
      }
      return;
    }
    if (catOrbitAnchor) {
      const anchor = catOrbitAnchor;
      const wasOrbiting = catOrbitActive;
      catOrbitAnchor = null;
      catOrbitActive = false;
      isMouseDown = false;
      const now = performance.now();
      const tapPoint = { x: event.clientX, y: event.clientY };
      if (wasOrbiting) {
        renderer.kittenOrbit?.endOrbit();
        engineRecorder.record({ type: 'drag_start', at: dragStartedAt, position: anchor });
        engineRecorder.record({ type: 'drag_end', at: now, position: tapPoint, durationMs: now - dragStartedAt });
        return;
      }
      if (!dragMoved && now - dragStartedAt < 450 && event.detail < 2) {
        fx.tapRipple?.(tapPoint.x, tapPoint.y);
        const hitPart = renderer.boopAt?.(tapPoint);
        const head = renderer.headScreenPoint?.() ?? tapPoint;
        const canTalk = now - lastTapBubbleAt >= 1800;
        if (hitPart) {
          const reacted = escalatedCatReaction(hitPart, catZoneEscalator.hit(hitPart, now));
          renderer.playAction?.(reacted.action);
          renderer.playExpression?.(reacted.expression, 2400);
          if (reacted.hearts > 0) {
            fx.hearts(hitPart === 'paw' ? tapPoint.x : head.x, hitPart === 'paw' ? tapPoint.y - 12 : head.y, reacted.hearts);
          }
          voice.meow(reacted.sound);
          if (canTalk) {
            fx.say(reacted.line, 2100, null);
            lastTapBubbleAt = now;
          }
          if (hitPart === 'body' && reacted.hitCount <= 2) lastPurrAt = now + 400;
          markInteresting();
          bumpCompanionStats({ pets: 1 });
        }
      }
      return;
    }
    if (!isMouseDown) return;
    isMouseDown = false;
    const now = performance.now();
    const tapPoint = { x: event.clientX, y: event.clientY };
    if (dragActive) {
      engine.endDrag(now);
      dragActive = false;
    }
    dragStartPoint = null;
    if (dragMoved && cursor) {
      engineRecorder.record({ type: 'drag_start', at: dragStartedAt, position: cursor });
      engineRecorder.record({ type: 'drag_end', at: now, position: cursor, durationMs: now - dragStartedAt });
    } else if (!dragMoved && now - dragStartedAt < 280 && event.detail < 2) {
      // Skip 2nd click of a double-click (event.detail >= 2) so dblclick doesn't stack on top of two taps!
      fx.tapRipple?.(tapPoint.x, tapPoint.y);
      if (renderer.activeStyle === 'human') {
        // 3D skeletal zone interaction with character-specific responses (zero cat meow/purr!)
        const reacted = renderer.humanInteractive?.interactAt(tapPoint);
        if (reacted) {
          if (reacted.zone==='shoes') changeHumanLook({shoes:currentHumanLooks.shoes==='off'?'on':'off'});
          const head = renderer.headScreenPoint?.() ?? tapPoint;
          humanProps.burst(
            reacted.zone === 'head' ? head.x : tapPoint.x,
            reacted.zone === 'head' ? head.y : tapPoint.y,
            reacted.zone === 'head' ? 'heart' : reacted.zone === 'hosiery' ? 'snap' : 'sparkle',
          );
          if (now - lastTapBubbleAt >= 2800) {
            fx.say(reacted.line, undefined, null);
            lastTapBubbleAt = now;
          }
          bumpCompanionStats({ pets: 1 });
        }
        return;
      }
      const hitPart = renderer.boopAt?.(tapPoint);
      const head = renderer.headScreenPoint?.() ?? tapPoint;
      const canTalk = now - lastTapBubbleAt >= 2600;
      if (hitPart) {
        const reacted = escalatedCatReaction(hitPart, catZoneEscalator.hit(hitPart, now));
        renderer.playAction?.(reacted.action);
        renderer.playExpression?.(reacted.expression, 2400);
        if (reacted.hearts > 0) {
          fx.hearts(hitPart === 'paw' ? tapPoint.x : head.x, hitPart === 'paw' ? tapPoint.y - 12 : head.y, reacted.hearts);
        }
        voice.meow(reacted.sound);
        if (canTalk) {
          fx.say(reacted.line, 2100, null);
          lastTapBubbleAt = now;
        }
        if (hitPart === 'body' && reacted.hitCount <= 2) lastPurrAt = now + 400;
        bumpCompanionStats({ pets: 1 });
      }
    }
  });
  /** Guarantee a lost mouseup (Cmd+Tab, Space switch, menu bar release) can NEVER wedge click-through! */
  function resetInteractionState() {
    const now = performance.now();
    petting.release();
    if (isChargingToy) {
      engine.releaseCharge(now, aim);
      isChargingToy = false;
      lastAimSample = null;
      aim = null;
    }
    if (dragActive) {
      engine.endDrag(now);
      dragActive = false;
    }
    dragMoved = false;
    dragStartPoint = null;
    isMouseDown = false;
    if (fabricPullAnchor) {
      renderer.humanInteractive?.endFabricPull(true);
      fabricPullAnchor = null;
      fabricPullCurrent = null;
    }
    if (catOrbitAnchor || catOrbitActive) {
      catOrbitAnchor = null;
      if (catOrbitActive) {
        catOrbitActive = false;
        renderer.kittenOrbit?.endOrbit();
      }
    }
    quickMenu.close();
    if (isCaptured) {
      isCaptured = false;
      void host.setClickThrough(true);
    }
  }
  window.addEventListener('blur', resetInteractionState);
  window.addEventListener('pagehide', resetInteractionState);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetInteractionState();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (quickMenu.isOpen) { quickMenu.close(); return; }
      if (humanProps.mode) {
        humanProps.setMode(null);
        renderer.humanInteractive?.setPropEnvironment({ breezeBoost: 0, forceRain: false });
        return;
      }
      if (petting.enabled) void emit('clear-toy');
    }
  });

  const canvas = stage.querySelector('canvas');
  dlog(
    `canvas check: exists=${!!canvas} size=${canvas ? `${canvas.width}x${canvas.height}` : 'n/a'} ` +
      `styleSize=${canvas ? `${canvas.style.width}x${canvas.style.height}` : 'n/a'} ` +
      `webgl2=${!!canvas?.getContext('webgl2')} bodyBg=${getComputedStyle(document.body).backgroundColor} ` +
      `devicePixelRatio=${window.devicePixelRatio}`,
  );

  // Push a perception snapshot to Rust twice a second. Not every frame - that would be 60 IPC
  // calls a second for data nobody reads that fast - but the old two-second interval was too
  // coarse to even observe a short action clip through, let alone react to one.
  // Stopped outright while suspended (see the power governor): suspend() pushes one last snapshot
  // saying so, and the bridge serves that until the cat is back.
  const PERCEPTION_INTERVAL_MS = 500;
  let perceptionTimer: ReturnType<typeof setInterval> | null = null;
  function pushPerception() {
    const now = performance.now();
    const renderState = renderer.describeCapabilities?.() as { style?: string; gait?: unknown; textures?: unknown; animation?: { fps?: number } } | undefined;
    const snapshot = {
      observedAt: Date.now(),
      cursor,
      petPosition: engine.position,
      petState: engine.state,
      renderDiagnostics: renderState?.style === 'realistic'
        // fps and power tier: what the shipped webview actually manages, which a Chrome capture cannot tell ("游戏慢半拍")
        ? { gait: renderState.gait, textures: renderState.textures, fps: renderState.animation?.fps ?? null, tier } : null,
      mode: engine.mode,
      // What the cat is doing right now, beyond where it is: which clip is playing and what it
      // is playing with. Both are things an agent (or the debug console, or a person watching
      // the 首页 card) genuinely wants to know and previously had no way to see.
      action: renderer.playingAction?.id ?? null,
      // The three fields a driver previously had no way to read back. `expression` is the one
      // that mattered most: it could be set but never observed, so a typo'd name and a correct
      // one produced identical, successful-looking responses.
      expression: renderer.currentExpression?.name ?? null,
      expressionHeld: renderer.currentExpression?.held ?? false,
      heading: lastEngineSnapshot?.heading ?? null,
      // How far the HEAD is turned relative to the body. Separate from `heading`, which is the
      // body: the cat can be facing you squarely and still be looking off to one side.
      headYaw: renderer.headYaw ?? null,
      intent: lastEngineSnapshot?.intent ?? null,
      // True while the household-activity window opened by the last task event is still open
      // - the answer to "why is the cat up and patrolling while I work".
      agentBusy: lastEngineSnapshot?.agentBusy ?? false,
      // Non-null only if the engine has had to repair its own state. A driver seeing this move
      // knows something fed the cat a value it could not represent - previously that showed up
      // as `{"x":null,"y":null}`, indistinguishable from a missing field.
      recoveredAt: lastEngineSnapshot?.recoveredAt ?? null,
      toy: engine.toy ? { kind: engine.toy.kind, position: engine.toy.position } : null,
      catName,
      activeAgent,
      activity: engineRecorder.summary(now),
      growth: engineRecorder.growth(),
      /**
       * Why the cat is behaving the way it is: energy, sleepiness, the hour's weight, and the
       * threshold this particular personality has to cross to lie down.
       *
       * This is the field that makes the life system answerable from outside. "Why is it so
       * slow today" and "why has it been curled up for twenty minutes" were questions nothing
       * - not the debug console, not an agent, not the 首页 card - had any way to answer,
       * because the only thing published was which state the cat was in, and every slow day
       * looks like `idle` from there.
       */
      vitals: lastEngineSnapshot?.vitals ?? null,
      /** The traits actually in force in the engine, which is not the same as the ones saved. */
      personality: lastEngineSnapshot?.personality ?? null,
      /** What the app is currently spending. See the power governor. */
      power: tier,
    };
    void invoke('report_perception', { snapshot }).catch(() => {});
  }

  let lastFrameAt: number | null = null;
  let loggedFirstFrame = false;
  let frameErrorCount = 0;
  /** When requestAnimationFrame last ran, regardless of whether we drew. See the governor. */
  let lastRafAt = 0;
  let wasHit = false;
  let heldForAction: string | null = null;
  let lastSprintPatterAt = 0;
  let lastStepPos: { x: number; y: number } | null = null;
  /** The pending requestAnimationFrame, or 0. Cancelled outright while suspended. */
  let rafHandle = 0;
  /** Below the display's rate, the gap before the next rAF is waited out on this timer. */
  let frameTimer: ReturnType<typeof setTimeout> | null = null;
  function frame(now: number) {
    rafHandle = 0;
    // Recorded before any early return: this timestamp is the evidence that the compositor is
    // still drawing us, which is what separates 'idle' from 'stalled'.
    lastRafAt = performance.now();
    // Suspended: let the loop die here. resume() is what starts it again.
    if (tier === 'dormant') return;
    // The compositor came back.
    if (tier === 'stalled') setTier('active');
    const interval = frameInterval();
    // A few ms of slack: rAF timestamps jitter, and a strict comparison turned 30fps into 20.
    if (interval === 0 || lastRafAt - lastRenderAt >= interval - 4) {
      lastRenderAt = lastRafAt;
      step(now);
    }
    scheduleFrame();
  }

  /**
   * Ask for the next frame. At full rate that is simply the next rAF. Below it, most of the gap
   * is waited out on a timer FIRST and the rAF requested only for the frame that will actually be
   * drawn: a pending rAF keeps WebKit running its rendering update on every vsync even when the
   * callback then does nothing, so asking for one per display frame and skipping half of them was
   * paying for 60fps to draw 30.
   */
  function scheduleFrame() {
    if (rafHandle || frameTimer || tier === 'dormant') return;
    const interval = frameInterval();
    // Wake up roughly half a display frame before the frame is due, then let rAF align it to vsync.
    const wait = interval > 0 && Number.isFinite(interval) ? interval - 10 - (performance.now() - lastRenderAt) : 0;
    if (wait > 0) {
      frameTimer = setTimeout(() => {
        frameTimer = null;
        if (tier !== 'dormant') rafHandle = requestAnimationFrame(frame);
      }, wait);
    } else {
      rafHandle = requestAnimationFrame(frame);
    }
  }

  function step(now: number) {
    try {
      const deltaSeconds = frameDelta(lastFrameAt, now, renderer.activeStyle);
      lastFrameAt = now;

      // Drag position updates now come from the native mousemove listener above (faster,
      // no relay round-trip) - nothing to do here for dragging specifically.
      // The engine's radial fallback is useful in headless tests, but the live cat has an
      // actual silhouette. Use that for touch so approaching from below cannot trigger early.
      const pointerOnPet = cursor ? petting.enabled
        ? renderer.pettingHitTest?.(cursor, false) != null
        : renderer.hitTest(cursor, true) : false;
      // Allow the active renderer's natural pace both below AND above DEFAULT_WANDER_SPEED (90 px/s)
      // so neither adult cats nor humanoid companions are throttled into slow-motion creeping!
      const pace = renderer.locomotionPace?.();
      engine.setPace(pace ? Math.max(0.35, Math.min(2.2, pace / DEFAULT_WANDER_SPEED)) : 1);
      // Unified desktop wand chasing (no 215px engine.hold dead zone — cat smoothly stalks, sprints, and leaps!)
      const nativeKittenWand = false;
      // Fluffy Live2D kitten stays cozy where you placed it (no walking, no toys) and lets you pet directly!
      if (stationary(renderer.activeStyle)) {
        engine.setAvoidRadius(0);
        if (engine.toy && engine.toy.kind !== 'pet') {
          engine.clearToy();
          void emit('play-mode', { kind: null });
        }
        if (engine.state !== 'dragged') engine.hold(2000, now, false);
      }
      if (fabricPullAnchor || catOrbitActive) engine.hold(350, now, true);
      const input = inputAvoidanceEnabled && now - focusedInputSeenAt < 2000 ? focusedInput : null;
      engine.setProtectedRegions(inputProtectedRegions(input, workArea,
        renderer.screenExtent?.() ?? { above: 120, below: 20, halfWidth: 80 }));
      engine.setNaturalWander(renderer.activeStyle==='human');
      engine.setSprintPace(renderer.sprintPace?.() ?? null);
      // Lock cat completely in place while switching model or showcasing fresh coat/style from the box!
      // Safety deadline guarantees a missed IPC event can never freeze the cat indefinitely.
      if (modelLoadingLocked && modelLoadingLockDeadline > 0 && now > modelLoadingLockDeadline) {
        modelLoadingLocked = false;
        modelLoadingLockDeadline = 0;
        switchLockUntil = 0;
      }
      const switchLocked = modelLoadingLocked || now < switchLockUntil;
      if (switchLocked) {
        engine.hold(modelLoadingLocked ? 2000 : Math.max(200, switchLockUntil - now), now, true);
      }
      // Continuously pin the life-engine BEFORE engine.tick() whenever a grounded/lying/crouching/potty
      // action is active so there is NEVER a 1-frame gap where the cat glides while lying down!
      pinEngineForAction(now, false);
      const snapshot = engine.tick(now, switchLocked ? null : cursor, switchLocked ? false : pointerOnPet);
      const yieldingToInput = snapshot.inputAvoidance.overlapping;
      if (yieldingToInput) performances.stop();
      // Clear the text immediately while the cat quietly walks out. In fluffy mode the kitten
      // stays cozy in place rather than pacing off, so fade gently to translucent instead of
      // vanishing completely (and pop back to 100% the moment your pointer visits it).
      document.documentElement.style.transition = 'opacity 180ms ease';
      document.documentElement.style.opacity = yieldingToInput
        ? (stationary(renderer.activeStyle) ? (pointerOnPet ? '1' : '0.45') : '0')
        : '1';
      if (yieldingToInput || !pointerOnPet) petting.release();
      // Kept for the reporting interval below. It must NOT call tick() itself: that would
      // advance the simulation a second time, off the animation clock, and every distance the
      // gait integrates would be wrong.
      lastEngineSnapshot = snapshot;
      // Back to full rate the frame something starts moving, not at the watchdog's next look:
      // a walk that starts at 30fps reads as a stutter.
      if (tier === 'idle' && !catIsStill()) setTier('active');
      const exposedBelly = bellyIsExposed(renderer.playingAction, bellyDurationMs);
      const touched = petting.enabled && petting.pressed && cursor && !yieldingToInput
        ? renderer.pettingHitTest?.(cursor, exposedBelly) ?? null : null;
      const strokedInPassing = now < hoverStrokeUntil && wasHit && !isMouseDown;

      renderer.render(
        {
          ...snapshot,
          pettingContact: (touched != null && touched !== 'belly') || strokedInPassing,
          voiceOpen: voice.mouthLevel(),
        } as typeof snapshot & { pettingContact: boolean; voiceOpen: number },
        deltaSeconds,
        cursor,
      );
      // Render full-desktop physical toys (boutique pastel feather wand, true 3D wool yarn ball, optical laser)
      const liveCatWidthPx = (renderer.screenExtent?.().halfWidth ?? 168) / 0.36;
      desktopToys.render(
        deltaSeconds,
        snapshot.toy as Parameters<typeof desktopToys.render>[1],
        cursor,
        snapshot.position,
        renderer.activeStyle === 'kitten' && !yieldingToInput,
        {
          catWidthPx: liveCatWidthPx,
          aim,
          onToySound: (ev) => {
            if (ev.kind === 'yarn_throw') voice.sound('yarn_throw');
            else if (ev.kind === 'yarn_bounce') voice.sound('yarn_bounce', Math.round(ev.strength * 1000));
            else if (ev.kind === 'bell') voice.sound('bell', Math.round(ev.strength * 1000));
            else if (ev.kind === 'feather') voice.sound('feather');
          },
        },
      );
      // Render dedicated humanoid interactive props (spirit butterfly, breeze, rain, touch sparkles)
      const propOut = humanProps.render(
        deltaSeconds,
        cursor,
        snapshot.position,
        renderer.activeStyle === 'human' && !yieldingToInput,
        fabricPullAnchor && fabricPullCurrent
          ? { from: fabricPullAnchor, to: fabricPullCurrent }
          : null,
      );
      if (renderer.activeStyle === 'human') {
        renderer.humanInteractive?.setPropEnvironment({
          breezeBoost: propOut.breezeBoost,
          forceRain: humanProps.mode === 'rain',
        });
        // Spirit butterfly gracefully guides the humanoid companion across the full desktop!
        if (propOut.butterflyPos && !fabricPullAnchor && snapshot.state !== 'dragged' && now - lastButterflyFollowAt > 420) {
          const wl = logicalSize(workArea);
          const extent = renderer.screenExtent?.() ?? { above: 260, below: 20, halfWidth: 90 };
          const targetY = Math.round(Math.max(extent.above, Math.min(wl.height - extent.below, propOut.butterflyPos.y + extent.above * 0.45)));
          const dist = Math.hypot(propOut.butterflyPos.x - snapshot.position.x, targetY - snapshot.position.y);
          if (dist > 85) {
            lastButterflyFollowAt = now;
            const speedMul = dist > 260 ? 1.85 : 1.05;
            engine.suggestMoveTo({ x: propOut.butterflyPos.x, y: targetY }, now, 2200, speedMul);
          }
        }
      }
      const clip = renderer.playingAction?.id;
      const affection = renderer.activeStyle !== 'human' ? petting.tick(cursor, touched, now) : null;
      if (renderer.activeStyle !== 'human') {
        if (clip && lastVoicedClip !== clip) {
          if (clip === 'meow') voice.meow();
          else if (clip === 'greeting' || clip === 'head-bump') voice.meow('trill');
          else if ((clip === 'hop-catch' || clip === 'pounce') && Math.random() < 0.5) voice.meow('chirp');
          else if (clip === 'stalk-crouch' && snapshot.toy && Math.random() < 0.55) voice.meow(Math.random() < 0.65 ? 'chatter' : 'chirp');
          else if (clip === 'yawn' && Math.random() < 0.65) voice.meow('yawn_squeak');
          else if (clip === 'startle' && Math.random() < 0.45) voice.meow('grumble');
        }
        lastVoicedClip = clip;
        // purring while a hand is on it, and a little after
        if (affection || strokedInPassing) lastPurrAt = now;
        voice.purr(now - lastPurrAt < 1200);
      } else {
        voice.purr(false);
        lastVoicedClip = clip;
      }
      // Per-game realistic contact foley + expressive cat actions synced 1:1 to paw impact (~150ms kick/tap, ~340ms stomp)!
      if ((snapshot as { batted?: boolean }).batted) {
        const toyAtBat = snapshot.toy;
        const kindAtBat = toyAtBat?.kind;
        const batKind = ((snapshot as { batKind?: 'kick' | 'stomp' | 'tap' | null }).batKind) ?? 'tap';
        const fallbackDirX = toyAtBat ? toyAtBat.position.x - snapshot.position.x : 1;
        const fallbackDirY = toyAtBat ? toyAtBat.position.y - snapshot.position.y : 0;
        const impactDelayMs = kindAtBat === 'yarn' && batKind === 'stomp' ? 320 : 150;
        setTimeout(() => {
          if (kindAtBat === 'laser') {
            voice.sound('laser_pounce');
          } else if (kindAtBat === 'feather') {
            voice.sound('bell', 950);
            voice.sound('feather');
          } else if (batKind === 'stomp') {
            voice.sound('laser_pounce');
          } else {
            voice.sound('yarn_bat');
          }
          const liveToy = engine.toy;
          const bx = liveToy ? liveToy.position.x : toyAtBat?.position.x;
          const by = liveToy ? liveToy.position.y : toyAtBat?.position.y;
          const vx = liveToy?.velocity && Math.hypot(liveToy.velocity.x, liveToy.velocity.y) > 10
            ? liveToy.velocity.x
            : fallbackDirX;
          const vy = liveToy?.velocity && Math.hypot(liveToy.velocity.x, liveToy.velocity.y) > 10
            ? liveToy.velocity.y
            : fallbackDirY;
          if (bx != null && by != null) desktopToys.onCatBat(bx, by, vx, vy, batKind);
        }, impactDelayMs);
        if (kindAtBat === 'laser') {
          // Crisp pounce-swat onto the crimson dot; ONLY show curious head-tilt if the dot actually stays put!
          // If the user moves the laser away, the frame loop below immediately cancels and chases it!
          renderer.playAction?.('toy-swat');
          engine.hold(340, now, true);
          setTimeout(() => {
            const liveLaser = engine.toy;
            if (liveLaser?.kind !== 'laser') return;
            const liveCat = renderer.visualPosition?.() ?? engine.position;
            const d = Math.hypot(liveLaser.position.x - liveCat.x, liveLaser.position.y - liveCat.y);
            const spd = Math.hypot(liveLaser.velocity.x, liveLaser.velocity.y);
            if (d < Math.max(70, liveCatWidthPx * 0.24) && spd < 45) {
              renderer.playExpression?.('疑惑', 1400);
              renderer.playAction?.('curious-tilt');
              if (Math.random() < 0.65) voice.meow('trill');
            }
          }, 420);
        } else if (kindAtBat === 'feather') {
          const act = Math.random() < 0.65 ? 'hop-catch' : 'rear-up';
          renderer.playAction?.(act);
          renderer.playExpression?.('开心', 1400);
          if (Math.random() < 0.55) voice.meow('chirp');
          engine.hold(460, now, true);
        } else if (kindAtBat === 'yarn') {
          if (batKind === 'stomp') {
            // Double-paw stomp & pin on the yarn ball, then kick/push it rolling again!
            renderer.playAction?.('knead');
            renderer.playExpression?.('玩心', 1100);
            engine.hold(340, now, true);
            if (Math.random() < 0.45) voice.meow('chirp');
          } else if (batKind === 'kick') {
            // Athletic single-paw kick launching the yarn ball far across the desktop!
            renderer.playAction?.('toy-swat');
            renderer.playExpression?.('开心', 1200);
            engine.hold(220, now, true);
            if (Math.random() < 0.45) voice.meow('chirp');
          } else {
            // Quick playful paw tap
            renderer.playAction?.('toy-swat');
            renderer.playExpression?.('好奇', 1000);
            engine.hold(200, now, true);
            if (Math.random() < 0.30) voice.meow('tiny_peep');
          }
        }
      }
      if (affection) {
        // Keep the belly pose while stroking it; for 3D kitten head petting, let native pet.js
        // drive finger-following chin/crown lean & ear folding without conflicting clip snaps.
        const skipHeadClipForKitten = renderer.activeStyle === 'kitten' && affection.clip === 'pet-head';
        if (affection.clip && !skipHeadClipForKitten && renderer.playingAction?.id !== 'belly-up') {
          renderer.playAction?.(affection.clip);
        }
        if (renderer.activeStyle !== 'kitten' || affection.region === 'belly') {
          renderer.playExpression?.(affection.expression, 2000);
        }
        if (affection.region !== lastPettingRegion) {
          fx.say(PETTING_LINES[affection.region], 2000);
          lastPettingRegion = affection.region;
        }
        const head = renderer.headScreenPoint?.();
        if (head) fx.hearts(head.x, head.y, 3);
      }
      document.documentElement.style.cursor = dragActive
        ? 'grabbing'
        : petting.enabled && pointerOnPet
          ? petting.pressed ? 'grabbing' : 'grab'
          : (wasHit || overToy) && !yieldingToInput
            ? 'grab'
            : '';
      fx.petHand(!yieldingToInput && snapshot.toy?.kind === 'pet' ? cursor : null);

      // --- sleep, made visible ----------------------------------------------------------
      //
      // The engine decides the cat is asleep; this is what that looks like. Without these
      // lines `state === 'sleep'` is a cat standing perfectly still doing nothing, which is
      // indistinguishable from the frozen-in-a-state bug the engine goes to some length to
      // make impossible - the worst possible way for a new state to present itself.
      //
      // `curled-sleep` is 6s and does not loop, so it is re-started whenever it ends. That is
      // also what keeps the nap intact: the idle director does not schedule anything while an
      // action is playing, so a continuously-playing clip is how the cat stays asleep instead
      // of being interrupted by a yawn or a grooming clip every few seconds.
      if (snapshot.state === 'sleep') {
        if (!renderer.playingAction) {
          renderer.playAction?.(renderer.activeStyle === 'human' ? 'relax' : 'curled-sleep');
          if (renderer.activeStyle === 'human') renderer.playExpression?.('困倦', 6000);
        }
      } else if (wasAsleep && !petting.enabled) {
        renderer.playAction?.(renderer.activeStyle === 'human' ? 'relax' : 'stretch-front');
      }
      wasAsleep = snapshot.state === 'sleep';

      // Whenever a clip starts, pin the cat in place for as long as it runs. The renderer owns
      // the clip library and the director's scheduling; the engine owns whether the cat is
      // allowed to walk. This is the one line that connects them, and without it a scheduled
      // action is routinely cut off a second in by the wander timer - which in 'auto' mode,
      // where idle windows are short, meant actions almost never actually played.
      // Keep any speech bubble parked over the cat's head while it moves. Guarded on
      // `speaking` so the projection cost is only paid when there is actually a bubble.
      // --- pointer affection: noticing you, and being stroked ---------------------------
      // `pointer.byUser` is the engine's verdict on who closed the distance. Gating on it is
      // what makes the affection mean something: the cat purrs because you reached for it, not
      // because it happened to wander onto a cursor you had parked and forgotten about
      // ("鼠标主动放到他身上的时候应该是亲近"). The same flag stops it fleeing, so the two
      // halves of the reaction finally agree with each other.
      if (!yieldingToInput && !petting.enabled && !snapshot.toy && cursor && wasHit && snapshot.pointer?.byUser && !isMouseDown && !isChargingToy) {
        if (hoverSince === 0) {
          hoverSince = now;
          strokeDistance = 0;
          lastHoverSample = cursor;
        }
        const moved = lastHoverSample ? Math.hypot(cursor.x - lastHoverSample.x, cursor.y - lastHoverSample.y) : 0;
        strokeDistance += moved;
        lastHoverSample = cursor;
        // the lean lasts only while the hand keeps moving: a parked pointer is not a stroke
        if (moved > 0.5 && now < hoverStrokeUntil) hoverStrokeUntil = now + 900;
        if (now >= pointerReactionUntil) {
          const reaction = pickPointerReaction({
            hovering: true,
            hoverMs: now - hoverSince,
            strokeDistance,
          });
          if (reaction?.kind === 'stroke' && renderer.activeStyle === 'human' && moved > 0.5) {
            // Effortless humanoid head-petting: gently stroking across the head/hair makes her
            // nestle toward your hand, blush, smile & occasionally murmur a persona line!
            hoverStrokeUntil = now + 950;
            engine.hold(1800, now, false);
            const head = renderer.headScreenPoint?.();
            const side = head ? Math.max(-1, Math.min(1, (cursor.x - head.x) / 60)) : 0;
            renderer.humanInteractive?.setPetHead(0.92, side);
            renderer.playExpression?.('害羞', 2400);
            if (head && now - lastHumanPetBubbleAt > 6500) {
              lastHumanPetBubbleAt = now;
              humanProps.burst(head.x, head.y, 'heart');
              fx.say(getHumanPersonaLine(currentHumanModel, 'petting'), undefined, null);
              bumpCompanionStats({ pets: 1 });
            }
            pointerReactionUntil = now + 220;
          } else if (reaction?.kind === 'stroke' && (renderer.activeStyle === 'realistic' || renderer.activeStyle === 'kitten' || stationary(renderer.activeStyle)) && moved > 0.5) {
            // Direct effortless petting: moving the pointer back and forth across the kitten makes it lean in,
            // squint in pure bliss, and purr - no separate "pet mode" toggle required!
            hoverStrokeUntil = now + 950;
            // Hold the cat peacefully in place while being stroked so it doesn't wander off mid-pet.
            engine.hold(1600, now, false);
            // For 3D kitten, let native pet.js drive organic half-blink -> narrow -> closed eyelids
            // instead of slamming lid=0.75 immediately via the '享受' expression override.
            if (renderer.activeStyle !== 'kitten') {
              renderer.playExpression?.(reaction.expression, 2200);
            }
            if (stationary(renderer.activeStyle) && now >= pointerReactionUntil + 1400) {
              const head = renderer.headScreenPoint?.();
              if (head) fx.hearts(head.x, head.y, 2);
              bumpCompanionStats({ pets: 1 });
            }
            pointerReactionUntil = now + 250;
          } else if (reaction?.kind === 'notice') {
            // Ordinary attention can acknowledge an approaching pointer.
            // On 3D kitten, native pet.js already smoothly turns the head/eyes toward the pointer,
            // so skip 'notice-you' which would jerk head pitch upward against natural gaze tracking.
            const movingHand = (renderer.activeStyle === 'realistic' || renderer.activeStyle === 'kitten' || stationary(renderer.activeStyle)) && strokeDistance > 24;
            if (!movingHand && renderer.activeStyle !== 'kitten') {
              renderer.playAction?.(reaction.clip);
              renderer.playExpression?.(reaction.expression, 1800);
            }
            pointerReactionUntil = now + (movingHand ? 350 : 2600);
          }
        }
      } else {
        hoverSince = 0;
        strokeDistance = 0;
        lastHoverSample = null;
      }

      // --- toy play: stalk, spring, rear up + whisper-soft fleshy paw patter during sprints --------
      const toyNow = snapshot.toy;
      const stepSpeed = lastStepPos && deltaSeconds > 0.001
        ? Math.hypot(snapshot.position.x - lastStepPos.x, snapshot.position.y - lastStepPos.y) / deltaSeconds
        : 0;
      lastStepPos = { x: snapshot.position.x, y: snapshot.position.y };
      if (toyNow && !nativeKittenWand && snapshot.state === 'play_toy' && !performances.active) {
        const liveCatPos = renderer.visualPosition?.() ?? snapshot.position;
        const toyGap = Math.hypot((snapshot.target ?? toyNow.position).x - liveCatPos.x,
          (snapshot.target ?? toyNow.position).y - liveCatPos.y);
        const toyMoveSpeed = Math.hypot(toyNow.velocity.x, toyNow.velocity.y);

        // Smart chase reflex: NEVER stand around finishing a 2-3s pose after the laser dot darts away
        // or the yarn ball gets kicked/rolls out of paw reach — immediately cancel and sprint after it!
        const curPlay = renderer.playingAction;
        if (curPlay && !toyNow.held) {
          const laserEscaped = toyNow.kind === 'laser'
            && (toyGap > Math.max(58, liveCatWidthPx * 0.24) || toyMoveSpeed > 95);
          const yarnRolledAway = toyNow.kind === 'yarn'
            && toyGap > Math.max(68, liveCatWidthPx * 0.30)
            && (curPlay.id !== 'toy-swat' || curPlay.remainingMs < 380);
          const interruptible =
            curPlay.id === 'pounce'
            || curPlay.id === 'stalk-crouch'
            || curPlay.id === 'play-bow'
            || curPlay.id === 'curious-tilt'
            || curPlay.id === 'knead'
            || curPlay.id === 'toy-swat';
          if (interruptible && (laserEscaped || yarnRolledAway)) {
            renderer.cancelAction?.();
            engine.hold(0, now, true);
          }
        }

        if (stepSpeed > 165 && !toyNow.held && toyGap > 48 && !renderer.playingAction && now >= lastSprintPatterAt) {
          const cadenceMs = stepSpeed > 260 ? 320 : 380;
          lastSprintPatterAt = now + cadenceMs;
          voice.sound('patter', cadenceMs - 20);
        }
        if (now >= toyReactionUntil) {
          const reaction = pickToyReaction({
            kind: toyNow.kind,
            distance: toyGap,
            toySpeed: toyMoveSpeed,
            held: toyNow.held,
            playingClip: renderer.playingAction?.id,
          });
          if (reaction) {
            if (reaction.clip) {
              renderer.playAction?.(reaction.clip);
              // Immediately pin the engine on crouch/pounce/rear-up/hop-catch so the cat never slides while crouched!
              pinEngineForAction(now, true);
            }
            // Synchronized liftoff whoosh for real 3D kitten jump clips!
            const takeOff = reaction.clip === 'pounce' ? 560
              : reaction.clip === 'hop-catch' ? 240 : null;
            if (takeOff != null) {
              setTimeout(() => {
                if (toyNow.kind === 'feather') voice.sound('feather');
                else voice.whoosh();
              }, takeOff);
            }
            toyReactionUntil = now + reaction.cooldownMs;
          }
        }
      }

      // Anything that follows the companion - tracked speed lines, a speech bubble - is re-anchored
      // here, once a frame, from the companion's REAL visual screen position.
      const liveAnchorPos = renderer.visualPosition?.() ?? snapshot.position;
      fx.anchorEffects(liveAnchorPos.x, liveAnchorPos.y);
      (window as { __LINGXI_VOICE_OPEN__?: number }).__LINGXI_VOICE_OPEN__ = fx.speaking
        ? 0.25 + 0.55 * Math.abs(Math.sin(now * 0.015))
        : 0;
      if (fx.speaking) {
        const head = renderer.headScreenPoint?.();
        if (head) fx.anchorBubble(head.x, head.y - 18);
      }

      // a pounce that has landed: the cat goes on from where it came down
      const lunge = renderer.takeLunge?.();
      if (lunge) engine.lunge(lunge.x, lunge.y);

      const playing = renderer.playingAction ?? null;
      if (playing && playing.id !== heldForAction) {
        heldForAction = playing.id;
        pinEngineForAction(now, false);
      } else if (!playing) {
        heldForAction = null;
      }
      if (!loggedFirstFrame) {
        loggedFirstFrame = true;
        dlog(`first frame rendered, snapshot=${JSON.stringify(snapshot)}`);
      }

      if (cursor) {
        const hit = petting.enabled ? pointerOnPet : renderer.hitTest(cursor);
        if (hit !== wasHit) {
          wasHit = hit;
          engineRecorder.record({ type: hit ? 'cursor_entered_pet' : 'cursor_left_pet', at: now });
        }
        // The yarn ball needs a grab region of its own, and the window has to stop being
        // click-through over it as well - otherwise the mousedown that picks the ball up never
        // reaches this webview at all.
        const toy = snapshot.toy;
        const toyGrabRadius = renderer.activeStyle === 'kitten'
          ? Math.max(30, yarnBallRadiusForWidth(liveCatWidthPx) * 2.2)
          : TOY_GRAB_RADIUS_PX;
        overToy = toy?.kind === 'yarn' && Math.hypot(toy.position.x - cursor.x, toy.position.y - cursor.y) < toyGrabRadius;
        const overQuickMenu = quickMenu.containsPoint(cursor);
        const shouldCapture = quickMenu.isOpen || (!yieldingToInput && (hit || overToy || isMouseDown || isChargingToy || petting.pressed || overQuickMenu));
        if (shouldCapture !== isCaptured) {
          isCaptured = shouldCapture;
          void host.setClickThrough(!isCaptured);
        }
      } else {
        // The cursor left the window entirely (the poller reports null). Without this branch
        // the latched state froze: if it vanished while ON the cat, `wasHit` stayed true and
        // the next entry never produced a "left" event; and a capture held when the pointer
        // disappeared kept the window un-click-through until the pointer came back - an
        // invisible region of the desktop eating clicks.
        if (wasHit) {
          wasHit = false;
          engineRecorder.record({ type: 'cursor_left_pet', at: now });
        }
        overToy = false;
        if (isCaptured && !isMouseDown && !isChargingToy) {
          isCaptured = false;
          void host.setClickThrough(true);
        }
      }
    } catch (error) {
      frameErrorCount += 1;
      if (frameErrorCount <= 3) {
        dlog(`frame() error #${frameErrorCount}: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`);
      }
    }
  }

  // Settings reconcile. A tray click reaches this webview as a broadcast event, and an event is
  // a one-shot: if it is not processed the change is lost, and the user has to click again -
  // reported as "有时候托盘菜单需要点击两次才能有效果". Rust holds the authoritative,
  // persisted state, so rather than trying to make one-shot delivery perfect, the renderer
  // checks it periodically and applies anything it missed. On a timer rather than rAF for the
  // same reason as the watchdog below: timers keep running when the compositor stops drawing.
  //
  // While suspended it is the ONE timer left running, and slowly: its job then is to notice a
  // wake-up whose event was missed (status.present / status.visible), so the cat can never stay
  // frozen just because one event did not arrive.
  const RECONCILE_INTERVAL_MS = 1500;
  const SUSPENDED_RECONCILE_INTERVAL_MS = 30_000;
  let lastStatusJson = '';
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleReconcile(delay = tier === 'dormant' ? SUSPENDED_RECONCILE_INTERVAL_MS : RECONCILE_INTERVAL_MS) {
    if (reconcileTimer) clearTimeout(reconcileTimer);
    reconcileTimer = setTimeout(reconcile, delay);
  }
  function reconcile() {
    reconcileTimer = null;
    void invoke<HostStatus & { present?: boolean }>('get_status')
      .then((status) => {
        // The Rust side is the truth for both of these; the events are only the fast path.
        suspendedBy.user = !status.visible;
        if (typeof status.present === 'boolean') suspendedBy.system = !status.present;
        updateSuspension();
        // Compare before applying: setSkin rebuilds the rig and repaints both atlases, so
        // calling it every 1.5s because nothing changed would be genuinely expensive.
        const json = JSON.stringify([
          status.scale,
          status.skin,
          status.accessory,
          status.camera,
          status.avoidRadius,
          status.behaviorPreset,
          status.personalityTraits,
          status.autoEffects?.enabled === true,
          status.voice,
          status.renderStyle,
          status.kittenModel,
          status.kittenCoat,
          status.form,
          status.humanModel,
          status.humanLooks,
          status.inputAvoidance,
        ]);
        if (json === lastStatusJson) return;
        const missed = lastStatusJson !== '';
        lastStatusJson = json;
        applyStatus(status);
        if (missed) dlog(`reconciled settings the event path missed: ${json}`);
      })
      .catch(() => {})
      .finally(() => {
        if (!reconcileTimer) scheduleReconcile();
      });
  }

  // --- power governor -----------------------------------------------------------------------
  //
  // A desktop pet runs every hour the machine does, so its idle cost IS its cost. The app used to
  // wake about 137 times a second forever - 60Hz cursor polling in Rust, 60fps rendering, four
  // timers - and kept it up with the lid shut.
  //
  // THE MISTAKE THE FIRST VERSION MADE, because it matters for anyone changing this:
  //
  // It treated "requestAnimationFrame has stopped" as "nobody can see this window", stopped
  // simulating, and waited for rAF to come back. That reasoning is sound for an ordinary window
  // and WRONG for this one. The companion is a transparent, click-through, always-on-top overlay,
  // and macOS deprioritises compositing it while the user can still see it perfectly well. The
  // result was a cat frozen at the centre of the screen, forever, in plain sight - which is the
  // exact failure the original watchdog existed to prevent, removed on a theory that did not hold.
  //
  // So rAF stalling is no longer evidence of anything except that we cannot DRAW. The simulation
  // keeps running off a timer when that happens. Dormancy requires someone to actually say so:
  // the user hiding the cat, the page being hidden, or the OS saying nobody can see the screen
  // (display asleep, locked, screen saver, machine going to sleep - see lib.rs's
  // watch_system_presence). Dormant is OFF, not slow: no rAF, no watchdog, no perception pushes,
  // and the Rust threads park too - one 30s reconcile is all that is left.
  type PowerTier = 'active' | 'idle' | 'stalled' | 'dormant';
  let tier: PowerTier = 'active';
  /** Frame interval per tier, ms. 0 = draw on every rAF callback. */
  const FRAME_INTERVAL: Record<PowerTier, number> = {
    active: 0,
    idle: 1000 / 30,
    // Not being composited, so smoothness is not a thing that exists right now - but the cat has
    // to keep living, or it is standing still in the middle of someone's screen.
    stalled: 100,
    dormant: Infinity,
  };
  /** A sleeping cat breathes slowly and barely moves; 20fps of that is indistinguishable from 30. */
  const SLEEPING_FRAME_INTERVAL = 1000 / 20;
  function frameInterval(): number {
    if (tier === 'idle' && lastEngineSnapshot?.state === 'sleep') return SLEEPING_FRAME_INTERVAL;
    return FRAME_INTERVAL[tier];
  }
  /**
   * No interaction and nothing happening for this long drops to `idle`. It was 45s when getting
   * back to full rate waited on the watchdog; now the first frame that moves does it (see step),
   * so all a short delay risks is a resting cat breathing at 30fps - which is the point.
   */
  const IDLE_AFTER_MS = 10_000;
  /** rAF quiet for this long means the compositor has stopped drawing us - NOT that we are hidden. */
  const STALLED_AFTER_MS = 1_000;
  let lastInterestingAt = performance.now();
  let lastRenderAt = 0;
  /**
   * Each reason the cat is suspended. Any one is enough; all must clear to resume.
   *
   * `page` starts false rather than at document.hidden, deliberately: only a visibilitychange is
   * taken as the page being hidden, as it always was. This overlay is exactly the kind of window
   * WebKit misjudges (see above), and a misjudgement at startup would freeze the cat for good.
   */
  const suspendedBy = { user: false, page: false, system: false };

  /** Anything that means the user is present, or the cat is mid-something worth seeing. */
  function markInteresting() {
    lastInterestingAt = performance.now();
    if (tier !== 'active' && tier !== 'dormant') setTier('active');
  }

  /**
   * Whether dropping the frame rate is free right now. Only while nothing is MOVING: a
   * stationary cat breathing at 30fps is indistinguishable from one at 60; a walking cat is not.
   */
  function catIsStill(): boolean {
    const snapshot = lastEngineSnapshot;
    if (snapshot == null || snapshot.toy != null) return false;
    // A sleeping cat is the stillest it ever gets - exactly the case the idle tier exists for. It
    // is checked before playingAction because a nap IS a playing clip: curled-sleep is restarted
    // whenever it ends (see step), so requiring no clip kept every nap at 60fps from start to end.
    if (snapshot.state === 'sleep') return true;
    // Not 'dragged': being carried around under the pointer is the opposite of still.
    return snapshot.state === 'idle' && !renderer.playingAction;
  }

  function setTier(next: PowerTier) {
    if (next === tier) return;
    const previous = tier;
    tier = next;
    dlog(`power: ${previous} -> ${next}`);
    // Rust slows its own polling to match. 'stalled' is reported as idle rather than dormant: we
    // still want cursor events at a usable rate, because the user is very likely looking at the cat.
    const reported = next === 'stalled' ? 'idle' : next;
    void invoke('set_power_tier', { tier: reported }).catch(() => {});
    if (next === 'active' || next === 'stalled') {
      // Re-anchor the clock so the first frame after a quiet spell is a normal frame rather than
      // a multi-second delta. The engine clamps it anyway, but the fx layer reads it too.
      lastFrameAt = null;
    }
    // A timer-gated frame may be pending for up to a slow frame's worth; at full rate the next
    // frame should be the next vsync.
    if (next === 'active' && frameTimer) {
      clearTimeout(frameTimer);
      frameTimer = null;
      scheduleFrame();
    }
  }

  // Watchdog. requestAnimationFrame is the right driver when the window is being composited,
  // but it is entirely at the compositor's discretion: a webview that the OS considers hidden,
  // occluded or otherwise not worth drawing simply stops being called, and a pet whose whole
  // simulation lives inside rAF freezes solid until something happens to wake it. That is not
  // an acceptable failure mode for something that is supposed to be quietly alive on your
  // desktop all day, so the simulation gets a floor: if no frame has run for a while, drive it
  // from a timer instead. Rendering while nothing is composited costs nothing visible, and the
  // cat is in the right place when the window comes back.
  //
  // It looks twice a second while frames are flowing - all it has to notice then is a 1s stall
  // or 45s of stillness - and ten times a second only while it is the one driving the cat.
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  function watchdog() {
    watchdogTimer = null;
    if (tier === 'dormant') return;
    const now = performance.now();
    if (now - lastRafAt >= STALLED_AFTER_MS) {
      // Cannot draw. Keep the simulation alive from this timer so the cat is not frozen on screen
      // and is in the right place the moment the compositor takes an interest again.
      if (tier !== 'stalled') setTier('stalled');
      step(performance.now());
    } else if (tier === 'active' && catIsStill() && now - lastInterestingAt > IDLE_AFTER_MS) {
      setTier('idle');
    }
    watchdogTimer = setTimeout(watchdog, tier === 'stalled' ? 100 : 500);
  }

  function suspend() {
    setTier('dormant');
    if (rafHandle) cancelAnimationFrame(rafHandle);
    rafHandle = 0;
    for (const timer of [frameTimer, watchdogTimer]) if (timer) clearTimeout(timer);
    frameTimer = watchdogTimer = null;
    if (perceptionTimer) clearInterval(perceptionTimer);
    perceptionTimer = null;
    // One last, accurate snapshot - the bridge serves it until the cat is back.
    pushPerception();
    scheduleReconcile();
  }

  function resume() {
    // Not markInteresting(): that refuses to leave 'dormant', which is the point of it elsewhere.
    lastInterestingAt = performance.now();
    setTier('active');
    lastRafAt = performance.now(); // a fresh grace period before the watchdog may call it a stall
    startTimers();
    scheduleFrame();
    // Anything changed while we were away (a tray click, a theme) is picked up now, not in 30s.
    scheduleReconcile(0);
  }

  function updateSuspension() {
    const suspended = suspendedBy.user || suspendedBy.page || suspendedBy.system;
    voice.setMuted(suspended);
    if (suspended && tier !== 'dormant') suspend();
    else if (!suspended && tier === 'dormant') resume();
  }

  function startTimers() {
    if (!watchdogTimer) watchdogTimer = setTimeout(watchdog, 500);
    if (!perceptionTimer) perceptionTimer = setInterval(pushPerception, PERCEPTION_INTERVAL_MS);
  }

  // The page being hidden is one way the platform says nobody can see it.
  document.addEventListener('visibilitychange', () => {
    suspendedBy.page = document.hidden;
    updateSuspension();
  });
  // The user hiding the cat from the tray is another. Event name taken from lib.rs's set_visible -
  // an invented one would have produced a listener that never fires and a saving that never
  // happens, with nothing to show it was broken.
  void listen<boolean>('companion-visibility', (event) => {
    suspendedBy.user = !event.payload;
    updateSuspension();
  });
  // And the OS saying nobody can see the SCREEN: display asleep, locked, screen saver, the machine
  // going to sleep, another user at the console. The cat is still "visible" by every measure the
  // page itself has, so without this it rendered on, at the watchdog's 10fps, all night.
  void listen<{ present: boolean }>('system-presence', (event) => {
    suspendedBy.system = !event.payload.present;
    updateSuspension();
  });

  dlog('starting frame loop');
  lastRafAt = performance.now();
  startTimers();
  scheduleReconcile();
  scheduleFrame();
  updateSuspension();
}

main().catch((error) => {
  // Mirrored to the Rust process's stdout, not just the webview console: a startup rejection
  // here leaves a cat that renders one frame and then never moves, and the webview console of
  // a transparent always-on-top window is not somewhere anyone is going to look.
  console.error('[lingxi-desktop] fatal startup error', error);
  void invoke('debug_log', {
    message: `FATAL startup error: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`,
  }).catch(() => {});
});
