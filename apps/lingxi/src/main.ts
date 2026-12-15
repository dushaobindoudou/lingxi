// Animation Director (docs/05-technical-architecture.md): the only module that knows
// about both the DesktopHost and the LifeEngine/Renderer. It converts host events into
// life-engine inputs, and life-engine snapshots into renderer calls. Swap any one of
// the three without touching the other two.
//
// It also owns the perception recorder wiring (packages/perception): DOM/host events in,
// an ActivitySummary out, pushed to Rust periodically so a local AI driver can poll it -
// see packages/perception-contract and docs/16-desktop-shell-prototype.md.
import './styles.css';
import { createTauriDesktopHost } from './desktop-host.ts';
import { createThreeRenderer } from './renderer.ts';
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
import { frameDelta } from './animation-clock.ts';
import { inputProtectedRegions } from './input-avoidance.ts';
import { createRendererSwitcher, type RenderStyle } from './renderer-switcher.ts';
import { createStageFx, type BubbleAttribution } from './fx/stage-fx.ts';
import { createDesktopToys } from './fx/desktop-toys.ts';
import { yarnBallRadiusForWidth } from './kitten-toy-contact.ts';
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
function parseRenderStyle(value: string | null | undefined): RenderStyle {
  if (value === 'kitten' || value === 'voxel') return value;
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
  // 风格: one facade for the life of the window; the voxel or the realistic cat behind it (renderer-switcher.ts).
  // The window opens on the style it closed on (the realistic cat unless the user picked the voxel one), so the voxel
  // cat no longer flashes up first while Rust's settings are on their way.
  const preview = await import('./kitten-renderer.ts');
  // Never persist the experimental style. Keep the current renderer mounted
  // until the first transparent frame passes its silhouette check.
  let tryKitten = import.meta.env.DEV && import.meta.env.VITE_LINGXI_KITTEN === '1';
  let originalStyle: RenderStyle | undefined;
  let currentKittenModel: KittenModelId = DEFAULT_KITTEN_MODEL;
  let currentKittenCoat = DEFAULT_KITTEN_COAT;
  const stationary = (_style: RenderStyle) => false;
  const launchStyle: RenderStyle = 'voxel';
  const renderer = createRendererSwitcher({
    kitten: preview ? () => preview.createKittenRenderer((error) => {
      console.warn('[kitten] stopped', error);
      tryKitten = false;
      if (renderer.requestedStyle === 'kitten') fallbackKitten('voxel');
    }, { model: currentKittenModel, coat: currentKittenCoat }) : undefined,
    voxel: () => createThreeRenderer({ fitCanvasToCat: true }),
  }, launchStyle);
  function fallbackKitten(style: RenderStyle) {
    tryKitten = false;
    const next: RenderStyle = style === 'kitten' ? 'voxel' : style;
    void invoke('set_render_style', { style: next }).catch(() => {});
    void emit('kitten-error', '绒毛 3D 奶猫加载失败，已自动切回方块猫。请检查本地模型包与 Chrome 的 WebGPU 支持。');
    applyRenderStyle(next);
  }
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

  function applyRenderStyle(style: string | undefined): void {
    const saved = parseRenderStyle(style);
    originalStyle ??= saved;
    if (saved !== originalStyle) tryKitten = false;
    const wanted = tryKitten ? 'kitten' : saved;
    try { localStorage.setItem(LAUNCH_STYLE_KEY, saved); } catch { /* storage optional */ }
    void invoke('debug_log', { message: `[style] requested ${style} -> ${wanted}, active ${renderer.activeStyle}` }).catch(() => {});
    if (wanted === renderer.requestedStyle) return;
    if (wanted === 'kitten') setStyleMorphOverlay(true);
    void renderer.switchStyle(wanted).then((result) => {
      setStyleMorphOverlay(false);
      // Not dlog (dev only): a style that fails to load in the shipped app must leave a trace.
      void invoke('debug_log', { message: `render style ${wanted}: ${JSON.stringify(result)}` }).catch(() => {});
      if (wanted === 'kitten' && result.error && renderer.requestedStyle===renderer.activeStyle) {
        console.warn('[kitten] keeping previous cat', result.error);
        fallbackKitten(renderer.activeStyle);
      }
      if (result.applied) {
        if (stationary(wanted)) {
          // Fluffy mode is stationary & toy-free: clear any active physical toy cleanly.
          if (engine.toy && engine.toy.kind !== 'pet') {
            engine.clearToy();
            void emit('play-mode', { kind: null });
          }
          engine.setAvoidRadius(0);
        }
        syncMargins();
        publishCapabilities();
      }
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
  const fx = createStageFx({ onSay: (text) => voice.speak(text) });
  const desktopToys = createDesktopToys();
  // what it says over and over and the pack does not have (another voice, a line added since): fetched ahead
  voice.prewarm(FIXED_LINES);
  desktopToys.mount(stage);
  fx.mount(stage);
  dlog('renderer + fx layer mounted');

  let workArea: WorkArea = await host.ready();
  dlog(`workArea ready: ${JSON.stringify(workArea)}`);
  const workLogical = logicalSize(workArea);
  const startPos = tryKitten
    ? { x: Math.max(180, workLogical.width - 455), y: Math.max(200, workLogical.height - 28) }
    : { x: workLogical.width / 2, y: workLogical.height / 2 };
  const engine = createLifeEngine({
    bounds: workLogical,
    position: startPos,
    toyInteraction: renderer.toyInteraction,
  });
  renderer.resize(logicalSize(workArea).width, logicalSize(workArea).height);
  desktopToys.resize(logicalSize(workArea).width, logicalSize(workArea).height);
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

    engine.setMargins({
      // Hard limit: the anchor may travel until half the body has left the screen. Sideways the
      // anchor is already centred in the body, so "half off" is the anchor sitting exactly on
      // the edge - hence 0. Vertically the anchor is at the feet, so the same rule lands
      // somewhere quite different at each end, which is the whole reason these are measured.
      left: 0,
      right: 0,
      top: above - height * 0.5,
      bottom: below - height * 0.5,
      roam: {
        left: EDGE_MARGIN,
        right: EDGE_MARGIN,
        // Large, and that is the point: the anchor has to sit a whole body-height down from the
        // top for the ears to clear it.
        top: above,
        bottom: below,
      },
    });
  }
  syncMargins();

  // Which screen edges the cat is welcome on. The engine has no idea where the menu bar, Dock or
  // taskbar are; this layer does, and it is platform-specific.
  //
  // macOS: the right edge is the emptiest strip on a desktop, the left nearly as free, the
  // bottom has the Dock, and the top is the worst by a distance - the menu bar runs the whole
  // way across it and the window controls sit at its LEFT end, which is why that corner is
  // called out separately.
  //
  // Windows is a different shape and is left here rather than in a comment elsewhere, so that
  // whoever ports it has the reasoning next to the numbers: the taskbar is usually along the
  // bottom (often with the clock and tray at bottom-right), and the window controls are at the
  // TOP RIGHT - so the bottom becomes the worst edge and the worst corner moves to top-right.
  function applyBehaviorPresetIdleRange(preset?: string) {
    if (preset === 'quiet') engine.setIdleRange(12000, 26000);
    else if (preset === 'lively') engine.setIdleRange(4500, 10000);
    else engine.setIdleRange(7500, 17000);
  }
  applyBehaviorPresetIdleRange('balanced');
  const isWindows = navigator.userAgent.includes('Windows');
  engine.setEdgePreference(
    isWindows
      ? { right: 1.2, left: 1.6, bottom: 0.2, top: 0.6, worstCorner: { x: 1, y: 0 } }
      : { right: 1.6, left: 1.15, bottom: 0.7, top: 0.25, worstCorner: { x: 0, y: 0 } },
  );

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
    kittenModel?: string;
    kittenCoat?: string;
    inputAvoidance?: boolean;
    autoEffects?: { enabled: boolean };
    /** The five sliders from 主界面. The engine reads these - see applyStatus. */
    personalityTraits?: Partial<Personality>;
    voice?: VoiceSettings;
  }

  /**
   * Bring the renderer in line with the Rust side's authoritative settings.
   *
   * Called at startup AND periodically (see the reconcile timer below), because the tray's
   * effects reach here as broadcast events and an event is a one-shot: if the webview is not in
   * a state to process it - the compositor suspends webviews it considers not worth drawing,
   * which is the same condition the frame watchdog exists for - the click is simply lost, and
   * the user sees "sometimes the tray menu needs clicking twice". Rust already holds the truth
   * and persists it, so the robust fix is to stop depending on the delivery of any one event
   * and reconcile against that truth instead.
   */
  function applyStatus(status: HostStatus): void {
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
    }
    if (status.kittenCoat) {
      currentKittenCoat = normalizeKittenCoat(status.kittenCoat);
      renderer.setKittenCoat?.(currentKittenCoat);
    }
    userCamera = status.camera;
    renderer.setCameraPreset?.(status.camera);
    applyRenderStyle(status.renderStyle);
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
    // catName/activeAgent ride the same argument: they also arrive as one-shot events
    // (set-cat-identity / set-active-agent), a dropped event left the perception snapshot
    // attributing the cat's state to a stale name for a whole reconcile period.
    catName = status.catName;
    activeAgent = status.activeAgent;
  }

  try {
    const status = await invoke<HostStatus>('get_status');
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
  });
  // The five trait sliders. These used to be persisted and broadcast and nothing more - the
  // management window said so in as many words ("行为引擎本身还没有消费它们"). The engine now
  // reads them: they move how long the cat rests, how fast it walks, how hard it chases a toy,
  // and how sleepy it has to be before it lies down.
  void listen<Partial<Personality>>('set-personality-traits', (event) => {
    engine.setPersonality(event.payload);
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
      // back rather than applying it.
      fx.setBubbleStyle(renderer.customBubbleStyle ?? {});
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
  let modelLoadingLocked = false;
  let switchLockUntil = 0;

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
    if (isModelLoad) modelLoadingLocked = true;
  }

  void listen<{ model: string; loading: boolean }>('kitten-model-loading', (event) => {
    const now = performance.now();
    if (event.payload.loading) {
      modelLoadingLocked = true;
      engine.clearIntent();
      engine.hold(16000, now, true);
      switchLockUntil = Math.max(switchLockUntil, now + 16000);
    } else {
      modelLoadingLocked = false;
      // Keep a calm 1.5s showcase pause right after the new model appears so it doesn't bolt away!
      switchLockUntil = now + 1500;
      engine.hold(1500, now, true);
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
    if (next !== currentKittenModel) lockForAppearanceSwitch(16000, true);
    currentKittenModel = next;
    renderer.setKittenModel?.(currentKittenModel);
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
  void listen<string>('set-render-style', (event) => {
    lockForAppearanceSwitch(event.payload === 'kitten' ? 16000 : 2500, event.payload === 'kitten');
    applyRenderStyle(event.payload);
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
  void listen<{ id: string }>('play-action', (event) => {
    markInteresting();
    const resolved = resolveActionAlias(event.payload.id);
    const ok = renderer.playAction?.(resolved) ?? false;
    if (!ok) dlog(`play-action: unknown clip ${event.payload.id}`);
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
    petPosition: () => engine.position,
    restoreCamera: () => renderer.setCameraPreset?.(userCamera),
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
  void listen<boolean>('auto-effects-enabled', event => {
    autoEffectsEnabled = event.payload;
    performanceGate.setEnabled(event.payload);
  });
  void listen<{ id: string; automatic?: boolean }>('perform', event => {
    performanceGate.play(event.payload.id, event.payload.automatic !== false);
  });
  void listen('perform-stop', () => performances.stop());

  // The cat's own surprises: every so often, while it is idle or strolling and nobody is playing with it, it picks one
  // of its set pieces on its own. Only with 自动特效 on, and through the same shared cooldown as an agent's surprise
  // (claim_auto_effect, which also logs it). The little toot is the everyday one; the big ones (zoomies, a kiss rush,
  // a tantrum, peeing or pooping at you) come round less often - every set piece is a surprise, not only the toot
  // ("原来的特效都是小惊喜"; the potty ones had never been seen, "拉屎和尿尿为啥没看到过").
  const MISCHIEF = {
    firstMin: [3, 6],
    everyMin: [8, 18],
    weights: { 'little-toot': 4, zoomies: 2, 'kiss-rush': 2, 'angry-claw': 1, 'pee-at-you': 1, 'poop-at-you': 1 },
  } as const;
  const minutes = ([lo, hi]: readonly [number, number]) => (lo + Math.random() * (hi - lo)) * 60_000;
  const pickMischief = () => {
    const entries = Object.entries(MISCHIEF.weights);
    let roll = Math.random() * entries.reduce((sum, [, w]) => sum + w, 0);
    for (const [id, w] of entries) if ((roll -= w) < 0) return id;
    return entries[0][0];
  };
  let nextMischiefAt = Date.now() + minutes(MISCHIEF.firstMin);
  setInterval(() => {
    if (!autoEffectsEnabled || Date.now() < nextMischiefAt) return;
    if ((engine.state !== 'idle' && engine.state !== 'wander') || engine.toy || performances.active || petting.enabled) return;
    nextMischiefAt = Date.now() + minutes(MISCHIEF.everyMin);
    const id = pickMischief();
    void invoke<boolean>('claim_auto_effect', { id }).then((ok) => { if (ok) performanceGate.play(id, true); }).catch(() => {});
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
  });
  void listen('clear-toy', () => {
    petting.setEnabled(false);
    engine.setPetting(false);
    engine.clearToy();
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

  // --- Healing rituals: treat feeding ("喂小鱼干"), cute moments, and desktop quick menu ---
  function feedTreat() {
    markInteresting();
    performances.stop();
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
      const next = nextKittenModel(currentKittenModel);
      currentKittenModel = next;
      lockForAppearanceSwitch(16000, true);
      renderer.setKittenModel?.(next);
      void invoke('set_kitten_model', { model: next }).catch(() => {});
      const spec = KITTEN_MODELS.find((item) => item.id === next);
      if (spec) fx.say(`正在切换为「${spec.name}」…`, 2600, null);
      return;
    }
    if (action === 'kitten-exit') {
      tryKitten = false;
      void invoke('set_render_style', { style: 'voxel' });
      return;
    }
    if (action === 'feed') { feedTreat(); return; }
    if (action === 'cute') { doCuteMoment(); return; }
    if (action === 'open-home') { void invoke('open_management', { route: 'home' }).catch(() => {}); return; }
    if (action === 'pose-belly') {
      performances.stop();
      renderer.playAction?.('belly-up');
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
      renderer.playAction?.('curled-sleep');
      renderer.playExpression?.('闭眼休息', 5000);
      lastPurrAt = performance.now() + 1800;
      if (renderer.activeStyle !== 'kitten') fx.say('蜷成一团小毛球打个盹…呼噜…', 2800, null);
      return;
    }
    if (action === 'pose-groom') {
      performances.stop();
      const clip = Math.random() < 0.5 ? 'groom-paw' : 'wash-face';
      renderer.playAction?.(clip);
      renderer.playExpression?.('温柔', 3200);
      fx.say(clip === 'groom-paw' ? '舔舔粉色小肉垫，香香的～' : '洗洗小脸，要做最精致的奶猫～', 2600, null);
      return;
    }
    if (action === 'toggle-sfx') {
      const next: VoiceSettings = { ...currentVoiceSettings, sfx: !currentVoiceSettings.sfx };
      currentVoiceSettings = next;
      voice.set(next);
      void invoke('set_voice_settings', { settings: next }).catch(() => {});
      if (next.sfx) {
        voice.meow();
        fx.say('呼噜声和奶猫叫声已开启～', 2400, null);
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
      fx.say('全局 3D 逗猫棒上线！全桌面挥动鼠标小猫就会追着扑腾啦～', 2800, null);
    } else if (renderer.activeStyle === 'kitten' && action === 'yarn') {
      fx.say('毛线球来啦！按住鼠标可蓄力甩飞哦～', 2400, null);
    } else if (renderer.activeStyle === 'kitten' && action === 'laser') {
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
  void listen('do-cute', () => doCuteMoment());

  // Gentle 1-minute companionship ticker while visible + warm time-of-day greeting once after startup
  setInterval(() => {
    if (tier !== 'dormant') bumpCompanionStats({ minutes: 1 });
  }, 60_000);
  setTimeout(() => {
    if (tier !== 'dormant' && !fx.speaking && !performances.active) {
      renderer.playExpression?.('温柔', 3200);
      fx.say(pickTimeGreeting(new Date().getHours(), catName), 3400, null);
    }
  }, 3800);

  // Right-click on the cat opens the warm frosted-glass desktop quick menu
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    if (renderer.hitTest(point) || wasHit) {
      quickMenu.open(point, {
        petting: petting.enabled,
        activeToy: engine.toy?.kind ?? null,
        accessory: currentAccessoryId,
        catName,
        renderStyle: renderer.activeStyle,
        sfxEnabled: currentVoiceSettings.sfx,
      });
    } else {
      quickMenu.close();
    }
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
    // Aim comes from the pointer's recent travel, so a flick throws the ball the way you
    // flicked it. Sampled here rather than from the relayed cursor for the same latency reason
    // the drag path documents below.
    if (isChargingToy) {
      const at = { x: event.clientX, y: event.clientY };
      if (lastAimSample) {
        aim = { x: at.x - lastAimSample.x, y: at.y - lastAimSample.y };
      }
      lastAimSample = at;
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
  // Double-click is the deliberate "hello" gesture: a head bump, a burst of hearts and a
  // short line. Distinct from a click-drag (pick the cat up) and from hovering (it notices
  // you), so all three gestures mean different things instead of competing.
  window.addEventListener('dblclick', () => {
    if (petting.enabled) return;
    if (!isCaptured || !wasHit) return;
    renderer.playAction?.('head-bump');
    renderer.playExpression?.('撒娇', 2600);
    const head = renderer.headScreenPoint?.();
    if (head) fx.hearts(head.x, head.y, 6);
    lastAffectionLine = pickAffectionLine(lastAffectionLine);
    voice.meow(Math.random() < 0.5 ? 'purr_meow' : 'tender');
    fx.say(lastAffectionLine, 2100, null);
    lastTapBubbleAt = performance.now();
    bumpCompanionStats({ pets: 1 });
    engineRecorder.record({ type: 'click_on_pet', at: performance.now(), position: cursor ?? { x: 0, y: 0 } });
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
    } else if (!dragMoved && now - dragStartedAt < 280) {
      // Tactile single-tap interaction (zero accidental drag twitch, restrained bubble frequency).
      fx.tapRipple?.(tapPoint.x, tapPoint.y);
      const hitPart = renderer.boopAt?.(tapPoint);
      const head = renderer.headScreenPoint?.() ?? tapPoint;
      const canTalk = now - lastTapBubbleAt >= 4500;
      if (hitPart === 'nose') {
        renderer.playAction?.('pet-head');
        renderer.playExpression?.('开心', 2200);
        fx.hearts(head.x, head.y, 3);
        voice.meow(Math.random() < 0.5 ? 'trill' : 'tiny_peep');
        if (canTalk) {
          const lines = ['呼噜呼噜～', '摸摸头最舒服啦～', '喵～我在呢'];
          fx.say(lines[Math.floor(Math.random() * lines.length)], 1900, null);
          lastTapBubbleAt = now;
        }
        bumpCompanionStats({ pets: 1 });
      } else if (hitPart === 'paw') {
        renderer.playAction?.('curious-tilt');
        renderer.playExpression?.('好奇', 2000);
        fx.hearts(tapPoint.x, tapPoint.y - 12, 2);
        if (canTalk) {
          fx.say('哎呀，尾巴可不能乱戳哦～', 1900, null);
          lastTapBubbleAt = now;
        }
        bumpCompanionStats({ pets: 1 });
      } else if (hitPart) {
        renderer.playAction?.('purr-settle');
        renderer.playExpression?.('温柔', 2000);
        fx.hearts(head.x, head.y, 2);
        lastPurrAt = now + 400;
        bumpCompanionStats({ pets: 1 });
      }
    }
  });
  window.addEventListener('blur', () => { petting.release(); quickMenu.close(); });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (quickMenu.isOpen) { quickMenu.close(); return; }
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
      // the realistic cat's legs set its pace (a small one strolls, it does not skate); the voxel cat's legs follow any
      const pace = renderer.locomotionPace?.();
      engine.setPace(pace ? Math.min(1, pace / DEFAULT_WANDER_SPEED) : 1);
      // Dual-zone global foxtail wand in kitten mode:
      // - When wand is close (<= 215px): hold engine in place so native 3D CatToyGame plays.
      // - When wand moves far (> 215px): let life-engine chase the global wand across the whole desktop!
      const wandPt = engine.toy?.kind === 'feather' ? (cursor ?? engine.toy.position) : null;
      const nativeKittenWand =
        renderer.activeStyle === 'kitten'
        && engine.toy?.kind === 'feather'
        && wandPt != null
        && Math.hypot(wandPt.x - engine.position.x, wandPt.y - engine.position.y) <= 215;
      if (nativeKittenWand && engine.state !== 'dragged') {
        engine.hold(320, now, false);
      }
      // Fluffy Live2D kitten stays cozy where you placed it (no walking, no toys) and lets you pet directly!
      if (stationary(renderer.activeStyle)) {
        engine.setAvoidRadius(0);
        if (engine.toy && engine.toy.kind !== 'pet') {
          engine.clearToy();
          void emit('play-mode', { kind: null });
        }
        if (engine.state !== 'dragged') engine.hold(2000, now, false);
      }
      const input = inputAvoidanceEnabled && now - focusedInputSeenAt < 2000 ? focusedInput : null;
      engine.setProtectedRegions(inputProtectedRegions(input, workArea,
        renderer.screenExtent?.() ?? { above: 120, below: 20, halfWidth: 80 }));
      engine.setNaturalWander(renderer.activeStyle === 'kitten');
      engine.setSprintPace(renderer.sprintPace?.() ?? null);
      // Lock cat completely in place while switching model or showcasing fresh coat/style from the box!
      const switchLocked = modelLoadingLocked || now < switchLockUntil;
      if (switchLocked) {
        engine.hold(modelLoadingLocked ? 2000 : Math.max(200, switchLockUntil - now), now, true);
      }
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
      // Render full-desktop physical toys (global foxtail wand, true 3D wool yarn ball scaled with cat, optical laser)
      const liveCatWidthPx = (renderer.screenExtent?.().halfWidth ?? 168) / 0.36;
      desktopToys.render(
        deltaSeconds,
        snapshot.toy as Parameters<typeof desktopToys.render>[1],
        cursor,
        snapshot.position,
        renderer.activeStyle === 'kitten' && !yieldingToInput,
        { catWidthPx: liveCatWidthPx, aim },
      );
      const clip = renderer.playingAction?.id;
      if (clip && lastVoicedClip !== clip) {
        if (clip === 'meow') voice.meow();
        else if (clip === 'greeting' || clip === 'head-bump') voice.meow('trill');
        else if ((clip === 'hop-catch' || clip === 'pounce') && Math.random() < 0.5) voice.meow('chirp');
        else if (clip === 'startle' && Math.random() < 0.45) voice.meow('grumble');
      }
      lastVoicedClip = clip;
      const affection = petting.tick(cursor, touched, now);
      // purring while a hand is on it, and a little after
      if (affection || strokedInPassing) lastPurrAt = now;
      voice.purr(now - lastPurrAt < 1200);
      // the paw lands on the toy a beat after the swat starts (life-engine toySwatWindupMs)
      if ((snapshot as { batted?: boolean }).batted) {
        const toyAtBat = snapshot.toy;
        const dirX = toyAtBat ? toyAtBat.position.x - snapshot.position.x : 1;
        const dirY = toyAtBat ? toyAtBat.position.y - snapshot.position.y : 0;
        setTimeout(() => {
          voice.tap();
          if (toyAtBat) desktopToys.onCatBat(toyAtBat.position.x, toyAtBat.position.y, dirX, dirY);
        }, 170);
        if (toyAtBat?.kind === 'laser') {
          renderer.playAction?.('pounce');
          engine.hold(560, now, true);
          setTimeout(() => renderer.playExpression?.('疑惑', 1800), 620);
        } else if (toyAtBat?.kind === 'feather') {
          renderer.playAction?.('hop-catch');
          renderer.playExpression?.('开心', 1400);
          engine.hold(500, now, true);
        } else if (toyAtBat?.kind === 'yarn') {
          renderer.playAction?.('toy-swat');
          renderer.playExpression?.('好奇', 1100);
        }
      }
      if (affection) {
        // Keep the belly pose while stroking it; do not interrupt the roll with a standing clip.
        if (affection.clip && renderer.playingAction?.id !== 'belly-up') renderer.playAction?.(affection.clip);
        renderer.playExpression?.(affection.expression, 2000);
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
        if (!renderer.playingAction) renderer.playAction?.('curled-sleep');
      } else if (wasAsleep && !petting.enabled) {
        // Waking up is a beat of its own. A cat that snaps from curled to walking looks
        // teleported; one that stretches first reads as having just got up.
        renderer.playAction?.('stretch-front');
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
          if (reaction?.kind === 'stroke' && (renderer.activeStyle === 'realistic' || renderer.activeStyle === 'kitten' || stationary(renderer.activeStyle)) && moved > 0.5) {
            // Direct effortless petting: moving the pointer back and forth across the kitten makes it lean in,
            // squint in pure bliss, and purr - no separate "pet mode" toggle required!
            hoverStrokeUntil = now + 950;
            renderer.playExpression?.(reaction.expression, 2200);
            if (stationary(renderer.activeStyle) && now >= pointerReactionUntil + 1400) {
              const head = renderer.headScreenPoint?.();
              if (head) fx.hearts(head.x, head.y, 2);
              bumpCompanionStats({ pets: 1 });
            }
            pointerReactionUntil = now + 250;
          } else if (reaction?.kind === 'notice') {
            // Ordinary attention can acknowledge an approaching pointer.
            const movingHand = (renderer.activeStyle === 'realistic' || renderer.activeStyle === 'kitten' || stationary(renderer.activeStyle)) && strokeDistance > 24;
            if (!movingHand) {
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

      // --- toy play: stalk, spring, rear up ---------------------------------------------
      const toyNow = snapshot.toy;
      if (toyNow && !nativeKittenWand && snapshot.state === 'play_toy' && now >= toyReactionUntil && !performances.active) {
        const reaction = pickToyReaction({
          kind: toyNow.kind,
          distance: Math.hypot((snapshot.target ?? toyNow.position).x - snapshot.position.x,
            (snapshot.target ?? toyNow.position).y - snapshot.position.y),
          toySpeed: Math.hypot(toyNow.velocity.x, toyNow.velocity.y),
          held: toyNow.held,
          playingClip: renderer.playingAction?.id,
        });
        if (reaction) {
          if (reaction.clip) renderer.playAction?.(reaction.clip);
          // the rush of air as it leaves the floor (realistic-play POUNCE.windup; the voxel clips' own take-off)
          const takeOff = reaction.clip === 'pounce' ? (renderer.activeStyle === 'realistic' ? 1350 : 1200)
            : reaction.clip === 'hop-catch' ? 450 : null;
          if (takeOff != null) setTimeout(() => voice.whoosh(), takeOff);
          toyReactionUntil = now + reaction.cooldownMs;
        }
      }

      // Anything that follows the cat - tracked speed lines, a speech bubble - is re-anchored
      // here, once a frame, from the cat's real screen position.
      fx.anchorEffects(snapshot.position.x, snapshot.position.y);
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
        // Only clips that need the legs pin the cat. A tail flick or a glance can happily play
        // while it keeps walking, and holding for those would make it stop for no visible reason.
        if (!playing.legFree) engine.hold(playing.remainingMs, now, true);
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
        const json = JSON.stringify([status.scale, status.skin, status.accessory, status.camera, status.avoidRadius, status.renderStyle, status.kittenModel, status.kittenCoat, status.inputAvoidance]);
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
