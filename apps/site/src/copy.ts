import type { Lang } from './lang.ts';

export interface Companion {
  id: string;
  kind: 'cat' | 'human';
  name: [string, string];
  en: string;
  title: [string, string];
  tag: [string, string];
  img: string;
  accent: string;
  accentInk: string;
  soft: string;
  tintA: string;
  tintB: string;
  tintC: string;
  glow: string;
}

const catChips: Record<Lang, [string, ...string[]][]> = {
  zh: [
    ['4 种体型', '38 种毛色', '逗猫棒 · 毛线球 · 激光笔'],
    ['4 种体型', '38 种毛色', '逗猫棒 · 毛线球 · 激光笔'],
    ['4 种体型', '38 种毛色', '逗猫棒 · 毛线球 · 激光笔'],
    ['4 种体型', '38 种毛色', '逗猫棒 · 毛线球 · 激光笔'],
  ],
  en: [
    ['4 body types', '38 coats', 'Wand · yarn · laser'],
    ['4 body types', '38 coats', 'Wand · yarn · laser'],
    ['4 body types', '38 coats', 'Wand · yarn · laser'],
    ['4 body types', '38 coats', 'Wand · yarn · laser'],
  ],
};
const humanChips: Record<Lang, [string, ...string[]][]> = {
  zh: [
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
    ['衣装 · 丝袜 · 光照', '动作 · 舞蹈 · 奥义'],
  ],
  en: [
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
    ['Outfits · hosiery · light', 'Actions · dances · ultimates'],
  ],
};

export const COMPANIONS: Companion[] = [
  // ── 4 desktop cats ──
  {
    id: 'lingxi', kind: 'cat',
    name: ['灵犀奶猫', 'Lingxi kitten'], en: 'LINGXI KITTEN',
    title: ['奶橘长毛 · 初始伙伴', 'Cream tabby · starter'],
    tag: ['陪你工作，也提醒你抬头看看窗外。', 'Keeps you company and nudges you to look up now and then.'],
    img: '/desktop/lingxi-1.webp',
    accent: '#B46A3C', accentInk: '#7A4219', soft: '#FFF1E2',
    tintA: '#F7DCBC', tintB: '#FCF7EE', tintC: '#F1E2CE', glow: '#EFC99B',
  },
  {
    id: 'a', kind: 'cat',
    name: ['修长短毛猫', 'Lean shorthair'], en: 'LEAN SHORTHAIR',
    title: ['橘色虎斑 · 修长体型', 'Orange tabby · lean'],
    tag: ['午后的阳光，最适合摊在键盘旁边。', 'Afternoon sun, right beside your keyboard.'],
    img: '/desktop/a-1.webp',
    accent: '#BA712E', accentInk: '#7C4716', soft: '#FFF1DC',
    tintA: '#F8DCB0', tintB: '#FDF8EC', tintC: '#F3E1C2', glow: '#F0C27E',
  },
  {
    id: 'b', kind: 'cat',
    name: ['圆润短毛猫', 'Round shorthair'], en: 'ROUND SHORTHAIR',
    title: ['蓝灰短毛 · 圆润体型', 'Blue-grey · round'],
    tag: ['团成一颗毛球，安静地守在你桌角。', 'A quiet little ball of fluff on the corner of your desk.'],
    img: '/desktop/b-1.webp',
    accent: '#5E627E', accentInk: '#33374F', soft: '#EEEEF5',
    tintA: '#DCDCEB', tintB: '#F8F8FC', tintC: '#E6E4F0', glow: '#B9B8D2',
  },
  {
    id: 'c', kind: 'cat',
    name: ['长毛巴厘猫', 'Balinese'], en: 'BALINESE',
    title: ['重点色长毛 · 优雅体型', 'Colorpoint · long coat'],
    tag: ['暮色落下时，它会陪你把今天收尾。', 'When dusk falls, it stays to wrap up the day with you.'],
    img: '/desktop/c-1.webp',
    accent: '#7C5644', accentInk: '#4E3023', soft: '#F8EFE7',
    tintA: '#EBD5C2', tintB: '#FBF5ED', tintC: '#EADBCB', glow: '#D6B79C',
  },
  // ── 6 3D companions ──
  {
    id: 'keqing', kind: 'human',
    name: ['刻晴', 'Keqing'], en: 'KEQING',
    title: ['玉衡星', 'Yuheng of the Qixing'],
    tag: ['认真、利落，也会为你停下脚步。', 'Crisp and diligent — yet she always stops for you.'],
    img: '/models/keqing.webp',
    accent: '#6D58C9', accentInk: '#43318C', soft: '#EFEBFB',
    tintA: '#DDD2FA', tintB: '#F8F6FE', tintC: '#E8E0F8', glow: '#B7A6F0',
  },
  {
    id: 'huangquan', kind: 'human',
    name: ['黄泉', 'Acheron'], en: 'ACHERON',
    title: ['虚无令使', 'Emanator of Nihility'],
    tag: ['话不多，雨停之前都会陪着你。', 'A woman of few words — she stays until the rain stops.'],
    img: '/models/huangquan.webp',
    accent: '#7D4C9E', accentInk: '#4E2768', soft: '#F3EAF8',
    tintA: '#DCC6EE', tintB: '#FAF6FD', tintC: '#EBDFF4', glow: '#B58CD2',
  },
  {
    id: 'jinliu', kind: 'human',
    name: ['镜流', 'Jingliu'], en: 'JINGLIU',
    title: ['罗浮剑首', 'Sword Champion of Luofu'],
    tag: ['清冷如霜，却会记得为你留一盏灯。', 'Cool as frost, yet she leaves a lamp on for you.'],
    img: '/models/jinliu.webp',
    accent: '#3F78A8', accentInk: '#2C4F70', soft: '#E9F4FC',
    tintA: '#C8E2F5', tintB: '#F5FBFF', tintC: '#DCECF8', glow: '#8DB9DC',
  },
  {
    id: 'yaemiko', kind: 'human',
    name: ['八重神子', 'Yae Miko'], en: 'YAE MIKO',
    title: ['鸣神大社宫司', 'Guuji of the Grand Narukami Shrine'],
    tag: ['看似漫不经心，其实一直看着你。', 'Seemingly carefree — but she is always watching over you.'],
    img: '/models/yaemiko.webp',
    accent: '#C25B7C', accentInk: '#8A2F4D', soft: '#FCEAF1',
    tintA: '#F4CFDD', tintB: '#FEF7FA', tintC: '#F6DFE8', glow: '#E39DB6',
  },
  {
    id: 'raiden', kind: 'human',
    name: ['雷电将军', 'Raiden Shogun'], en: 'RAIDEN SHOGUN',
    title: ['鸣神', 'Narukami'],
    tag: ['静守此刻，把喧嚣留在窗外。', 'Guarding this moment, leaving the noise outside.'],
    img: '/models/raiden.webp',
    accent: '#6C4EB8', accentInk: '#412A78', soft: '#EEE6FC',
    tintA: '#D7C4F4', tintB: '#F9F6FE', tintC: '#E8DEF9', glow: '#A087DE',
  },
  {
    id: 'furina', kind: 'human',
    name: ['芙宁娜', 'Furina'], en: 'FURINA',
    title: ['枫丹大明星', 'Star of Fontaine'],
    tag: ['只要你在看，她就愿意多演一幕。', 'As long as you are watching, she will play one more scene.'],
    img: '/models/furina.webp',
    accent: '#357CC2', accentInk: '#1D4E82', soft: '#E6F1FC',
    tintA: '#C4E1F8', tintB: '#F4FAFF', tintC: '#D9EBFB', glow: '#8FC1EC',
  },
];

export function companionChips(c: Companion, lang: Lang): string[] {
  const list = c.kind === 'cat' ? catChips : humanChips;
  // cat index is the order among cats; human index is the order among humans.
  const idx = c.kind === 'cat'
    ? COMPANIONS.filter(x => x.kind === 'cat').indexOf(c)
    : COMPANIONS.filter(x => x.kind === 'human').indexOf(c);
  return list[lang][Math.max(0, idx)];
}

export const HOSTS: { key: string; name: string }[] = [
  { key: 'codex', name: 'Codex' },
  { key: 'claude', name: 'Claude Code' },
  { key: 'cursor', name: 'Cursor' },
  { key: 'agy', name: 'Antigravity' },
  { key: 'workbuddy', name: 'WorkBuddy' },
  { key: 'doubao', name: 'Doubao' },
  { key: 'dsh', name: 'DeepSeek Harness' },
];

export const CHAPTER_COPY: { id: string; label: [string, string] }[] = [
  { id: 'hero', label: ['开场', 'Opening'] },
  { id: 'models', label: ['伙伴', 'Companions'] },
  { id: 'agents', label: ['能力', 'Agents'] },
  { id: 'health', label: ['健康', 'Breaks'] },
  { id: 'game', label: ['互动', 'Play'] },
  { id: 'dance', label: ['舞台', 'Stage'] },
  { id: 'finale', label: ['谢幕', 'Finale'] },
];
