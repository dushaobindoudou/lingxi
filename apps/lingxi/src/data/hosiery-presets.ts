// Hosiery presets ported 1:1 from LcL-SilkAndShade three/app/data.ts
// (WardrobeBake.Create / AppendThighHighStyles, MIT). Order matches the upstream
// Look0..Look16 previews and the original 17-style wardrobe catalogue.
export interface HosieryPreset {
  id: string;
  title: string;
  /** Original Silk & Shade preview thumbnail (/human-models/hosiery/look0..16.png). */
  preview: string;
  /** KnitPattern index: 0 stars, 1 plain, 2 gradient, 3 lace, 4 diamond, 5 net, 6 thigh-high */
  pattern: number;
  /** sRGB hex dye / trim colours (as authored by the original Wardrobe palette). */
  dye: string;
  trim: string;
  density: number;
  gloss: number;
  roughness: number;
  elasticity: number;
  tearSize: number;
  weave: '' | 'floral' | 'jacquard' | 'meshknit';
  /** ThighHighDesign index: 0 lace, 1 satin, 2 double stripe, 3 gradient, 4 diamond, 5 dots */
  design: number;
}

const P = (
  id: string,
  title: string,
  pattern: number,
  dye: string,
  trim: string,
  density: number,
  gloss: number,
  roughness: number,
  elasticity: number,
  tearSize: number,
  weave: HosieryPreset['weave'] = '',
  design = 0,
): HosieryPreset => ({
  id,
  title,
  preview: `/human-models/hosiery/look${id.slice(1)}.png`,
  pattern,
  dye,
  trim,
  density,
  gloss,
  roughness,
  elasticity,
  tearSize,
  weave,
  design,
});

export const HOSIERY_PRESETS: HosieryPreset[] = [
  P('p0', '星月原款', 0, '51415f', 'd3b4be', 0.44, 0.62, 0.52, 1.0, 1.0),
  P('p1', '极薄黑丝', 1, '1e2028', '31243a', 0.40, 0.45, 0.65, 0.88, 1.10),
  P('p2', '经典黑丝', 1, '171922', '302938', 0.75, 0.49, 0.64, 1.14, 0.88),
  P('p3', '亮面黑丝', 1, '181821', '412d4a', 0.77, 0.85, 0.24, 1.18, 0.84),
  P('p4', '珍珠白丝', 1, 'f1eaf2', 'fff8ee', 0.37, 0.66, 0.49, 1.01, 0.93),
  P('p5', '自然肤色', 1, 'cb927c', 'ffe3cb', 0.24, 0.20, 0.80, 0.82, 1.12),
  P('p6', '烟灰渐变', 2, '242838', '968aab', 0.63, 0.44, 0.55, 1.06, 0.96),
  P('p7', '紫晶丝缎', 1, '542485', '9374bd', 0.65, 0.76, 0.32, 1.10, 0.93),
  P('p8', '花卉蕾丝', 3, '302638', '21162e', 0.42, 0.39, 0.65, 0.91, 1.04, 'floral'),
  P('p9', '菱格提花', 4, '55415d', '281e39', 0.48, 0.42, 0.55, 1.07, 0.95, 'jacquard'),
  P('p10', '细网丝袜', 5, '251b2b', '201629', 0.92, 0.36, 0.61, 1.28, 1.17, 'meshknit'),
  P('p11', '蕾丝过膝袜', 6, '36283f', '1d1529', 0.55, 0.52, 0.48, 0.97, 1.0, 'floral', 0),
  P('p12', '曜黑过膝', 6, '171921', '11131b', 0.55, 0.73, 0.30, 1.02, 0.96, '', 1),
  P('p13', '雪绒双线', 6, 'f0edf2', '4e4c67', 0.82, 0.28, 0.72, 1.08, 0.88, '', 2),
  P('p14', '紫晶渐变', 6, '242034', '9c77c4', 0.58, 0.65, 0.40, 1.05, 0.96, '', 3),
  P('p15', '菱纹过膝', 6, '403244', '171923', 0.48, 0.47, 0.56, 1.03, 1.0, 'jacquard', 4),
  P('p16', '星点薄纱', 6, '251f2c', '0e1018', 0.38, 0.46, 0.58, 0.93, 1.06, '', 5),
];

export const HOSIERY_PRESET_BY_ID: Record<string, HosieryPreset> = Object.fromEntries(
  HOSIERY_PRESETS.map((p) => [p.id, p]),
);

export const HOSIERY_PATTERN_NAMES = ['stars', 'plain', 'gradient', 'lace', 'diamond', 'net', 'thigh'] as const;
export const HOSIERY_DESIGN_NAMES = ['lace', 'satin', 'stripe', 'gradient', 'diamond', 'dots'] as const;

/** Upstream CHARACTERS.defaultStyle: Keqing wears style 0, everyone else style 2. */
export const DEFAULT_HOSIERY_PRESET_BY_MODEL: Readonly<Record<string, string>> = {
  keqing: 'p0',
  huangquan: 'p2',
  jinliu: 'p2',
  yaemiko: 'p2',
  raiden: 'p2',
  furina: 'p2',
};

const clamp01 = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The local denier slider spans 15–120 D and maps to upstream density through
 * opacity = clamp(0.24 + ((denier - 15) / 105) * 0.68, 0.20, 0.94).
 */
export function densityForDenier(denier: number): number {
  return clamp01(0.24 + ((clamp01(denier, 15, 120) - 15) / 105) * 0.68, 0.20, 0.94);
}

/** Inverse of densityForDenier snapped to the slider's 5 D step. */
export function denierForDensity(density: number): number {
  const raw = 15 + ((clamp01(density, 0.24, 0.92) - 0.24) / 0.68) * 105;
  return Math.round(raw / 5) * 5;
}

/** Gloss percentage snapped to the slider's 5 % step. */
export function glossPctForGloss(gloss: number): number {
  return Math.round(clamp01(gloss, 0, 1) * 20) * 5;
}

export function presetForModel(model: string): HosieryPreset {
  return HOSIERY_PRESET_BY_ID[DEFAULT_HOSIERY_PRESET_BY_MODEL[model] ?? 'p0'] ?? HOSIERY_PRESETS[0];
}
