// Lingxi 2.0 Video Showcase (/playground)
// Streams our real 1080p WebGPU showcase video exclusively via YouTube (https://youtu.be/hS7ua3zkzM8)
// with instant chapter jumping, bilingual EN/ZH copy, and live latest macOS .dmg link.

type Lang = 'en' | 'zh';

const YOUTUBE_VIDEO_ID: string = new URLSearchParams(location.search).get('yt') ?? 'hS7ua3zkzM8';

const ZH: Record<string, string> = {
  back: '← 返回灵犀',
  crumb: 'Playground · 实录展示',
  download: '下载应用',
  eyebrow: 'LINGXI 2.0 实机录制 · WEBGPU 实时 3D 毛发引擎',
  title: '每一根毛发、步态与<em>花色</em>。',
  sub: '直接使用运行中的 WebGPU 写实长毛三花猫实录，完整呈现多 AI Agent 桌面联动、精细动作与毛线球互动，以及 4 种写实形态 × 38 种花色巡礼。',
  ch1: '长毛三花登场',
  ch2: '360° 步态转向',
  ch3: 'Agent 联动提醒',
  ch4: '伸懒腰与洗脸',
  ch5: '3D 毛线球扑打',
  ch6: '蜷睡与完成庆祝',
  ch7: '4 形态 × 38 花色',
  metaSpec: '1080p · 30fps · 实机 WebGPU 毛发录制 · 由 YouTube 免费托管播放',
  watchYt: '在 YouTube 观看 ↗',
  breedsEyebrow: '4 种写实 3D 形态 × 38 种程序化毛色',
  breedsTitle: '足够细腻，也足够丰富。',
  'b1.t': '长毛巴厘猫',
  'b1.d': '丝滑长毛、羽状大尾与澄澈蓝眼——涵盖经典三花、原生海豹重点色、纯白长毛与银渐层等。',
  'b2.t': '灵犀奶猫',
  'b2.d': '短圆幼猫比例、蓬松围脖与小白袜，招牌暖虎斑、暖橘虎斑与金渐层一样软萌。',
  'b3.t': '圆润短毛猫',
  'b3.d': '匀称圆润的英短轮廓，丝绒灰蓝、经典蓝白、奶牛燕尾服与孟加拉玫瑰斑随心切换。',
  'b4.t': '修长短毛猫',
  'b4.d': '纤细灵动的成猫体态，呈现经典狸花加白、星点玳瑁与乌亮玄猫等精致花纹。',
  st1: '种 WebGPU 3D 写实形态',
  st2: '种程序化毛色',
  st3: '个手工打磨动作',
  st4: '个 AI Agent MCP 工具',
  ctaTitle: '把灵犀请到你的桌面上吧。',
  ctaSub: '个人使用免费（macOS 12+）· 支持 Claude Code、Codex、Cursor、Antigravity 与任意 MCP 客户端。',
  ctaBtn: '下载 macOS 版',
  ctaHome: '返回官网首页',
  footer: '灵犀 Lingxi 2.0 · 替你盯着 AI Agent 的安静桌面猫',
};

const english = new Map<Element, string>();
let lang: Lang = (() => {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'zh' || q === 'en') return q;
  try {
    const s = localStorage.getItem('lingxi-lang');
    if (s === 'zh' || s === 'en') return s;
  } catch { /* ignore */ }
  return /^zh/i.test(navigator.language) ? 'zh' : 'en';
})();

function applyLang(next: Lang, remember = false) {
  lang = next;
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  document.title = next === 'zh'
    ? '灵犀 2.0 实录展示 — 写实 3D 长毛三花猫与 38 种花色'
    : 'Lingxi Showcase — Real WebGPU 3D Cat in Action';
  for (const el of document.querySelectorAll<HTMLElement>('[data-sc-i18n]')) {
    if (!english.has(el)) english.set(el, el.innerHTML);
    const key = el.dataset.scI18n!;
    el.innerHTML = next === 'zh' && ZH[key] != null ? ZH[key] : english.get(el)!;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
    b.setAttribute('aria-pressed', String(b.dataset.lang === next));
  }
  if (remember) {
    try { localStorage.setItem('lingxi-lang', next); } catch { /* ignore */ }
  }
}

const shell = document.getElementById('sc-player-shell')!;
const ytLink = document.getElementById('sc-yt-link') as HTMLAnchorElement;
const chapButtons = [...document.querySelectorAll<HTMLButtonElement>('.sc-chap')];

function loadYoutube(startSec = 0, autoplay = false) {
  const qs = new URLSearchParams({ rel: '0', modestbranding: '1' });
  if (startSec > 0) qs.set('start', String(Math.floor(startSec)));
  if (autoplay) qs.set('autoplay', '1');
  const iframe = document.createElement('iframe');
  iframe.className = 'sc-iframe';
  iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(YOUTUBE_VIDEO_ID)}?${qs.toString()}`;
  iframe.title = 'Lingxi 2.0 Showcase';
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  iframe.allowFullscreen = true;
  shell.replaceChildren(iframe);
  ytLink.href = `https://youtu.be/${encodeURIComponent(YOUTUBE_VIDEO_ID)}`;
}

for (const btn of chapButtons) {
  btn.addEventListener('click', () => {
    const sec = Number(btn.dataset.seek || '0');
    chapButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
    loadYoutube(sec, true);
  });
}

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
  b.addEventListener('click', () => applyLang(b.dataset.lang as Lang, true));
}

applyLang(lang);
if (YOUTUBE_VIDEO_ID !== 'hS7ua3zkzM8') loadYoutube(0, false);

// Direct latest .dmg link
fetch('https://api.github.com/repos/dushaobindoudou/lingxi/releases/latest')
  .then((r) => (r.ok ? r.json() : null))
  .then((release: { assets?: { name: string; browser_download_url: string }[] } | null) => {
    const dmg = release?.assets?.find((a) => a.name.endsWith('.dmg'));
    if (dmg) {
      for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-download]')) {
        a.href = dmg.browser_download_url;
      }
    }
  })
  .catch(() => {});
