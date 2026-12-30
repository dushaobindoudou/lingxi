export type CharacterId = 'keqing' | 'huangquan' | 'jinliu' | 'yaemiko' | 'raiden' | 'furina';
export type StanceMode = 'standing' | 'floating' | 'seated';
export type QualityMode = 'studio-ultra' | 'desktop-transparent';

export interface CharacterMeta {
  id: CharacterId;
  name: string;
  latin: string;
  game: 'genshin' | 'starrail';
  defaultPreset: number;
  footwear: { cut: number; floor: number; size: number; turn: number };
  supportsHover: boolean;
  supportsSeated: boolean;
  supportsWhiteOutfit?: boolean;
  accent: string;
}

export const CHARACTERS: readonly CharacterMeta[] = [
  {
    id: 'keqing',
    name: '刻晴',
    latin: 'KEQING',
    game: 'genshin',
    defaultPreset: 0,
    footwear: { cut: 0.164, floor: 0.05, size: 0.82, turn: 4 },
    supportsHover: false,
    supportsSeated: false,
    accent: '#b48bff',
  },
  {
    id: 'huangquan',
    name: '黄泉',
    latin: 'ACHERON',
    game: 'starrail',
    defaultPreset: 2,
    footwear: { cut: 0.179, floor: 0.044, size: 1.0, turn: 9 },
    supportsHover: false,
    supportsSeated: false,
    accent: '#9d7dff',
  },
  {
    id: 'jinliu',
    name: '镜流',
    latin: 'JINGLIU',
    game: 'starrail',
    defaultPreset: 2,
    footwear: { cut: 0.185, floor: 0.044, size: 0.98, turn: 8 },
    supportsHover: false,
    supportsSeated: false,
    accent: '#78b8ff',
  },
  {
    id: 'yaemiko',
    name: '八重神子',
    latin: 'YAE MIKO',
    game: 'genshin',
    defaultPreset: 2,
    footwear: { cut: 0.193, floor: 0.073, size: 1.0, turn: 5 },
    supportsHover: true,
    supportsSeated: true,
    accent: '#f38bb8',
  },
  {
    id: 'raiden',
    name: '雷电将军',
    latin: 'RAIDEN SHOGUN',
    game: 'genshin',
    defaultPreset: 2,
    footwear: { cut: 0.221, floor: 0.096, size: 1.0, turn: 6 },
    supportsHover: true,
    supportsSeated: false,
    accent: '#a97cff',
  },
  {
    id: 'furina',
    name: '芙宁娜',
    latin: 'FURINA',
    game: 'genshin',
    defaultPreset: 2,
    footwear: { cut: 0.222, floor: 0.03, size: 0.9, turn: 6 },
    supportsHover: true,
    supportsSeated: false,
    supportsWhiteOutfit: true,
    accent: '#63b4ff',
  },
] as const;

export function characterMeta(id: CharacterId): CharacterMeta {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

/** Authentic 17 Hosiery Styles ported 1:1 from LcL-SilkAndShade HosieryCollection */
export interface HosieryStyle {
  index: number;
  id: string;
  label: string;
  pattern: number;    // 0=star, 1=sheer, 2=gradient, 3=floral, 4=jacquard, 5=fishnet, 6=thigh-high
  design: number;     // cuff design for pattern 6 (0..5)
  dye: [number, number, number];
  trim: [number, number, number];
  density: number;
  gloss: number;
  roughness: number;
  elasticity: number;
  tearSize: number;
  weave: number;
  hasHem: boolean;
  top: number;
}

const S = (
  index: number,
  label: string,
  pattern: number,
  design: number,
  dye: [number, number, number],
  trim: [number, number, number],
  density: number,
  gloss: number,
  roughness: number,
  elasticity = 0.65,
  tearSize = 1.0,
  weave = 1.0,
): HosieryStyle => ({
  index,
  id: `p${index}`,
  label,
  pattern,
  design,
  dye,
  trim,
  density,
  gloss,
  roughness,
  elasticity,
  tearSize,
  weave,
  hasHem: pattern === 6,
  top: pattern === 6 ? 0.686 : 0.92,
});

export const HOSIERY_STYLES: readonly HosieryStyle[] = [
  S(0, '星月原款', 0, 0, [0.16, 0.11, 0.24], [0.88, 0.72, 0.92], 0.64, 0.56, 0.36, 0.68, 0.95, 1.0),
  S(1, '极薄黑丝 15D', 1, 0, [0.06, 0.05, 0.08], [0.22, 0.2, 0.28], 0.28, 0.72, 0.26, 0.52, 1.15, 1.0),
  S(2, '经典黑丝 40D', 1, 0, [0.055, 0.05, 0.075], [0.26, 0.24, 0.32], 0.56, 0.58, 0.34, 0.64, 1.0, 1.0),
  S(3, '天鹅绒黑 80D', 1, 0, [0.04, 0.038, 0.052], [0.18, 0.17, 0.22], 0.84, 0.32, 0.55, 0.76, 0.85, 1.0),
  S(4, '纯白丝袜', 1, 0, [0.92, 0.9, 0.94], [1.0, 0.98, 1.0], 0.58, 0.48, 0.42, 0.66, 0.95, 1.0),
  S(5, '奶白厚绒', 1, 0, [0.95, 0.91, 0.88], [1.0, 0.97, 0.95], 0.82, 0.28, 0.58, 0.78, 0.85, 1.0),
  S(6, '冰肌肉丝', 1, 0, [0.85, 0.68, 0.62], [0.96, 0.82, 0.76], 0.32, 0.78, 0.22, 0.58, 1.1, 1.0),
  S(7, '暮紫渐变', 2, 0, [0.14, 0.09, 0.25], [0.58, 0.38, 0.74], 0.62, 0.62, 0.32, 0.65, 1.0, 1.0),
  S(8, '花卉蕾丝', 3, 0, [0.09, 0.07, 0.12], [0.34, 0.28, 0.42], 0.54, 0.52, 0.38, 0.62, 1.05, 1.0),
  S(9, '菱格提花', 4, 0, [0.08, 0.07, 0.11], [0.32, 0.26, 0.38], 0.6, 0.5, 0.4, 0.68, 0.95, 1.0),
  S(10, '细网渔网', 5, 0, [0.07, 0.06, 0.09], [0.24, 0.22, 0.3], 0.52, 0.44, 0.44, 0.72, 0.9, 1.0),
  S(11, '蕾丝过膝黑', 6, 0, [0.055, 0.05, 0.078], [0.28, 0.24, 0.36], 0.62, 0.58, 0.34, 0.66, 1.0, 1.0),
  S(12, '双条纹过膝', 6, 1, [0.06, 0.055, 0.085], [0.92, 0.9, 0.96], 0.68, 0.48, 0.42, 0.7, 0.92, 1.0),
  S(13, '纯白蕾丝过膝', 6, 0, [0.93, 0.91, 0.95], [1.0, 0.98, 1.0], 0.66, 0.46, 0.44, 0.68, 0.95, 1.0),
  S(14, '油光魅紫', 1, 0, [0.2, 0.12, 0.34], [0.76, 0.56, 0.96], 0.44, 0.88, 0.18, 0.56, 1.12, 1.0),
  S(15, '酒红丝绒', 6, 2, [0.28, 0.055, 0.11], [0.58, 0.18, 0.28], 0.66, 0.54, 0.36, 0.68, 0.96, 1.0),
  S(16, '渐变过膝白紫', 6, 3, [0.88, 0.84, 0.94], [0.46, 0.32, 0.68], 0.6, 0.6, 0.34, 0.66, 1.0, 1.0),
];

export interface CharacterLightRig {
  mainLightColor: [number, number, number];
  mainLightBrightness: number;
  mainLightRatio: number;
  pointLightColor: [number, number, number];
  pointLightIntensity: number;
  ambientColor: [number, number, number];
  ambientBrightness: number;
  ambientOn: number;
  ambientRatio: number;
  colorTone: number;
  frontRimColor: [number, number, number];
  frontRimIntensity: number;
  backRimColor: [number, number, number];
  backRimIntensity: number;
  bloomThreshold: number;
  bloomIntensity: number;
}

/** Authentic CharacterLight Noon / Night extracted from scene.bundle */
export const LIGHT_NOON: CharacterLightRig = {
  mainLightColor: [1.0, 0.965, 0.92],
  mainLightBrightness: 0.96,
  mainLightRatio: 1.0,
  pointLightColor: [0.98, 0.94, 1.0],
  pointLightIntensity: 0.18,
  ambientColor: [0.76, 0.74, 0.88],
  ambientBrightness: 0.90,
  ambientOn: 1.0,
  ambientRatio: 0.82,
  colorTone: 1.0,
  frontRimColor: [0.96, 0.90, 1.0],
  frontRimIntensity: 0.24,
  backRimColor: [0.74, 0.80, 1.0],
  backRimIntensity: 0.28,
  bloomThreshold: 1.06,
  bloomIntensity: 0.24,
};

export const LIGHT_NIGHT: CharacterLightRig = {
  mainLightColor: [0.68, 0.74, 0.98],
  mainLightBrightness: 0.82,
  mainLightRatio: 0.92,
  pointLightColor: [0.78, 0.74, 1.0],
  pointLightIntensity: 0.28,
  ambientColor: [0.46, 0.48, 0.78],
  ambientBrightness: 0.76,
  ambientOn: 1.0,
  ambientRatio: 0.88,
  colorTone: 0.22,
  frontRimColor: [0.72, 0.76, 1.0],
  frontRimIntensity: 0.34,
  backRimColor: [0.58, 0.66, 1.0],
  backRimIntensity: 0.42,
  bloomThreshold: 0.96,
  bloomIntensity: 0.36,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function sampleCharacterLight(nightFactor: number): CharacterLightRig {
  const t = Math.max(0, Math.min(1, nightFactor));
  return {
    mainLightColor: lerp3(LIGHT_NOON.mainLightColor, LIGHT_NIGHT.mainLightColor, t),
    mainLightBrightness: lerp(LIGHT_NOON.mainLightBrightness, LIGHT_NIGHT.mainLightBrightness, t),
    mainLightRatio: lerp(LIGHT_NOON.mainLightRatio, LIGHT_NIGHT.mainLightRatio, t),
    pointLightColor: lerp3(LIGHT_NOON.pointLightColor, LIGHT_NIGHT.pointLightColor, t),
    pointLightIntensity: lerp(LIGHT_NOON.pointLightIntensity, LIGHT_NIGHT.pointLightIntensity, t),
    ambientColor: lerp3(LIGHT_NOON.ambientColor, LIGHT_NIGHT.ambientColor, t),
    ambientBrightness: lerp(LIGHT_NOON.ambientBrightness, LIGHT_NIGHT.ambientBrightness, t),
    ambientOn: lerp(LIGHT_NOON.ambientOn, LIGHT_NIGHT.ambientOn, t),
    ambientRatio: lerp(LIGHT_NOON.ambientRatio, LIGHT_NIGHT.ambientRatio, t),
    colorTone: lerp(LIGHT_NOON.colorTone, LIGHT_NIGHT.colorTone, t),
    frontRimColor: lerp3(LIGHT_NOON.frontRimColor, LIGHT_NIGHT.frontRimColor, t),
    frontRimIntensity: lerp(LIGHT_NOON.frontRimIntensity, LIGHT_NIGHT.frontRimIntensity, t),
    backRimColor: lerp3(LIGHT_NOON.backRimColor, LIGHT_NIGHT.backRimColor, t),
    backRimIntensity: lerp(LIGHT_NOON.backRimIntensity, LIGHT_NIGHT.backRimIntensity, t),
    bloomThreshold: lerp(LIGHT_NOON.bloomThreshold, LIGHT_NIGHT.bloomThreshold, t),
    bloomIntensity: lerp(LIGHT_NOON.bloomIntensity, LIGHT_NIGHT.bloomIntensity, t),
  };
}

export interface RainParams {
  enabled: boolean;
  amount: number;
  size: number;
  speed: number;
  streak: number;
  sheen: number;
  glint: number;
}

export const DEFAULT_RAIN: RainParams = {
  enabled: false,
  amount: 0.55,
  size: 0.5,
  speed: 0.55,
  streak: 0.5,
  sheen: 0.6,
  glint: 0.65,
};

export interface WindParams {
  enabled: boolean;
  strength: number; // 0..1.6
  yawDeg: number;   // -180..180
}

export const DEFAULT_WIND: WindParams = {
  enabled: true,
  strength: 0.20,
  yawDeg: 25,
};

export interface StudioState {
  characterId: CharacterId;
  hosieryIndex: number; // -1 = bare legs, 0..16 = preset
  hosieryGloss: number; // 0..1 override
  barefoot: boolean;
  stance: StanceMode;
  quality: QualityMode;
  whiteOutfit: boolean;
  lightTime: number; // 0 = noon (12:00), 1 = midnight (24:00)
  lightYawDeg: number;
  rain: RainParams;
  wind: WindParams;
  danceId: string | null;
  dancePlaying: boolean;
  danceSpeed: number;
  musicVolume: number;
  sfxVolume: number;
  showColliders: boolean;
}
