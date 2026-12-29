import { uiIcon, type IconName } from './icons.ts';
import { mountLiquidGlass, type LiquidGlassController } from './liquid-glass.ts';

const byId = (id: string) => document.getElementById(id)!;
const studio = document.querySelector<HTMLElement>('.studio')!;
const sheet = document.querySelector('main')!;
const sceneKey = 'lingxi.studio.scene';
let toastTimer = 0;
let glassController: LiquidGlassController | null = null;

export type StudioSceneId = 'atelier' | 'mist' | 'dusk' | 'night';

const SCENE_LEGACY_MAP: Record<string, StudioSceneId> = {
  atelier: 'atelier',
  studio: 'atelier',
  mist: 'mist',
  lake: 'mist',
  dusk: 'dusk',
  night: 'night',
};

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
  sheet.scrollTop = 0;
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

function resolveScene(name: string | null): StudioSceneId {
  return (name && SCENE_LEGACY_MAP[name]) || 'atelier';
}

function applyScene(name: string | null) {
  const scene = resolveScene(name);
  studio.dataset.scene = scene;
  const appearance = scene === 'night' ? 'dark' : 'light';
  studio.dataset.appearance = appearance;
  document.documentElement.dataset.appearance = appearance;
  for (const button of document.querySelectorAll<HTMLElement>('[data-theme]')) {
    button.setAttribute('aria-pressed', String(button.dataset.theme === scene));
  }
  glassController?.sync();
}

export function setupStudio(navigate: (page: string) => void) {
  glassController = mountLiquidGlass(studio);
  try { applyScene(localStorage.getItem(sceneKey)); } catch { applyScene(null); }
  for (const button of document.querySelectorAll<HTMLElement>('[data-theme]')) {
    button.onclick = () => {
      const theme = resolveScene(button.dataset.theme ?? null);
      applyScene(theme);
      try { localStorage.setItem(sceneKey, theme); } catch { notify('主题仅在本次打开时生效'); }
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
    if (!(e.target as Element).closest('#choose,#themes,.popover')) showPopover();
  });
  byId('roster').onclick = (e) => {
    if ((e.target as Element).closest('button')) {
      showPopover();
    }
  };
  const step = (delta: number) => {
    const buttons = Array.from(byId('roster').querySelectorAll('button'));
    const index = buttons.findIndex((b) => b.classList.contains('active'));
    buttons[(index + buttons.length + delta) % buttons.length]?.click();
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
