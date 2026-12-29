// Abstract companion action & intent response system.
//
// Decouples semantic companion behaviors ("greet", "cute", "happy", "affection", "curious",
// "comfort", "rest", "playful", "nod", "shake", "bow", "showcase") from species-specific
// animations, expressions, sound effects, and dialogue.
//
// Adding a new pet (e.g. dog, bird) or a new humanoid partner only requires adding a response
// binding table here — UI controls, desktop right-click menu, life-engine reactions, and AI
// agent events all speak the same abstract action vocabulary.

export type CompanionCategory = 'cat' | 'human';

export type AbstractActionId =
  | 'greet'
  | 'cute'
  | 'happy'
  | 'affection'
  | 'curious'
  | 'nod'
  | 'shake'
  | 'bow'
  | 'rest'
  | 'playful'
  | 'comfort'
  | 'showcase';

export interface AbstractActionMeta {
  readonly id: AbstractActionId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const ABSTRACT_ACTIONS: readonly AbstractActionMeta[] = [
  { id: 'greet', label: '打个招呼', shortLabel: '打招呼', description: '向你问好、挥手或举爪致意' },
  { id: 'cute', label: '可爱小动作', shortLabel: '卖个萌', description: '角色专属的俏皮可爱小动作' },
  { id: 'happy', label: '开心欢呼', shortLabel: '开心', description: '庆祝成功或表达雀跃心情' },
  { id: 'affection', label: '贴贴撒娇', shortLabel: '贴贴', description: '亲近互动、害羞或撒娇回应' },
  { id: 'curious', label: '好奇思考', shortLabel: '思考', description: '歪头观察、认真思考或等待确认' },
  { id: 'bow', label: '优雅致意', shortLabel: '致意', description: '礼貌行礼或鞠躬答谢' },
  { id: 'nod', label: '点头赞同', shortLabel: '点头', description: '轻轻点头表示明白和认可' },
  { id: 'shake', label: '轻轻摇头', shortLabel: '摇头', description: '俏皮摇头或表示不赞同' },
  { id: 'rest', label: '放松小憩', shortLabel: '小憩', description: '伸懒腰、蜷睡或深呼吸放松' },
  { id: 'showcase', label: '转身展示', shortLabel: '展示', description: '原地转圈或优雅转身展示造型' },
  { id: 'playful', label: '活力互动', shortLabel: '活力', description: '俏皮跳动或活力玩耍动作' },
  { id: 'comfort', label: '温柔安慰', shortLabel: '安慰', description: '遇到困难或出错时轻声安抚' },
] as const;

export interface CompanionActionResponse {
  /** Renderer-native clip id to play. */
  readonly clip: string;
  /** Expression name to hold. */
  readonly expression: string;
  /** Hold duration for the expression (ms). */
  readonly expressionMs: number;
  /** Optional speech line. */
  readonly line?: string;
  /** Optional lightweight particle effect on the desktop stage. */
  readonly fx?: 'hearts' | 'sparkles' | null;
  /** Optional sound cue ('meow' | 'purr' | null) — only plays when appropriate for the species. */
  readonly sound?: 'meow' | 'purr' | null;
}

interface ActionResponseTemplate {
  readonly clips: readonly string[];
  readonly expression: string;
  readonly expressionMs?: number;
  readonly lines?: readonly string[];
  readonly fx?: 'hearts' | 'sparkles' | null;
  readonly sound?: 'meow' | 'purr' | null;
}

type ResponseTable = Record<AbstractActionId, ActionResponseTemplate>;

// ── Pet: Cat response bindings ─────────────────────────────────────────────
const CAT_RESPONSES: ResponseTable = {
  greet: {
    clips: ['paw-wave'],
    expression: '开心',
    expressionMs: 2800,
    lines: ['喵～你好呀，我一直都在桌边陪着你！', '举起小爪爪跟你打个招呼～'],
    fx: 'sparkles',
    sound: 'meow',
  },
  cute: {
    clips: ['belly-up', 'knead', 'loaf', 'lick-paw', 'curious-tilt'],
    expression: '开心',
    expressionMs: 3200,
    lines: ['翻个肚皮给你看，快夸夸我～', '认真踩奶中，软乎乎的！', '揣起小手手，乖乖看着你～'],
    fx: 'hearts',
    sound: 'purr',
  },
  happy: {
    clips: ['cheer', 'hop-catch'],
    expression: '开心',
    expressionMs: 3000,
    lines: ['好耶！太棒啦！', '开心得原地起跳～'],
    fx: 'hearts',
    sound: 'meow',
  },
  affection: {
    clips: ['kiss-nuzzle', 'belly-up', 'knead'],
    expression: '温柔',
    expressionMs: 3400,
    lines: ['蹭蹭你的手心，呼噜呼噜～', '最喜欢跟你贴贴啦！'],
    fx: 'hearts',
    sound: 'purr',
  },
  curious: {
    clips: ['curious-tilt', 'stand-alert'],
    expression: '好奇',
    expressionMs: 2800,
    lines: ['歪头看一眼，你在忙什么呀？'],
    fx: null,
  },
  nod: {
    clips: ['nod-yes'],
    expression: '安然',
    expressionMs: 2000,
  },
  shake: {
    clips: ['shake-head'],
    expression: '好奇',
    expressionMs: 2000,
  },
  bow: {
    clips: ['bow'],
    expression: '温柔',
    expressionMs: 2400,
    lines: ['乖巧鞠个躬～'],
  },
  rest: {
    clips: ['curled-sleep', 'stretch-front', 'yawn'],
    expression: '闭眼休息',
    expressionMs: 4200,
    lines: ['伸个大懒腰，眯一会儿～'],
    sound: 'purr',
  },
  playful: {
    clips: ['hop-catch', 'spin', 'shake-fur'],
    expression: '开心',
    expressionMs: 2600,
    fx: 'sparkles',
  },
  comfort: {
    clips: ['knead', 'loaf'],
    expression: '温柔',
    expressionMs: 3600,
    lines: ['没关系呀，我一直安静陪着你，慢慢来～'],
    fx: 'hearts',
    sound: 'purr',
  },
  showcase: {
    clips: ['spin'],
    expression: '开心',
    expressionMs: 2400,
    fx: 'sparkles',
  },
};

// ── Partner: Humanoid base response bindings ───────────────────────────────
const HUMAN_BASE_RESPONSES: ResponseTable = {
  greet: {
    clips: ['wave'],
    expression: '开心',
    expressionMs: 3000,
    fx: 'sparkles',
  },
  cute: {
    clips: ['wink-tilt', 'shy', 'pet-happy'],
    expression: '开心',
    expressionMs: 3400,
    lines: ['嗯？突然让我卖个萌吗……这样行不行？', '偷偷朝你眨个眼～'],
    fx: 'hearts',
  },
  happy: {
    clips: ['cheer'],
    expression: '开心',
    expressionMs: 3200,
    lines: ['干得漂亮！真为你高兴。', '太棒了，继续保持这个节奏！'],
    fx: 'hearts',
  },
  affection: {
    clips: ['shy', 'pet-happy'],
    expression: '害羞',
    expressionMs: 3600,
    lines: ['别、别靠得这么近啦……不过，这样也不错。', '嗯，谢谢你一直记得我。'],
    fx: 'hearts',
  },
  curious: {
    clips: ['think'],
    expression: '好奇',
    expressionMs: 3000,
    lines: ['让我想想……这里好像有更好的办法。'],
  },
  nod: {
    clips: ['nod'],
    expression: '温柔',
    expressionMs: 2200,
  },
  shake: {
    clips: ['shake'],
    expression: '好奇',
    expressionMs: 2200,
  },
  bow: {
    clips: ['bow'],
    expression: '温柔',
    expressionMs: 2800,
    lines: ['承蒙关照，随时听候差遣。'],
  },
  rest: {
    clips: ['relax'],
    expression: '困倦',
    expressionMs: 3800,
    lines: ['忙了这么久，一起深呼吸歇一会儿吧。'],
  },
  playful: {
    clips: ['wink-tilt', 'spin', 'cheer'],
    expression: '开心',
    expressionMs: 2800,
    fx: 'sparkles',
  },
  comfort: {
    clips: ['bow', 'nod'],
    expression: '温柔',
    expressionMs: 3600,
    lines: ['别太苛责自己，整理一下思绪，我们重新来过。'],
    fx: 'hearts',
  },
  showcase: {
    clips: ['spin'],
    expression: '开心',
    expressionMs: 2800,
    fx: 'sparkles',
  },
};

// ── Per-character personality overrides (keeps each partner unmistakably themselves) ──
const HUMAN_CHARACTER_OVERRIDES: Record<string, Partial<ResponseTable>> = {
  keqing: {
    greet: { clips: ['wave'], expression: '开心', lines: ['刻晴：今天的事，就今天做完吧。'], fx: 'sparkles' },
    cute: { clips: ['shy', 'wink-tilt'], expression: '害羞', lines: ['咳……只是偶尔配合你一下，别一直盯着我看。', '真拿你没办法，就这一次哦。'], fx: 'hearts' },
    comfort: { clips: ['nod'], expression: '温柔', lines: ['一次受挫不算什么，调整好步调，我们马上就能解决。'], fx: 'hearts' },
  },
  huangquan: {
    greet: { clips: ['nod', 'wave'], expression: '安然', lines: ['黄泉：路还长，慢慢走。'] },
    cute: { clips: ['wink-tilt', 'pet-happy'], expression: '温柔', lines: ['……你想看我笑一下吗？这样，可以吗。', '难得见你这么有兴致。'], fx: 'sparkles' },
    comfort: { clips: ['nod'], expression: '温柔', lines: ['雨总会停的。在这里歇一会儿，不必急着赶路。'] },
  },
  jinliu: {
    greet: { clips: ['nod'], expression: '专注', lines: ['镜流：心若止水，前路自明。'] },
    cute: { clips: ['wink-tilt', 'bow'], expression: '温柔', lines: ['偶尔放下剑意，陪你片刻也无妨。', '月色正好，别总皱着眉头。'], fx: 'sparkles' },
    comfort: { clips: ['nod'], expression: '温柔', lines: ['静心定神，破绽自会显现。我在此护你。'] },
  },
  yaemiko: {
    greet: { clips: ['wave'], expression: '开心', lines: ['八重神子：哎呀，你来啦。'], fx: 'sparkles' },
    cute: { clips: ['wink-tilt', 'spin'], expression: '开心', lines: ['哎呀，小家伙是想看宫司大人撒娇吗？', '眨一下眼，是不是就移不开视线了？'], fx: 'hearts' },
    affection: { clips: ['pet-happy', 'wink-tilt'], expression: '温柔', lines: ['哼哼，胆子不小嘛，竟敢摸狐狸的头。'], fx: 'hearts' },
  },
  raiden: {
    greet: { clips: ['bow', 'nod'], expression: '安然', lines: ['雷电将军：此身在此，长伴左右。'] },
    cute: { clips: ['shy', 'wink-tilt'], expression: '害羞', lines: ['……若这是尘世间表达亲近的方式，我便学着回应你。', '甜点心……咳，我是说，此刻甚好。'], fx: 'hearts' },
    comfort: { clips: ['nod'], expression: '温柔', lines: ['杂念交予雷霆涤荡，你只需专注眼前之事。'] },
  },
  furina: {
    greet: { clips: ['wave', 'cheer'], expression: '开心', lines: ['芙宁娜：主角登场——掌声在哪里？'], fx: 'sparkles' },
    cute: { clips: ['wink-tilt', 'spin', 'cheer'], expression: '开心', lines: ['哼哼，被枫丹大明星的魅力折服了吧！', '快鼓掌快鼓掌，这可是限定返场演出哦！'], fx: 'hearts' },
    affection: { clips: ['shy', 'pet-happy'], expression: '害羞', lines: ['呜哇，突然这么夸我，本明星也是会不好意思的啦！'], fx: 'hearts' },
  },
};

const ABSTRACT_ACTION_IDS = new Set<string>(ABSTRACT_ACTIONS.map((a) => a.id));

export function isAbstractAction(id: string): id is AbstractActionId {
  return ABSTRACT_ACTION_IDS.has(id);
}

/**
 * Translate a species-agnostic abstract action into a concrete response for the currently
 * active companion (pet or humanoid character).
 */
export function resolveCompanionAction(
  category: CompanionCategory,
  action: AbstractActionId,
  characterId?: string,
  pickRandom = Math.random,
): CompanionActionResponse {
  const table: ResponseTable = category === 'cat' ? CAT_RESPONSES : HUMAN_BASE_RESPONSES;
  const override = category === 'human' && characterId ? HUMAN_CHARACTER_OVERRIDES[characterId]?.[action] : undefined;
  const base = table[action];
  const tpl: ActionResponseTemplate = override
    ? {
        clips: override.clips ?? base.clips,
        expression: override.expression ?? base.expression,
        expressionMs: override.expressionMs ?? base.expressionMs,
        lines: override.lines ?? base.lines,
        fx: override.fx !== undefined ? override.fx : base.fx,
        sound: override.sound !== undefined ? override.sound : base.sound,
      }
    : base;

  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(pickRandom() * arr.length) % arr.length];
  const clip = pick(tpl.clips);
  const line = tpl.lines && tpl.lines.length > 0 ? pick(tpl.lines) : undefined;

  return {
    clip,
    expression: tpl.expression,
    expressionMs: tpl.expressionMs ?? 2800,
    line,
    fx: tpl.fx ?? null,
    sound: tpl.sound ?? null,
  };
}

/**
 * Map a legacy/direct clip or agent intent name into an AbstractActionId if applicable,
 * so older triggers and AI agent hooks transparently benefit from cross-species abstraction.
 */
export function normalizeToAbstractAction(raw: string): AbstractActionId | null {
  if (isAbstractAction(raw)) return raw;
  const map: Record<string, AbstractActionId> = {
    'paw-wave': 'greet',
    'wave': 'greet',
    'belly-up': 'cute',
    'knead': 'cute',
    'wink-tilt': 'cute',
    'cheer': 'happy',
    'celebrate': 'happy',
    'hop-catch': 'playful',
    'kiss-nuzzle': 'affection',
    'pet-happy': 'affection',
    'shy': 'affection',
    'curious-tilt': 'curious',
    'think': 'curious',
    'attend': 'curious',
    'nod-yes': 'nod',
    'shake-head': 'shake',
    'play-bow': 'bow',
    'curled-sleep': 'rest',
    'stretch-front': 'rest',
    'yawn': 'rest',
    'sleep': 'rest',
    'relax': 'rest',
    'spin': 'showcase',
  };
  return map[raw] ?? null;
}
