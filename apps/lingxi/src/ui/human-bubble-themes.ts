// Per-character Liquid Glass speech bubble presets for human companions.
// Mirrors the iOS 26 Liquid Glass material system in `studio.css` (translucent refractive fills,
// specular top rim, subtle bottom bounce, fine outer hairline, crisp scene-adapted ink) while
// giving each of the 6 human characters an unmistakable palette, light/dark glass tone, and emblem.
import type { HumanModelId } from '../data/human-catalogue.ts';
import { DEFAULT_BUBBLE_STYLE, type BubbleStyle } from '../fx/stage-fx.ts';

export interface HumanBubbleTheme extends Partial<BubbleStyle> {
  readonly personaId: HumanModelId;
  readonly personaLabel: string;
  readonly variant: 'liquid-glass';
  readonly appearance: 'light' | 'dark';
}

const FONT_HUMAN_GLASS =
  '"Lingxi WenKai", "Kaiti SC", "Songti SC", "PingFang SC", serif';

const ORNAMENT_KEQING =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<path d="M12 2.2 L14.2 9.4 L21.4 11.6 L14.2 13.8 L12 21 L9.8 13.8 L2.6 11.6 L9.8 9.4 Z" fill="currentColor" opacity="0.88"/>' +
  '<circle cx="18.6" cy="5.4" r="1.4" fill="currentColor" opacity="0.55"/>' +
  '</svg>';

const ORNAMENT_HUANGQUAN =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<path d="M12 3 C12 7.5 14.8 10.6 18.6 12 C14.8 13.4 12 16.5 12 21 C12 16.5 9.2 13.4 5.4 12 C9.2 10.6 12 7.5 12 3 Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" opacity="0.86"/>' +
  '<circle cx="12" cy="12" r="2.1" fill="#F05E7E" opacity="0.92"/>' +
  '</svg>';

const ORNAMENT_JINLIU =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<path d="M16.8 4.4 A7.8 7.8 0 1 0 19.6 15.8 A6.2 6.2 0 1 1 16.8 4.4 Z" fill="currentColor" opacity="0.86"/>' +
  '<path d="M16.5 7.2 L17.3 9.4 L19.5 10.2 L17.3 11 L16.5 13.2 L15.7 11 L13.5 10.2 L15.7 9.4 Z" fill="currentColor" opacity="0.62"/>' +
  '</svg>';

const ORNAMENT_YAEMIKO =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<path d="M12 4.2 C14.4 4.2 15.8 7.1 13.8 9.8 C16.9 8.7 19.8 10.7 18.8 13.3 C18 15.4 14.8 15.5 13.2 13.4 C13.5 16.5 11.4 19.4 9 18.6 C6.9 17.9 6.8 14.8 9 13.1 C6 13.4 3.8 11.2 4.8 8.7 C5.6 6.7 8.6 6.7 10.4 8.7 C9.6 6.2 10.4 4.2 12 4.2 Z" fill="currentColor" opacity="0.82"/>' +
  '<circle cx="11.6" cy="11.4" r="1.7" fill="#FFF7F9" opacity="0.9"/>' +
  '</svg>';

const ORNAMENT_RAIDEN =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="1.25" opacity="0.72"/>' +
  '<path d="M13.2 5.4 L9.2 12.2 H12.4 L10.8 18.6 L15.4 11.4 H12.2 Z" fill="currentColor" opacity="0.92"/>' +
  '</svg>';

const ORNAMENT_FURINA =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none">' +
  '<path d="M4.8 15.8 L6.6 8.6 L10.2 12 L12 6.8 L13.8 12 L17.4 8.6 L19.2 15.8 Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>' +
  '<path d="M5.8 18.4 H18.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.82"/>' +
  '</svg>';

// Keep the body ink legible on both transparent desktops and an opaque wallpaper.
// Each character's colour is strongest behind the emblem, away from the text.
function glass(
  personaId: HumanModelId, personaLabel: string, ornamentSvg: string,
  appearance: 'light' | 'dark', radius: number, surface: string, tint: string,
  text: string, glassAccent: string,
): HumanBubbleTheme {
  const dark = appearance === 'dark';
  return {
    personaId, personaLabel, ornamentSvg, appearance, radius, text, glassAccent,
    variant: 'liquid-glass', shape: 'round', shadow: true,
    fontFamily: FONT_HUMAN_GLASS, fontSize: 17, fontWeight: 500,
    background: surface,
    glassGradient: `linear-gradient(112deg, ${tint}f5, ${surface}ef 42%, ${surface}e6)`,
    accentText: glassAccent,
    borderWidth: 1,
    border: dark ? '#ffffff29' : '#ffffffb8',
    glassRimTop: dark ? '#ffffff24' : '#ffffffeb',
    glassRimBottom: glassAccent + (dark ? '26' : '18'),
    glassOuterBorder: dark ? '#11122366' : '#23394c21',
    glassGlow: glassAccent + (dark ? '38' : '24'),
    glassBlur: '17px',
    textShadow: 'none',
  };
}

export const HUMAN_BUBBLE_PRESETS: Record<HumanModelId, HumanBubbleTheme> = {
  keqing:   glass('keqing', '刻晴', ORNAMENT_KEQING, 'light', 17, '#f9f7ff', '#e8e0ff', '#2b2246', '#6847b7'),
  huangquan: glass('huangquan', '黄泉', ORNAMENT_HUANGQUAN, 'dark', 17, '#251e32', '#432738', '#fff5fa', '#ffafbc'),
  jinliu:   glass('jinliu', '镜流', ORNAMENT_JINLIU, 'light', 18, '#f5faff', '#d8ecfc', '#162f48', '#326d9c'),
  yaemiko:  glass('yaemiko', '八重神子', ORNAMENT_YAEMIKO, 'light', 22, '#fff8f8', '#ffe0e9', '#472537', '#b03e67'),
  raiden:   glass('raiden', '雷电将军', ORNAMENT_RAIDEN, 'dark', 15, '#261f46', '#3c3369', '#faf6ff', '#e2caff'),
  furina:   glass('furina', '芙宁娜', ORNAMENT_FURINA, 'light', 21, '#f5fcff', '#d3effa', '#113954', '#16699b'),
};

export function getHumanBubblePreset(modelId: HumanModelId): HumanBubbleTheme {
  return HUMAN_BUBBLE_PRESETS[modelId] ?? HUMAN_BUBBLE_PRESETS.keqing;
}

/**
 * Resolve the complete speech bubble style for the active companion form and character.
 * - Cat form keeps the warm cat-eared bubble (with user custom bubble.json layered on top).
 * - Human form switches to that character's customized Liquid Glass preset (still respecting
 *   explicit user overrides in custom bubble.json).
 */
export function resolveBubbleStyle(params: {
  form: 'cat' | 'human';
  humanModel: HumanModelId;
  customStyle?: Partial<BubbleStyle> | null;
}): BubbleStyle {
  const { form, humanModel, customStyle } = params;
  if (form !== 'human') {
    return {
      ...DEFAULT_BUBBLE_STYLE,
      ...(customStyle ?? {}),
    };
  }
  const preset = getHumanBubblePreset(humanModel);
  return {
    ...DEFAULT_BUBBLE_STYLE,
    ...preset,
    ...(customStyle ?? {}),
  };
}
