import { tearsOf } from './human-fabric.ts';
import {
  getModelSyncStatus,
  initModelAssets,
  onModelsSynced,
  resolveModelAssetUrl,
  triggerModelSyncNow,
  type ModelSyncStatus,
} from './model-assets.ts';
import { resetSharedWardrobeAtlases } from './silk/wardrobe.ts';
import { resetSharedMeshKnitTexture } from './human-toon-shader.ts';
// Management window ("主界面"): the tray's primary entry point. Talks to the same
// Rust-side state (TrayState in src-tauri/src/lib.rs) as the tray menu, via commands +
// events, so changing something here updates the tray's checkmarks and vice versa.
// Product controls stay available in release builds; diagnostic tools are development-only.
import './management.css';
import {language, setupLanguage, uiText} from './ui/language.ts';
setupLanguage();
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { listen, emit } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { TaskStore } from '../../../packages/contracts/src/index.mjs';
// The renderer owns the viewing-angle catalogue and skins.json owns the theme catalogue;
// importing both here rather than re-listing them keeps this window from drifting out of sync
// with what the companion window can actually render.
import { CAMERA_PRESETS } from './rig/cameras.ts';
import {
  DEFAULT_KITTEN_COAT,
  DEFAULT_KITTEN_MODEL,
  KITTEN_COAT_GROUPS,
  KITTEN_COATS,
  KITTEN_MODELS,
  normalizeKittenCoat,
  normalizeKittenModel,
  rgbCss,
  type KittenModelId,
} from './data/kitten-catalogue.ts';
import { computeBondTier, loadCompanionStats, type CompanionStats } from './companion/healing.ts';
import skinCatalogue from './data/skins.json';
import actionCatalogue from './data/actions.json';
import { BUILT_IN_EXPRESSIONS } from './rig/art.ts';
import { ASSETS_README } from './rig/custom-assets.ts';
import { agentChip, agentLook, agentMark, uiIcon, type AgentLook, type IconName } from './ui/icons.ts';
import { resolveAgentHost } from './ui/agent-hosts.ts';
import {
  DEFAULT_HUMAN_MODEL,
  HUMAN_CONFIG_CATEGORIES,
  HUMAN_MODELS,
  findHumanModel,
  normalizeHumanModel,
  type HumanConfigCategory,
  type HumanLookGroup,
  type HumanModelId,
  type HumanModelSpec,
} from './data/human-catalogue.ts';
import {
  HOSIERY_DESIGN_NAMES,
  HOSIERY_PATTERN_NAMES,
  HOSIERY_PRESETS,
  HOSIERY_PRESET_BY_ID,
  DEFAULT_HOSIERY_PRESET_BY_MODEL,
  denierForDensity,
  glossPctForGloss,
  type HosieryPreset,
} from './data/hosiery-presets.ts';
import { HumanPreview } from './human-preview.ts';
import { HUMAN_ACTIONS } from './human-rig-animator.ts';
import { HUMAN_ULTIMATES } from './fx/human-ultimate-fx.ts';
import {
  ABSTRACT_ACTIONS,
  resolveCompanionAction,
  type AbstractActionId,
} from './anim/companion-actions.ts';
import './studio.css';
import type { LookTarget } from './human-contact.ts';
import { setSheet, setupStudio, notify } from './ui/studio.ts';
import { sceneKey } from './ui/studio-scene.ts';
import { fxMusic } from './fx/fx-music.ts';
import { setupCatPreview, type CatPreviewController } from './ui/cat-preview.ts';
import healthPlan from '../../../integrations/skills/lingxi-health/assets/plan.json';
import homeCatUrl from '../../site/public/cats/lingxi.webp';
import catAvatarUrl from './assets/app-icon.png';
// The MCP tool table is rendered from the server package's own catalogue rather than typed into
// management.html, so the page cannot describe a tool surface that does not exist - which is
// precisely what it did before: six invented tool names under a heading announcing that no MCP
// server had been written, while packages/mcp-server was serving thirteen real ones.
// packages/mcp-server/test/catalogue.test.mjs pins the catalogue to the live definitions.
import { catalogue as MCP_TOOLS } from '../../../packages/mcp-server/src/catalogue.mjs';

type CompanionForm = 'cat' | 'human';
const HUMAN_LOOKS_STORAGE_KEY = 'lingxi.human.looks.v1';

let activeKittenModel: KittenModelId = DEFAULT_KITTEN_MODEL;
let activeKittenCoat = DEFAULT_KITTEN_COAT;
let activeKittenCoatGroup = '全部';
let kittenAvailability = 'missing-pack';
let hasModelE = true;
let companionForm: CompanionForm = 'cat';
let companionName = '灵犀';
let humanNames: Record<string, string> = {};
let humanLines: Record<string, string[]> = {};
let activeHumanModel: HumanModelId = DEFAULT_HUMAN_MODEL;
let activeHumanConfigCategory: HumanConfigCategory = 'wardrobe';
let activeHumanLooks: Record<string, Record<string, string>> = loadHumanLooks();
let catPreview: CatPreviewController | null = null;
/** One lazily-created 3D preview per stage element (shared stage and expanded view). */
const humanPreviews = new Map<string, HumanPreview>();
function loadHumanLooks(): Record<string, Record<string, string>> {
  try {
    const raw = localStorage.getItem(HUMAN_LOOKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Record<string, string>>) : {};
  } catch {
    return {};
  }
}

function saveHumanLooks(): void {
  try {
    localStorage.setItem(HUMAN_LOOKS_STORAGE_KEY, JSON.stringify(activeHumanLooks));
  } catch {
    // storage quota / private mode: the look still applies for this session
  }
}

function currentHuman(): HumanModelSpec {
  return findHumanModel(activeHumanModel);
}

/** 当前角色生效的台词：优先用 Agent/用户写入的 humanLines 设置，否则回落到 skill 里的默认文案。 */
function currentHumanLines(human: HumanModelSpec = currentHuman()): readonly string[] {
  const custom = humanLines[human.id];
  return Array.isArray(custom) && custom.length > 0 ? custom : human.lines;
}

function resolvedPreset(human: HumanModelSpec): HosieryPreset {
  const saved = activeHumanLooks[human.id]?.hosieryPreset;
  return (saved ? HOSIERY_PRESET_BY_ID[saved] : undefined)
    ?? HOSIERY_PRESET_BY_ID[DEFAULT_HOSIERY_PRESET_BY_MODEL[human.id] ?? 'p0']
    ?? HOSIERY_PRESETS[0];
}

/** Preset-driven defaults for the fine-tune controls when the user never touched them. */
function presetControlDefault(group: HumanLookGroup, preset: HosieryPreset): string | null {
  switch (group.id) {
    case 'knitPattern': return HOSIERY_PATTERN_NAMES[preset.pattern];
    case 'cuffDesign': return HOSIERY_DESIGN_NAMES[preset.design];
    case 'hosieryDenier': return String(denierForDensity(preset.density));
    case 'hosieryGloss': return String(glossPctForGloss(preset.gloss));
    case 'hosieryPreset': return preset.id;
    default: return null;
  }
}

function humanLookOption(human: HumanModelSpec, group: HumanLookGroup): string {
  const saved = activeHumanLooks[human.id]?.[group.id];
  if (saved == null) {
    if (group.category === 'hosiery') {
      const derived = presetControlDefault(group, resolvedPreset(human));
      if (derived && (!group.options || group.options.some((o) => o.id === derived))) return derived;
    }
    return group.defaultOption;
  }
  if (group.kind === 'pills' && group.options) {
    return group.options.some((option) => option.id === saved) ? saved : group.defaultOption;
  }
  return saved;
}

function currentHumanLookMap(human: HumanModelSpec = currentHuman()): Record<string, string> {
  const result: Record<string, string> = {tears:activeHumanLooks[human.id]?.tears ?? '[]',cuffHeights:activeHumanLooks[human.id]?.cuffHeights??''};
  for (const group of human.looks) {
    result[group.id] = humanLookOption(human, group);
  }
  return result;
}

function syncStageEnvironmentVisuals(looks: Record<string, string>): void {
  const stageBg = looks.stageBg || 'starlight';
  const lightbox = document.getElementById('hero-lightbox-dialog');
  if (lightbox) lightbox.dataset.stageBg = stageBg;
}

function broadcastHumanLooks(human: HumanModelSpec): void {
  const looks = currentHumanLookMap(human);
  updateSceneTools();
  syncStageEnvironmentVisuals(looks);
  for (const preview of humanPreviews.values()) {
    if (preview.modelId === human.id) preview.applyLooks(looks);
  }
  void invoke('set_human_looks', { model: human.id, looks }).catch(() => {});
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return hex;
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
function kittenHint() {
  if (kittenAvailability === 'missing-chrome') return '需安装 Chrome 并支持 WebGPU';
  if (kittenAvailability !== 'available') return '未安装本地模型包';
  return `${KITTEN_MODELS.length} 种体型 · ${KITTEN_COATS.length} 种花色`;
}

const HUMAN_STATE_LABELS: Record<string, string> = {
  idle: '安静陪着你',
  play_toy: '正玩得开心',
  wander: '在附近走走',
  follow_cursor: '跟着你的光标',
  dragged: '被你拉着呢',
  ai_directed: '听你的安排',
};

/** Inline CSS variables written by applyFormTheme; cleared when back on the default cat theme. */
const THEME_VARIABLES = [
  '--bg', '--sidebar', '--card', '--surface', '--ink', '--muted',
  '--accent', '--accent-hover', '--accent-soft', '--accent-ink', '--accent-strong',
  '--border', '--border-strong', '--state-ink',
  '--accent-shadow', '--accent-shadow-strong', '--accent-ring', '--accent-border', '--hover-tint', '--topbar-bg',
  '--hero-from', '--hero-via', '--hero-to', '--hero-base',
];

function setCompanionForm(value: string | null | undefined): void {
  const next: CompanionForm = import.meta.env.LINGXI_PRIVATE_MODELS && value === 'human' ? 'human' : 'cat';
  companionForm = next;
}

function setHumanModel(value: string | null | undefined): void {
  activeHumanModel = normalizeHumanModel(value);
}

function applyFormTheme(): void {
  const root = document.documentElement;
  root.dataset.form = companionForm;
  for (const name of THEME_VARIABLES) root.style.removeProperty(name);
  if (companionForm !== 'human') {
    root.style.removeProperty('--companion-accent');
    root.style.removeProperty('--companion-glow');
    return;
  }
  const theme = currentHuman().theme;
  root.style.setProperty('--companion-accent', theme.accent);
  root.style.setProperty('--companion-glow', hexToRgba(theme.accent, 0.22));
}

type Trait = 'independence' | 'curiosity' | 'gentleness' | 'playfulness' | 'sleepiness';
type PersonalityTraits = Record<Trait, number>;
type BehaviorPreset = 'quiet' | 'balanced' | 'lively';

interface Status {
  voice?: VoiceSettings;
  scale: number;
  visible: boolean;
  mode: string;
  catName: string;
  catPersonality: string;
  activeAgent: string;
  knownAgents: string[];
  accessibilityTrusted: boolean;
  personalityTraits: PersonalityTraits;
  behaviorPreset: BehaviorPreset;
  knownBehaviorPresets: BehaviorPreset[];
  avoidRadius: number;
  skin: string;
  camera: string;
  renderStyle?: string;
  kittenModel?: string;
  kittenCoat?: string;
  kittenAvailability?: string;
  kittenModelE?: boolean;
  form?: string;
  humanModel?: string;
  humanNames?: Record<string, string>;
  humanLines?: Record<string, string[]>;
  humanLooks?: Record<string, Record<string, string>>;
  autoEffects?: { enabled: boolean };
}

/** Mirrors src-tauri's `TaskEvent` struct / packages/contracts' `TaskEvent` interface. */
interface TaskEvent {
  schemaVersion: 1;
  provider: string;
  sourceId: string;
  taskId: string;
  eventId: string;
  state: string;
  sequence: number;
  observedAt: number;
  summary?: string;
}

/** Shape of what main.ts pushes via report_perception - see
 *  packages/perception-contract's PerceptionSnapshot. Every field optional: the companion
 *  window may not have reported yet (first couple of seconds after launch), or the whole
 *  object may still be `{}`. */
interface PerceptionSnapshot {
  petState?: string;
  mode?: string;
  activity?: {
    idleMs: number | null;
    cursorNearPetMs: number;
    clicksOnPet: number;
    dragCount: number;
  };
  growth?: {
    engagementScore: number;
    lifetimeInteractionCount: number;
  };
}

const QUICK_ACTIONS = [
  { id: 'paw-wave', label: '打招呼' },
  { id: 'nod-yes', label: '点头' },
  { id: 'shake-head', label: '摇头' },
  { id: 'spin', label: '转圈' },
  { id: 'bow', label: '鞠躬' },
  { id: 'cheer', label: '欢呼' },
  { id: 'belly-up', label: '翻肚皮' },
  { id: 'stretch-front', label: '伸懒腰' },
  { id: 'knead', label: '踩奶' },
  { id: 'yawn', label: '打哈欠' },
  { id: 'shake-fur', label: '抖抖毛' },
  { id: 'loaf', label: '揣手手' },
  { id: 'lick-paw', label: '舔爪爪' },
  { id: 'hop-catch', label: '起跳' },
] as const;

const PERFORMANCES = [
  { id: 'angry-claw', name: '愤怒抓屏', description: '炸毛连抓震屏' },
  { id: 'kiss-rush', name: '飞奔亲亲', description: '飞奔贴贴冒心' },
  { id: 'zoomies', name: '半夜暴走', description: '满屏疾跑一圈' },
  { id: 'pee-at-you', name: '恶作剧尿尿', description: '刨沙留一小滩水' },
  { id: 'poop-at-you', name: '恶作剧拉屎', description: '留便便再埋沙' },
] as const;

const KITTEN_MODEL_BRIEF: Record<string, string> = {
  lingxi: '蓬松幼猫 · 招牌',
  a: '纤细短毛',
  b: '圆润短毛',
  c: '丝滑长毛大尾',
  e: '狸花加白短毛',
};

const CAMERA_BRIEF: Record<string, string> = {
  'look-up': '抬头对视',
  'eye-level': '正面平视',
  game: '3/4 经典',
  shoulder: '略俯视',
  overhead: '高空全局',
  auto: '随动切换',
};

const PET_STATE_LABELS: Record<string, string> = {
  idle: '安静待着',
  play_toy: '玩玩具中',
  wander: '四处走走',
  follow_cursor: '追着光标玩',
  dragged: '被抓着呢',
  ai_directed: '被建议引导中',
};

const TASK_STATE_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  blocked: '卡住了',
  needs_input: '等你回答',
  needs_approval: '等你批准',
  completed: '✓ 完成',
  failed: '✗ 失败',
  cancelled: '已取消',
};

function setupNav() {
  const navButtons = document.querySelectorAll<HTMLButtonElement>('.nav-item');
  const titles: Record<string, string> = {
    home: '主页', journal: '陪伴动态', agent: 'AI 联动', personality: '性格', play: '互动', appearance: '装扮', settings: '设置',
  };
  function showPage(pageName: string) {
    setSheet(pageName);
    navButtons.forEach((button) => {
      const active = button.dataset.page === pageName;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelectorAll<HTMLElement>('.page').forEach((page) => {
      page.classList.toggle('active', page.id === `page-${pageName}`);
    });
    const title = document.getElementById('page-title');
    if (title) title.textContent = uiText(titles[pageName] ?? '灵犀');
    window.dispatchEvent(new Event('lingxi-page-change'));
  }
  setupStudio(showPage);
  showPage("home");
  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => showPage(btn.classList.contains('active') ? 'home' : btn.dataset.page ?? 'home'));
  });
  // `page` or `page:panel`, sent by POST /control {"openManagement": ...} - the Claude Code plugin
  // uses `agent:claude` right after installing the app, so the first thing the user sees is where
  // Claude is connected. Validated on the Rust side; unknown names are simply ignored here.
  const navigate = (route: string) => {
    const [page, panel] = route.split(':');
    if (page === 'home' && panel === 'journal') return showPage('journal');
    if (!titles[page]) return;
    showPage(page);
    if (!panel) return;
    const target = document.querySelector<HTMLElement>(`[data-agent-panel="${CSS.escape(panel)}"]`);
    target?.classList.add('open');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const initial = (window as { __LINGXI_ROUTE__?: string }).__LINGXI_ROUTE__;
  if (initial) requestAnimationFrame(() => navigate(initial));
  void listen<string>('management-navigate', (event) => navigate(event.payload)).catch(() => {});
  document.getElementById('home-agent-summary')?.addEventListener('click', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>('.home-agent-row');
    if (row) {
      const target = row.dataset.agentTarget;
      if (!target) return;
      showPage('agent');
      const panel = document.querySelector<HTMLElement>(`[data-agent-panel="${target}"]`);
      panel?.classList.add('open');
      panel?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });
}

function renderCompanionStats(stats: CompanionStats) {
  const tier = computeBondTier(stats);
  const badge = document.getElementById('home-bond-badge');
  if (badge) badge.textContent = `Lv.${tier.level} · ${tier.title}`;
  const setText = (id: string, value: number) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setText('metric-days', stats.daysTogether);
  setText('metric-minutes', stats.todayMinutes);
  setText('metric-treats', stats.totalTreats);
  setText('metric-pets', stats.totalPets);
}

function showHomeResult(msg: string) {
  const result = document.getElementById('home-play-result');
  if (result) result.textContent = msg;
}

function renderHomeQuickActions() {
  const container = document.getElementById('home-quick-actions');
  if (!container) return;
  container.replaceChildren();
  const add = (
    className: 'home-play-button' | 'home-action-pill',
    icon: IconName,
    label: string,
    onClick: () => void | Promise<void>,
  ) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${className} icon-btn`;
    button.innerHTML = `${uiIcon(icon)}<span>${escapeHtml(label)}</span>`;
    button.addEventListener('click', () => { void Promise.resolve(onClick()).catch(() => {}); });
    container.append(button);
  };
  if (companionForm === 'human') {
    const human = currentHuman();
    add('home-play-button', 'sparkles', '打个招呼', async () => {
      const resp = resolveCompanionAction('human', 'greet', human.id);
      await invoke('play_action', { id: 'greet' }).catch(() => {});
      humanPreviews.get('home-portrait-stage')?.playAction(resp.clip);
      showHomeResult(resp.line ?? human.greeting);
    });
    add('home-action-pill', 'heart', '卖个萌', async () => {
      const resp = resolveCompanionAction('human', 'cute', human.id);
      await invoke('play_action', { id: 'cute' }).catch(() => {});
      humanPreviews.get('home-portrait-stage')?.playAction(resp.clip);
      humanPreviews.get('home-portrait-stage')?.playExpression(resp.expression, resp.expressionMs);
      showHomeResult(resp.line ?? `${human.name}朝你俏皮眨了眨眼～`);
    });
    return;
  }
  add('home-play-button', 'fish', '喂鱼干', async () => {
    await emit('feed-treat', {});
    showHomeResult('喂了一口小鱼干');
  });
  add('home-action-pill', 'feather', '逗猫棒', async () => {
    try {
      await invoke('set_toy', { kind: 'feather' });
      showHomeResult('逗猫棒已就位');
    } catch (error) {
      showHomeResult(`未能开启：${String(error)}`);
    }
  });
  add('home-action-pill', 'yarn', '毛线球', async () => {
    try {
      await invoke('set_toy', { kind: 'yarn' });
      showHomeResult('毛线球已抛出');
    } catch (error) {
      showHomeResult(`未能开启：${String(error)}`);
    }
  });
  add('home-action-pill', 'sparkles', '卖个萌', async () => {
    await emit('do-cute', {});
    showHomeResult('正在卖萌');
  });
}

function updateSceneTools() {
  const hidden = companionForm !== 'human';
  document.getElementById('scene-tools')!.hidden = hidden;
  if (hidden) {
    document.getElementById('scene-actions')!.hidden = true;
    document.getElementById('scene-toggle')?.setAttribute('aria-expanded', 'false');
  }
  document.querySelector<HTMLButtonElement>('#scene-undo')!.disabled = !tearsOf(currentHumanLookMap().tears).length;
  document.getElementById('scene-shoes')!.hidden = !currentHuman().looks.some(group => group.id === 'shoes');
  const shoesBtn = document.getElementById('scene-shoes')!;
  const label = shoesBtn.querySelector('span');
  const text = currentHumanLookMap().shoes === 'off' ? '穿鞋' : '脱鞋';
  if (label) label.textContent = text;
  else shoesBtn.textContent = text;
}

function renderHomeHero() {
  updateSceneTools();
  const human = companionForm === 'human';
  document.getElementById('pet-expand-preview')!.hidden = human;
  document.getElementById('home-portrait-stage')!.hidden = !human;
  document.getElementById('camera-section')!.hidden = human;
  document.getElementById('human-camera-section')!.hidden = !human;
  if (!human) catPreview?.setAppearance(activeKittenModel, activeKittenCoat);
  catPreview?.setActive(!human);
  renderHomeQuickActions();
  const treatsLabel = document.getElementById('metric-treats-label');
  if (treatsLabel) treatsLabel.textContent = human ? '投喂' : '鱼干';
}

function setupHomeHero() {
  const cat = document.getElementById('home-cat-image') as HTMLImageElement | null;
  if (cat) cat.src = homeCatUrl;
  document.getElementById('play-feed-treat')?.addEventListener('click', () => void emit('feed-treat', {}));
  document.getElementById('play-do-cute')?.addEventListener('click', () => void emit('do-cute', {}));

  const actionGrid = document.getElementById('quick-actions-grid');
  if (actionGrid) {
    actionGrid.replaceChildren(
      ...QUICK_ACTIONS.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'action-chip';
        btn.textContent = item.label;
        btn.addEventListener('click', () => {
          void invoke('play_action', { id: item.id }).catch(() => {});
        });
        return btn;
      }),
    );
  }

  renderCompanionStats(loadCompanionStats());
  void listen<CompanionStats>('companion-stats', (event) => renderCompanionStats(event.payload)).catch(() => {});
}

function setupAccordion() {
  document.querySelectorAll<HTMLButtonElement>('.accordion-header').forEach((header) => {
    header.addEventListener('click', () => {
      header.closest('.accordion-item')?.classList.toggle('open');
    });
  });
  // Open Claude's panel by default so "一键接入" is visible
  // without an extra click, matching docs/18 §6.2's own mockup ("默认全部折叠、展开一个").
  document.querySelector('[data-agent-panel="claude"]')?.classList.add('open');
  document.querySelectorAll<HTMLButtonElement>('[data-agent-guide]').forEach((button) => {
    button.addEventListener('click', async () => {
      const host = resolveAgentHost(button.dataset.agentGuide ?? '');
      if (!host) return;
      try {
        await openUrl(`https://github.com/dushaobindoudou/lingxi/tree/main/integrations/hosts/${host}`);
      } catch (error) {
        const result = button.closest('.accordion-body')?.querySelector<HTMLElement>('[data-guide-result]');
        if (result) {
          result.textContent = `打开接入说明失败：${String(error)}`;
          result.hidden = false;
        }
      }
    });
  });
}

// Two separate button groups show the same "current size" - the global top bar (every
// page) and the 外观 page's own, larger control.
const SIZE_BUTTON_GROUPS = ['#topbar-sizes button', '#size-options button'];

function setActiveSizeButton(scale: number) {
  for (const selector of SIZE_BUTTON_GROUPS) {
    document.querySelectorAll<HTMLButtonElement>(selector).forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.scale) === scale);
    });
  }
}

function setVisibilityButtonLabel(visible: boolean) {
  const btn = document.getElementById('toggle-visibility');
  if (!btn) return;
  const label = btn.querySelector('span');
  if (label) label.textContent = visible ? '隐藏形象' : '显示形象';
  else btn.textContent = visible ? '隐藏形象' : '显示形象';
}

function setIdentityFields(name: string, personality: string) {
  const personalityInput = document.getElementById('cat-personality-input') as HTMLTextAreaElement | null;
  if (personalityInput && document.activeElement !== personalityInput) personalityInput.value = personality;
  companionName = name;
  renderBrand();
  renderHomeModelSwitcher();
  const personalityLine = document.getElementById('home-cat-personality-line');
  if (personalityLine) personalityLine.textContent = `性格：${personality.trim() || '还没设定'}`;
}

function renderBrand() {
  const isHuman = companionForm === 'human';
  const name = isHuman ? humanNames[activeHumanModel] || currentHuman().name : companionName || '灵犀猫';
  document.getElementById('sidebar-cat-name')!.textContent = name;
  document.getElementById('choose')!.title = name + ' · 切换伙伴或修改昵称';
  document.getElementById('nickname-label')!.textContent = isHuman ? '伙伴昵称' : '宠物昵称';
  const input = document.querySelector<HTMLInputElement>('#cat-name-input')!;
  if (document.activeElement !== input) input.value = name;
  input.placeholder = isHuman ? currentHuman().name : '灵犀';
  const avatar = document.getElementById('choose-avatar') as HTMLImageElement | null;
  if (avatar) avatar.src = isHuman ? resolveModelAssetUrl(currentHuman().avatar) : catAvatarUrl;
}

function setTraitSliders(traits: PersonalityTraits) {
  document.querySelectorAll<HTMLElement>('.trait-slider').forEach((row) => {
    const trait = row.dataset.trait as Trait | undefined;
    if (!trait) return;
    const input = row.querySelector('input') as HTMLInputElement;
    if (document.activeElement !== input) input.value = String(Math.round(traits[trait] * 100));
  });
}

function readTraitSliders(): PersonalityTraits {
  const traits = {} as PersonalityTraits;
  document.querySelectorAll<HTMLElement>('.trait-slider').forEach((row) => {
    const trait = row.dataset.trait as Trait | undefined;
    if (!trait) return;
    const input = row.querySelector('input') as HTMLInputElement;
    traits[trait] = Number(input.value) / 100;
  });
  return traits;
}

function setActiveBehaviorPreset(preset: BehaviorPreset) {
  document.querySelectorAll<HTMLButtonElement>('#behavior-preset-options button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === preset);
  });
}

/**
 * 外观 / 主题: the theme cards are generated from the same catalogue the renderer paints from
 * (src/data/skins.json), not hand-written markup. That file is the single source of truth for
 * what themes exist, so a page built from it can never again claim a theme is "planned" when
 * the asset is right there, or offer one that was removed.
 */
let loadingKittenModel: KittenModelId | null = null;
function renderKittenModelOptions(activeModel: string) {
  activeKittenModel = normalizeKittenModel(activeModel);
  const section = document.getElementById('kitten-model-section');
  if (section) section.hidden = false;
  const container = document.getElementById('kitten-model-options');
  if (container) {
    container.replaceChildren(
      ...KITTEN_MODELS.filter(model=>model.id!=='e'||hasModelE).map((model) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.kittenModel = model.id;
        const isLoading = loadingKittenModel === model.id;
        button.classList.toggle('active', model.id === activeKittenModel);
        button.classList.toggle('loading', isLoading);
        button.disabled = kittenAvailability !== 'available' || loadingKittenModel !== null;
        const label = document.createElement('b');
        label.className = 'with-icon';
        label.innerHTML = isLoading
          ? `<span class="morph-loader-icon" aria-label="加载中"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle class="morph-ring" cx="12" cy="12" r="9.5" stroke-dasharray="16 44"/><path class="morph-cat" d="M8.4 10.2 9.3 7.5l2 1.5h1.4l2-1.5.9 2.7a3.6 3.6 0 0 1-.8 5.2 4.4 4.4 0 0 1-5.6 0 3.6 3.6 0 0 1-.8-5.2Z" fill="currentColor" stroke="none"/></svg></span><span>${escapeHtml(model.name)}</span>`
          : `${uiIcon('cat')}<span>${escapeHtml(model.name)}</span>`;
        const note = document.createElement('span');
        note.textContent = model.id === activeKittenModel && !isLoading
          ? '使用中'
          : (KITTEN_MODEL_BRIEF[model.id] ?? model.tag);
        button.append(label, note);
        button.addEventListener('click', () => {
          if (model.id === activeKittenModel || loadingKittenModel !== null) return;
          if (companionForm !== 'cat') selectCompanionForm('cat');
          const previousModel = activeKittenModel;
          loadingKittenModel = model.id;
          renderKittenModelOptions(model.id);
          catPreview?.setAppearance(model.id, activeKittenCoat);
          void invoke('set_kitten_model', { model: model.id }).catch(() => {
            loadingKittenModel = null;
            renderKittenModelOptions(previousModel);
            catPreview?.setAppearance(previousModel, activeKittenCoat);
            notify('切换失败，请检查桌面应用与模型包');
          });
        });
        return button;
      }),
    );
  }
  const hint = document.getElementById('kitten-model-hint');
  const current = KITTEN_MODELS.find((m) => m.id === activeKittenModel);
  if (hint && current) {
    hint.innerHTML = loadingKittenModel
      ? `<span class="morph-loader-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle class="morph-ring" cx="12" cy="12" r="9" stroke-dasharray="18 40"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/></svg></span>`
      : kittenAvailability !== 'available'
        ? escapeHtml(kittenHint())
        : escapeHtml(current.name);
  }
  renderHomeModelSwitcher();
}

function selectCompanionForm(form: CompanionForm): boolean {
  if (companionForm === form) return false;
  companionForm = form;
  void invoke('set_form', { form }).catch(() => {});
  renderCompanionForm();
  return true;
}

function selectHumanModel(model: HumanModelId) {
  if (model === activeHumanModel && companionForm === 'human') return;
  if (model !== activeHumanModel) {
    activeHumanModel = model;
    void invoke('set_human_model', { model }).catch(() => {});
  }
  if (!selectCompanionForm('human')) renderCompanionForm();
  // renderCompanionForm() -> syncHumanPreviews() already applied current looks to every visible
  // preview; only sync the toolbar/stage environment and backend without calling applyLooks twice.
  const human = currentHuman();
  const looks = currentHumanLookMap(human);
  updateSceneTools();
  syncStageEnvironmentVisuals(looks);
  void invoke('set_human_looks', { model: human.id, looks }).catch(() => {});
}

function renderHomeModelSwitcher() {
  const homeSwitcher = document.getElementById('home-style-switcher')!;
  // The roster itself is static; on ordinary companion switches only the active chip changes.
  const rosterModels = import.meta.env.LINGXI_PRIVATE_MODELS ? HUMAN_MODELS : [];
  const rosterSignature = JSON.stringify([companionName, rosterModels.map((m) => [m.id, m.name, humanNames[m.id] ?? ''])]);
  if (homeSwitcher.dataset.rosterSignature === rosterSignature) {
    homeSwitcher.querySelectorAll<HTMLButtonElement>('.roster-pet-card').forEach((btn) => {
      const active = companionForm === 'cat';
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    homeSwitcher.querySelectorAll<HTMLButtonElement>('button[data-human-model]').forEach((btn) => {
      const active = companionForm === 'human' && btn.dataset.humanModel === activeHumanModel;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    return;
  }
  const petGroup = document.createElement('div');
  petGroup.className = 'roster-group roster-group-pet';
  const petLabel = document.createElement('span');
  petLabel.className = 'roster-group-label';
  petLabel.textContent = '宠物';

  const catBtn = document.createElement('button');
  catBtn.type = 'button';
  catBtn.className = 'home-avatar-chip roster-pet-card';
  catBtn.classList.toggle('active', companionForm === 'cat');
  catBtn.innerHTML = `<img src="${catAvatarUrl}" alt="灵犀猫" /><span class="roster-copy"><b>${escapeHtml(companionName || '灵犀猫')}</b><small>桌面宠物</small></span>`;
  catBtn.addEventListener('click', () => selectCompanionForm('cat'));
  petGroup.append(petLabel, catBtn);

  const partnerGroup = document.createElement('div');
  partnerGroup.className = 'roster-group roster-group-partners';
  const partnerLabel = document.createElement('span');
  partnerLabel.className = 'roster-group-label';
  partnerLabel.textContent = `小伙伴（共 ${HUMAN_MODELS.length} 位）`;
  const partnerGrid = document.createElement('div');
  partnerGrid.className = 'roster-partner-grid';

  const humanBtns = (import.meta.env.LINGXI_PRIVATE_MODELS ? HUMAN_MODELS : []).map((model) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'home-avatar-chip';
    btn.dataset.humanModel = model.id;
    const isActive = companionForm === 'human' && model.id === activeHumanModel;
    btn.classList.toggle('active', isActive);
    btn.style.setProperty('--chip-accent', model.theme.accent);
    const avatarImg = document.createElement('img');
    avatarImg.src = resolveModelAssetUrl(model.avatar);
    avatarImg.alt = model.name;
    avatarImg.addEventListener('error', () => {
      const badge = document.createElement('span');
      badge.className = 'roster-avatar-fallback';
      badge.textContent = (humanNames[model.id] || model.name).slice(0, 1);
      avatarImg.replaceWith(badge);
    }, { once: true });
    const copy = document.createElement('span');
    copy.className = 'roster-copy';
    copy.innerHTML = `<b>${escapeHtml(humanNames[model.id] || model.name)}</b><small>${escapeHtml(humanNames[model.id] ? model.name : model.title)}</small>`;
    btn.append(avatarImg, copy);
    btn.addEventListener('click', () => selectHumanModel(model.id));
    return btn;
  });
  partnerGrid.append(...humanBtns);
  partnerGroup.append(partnerLabel, partnerGrid);

  homeSwitcher.replaceChildren(petGroup, ...(humanBtns.length ? [partnerGroup] : []));
  for (const id of ['previous','next']) document.getElementById(id)!.hidden = !humanBtns.length;
  for (const button of [catBtn, ...humanBtns]) {
    button.setAttribute('aria-pressed', String(button.classList.contains('active')));
  }
  homeSwitcher.dataset.rosterSignature = rosterSignature;
}

function renderKittenCoatCards(activeCoat: string) {
  activeKittenCoat = normalizeKittenCoat(activeCoat);
  const container = document.getElementById('skin-options');
  const tabs = document.getElementById('kitten-coat-tabs');
  const title = document.getElementById('skin-title');
  if (title) {
    const span = title.querySelector(':scope > span');
    if (span) span.textContent = '毛色';
    else title.textContent = '毛色';
  }
  if (tabs) {
    tabs.hidden = false;
    const groups = ['全部', ...KITTEN_COAT_GROUPS];
    tabs.replaceChildren(
      ...groups.map((group) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'coat-tab';
        btn.classList.toggle('active', group === activeKittenCoatGroup);
        btn.textContent = group;
        btn.addEventListener('click', () => {
          activeKittenCoatGroup = group;
          renderKittenCoatCards(activeKittenCoat);
        });
        return btn;
      }),
    );
  }
  if (!container) return;
  const visible = activeKittenCoatGroup === '全部'
    ? KITTEN_COATS
    : KITTEN_COATS.filter((c) => c.group === activeKittenCoatGroup);
  container.replaceChildren(
    ...visible.map((coat) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'skin-card';
      card.dataset.kittenCoat = coat.id;
      card.title = coat.description;
      card.classList.toggle('active', coat.id === activeKittenCoat);

      const media = document.createElement('div');
      media.className = 'skin-coat-media';
      const thumb = document.createElement('img');
      thumb.className = 'skin-coat-thumb';
      if (import.meta.env.LINGXI_PRIVATE_MODELS) thumb.src = resolveModelAssetUrl(`/kitten-coats/${coat.id}.webp`);
      thumb.alt = coat.name;
      thumb.loading = 'lazy';
      thumb.decoding = 'async';
      thumb.draggable = false;
      const fallbackSwatches = () => {
        const swatches = document.createElement('div');
        swatches.className = 'skin-swatches';
        const colors = [rgbCss(coat.base), rgbCss(coat.mark), rgbCss(coat.dorsal)];
        if (coat.white) colors.push('#f7f2ea');
        for (const color of colors) {
          const chip = document.createElement('i');
          chip.style.background = color;
          swatches.append(chip);
        }
        media.replaceChildren(swatches);
        media.classList.add('is-fallback');
      };
      thumb.addEventListener('error', fallbackSwatches, { once: true });
      if (thumb.src) media.append(thumb); else fallbackSwatches();

      const name = document.createElement('strong');
      name.textContent = coat.name;

      card.append(media, name);
      card.addEventListener('click', () => {
        renderKittenCoatCards(coat.id);
        catPreview?.setAppearance(activeKittenModel, coat.id);
        void invoke('set_kitten_coat', { coat: coat.id }).catch(() => {});
      });
      return card;
    }),
  );
  const hint = document.getElementById('skin-hint');
  const current = KITTEN_COATS.find((c) => c.id === activeKittenCoat);
  if (hint) {
    hint.textContent = current ? current.name : `${KITTEN_COATS.length} 款`;
  }
}

function renderCameraOptions(activeId: string) {
  const camIcons: Record<string, IconName> = {
    auto: 'wand',
    overhead: 'eye',
    shoulder: 'target',
    game: 'gamepad-2',
    'eye-level': 'smile',
    'look-up': 'sun',
  };
  for (const containerId of ['camera-options', 'human-camera-options']) {
    const container = document.getElementById(containerId);
    if (!container) continue;
    container.replaceChildren(
      ...CAMERA_PRESETS.map((preset) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.camera = preset.id;
        button.classList.toggle('active', preset.id === activeId);
        const label = document.createElement('b');
        label.className = 'with-icon';
        label.innerHTML = `${uiIcon(camIcons[preset.id] ?? 'eye')}<span>${escapeHtml(preset.name)}</span>`;
        const note = document.createElement('span');
        note.textContent = CAMERA_BRIEF[preset.id] ?? preset.description;
        button.title = preset.description;
        button.append(label, note);
        button.addEventListener('click', () => void invoke('set_camera', { camera: preset.id }).catch(() => {}));
        return button;
      }),
    );
  }
}

const KITTEN_TOYS = [
  { kind: 'feather', name: '逗猫棒', description: '挥动追扑' },
  { kind: 'yarn', name: '毛线球', description: '抛球弹跳' },
  { kind: 'laser', name: '激光笔', description: '红点潜扑' },
  { kind: 'pet', name: '轻抚撸猫', description: '摸头翻肚' },
] as const;

let currentToyKind: string | null = null;
function renderToyOptions() {
  const toys = document.getElementById('toy-options');
  const note = document.getElementById('toy-style-note');
  if (note) {
    note.textContent = '再点收起';
  }
  if (!toys) return;
  const toyIcons: Record<string, IconName> = { yarn: 'yarn', feather: 'feather', laser: 'target', pet: 'hand' };
  toys.replaceChildren(
    ...KITTEN_TOYS.map((toy) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.kind = toy.kind;
      button.classList.toggle('active', toy.kind === currentToyKind);
      const title = document.createElement('b');
      title.className = 'with-icon';
      title.innerHTML = `${uiIcon(toyIcons[toy.kind] ?? 'sparkles')}<span>${escapeHtml(toy.name)}</span>`;
      button.append(
        title,
        Object.assign(document.createElement('span'), { textContent: toy.description }),
      );
      button.addEventListener('click', () => {
        if (toy.kind === currentToyKind) void invoke('clear_toy');
        else void invoke('set_toy', { kind: toy.kind });
      });
      return button;
    }),
  );
}

/** 设置 / 声音: read aloud, the sounds, volume and the voice (src-tauri voice.rs, src/voice.ts). */
interface VoiceSettings { enabled: boolean; sfx: boolean; volume: number; voice: string }
const VOICES = [
  { id: 'zh-CN-YunxiaNeural', name: '云夏', description: '可爱童声（默认）' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', description: '活泼女声' },
];
function setupVoiceSettings(initial: VoiceSettings | undefined) {
  let current: VoiceSettings = { enabled: false, sfx: false, volume: 0.7, voice: VOICES[0].id, ...initial };
  const enabled = document.getElementById('voice-enabled') as HTMLInputElement;
  const sfx = document.getElementById('voice-sfx') as HTMLInputElement;
  const volume = document.getElementById('voice-volume') as HTMLInputElement;
  const volumeValue = document.getElementById('voice-volume-value') as HTMLElement;
  const options = document.getElementById('voice-options') as HTMLElement;
  const preview = document.getElementById('voice-preview') as HTMLButtonElement;
  const statusLine = document.getElementById('voice-status') as HTMLElement;
  const render = () => {
    enabled.checked = current.enabled;
    sfx.checked = current.sfx;
    volume.value = String(Math.round(current.volume * 100));
    volumeValue.textContent = `${volume.value}%`;
    options.replaceChildren(...VOICES.map((v) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.classList.toggle('active', v.id === current.voice);
      const label = document.createElement('b');
      label.className = 'with-icon';
      label.innerHTML = `${uiIcon(v.id === 'zh-CN-YunxiaNeural' ? 'smile' : 'sparkles')}<span>${escapeHtml(v.name)}</span>`;
      const note = document.createElement('span');
      note.textContent = v.description;
      button.append(label, note);
      button.addEventListener('click', () => save({ voice: v.id }));
      return button;
    }));
  };
  const save = (patch: Partial<VoiceSettings>) => {
    current = { ...current, ...patch };
    render();
    void invoke('set_voice_settings', { settings: current });
  };
  enabled.addEventListener('change', () => save({ enabled: enabled.checked }));
  sfx.addEventListener('change', () => save({ sfx: sfx.checked }));
  volume.addEventListener('input', () => { volumeValue.textContent = `${volume.value}%`; });
  volume.addEventListener('change', () => save({ volume: Number(volume.value) / 100 }));
  const checkEdgeTts = async () => {
    const found = await invoke<{ edgeTts: string | null }>('voice_status').catch(() => ({ edgeTts: null }));
    statusLine.textContent = found.edgeTts
      ? `已找到 edge-tts：${found.edgeTts}`
      : '未找到 edge-tts（可用 uv tool install edge-tts 安装），当前仅播放预录常用台词与互动音效。';
    return found.edgeTts;
  };
  preview.addEventListener('click', async () => {
    preview.disabled = true;
    try {
      const pack = (await import('./data/voice-pack.json')).default.voices;
      const id = current.voice as keyof typeof pack;
      const audio = new Audio(`./voice/${id}/${pack[id][0]}.mp3`);
      audio.volume = current.volume;
      await audio.play();
    } catch (error) {
      statusLine.textContent = `试听失败：${String(error)}`;
    } finally { preview.disabled = false; }
  });
  void listen<VoiceSettings>('set-voice', (event) => { current = event.payload; render(); });
  render();
  void checkEdgeTts();
}

/** 玩法 page. Same shape as the camera picker - a labelled card per option. The toy that is out
 *  shows as active, whether it was put out here or from the tray menu (both emit set-toy). */
function renderPlayPage() {
  const toys = document.getElementById('toy-options');
  const markToy = (kind: string | null) => {
    currentToyKind = kind;
    const controls = document.getElementById('petting-controls');
    if (controls) controls.hidden = kind !== 'pet' && kind !== 'petting';
    toys?.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.classList.toggle('active', button.dataset.kind === kind);
    });
  };
  void listen<{ kind: string }>('set-toy', (event) => markToy(event.payload.kind)).catch(() => {});
  void listen('clear-toy', () => markToy(null)).catch(() => {});
  void listen<{ kind: string | null }>('play-mode', event => markToy(event.payload.kind))
    .then(() => emit('request-play-mode')).catch(() => {});
  renderToyOptions();
  const performanceSection = document.getElementById('performance-section');
  // Manual performances remain on Play; the tray keeps only common entries.
  if (performanceSection) {
    performanceSection.hidden = false;
    const shows = document.getElementById('performance-options');
    if (shows) {
      shows.replaceChildren(
        ...PERFORMANCES.map((entry) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.append(
            Object.assign(document.createElement('b'), { textContent: entry.name }),
            Object.assign(document.createElement('span'), { textContent: entry.description }),
          );
          button.addEventListener('click', () => {
            void invoke('perform', { id: entry.id }).catch(() => {});
            const note = document.getElementById('performance-result');
            if (note) note.textContent = `演出中：${entry.name}`;
          });
          return button;
        }),
      );
    }
    document.getElementById('stop-performance')?.addEventListener('click', () => void invoke('stop_performance'));
  }
  document.getElementById('petting-belly')?.addEventListener('click', () => void invoke('petting_belly'));
  document.getElementById('clear-toy')?.addEventListener('click', () => void invoke('clear_toy'));
  const sayInput = document.getElementById('say-input') as HTMLInputElement | null;
  const sayButton = document.getElementById('say-button') as HTMLButtonElement | null;
  const sayResult = document.getElementById('say-result');
  // Disabled until there is something to say: an enabled button that silently does nothing on
  // an empty box reads as broken.
  const syncSay = () => {
    if (sayButton) sayButton.disabled = !(sayInput?.value.trim());
  };
  sayInput?.addEventListener('input', syncSay);
  syncSay();
  const say = () => {
    const text = sayInput?.value.trim() ?? '';
    if (!text) return;
    void invoke('say', { text });
    if (sayResult) sayResult.textContent = `已经说了：${text}`;
    if (sayInput) sayInput.value = '';
    syncSay();
  };
  sayButton?.addEventListener('click', say);
  sayInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') say();
  });

  const humanResult = document.getElementById('play-human-result');
  const sayAsHuman = (text: string) => {
    void invoke('say', { text });
    if (humanResult) humanResult.textContent = `已经说了：${text}`;
  };
  document.getElementById('play-human-greet')?.addEventListener('click', () => sayAsHuman(currentHuman().greeting));
  document.getElementById('play-human-line')?.addEventListener('click', () => {
    const human = currentHuman();
    const pool = currentHumanLines(human);
    const line = pool[Math.floor(Math.random() * pool.length)] ?? human.greeting;
    sayAsHuman(line);
  });
}

function renderAppearanceTabs() {
  document.getElementById('appearance-cat-panel')!.hidden = companionForm !== 'cat';
  document.getElementById('appearance-human-panel')!.hidden = companionForm !== 'human';
}

function openHeroLightbox(mode: 'human' | 'cat') {
  const modal = document.getElementById('hero-lightbox');
  const humanStage = document.getElementById('lightbox-human-stage');
  const petStage = document.getElementById('lightbox-pet-stage');
  const petImg = document.getElementById('lightbox-pet-img') as HTMLImageElement | null;
  const controls = document.getElementById('lightbox-human-controls');
  const badge = document.getElementById('lightbox-badge');
  const nameEl = document.getElementById('lightbox-name');
  const enEl = document.getElementById('lightbox-en');
  if (!modal) return;
  modal.hidden = false;
  document.querySelector<HTMLElement>('.studio')!.inert = true;
  document.getElementById('hero-lightbox-close')?.focus();
  if (mode === 'cat') {
    document.getElementById('hero-lightbox-dialog')!.dataset.stageBg = 'clear';
    if (humanStage) humanStage.hidden = true;
    if (controls) controls.hidden = true;
    if (petStage) petStage.hidden = false;
    if (petImg) petImg.src = homeCatUrl;
    const liveHandled = catPreview?.openLightbox() ?? false;
    if (petImg) petImg.hidden = liveHandled;
    if (badge) badge.textContent = '猫咪';
    if (nameEl) nameEl.textContent = companionName || '灵犀';
    if (enEl) enEl.textContent = 'LINGXI CAT';
    return;
  }
  const human = currentHuman();
  if (petStage) petStage.hidden = true;
  if (humanStage) humanStage.hidden = false;
  if (controls) controls.hidden = false;
  if (badge) badge.textContent = human.title;
  if (nameEl) nameEl.textContent = humanNames[human.id] || human.name;
  if (enEl) enEl.textContent = human.en;
  syncStageEnvironmentVisuals(currentHumanLookMap(human));
  syncHumanPreviews();
  document.querySelectorAll<HTMLButtonElement>('[data-lb-focus]').forEach((b) => {
    b.classList.toggle('active', b.dataset.lbFocus === 'full');
  });
  humanPreviews.get('lightbox-human-stage')?.focusPortrait('full', true);
}

function closeHeroLightbox() {
  const modal = document.getElementById('hero-lightbox');
  if (modal && !modal.hidden) {
    modal.hidden = true;
    catPreview?.closeLightbox();
    // Dispose the secondary lightbox WebGL context & cached models when closed so it never
    // sits idle holding GPU memory or competing with the main stage renderer.
    const lightboxPreview = humanPreviews.get('lightbox-human-stage');
    if (lightboxPreview) {
      lightboxPreview.dispose();
      humanPreviews.delete('lightbox-human-stage');
    }
    document.querySelector<HTMLElement>('.studio')!.inert = false;
    document.getElementById(companionForm === 'human' ? 'stage-open-lightbox' : 'pet-expand-preview')?.focus();
  }
}

function triggerStageAbstractAction(actionId: AbstractActionId, stageId: string) {
  const human = currentHuman();
  const resp = resolveCompanionAction('human', actionId, human.id);
  humanPreviews.get(stageId)?.playAction(resp.clip);
  humanPreviews.get(stageId)?.playExpression(resp.expression, resp.expressionMs);
  if (companionForm === 'human') {
    void invoke('play_action', { id: actionId }).catch(() => {});
  }
}

function setupAppearanceTabs() {
  document.getElementById('stage-open-lightbox')?.addEventListener('click', () => openHeroLightbox('human'));
  document.getElementById('cat-open-lightbox')?.addEventListener('click', () => openHeroLightbox('cat'));
  const catStage = document.getElementById('pet-expand-preview');
  catStage?.addEventListener('click', () => {
    if (catPreview?.isJustDragged()) return;
    catPreview?.triggerPet();
  });
  catStage?.addEventListener('dblclick', () => openHeroLightbox('cat'));
  // Lightbox close handlers
  document.getElementById('hero-lightbox-close')?.addEventListener('click', closeHeroLightbox);
  document.getElementById('hero-lightbox-backdrop')?.addEventListener('click', closeHeroLightbox);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeHeroLightbox();
  });

  // Lightbox toolbar controls
  document.querySelectorAll<HTMLButtonElement>('[data-lb-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = (btn.dataset.lbFocus ?? 'full') as 'full' | 'upper' | 'legs';
      document.querySelectorAll<HTMLButtonElement>('[data-lb-focus]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      humanPreviews.get('lightbox-human-stage')?.focusPortrait(mode);
    });
  });
  document.getElementById('lb-reset-view')?.addEventListener('click', () => {
    document.querySelectorAll<HTMLButtonElement>('[data-lb-focus]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lbFocus === 'full');
    });
    humanPreviews.get('lightbox-human-stage')?.resetView();
  });
  document.querySelectorAll<HTMLButtonElement>('[data-lb-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.lbAction as AbstractActionId | undefined;
      if (act) triggerStageAbstractAction(act, 'lightbox-human-stage');
    });
  });

  // Shared stage toolbar buttons
  document.querySelectorAll<HTMLButtonElement>('[data-stage-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = (btn.dataset.stageFocus ?? 'upper') as 'full' | 'upper' | 'legs';
      document.querySelectorAll<HTMLButtonElement>('[data-stage-focus]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      humanPreviews.get('home-portrait-stage')?.focusPortrait(mode);
    });
  });
  document.getElementById('stage-reset-view')?.addEventListener('click', () => {
    document.querySelectorAll<HTMLButtonElement>('[data-stage-focus]').forEach((b) => {
      b.classList.toggle('active', b.dataset.stageFocus === 'full');
    });
    humanPreviews.get('home-portrait-stage')?.resetView();
  });
  document.querySelectorAll<HTMLButtonElement>('[data-stage-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.stageAction as AbstractActionId | undefined;
      if (act) triggerStageAbstractAction(act, 'home-portrait-stage');
    });
  });
  document.getElementById('human-config-reset')?.addEventListener('click', () => {
    const human = currentHuman();
    const copy = { ...activeHumanLooks };
    delete copy[human.id];
    activeHumanLooks = copy;
    saveHumanLooks();
    renderHumanConfig();
    broadcastHumanLooks(human);
  });
}

function renderHumanConfig() {
  const tabsEl = document.getElementById('human-config-tabs');
  const container = document.getElementById('human-config');
  const hint = document.getElementById('human-config-hint');
  const human = currentHuman();
  if (!container) return;

  const availableCats = HUMAN_CONFIG_CATEGORIES.filter((cat) =>
    human.looks.some((g) => g.category === cat.id),
  );
  if (!availableCats.some((c) => c.id === activeHumanConfigCategory)) {
    activeHumanConfigCategory = availableCats[0]?.id ?? 'hosiery';
  }

  if (tabsEl) {
    tabsEl.replaceChildren(
      ...availableCats.map((cat) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        btn.className = 'config-cat-tab';
        btn.classList.toggle('active', cat.id === activeHumanConfigCategory);
        btn.setAttribute('aria-selected', cat.id === activeHumanConfigCategory ? 'true' : 'false');
        btn.textContent = cat.label;
        btn.addEventListener('click', () => {
          activeHumanConfigCategory = cat.id;
          renderHumanConfig();
        });
        return btn;
      }),
    );
  }

  const groups = human.looks.filter((g) => g.category === activeHumanConfigCategory &&
    (g.id!=='cuffDesign' || currentHumanLookMap(human).knitPattern==='thigh'));
  const updateValue = (group: HumanLookGroup, value: string, labelText?: string) => {
    activeHumanLooks = {
      ...activeHumanLooks,
      [human.id]: { ...(activeHumanLooks[human.id] ?? {}), [group.id]: value,
        ...(group.id==='hosiery'?{tears:'[]'}:{}),
        ...(['hosiery','knitPattern'].includes(group.id)?{cuffHeights:''}:{}),
        ...(group.id==='knitPattern' && currentHumanLookMap(human).hosiery==='none'?{hosiery:'on'}:{}),
        ...(group.id.startsWith('rain') && group.kind==='slider'?{raindrops:'on'}:{}) },
    };
    saveHumanLooks();
    broadcastHumanLooks(human);
    if (hint) hint.textContent = `已实时应用：${group.label} · ${labelText ?? value}`;
  };

  container.replaceChildren(
    ...groups.map((group) => {
      const row = document.createElement('div');
      row.className = `human-config-row human-config-row-${group.kind}`;
      row.dataset.lookGroup = group.id;

      const label = document.createElement('span');
      label.className = 'human-config-label';
      label.textContent = group.id === 'stageBg' ? '放大预览背景' : group.label;

      const selected = humanLookOption(human, group);

      if (group.kind === 'slider') {
        const sliderWrap = document.createElement('div');
        sliderWrap.className = 'config-slider-wrap';
        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'config-slider';
        input.min = String(group.min ?? 0);
        input.max = String(group.max ?? 100);
        input.step = String(group.step ?? 1);
        input.value = selected;
        const valSpan = document.createElement('span');
        valSpan.className = 'config-slider-val';
        valSpan.textContent = `${selected}${group.unit ?? ''}`;
        input.addEventListener('input', () => {
          valSpan.textContent = `${input.value}${group.unit ?? ''}`;
          if(group.id.startsWith('rain')){
            const check = container.querySelector<HTMLInputElement>('[data-look-group=raindrops] input');
            if(check && !check.checked) check.click();
          }
          updateValue(group, input.value, `${input.value}${group.unit ?? ''}`);
        });
        sliderWrap.append(input, valSpan);
        row.append(label, sliderWrap);
        return row;
      }

      if (group.kind === 'toggle') {
        const toggleLabel = document.createElement('label');
        toggleLabel.className = 'config-toggle-wrap';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'switch-input';
        input.checked = selected === 'on';
        const stateText = document.createElement('span');
        stateText.className = 'config-toggle-state';
        stateText.textContent = input.checked ? '已开启' : '已关闭';
        input.addEventListener('change', () => {
          const val = input.checked ? 'on' : 'off';
          stateText.textContent = input.checked ? '已开启' : '已关闭';
          updateValue(group, val, input.checked ? '开启' : '关闭');
        });
        toggleLabel.append(stateText, input);
        row.append(label, toggleLabel);
        return row;
      }

      const options = document.createElement('div');
      const hasThumbs = (group.options ?? []).some((o) => Boolean(o.preview));
      options.className = hasThumbs ? 'human-config-options has-thumbs' : 'human-config-options';
      for (const option of group.options ?? []) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = option.preview ? 'human-config-option is-thumb' : 'human-config-option';
        button.dataset.lookOption = option.id;
        button.classList.toggle('active', option.id === selected);
        button.setAttribute('aria-pressed', option.id === selected ? 'true' : 'false');
        if (option.preview) {
          const thumbWrap = document.createElement('span');
          thumbWrap.className = 'option-thumb-wrap';
          const img = document.createElement('img');
          img.className = 'option-thumb';
          img.src = resolveModelAssetUrl(option.preview);
          img.alt = option.label;
          img.loading = 'lazy';
          img.draggable = false;
          thumbWrap.append(img);
          const caption = document.createElement('span');
          caption.className = 'option-thumb-label';
          caption.textContent = option.label;
          button.append(thumbWrap, caption);
        } else {
          if (option.swatch) {
            const dot = document.createElement('i');
            dot.className = 'option-swatch';
            dot.style.backgroundColor = option.swatch;
            button.append(dot);
          }
          button.append(document.createTextNode(option.label));
        }
        button.addEventListener('click', () => {
          if (group.id === 'hosieryPreset') {
            const p = HOSIERY_PRESET_BY_ID[option.id];
            if (!p) return;
            // Picking an upstream style also writes the fine-tune controls to
            // the palette's own values (pattern, cuff design, density, gloss).
            activeHumanLooks = {
              ...activeHumanLooks,
              [human.id]: {
                ...(activeHumanLooks[human.id] ?? {}),
                hosieryPreset: p.id,
                hosiery: 'on',
                knitPattern: HOSIERY_PATTERN_NAMES[p.pattern],
                cuffDesign: HOSIERY_DESIGN_NAMES[p.design],
                hosieryDenier: String(denierForDensity(p.density)),
                hosieryGloss: String(glossPctForGloss(p.gloss)),
                tears: '[]',
                cuffHeights: '',
              },
            };
            saveHumanLooks();
            broadcastHumanLooks(human);
            if (hint) hint.textContent = `已实时应用：${group.label} · ${p.title}`;
            renderHumanConfig();
            return;
          }
          if (group.id === 'hosiery' && selected === option.id) {
            const off = option.id === 'on';
            updateValue(group, off ? 'none' : 'on', off ? '素肌' : '穿着');
          } else updateValue(group, option.id, option.label);
          renderHumanConfig();
        });
        options.append(button);
      }
      row.append(label, options);
      return row;
    }),
  );

  syncStageEnvironmentVisuals(currentHumanLookMap(human));
  if(activeHumanConfigCategory==='hosiery'){
    const info = document.createElement('p');
    info.className='hint';
    info.textContent='拖动袜口调整单侧高度。拖动袜面产生破损，⌘ / Ctrl Z 撤销。再次选择当前款式可脱下。';
    container.append(info);
    if(currentHumanLookMap().cuffHeights){
      const reset=document.createElement('button');
      reset.className='config-cat-tab';
      reset.textContent='恢复袜口';
      reset.onclick=()=>applyCuff('');
      container.append(reset);
    }
    if(tearsOf(currentHumanLookMap().tears).length){
      const fix=document.createElement('button');
      fix.className='config-cat-tab';
      fix.textContent='修复全部破损';
      fix.onclick=()=>applyDamage('[]');
      container.append(fix);
    }
  }
  if (hint && !hint.textContent) {
    hint.textContent = '全部配置实时生效，并同步到桌面伙伴';
  }
}

/**
 * Keep the 3D preview stages in sync with the active human companion. Stages that are not
 * currently on screen (other page, hidden tab, cat form) are skipped so we never spin up a
 * WebGL context or download a model nobody can see.
 */
function applyCuff(cuffHeights:string){
  const human=currentHuman();
  activeHumanLooks[human.id]={...activeHumanLooks[human.id],cuffHeights};
  saveHumanLooks();
  broadcastHumanLooks(human);
  renderHumanConfig();
}
function applyDamage(tears:string){
  const human=currentHuman();
  activeHumanLooks[human.id]={...activeHumanLooks[human.id],tears};
  saveHumanLooks();
  broadcastHumanLooks(human);
  renderHumanConfig();
  notify(tearsOf(tears).length?'袜面破损 · ⌘ / Ctrl Z 撤销':'袜面已修复');
}

function undoDamage(){
  const marks=tearsOf(currentHumanLookMap().tears);
  if(marks.length) applyDamage(JSON.stringify(marks.slice(0,-1)));
}

function pickOutfit(target: LookTarget | 'outfit' | 'lining') {
  const human = currentHuman();
  if(target==='palette') target = human.looks.some(g=>g.id==='outfit')?'outfit':
    human.looks.some(g=>g.id==='lining')?'lining':'palette';
  if (target === 'greet' || (target === 'hair' && !human.looks.some(g=>g.id==='hair'))) {

    return;
  }
  const group = human.looks.find(g=>g.id===target);
  if (!group?.options) return;
  const current = humanLookOption(human,group);
  const next = group.options[(group.options.findIndex(o=>o.id===current)+1)%group.options.length];
  activeHumanLooks[human.id] = {...activeHumanLooks[human.id], [target]:next.id,...(target==='hosiery'?{tears:'[]',cuffHeights:''}:{})};
  saveHumanLooks();
  broadcastHumanLooks(human);
  activeHumanConfigCategory = group.category;
  renderHumanConfig();
  notify(target==='shoes' ? next.label : group.label+' · '+next.label);
}

let homePreviewErrorModel: HumanModelId | null = null;

function renderModelSyncUi(status: ModelSyncStatus | null = getModelSyncStatus()) {
  const banner = document.getElementById('model-sync-banner');
  const bannerText = document.getElementById('model-sync-banner-text');
  const retryBtn = document.getElementById('model-sync-retry') as HTMLButtonElement | null;
  const overlay = document.getElementById('model-sync-overlay');
  const overlayBadge = document.getElementById('model-sync-overlay-badge');
  const overlayTitle = document.getElementById('model-sync-overlay-title');
  const overlayDesc = document.getElementById('model-sync-overlay-desc');
  const overlayRetry = document.getElementById('model-overlay-retry') as HTMLButtonElement | null;

  const humanPack = status?.packs?.['human-models'];
  const syncedGlbCount = (humanPack?.localFiles ?? []).filter((f) => f.endsWith('.glb')).length;
  const isSyncing = status?.state === 'syncing';
  const hasError = status?.state === 'error' || Boolean(humanPack?.error) || homePreviewErrorModel !== null;

  if (banner && bannerText) {
    if (isSyncing) {
      banner.hidden = false;
      banner.dataset.state = 'syncing';
      const progress = humanPack && humanPack.totalFiles > 0
        ? `（${humanPack.syncedFiles}/${humanPack.totalFiles}）`
        : '';
      bannerText.textContent = `正在从云端同步 ${HUMAN_MODELS.length} 位伙伴模型${progress}…`;
      if (retryBtn) { retryBtn.hidden = true; retryBtn.disabled = true; }
    } else if (hasError) {
      banner.hidden = false;
      banner.dataset.state = 'error';
      const readyHint = syncedGlbCount > 0 ? `已同步 ${syncedGlbCount}/${HUMAN_MODELS.length} 位` : `共 ${HUMAN_MODELS.length} 位伙伴待同步`;
      bannerText.textContent = `云端模型同步未完成（${readyHint}），请检查网络后重试`;
      if (retryBtn) { retryBtn.hidden = false; retryBtn.disabled = false; }
    } else {
      banner.hidden = true;
    }
  }

  if (overlay && overlayTitle && overlayDesc) {
    const showOverlay = companionForm === 'human' && homePreviewErrorModel === activeHumanModel;
    overlay.hidden = !showOverlay;
    if (showOverlay) {
      const model = currentHuman();
      overlay.style.setProperty('--overlay-accent', model.theme.accent);
      if (overlayBadge) overlayBadge.textContent = (humanNames[model.id] || model.name).slice(0, 1);
      if (isSyncing) {
        overlayTitle.textContent = `正在同步「${humanNames[model.id] || model.name}」的模型…`;
        overlayDesc.textContent = `共有 ${HUMAN_MODELS.length} 位真人伙伴与 3D 灵犀猫，当前正在从 lingxi.vyagent.com 自动下载，完成后会自动显示。`;
        if (overlayRetry) { overlayRetry.disabled = true; overlayRetry.textContent = '同步中…'; }
      } else {
        overlayTitle.textContent = `「${humanNames[model.id] || model.name}」模型暂未同步到本地`;
        const reason = humanPack?.error || status?.error;
        overlayDesc.textContent = reason
          ? `共有 ${HUMAN_MODELS.length} 位真人伙伴可随时切换。同步失败（${reason}），可点击重试或先切换其他伙伴。`
          : `共有 ${HUMAN_MODELS.length} 位真人伙伴可随时切换。请检查网络后点击下方按钮从云端同步模型。`;
        if (overlayRetry) { overlayRetry.disabled = false; overlayRetry.textContent = '重新同步模型'; }
      }
    }
  }
}

function handleManualModelSync() {
  notify('正在从云端同步伙伴模型…');
  void triggerModelSyncNow().then((s) => renderModelSyncUi(s));
  for (const preview of humanPreviews.values()) preview.retryIfError();
}

function syncHumanPreviews() {
  const slots: Array<{ id: string; sway: boolean; initialFocus: 'full' | 'upper' | 'legs' }> = [
    { id: 'home-portrait-stage', sway: true, initialFocus: 'full' },
    { id: 'lightbox-human-stage', sway: true, initialFocus: 'full' },
  ];
  const looks = currentHumanLookMap();
  for (const slot of slots) {
    const host = document.getElementById(slot.id);
    if (!host || host.getClientRects().length === 0) continue;
    let preview = humanPreviews.get(slot.id);
    if (!preview) {
      preview = new HumanPreview(host, {
        interactive: true,
        sway: slot.sway,
        gaze: true,
        initialFocus: slot.initialFocus,
        onPick: pickOutfit,
        onDamage: applyDamage,
        onCuff: applyCuff,
        onFury(line) {
          void invoke('say', { text: line }).catch(() => {});
        },
        onStatus(status, model) {
          if (slot.id === 'home-portrait-stage') {
            homePreviewErrorModel = status === 'error' ? model : null;
            renderModelSyncUi();
          }
          if (status === 'error') {
            const syncing = getModelSyncStatus()?.state === 'syncing';
            notify(syncing ? '正在从云端同步模型，完成后自动显示…' : '模型同步未完成，可点击「重新同步模型」重试');
          }
          if (slot.id !== 'home-portrait-stage' || status !== 'loading') return;
          document.querySelectorAll<HTMLElement>('[data-stage-focus]').forEach(b =>
            b.classList.toggle('active', b.dataset.stageFocus === 'full'));
        },
      });
      humanPreviews.set(slot.id, preview);
    }
    // Switching back to the human form reuses the cached bundle instead of forcing a reload.
    preview.show(activeHumanModel, looks);
  }
}

function renderHumanPanel() {
  const human = currentHuman();
  const selectHint = document.getElementById('human-select-hint');
  if (selectHint) {
    selectHint.textContent = `当前小伙伴：${human.name} · ${human.title} —— ${human.tagline}`;
  }
  const configNote = document.getElementById('human-config-note');
  if (configNote) configNote.textContent = `${human.name} · 实时预览`;
  renderHumanConfig();
}

function renderHumanActionGrid() {
  const human = currentHuman();
  const title = document.getElementById('play-human-title');
  const sub = document.getElementById('play-human-sub');
  if (title) {
    const span = title.querySelector(':scope > span');
    const text = `和${human.name}互动`;
    if (span) span.textContent = text;
    else title.textContent = text;
  }
  if (sub) sub.textContent = '预览与桌面实时同步';

  const result = document.getElementById('play-human-result');

  // 1. 舞蹈模块（独立成栏，不与普通互动动作混排）
  const danceGrid = document.getElementById('human-dance-grid');
  if (danceGrid && !danceGrid.childElementCount) {
    danceGrid.replaceChildren(
      ...HUMAN_ACTIONS.filter((a) => a.id.startsWith('dance-')).map((action) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'action-chip';
        chip.dataset.stageAction = action.id;
        chip.textContent = action.label;
        chip.title = `${action.label} · ${(action.durationMs / 1000).toFixed(1)} 秒`;
        chip.addEventListener('click', () => {
          humanPreviews.get('home-portrait-stage')?.playAction(action.id);
          void invoke('play_action', { id: action.id }).catch(() => {});
          if (result) result.textContent = `${currentHuman().name} · ${chip.title}`;
        });
        return chip;
      }),
    );
  }

  // 2. 互动动作模块（登场 + 抽象互动动作，不含舞蹈与特效）
  const motionGrid = document.getElementById('human-motion-grid');
  if (motionGrid && !motionGrid.childElementCount) {
    motionGrid.replaceChildren(
      ...HUMAN_ACTIONS.filter((a) => a.id === 'entrance').map((action) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'action-chip';
        chip.dataset.stageAction = action.id;
        chip.textContent = action.label;
        chip.title = `${action.label} · ${(action.durationMs / 1000).toFixed(1)} 秒`;
        chip.addEventListener('click', () => {
          humanPreviews.get('home-portrait-stage')?.playAction(action.id);
          void invoke('play_action', { id: action.id }).catch(() => {});
          if (result) result.textContent = `${currentHuman().name} · ${chip.title}`;
        });
        return chip;
      }),
      ...ABSTRACT_ACTIONS.map((act) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'action-chip';
        chip.title = act.description;
        chip.textContent = act.label;
        chip.addEventListener('click', () => {
          const human = currentHuman();
          const resp = resolveCompanionAction('human', act.id, human.id);
          void invoke('play_action', { id: act.id }).catch(() => {});
          humanPreviews.get('home-portrait-stage')?.playAction(resp.clip);
          humanPreviews.get('home-portrait-stage')?.playExpression(resp.expression, resp.expressionMs);
          if (result) result.textContent = resp.line ?? `${human.name}正在回应：${act.label}`;
        });
        return chip;
      }),
    );
  }

  // 3. 特效模块（角色终极演出特效）
  const fxPanel = document.getElementById('human-fx-panel');
  const fxGrid = document.getElementById('human-fx-grid');
  if (fxPanel) fxPanel.hidden = HUMAN_ULTIMATES.length === 0;
  if (fxGrid && !fxGrid.childElementCount) {
    fxGrid.replaceChildren(
      ...HUMAN_ULTIMATES.map((action) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'action-chip action-chip-ult fx-card';
        chip.dataset.stageAction = action.id;
        chip.title = `${action.label} · ${action.subtitle} · ${(action.durationMs / 1000).toFixed(1)} 秒`;
        const thumb = document.createElement('span');
        thumb.className = 'fx-card-thumb';
        thumb.style.backgroundImage = `url("${action.thumb}")`;
        thumb.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.className = 'fx-card-text';
        const name = document.createElement('span');
        name.className = 'fx-card-name';
        name.textContent = action.label;
        const sub = document.createElement('span');
        sub.className = 'fx-card-sub';
        sub.textContent = action.subtitle;
        text.append(name, sub);
        chip.append(thumb, text);
        chip.addEventListener('click', () => {
          humanPreviews.get('home-portrait-stage')?.playAction(action.id);
          void invoke('play_action', { id: action.id }).catch(() => {});
          if (result) result.textContent = `${currentHuman().name} · ${chip.title}`;
        });
        return chip;
      }),
    );
  }

  // 4. 桌面游戏模块（与托盘「游戏」菜单一致：追灵蝶 / 接流星 / 拂清风 / 听烟雨）
  const gameGrid = document.getElementById('human-game-grid');
  if (gameGrid && !gameGrid.childElementCount) {
    const games = [
      { id: 'butterfly', title: '追灵蝶', desc: '灵蝶绕光标飞舞，角色随行追逐' },
      { id: 'stargaze', title: '接流星', desc: '收集飘落星愿，角色奔跑接星' },
      { id: 'breeze', title: '拂清风', desc: '光标生风，轻拂发丝与裙摆' },
      { id: 'rain', title: '听烟雨', desc: '细雨微光与衣袂水滴效果' },
    ];
    gameGrid.replaceChildren(
      ...games.map((g) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.humanGame = g.id;
        const b = document.createElement('b');
        b.textContent = g.title;
        const span = document.createElement('span');
        span.textContent = g.desc;
        btn.append(b, span);
        btn.addEventListener('click', () => {
          const isActive = btn.classList.contains('active');
          gameGrid.querySelectorAll('button').forEach((el) => el.classList.remove('active'));
          if (isActive) {
            void invoke('set_human_game', { kind: 'none' }).catch(() => {});
            if (result) result.textContent = '已结束当前桌面游戏';
          } else {
            btn.classList.add('active');
            void invoke('set_human_game', { kind: g.id }).catch(() => {});
            if (result) result.textContent = `已开启桌面游戏：${g.title}`;
          }
        });
        return btn;
      }),
    );
    const clearBtn = document.getElementById('clear-human-game');
    if (clearBtn) {
      clearBtn.onclick = () => {
        gameGrid.querySelectorAll('button').forEach((el) => el.classList.remove('active'));
        void invoke('set_human_game', { kind: 'none' }).catch(() => {});
        if (result) result.textContent = '已结束桌面游戏';
      };
    }
  }

  const grid = document.getElementById('human-action-grid');
  if (!grid) return;
  grid.replaceChildren(
    ...currentHumanLines(human).map((line) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'action-chip';
      chip.textContent = line;
      chip.addEventListener('click', () => {
        void invoke('say', { text: line });
        humanPreviews.get('home-portrait-stage')?.playAction('nod');
        if (result) result.textContent = `已经说了：${line}`;
      });
      return chip;
    }),
  );
}

function renderCompanionForm() {

  const catContent = document.getElementById('play-cat-content');
  const humanContent = document.getElementById('play-human-content');
  if (catContent) catContent.hidden = companionForm !== 'cat';
  if (humanContent) humanContent.hidden = companionForm !== 'human';
  applyFormTheme();
  renderBrand();
  renderHomeHero();
  renderHomeModelSwitcher();
  renderModelSyncUi();
  renderAppearanceTabs();
  renderHumanPanel();
  renderHumanActionGrid();
  syncHumanPreviews();
}

function renderPerception(snapshot: PerceptionSnapshot) {
  const stateEl = document.getElementById('home-cat-state');
  if (!stateEl) return;
  const raw = snapshot.petState;
  if (companionForm === 'human') {
    const label = raw ? (HUMAN_STATE_LABELS[raw] ?? raw) : '还没收到状态';
    stateEl.textContent = raw ? `现在，${currentHuman().name}${label}` : `现在，${label}`;
    return;
  }
  const label = raw ? (PET_STATE_LABELS[raw] ?? raw) : '还没收到状态';
  stateEl.textContent = `现在，${label}`;
}

/** 首页 polls the same snapshot GET /perception serves, over `invoke` instead of HTTP -
 *  see get_perception's doc comment in src-tauri/src/lib.rs. Paused while the window isn't
 *  visible (docs/18 §6.1's "页面不可见时暂停") since a hidden management window polling
 *  every 2s is pure waste. */
function startPerceptionPolling() {
  let timer: ReturnType<typeof setInterval> | null = null;
  async function poll() {
    try {
      renderPerception(await invoke<PerceptionSnapshot>('get_perception'));
    } catch {
      // companion window hasn't reported yet, or invoke failed transiently - next poll
      // picks it back up, nothing worth showing the user for a single missed tick
    }
  }
  function start() {
    if (timer != null) return;
    void poll();
    timer = setInterval(poll, 2000);
  }
  function stop() {
    if (timer == null) return;
    clearInterval(timer);
    timer = null;
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  if (!document.hidden) start();
}

// --- Agent 接入 · Claude Code (the one real adapter this round - docs/18 决策 8) ---

const claudeTasks = new TaskStore();

function renderClaudeTaskList() {
  const list = document.getElementById('claude-task-list');
  if (!list) return;
  const events = claudeTasks.snapshot(Date.now(), 10 * 60_000); // 10 min staleness window
  if (events.length === 0) {
    list.innerHTML = '<li class="task-list-empty">还没有任务事件。</li>';
    return;
  }
  // Most recent first; failed/waiting pinned to the top (docs/18 §6.1's own rule for the
  // task flow, applied here too since this is the only task list in the app right now).
  // "Waiting" means the three states where the USER is the blocker - a question, a permission
  // prompt, or being stuck - not just one of them.
  const priority = (s: string) => (s === 'failed' || s === 'needs_input' || s === 'needs_approval' || s === 'blocked' ? 0 : 1);
  const sorted = [...events].sort((a, b) => priority(a.state) - priority(b.state) || b.observedAt - a.observedAt);
  list.innerHTML = sorted
    .slice(0, 20)
    .map((e) => {
      const time = new Date(e.observedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      const label = e.provider === 'codex' && e.state === 'completed'
        ? '本轮回复结束' : (TASK_STATE_LABELS[e.state] ?? e.state);
      const staleNote = e.stale ? '（过期，未推断完成）' : '';
      const summary = e.summary ? escapeHtml(e.summary) : '';
      return `<li class="task-list-item"><span class="task-time">${time}</span><span class="task-label">${label}${staleNote}</span><span class="task-summary">${summary}</span></li>`;
    })
    .join('');
}

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

/**
 * Fill the declarative icon placeholders in the markup: [data-icon] gets its Lucide glyph,
 * [data-agent-mark] gets the host's brand mark as an <img> on its chip. Centralised here so
 * the HTML stays free of inline SVG noise and every glyph in the window comes from
 * ui/icons.ts. Called once from main() before the first render touches these elements.
 */
function mountIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const svg = uiIcon(el.dataset.icon as IconName);
    // PREPENDED, not assigned: `innerHTML = svg` replaced the element's own text, and the side
    // navigation lost every label - 首页, Agent 接入, ... - leaving six bare icons.
    if (!svg || el.querySelector(':scope > svg')) return;
    el.insertAdjacentHTML('afterbegin', svg);
  });
  document.querySelectorAll<HTMLElement>('[data-agent-mark]').forEach((el) => {
    applyAgentMark(el, el.dataset.agentMark ?? '');
  });
}

/**
 * Show a known host's brand mark inside `el` (as a sandboxed <img>, the same choice the
 * bubble marks make), painting `el` with the mark's chip. Unknown ids leave `el` untouched -
 * callers keep their letter-badge fallback.
 */
function applyAgentMark(el: HTMLElement, id: string): void {
  const mark = agentMark(id);
  if (!mark) return;
  const img = document.createElement('img');
  img.src = mark.url;
  img.alt = '';
  img.draggable = false;
  el.replaceChildren(img);
  el.title = mark.label;
  el.style.backgroundColor = mark.chip;
}

interface ClaudePluginStatus { installed: boolean; enabled: boolean; version: string | null; id: string | null }
let claudePlugin: ClaudePluginStatus = { installed: false, enabled: false, version: null, id: null };

/**
 * Two ways Claude Code can be connected: the plugin (preferred - it also installs and opens the
 * app, and teaches Claude to report moods) and the "一键接入" hooks in settings.json. With the
 * plugin active the button would only add a second copy of what it already does, so it is
 * hidden; if both are present the plugin already steps aside, and the page offers to remove the
 * old hooks.
 */
function setClaudeConnectedUi(connected: boolean, hasLiveEvent: boolean) {
  const badge = document.getElementById('claude-status-badge');
  const detail = document.getElementById('claude-status-detail');
  const connectBtn = document.getElementById('claude-connect') as HTMLButtonElement | null;
  const disconnectBtn = document.getElementById('claude-disconnect') as HTMLButtonElement | null;
  const viaPlugin = claudePlugin.installed && claudePlugin.enabled;
  const linked = connected || viaPlugin;
  if (badge) {
    badge.textContent = hasLiveEvent ? '● 已连接' : linked ? '◐ 已接入 · 等待事件' : '○ 未接入';
    badge.classList.toggle('badge-muted', !linked);
  }
  if (detail) {
    const version = claudePlugin.version ? ` v${claudePlugin.version}` : '';
    detail.textContent = viaPlugin
      ? `由 Claude Code 插件 lingxi${version} 接入${hasLiveEvent ? '，正在接收任务事件' : '，下一次会话开始时就会有事件'}。` +
        (connected ? '另外还装着「一键接入」的 hooks——插件会自动让路，不会重复；想只留插件可以断开它们。' : '')
      : claudePlugin.installed
        ? `Claude Code 插件 lingxi${version} 装了但被停用了（/plugin 里可以启用）。` + (connected ? '目前由「一键接入」的 hooks 接入。' : '')
        : hasLiveEvent
          ? '正在接收真实任务事件。'
          : connected
            ? 'hooks 已安装，等待 Claude Code 触发第一个事件（提交一轮对话即可）。'
            : '还没有接入。推荐装插件：claude plugin marketplace add dushaobindoudou/lingxi，再 claude plugin install lingxi@lingxi；或者点「一键接入」只装 hooks。';
  }
  if (connectBtn) connectBtn.hidden = linked;
  if (disconnectBtn) {
    disconnectBtn.hidden = !connected;
    disconnectBtn.textContent = viaPlugin ? '移除一键接入的 hooks（插件已覆盖）' : '断开（移除 hooks）';
  }
}

interface BridgeInfo {
  port: number;
  authRequired: boolean;
  tokenFile: string | null;
  agents: { id: string; name: string; badge: string; color: string; logo?: string | null }[];
}

/**
 * Fill the MCP and bridge cards from what the bridge actually is at this moment.
 *
 * Everything these two cards used to say was written by hand and then left behind by the code:
 * the access-token line claimed 未启用 and "同机进程目前都能直接调用" for as long as the bridge
 * had been minting a token, storing it 0600 and rejecting anonymous callers - a page telling the
 * user a security property was absent while it was being enforced. The fix is not a better
 * sentence, it is asking: get_bridge_info reads the same BridgeToken and AgentRegistry the bridge
 * serves from, so these lines cannot outlive the thing they describe.
 *
 * Failure is quiet on purpose. This is descriptive text on a settings page - if the command is
 * unavailable the cards keep their "检查中…" placeholder, which is honest, rather than blanking
 * or claiming a state nothing confirmed.
 */
interface BootstrapHostReport {
  id: string;
  name: string;
  detected: boolean;
  skillsInstalled: boolean;
  skillsInstalledNow: string[];
  mcpConfigured: boolean;
  mcpConfiguredNow: boolean;
  detail: string;
}

interface BootstrapReport {
  checkedAt: number;
  globalSkillsDir: string;
  globalSkillsInstalled: string[];
  cliPath: string | null;
  mcpScriptPath: string | null;
  mcpLauncherPath: string | null;
  nodePath: string | null;
  mcpReady: boolean;
  mcpBridgeVerified: boolean;
  mcpToolCount: number;
  mcpError: string | null;
  hosts: BootstrapHostReport[];
  detectedHostCount: number;
  configuredHostCount: number;
  atLeastOneAgentReady: boolean;
  warnings: string[];
}

function renderBootstrapReport(report: BootstrapReport): void {
  const skillsBadge = document.getElementById('bootstrap-skills-badge');
  const mcpBadge = document.getElementById('bootstrap-mcp-badge');
  const agentBadge = document.getElementById('bootstrap-agent-badge');
  const summary = document.getElementById('bootstrap-summary');
  const warnings = document.getElementById('bootstrap-warnings');
  const codexSnippet = document.getElementById('codex-mcp-snippet');

  if (!report.checkedAt) return;

  if (skillsBadge) {
    const installedCount = report.globalSkillsInstalled.length;
    skillsBadge.textContent = installedCount ? `已安装 (${installedCount})` : '已就绪';
    skillsBadge.classList.toggle('badge-muted', false);
  }
  if (mcpBadge) {
    mcpBadge.textContent = report.mcpReady
      ? report.mcpBridgeVerified
        ? `已就绪 · ${report.mcpToolCount} 工具`
        : `握手通过 · ${report.mcpToolCount} 工具`
      : '需检查 Node';
    mcpBadge.classList.toggle('badge-muted', !report.mcpReady);
  }
  if (agentBadge) {
    agentBadge.textContent = report.atLeastOneAgentReady
      ? `${report.configuredHostCount}/${report.detectedHostCount} 已配置`
      : '未检测到宿主';
    agentBadge.classList.toggle('badge-muted', !report.atLeastOneAgentReady);
  }
  if (summary) {
    const configuredNames = report.hosts
      .filter((h) => h.detected && (h.mcpConfigured || h.skillsInstalled))
      .map((h) => h.name);
    const parts: string[] = [];
    parts.push(`全局技能目录：${report.globalSkillsDir}`);
    if (report.mcpLauncherPath) {
      parts.push(`内置 MCP：${report.mcpLauncherPath}`);
    }
    if (configuredNames.length) {
      parts.push(`已自动覆盖：${configuredNames.join('、')}（新开会话即生效）`);
    } else {
      parts.push('未检测到已安装的 AI 宿主；已生成 ~/.lingxi/mcp-config.json 供任意 MCP 客户端接入');
    }
    summary.textContent = parts.join(' · ');
  }
  if (warnings) {
    const msgs = [
      ...(report.mcpError ? [report.mcpError] : []),
      ...report.warnings,
    ];
    warnings.hidden = msgs.length === 0;
    warnings.textContent = msgs.join('；');
  }
  if (codexSnippet && report.mcpLauncherPath) {
    codexSnippet.textContent = `[mcp_servers.lingxi]\ncommand = "${report.mcpLauncherPath}"\nargs = []\n\n[mcp_servers.lingxi.env]\nLINGXI_AGENT = "codex"\nLINGXI_AGENT_NAME = "Codex"`;
  }
}

async function initAutoBootstrap(): Promise<void> {
  const rerunBtn = document.getElementById('bootstrap-rerun') as HTMLButtonElement | null;
  const refresh = async () => {
    try {
      const report = await invoke<BootstrapReport>('get_bootstrap_status');
      renderBootstrapReport(report);
    } catch (error) {
      console.error('[lingxi-management] get_bootstrap_status failed', error);
    }
  };
  if (rerunBtn) {
    rerunBtn.addEventListener('click', async () => {
      rerunBtn.disabled = true;
      try {
        const report = await invoke<BootstrapReport>('run_auto_bootstrap');
        renderBootstrapReport(report);
      } catch (error) {
        const warnings = document.getElementById('bootstrap-warnings');
        if (warnings) {
          warnings.hidden = false;
          warnings.textContent = String(error);
        }
      } finally {
        rerunBtn.disabled = false;
      }
    });
  }
  void listen<BootstrapReport>('bootstrap-status', (event) => {
    renderBootstrapReport(event.payload);
  }).catch(() => {});
  await refresh();
}

async function renderBridgeInfo(): Promise<void> {
  // The tool table does not depend on the app being reachable - it is a fact about the repo -
  // so it is rendered first and unconditionally.
  const rows = document.getElementById('mcp-tool-rows');
  if (rows) {
    rows.innerHTML = '';
    for (const tool of MCP_TOOLS) {
      const tr = document.createElement('tr');
      const code = document.createElement('code');
      code.textContent = tool.name;
      const nameCell = document.createElement('td');
      nameCell.append(code);
      const purposeCell = document.createElement('td');
      purposeCell.textContent = tool.purpose;
      const riskCell = document.createElement('td');
      riskCell.textContent = tool.risk;
      tr.append(nameCell, purposeCell, riskCell);
      rows.append(tr);
    }
  }
  const mcpBadge = document.getElementById('mcp-status-badge');
  const mcpDetail = document.getElementById('mcp-status-detail');
  if (mcpBadge) mcpBadge.textContent = `${MCP_TOOLS.length} 个工具`;
  if (mcpDetail) {
    mcpDetail.textContent =
      '支持 MCP 的 agent（Claude Code、Codex 等）可以用下面这些工具驱动桌面伙伴。' +
      '它由 agent 自己启动，所以这里看不到它是否在运行；下面「已登记的 agent」里出现名字，就说明已经接上了。';
  }

  let info: BridgeInfo;
  try {
    info = await invoke<BridgeInfo>('get_bridge_info');
  } catch (error) {
    console.error('[lingxi-management] get_bridge_info failed', error);
    return;
  }

  const address = document.getElementById('bridge-address');
  if (address) address.textContent = `127.0.0.1:${info.port}`;

  const authBadge = document.getElementById('bridge-auth-badge');
  const authDetail = document.getElementById('bridge-auth-detail');
  if (authBadge) {
    authBadge.textContent = info.authRequired ? '已启用' : '未启用';
    authBadge.classList.toggle('badge-muted', !info.authRequired);
  }
  if (authDetail) {
    authDetail.textContent = info.authRequired
      ? info.tokenFile
        // Naming the file is the actionable half: it is what a user checks when an agent cannot
        // connect, and what they delete to revoke every client at once.
        ? `每个请求都要带令牌，没有就拒绝。令牌存在 ${info.tokenFile}，权限 0600，只有你这个账户能读。`
        : '每个请求都要带令牌，没有就拒绝。这次没能写入配置目录，所以令牌只存在于内存里——应用重启后会换一个。'
      : '这个构建没有启用令牌校验。';
  }

  const agentsLine = document.getElementById('mcp-agents-line');
  if (agentsLine) {
    agentsLine.textContent = info.agents.length
      ? `已登记的 agent：${info.agents.map((agent) => agentLook(agent).name).join('、')}`
      : '已登记的 agent：还没有。agent 第一次调用 lingxi_register 或 POST /agents 后会出现在这里。';
  }
}

interface AgentRow {
  id: string;
  name: string;
  badge: string;
  color: string;
  logo?: string | null;
  lastSeen: number;
  claims: number;
  permission: string;
  /** False for an agent that has a saved grant but has not called yet this session. */
  seen: boolean;
}

interface AgentCall {
  at: number;
  agent: string;
  surface: string;
  asked: string;
  outcome: 'applied' | 'rejected' | 'denied' | 'throttled';
  reason?: string;
}

interface HomeActivity {
  stale?: boolean;
  key: string;
  attention: boolean;
  revision: number;
  provider: string;
  agent?: string;
  taskId: string;
  state: string;
  kind: string;
  summary: string;
  updatedAt: number;
  busy: boolean;
  /** The session's name when the source has sessions (a Claude Code session title). */
  label?: string;
  name?: string;
  badge?: string;
  color?: string;
  logo?: string | null;
}

interface AgentActivity {
  agents: AgentRow[];
  activity?: HomeActivity[];
  log: AgentCall[];
  permissions: string[];
  writeLimit: number;
  writeWindowMs: number;
  settingsFields: string[];
}

const OUTCOME_LABEL: Record<AgentCall['outcome'], string> = {
  applied: '已执行',
  rejected: '被拒',
  denied: '无权限',
  throttled: '频控',
};

function relativeTime(at: number): string {
  if (!at) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} 小时前`;
  return `${Math.round(seconds / 86400)} 天前`;
}

function agentTarget(id: string): string | undefined {
  return resolveAgentHost(id);
}

function activityStateLabel(activity: HomeActivity): string {
  const state = TASK_STATE_LABELS[activity.state] ?? activity.state;
  const summary = activity.summary.trim();
  if (activity.state === 'completed' && activity.kind === 'chat') {
    if (!summary || summary === '本轮回复结束' || summary.startsWith('本轮回复完成')) return '本轮回复结束';
    return summary;
  }
  if (activity.state === 'completed' && summary) return `已完成：${summary}`;
  if (activity.state === 'failed' && summary) return `失败：${summary}`;
  if (summary) return `${state}：${summary}`;
  return state;
}

function renderHomeAgents(data: AgentActivity): { key: string; revision: number }[] {
  const container = document.getElementById('home-agent-summary');
  if (!container) return [];
  container.replaceChildren();
  // Put unread waits before recent completions, so opening the tray reminder actually shows it.
  const recent = [...(data.activity ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  const activities = [...recent].sort((a, b) =>
    Number(b.attention) - Number(a.attention) || b.updatedAt - a.updatedAt,
  );
  const registered = data.agents.filter((agent) => agent.seen);
  const strip = document.querySelector<HTMLElement>('#agent-strip > span')!;
  const statuses = new Map<string, {look: AgentLook; label: string; time: number; attention: boolean}>();
  for (const row of recent) {
    const id = row.agent || row.provider;
    const key = agentTarget(id) || id;
    if (statuses.has(key)) continue;
    const display = registered.find(agent => agent.id === id);
    statuses.set(key, {
      look: agentLook({...display, id, provider:row.provider, name:row.name || display?.name}),
      label: row.stale ? '暂无更新' : TASK_STATE_LABELS[row.state] ?? row.state,
      time: row.updatedAt, attention: row.attention,
    });
  }
  for (const agent of registered) {
    const key = agentTarget(agent.id) || agent.id;
    if (!statuses.has(key)) statuses.set(key, {look:agentLook(agent), label:'已接入', time:agent.lastSeen, attention:false});
  }
  const reports = Array.from(statuses.values()).sort((a,b) => b.time - a.time);
  const nodes = reports.map(({look, label, time, attention}) => {
    const item = document.createElement('span');
    item.title = [look.name, label, relativeTime(time)].join(' · ');
    item.className = 'live-agent';
    if (attention) item.classList.add('needs-attention');
    const state = document.createElement('small');
    state.textContent = label;
    const labelNode = document.createElement('span');
    labelNode.textContent = look.name;
    item.append(agentChip(look, 'live-mark'), labelNode, state);
    return item;
  });
  strip.classList.toggle('compact', nodes.length > 2);
  strip.replaceChildren(...(nodes.length ? nodes : ['Agent 暂无报告']));
  strip.parentElement!.setAttribute('aria-label', nodes.map(n => n.title).join('，') || 'Agent 暂无报告');

  for (const host of ['dsh', 'agy', 'workbuddy', 'doubao', 'cursor', 'hermes']) {
    const badge = document.getElementById(`${host}-status-badge`);
    const activity = recent.find((row) => agentTarget(row.agent || row.provider) === host);
    const seen = registered.some((agent) => agentTarget(agent.id) === host);
    if (badge) {
      badge.textContent = activity ? `最近报告 · ${relativeTime(activity.updatedAt)}` : seen ? '已登记 · 暂无任务' : '尚无报告';
      badge.classList.toggle('badge-muted', !activity);
    }
  }
  const represented = new Set<string>();
  const rows: { id: string; look: AgentLook; title: string; label?: string; detail: string; attention?: boolean }[] = [];
  const shown = activities.slice(0, 6);
  for (const activity of shown) {
    const id = activity.agent || activity.provider;
    represented.add(id);
    const registeredAgent = registered.find((agent) => agent.id === id || agent.id === activity.provider);
    const look = agentLook({
      id,
      provider: activity.provider,
      name: activity.name || registeredAgent?.name,
      badge: activity.badge || registeredAgent?.badge,
      logo: activity.logo ?? registeredAgent?.logo,
      color: activity.color || registeredAgent?.color,
    });
    rows.push({
      id,
      look,
      // Several sessions of one host are several rows; the session name is what tells them
      // apart, so it is the row's name and the host lives in the icon (and the hover).
      label: activity.label,
      title: activity.label ? `${look.name} · ${activity.label}` : look.name,
      detail: `${activityStateLabel(activity)} · ${relativeTime(activity.updatedAt)}`,
      attention: activity.attention,
    });
  }
  for (const agent of registered) {
    if (represented.has(agent.id)) continue;
    const look = agentLook(agent);
    rows.push({ id: agent.id, look, title: look.name, detail: `已登记 · 暂无实时任务 · 最近 ${relativeTime(agent.lastSeen)}` });
  }
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'home-empty';
    empty.textContent = '还没有 Agent 接入；接入后，最近任务会出现在这里。';
    container.append(empty);
    return [];
  }
  for (const row of rows.slice(0, 6)) {
    const button = document.createElement('button');
    button.className = 'home-agent-row';
    button.type = 'button';
    button.dataset.agentTarget = agentTarget(row.id) ?? '';
    button.title = button.dataset.agentTarget ? `${row.title} · 打开接入详情` : row.title;
    const badge = agentChip(row.look, 'home-agent-badge');
    const copy = document.createElement('span');
    copy.className = 'home-agent-copy';
    const name = document.createElement('strong');
    name.textContent = `${row.attention ? '● ' : ''}${row.label ?? row.look.name}`;
    const detail = document.createElement('span');
    detail.className = 'home-agent-detail';
    detail.textContent = row.detail;
    copy.append(name, detail);
    const arrow = document.createElement('span');
    arrow.className = 'home-agent-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML = button.dataset.agentTarget ? uiIcon('chevron-right') : '';
    button.append(badge, copy, arrow);
    container.append(button);
  }
  return shown.filter((row) => row.attention).map(({ key, revision }) => ({ key, revision }));
}

/**
 * The per-agent permission table and the call log.
 *
 * Both halves are here because neither works alone. A tier the user cannot see the consequences
 * of is a setting they will never touch; a log with nothing to change in response to it is a
 * wall of text. Granting `trusted` and then watching the next few calls land is the actual
 * workflow this is for.
 */
async function initAgentPermissions(): Promise<void> {
  const rows = document.getElementById('agent-permission-rows');
  const logRows = document.getElementById('agent-log-rows');
  const result = document.getElementById('agent-permission-result');
  const fieldsLabel = document.getElementById('perm-settings-fields');
  const logNote = document.getElementById('agent-log-note');

  function renderAgents(data: AgentActivity) {
    if (!rows) return;
    rows.innerHTML = '';
    if (!data.agents.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.textContent = '还没有 agent 调用过。接上一个之后它会出现在这里。';
      tr.append(td);
      rows.append(tr);
      return;
    }
    // Most recently active first - the one you are about to make a decision about is almost
    // always the one that just did something.
    const sorted = [...data.agents].sort((a, b) => b.lastSeen - a.lastSeen);
    for (const agent of sorted) {
      const tr = document.createElement('tr');

      const who = document.createElement('td');
      // Same look as the home rows and the bubble (agentLook) - the tier table must not be the
      // one place an agent regresses to its raw id or two anonymous letters.
      const look = agentLook(agent);
      const whoCopy = document.createElement('span');
      whoCopy.textContent = look.name;
      whoCopy.title = agent.id;
      who.append(agentChip(look, 'agent-mark-inline'), whoCopy);
      if (!agent.seen) {
        const note = document.createElement('span');
        note.className = 'hint';
        note.textContent = '（本次运行还没来过）';
        who.append(note);
      }

      const tier = document.createElement('td');
      const select = document.createElement('select');
      for (const value of data.permissions) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        if (value === agent.permission) {
          option.selected = true;
          // Reflected as an attribute as well as a property. The property alone is what the
          // browser acts on, but it does not serialise - so the rendered page would not say
          // which tier is in force, and a permissions UI whose state cannot be read back is
          // one nobody can check.
          option.setAttribute('selected', '');
        }
        select.append(option);
      }
      select.addEventListener('change', async () => {
        try {
          const message = await invoke<string>('set_agent_permission', {
            id: agent.id,
            permission: select.value,
          });
          if (result) {
            result.textContent = message;
            result.hidden = false;
          }
        } catch (error) {
          if (result) {
            result.textContent = String(error);
            result.hidden = false;
          }
        }
        await refresh();
      });
      tier.append(select);

      const claims = document.createElement('td');
      claims.textContent = String(agent.claims);
      const seen = document.createElement('td');
      seen.textContent = relativeTime(agent.lastSeen);

      tr.append(who, tier, claims, seen);
      rows.append(tr);
    }
  }

  function renderLog(data: AgentActivity) {
    if (!logRows) return;
    logRows.innerHTML = '';
    if (!data.log.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = '还没有调用。';
      tr.append(td);
      logRows.append(tr);
      return;
    }
    const byId = new Map(data.agents.map((agent) => [agent.id, agent]));
    for (const call of data.log.slice(0, 60)) {
      const tr = document.createElement('tr');
      for (const text of [
        relativeTime(call.at),
        agentLook(byId.get(call.agent) ?? { id: call.agent }).name,
        call.surface,
        call.asked,
        OUTCOME_LABEL[call.outcome] ?? call.outcome,
      ]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      // The reason is the whole point of a refused row - without it the log says an integration
      // stopped working and not why.
      if (call.reason) tr.title = call.reason;
      logRows.append(tr);
    }
  }

  async function refresh() {
    try {
      const data = await invoke<AgentActivity>('get_agent_activity');
      renderAgents(data);
      renderLog(data);
      const receipts = renderHomeAgents(data);
      // Only acknowledge the snapshot the user can see. A background window or another page
      // must not silently consume reminders; the revision also protects arrivals during fetch.
      if (receipts.length && document.hasFocus() && !document.hidden
          && document.getElementById('page-journal')?.classList.contains('active')) {
        await invoke('acknowledge_activity', { receipts });
      }
      if (fieldsLabel) fieldsLabel.textContent = data.settingsFields.join(' / ');
      if (logNote) {
        logNote.textContent =
          `最近 ${data.log.length} 条（最多留 200），内存里，重启清空。只记要了什么字段和结果，不记内容——`
          + `你写给伙伴的话、伙伴记住的事，都不在这里。设置写入限速：每 ${Math.round(data.writeWindowMs / 1000)} 秒 ${data.writeLimit} 次。`;
      }
    } catch (error) {
      console.error('[lingxi-management] get_agent_activity failed', error);
      const homeSummary = document.getElementById('home-agent-summary');
      if (homeSummary) {
        const note = document.createElement('p');
        note.className = 'home-empty';
        note.textContent = '暂时读不到 Agent 状态，请稍后再看。';
        homeSummary.replaceChildren(note);
      }
    }
  }

  await refresh();
  // The log is the live half of this page: a user who just granted a tier is watching for the
  // next call to land.
  let update = 0;
  void listen('agent-activity-changed', () => {
    if (update || document.hidden) return;
    update = window.setTimeout(() => { update = 0; void refresh(); }, 150);
  }).catch(() => {});
  window.setInterval(() => { if (!document.hidden) void refresh(); }, 4000);
  window.addEventListener('focus', () => void refresh());
  window.addEventListener('lingxi-page-change', () => void refresh());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });
}

interface Reminder {
  id: string;
  text: string;
  due: number;
  mood: string;
  repeat_every_minutes: number;
  from?: string;
}

/** "今天 09:30" / "明天 14:50" / "9月30日 10:00" - a reminder list is read by the clock. */
function reminderWhen(due: number): string {
  const at = new Date(due);
  const time = at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const today = new Date();
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(today)) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `明天 ${time}`;
  return `${at.getMonth() + 1}月${at.getDate()}日 ${time}`;
}

function reminderRepeat(minutes: number): string | null {
  if (!minutes) return null;
  if (minutes === 1440) return '每天';
  if (minutes === 10080) return '每周';
  if (minutes % 60 === 0) return `每 ${minutes / 60} 小时`;
  return `每 ${minutes} 分钟`;
}

/** 首页 · 提醒与日程: everything the cat has been asked to bring up, cancelable, and a way to add one. */
async function initHomeReminders(): Promise<void> {
  const list = document.getElementById('home-reminder-list');
  const form = document.getElementById('home-reminder-form') as HTMLFormElement | null;
  const timeInput = document.getElementById('home-reminder-time') as HTMLInputElement | null;
  const textInput = document.getElementById('home-reminder-text') as HTMLInputElement | null;
  const daily = document.getElementById('home-reminder-daily') as HTMLInputElement | null;
  const result = document.getElementById('home-reminder-result');
  if (!list) return;

  const toggle = document.querySelector<HTMLInputElement>('#health-toggle')!;
  const health = document.getElementById('health')!;
  const plans = document.getElementById('health-list')!;
  const summary = document.getElementById('health-state')!;
  const metricsBox = document.getElementById('health-metrics');
  type DynamicPlanEntry = {
    kind: string;
    title: string;
    timingLabel: string;
    predictedClock?: string;
    dueInMinutes: number;
    reason: string;
    priority: string;
  };
  type WellnessSummary = {
    continuousActiveMinutes: number;
    todayActiveMinutes: number;
    interactionsLast15m: number;
    interactionsLast60m: number;
    interactionsToday: number;
    recentFailuresLast20m: number;
    avgTurnIntervalMinutes?: number | null;
    dominantWorkKind?: string | null;
    workloadScore?: number;
    cadence: string;
    rhythmSummary: string;
    dynamicPlan: DynamicPlanEntry[];
  };
  let adaptiveEnabled = true;
  let changing = false;
  let request = 0;
  const renderDynamicHealth = (w: WellnessSummary | null) => {
    if (metricsBox) {
      metricsBox.replaceChildren();
      if (w) {
        const cadenceMap: Record<string, string> = {
          idle: '节律空闲',
          steady: '节奏平稳',
          intense: '节奏偏紧',
          overheated: '高频过热',
        };
        const chips: Array<{ text: string; cls?: string }> = [
          { text: `连续 ${w.continuousActiveMinutes} 分` },
          { text: `近15分 ${w.interactionsLast15m} 次` },
          ...(w.dominantWorkKind ? [{ text: w.dominantWorkKind }] : []),
          ...(typeof w.workloadScore === 'number' && w.workloadScore > 0 ? [{ text: `负荷 ${w.workloadScore}` }] : []),
          {
            text: cadenceMap[w.cadence] ?? '节奏平稳',
            cls: w.cadence === 'overheated' ? 'is-overheated' : w.cadence === 'intense' ? 'is-intense' : undefined,
          },
        ];
        for (const c of chips) {
          const span = document.createElement('span');
          span.className = `health-metric-chip${c.cls ? ` ${c.cls}` : ''}`;
          span.textContent = c.text;
          metricsBox.append(span);
        }
      }
    }
    summary.textContent = !adaptiveEnabled
      ? uiText('已暂停动态健康关怀，开启后按专注时长与交互频率提醒休息。')
      : w?.rhythmSummary || uiText('根据专注时长与交互频率动态推算休息时机。');
    plans.replaceChildren();
    const items = w?.dynamicPlan ?? [];
    if (items.length) {
      for (const item of items) {
        const li = document.createElement('li');
        const top = document.createElement('div');
        top.className = 'health-item-top';
        const title = document.createElement('span');
        title.className = 'health-item-title';
        title.textContent = item.title;
        const clock = document.createElement('time');
        clock.textContent = item.dueInMinutes > 0 && item.predictedClock
          ? `${item.timingLabel} · ${item.predictedClock}`
          : item.timingLabel;
        top.append(title, clock);
        const reason = document.createElement('span');
        reason.className = 'health-item-reason';
        reason.textContent = item.reason;
        li.append(top, reason);
        plans.append(li);
      }
    } else {
      for (const { time, text, en } of healthPlan) {
        const li = document.createElement('li');
        const top = document.createElement('div');
        top.className = 'health-item-top';
        const title = document.createElement('span');
        title.className = 'health-item-title';
        title.textContent = language === 'en' ? en : text;
        const clock = document.createElement('time');
        clock.textContent = time;
        top.append(title, clock);
        li.append(top);
        plans.append(li);
      }
    }
  };

  const restedBtn = document.getElementById('health-rested') as HTMLButtonElement | null;
  if (restedBtn) {
    restedBtn.onclick = async () => {
      restedBtn.disabled = true;
      try {
        const updated = await invoke<WellnessSummary>('ack_wellness_break');
        renderDynamicHealth(updated);
        notify('已记录本次休息，专注计时与节律已重置');
      } catch (err) {
        notify(String(err));
      } finally {
        restedBtn.disabled = false;
      }
    };
  }

  toggle.onchange = async () => {
    const enabled = toggle.checked;
    changing = toggle.disabled = true;
    request++;
    try {
      await invoke('set_adaptive_health', { enabled });
      adaptiveEnabled = enabled;
      notify(enabled ? '智能健康节律已开启' : '已关闭动态健康提醒，其他日程保留');
    } catch (err) {
      toggle.checked = !enabled;
      notify(String(err));
    } finally {
      changing = false;
      await refresh();
      toggle.disabled = false;
    }
  };

  health.addEventListener('click', () => {
    void refresh();
  });
  void listen<boolean>('health-plan-changed', (event) => {
    adaptiveEnabled = event.payload;
    void refresh();
  });
  void listen<string>('scene-changed', (event) => {
    try { localStorage.setItem(sceneKey, event.payload); } catch { /* ignore */ }
    window.dispatchEvent(new Event('lingxi:scene-changed'));
  });
  void listen<{ sfx?: boolean; volume?: number }>('voice-settings', (event) => {
    if (typeof event.payload?.sfx === 'boolean') fxMusic.enabled = event.payload.sfx;
    if (typeof event.payload?.volume === 'number') fxMusic.volume = event.payload.volume;
    if (!fxMusic.enabled) fxMusic.stop();
  });
  window.setInterval(() => {
    const panel = document.getElementById('health-panel');
    if (panel && !panel.hidden) void refresh();
  }, 30_000);

  async function refresh() {
    if (changing) return;
    const ticket = ++request;
    let reminders: Reminder[];
    let wellness: WellnessSummary | null = null;
    try {
      const [remList, statusObj, wellObj] = await Promise.all([
        invoke<Reminder[]>('get_reminders'),
        invoke<{ adaptiveHealth?: boolean; scene?: string; voice?: { sfx?: boolean; volume?: number } }>('get_status').catch(() => null),
        invoke<WellnessSummary>('get_wellness_summary').catch(() => null),
      ]);
      reminders = remList;
      wellness = wellObj;
      if (typeof statusObj?.adaptiveHealth === 'boolean') adaptiveEnabled = statusObj.adaptiveHealth;
      if (typeof statusObj?.scene === 'string' && statusObj.scene) {
        let prevScene: string | null = null;
        try { prevScene = localStorage.getItem(sceneKey); } catch { /* ignore */ }
        if (prevScene !== statusObj.scene) {
          try { localStorage.setItem(sceneKey, statusObj.scene); } catch { /* ignore */ }
          window.dispatchEvent(new Event('lingxi:scene-changed'));
        }
      }
      if (typeof statusObj?.voice?.sfx === 'boolean') fxMusic.enabled = statusObj.voice.sfx;
      if (typeof statusObj?.voice?.volume === 'number') fxMusic.volume = statusObj.voice.volume;
    } catch (error) {
      console.error('[lingxi-management] get_reminders failed', error);
      return;
    }
    if (ticket !== request) return;
    toggle.checked = adaptiveEnabled;
    toggle.disabled = false;
    health.classList.toggle('is-on', adaptiveEnabled);
    renderDynamicHealth(wellness);
    list!.replaceChildren();
    if (!reminders.length) {
      const empty = document.createElement('p');
      empty.className = 'home-empty';
      empty.textContent = '还没有提醒。在下面加一条，或者跟 Claude 说「每天九点半提醒我站会」。';
      list!.append(empty);
      return;
    }
    for (const reminder of reminders) {
      const row = document.createElement('div');
      row.className = 'home-reminder-row';
      const when = document.createElement('span');
      when.className = 'home-reminder-when';
      when.textContent = reminderWhen(reminder.due);
      const text = document.createElement('span');
      text.className = 'home-reminder-text';
      text.textContent = reminder.text;
      text.title = reminder.text;
      row.append(when, text);
      const repeat = reminderRepeat(reminder.repeat_every_minutes);
      if (repeat) {
        const tag = document.createElement('span');
        tag.className = 'home-reminder-tag';
        tag.textContent = repeat;
        row.append(tag);
      }
      if (reminder.from) {
        const from = document.createElement('span');
        from.className = 'home-reminder-from';
        from.textContent = reminder.id.startsWith('health:') ? '健康计划' : reminder.from === '你' ? '你设的' : `${agentLook({ id: reminder.from }).name} 设的`;
        row.append(from);
      }
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = '取消';
      cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        await invoke('delete_reminder', { id: reminder.id }).catch(() => {});
        void refresh();
      });
      row.append(cancel);
      list!.append(row);
    }
  }

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!timeInput?.value || !textInput?.value.trim()) return;
    const [hours, minutes] = timeInput.value.split(':').map(Number);
    const due = new Date();
    due.setHours(hours, minutes, 0, 0);
    // A time already past today means tomorrow, as `lingxi remind 09:30` does.
    if (due.getTime() <= Date.now()) due.setDate(due.getDate() + 1);
    try {
      await invoke('add_reminder', {
        text: textInput.value.trim(),
        due: due.getTime(),
        repeatEveryMinutes: daily?.checked ? 1440 : 0,
      });
      if (result) result.textContent = `已设好：${reminderWhen(due.getTime())}${daily?.checked ? '，每天' : ''}`;
      textInput.value = '';
      void refresh();
    } catch (error) {
      if (result) result.textContent = String(error);
    }
  });

  await refresh();
  // A reminder that fires leaves the list, and an agent can add one at any moment.
  window.setInterval(() => void refresh(), 10_000);
}

interface CodexStatus {
  state: 'installed' | 'installed_fanout' | 'not_installed' | 'conflict' | 'unparsable' | 'unavailable';
  configPath?: string;
  configExists?: boolean;
  mcpInstalled?: boolean;
  skillInstalled?: boolean;
  existingNotify?: string;
  reason?: string;
}

/**
 * The Codex panel.
 *
 * Structurally the same as Claude Code's, with one state Claude Code cannot have: `conflict`.
 * Codex's `notify` is a single TOML key, so a machine that already has one is a machine where
 * installing would delete someone else's integration - silently, because Codex just stops
 * calling it. That is not "cannot install", it is "installing would break something", and the
 * panel has to make the difference visible: the button goes away and the other tool's command
 * is shown verbatim so the user can see whose it is.
 */
async function initCodexAdapter(): Promise<void> {
  const badge = document.getElementById('codex-status-badge');
  const detail = document.getElementById('codex-status-detail');
  const nextStep = document.getElementById('codex-next-step');
  const parts = document.getElementById('codex-parts');
  const connect = document.getElementById('codex-connect') as HTMLButtonElement | null;
  const skillConnect = document.getElementById('codex-skill-connect') as HTMLButtonElement | null;
  const disconnect = document.getElementById('codex-disconnect') as HTMLButtonElement | null;
  const result = document.getElementById('codex-connect-result');
  const conflict = document.getElementById('codex-conflict');
  const conflictExisting = document.getElementById('codex-conflict-existing');
  const mcpHint = document.getElementById('codex-mcp-hint');
  const mcpSnippet = document.getElementById('codex-mcp-snippet');

  function render(status: CodexStatus) {
    const installed = status.state === 'installed' || status.state === 'installed_fanout';
    const skillReady = Boolean(status.skillInstalled);
    const mcpReady = Boolean(status.mcpInstalled);
    if (parts) parts.textContent = `skill ${skillReady ? '✓ 已装' : '○ 未装'}  ·  回合通知 ${installed ? '✓ 已接' : '○ 未接'}  ·  MCP ${mcpReady ? '✓ 已配置' : '○ 可选'}`;
    if (nextStep) {
      nextStep.textContent = status.state === 'conflict'
        ? skillReady ? '下一步：用仓库安装器合并回合通知，并保留现有通知器。' : '下一步：先接入 skill；再用仓库安装器合并回合通知。'
        : !skillReady && !installed
          ? '下一步：点击「接入 skill 与通知」，然后重启 Codex。'
          : !skillReady
            ? '下一步：点击「接入 skill」，然后重启 Codex。'
            : !installed
              ? '下一步：接入回合通知，让伙伴自动知道 Codex 何时结束回复。'
              : '已可使用：skill 负责理解任务，通知负责自动报回合结束；MCP 按需添加。';
    }
    if (badge) {
      badge.textContent = {
        installed: skillReady ? '● 已接入' : '◐ 部分接入',
        installed_fanout: skillReady ? '● 已接入' : '◐ 部分接入',
        not_installed: '○ 未接入',
        conflict: '⚠ 有冲突',
        unparsable: '⚠ 配置读不了',
        unavailable: '— 不可用',
      }[status.state];
      badge.classList.toggle('badge-muted', !installed);
    }
    if (detail) {
      detail.textContent = {
        installed: `通知已接入；skill ${status.skillInstalled ? '已接入' : '待接入'}。重启 Codex 后生效。`,
        installed_fanout: `通知包装器已连接灵犀；skill ${status.skillInstalled ? '已接入' : '待接入'}。`,
        not_installed: status.configExists
          ? `${status.configPath} 里还没有 notify。`
          : `还没有 ${status.configPath}——接入时会建一个。`,
        conflict: '没有改动你的配置。原因见下。',
        unparsable: `${status.configPath} 不是合法的 TOML，所以这里不会去写它——先修好文件再来。`,
        unavailable: status.reason ?? '读不到 Codex 配置。',
      }[status.state];
    }
    // Installing is offered only when it is actually safe to write.
    if (connect) connect.hidden = status.state !== 'not_installed';
    if (skillConnect) skillConnect.hidden = Boolean(status.skillInstalled);
    if (disconnect) disconnect.hidden = status.state !== 'installed';
    if (conflict) conflict.hidden = status.state !== 'conflict';
    if (conflictExisting) conflictExisting.textContent = status.existingNotify ?? '';
    // The MCP half is only worth showing once the deterministic half is in place - before that
    // it is one more thing to read on a panel where nothing is connected yet.
    const showMcp = installed && !status.mcpInstalled;
    if (mcpHint) mcpHint.hidden = !showMcp;
    if (mcpSnippet) mcpSnippet.hidden = !showMcp;
  }

  async function refresh() {
    try {
      render(await invoke<CodexStatus>('codex_integration_status'));
    } catch (error) {
      console.error('[lingxi-management] codex_integration_status failed', error);
      render({ state: 'unavailable', reason: String(error) });
    }
  }

  async function act(command: 'install_codex_notify' | 'install_codex_skill' | 'uninstall_codex_notify') {
    try {
      const message = await invoke<string>(command);
      if (result) {
        result.textContent = message;
        result.hidden = false;
      }
    } catch (error) {
      if (result) {
        // The refusal text explains what is in the way and how to keep both - show it as it
        // is rather than flattening it to "失败".
        result.textContent = String(error);
        result.hidden = false;
      }
    }
    await refresh();
  }

  connect?.addEventListener('click', () => void act('install_codex_notify'));
  skillConnect?.addEventListener('click', () => void act('install_codex_skill'));
  disconnect?.addEventListener('click', () => void act('uninstall_codex_notify'));
  await refresh();
}

async function initClaudeAdapter() {
  try {
    claudePlugin = await invoke<ClaudePluginStatus>('claude_plugin_status');
  } catch {
    // older backend - behave as before, hooks only
  }
  let connected = false;
  try {
    connected = await invoke<boolean>('claude_hooks_installed');
  } catch {
    // command unavailable for some reason - leave connected=false, UI shows "未接入"
  }
  let hasLiveEvent = false;
  try {
    const events = await invoke<TaskEvent[]>('get_claude_task_events');
    for (const e of events) {
      try {
        if (claudeTasks.apply(e)) hasLiveEvent = true;
      } catch {
        // a malformed stored event shouldn't break the rest of the list
      }
    }
    renderClaudeTaskList();
  } catch {
    // no events yet - fine, list stays empty
  }
  setClaudeConnectedUi(connected, hasLiveEvent);

  document.getElementById('claude-connect')?.addEventListener('click', async () => {
    const resultEl = document.getElementById('claude-connect-result');
    try {
      const message = await invoke<string>('install_claude_hooks');
      if (resultEl) {
        resultEl.textContent = message;
        resultEl.hidden = false;
      }
      connected = true;
      setClaudeConnectedUi(connected, hasLiveEvent);
    } catch (error) {
      if (resultEl) {
        resultEl.textContent = `接入失败：${String(error)}`;
        resultEl.hidden = false;
      }
    }
  });

  document.getElementById('claude-disconnect')?.addEventListener('click', async () => {
    const resultEl = document.getElementById('claude-connect-result');
    try {
      const message = await invoke<string>('uninstall_claude_hooks');
      if (resultEl) {
        resultEl.textContent = message;
        resultEl.hidden = false;
      }
      connected = false;
      hasLiveEvent = false;
      setClaudeConnectedUi(connected, hasLiveEvent);
    } catch (error) {
      if (resultEl) {
        resultEl.textContent = `断开失败：${String(error)}`;
        resultEl.hidden = false;
      }
    }
  });

  void listen<TaskEvent>('claude-task-event', (event) => {
    try {
      if (claudeTasks.apply(event.payload)) {
        hasLiveEvent = true;
        connected = true; // a live event is proof hooks are installed even if the earlier check raced
        renderClaudeTaskList();
        setClaudeConnectedUi(connected, hasLiveEvent);
      }
    } catch {
      // validateTaskEvent rejected it (shouldn't happen - src-tauri only emits shapes it
      // built itself) - drop silently rather than crash the whole management window
    }
  });
}

async function main() {
  await initModelAssets();
  mountIcons();
  setupNav();
  setupHomeHero();
  document.getElementById('scene-undo')!.onclick=undoDamage;
  document.addEventListener('keydown',e=>{
    if(companionForm!=='human' || !(e.metaKey||e.ctrlKey) || e.key.toLowerCase()!=='z' ||
      e.shiftKey || (e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable]')) ||
      !tearsOf(currentHumanLookMap().tears).length) return;
    e.preventDefault();
    undoDamage();
  });
  void listen<Record<string,string[]>>('set-human-lines',({payload})=>{
    humanLines = payload && typeof payload === 'object' ? payload : {};
    renderHumanActionGrid();
  }).catch(()=>{});
  void listen<{model:string;looks:Record<string,string>}>('set-human-looks',({payload:{model,looks}})=>{
    if(model===currentHuman().id && Object.entries(looks).every(([k,v])=>currentHumanLookMap()[k]===v)) return;
    activeHumanLooks[model]={...activeHumanLooks[model],...looks};
    saveHumanLooks();
    if(companionForm!=='human'||model!==currentHuman().id) return;
    updateSceneTools();
    syncHumanPreviews();
    renderHumanConfig();
  }).catch(()=>{});
  document.getElementById('scene-shoes')!.onclick = () => pickOutfit('shoes');
  document.getElementById('scene-reset')!.onclick = () => document.getElementById('stage-reset-view')!.click();
  setupAccordion();
  renderPlayPage();
  setupAppearanceTabs();
  window.addEventListener('lingxi-page-change', () => syncHumanPreviews());
  renderKittenModelOptions(activeKittenModel);
  renderKittenCoatCards(activeKittenCoat);
  renderCameraOptions('game');
  renderToyOptions();
  renderCompanionForm();

  const version = document.getElementById('app-version');
  if (version) {
    const v = await getVersion().catch(() => null);
    if (v) version.textContent = `灵犀 v${v}`;
  }
  const status = await invoke<Status>('get_status').catch(() => null);
  const installed = status?.kittenAvailability === 'available' || import.meta.env.VITE_LINGXI_KITTEN === '1';
  hasModelE = status?.kittenModelE !== false;
  if (installed) catPreview = setupCatPreview();
  if (!installed) {
    document.getElementById('skin-title')!.closest('section')!.hidden = true;
    document.getElementById('cat-live-loader')!.hidden = true;
    document.getElementById('home-cat-image')!.hidden = false;
    const setup = document.getElementById('pack-help')!;
    setup.hidden = false;
    setup.textContent = language==='en' ? '3D setup · Local model pack and Chrome required ↗' : '设置 3D 伙伴 · 需本地模型包和 Chrome ↗';
    setup.onclick=()=>void openUrl('https://lingxi.vyagent.com/#setup');
    document.getElementById('cat-open-lightbox')!.hidden = true;
  }
  if (!status) {
    renderHomeHero();
    document.getElementById('kitten-model-hint')!.textContent = '3D 实时';
    return;
  }
  setCompanionForm(status.form);
  setHumanModel(status.humanModel);
  humanNames = status.humanNames ?? {};
  humanLines = status.humanLines ?? {};
  if (status.humanLooks && typeof status.humanLooks === 'object') {
    activeHumanLooks = { ...activeHumanLooks, ...status.humanLooks };
    saveHumanLooks();
  }
  setActiveSizeButton(status.scale);
  setVisibilityButtonLabel(status.visible);
  setIdentityFields(status.catName, status.catPersonality);
  setTraitSliders(status.personalityTraits);
  setActiveBehaviorPreset(status.behaviorPreset);
  activeKittenModel = normalizeKittenModel(status.kittenModel);
  activeKittenCoat = normalizeKittenCoat(status.kittenCoat);
  renderCameraOptions(status.camera);
  kittenAvailability = status.kittenAvailability ?? 'missing-pack';
  void listen<string>('kitten-error', (e) => {
    notify(e.payload);
    const hint = document.getElementById('kitten-model-hint');
    if (hint) hint.textContent = e.payload;
  });
  renderKittenModelOptions(activeKittenModel);
  renderKittenCoatCards(activeKittenCoat);
  renderToyOptions();
  renderCompanionForm();

  for (const selector of SIZE_BUTTON_GROUPS) {
    document.querySelectorAll<HTMLButtonElement>(selector).forEach((btn) => {
      btn.addEventListener('click', () => {
        const scale = Number(btn.dataset.scale);
        void invoke('set_scale', { scale });
      });
    });
  }

  const autoEffectsToggle = document.getElementById('auto-effects-enabled') as HTMLInputElement;
  const autoEffectsStatus = document.getElementById('auto-effects-status') as HTMLElement;
  const syncAutoEffects = (enabled: boolean) => {
    autoEffectsToggle.checked = enabled;
    autoEffectsStatus.textContent = enabled
      ? '已开启：闲着时会自己偶尔给你小惊喜，Agent 也会挑合适时机。'
      : '已关闭：不会自动播放特效；手动特效仍可使用。';
  };
  syncAutoEffects(status.autoEffects?.enabled === true);
  autoEffectsToggle.addEventListener('change', async () => {
    autoEffectsToggle.disabled = true;
    try {
      await invoke('set_auto_effects', { enabled: autoEffectsToggle.checked });
      syncAutoEffects(autoEffectsToggle.checked);
    } catch (error) {
      const current = await invoke<Status>('get_status');
      syncAutoEffects(current.autoEffects?.enabled === true);
      autoEffectsStatus.textContent = `设置未保存：${String(error)}`;
    } finally { autoEffectsToggle.disabled = false; }
  });
  void listen<boolean>('auto-effects-enabled', event => syncAutoEffects(event.payload));

  setupVoiceSettings(status.voice);

  const inputAvoidanceToggle = document.getElementById('input-avoidance-enabled') as HTMLInputElement;
  const inputAvoidancePermission = document.getElementById('input-avoidance-permission') as HTMLButtonElement;
  const inputAvoidanceStatus = document.getElementById('input-avoidance-status') as HTMLElement;
  async function refreshInputAvoidance() {
    try {
      const state = await invoke<{ enabled: boolean; trusted: boolean }>('input_avoidance_status');
      inputAvoidanceToggle.checked = state.enabled;
      inputAvoidancePermission.hidden = !state.enabled || state.trusted;
      inputAvoidanceStatus.textContent = !state.enabled ? '已关闭输入区域避让，鼠标避让仍然生效。'
        : state.trusted ? '已开启，伙伴会自动让开正在输入的区域。'
        : '需要给「灵犀」辅助功能权限才能检测输入位置；当前仅有鼠标避让。';
    } catch { inputAvoidanceStatus.textContent = '暂时无法读取输入避让状态，请稍后重试。'; }
  }
  inputAvoidanceToggle.addEventListener('change', async () => {
    inputAvoidanceToggle.disabled = true;
    try { await invoke('set_input_avoidance', { enabled: inputAvoidanceToggle.checked }); }
    finally { inputAvoidanceToggle.disabled = false; await refreshInputAvoidance(); }
  });
  inputAvoidancePermission.addEventListener('click', async () => {
    await invoke('request_input_avoidance_permission');
    await openUrl('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
    await refreshInputAvoidance();
  });
  void refreshInputAvoidance();
  window.setInterval(() => {
    if (!document.hidden && document.getElementById('page-settings')?.classList.contains('active')) void refreshInputAvoidance();
  }, 2000);

  document.getElementById('toggle-visibility')?.addEventListener('click', async () => {
    const current = await invoke<Status>('get_status');
    void invoke('set_companion_visible', { visible: !current.visible });
  });


  if (import.meta.env.DEV) {
    document.querySelectorAll<HTMLElement>('[data-dev-only]').forEach((element) => { element.hidden = false; });
    document.getElementById('open-debug')?.addEventListener('click', () => void invoke('open_debug_window'));
  }

  // --- 自定义资源 ---
  const assetStatus = document.getElementById('asset-status');
  // Set when a reload is awaiting the companion window's completion event, consumed by the
  // custom-assets-reloaded listener below. Null means nothing pending.
  let pendingAssetRefreshMessage: string | null = null;
  async function refreshAssetStatus(extra?: string) {
    if (!assetStatus) return;
    const errors = await invoke<string[]>('get_asset_errors').catch(() => [] as string[]);
    if (errors.length) {
      assetStatus.className = 'hint asset-error';
      assetStatus.textContent = `有 ${errors.length} 个文件没能生效（已保留内置版本）：\n${errors.join('\n')}`;
    } else {
      assetStatus.className = 'hint';
      assetStatus.textContent = extra ?? '当前没有检测到问题。';
    }
  }
  void refreshAssetStatus();

  document.getElementById('open-assets')?.addEventListener('click', () => {
    void invoke('open_assets_dir').catch((error) => {
      if (assetStatus) assetStatus.textContent = `打开失败：${String(error)}`;
    });
  });
  document.getElementById('install-templates')?.addEventListener('click', async () => {
    try {
      // The built-in data is sent from here rather than duplicated in Rust - one copy, so the
      // templates can never drift from what the app actually ships with.
      const dir = await invoke<string>('install_asset_templates', {
        actions: actionCatalogue,
        expressions: BUILT_IN_EXPRESSIONS,
        skins: skinCatalogue,
        readme: ASSETS_README,
        overwrite: false,
      });
      await refreshAssetStatus(`模板已写入：${dir}（已存在的文件不会被覆盖）`);
    } catch (error) {
      if (assetStatus) assetStatus.textContent = `导出失败：${String(error)}`;
    }
  });
  document.getElementById('reload-assets')?.addEventListener('click', async () => {
    try {
      await invoke('reload_custom_assets');
      // The companion window re-reads and reports asynchronously; asking immediately shows the
      // PREVIOUS load's theme list. Listen for its completion event instead of guessing a
      // delay: the 700ms guess raced a slow disk (stale list) and annoyed nobody on a fast one.
      pendingAssetRefreshMessage = '已重新加载。';
    } catch (error) {
      if (assetStatus) assetStatus.textContent = `重新加载失败：${String(error)}`;
    }
  });
  // Fired by the companion window (main.ts) once loadCustomAssets has actually finished; see
  // the emit in its reload-custom-assets listener.
  void listen('custom-assets-reloaded', () => {
    if (pendingAssetRefreshMessage !== null) {
      const message = pendingAssetRefreshMessage;
      pendingAssetRefreshMessage = null;
      void refreshAssetStatus(message);
    }
  });

  for (const id of ['reset-position', 'topbar-reset']) {
    document.getElementById(id)?.addEventListener('click', () => {
      void invoke('reset_position');
    });
  }

  const save = document.querySelector<HTMLButtonElement>('#save-identity')!;
  const input = document.querySelector<HTMLInputElement>('#cat-name-input')!;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { input.blur(); save.click(); }
  });
  save.onclick = async () => {
    const name = input.value.trim();
    const model = activeHumanModel;
    save.disabled = true;
    try {
      if (companionForm === 'human') {
        await invoke('set_human_name', {model, name});
        humanNames[model] = name;
      } else {
        const personality = document.querySelector<HTMLTextAreaElement>('#cat-personality-input')!.value;
        await invoke('set_cat_identity', {name, personality});
        companionName = name || '灵犀';
      }
      renderBrand();
      renderHomeModelSwitcher();
      notify('昵称已保存');
    } catch { notify('昵称保存失败，请重试'); }
    finally { save.disabled = false; }
  };

  // Committed on 'change' (pointer release), not every 'input' tick - these persist to
  // disk and broadcast an event on every call (see TrayState::persist), so firing on
  // every intermediate drag frame would mean dozens of disk writes per slider drag.
  document.querySelectorAll<HTMLInputElement>('.trait-slider input').forEach((input) => {
    input.addEventListener('change', () => {
      void invoke('set_personality_traits', { traits: readTraitSliders() });
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#behavior-preset-options button').forEach((btn) => {
    btn.addEventListener('click', () => {
      void invoke('set_behavior_preset', { preset: btn.dataset.preset });
    });
  });

  void listen<number>('set-scale', (event) => setActiveSizeButton(event.payload));
  void listen<boolean>('companion-visibility', (event) => setVisibilityButtonLabel(event.payload));
  void listen<{ name: string; personality: string }>('set-cat-identity', (event) => {
    setIdentityFields(event.payload.name, event.payload.personality);
  });
  void listen<PersonalityTraits>('set-personality-traits', (event) => setTraitSliders(event.payload));
  void listen<string>('set-kitten-model', (event) => {
    renderKittenModelOptions(event.payload);
    catPreview?.setAppearance(activeKittenModel, activeKittenCoat);
  });
  void listen<string>('set-form', (event) => {
    setCompanionForm(event.payload);
    renderCompanionForm();
  });
  void listen<string>('set-human-model', (event) => {
    const next = normalizeHumanModel(event.payload);
    // selectHumanModel() already updated local state and re-rendered before the backend echo
    // arrives; re-rendering again on the echo doubles the per-switch DOM cost.
    const changed = next !== activeHumanModel || companionForm !== 'human';
    setHumanModel(event.payload);
    if (changed) renderCompanionForm();
  });
  void listen<{ model: string; loading: boolean }>('kitten-model-loading', (event) => {
    loadingKittenModel = event.payload.loading ? normalizeKittenModel(event.payload.model) : null;
    renderKittenModelOptions(event.payload.model || activeKittenModel);
  });
  void listen<string>('set-kitten-coat', (event) => {
    activeKittenCoat = normalizeKittenCoat(event.payload);
    catPreview?.setAppearance(activeKittenModel, activeKittenCoat);
    renderKittenCoatCards(activeKittenCoat);
  });
  void listen<string>('set-camera', (event) => renderCameraOptions(event.payload));
  void listen<{ preset: BehaviorPreset; avoidRadius: number }>('set-behavior-preset', (event) =>
    setActiveBehaviorPreset(event.payload.preset),
  );

  startPerceptionPolling();
  document.getElementById('model-sync-retry')?.addEventListener('click', handleManualModelSync);
  document.getElementById('model-overlay-retry')?.addEventListener('click', handleManualModelSync);
  document.getElementById('model-overlay-cat')?.addEventListener('click', () => {
    homePreviewErrorModel = null;
    selectCompanionForm('cat');
    renderModelSyncUi();
  });
  renderModelSyncUi();
  onModelsSynced(({ status, addedPaths }) => {
    renderModelSyncUi(status);
    if (!addedPaths.length) return;
    if (addedPaths.some((p) => p.startsWith('human-models/avatars/'))) {
      const homeSwitcher = document.getElementById('home-style-switcher');
      if (homeSwitcher) delete homeSwitcher.dataset.rosterSignature;
      renderBrand();
      renderHomeModelSwitcher();
    }
    if (addedPaths.some((p) => p.startsWith('human-models/hosiery/'))) {
      renderHumanConfig();
    }
    if (addedPaths.some((p) => p.startsWith('kitten-coats/'))) {
      renderKittenCoatCards(activeKittenCoat);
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
    const syncedGlbs = addedPaths
      .filter((p) => p.startsWith('human-models/') && p.endsWith('.glb'))
      .map((p) => p.slice('human-models/'.length, -'.glb'.length) as HumanModelId);
    if (syncedGlbs.length) {
      for (const preview of humanPreviews.values()) {
        for (const id of syncedGlbs) preview.handleSyncedModel(id);
        preview.retryIfError();
      }
    }
    if (addedPaths.some((p) => p.startsWith('kitten-v2/')) && !catPreview) {
      void invoke<Status>('get_status')
        .then((fresh) => {
          if (fresh?.kittenAvailability === 'available' && !catPreview) {
            hasModelE = fresh.kittenModelE !== false;
            catPreview = setupCatPreview();
            const skinSection = document.getElementById('skin-title')?.closest('section');
            if (skinSection) skinSection.hidden = false;
            renderKittenModelOptions(activeKittenModel);
            renderKittenCoatCards(activeKittenCoat);
          }
        })
        .catch(() => {});
    }
  });
  void initClaudeAdapter();
  void initCodexAdapter();
  void initAgentPermissions();
  void initHomeReminders();
  void initAutoBootstrap();
  void renderBridgeInfo();
}

main().catch((error) => {
  console.error('[lingxi-management] startup error', error);
});
