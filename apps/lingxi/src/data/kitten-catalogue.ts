// 绒毛 3D 奶猫专属模型体型与花色目录（与 megyo-wardrobe 1:1 对应）。
// 与方块猫的 skins.json（杏糖来信等）完全隔离，互不混用。

export type KittenModelId = 'lingxi' | 'a' | 'b' | 'c' | 'e';

export interface KittenModelSpec {
  readonly id: KittenModelId;
  readonly name: string;
  readonly short: string;
  readonly tag: string;
  readonly description: string;
  readonly defaultCoat: string;
}

export interface KittenCoatSpec {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly style: string;
  readonly description: string;
  readonly base: readonly [number, number, number];
  readonly mark: readonly [number, number, number];
  readonly dorsal: readonly [number, number, number];
  readonly white: boolean;
}

export const DEFAULT_KITTEN_MODEL: KittenModelId = 'lingxi';
export const DEFAULT_KITTEN_COAT = 'lingxi';

export const KITTEN_MODELS: readonly KittenModelSpec[] = [
  {
    id: 'lingxi',
    name: '灵犀奶猫',
    short: '灵犀奶猫',
    tag: '幼猫体型',
    description: '短圆幼猫比例 · 蓬松围脖与厚实小爪 · 招牌形态',
    defaultCoat: 'lingxi',
  },
  {
    id: 'a',
    name: '修长短毛猫',
    short: '模型 A',
    tag: '短毛原型 A',
    description: '纤细修长的短毛成猫体型 · 原生虎斑贴图',
    defaultCoat: 'original',
  },
  {
    id: 'b',
    name: '圆润短毛猫',
    short: '模型 B',
    tag: '短毛原型 B',
    description: '匀称圆润的对称短毛体型 · 原生灰白贴图',
    defaultCoat: 'original',
  },
  {
    id: 'c',
    name: '长毛巴厘猫',
    short: '模型 C',
    tag: '长毛原型 C',
    description: '丝滑飘逸长毛与羽状大尾巴 · 升级版海豹重点色毛色与爪毛',
    defaultCoat: 'original',
  },
  {
    id: 'e',
    name: '狸花加白猫',
    short: '模型 E',
    tag: '新款原型 E',
    description: 'cat.megyo.jp 最新高精度狸花加白短毛猫 · 柔粉鼻头与灵动修长尾',
    defaultCoat: 'original',
  },
] as const;

export const KITTEN_COAT_GROUPS = [
  '招牌与原色',
  '虎斑',
  '纯色',
  '加白',
  '三花与玳瑁',
  '烟色与渐层',
  '特殊花纹',
] as const;

export const KITTEN_COATS: readonly KittenCoatSpec[] = [
  // 招牌与原色
  { id: 'lingxi', name: '灵犀奶猫', group: '招牌与原色', style: 'lingxi', description: '招牌灰棕暖虎斑 · 额头倒 V 与奶白手套', base: [192, 141, 103], mark: [63, 39, 30], dorsal: [143, 94, 66], white: true },
  { id: 'original', name: '原始毛色', group: '招牌与原色', style: 'original', description: '当前 3D 模型自带的原生手绘毛色', base: [199, 165, 134], mark: [106, 78, 56], dorsal: [162, 128, 102], white: false },
  // 虎斑
  { id: '0', name: '橘虎斑', group: '虎斑', style: 'tabby', description: '暖橘底色配焦糖虎纹', base: [242, 197, 138], mark: [153, 76, 28], dorsal: [235, 174, 107], white: false },
  { id: '3', name: '棕虎斑', group: '虎斑', style: 'tabby', description: '经典狸花棕底黑纹', base: [204, 177, 142], mark: [30, 30, 32], dorsal: [179, 171, 160], white: false },
  { id: '1', name: '灰虎斑', group: '虎斑', style: 'tabby', description: '银灰鲭鱼虎斑', base: [188, 186, 181], mark: [45, 45, 48], dorsal: [170, 169, 170], white: false },
  { id: '13', name: '奶油虎斑', group: '虎斑', style: 'tabby', description: '柔润奶杏色配浅焦糖纹', base: [255, 232, 198], mark: [195, 143, 87], dorsal: [247, 215, 171], white: false },
  { id: '14', name: '蓝虎斑', group: '虎斑', style: 'tabby', description: '冷灰蓝底深雾蓝纹', base: [196, 200, 205], mark: [85, 93, 105], dorsal: [169, 176, 188], white: false },
  { id: '11', name: '银虎斑', group: '虎斑', style: 'tabby', description: '明亮银白底炭黑条纹', base: [237, 236, 232], mark: [55, 55, 57], dorsal: [221, 220, 218], white: false },
  // 纯色
  { id: '6', name: '纯白', group: '纯色', style: 'solid', description: '温润奶白纯色', base: [246, 241, 233], mark: [246, 241, 233], dorsal: [246, 241, 233], white: false },
  { id: '9', name: '奶油', group: '纯色', style: 'solid', description: '香草乳酪纯奶油色', base: [242, 209, 164], mark: [242, 209, 164], dorsal: [242, 209, 164], white: false },
  { id: '16', name: '淡紫', group: '纯色', style: 'solid', description: '优雅丁香紫灰', base: [186, 168, 165], mark: [186, 168, 165], dorsal: [186, 168, 165], white: false },
  { id: '15', name: '巧克力', group: '纯色', style: 'solid', description: '丝绒可可深棕', base: [104, 65, 51], mark: [104, 65, 51], dorsal: [104, 65, 51], white: false },
  { id: '8', name: '蓝', group: '纯色', style: 'solid', description: '英短雾蓝灰', base: [120, 131, 151], mark: [120, 131, 151], dorsal: [120, 131, 151], white: false },
  { id: '7', name: '黑', group: '纯色', style: 'solid', description: '乌亮玄猫纯黑', base: [33, 31, 33], mark: [33, 31, 33], dorsal: [33, 31, 33], white: false },
  // 加白
  { id: '10', name: '橘白', group: '加白', style: 'tabby', description: '橘虎斑配奶白胸口与白袜', base: [242, 197, 138], mark: [153, 76, 28], dorsal: [235, 174, 107], white: true },
  { id: '17', name: '棕白', group: '加白', style: 'tabby', description: '狸花加白 · 白围脖与小白爪', base: [204, 177, 142], mark: [30, 30, 32], dorsal: [179, 171, 160], white: true },
  { id: '18', name: '灰白', group: '加白', style: 'tabby', description: '灰虎斑加白围脖与白爪', base: [188, 186, 181], mark: [45, 45, 48], dorsal: [170, 169, 170], white: true },
  { id: '20', name: '奶油白', group: '加白', style: 'solid', description: '奶油色配雪白围兜与白袜', base: [242, 209, 164], mark: [242, 209, 164], dorsal: [242, 209, 164], white: true },
  { id: '19', name: '蓝白', group: '加白', style: 'solid', description: '经典英短蓝白双色', base: [120, 131, 151], mark: [120, 131, 151], dorsal: [120, 131, 151], white: true },
  { id: '2', name: '黑白', group: '加白', style: 'solid', description: '奶牛 / 燕尾服黑白猫', base: [36, 33, 39], mark: [36, 33, 39], dorsal: [36, 33, 39], white: true },
  // 三花与玳瑁
  { id: '4', name: '三花', group: '三花与玳瑁', style: 'patch', description: '经典白底黑橘三花斑块', base: [34, 30, 30], mark: [231, 145, 68], dorsal: [34, 30, 30], white: true },
  { id: '21', name: '浅三花', group: '三花与玳瑁', style: 'patch', description: '柔和蓝灰奶油稀释三花', base: [126, 135, 147], mark: [245, 204, 153], dorsal: [126, 135, 147], white: true },
  { id: '22', name: '虎斑三花', group: '三花与玳瑁', style: 'torbie', description: '三花斑块叠加细密虎斑纹', base: [170, 151, 111], mark: [242, 197, 138], dorsal: [170, 151, 111], white: true },
  { id: '5', name: '玳瑁', group: '三花与玳瑁', style: 'tortie', description: '黑金交织星点玳瑁', base: [33, 29, 30], mark: [197, 116, 55], dorsal: [33, 29, 30], white: false },
  { id: '23', name: '蓝奶油', group: '三花与玳瑁', style: 'tortie', description: '雾蓝与暖奶油柔云玳瑁', base: [116, 126, 145], mark: [240, 201, 151], dorsal: [116, 126, 145], white: false },
  { id: '24', name: '虎斑玳瑁', group: '三花与玳瑁', style: 'torbie', description: '暖棕与蜜橘虎纹玳瑁', base: [172, 151, 119], mark: [229, 158, 86], dorsal: [172, 151, 119], white: false },
  // 烟色与渐层
  { id: '12', name: '黑烟色', group: '烟色与渐层', style: 'smoke', description: '银白毛根与墨黑毛尖烟色', base: [10, 10, 13], mark: [184, 182, 184], dorsal: [10, 10, 13], white: false },
  { id: '25', name: '蓝烟色', group: '烟色与渐层', style: 'smoke', description: '银白绒底与烟蓝毛尖', base: [73, 84, 104], mark: [198, 198, 204], dorsal: [73, 84, 104], white: false },
  { id: '26', name: '红烟色', group: '烟色与渐层', style: 'smoke', description: '暖象牙毛根配红铜烟色', base: [189, 96, 41], mark: [235, 211, 191], dorsal: [189, 96, 41], white: false },
  { id: '27', name: '银渐层', group: '烟色与渐层', style: 'shaded', description: '雪银绒底轻扫炭灰背毛', base: [79, 81, 86], mark: [237, 236, 232], dorsal: [79, 81, 86], white: false },
  { id: '28', name: '金渐层', group: '烟色与渐层', style: 'shaded', description: '暖金底绒轻扫深棕毛尖', base: [110, 66, 40], mark: [239, 190, 119], dorsal: [110, 66, 40], white: false },
  { id: '29', name: '银金吉拉', group: '烟色与渐层', style: 'shell', description: '透亮纯白毛身仅毛尖轻染银灰', base: [105, 106, 113], mark: [247, 245, 240], dorsal: [105, 106, 113], white: false },
  // 特殊花纹
  { id: '30', name: '经典虎斑', group: '特殊花纹', style: 'classic', description: '体侧大漩涡蝴蝶经典虎斑', base: [184, 146, 101], mark: [57, 36, 22], dorsal: [184, 146, 101], white: false },
  { id: '31', name: '斑点', group: '特殊花纹', style: 'spot', description: '灵动豹猫小圆斑点', base: [191, 152, 108], mark: [66, 39, 25], dorsal: [191, 152, 108], white: false },
  { id: '32', name: '玫瑰斑', group: '特殊花纹', style: 'rosette', description: '孟加拉金底深边玫瑰豹纹', base: [215, 171, 109], mark: [76, 44, 24], dorsal: [215, 171, 109], white: false },
  { id: '35', name: '雪玫瑰', group: '特殊花纹', style: 'rosette', description: '象牙雪豹系浅棕玫瑰纹', base: [234, 223, 198], mark: [137, 115, 104], dorsal: [234, 223, 198], white: false },
  { id: '34', name: '大理石', group: '特殊花纹', style: 'marble', description: '流动大理石云纹毛色', base: [204, 173, 140], mark: [69, 49, 41], dorsal: [204, 173, 140], white: false },
  { id: '33', name: '细纹阿比', group: '特殊花纹', style: 'ticked', description: '阿比西尼亚细密多层色带', base: [192, 136, 83], mark: [71, 44, 27], dorsal: [192, 136, 83], white: false },
] as const;

const MODEL_IDS = new Set<string>(KITTEN_MODELS.map((m) => m.id));
const COAT_IDS = new Set<string>(KITTEN_COATS.map((c) => c.id));

export function normalizeKittenModel(value: string | null | undefined): KittenModelId {
  if (value && MODEL_IDS.has(value)) return value as KittenModelId;
  return DEFAULT_KITTEN_MODEL;
}

export function normalizeKittenCoat(value: string | null | undefined): string {
  if (value && COAT_IDS.has(value)) return value;
  return DEFAULT_KITTEN_COAT;
}

export function isValidKittenCoat(value: string | null | undefined): boolean {
  return Boolean(value && COAT_IDS.has(value));
}

export function nextKittenCoat(current: string): string {
  const index = KITTEN_COATS.findIndex((c) => c.id === current);
  return KITTEN_COATS[(index + 1 + KITTEN_COATS.length) % KITTEN_COATS.length].id;
}

export function nextKittenModel(current: string): KittenModelId {
  const index = KITTEN_MODELS.findIndex((m) => m.id === current);
  return KITTEN_MODELS[(index + 1 + KITTEN_MODELS.length) % KITTEN_MODELS.length].id;
}

export function rgbCss(rgb: readonly [number, number, number]): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}
