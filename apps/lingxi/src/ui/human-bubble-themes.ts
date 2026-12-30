// Share the scene surface and ink while retaining each entrance and accent.
import type { StudioSceneId } from './studio-scene.ts';
import type { HumanModelId } from '../data/human-catalogue.ts';
import { DEFAULT_BUBBLE_STYLE, type BubbleStyle } from '../fx/stage-fx.ts';

export interface HumanBubbleTheme extends Partial<BubbleStyle> {
  readonly personaId: HumanModelId;
  readonly personaLabel: string;
  readonly variant: 'liquid-glass';
  readonly appearance: 'light' | 'dark';
}

const FONT_HUMAN_GLASS = 'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

const surfaces = {
  atelier: { lens: '#ffffff', ink: '#111720' },
  mist: { lens: '#effbfc', ink: '#0c2128' },
  dusk: { lens: '#fff6fb', ink: '#1a1222' },
  night: { lens: '#0e172b', ink: '#f4f8ff' },
  guofeng: { lens: '#faf6ec', ink: '#1d1b16' },
};

const palettes = {
  keqing: ['刻晴', '#5e4c8c', '#d9caff'],
  huangquan: ['黄泉', '#833b5e', '#ffbfd4'],
  jinliu: ['镜流', '#2c5876', '#b6e1ff'],
  yaemiko: ['八重神子', '#913b57', '#ffc0d0'],
  raiden: ['雷电将军', '#4b457c', '#cdc6ff'],
  furina: ['芙宁娜', '#185675', '#aae7ff'],
} as const satisfies Record<HumanModelId, readonly [string, string, string]>;

function makeGlass(
  scene: StudioSceneId,
  dayAccent: string,
  nightAccent: string,
  personaId?: HumanModelId,
  personaLabel?: string,
  appearanceOverride?: 'light' | 'dark',
): BubbleStyle {
  const dark = appearanceOverride ? appearanceOverride === 'dark' : scene === 'night';
  const effectiveScene: StudioSceneId = dark ? 'night' : (scene === 'night' ? 'atelier' : scene);
  const { lens, ink } = surfaces[effectiveScene];
  const accent = dark ? nightAccent : dayAccent;
  // A WKWebView cannot sample other windows behind the desktop overlay.
  const surface = `linear-gradient(155deg, ${lens}ec, ${lens}d4 62%, ${lens}e3)`;
  return {
    ...DEFAULT_BUBBLE_STYLE,
    personaId,
    personaLabel,
    appearance: dark ? 'dark' : 'light',
    variant: 'liquid-glass', shape: 'round', shadow: true, radius: 23,
    fontFamily: FONT_HUMAN_GLASS, fontSize: 16, fontWeight: 500,
    background: lens, text: ink, accentText: ink, glassAccent: accent,
    glassGradient: surface,
    borderWidth: 1, border: dark ? '#ffffff47' : '#ffffffa8',
    glassRimTop: dark ? '#ffffff85' : '#fffffff5',
    glassRimBottom: dark ? '#ffffff38' : '#ffffff75',
    glassOuterBorder: dark ? '#05091b40' : '#1419261a',
    glassGlow: accent + '15', glassBlur: '0px',
    textShadow: dark
      ? '0 1px 2px #05091ee6, 0 0 5px #05091e99'
      : '0 .5px 1px #ffffffef, 0 0 4px #ffffffcc',
  };
}

function glass(personaId: HumanModelId, scene: StudioSceneId, appearance?: 'light' | 'dark'): HumanBubbleTheme {
  const [personaLabel, dayAccent, nightAccent] = palettes[personaId];
  return makeGlass(scene, dayAccent, nightAccent, personaId, personaLabel, appearance) as HumanBubbleTheme;
}

export const HUMAN_BUBBLE_PRESETS = Object.fromEntries(
  (Object.keys(palettes) as HumanModelId[]).map(id => [id, glass(id, 'atelier')]),
) as Record<HumanModelId, HumanBubbleTheme>;

export function getHumanBubblePreset(
  modelId: HumanModelId,
  scene: StudioSceneId = 'atelier',
  appearance?: 'light' | 'dark',
): HumanBubbleTheme {
  const preset = HUMAN_BUBBLE_PRESETS[modelId] ?? HUMAN_BUBBLE_PRESETS.keqing;
  return scene === 'atelier' && !appearance ? preset : glass(preset.personaId, scene, appearance);
}

/**
 * Filter legacy bubble.json fields so old non-glass color/border overrides (e.g. thick colored
 * borders from pre-glass bubble.json exports) never break the unified Liquid Glass look
 * on either cat or humanoid companions, while still honoring safe typography/layout tweaks.
 */
function sanitizeGlassOverrides(customStyle?: Partial<BubbleStyle> | null): Partial<BubbleStyle> {
  if (!customStyle) return {};
  const next: Partial<BubbleStyle> = {};
  if (typeof customStyle.fontSize === 'number') next.fontSize = customStyle.fontSize;
  if (typeof customStyle.fontWeight === 'number') next.fontWeight = customStyle.fontWeight;
  if (typeof customStyle.fontFamily === 'string') next.fontFamily = customStyle.fontFamily;
  if (typeof customStyle.radius === 'number') next.radius = customStyle.radius;
  if (typeof customStyle.shadow === 'boolean') next.shadow = customStyle.shadow;
  return next;
}

/**
 * Resolve the complete speech bubble style for the active companion form and character.
 * Both cat and human companions share the exact same Liquid Glass bubble material with a crisp
 * translucent specular glass rim, synced to system Dark/Light appearance (or Studio scene).
 */
export function resolveBubbleStyle(params: {
  form: 'cat' | 'human';
  humanModel: HumanModelId;
  scene?: StudioSceneId;
  appearance?: 'light' | 'dark';
  customStyle?: Partial<BubbleStyle> | null;
}): BubbleStyle {
  const { form, humanModel, appearance, customStyle } = params;
  const scene = params.scene ?? 'atelier';
  const safeCustom = sanitizeGlassOverrides(customStyle);
  if (form !== 'human') {
    return {
      ...makeGlass(scene, '#9b6b4f', '#f0c9a8', undefined, undefined, appearance),
      ...safeCustom,
    };
  }
  const preset = getHumanBubblePreset(humanModel, scene, appearance);
  return {
    ...DEFAULT_BUBBLE_STYLE,
    ...preset,
    ...safeCustom,
  };
}
