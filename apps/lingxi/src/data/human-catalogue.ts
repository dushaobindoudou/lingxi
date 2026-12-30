// 灵犀伙伴目录 · 「小伙伴」全量角色与 Silk & Shade 完整配置定义。
// 与「宠物」（目前包含灵犀 3D 奶猫）处于完全平等的双 Tab 体系。
// 包含完整丝袜（样式/丹尼数/光泽）、角色专属衣装/发型/内装、光照（氛围/角度/亮度/边缘光）、
// 环境（微风强度/雨滴水光/舞台氛围/动漫描边）全部真实生效配置。

export type HumanModelId = 'keqing' | 'huangquan' | 'jinliu' | 'yaemiko' | 'raiden' | 'furina';

import { HOSIERY_PRESETS } from './hosiery-presets.ts';
import defaultLinesJson from '../../../../integrations/skills/lingxi-lines/assets/lines.json' with { type: 'json' };

export type HumanConfigCategory = 'wardrobe' | 'hosiery' | 'lighting' | 'environment';

export interface HumanLookOption {
  readonly id: string;
  readonly label: string;
  readonly swatch?: string;
  readonly preview?: string;
}

export interface HumanLookGroup {
  readonly id: string;
  readonly category: HumanConfigCategory;
  readonly kind: 'pills' | 'slider' | 'toggle';
  readonly label: string;
  readonly options?: readonly HumanLookOption[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly defaultOption: string;
}

export interface HumanTheme {
  readonly accent: string;
  readonly accentHover: string;
  readonly accentSoft: string;
  readonly accentInk: string;
  readonly accentStrong: string;
  readonly bg: string;
  readonly sidebar: string;
  readonly surface: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly ink: string;
  readonly muted: string;
  readonly stateInk: string;
  readonly heroFrom: string;
  readonly heroVia: string;
  readonly heroTo: string;
  readonly heroGlow: string;
}

export interface HumanModelSpec {
  readonly id: HumanModelId;
  readonly name: string;
  readonly en: string;
  readonly title: string;
  readonly avatar: string;
  readonly tagline: string;
  readonly greeting: string;
  readonly lines: readonly string[];
  readonly looks: readonly HumanLookGroup[];
  readonly theme: HumanTheme;
}

export const DEFAULT_HUMAN_MODEL: HumanModelId = 'keqing';

const DEFAULT_HUMAN_LINES = defaultLinesJson as Record<string, readonly string[]>;
function defaultLinesFor(id: HumanModelId): readonly string[] {
  return DEFAULT_HUMAN_LINES[id] ?? [];
}

export const HUMAN_CONFIG_CATEGORIES: readonly { id: HumanConfigCategory; label: string }[] = [
  { id: 'wardrobe', label: '衣装' },
  { id: 'hosiery', label: '丝袜' },
  { id: 'lighting', label: '光照' },
  { id: 'environment', label: '环境' },
] as const;

const HOSIERY_GROUPS: readonly HumanLookGroup[] = [
  {
    id: 'hosiery',
    category: 'hosiery',
    kind: 'pills',
    label: '丝袜穿着',
    options: [
      { id: 'on', label: '穿着' },
      { id: 'none', label: '素肌' },
    ],
    defaultOption: 'on',
  },
  {
    // 17 styles ported 1:1 from upstream HOSIERY_STYLES (Look0..Look16) with authentic thumbnails.
    id: 'hosieryPreset',
    category: 'hosiery',
    kind: 'pills',
    label: '原版款式',
    options: HOSIERY_PRESETS.map((preset) => ({
      id: preset.id,
      label: preset.title,
      swatch: `#${preset.dye}`,
      preview: preset.preview,
    })),
    defaultOption: 'p0',
  },
  {
    id: 'knitPattern', category: 'hosiery', kind: 'pills', label: '织法', defaultOption: 'plain',
    options: [
      {id:'plain',label:'素色'}, {id:'stars',label:'星纹'}, {id:'gradient',label:'渐变'},
      {id:'lace',label:'蕾丝'}, {id:'diamond',label:'菱格'}, {id:'net',label:'网眼'}, {id:'thigh',label:'过膝'},
    ],
  },
  {
    id: 'cuffDesign', category: 'hosiery', kind: 'pills', label: '过膝袜口', defaultOption: 'lace',
    options: [
      {id:'lace',label:'蕾丝'}, {id:'satin',label:'缎面'}, {id:'stripe',label:'双条纹'},
      {id:'gradient',label:'渐变'}, {id:'diamond',label:'菱格'}, {id:'dots',label:'波点'},
    ],
  },
  {
    id: 'hosieryDenier',
    category: 'hosiery',
    kind: 'slider',
    label: '丹尼厚度',
    min: 15,
    max: 120,
    step: 5,
    unit: 'D',
    defaultOption: '50',
  },
  {
    id: 'hosieryGloss',
    category: 'hosiery',
    kind: 'slider',
    label: '丝绸光泽',
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
    defaultOption: '55',
  },
];

const LIGHTING_GROUPS: readonly HumanLookGroup[] = [
  {
    id: 'lighting',
    category: 'lighting',
    kind: 'pills',
    label: '光照氛围',
    options: [
      { id: 'daylight', label: '柔光日常' },
      { id: 'warm', label: '暖阳微光' },
      { id: 'moonlight', label: '清冷月色' },
      { id: 'starlight', label: '梦幻星辉' },
    ],
    defaultOption: 'daylight',
  },
  {
    id: 'lightAngle',
    category: 'lighting',
    kind: 'slider',
    label: '主光方向',
    min: -120,
    max: 120,
    step: 5,
    unit: '°',
    defaultOption: '20',
  },
  {
    id: 'lightIntensity',
    category: 'lighting',
    kind: 'slider',
    label: '画面亮度',
    min: 75,
    max: 130,
    step: 5,
    unit: '%',
    defaultOption: '100',
  },
  {
    id: 'rimIntensity',
    category: 'lighting',
    kind: 'slider',
    label: '轮廓边缘光',
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
    defaultOption: '50',
  },
];

const ENVIRONMENT_GROUPS: readonly HumanLookGroup[] = [
  {
    id: 'stageBg',
    category: 'environment',
    kind: 'pills',
    label: '舞台背景',
    options: [
      { id: 'starlight', label: '星河紫韵' },
      { id: 'studio', label: '角色柔光' },
      { id: 'midnight', label: '极夜深海' },
      { id: 'clear', label: '极简通透' },
    ],
    defaultOption: 'starlight',
  },
  {
    id: 'wind',
    category: 'environment',
    kind: 'slider',
    label: '微风强度',
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
    defaultOption: '45',
  },
  {
    id: 'raindrops',
    category: 'environment',
    kind: 'toggle',
    label: '雨滴水光',
    defaultOption: 'off',
  },
  {id:'rainDensity',category:'environment',kind:'slider',label:'雨滴密度',min:0,max:200,step:1,unit:'%',defaultOption:'100'},
  {id:'rainSize',category:'environment',kind:'slider',label:'雨滴大小',min:50,max:150,step:1,unit:'%',defaultOption:'100'},
  {id:'rainSpeed',category:'environment',kind:'slider',label:'流动速度',min:0,max:200,step:1,unit:'%',defaultOption:'100'},
  {id:'rainTrail',category:'environment',kind:'slider',label:'水痕长度',min:0,max:200,step:1,unit:'%',defaultOption:'100'},
  {id:'rainWetness',category:'environment',kind:'slider',label:'湿润程度',min:0,max:200,step:1,unit:'%',defaultOption:'100'},
  {id:'rainHighlights',category:'environment',kind:'slider',label:'高光强度',min:0,max:200,step:1,unit:'%',defaultOption:'100'},
  {
    id: 'outline',
    category: 'environment',
    kind: 'toggle',
    label: '二次元描边',
    defaultOption: 'on',
  },
];

const KEQING_WARDROBE: readonly HumanLookGroup[] = [
  {
    id: 'lining',
    category: 'wardrobe',
    kind: 'pills',
    label: '内装配色',
    options: [
      { id: 'violet', label: '曜紫星纱', swatch: '#3d2661' },
      { id: 'indigo', label: '玉衡靛蓝', swatch: '#212e6b' },
      { id: 'lavender', label: '浅紫霓裳', swatch: '#8f70c2' },
      { id: 'ivory', label: '象牙柔白', swatch: '#e0d9e6' },
    ],
    defaultOption: 'violet',
  },
];

const FURINA_WARDROBE: readonly HumanLookGroup[] = [
  {
    id: 'outfit',
    category: 'wardrobe',
    kind: 'pills',
    label: '衣装款式',
    options: [
      { id: 'blue', label: '蓝装 · 荒性', swatch: '#2b5ea8' },
      { id: 'white', label: '白装 · 芒性', swatch: '#eef3fa' },
    ],
    defaultOption: 'blue',
  },
  {
    id: 'hair',
    category: 'wardrobe',
    kind: 'pills',
    label: '发型切换',
    options: [
      { id: 'short', label: '短发' },
      { id: 'long', label: '长发飘带' },
    ],
    defaultOption: 'short',
  },
];

const SHARED_LOOKS: readonly HumanLookGroup[] = [
  {
    id: 'palette', category: 'wardrobe', kind: 'pills', label: '衣装色调',
    defaultOption: 'original',
    options: [
      { id: 'original', label: '原色' },
      { id: 'ocean', label: '海蓝', swatch: '#427bad' },
      { id: 'rose', label: '蔷薇', swatch: '#b86878' },
      { id: 'jade', label: '青玉', swatch: '#40867f' },
    ],
  },
  {
    id: 'shoes', category: 'wardrobe', kind: 'pills', label: '鞋履',
    defaultOption: 'on',
    options: [{ id: 'on', label: '穿鞋' }, { id: 'off', label: '脱鞋' }],
  },
  ...HOSIERY_GROUPS,
  ...LIGHTING_GROUPS,
  ...ENVIRONMENT_GROUPS,
];

export const HUMAN_MODELS: readonly HumanModelSpec[] = [
  {
    id: 'keqing',
    name: '刻晴',
    en: 'KEQING',
    title: '玉衡星',
    avatar: '/human-models/avatars/keqing.png',
    tagline: '认真、利落，也会为你停下脚步。',
    greeting: '今天的事，就今天做完吧。',
    lines: defaultLinesFor('keqing'),
    looks: [...KEQING_WARDROBE, ...SHARED_LOOKS],
    theme: {
      accent: '#6D58C9',
      accentHover: '#5B46B4',
      accentSoft: '#EFEBFB',
      accentInk: '#43318C',
      accentStrong: '#5C43B8',
      bg: '#F7F5FC',
      sidebar: '#EEEAF8',
      surface: '#FAF8FE',
      border: 'rgba(92, 74, 160, 0.16)',
      borderStrong: 'rgba(92, 74, 160, 0.30)',
      ink: '#2F2842',
      muted: '#746E88',
      stateInk: '#5C4BB0',
      heroFrom: '#F1ECFF',
      heroVia: '#D3C7FF',
      heroTo: '#9A88E6',
      heroGlow: '#FFFFFF',
    },
  },
  {
    id: 'huangquan',
    name: '黄泉',
    en: 'ACHERON',
    title: '虚无令使',
    avatar: '/human-models/avatars/huangquan.png',
    tagline: '话不多，雨停之前都会陪着你。',
    greeting: '路还长，慢慢走。',
    lines: defaultLinesFor('huangquan'),
    looks: [...SHARED_LOOKS],
    theme: {
      accent: '#7D4C9E',
      accentHover: '#693A88',
      accentSoft: '#F3EAF8',
      accentInk: '#4E2768',
      accentStrong: '#6A3A8A',
      bg: '#F9F5FA',
      sidebar: '#F2E8F3',
      surface: '#FCF9FD',
      border: 'rgba(110, 70, 130, 0.16)',
      borderStrong: 'rgba(110, 70, 130, 0.28)',
      ink: '#2D2237',
      muted: '#7B6D85',
      stateInk: '#6B3F8A',
      heroFrom: '#F2E7FB',
      heroVia: '#C8A9E2',
      heroTo: '#8152A2',
      heroGlow: '#FFE8F0',
    },
  },
  {
    id: 'jinliu',
    name: '镜流',
    en: 'JINGLIU',
    title: '罗浮剑首',
    avatar: '/human-models/avatars/jinliu.png',
    tagline: '清冷如霜，却会记得为你留一盏灯。',
    greeting: '心若止水，前路自明。',
    lines: defaultLinesFor('jinliu'),
    looks: [...SHARED_LOOKS],
    theme: {
      accent: '#4C7BA6',
      accentHover: '#3C678F',
      accentSoft: '#E8F1F9',
      accentInk: '#2C4F70',
      accentStrong: '#3F6C95',
      bg: '#F4F8FB',
      sidebar: '#E8F1F8',
      surface: '#F9FCFE',
      border: 'rgba(62, 102, 140, 0.16)',
      borderStrong: 'rgba(62, 102, 140, 0.28)',
      ink: '#22303F',
      muted: '#6C8094',
      stateInk: '#3A658A',
      heroFrom: '#E9F4FC',
      heroVia: '#BDD7EB',
      heroTo: '#709BC2',
      heroGlow: '#FFFFFF',
    },
  },
  {
    id: 'yaemiko',
    name: '八重神子',
    en: 'YAE MIKO',
    title: '鸣神大社宫司',
    avatar: '/human-models/avatars/yaemiko.png',
    tagline: '看似漫不经心，其实一直看着你。',
    greeting: '哎呀，你来啦。',
    lines: defaultLinesFor('yaemiko'),
    looks: [...SHARED_LOOKS],
    theme: {
      accent: '#C25B7C',
      accentHover: '#AE4869',
      accentSoft: '#FCEBF1',
      accentInk: '#8A2F4D',
      accentStrong: '#A94666',
      bg: '#FCF6F8',
      sidebar: '#F6E9EE',
      surface: '#FEFAFB',
      border: 'rgba(160, 85, 110, 0.16)',
      borderStrong: 'rgba(160, 85, 110, 0.28)',
      ink: '#3A2630',
      muted: '#876E79',
      stateInk: '#A3405F',
      heroFrom: '#FCEAF1',
      heroVia: '#EDBDCF',
      heroTo: '#C8708D',
      heroGlow: '#FFF5F8',
    },
  },
  {
    id: 'raiden',
    name: '雷电将军',
    en: 'RAIDEN SHOGUN',
    title: '鸣神',
    avatar: '/human-models/avatars/raiden.png',
    tagline: '静守此刻，把喧嚣留在窗外。',
    greeting: '此身在此，长伴左右。',
    lines: defaultLinesFor('raiden'),
    looks: [...SHARED_LOOKS],
    theme: {
      accent: '#6C4EB8',
      accentHover: '#5A3DA3',
      accentSoft: '#EDE8F9',
      accentInk: '#412A78',
      accentStrong: '#583C9F',
      bg: '#F6F4FB',
      sidebar: '#ECE7F7',
      surface: '#FAF8FD',
      border: 'rgba(86, 63, 140, 0.16)',
      borderStrong: 'rgba(86, 63, 140, 0.28)',
      ink: '#2B2440',
      muted: '#716A87',
      stateInk: '#5C3FA5',
      heroFrom: '#EEE6FC',
      heroVia: '#C3ADED',
      heroTo: '#7E60C0',
      heroGlow: '#FFE9B8',
    },
  },
  {
    id: 'furina',
    name: '芙宁娜',
    en: 'FURINA',
    title: '枫丹大明星',
    avatar: '/human-models/avatars/furina.png',
    tagline: '只要你在看，她就愿意多演一幕。',
    greeting: '主角登场——掌声在哪里？',
    lines: defaultLinesFor('furina'),
    looks: [...FURINA_WARDROBE, ...SHARED_LOOKS],
    theme: {
      accent: '#357CC2',
      accentHover: '#2868AA',
      accentSoft: '#E6F1FC',
      accentInk: '#1D4E82',
      accentStrong: '#2A6BB0',
      bg: '#F3F8FD',
      sidebar: '#E6F0FA',
      surface: '#F9FCFF',
      border: 'rgba(47, 102, 160, 0.16)',
      borderStrong: 'rgba(47, 102, 160, 0.28)',
      ink: '#1F2D3D',
      muted: '#66798C',
      stateInk: '#2C69A8',
      heroFrom: '#E5F3FE',
      heroVia: '#AFD4F3',
      heroTo: '#5590CD',
      heroGlow: '#FFFFFF',
    },
  },
] as const;

const HUMAN_IDS = new Set<string>(HUMAN_MODELS.map((model) => model.id));

export function normalizeHumanModel(value: string | null | undefined): HumanModelId {
  if (value && HUMAN_IDS.has(value)) return value as HumanModelId;
  return DEFAULT_HUMAN_MODEL;
}

export function findHumanModel(id: string): HumanModelSpec {
  return HUMAN_MODELS.find((model) => model.id === id) ?? HUMAN_MODELS[0];
}
