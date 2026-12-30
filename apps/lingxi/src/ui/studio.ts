import { invoke } from '@tauri-apps/api/core';
import {
  computeSceneGroundMetrics,
  currentScenePreference,
  resolveScene,
  sceneKey,
  type StudioSceneId,
  type StudioScenePreference,
} from './studio-scene.ts';
export type { StudioSceneId } from './studio-scene.ts';
import { uiIcon, type IconName } from './icons.ts';
import { mountLiquidGlass, type LiquidGlassController } from './liquid-glass.ts';
import { mountTooltips } from './tooltip.ts';

const byId = (id: string) => document.getElementById(id)!;
const studio = document.querySelector<HTMLElement>('.studio')!;
const sheet = document.querySelector('main')!;
let toastTimer = 0;
let glassController: LiquidGlassController | null = null;

const SHEET_ICONS: Record<string, IconName> = {
  journal: 'bell',
  appearance: 'hanger',
  play: 'smile',
  personality: 'heart',
  settings: 'settings',
  agent: 'bot',
};

export function notify(message: string) {
  const notice = byId('notice');
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { notice.hidden = true; }, 2800);
}

const popovers: ReadonlyArray<readonly [string, string]> = [
  ['choose', 'roster'],
  ['themes', 'scenes'],
  ['health', 'health-panel'],
];

function showPopover(id?: string) {
  for (const [trigger, panel] of popovers) {
    byId(panel).hidden = id !== panel;
    byId(trigger).setAttribute('aria-expanded', String(id === panel));
  }
}

export function setSheet(page: string) {
  showPopover();
  studio.dataset.page = page;
  sheet.hidden = page === 'home';
  const content = document.getElementById('page-' + page);
  if (content) content.scrollTop = 0;
  const closeBtn = byId('close-sheet');
  closeBtn.title = page === 'agent' ? '返回设置' : '收起面板';
  const journalBtn = byId('journal');
  journalBtn.classList.toggle('is-active', page === 'journal');
  journalBtn.setAttribute('aria-pressed', String(page === 'journal'));
  const iconSlot = document.getElementById('sheet-title-icon');
  if (iconSlot) {
    const icon = SHEET_ICONS[page];
    iconSlot.innerHTML = icon ? uiIcon(icon) : '';
  }
  glassController?.sync();
}

function syncSceneGround(scene: StudioSceneId) {
  const rect = studio.getBoundingClientRect();
  const metrics = computeSceneGroundMetrics(
    scene,
    rect.width || window.innerWidth,
    rect.height || window.innerHeight,
  );
  studio.style.setProperty('--scene-pos-y', metrics.bgPosY);
  studio.style.setProperty('--scene-cat-ground', metrics.catGround);
  studio.style.setProperty('--scene-human-bottom', `${metrics.humanBottomPx}px`);
}

function applyScene(pref: StudioScenePreference | string | null) {
  const isSystem = !pref || pref === 'system';
  const scene = resolveScene(isSystem ? 'system' : pref);
  studio.dataset.scene = scene;
  const appearance = scene === 'night' ? 'dark' : 'light';
  studio.dataset.appearance = appearance;
  document.documentElement.dataset.appearance = appearance;
  syncSceneGround(scene);
  for (const button of document.querySelectorAll<HTMLElement>('[data-theme]')) {
    const active = isSystem ? button.dataset.theme === 'system' : button.dataset.theme === scene;
    button.setAttribute('aria-pressed', String(active));
  }
  glassController?.sync();
}

function scrollCapabilities(el: HTMLElement): { canY: boolean; canX: boolean } {
  const style = getComputedStyle(el);
  const canY = (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
  const canX = (style.overflowX === 'auto' || style.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1;
  return { canY, canX };
}

function canScrollInDirection(el: HTMLElement, dx: number, dy: number): { ok: boolean; canX: boolean; canY: boolean } {
  const { canY, canX } = scrollCapabilities(el);
  if (Math.abs(dy) >= Math.abs(dx) && canY) {
    if ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) {
      return { ok: true, canX, canY };
    }
  }
  if (Math.abs(dx) > Math.abs(dy) && canX) {
    if ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) {
      return { ok: true, canX, canY };
    }
  }
  return { ok: false, canX, canY };
}

export function setupStudio(navigate: (page: string) => void) {
  glassController = mountLiquidGlass(studio);
  mountTooltips(studio);
  applyScene(currentScenePreference());
  window.addEventListener('resize', () => syncSceneGround(resolveScene(studio.dataset.scene ?? 'atelier')));
  // Lock root viewport against macOS two-finger trackpad scroll / rubber-banding / horizontal swipe drift.
  window.addEventListener('scroll', () => {
    if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
  }, { passive: true });
  document.addEventListener('wheel', (event) => {
    const rawTarget = event.target instanceof Element
      ? event.target
      : (event.target as Node | null)?.parentElement ?? null;
    // Allow visible 3D human stage's own zoom wheel handler (which calls preventDefault itself).
    const humanStage = rawTarget?.closest('#home-portrait-stage') as HTMLElement | null;
    if (humanStage && !humanStage.hidden) return;
    let cur: Element | null = rawTarget;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur instanceof HTMLElement) {
        const res = canScrollInDirection(cur, event.deltaX, event.deltaY);
        if (res.ok) {
          // If a vertically-only scrollable pane receives diagonal two-finger deltas (deltaX != 0),
          // consume deltaY manually and preventDefault so WKWebView cannot rubber-band the whole page sideways.
          if (!res.canX && Math.abs(event.deltaX) > 0.5) {
            cur.scrollTop += event.deltaY;
            event.preventDefault();
          }
          return;
        }
      }
      cur = cur.parentElement;
    }
    event.preventDefault();
  }, { passive: false, capture: true });
  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (currentScenePreference() === 'system') applyScene('system');
    };
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else media.addListener?.(onSystemChange);
  }
  // Allow external/agent theme updates to reflect immediately in the Studio window.
  window.addEventListener('storage', (e) => {
    if (e.key === sceneKey) applyScene(currentScenePreference());
  });
  window.addEventListener('lingxi:scene-changed', () => applyScene(currentScenePreference()));
  for (const button of document.querySelectorAll<HTMLElement>('[data-theme]')) {
    button.onclick = () => {
      const raw = button.dataset.theme ?? 'system';
      const pref: StudioScenePreference = raw === 'system' ? 'system' : resolveScene(raw);
      applyScene(pref);
      try { localStorage.setItem(sceneKey, pref); } catch { notify('主题仅在本次打开时生效'); }
      void invoke('set_scene', { scene: pref }).catch(() => {});
      showPopover();
    };
  }
  for (const [trigger, panel] of popovers) {
    byId(trigger).onclick = () => {
      const open = byId(panel).hidden;
      showPopover(open ? panel : undefined);
    };
  }
  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    if (!target.closest('#choose,#themes,#health,.popover')) showPopover();
    if (!target.closest('.scene-tools-wrap')) expand(false);
  });
  byId('roster').onclick = (e) => {
    if ((e.target as Element).closest('.home-avatar-chip')) {
      showPopover();
    }
  };
  const step = (delta: number) => {
    const buttons = Array.from(byId('roster').querySelectorAll<HTMLButtonElement>('.home-avatar-chip'));
    const index = buttons.findIndex((b) => b.classList.contains('active'));
    buttons[(index + buttons.length + delta) % buttons.length]?.click();
  };
  const tools = byId('scene-toggle');
  const actions = byId('scene-actions');
  const expand = (open: boolean) => {
    actions.hidden = !open;
    tools.setAttribute('aria-expanded', String(open));
    tools.title = open ? '收起快捷操作' : '展开快捷操作';
    tools.querySelector('span')!.textContent = open ? '收起' : '操作';
    glassController?.sync();
  };
  tools.onclick = () => expand(Boolean(actions.hidden));
  byId('health-manage').onclick = () => {
    navigate('journal');
    byId('home-reminders-heading').scrollIntoView({block:'start'});
  };
  byId('agent-strip').onclick = () => {
    navigate('journal');
    byId('home-agents-heading').scrollIntoView({block:'start'});
  };
  byId('previous').onclick = () => step(-1);
  byId('next').onclick = () => step(1);
  byId('journal').onclick = () => navigate(studio.dataset.page === 'journal' ? 'home' : 'journal');
  const close = () => navigate(studio.dataset.page === 'agent' ? 'settings' : 'home');
  byId('close-sheet').onclick = close;
  document.addEventListener('keydown', (e) => {
    if (!byId('hero-lightbox').hidden) return;
    if (e.key === 'Escape') {
      const opened = popovers.find(([, panel]) => !byId(panel).hidden);
      if (opened) { showPopover(); byId(opened[0]).focus(); }
      else if (!actions.hidden && !byId('scene-tools').hidden) expand(false);
      else if (!sheet.hidden) close();
      return;
    }
    if (
      e.altKey || e.metaKey || e.ctrlKey || e.repeat ||
      (e.target as Element).closest('main, input, textarea, select, #scenes')
    ) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  });
}
