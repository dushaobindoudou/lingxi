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
};

const palettes = {
  keqing: ['刻晴', '#5e4c8c', '#d9caff'],
  huangquan: ['黄泉', '#833b5e', '#ffbfd4'],
  jinliu: ['镜流', '#2c5876', '#b6e1ff'],
  yaemiko: ['八重神子', '#913b57', '#ffc0d0'],
  raiden: ['雷电将军', '#4b457c', '#cdc6ff'],
  furina: ['芙宁娜', '#185675', '#aae7ff'],
} as const satisfies Record<HumanModelId, readonly [string, string, string]>;

function makeGlass(scene: StudioSceneId, dayAccent: string, nightAccent: string, personaId?: HumanModelId, personaLabel?: string): BubbleStyle {
  const { lens, ink } = surfaces[scene];
  const dark = scene === 'night';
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
    borderWidth: 1, border: dark ? '#ffffff4d' : '#ffffff8f',
    glassRimTop: dark ? '#ffffff7a' : '#fffffff2',
    glassRimBottom: dark ? '#ffffff38' : '#ffffff6b',
    glassOuterBorder: dark ? '#05091b40' : '#171d2a1c',
    glassGlow: accent + '15', glassBlur: '0px',
    textShadow: dark
      ? '0 1px 2px #05091ee6, 0 0 5px #05091e99'
      : '0 .5px 1px #ffffffef, 0 0 4px #ffffffcc',
  };
}

function glass(personaId: HumanModelId, scene: StudioSceneId): HumanBubbleTheme {
  const [personaLabel, dayAccent, nightAccent] = palettes[personaId];
  return makeGlass(scene, dayAccent, nightAccent, personaId, personaLabel) as HumanBubbleTheme;
}

export const HUMAN_BUBBLE_PRESETS = Object.fromEntries(
  (Object.keys(palettes) as HumanModelId[]).map(id => [id, glass(id, 'atelier')]),
) as Record<HumanModelId, HumanBubbleTheme>;

export function getHumanBubblePreset(modelId: HumanModelId, scene: StudioSceneId = 'atelier'): HumanBubbleTheme {
  const preset = HUMAN_BUBBLE_PRESETS[modelId] ?? HUMAN_BUBBLE_PRESETS.keqing;
  return scene === 'atelier' ? preset : glass(preset.personaId, scene);
}

/**
 * Resolve the complete speech bubble style for the active companion form and character.
 * Both cat and human companions share the studio Liquid Glass bubble material synced to the
 * active scene (light crystal or dark obsidian), while preserving explicit bubble.json overrides.
 */
export function resolveBubbleStyle(params: {
  form: 'cat' | 'human';
  humanModel: HumanModelId;
  scene?: StudioSceneId;
  customStyle?: Partial<BubbleStyle> | null;
}): BubbleStyle {
  const { form, humanModel, customStyle } = params;
  const scene = params.scene ?? 'atelier';
  if (form !== 'human') {
    return {
      ...makeGlass(scene, '#9b6b4f', '#f0c9a8'),
      ...(customStyle ?? {}),
    };
  }
  const preset = getHumanBubblePreset(humanModel, scene);
  return {
    ...DEFAULT_BUBBLE_STYLE,
    ...preset,
    ...(customStyle ?? {}),
  };
}
