// Zero-pressure daily healing companionship ("治愈陪伴"):
// - Gentle treat feeding ("喂小鱼干") reactions & affection milestones
// - Time-of-day warm greetings (never spammy, never guilt-tripping, never starves)
// - Lightweight local companionship record shared between the desktop cat and the Cozy Home UI.

export interface CompanionStats {
  daysTogether: number;
  lastDate: string;
  todayMinutes: number;
  todayTreats: number;
  todayPets: number;
  totalTreats: number;
  totalPets: number;
}

export interface BondTier {
  level: number;
  title: string;
  nextPoints: number | null;
  points: number;
}

export const COMPANION_STORAGE_KEY = 'lingxi.companion.v1';

const BOND_TIERS: readonly { min: number; level: number; title: string }[] = [
  { min: 0, level: 1, title: '初遇小团子' },
  { min: 8, level: 2, title: '桌边好朋友' },
  { min: 25, level: 3, title: '黏人小跟班' },
  { min: 60, level: 4, title: '暖心小太阳' },
  { min: 130, level: 5, title: '灵魂小暖炉' },
];

export function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultCompanionStats(date = new Date()): CompanionStats {
  return {
    daysTogether: 1,
    lastDate: localDateKey(date),
    todayMinutes: 0,
    todayTreats: 0,
    todayPets: 0,
    totalTreats: 0,
    totalPets: 0,
  };
}

export function rolloverCompanionStats(stats: CompanionStats, date = new Date()): CompanionStats {
  const today = localDateKey(date);
  if (stats.lastDate === today) return stats;
  return {
    ...stats,
    daysTogether: Math.max(1, stats.daysTogether) + 1,
    lastDate: today,
    todayMinutes: 0,
    todayTreats: 0,
    todayPets: 0,
  };
}

export function loadCompanionStats(storage: Pick<Storage, 'getItem'> | null = safeStorage(), date = new Date()): CompanionStats {
  if (!storage) return defaultCompanionStats(date);
  try {
    const raw = storage.getItem(COMPANION_STORAGE_KEY);
    if (!raw) return defaultCompanionStats(date);
    const parsed = JSON.parse(raw) as Partial<CompanionStats>;
    const clean: CompanionStats = {
      daysTogether: Math.max(1, Number(parsed.daysTogether) || 1),
      lastDate: typeof parsed.lastDate === 'string' && parsed.lastDate ? parsed.lastDate : localDateKey(date),
      todayMinutes: Math.max(0, Number(parsed.todayMinutes) || 0),
      todayTreats: Math.max(0, Number(parsed.todayTreats) || 0),
      todayPets: Math.max(0, Number(parsed.todayPets) || 0),
      totalTreats: Math.max(0, Number(parsed.totalTreats) || 0),
      totalPets: Math.max(0, Number(parsed.totalPets) || 0),
    };
    return rolloverCompanionStats(clean, date);
  } catch {
    return defaultCompanionStats(date);
  }
}

export function saveCompanionStats(stats: CompanionStats, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(COMPANION_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // storage quota or private mode: companionship still runs in memory
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function computeBondTier(stats: CompanionStats): BondTier {
  const points = stats.daysTogether * 3 + stats.totalTreats * 2 + stats.totalPets;
  let current = BOND_TIERS[0];
  let next: { min: number } | null = null;
  for (let i = 0; i < BOND_TIERS.length; i++) {
    if (points >= BOND_TIERS[i].min) {
      current = BOND_TIERS[i];
      next = BOND_TIERS[i + 1] ?? null;
    }
  }
  return {
    level: current.level,
    title: current.title,
    nextPoints: next ? next.min : null,
    points,
  };
}

export const TREAT_LINES: readonly string[] = [
  '吧唧吧唧…小鱼干最好吃啦！',
  '哇～谢谢投喂，贴贴你！',
  '香香脆脆的，超满足喵～',
  '收下这份小零食，今天也要开心呀！',
  '呼噜呼噜…再吃一条也没关系吧～',
  '有小鱼干的桌角就是全世界最幸福的地方！',
];

export const CUTE_MOMENTS: readonly { clip: string; expression: string; line: string }[] = [
  { clip: 'head-bump', expression: '撒娇', line: '蹭蹭你～今天有想我吗？' },
  { clip: 'play-bow', expression: '闪亮', line: '看我看我，陪我玩一小会儿嘛！' },
  { clip: 'purr-settle', expression: '开心', line: '呼噜呼噜…给你充一点小猫电量～' },
  { clip: 'rear-up', expression: '期待', line: '举高高！有没有藏着小鱼干呀？' },
  { clip: 'stretch', expression: '满足', line: '伸个大懒腰～你也活动一下肩膀吧！' },
];

export function pickTreatLine(previous: string | null, random = Math.random): string {
  const pool = TREAT_LINES.filter((line) => line !== previous);
  return pool[Math.floor(random() * pool.length)] ?? TREAT_LINES[0];
}

export function pickCuteMoment(previousLine: string | null, random = Math.random) {
  const pool = CUTE_MOMENTS.filter((item) => item.line !== previousLine);
  return pool[Math.floor(random() * pool.length)] ?? CUTE_MOMENTS[0];
}

/** Warm, restrained time-of-day greeting for ambient companionship. */
export function pickTimeGreeting(hour: number, catName = '灵犀', random = Math.random): string {
  const pick = (lines: readonly string[]) => lines[Math.floor(random() * lines.length)] ?? lines[0];
  if (hour >= 6 && hour < 11) {
    return pick([
      `早安呀～${catName}已经在桌角就位啦`,
      '早上好喵！新的一天慢慢来就好～',
      '早安～先喝口温水再开工吧',
    ]);
  }
  if (hour >= 11 && hour < 14) {
    return pick([
      '中午啦，记得好好吃饭哦～',
      '吃饱了吗？午休时我也陪你眯一会儿',
    ]);
  }
  if (hour >= 14 && hour < 18) {
    return pick([
      '午后有点困困的…记得喝口水、眨眨眼哦',
      '坐久啦，和我一起伸个懒腰吧～',
      '你忙你的，我乖乖在旁边打盹',
    ]);
  }
  if (hour >= 18 && hour < 22) {
    return pick([
      '傍晚啦，今天也辛苦了，摸摸头充个电吧～',
      '忙完的话，要不要丢个毛线球陪我玩？',
      '晚风温柔，有我在桌边陪着你呢',
    ]);
  }
  return pick([
    '夜深啦，别太累着自己，早点休息哦～',
    '这么晚还在忙呀…我安安静静陪着你',
    '困了就去睡吧，明天我还在桌角等你',
  ]);
}
