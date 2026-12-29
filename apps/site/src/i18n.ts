// Two languages. English is the page as written in index.html (captured on load, so it is never
// duplicated here); Chinese replaces each [data-i18n] element's HTML from ZH below. Lines the
// cat says are generated at runtime, so those live here in both languages.

export type Lang = 'en' | 'zh';

/** The marquee track: the names once for readers, then again (hidden) for the seamless loop. */
function marquee(names: string[]): string {
  return names.map((n) => `<span>${n}</span>`).join('') + names.map((n) => `<span aria-hidden="true">${n}</span>`).join('');
}

const ZH: Record<string, string> = {
  'nav.agents': 'Agent 提醒',
  'nav.play': '玩耍',
  'nav.looks': '写实猫',
  'nav.privacy': '隐私',
  'nav.playground': '实录视频',
  'nav.download': '下载',

  'hero.kicker': '第 10 / 100 个应用 · macOS 桌面小猫',
  'hero.line1': '你忙你的，',
  'hero.line2': '我在这里。',
  'hero.lede': '灵犀是一只安静住在桌面上的 3D 小猫。它会散步、打盹、追毛线球；你的 AI Agent 干完活、出了错，或者等你拍板的时候，它会走过来告诉你。',
  'cta.download': '下载 macOS 版',
  'cta.playground': '观看实录视频',
  'cta.github': '在 GitHub 查看',
  'hero.fine': '个人使用免费 · macOS 12+ · 支持 Apple 芯片与 Intel',
  'hero.hint': '页面上这只猫就是真的灵犀，正在你的浏览器里运行。把鼠标凑近它，或者点它一下。',

  'agents.eyebrow': '01 — 它替你盯着 Agent',
  'agents.title': '别再盯着终端了。',
  'agents.body': '接入 Claude Code、Codex、Cursor、Antigravity 或任何 MCP 客户端。任务完成、失败，或者停下来等你授权时，灵犀会走过来，用表情、动作和头顶的小气泡告诉你。',
  'status.working': '工作中',
  'status.working.sub': '它打盹，你专心',
  'status.needs': '等你处理',
  'status.needs.sub': '它来叫你',
  'status.done': '完成',
  'status.done.sub': '它替你开心',
  'term.prompt': '给同步客户端加上指数退避重试',

  'hosts.eyebrow': '你常用的 Agent，都能接',
  'hosts.track': marquee(['Claude Code', 'Codex', 'Cursor', 'Antigravity', 'WorkBuddy', 'CodeBuddy', '豆包', 'DeepSeek Harness', '任意 MCP 客户端']),

  'app.claude': '原生插件 · hooks + skill + MCP',
  'app.codex': '原生插件 · hooks + skill + MCP',
  'app.cursor': '用户级 hooks + skill + MCP，一条脚本装好',
  'app.agy': '原生插件 · hooks + skill + 14 个 MCP 工具',
  'app.workbuddy': '插件市场安装，或在技能市场搜「灵犀桌宠」',
  'app.doubao': '技能 + 回合监听（豆包没有 hooks）',
  'app.dsh': 'npm 集成，自带安装引导和技能',
  'app.mcp.name': '任意 MCP 客户端',
  'app.mcp': '14 个工具，走 stdio，支持 MCP 的客户端都能用',
  'apps.note': '应用只需装一次，上面每种接入都会自己找到它；多数接入在没装时还能帮你装好。',

  'play.eyebrow': '02 — 它有自己的小日子',
  'play.title': '来，给它点东西追。',
  'play.body': '没任务的时候，灵犀就过自己的日子：沿着屏幕边散步、洗脸、打盹，见你的鼠标过来就让开。放个玩具下去，看看它会怎么玩。',
  'toy.yarn': '毛线球',
  'toy.yarn.sub': '真 3D 毛线球，随猫咪大小缩放，会滚会弹。',
  'toy.feather': '逗猫棒',
  'toy.feather.sub': '跟着你的鼠标走，小心它扑上来。',
  'toy.laser': '激光笔',
  'toy.laser.sub': '那个永远抓不到的小红点。',
  'toy.off': '收起来',
  'toy.off.sub': '让它回去忙自己的事。',
  'facts.actions': '个手工打磨的动作',
  'facts.coats': '种花色 · 4 种写实 3D 猫',
  'facts.voices': '种猫咪叫声',
  'facts.tools': '个给 Agent 用的 MCP 工具',

  'looks.eyebrow': '03 — 两种模样',
  'looks.title': '方块的，还是<em>毛茸茸的</em>？',
  'looks.live': '实时 3D · 点点看',
  'looks.realBadge': 'WebGPU 3D · 4 种形态 · 38 种花色',
  'breed.lingxi': '灵犀奶猫',
  'breed.c': '长毛巴厘',
  'breed.b': '圆润短毛',
  'breed.a': '修长短毛',
  'looks.voxel': '<b>方块猫</b> — 就是页面上溜达的这只。够轻，能在桌面上陪你一整天。',
  'looks.real': '<b>写实 3D 毛绒猫</b> — 4 种 WebGPU 实毛体型、38 种花色，支持 360° 转向步态、贴地蜷睡与 8 种猫叫。随时在「外观 → 风格」里切换。',
  'pg.banner.eyebrow': '实机录制展示 · YouTube 1080p',
  'pg.banner.title': '看我们的写实 3D 三花猫实机演示。',
  'pg.banner.body': '直接录制自灵犀 2.0 运行中的 WebGPU 引擎：多 AI Agent 桌面联动、360° 步态转身、舔爪洗脸、3D 毛线球扑打，以及 4 种形态 × 38 种花色巡礼。',
  'pg.banner.cta': '章节详情页 →',
  'pg.banner.yt': '去 YouTube 看 ↗',
  'pg.banner.play': '播放 1080p 实录视频 · 0:44',

  'quiet.eyebrow': '04 — 安静是设计出来的',
  'quiet.title': '好猫知道什么时候该睡觉。',
  'p1.t': '不挡你的路',
  'p1.d': '打开「输入时不打扰」，它会躲开你正在编辑的那一行。它只看光标在哪，从不看你打了什么。',
  'p2.t': '你不在，它不耗电',
  'p2.d': '隐藏猫咪、锁屏或电脑睡眠时，它停止活动，也停止渲染。',
  'p3.t': '不该留的，一样不留',
  'p3.d': '记忆、提醒和设置只存在你的 Mac 上。不记录鼠标轨迹，互动次数只在内存里，重启就清空。',
  'p4.t': '从不替你做主',
  'p4.d': '它只看任务状态，没法批准、运行或修改 Agent 做的任何事。',

  'final.eyebrow': '用 AI 做 100 个应用',
  'final.title': '让它陪着你吧。',
  'final.cta': '下载 macOS 版灵犀',
  'final.fine': '个人使用免费（PolyForm Noncommercial）· macOS 12+ · 支持 Apple 芯片与 Intel<br />暂未经过 Apple 公证：首次打开时，到「系统设置 → 隐私与安全性」点「仍要打开」。',

  'footer.made': '灵犀 Lingxi · dushaobin 用 AI 做的，一次一个应用',
  'footer.links': '<a href="https://github.com/dushaobindoudou/lingxi">GitHub</a> · <a href="https://github.com/dushaobindoudou/lingxi/issues">反馈</a> · <a href="https://github.com/dushaobindoudou/lingxi/blob/main/README.md">文档</a>',
};

const LINES = {
  en: {
    hi: 'Hi! I live on this page now.',
    pat3: 'Mrrp. I like you.',
    pat8: 'Okay, okay — I see you. Back to work?',
    needs: 'Claude Code needs you — allow npm test?',
    done: 'All done ✓ 42 tests passed.',
    play: 'Psst — put a toy down.',
    yarn: 'Yarn! Click anywhere to throw it.',
    feather: 'Wave it… I dare you.',
    laser: 'THE DOT. Where did it go?',
    looks: "That's me. The fluffy one is me too.",
    bye: 'See you on your desktop.',
    noWebgl: 'Your browser could not start WebGL, so the cat is staying home today.',
    version: (tag: string) => `${tag} · Free for personal use · macOS 12+ · Apple Silicon & Intel`,
    copy: 'Copy',
    copied: 'Copied ✓',
  },
  zh: {
    hi: '嗨！我现在住在这个页面里啦。',
    pat3: '喵～我喜欢你。',
    pat8: '好啦好啦，看到你了。回去干活？',
    needs: 'Claude Code 需要你确认：允许运行 npm test？',
    done: '搞定 ✓ 42 个测试全部通过。',
    play: '嘘——放个玩具下来。',
    yarn: '毛线球！点页面任意位置把它扔出去。',
    feather: '晃一晃……我可要扑了。',
    laser: '红点！它跑哪去了？',
    looks: '这就是我。那只毛茸茸的也是我。',
    bye: '桌面上见。',
    noWebgl: '你的浏览器没能启动 WebGL，小猫今天在家休息。',
    version: (tag: string) => `${tag} · 个人使用免费 · macOS 12+ · 支持 Apple 芯片与 Intel`,
    copy: '复制',
    copied: '已复制 ✓',
  },
} satisfies Record<Lang, Record<string, string | ((tag: string) => string)>>;

type LineKey = Exclude<keyof typeof LINES.en, 'version'>;

const META = {
  en: {
    title: 'Lingxi — a desktop cat that watches your AI agents',
    description: 'Lingxi is a quiet 3D cat that lives on your macOS desktop. Choose block or 4 WebGPU realistic fur cats, and let it tell you when Claude Code, Codex, Cursor or Antigravity is done, stuck, or needs you.',
  },
  zh: {
    title: '灵犀 — 替你盯着 AI Agent 的桌面小猫',
    description: '灵犀是一只安静住在 macOS 桌面上的 3D 小猫。支持方块猫与 4 种 WebGPU 写实毛绒猫，Claude Code、Codex、Cursor、Antigravity 干完活、出错或等你确认时，它会来告诉你。',
  },
};

const english = new Map<Element, string>();
let lang: Lang = 'en';

export function detectLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'zh' || q === 'en') return q;
  try {
    const saved = localStorage.getItem('lingxi-lang');
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* storage blocked: fall through to the browser language */ }
  return /^zh/i.test(navigator.language) ? 'zh' : 'en';
}

export const currentLang = () => lang;

export function line(key: LineKey): string {
  return LINES[lang][key];
}

export function versionLine(tag: string): string {
  return LINES[lang].version(tag);
}

/** Swap every [data-i18n] element's content to `next`. Safe to call repeatedly. */
export function applyLang(next: Lang, remember = false): void {
  for (const el of document.querySelectorAll('[data-i18n]')) {
    if (!english.has(el)) english.set(el, el.innerHTML);
    const key = (el as HTMLElement).dataset.i18n!;
    el.innerHTML = next === 'zh' && ZH[key] != null ? ZH[key] : english.get(el)!;
  }
  lang = next;
  const root = document.documentElement;
  root.lang = next === 'zh' ? 'zh-CN' : 'en';
  root.classList.remove('i18n-pending');
  document.title = META[next].title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', META[next].description);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === next));
  if (remember) {
    try { localStorage.setItem('lingxi-lang', next); } catch { /* not persisted; still switched */ }
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
}
