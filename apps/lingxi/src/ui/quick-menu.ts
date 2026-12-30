// Warm frosted-glass floating quick-action menu right next to the desktop cat (right-click).
// Lets users feed treats, pet, toss toys, swap accessories, or open the Cozy Home in one click
// without hunting for the menu bar icon.
import { type AccessoryId } from '../rig/stylized-accessories.ts';
import { uiIcon, type IconName } from './icons.ts';
import { currentScene, desktopAppearance, sceneKey } from './studio-scene.ts';

export type QuickAction =
  | 'kitten-coat'
  | 'kitten-model'
  | 'feed'
  | 'pet'
  | 'yarn'
  | 'feather'
  | 'laser'
  | 'clear-toy'
  | 'cycle-accessory'
  | 'pose-belly'
  | 'pose-sleep'
  | 'pose-groom'
  | 'human-greet'
  | 'human-wave'
  | 'human-cheer'
  | 'human-bow'
  | 'human-think'
  | 'human-spin'
  | 'human-dance'
  | 'human-ultimate'
  | 'human-entrance'
  | 'human-prop-butterfly'
  | 'human-prop-stargaze'
  | 'human-prop-touch'
  | 'human-prop-breeze'
  | 'human-prop-rain'
  | 'human-prop-clear'
  | 'human-cycle-hosiery'
  | 'human-next-character'
  | 'switch-to-cat'
  | 'toggle-sfx'
  | 'cute'
  | 'open-home';

export interface QuickMenuState {
  petting: boolean;
  activeToy: string | null;
  humanProp?: string | null;
  accessory: AccessoryId;
  catName: string;
  form?: 'cat' | 'human';
  renderStyle?: string;
  sfxEnabled?: boolean;
}

export interface DesktopQuickMenu {
  mount(container: HTMLElement): void;
  open(at: { x: number; y: number }, state: QuickMenuState): void;
  close(): void;
  readonly isOpen: boolean;
  containsPoint(point: { x: number; y: number }): boolean;
  dispose(): void;
}

const STYLE_ID = 'lingxi-quick-menu-style';

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .lx-qm {
      position: fixed;
      z-index: 9999;
      width: 224px;
      padding: 10px;
      border-radius: 20px;
      background: linear-gradient(155deg, rgba(255, 255, 255, 0.92), rgba(247, 250, 255, 0.86) 62%, rgba(255, 255, 255, 0.90));
      border: 1px solid rgba(255, 255, 255, 0.72);
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.94),
        inset 1px 0 0 rgba(255, 255, 255, 0.44),
        inset -1px 0 0 rgba(255, 255, 255, 0.24),
        inset 0 -1px 0 rgba(255, 255, 255, 0.48),
        0 0 0 0.5px rgba(18, 24, 38, 0.10),
        0 14px 36px rgba(22, 26, 41, 0.18),
        0 2px 6px rgba(22, 26, 41, 0.08);
      backdrop-filter: blur(32px) saturate(185%);
      -webkit-backdrop-filter: blur(32px) saturate(185%);
      color: #141a24;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
      pointer-events: auto;
      user-select: none;
      opacity: 0;
      transform: scale(0.94) translateY(4px);
      transition: opacity 140ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .lx-qm[data-appearance="dark"] {
      background: linear-gradient(155deg, rgba(16, 25, 44, 0.92), rgba(11, 18, 34, 0.88) 62%, rgba(18, 28, 48, 0.90));
      border: 1px solid rgba(255, 255, 255, 0.24);
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.36),
        inset 1px 0 0 rgba(255, 255, 255, 0.14),
        inset -1px 0 0 rgba(255, 255, 255, 0.09),
        inset 0 -1px 0 rgba(160, 195, 255, 0.14),
        0 0 0 0.5px rgba(5, 9, 27, 0.40),
        0 14px 36px rgba(4, 8, 24, 0.42),
        0 2px 8px rgba(4, 8, 24, 0.24);
      color: rgba(244, 248, 255, 0.96);
    }
    .lx-qm.open {
      opacity: 1;
      transform: scale(1) translateY(0);
    }
    .lx-qm[hidden] { display: none; }
    .lx-qm-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 2px 6px 8px;
      font-size: 12px;
      font-weight: 600;
      color: rgba(20, 26, 36, 0.62);
    }
    .lx-qm[data-appearance="dark"] .lx-qm-head {
      color: rgba(214, 226, 244, 0.72);
    }
    .lx-qm-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    .lx-qm-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 9px;
      border: 0.75px solid rgba(255, 255, 255, 0.46);
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.54);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 1px 2px rgba(22, 26, 41, 0.06);
      color: #141a24;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background 120ms ease, transform 100ms ease, border-color 120ms ease;
      text-align: left;
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn {
      border-color: rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.09);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
      color: rgba(244, 248, 255, 0.94);
    }
    .lx-qm-btn:hover {
      background: rgba(255, 255, 255, 0.80);
      border-color: rgba(255, 255, 255, 0.72);
      transform: translateY(-1px);
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn:hover {
      background: rgba(255, 255, 255, 0.17);
      border-color: rgba(255, 255, 255, 0.28);
    }
    .lx-qm-btn.active {
      background: rgba(255, 255, 255, 0.88);
      border-color: rgba(20, 26, 36, 0.16);
      color: #141a24;
      font-weight: 600;
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn.active {
      background: rgba(255, 255, 255, 0.22);
      border-color: rgba(255, 255, 255, 0.36);
      color: #ffffff;
    }
    .lx-qm-btn.wide {
      grid-column: span 2;
      justify-content: center;
      margin-top: 2px;
      background: rgba(235, 240, 248, 0.56);
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn.wide {
      background: rgba(255, 255, 255, 0.12);
    }
    .lx-qm-btn.wide:hover {
      background: rgba(255, 255, 255, 0.84);
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn.wide:hover {
      background: rgba(255, 255, 255, 0.20);
    }
    .lx-qm-head-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .lx-qm-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      color: rgba(20, 26, 36, 0.62);
    }
    .lx-qm[data-appearance="dark"] .lx-qm-ico {
      color: rgba(214, 226, 244, 0.78);
    }
    .lx-qm-ico svg {
      width: 15px;
      height: 15px;
    }
    .lx-qm-btn.active .lx-qm-ico {
      color: #141a24;
    }
    .lx-qm[data-appearance="dark"] .lx-qm-btn.active .lx-qm-ico {
      color: #ffffff;
    }
  `;
  document.head.appendChild(style);
}

export function createDesktopQuickMenu(
  onAction: (action: QuickAction) => void,
  onVisibilityChange?: (open: boolean) => void,
): DesktopQuickMenu {
  ensureStyles();
  const root = document.createElement('div');
  root.className = 'lx-qm';
  root.hidden = true;
  root.addEventListener('mousedown', (event) => event.stopPropagation());
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  root.addEventListener('contextmenu', (event) => event.preventDefault());

  let openState = false;

  const syncAppearance = () => {
    root.dataset.appearance = desktopAppearance(currentScene());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === sceneKey || event.key === null) syncAppearance();
  };
  const colorSchemeMedia = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
  if (colorSchemeMedia?.addEventListener) {
    colorSchemeMedia.addEventListener('change', syncAppearance);
  } else {
    colorSchemeMedia?.addListener?.(syncAppearance);
  }
  window.addEventListener('storage', onStorage);

  const onOutsidePointerDown = (event: PointerEvent) => {
    if (!openState) return;
    if (!root.contains(event.target as Node | null)) close();
  };
  document.addEventListener('pointerdown', onOutsidePointerDown, true);

  function close() {
    if (!openState) return;
    openState = false;
    root.classList.remove('open');
    root.hidden = true;
    onVisibilityChange?.(false);
  }

  function open(at: { x: number; y: number }, state: QuickMenuState) {
    root.replaceChildren();
    syncAppearance();

    const isHuman = state.form === 'human' || state.renderStyle === 'human';
    const head = document.createElement('div');
    head.className = 'lx-qm-head';
    head.innerHTML = `<span class="lx-qm-head-title"><span class="lx-qm-ico">${uiIcon(isHuman ? 'sparkles' : 'paw-print')}</span><span>${escapeHtml(state.catName)}</span></span><span>随手互动</span>`;
    root.append(head);

    const grid = document.createElement('div');
    grid.className = 'lx-qm-grid';

    const items: { action: QuickAction; icon: IconName; label: string; active?: boolean; wide?: boolean }[] = isHuman
      ? [
          {
            action: state.humanProp === 'butterfly' ? 'human-prop-clear' : 'human-prop-butterfly',
            icon: 'sparkles',
            label: state.humanProp === 'butterfly' ? '结束追灵蝶' : '追灵蝶',
            active: state.humanProp === 'butterfly',
          },
          {
            action: state.humanProp === 'stargaze' ? 'human-prop-clear' : 'human-prop-stargaze',
            icon: 'sparkles',
            label: state.humanProp === 'stargaze' ? '结束接流星' : '接流星',
            active: state.humanProp === 'stargaze',
          },
          {
            action: state.humanProp === 'breeze' ? 'human-prop-clear' : 'human-prop-breeze',
            icon: 'feather',
            label: state.humanProp === 'breeze' ? '结束拂清风' : '拂清风',
            active: state.humanProp === 'breeze',
          },
          {
            action: state.humanProp === 'rain' ? 'human-prop-clear' : 'human-prop-rain',
            icon: 'target',
            label: state.humanProp === 'rain' ? '结束听烟雨' : '听烟雨',
            active: state.humanProp === 'rain',
          },
          { action: 'human-greet', icon: 'heart', label: '打个招呼' },
          { action: 'human-dance', icon: 'sparkles', label: '流行热舞' },
          { action: 'human-ultimate', icon: 'wand', label: '大招特效' },
          { action: 'human-entrance', icon: 'sparkles', label: '再次登场' },
          { action: 'human-spin', icon: 'sparkles', label: '优雅转身' },
          { action: 'human-cycle-hosiery', icon: 'palette', label: '切换丝袜' },
          { action: 'human-next-character', icon: 'palette', label: '切换伙伴' },
          { action: 'switch-to-cat', icon: 'cat', label: '换回灵犀猫', wide: true },
          {
            action: 'toggle-sfx',
            icon: state.sfxEnabled ? 'volume-2' : 'volume-x',
            label: state.sfxEnabled ? '互动音效：已开启' : '开启互动音效',
            active: state.sfxEnabled === true,
            wide: true,
          },
          { action: 'open-home', icon: 'house', label: '打开灵犀主界面', wide: true },
        ]
      : [
          { action: state.activeToy === 'feather' ? 'clear-toy' : 'feather', icon: 'feather', label: state.activeToy === 'feather' ? '结束逗猫棒' : '逗猫棒游戏', active: state.activeToy === 'feather' },
          { action: state.activeToy === 'yarn' ? 'clear-toy' : 'yarn', icon: 'yarn', label: state.activeToy === 'yarn' ? '结束毛线球' : '毛线球游戏', active: state.activeToy === 'yarn' },
          { action: state.activeToy === 'laser' ? 'clear-toy' : 'laser', icon: 'target', label: state.activeToy === 'laser' ? '结束激光笔' : '激光笔游戏', active: state.activeToy === 'laser' },
          { action: state.petting ? 'clear-toy' : 'pet', icon: 'hand', label: state.petting ? '结束抚摸' : '摸摸头', active: state.petting },
          { action: 'pose-belly', icon: 'heart', label: '翻肚皮' },
          { action: 'feed', icon: 'fish', label: '喂小鱼干' },
          { action: 'kitten-model', icon: 'cat', label: '换个体型' },
          { action: 'kitten-coat', icon: 'sparkles', label: '换个花色' },
          {
            action: 'toggle-sfx',
            icon: state.sfxEnabled ? 'volume-2' : 'volume-x',
            label: state.sfxEnabled ? '互动音效：已开启' : '开启互动音效',
            active: state.sfxEnabled === true,
            wide: true,
          },
          { action: 'open-home', icon: 'house', label: '打开灵犀主界面', wide: true },
        ];

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lx-qm-btn${item.active ? ' active' : ''}${item.wide ? ' wide' : ''}`;
      btn.innerHTML = `<span class="lx-qm-ico">${uiIcon(item.icon)}</span><span>${escapeHtml(item.label)}</span>`;
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        close();
        onAction(item.action);
      });
      grid.append(btn);
    }

    root.append(grid);
    root.hidden = false;

    const menuW = 224;
    const menuH = 310;
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(pad, Math.min(vw - menuW - pad, at.x + 18));
    const top = Math.max(pad, Math.min(vh - menuH - pad, at.y - menuH * 0.55));
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;

    openState = true;
    requestAnimationFrame(() => root.classList.add('open'));
    onVisibilityChange?.(true);
  }

  return {
    mount(container: HTMLElement) {
      container.appendChild(root);
    },
    open,
    close,
    get isOpen() {
      return openState;
    },
    containsPoint(point: { x: number; y: number }) {
      if (!openState) return false;
      const rect = root.getBoundingClientRect();
      return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
    },
    dispose() {
      close();
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
      window.removeEventListener('storage', onStorage);
      if (colorSchemeMedia?.removeEventListener) {
        colorSchemeMedia.removeEventListener('change', syncAppearance);
      } else {
        colorSchemeMedia?.removeListener?.(syncAppearance);
      }
      root.remove();
    },
  };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
