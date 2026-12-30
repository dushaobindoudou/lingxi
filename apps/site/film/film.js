/* 灵犀 20 秒短片 · 确定性时间线（window.__seek(t) 渲染任意时刻，逐帧截图后交给 ffmpeg 编码） */
(() => {
  'use strict';
  const LANG = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh';
  const DUR = 20;
  const W = 1920, H = 1080;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  if (LANG === 'en') document.documentElement.classList.add('en');

  // ── math ────────────────────────────────────────────────
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInCubic = (t) => t * t * t;
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);
  const easeOutBack = (t, s = 1.3) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
  const smooth = (t, a, b) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x); };
  const fadeInOut = (t, a, b, c, d) => smooth(t, a, b) * (1 - smooth(t, c, d));
  const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const rgbToHex = (a) => '#' + a.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mixHex = (a, b, t) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => lerp(v, B[i], t))); };
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ── data ────────────────────────────────────────────────
  const COMPANIONS = [
    { id: 'lingxi', img: '/public/showcase/cat-lingxi.webp', zh: '灵犀奶猫', en: 'Lingxi kitten', enLabel: 'LINGXI KITTEN', subEn: 'Cream tabby · starter', accent: '#B46A3C', ink: '#7A4219', tintA: '#F7DCBC', tintB: '#FCF7EE', dot: '#F7DCBC' },
    { id: 'a', img: '/public/showcase/cat-a.webp', zh: '修长短毛猫', en: 'Lean shorthair', enLabel: 'LEAN SHORTHAIR', subEn: 'Orange tabby · lean', accent: '#BA712E', ink: '#7C4716', tintA: '#F8DCB0', tintB: '#FDF8EC', dot: '#F8DCB0' },
    { id: 'b', img: '/public/showcase/cat-b.webp', zh: '圆润短毛猫', en: 'Round shorthair', enLabel: 'ROUND SHORTHAIR', subEn: 'Blue-grey · round', accent: '#5E627E', ink: '#33374F', tintA: '#DCDCEB', tintB: '#F8F8FC', dot: '#DCDCEB' },
    { id: 'c', img: '/public/showcase/cat-c.webp', zh: '长毛巴厘猫', en: 'Balinese', enLabel: 'BALINESE', subEn: 'Colorpoint · long coat', accent: '#7C5644', ink: '#4E3023', tintA: '#EBD5C2', tintB: '#FBF5ED', dot: '#EBD5C2' },
    { id: 'keqing', img: '/public/showcase/keqing.webp', zh: '刻晴', en: 'Keqing', enLabel: 'KEQING', subEn: 'Yuheng of the Qixing', accent: '#6D58C9', ink: '#43318C', tintA: '#DDD2FA', tintB: '#F8F6FE', dot: '#C9B9F5' },
    { id: 'huangquan', img: '/public/showcase/huangquan.webp', zh: '黄泉', en: 'Acheron', enLabel: 'ACHERON', subEn: 'Emanator of Nihility', accent: '#7D4C9E', ink: '#4E2768', tintA: '#DCC6EE', tintB: '#FAF6FD', dot: '#CFAEE8' },
    { id: 'jinliu', img: '/public/showcase/jinliu.webp', zh: '镜流', en: 'Jingliu', enLabel: 'JINGLIU', subEn: 'Sword Champion of Luofu', accent: '#3F78A8', ink: '#2C4F70', tintA: '#C8E2F5', tintB: '#F5FBFF', dot: '#A8D0EE' },
    { id: 'yaemiko', img: '/public/showcase/yaemiko.webp', zh: '八重神子', en: 'Yae Miko', enLabel: 'YAE MIKO', subEn: 'Guuji of the Grand Narukami Shrine', accent: '#C25B7C', ink: '#8A2F4D', tintA: '#F4CFDD', tintB: '#FEF7FA', dot: '#EEB3C8' },
    { id: 'raiden', img: '/public/showcase/raiden.webp', zh: '雷电将军', en: 'Raiden Shogun', enLabel: 'RAIDEN SHOGUN', subEn: 'Narukami', accent: '#6C4EB8', ink: '#412A78', tintA: '#D7C4F4', tintB: '#F9F6FE', dot: '#BEAAEC' },
    { id: 'furina', img: '/public/showcase/furina.webp', zh: '芙宁娜', en: 'Furina', enLabel: 'FURINA', subEn: 'Star of Fontaine', accent: '#357CC2', ink: '#1D4E82', tintA: '#C4E1F8', tintB: '#F4FAFF', dot: '#9CCBF0' },
  ];

  const COPY = {
    zh: {
      s0k: 'LINGXI&nbsp; / &nbsp;MAC DESKTOP COMPANION',
      s0title: ['你的桌面，', '今天谁来陪？'],
      s0lede: '一只住在 Mac 上的 3D 伙伴。陪你工作，提醒你歇一歇，也会在你的 AI 工具需要你时喊你回来。',
      s0meta: ['macOS 12+', 'Apple 芯片与 Intel', '10 位伙伴'],
      s1k: '01&nbsp; / &nbsp;COMPANIONS',
      s1title: ['十位伙伴，', '换一位陪你。'],
      s1sub: '4 只桌面猫 · 6 位 3D 伙伴<br>衣装、毛色、动作，随时换着来。',
      s2k: '02&nbsp; / &nbsp;DESKTOP',
      s2title: ['它就住在', '你的屏幕边。'],
      feats: [
        ['✳', '陪你写代码', '完成、出错、待确认，她都会提醒你。'],
        ['◐', '提醒你歇一歇', '喝水、远眺、伸个懒腰，按你的节奏来。'],
        ['✦', '桌面小互动', '点一下、玩一局，她总有回应。'],
      ],
      shots: ['首页 · 陪伴', '健康 · 节律', '互动 · 小游戏'],
      s3k: '03&nbsp; / &nbsp;STAGE',
      s3title: ['聚光灯亮起，', '轮到她登场。'],
      s3sub: '二十余种动作、三支舞，还会随着节拍转起水环。',
      s3tags: ['dance-idol · 跳舞', '日常动作', '舞台应援'],
      s4k: 'ULTIMATE',
      s4title: ['圣泉星澜，', '为你而绽。'],
      s4sub: '四套奥义特效，水环、星光与泡泡随节拍绽放。',
      s4tags: ['✦ 圣泉星澜', '水环', '星光'],
      s5k: 'FINALE&nbsp; / &nbsp;CURTAIN CALL',
      s5title: ['演出圆满落幕，', '把灵犀带回桌面。'],
      s5sub: 'macOS 通用版，支持 Apple 芯片与 Intel，免费下载。',
      cta: '下载 macOS 版 ↓',
      meta: 'macOS 12+ · Apple 芯片与 Intel · PolyForm Noncommercial',
      posterHint: 'zh',
    },
    en: {
      s0k: 'LINGXI&nbsp; / &nbsp;MAC DESKTOP COMPANION',
      s0title: ['Your desktop.', 'Who will keep', 'you company?'],
      s0lede: 'A 3D companion that lives on your Mac — keeps you company while you work, nudges you to rest, and calls you back when your AI tools need you.',
      s0meta: ['macOS 12+', 'Apple silicon & Intel', '10 companions'],
      s1k: '01&nbsp; / &nbsp;COMPANIONS',
      s1title: ['Ten companions.', 'Pick one who', 'stays with you.'],
      s1sub: '4 desktop cats · 6 3D companions<br>Outfits, coats and actions — switch any time.',
      s2k: '02&nbsp; / &nbsp;DESKTOP',
      s2title: ['Right beside', 'your screen.'],
      feats: [
        ['✳', 'Works with your agents', 'Build done, errors, approvals — she lets you know.'],
        ['◐', 'Breaks at your pace', 'Water, eye rest, a quick stretch.'],
        ['✦', 'Little moments of play', 'One tap, one round — she always responds.'],
      ],
      shots: ['HOME · Companion', 'HEALTH · Rhythm', 'PLAY · Mini game'],
      s3k: '03&nbsp; / &nbsp;STAGE',
      s3title: ['Spotlights up.', 'Her turn to shine.'],
      s3sub: '20+ actions and three dances — watch the tide ring spin to the beat.',
      s3tags: ['dance-idol · Dance', 'Daily moves', 'Cheer'],
      s4k: 'ULTIMATE',
      s4title: ['Spring of stars,', 'blooming for you.'],
      s4sub: 'Four ultimate effects — tide rings, starlight and bubbles blooming to the beat.',
      s4tags: ['✦ Spring of stars', 'Tide ring', 'Starlight'],
      s5k: 'FINALE&nbsp; / &nbsp;CURTAIN CALL',
      s5title: ['Curtain call.', 'Take Lingxi home.'],
      s5sub: 'Universal macOS build for Apple silicon and Intel. Free to download.',
      cta: 'Download for Mac ↓',
      meta: 'macOS 12+ · Apple silicon & Intel · PolyForm Noncommercial',
      posterHint: 'en',
    },
  };
  const C = COPY[LANG];

  // ── build DOM text ──────────────────────────────────────
  const fillLines = (el, lines) => { el.innerHTML = lines.map((s) => `<span class="ln"><i>${s}</i></span>`).join(''); };
  const fillPills = (el, items, hotFirst = false) => {
    el.innerHTML = items.map((s, i) => `<span class="pill${hotFirst && i === 0 ? ' hot' : ''}">${s}</span>`).join('');
  };
  $('#s0kick').innerHTML = C.s0k;
  fillLines($('#s0title'), C.s0title);
  $('#s0lede').textContent = C.s0lede;
  fillPills($('#s0meta'), C.s0meta);
  $('#s1kick').innerHTML = C.s1k;
  fillLines($('#s1title'), C.s1title);
  $('#s1sub').innerHTML = C.s1sub;
  $('#s2kick').innerHTML = C.s2k;
  fillLines($('#s2title'), C.s2title);
  $('#s2feats').innerHTML = C.feats.map(([ic, t, d]) => `<div class="feat"><span class="ic">${ic}</span><div><b>${t}</b><span>${d}</span></div></div>`).join('');
  $('#s3kick').innerHTML = C.s3k;
  fillLines($('#s3title'), C.s3title);
  $('#s3sub').textContent = C.s3sub;
  fillPills($('#s3tags'), C.s3tags);
  $('#s4kick').innerHTML = C.s4k;
  fillLines($('#s4title'), C.s4title);
  $('#s4sub').textContent = C.s4sub;
  fillPills($('#s4tags'), C.s4tags, true);
  $('#s5kick').innerHTML = C.s5k;
  fillLines($('#s5title'), C.s5title);
  $('#s5sub').textContent = C.s5sub;
  $('#s5cta').innerHTML = `<span class="btn-main">${C.cta}</span><span class="btn-url">lingxi.vyagent.com</span>`;
  $('#s5meta').textContent = C.meta;

  // carousel cards + dots
  const carousel = $('#carousel');
  carousel.innerHTML = COMPANIONS.map((c) => `<div class="ccard"><img src="${c.img}" alt=""></div>`).join('');
  const cards = Array.from(carousel.children);
  $('#s1dots').innerHTML = COMPANIONS.map(() => '<i></i>').join('');
  const dots = $$('#s1dots i');

  // 3 desktop windows in scene 2
  const SHOTS = [
    { img: '/public/studio/home.png', label: C.shots[0], x: 1092, y: 104, w: 652, rot: -2.3, enter: 7.76, fromX: 190, fromY: 40, z: 2, ph: 0.0 },
    { img: '/public/studio/health.png', label: C.shots[1], x: 888, y: 392, w: 588, rot: 2.3, enter: 8.36, fromX: 130, fromY: 130, z: 4, ph: 1.1 },
    { img: '/public/studio/play.png', label: C.shots[2], x: 1338, y: 498, w: 540, rot: -1.4, enter: 8.98, fromX: 190, fromY: 100, z: 3, ph: 2.2 },
  ];
  $('#shots').innerHTML = SHOTS.map((s) => `<div class="win" style="width:${s.w}px;z-index:${s.z}"><span class="tagpill"><em>LINGXI</em>${s.label}</span><img src="${s.img}" alt=""></div>`).join('');
  const wins = $$('.win');

  // ── sprite helper ───────────────────────────────────────
  const SPRITES = {
    walk: { src: '/public/models/furina-walk.webp', frames: 8 },
    dance: { src: '/public/models/furina-dance.webp', frames: 12 },
    ult: { src: '/public/models/furina-ult.webp', frames: 8 },
    idle: { src: '/public/models/furina.webp', frames: 1 },
    wave: { src: '/public/models/furina-wave.webp', frames: 1 },
    cheer: { src: '/public/models/furina-cheer.webp', frames: 1 },
    bow: { src: '/public/models/furina-bow.webp', frames: 1 },
  };
  function poseSprite(el, pose, frame) {
    const s = SPRITES[pose];
    if (el.dataset.pose !== pose) {
      el.dataset.pose = pose;
      el.style.backgroundImage = `url(${s.src})`;
      if (s.frames > 1) {
        el.style.backgroundSize = `${s.frames * 400}px 520px`;
        el.style.backgroundPosition = '0px 0px';
      } else {
        el.style.backgroundSize = '100% 100%';
        el.style.backgroundPosition = '0px 0px';
      }
    }
    if (s.frames > 1) el.style.backgroundPosition = `${-frame * 400}px 0px`;
  }
  function placeSprite(el, cx, feetY, scale, bob = 0) {
    const x = cx - 200 * scale;
    const y = feetY - 520 * scale + bob;
    el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  }
  function placeShadow(el, cx, feetY, scale, opacity) {
    const w = 300 * scale * 0.95;
    const left = cx - w / 2;
    const top = feetY - 26 * scale;
    el.style.transform = `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
    el.style.opacity = Number(opacity).toFixed(3);
  }
  function revealLines(root, t, t0, dur = 0.62, stagger = 0.09, dy = 108) {
    const lines = root.querySelectorAll('.ln i');
    lines.forEach((ln, i) => {
      const p = easeOutCubic(clamp((t - (t0 + i * stagger)) / dur));
      ln.style.transform = `translate3d(0, ${((1 - p) * dy).toFixed(2)}%, 0)`;
    });
  }
  function fadeUp(el, t, t0, dur = 0.5, dy = 18, dx = 0) {
    const p = easeOutCubic(clamp((t - t0) / dur));
    el.style.opacity = p.toFixed(3);
    el.style.transform = `translate3d(${((1 - p) * dx).toFixed(2)}px, ${((1 - p) * dy).toFixed(2)}px, 0)`;
  }

  // ── element cache ───────────────────────────────────────
  const s0 = $('#s0'), s1 = $('#s1'), s2 = $('#s2'), s3 = $('#s3'), s4 = $('#s4'), s5 = $('#s5');
  const spr0 = $('#s0sprite'), spr3 = $('#s3sprite'), spr4 = $('#s4sprite'), spr5 = $('#s5sprite');
  const sh0 = $('#s0shadow'), sh3 = $('#s3shadow'), sh4 = $('#s4shadow'), sh5 = $('#s5shadow');
  const flash1 = $('#flash1'), flash2 = $('#flash2');
  const s4light = $('#s4light'), s4rays = $('#s4rays');
  const s1tint = $('#s1tint');
  const shotsEl = $('#shots');
  const brand0 = $('#s0brand'), brand5 = $('#s5brand');
  const layers = { brand0: [brand0], kick0: [$('#s0kick')], lede0: [$('#s0lede')], meta0: [$('#s0meta')] };

  // continuous carousel progress
  const CAR_START = 3.58, CAR_STEP = 0.36, CAR_N = 9;
  function carouselProgress(t) {
    const raw = (t - CAR_START) / CAR_STEP;
    if (raw <= 0) return 0;
    if (raw >= CAR_N) return CAR_N;
    const i = Math.floor(raw), f = raw - i;
    return i + easeInOutCubic(f);
  }

  // ── per-frame render ────────────────────────────────────
  function render(t) {
    t = clamp(t, 0, DUR);

    // ══ S0 hero [0 – 3.55] ══
    {
      const out = smooth(t, 3.2, 3.56);
      s0.style.opacity = (1 - out).toFixed(3);
      s0.style.transform = `translate3d(0, ${(-40 * out).toFixed(1)}px, 0) scale(${(1 + 0.03 * out).toFixed(4)})`;
      s0.style.visibility = t < 3.6 ? 'visible' : 'hidden';
      const bp = easeOutCubic(clamp(t / 0.5));
      brand0.style.opacity = bp.toFixed(3);
      brand0.style.transform = `translate3d(0, ${((1 - bp) * -14).toFixed(1)}px, 0)`;
      revealLines($('#s0title'), t, 0.26, 0.7, 0.1);
      $('#s0kick').style.opacity = easeOutCubic(clamp((t - 0.08) / 0.5)).toFixed(3);
      $('#s0kick').style.transform = `translate3d(${((1 - easeOutCubic(clamp((t - 0.08) / 0.5))) * -24).toFixed(1)}px,0,0)`;
      $('#s0lede').style.opacity = easeOutCubic(clamp((t - 0.66) / 0.55)).toFixed(3);
      $('#s0lede').style.transform = `translate3d(0, ${((1 - easeOutCubic(clamp((t - 0.66) / 0.55))) * 18).toFixed(1)}px, 0)`;
      $$('#s0meta .pill').forEach((p, i) => {
        const pr = easeOutBack(clamp((t - (0.88 + i * 0.08)) / 0.5), 1.1);
        p.style.opacity = clamp((t - (0.88 + i * 0.08)) / 0.32).toFixed(3);
        p.style.transform = `translate3d(0, ${((1 - pr) * 18).toFixed(1)}px, 0)`;
      });
      // Furina walks in from the right, stops and waves
      const arrive = 0.32, walkDur = 2.3;
      const wp = easeOutCubic(clamp((t - arrive) / walkDur));
      const cx = lerp(2210, 1352, wp);
      const feetY = 998, sc = 1.34;
      if (t >= arrive) {
        spr0.style.opacity = '1';
        if (wp < 1) {
          const fi = Math.floor(((t - arrive) * 1000) / 70) % 8;
          poseSprite(spr0, 'walk', fi);
          placeSprite(spr0, cx, feetY, sc, -Math.abs(Math.sin((t - arrive) * 10.8)) * 8);
        } else if (t < 2.72) {
          poseSprite(spr0, 'idle', 0);
          placeSprite(spr0, cx, feetY, sc, -Math.sin(t * 2.2) * 2);
        } else {
          poseSprite(spr0, 'wave', 0);
          placeSprite(spr0, cx, feetY, sc, -Math.sin(t * 2.4) * 3);
        }
        placeShadow(sh0, cx, feetY, sc * 0.96, 0.9 * smooth(t, arrive, arrive + 0.3));
      } else {
        spr0.style.opacity = '0';
      }
    }

    // ══ S1 companions [3.2 – 7.58] ══
    {
      const vis = fadeInOut(t, 3.2, 3.62, 7.3, 7.6);
      s1.style.visibility = t > 3.15 && t < 7.65 ? 'visible' : 'hidden';
      s1.style.opacity = vis.toFixed(3);
      s1.style.transform = `translate3d(${(-64 * smooth(t, 7.3, 7.6)).toFixed(1)}px, ${(28 * (1 - easeOutCubic(clamp((t - 3.2) / 0.5)))).toFixed(1)}px, 0)`;
      revealLines($('#s1title'), t, 3.42, 0.62, 0.1);
      fadeUp($('#s1kick'), t, 3.32, 0.5, 0, -20);
      fadeUp($('#s1sub'), t, 3.68, 0.55, 16);
      fadeUp($('#s1meta'), t, 3.78, 0.55, 14);
      const dp = easeOutCubic(clamp((t - 3.84) / 0.55));
      $('#s1dots').style.opacity = dp.toFixed(3);
      $('#s1dots').style.transform = `translate3d(0, ${((1 - dp) * 12).toFixed(1)}px, 0)`;

      const prog = carouselProgress(t);
      const i0 = clamp(Math.floor(prog), 0, CAR_N), i1 = clamp(i0 + 1, 0, CAR_N), f = prog - i0;
      const A = COMPANIONS[i0], B = COMPANIONS[i1];
      const accent = mixHex(A.accent, B.accent, f);
      const ink = mixHex(A.ink, B.ink, f);
      const tintA = mixHex(A.tintA, B.tintA, f);
      const tintB = mixHex(A.tintB, B.tintB, f);
      s1.style.setProperty('--s1-accent', accent);
      s1.style.setProperty('--s1-ink', ink);
      s1tint.style.background = `radial-gradient(1080px 840px at 1380px 500px, ${tintA}dd 0%, ${tintB}aa 44%, rgba(250,247,241,0) 73%)`;
      const idx = clamp(Math.round(prog), 0, CAR_N);
      const comp = COMPANIONS[idx];
      $('#s1count').textContent = `${String(idx + 1).padStart(2, '0')} / 10`;
      $('#s1name').textContent = LANG === 'zh' ? comp.zh : comp.en;
      $('#s1en').textContent = LANG === 'zh' ? comp.enLabel : comp.subEn;
      const flip = Math.sin(Math.PI * f);
      const who = $('#s1meta');
      who.style.opacity = (1 - 0.8 * flip).toFixed(3);
      who.style.transform = `translate3d(0, ${(flip * 16).toFixed(2)}px, 0)`;
      dots.forEach((d, i) => { d.className = i === idx ? 'on' : ''; d.style.background = i === idx ? accent : ''; });

      for (let i = 0; i < COMPANIONS.length; i++) {
        const p = i - prog;
        const ap = Math.abs(p);
        const el = cards[i];
        if (ap > 2.4) { el.style.opacity = '0'; el.style.visibility = 'hidden'; continue; }
        el.style.visibility = 'visible';
        el.style.opacity = (1 - smooth(ap, 1.25, 2.25)).toFixed(3);
        const x = p * 300 - Math.sign(p) * ap * ap * 8;
        const sc = 1 - Math.min(ap, 2.4) * 0.13;
        const ry = -p * 19;
        const br = 1 - Math.min(ap, 2.4) * 0.045;
        el.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
        el.style.filter = `brightness(${br.toFixed(3)})`;
        el.style.zIndex = String(300 - Math.round(ap * 30));
      }
      $('#carfloor').style.opacity = (0.85 * easeOutCubic(clamp((t - 3.3) / 0.6))).toFixed(3);
    }

    // ══ S2 desktop [7.42 – 11.0] ══
    {
      const inn = smooth(t, 7.42, 7.92), out = smooth(t, 10.8, 10.97);
      s2.style.visibility = t > 7.4 && t < 11.05 ? 'visible' : 'hidden';
      s2.style.opacity = (inn * (1 - 0.999 * out)).toFixed(3);
      s2.style.transform = `translate3d(${((1 - easeOutCubic(inn)) * 110).toFixed(1)}px, 0, 0) scale(${(1 + 0.02 * smooth(t, 10.7, 11.0)).toFixed(4)})`;
      revealLines($('#s2title'), t, 7.66, 0.62, 0.1);
      fadeUp($('#s2kick'), t, 7.56, 0.5, 0, -20);
      $$('#s2feats .feat').forEach((el, i) => {
        const t0 = 8.0 + i * 0.22;
        const p = easeOutCubic(clamp((t - t0) / 0.55));
        el.style.opacity = p.toFixed(3);
        el.style.transform = `translate3d(${((1 - p) * -38).toFixed(1)}px, ${((1 - p) * 12).toFixed(1)}px, 0)`;
      });
      SHOTS.forEach((sh, i) => {
        const el = wins[i];
        const p = easeOutCubic(clamp((t - sh.enter) / 0.58));
        const bob = Math.sin(t * 1.25 + sh.ph) * 6;
        const x = sh.x + sh.fromX * (1 - p);
        const y = sh.y + sh.fromY * (1 - p) + bob;
        const rot = sh.rot * (0.45 + 0.55 * p) + Math.sin(t * 0.85 + sh.ph) * 0.5;
        const sc = 0.94 + 0.06 * p;
        el.style.opacity = p.toFixed(3);
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      });
    }

    // ══ S3 stage [10.85 – 14.5+] ══
    {
      const reveal = easeInOutCubic(clamp((t - 10.85) / 0.62));
      const r = reveal * 165;
      s3.style.visibility = t > 10.84 ? 'visible' : 'hidden';
      s3.style.clipPath = `circle(${r.toFixed(2)}% at 1250px 630px)`;
      fadeUp($('#s3kick'), t, 11.06, 0.5, 0, -20);
      revealLines($('#s3title'), t, 11.14, 0.62, 0.1);
      fadeUp($('#s3sub'), t, 11.46, 0.55, 16);
      $$('#s3tags .pill').forEach((p, i) => {
        const pr = easeOutCubic(clamp((t - (11.6 + i * 0.08)) / 0.5));
        p.style.opacity = pr.toFixed(3);
        p.style.transform = `translate3d(0, ${((1 - pr) * 14).toFixed(1)}px, 0)`;
      });
      const b1 = $('.s3-beam.b1'), b2 = $('.s3-beam.b2');
      b1.style.transform = `rotate(${(-16 + Math.sin(t * 0.7) * 4.5).toFixed(2)}deg)`;
      b2.style.transform = `rotate(${(14 + Math.sin(t * 0.62 + 1.1) * 4.5).toFixed(2)}deg)`;
      const halo = $('.s3-halo');
      halo.style.transform = `scale(${(1 + 0.035 * Math.sin(t * 2.1)).toFixed(4)})`;
      // Furina dancing
      const enter = smooth(t, 10.98, 11.42);
      const cx = 1250 + Math.sin(t * 2.3) * 9;
      const feetY = 956, sc = 1.5;
      if (t > 10.95) {
        spr3.style.opacity = enter.toFixed(3);
        const fi = Math.max(0, Math.floor(((t - 11.0) * 1000) / 230) % 12);
        poseSprite(spr3, 'dance', fi);
        placeSprite(spr3, cx, feetY, sc, -Math.abs(Math.sin(t * 3.9)) * 6 + (1 - enter) * 26);
        placeShadow(sh3, cx, feetY, sc * 0.92, (0.9 * enter).toFixed(3));
      } else {
        spr3.style.opacity = '0';
        sh3.style.opacity = '0';
      }
    }

    // ══ S4 ultimate [14.4 – 17.6] ══
    {
      const reveal = easeInOutCubic(clamp((t - 14.42) / 0.58));
      const r = reveal * 175;
      s4.style.visibility = t > 14.4 ? 'visible' : 'hidden';
      s4light.style.clipPath = `circle(${r.toFixed(2)}% at 1250px 640px)`;
      s4rays.style.transform = `rotate(${(t * 9).toFixed(2)}deg)`;
      s4rays.style.opacity = (0.34 * (0.82 + 0.18 * Math.sin(t * 2.4))).toFixed(3);
      fadeUp($('#s4kick'), t, 14.76, 0.5, 0, -20);
      revealLines($('#s4title'), t, 14.84, 0.62, 0.1);
      fadeUp($('#s4sub'), t, 15.16, 0.55, 16);
      $$('#s4tags .pill').forEach((p, i) => {
        const pr = easeOutBack(clamp((t - (15.3 + i * 0.08)) / 0.5), 1.1);
        p.style.opacity = clamp((t - (15.3 + i * 0.08)) / 0.32).toFixed(3);
        p.style.transform = `scale(${(0.75 + 0.25 * pr).toFixed(3)})`;
      });
      // Furina ultimate sprite
      const p0 = 14.55;
      if (t > 14.44) {
        const enter = smooth(t, 14.44, 14.66);
        const ft = Math.max(0, t - p0);
        const fi = Math.min(7, Math.floor(ft / 0.238));
        poseSprite(spr4, 'ult', fi);
        const pop = 1 + 0.055 * Math.exp(-Math.max(0, ft) * 7);
        const hold = ft > 7 * 0.238 ? 1 + 0.012 * Math.sin((t - 16.3) * 5.2) : 1;
        const cx = 1250 + Math.sin(t * 1.7) * 4;
        const feetY = 956, sc = 1.5;
        spr4.style.opacity = enter.toFixed(3);
        placeSprite(spr4, cx, feetY, sc, (1 - enter) * 30);
        spr4.style.transform = `translate3d(${(cx - 200 * sc).toFixed(2)}px, ${(feetY - 520 * sc + (1 - enter) * 30).toFixed(2)}px, 0) scale(${(sc * pop * hold).toFixed(4)})`;
        const sd = $('#s4shadow');
        sd.style.opacity = (0.75 * enter).toFixed(3);
        placeShadow(sd, cx, feetY, sc * 0.92, 0.75 * enter);
      } else {
        spr4.style.opacity = '0';
      }
    }

    // ══ S5 finale [17.5 – 20] ══
    {
      const inn = smooth(t, 17.52, 17.92);
      s5.style.visibility = t > 17.5 ? 'visible' : 'hidden';
      s5.style.opacity = inn.toFixed(3);
      s5.style.transform = `translate3d(0, ${((1 - easeOutCubic(inn)) * 26).toFixed(1)}px, 0) scale(${(1.028 - 0.028 * easeOutCubic(inn) + 0.01 * smooth(t, 17.9, 20)).toFixed(4)})`;
      const b5 = easeOutCubic(clamp((t - 17.78) / 0.5));
      brand5.style.opacity = b5.toFixed(3);
      brand5.style.transform = `translate3d(0, ${((1 - b5) * -14).toFixed(1)}px, 0)`;
      fadeUp($('#s5kick'), t, 17.84, 0.5, 0, -20);
      revealLines($('#s5title'), t, 17.92, 0.64, 0.1);
      fadeUp($('#s5sub'), t, 18.2, 0.55, 16);
      const cp = easeOutBack(clamp((t - 18.34) / 0.55), 1.05);
      $('#s5cta').style.opacity = clamp((t - 18.34) / 0.36).toFixed(3);
      $('#s5cta').style.transform = `translate3d(0, ${((1 - cp) * 22).toFixed(1)}px, 0)`;
      fadeUp($('#s5meta'), t, 18.5, 0.5, 12);
      // Furina: cheer → bow
      if (t > 17.56) {
        const enter = smooth(t, 17.56, 18.0);
        const cx = lerp(455, 508, easeOutCubic(enter));
        const feetY = 1002, sc = 1.42;
        spr5.style.opacity = enter.toFixed(3);
        if (t < 18.6) {
          poseSprite(spr5, 'cheer', 0);
          placeSprite(spr5, cx, feetY, sc, -Math.abs(Math.sin(t * 5.4)) * 8);
        } else {
          poseSprite(spr5, 'bow', 0);
          placeSprite(spr5, cx, feetY, sc, -Math.sin(t * 2.0) * 1.5);
        }
        placeShadow(sh5, cx, feetY, sc * 0.95, 0.85 * enter);
      } else {
        spr5.style.opacity = '0';
      }
    }

    // ══ flashes ══
    {
      let f1 = 0;
      if (t >= 14.3 && t < 14.45) f1 = lerp(0, 0.85, easeInCubic(clamp((t - 14.3) / 0.15)));
      else if (t >= 14.45 && t < 15.0) f1 = 0.85 * (1 - easeOutCubic(clamp((t - 14.45) / 0.55)));
      flash1.style.opacity = f1.toFixed(3);
      let f2 = 0;
      if (t >= 17.44 && t < 17.56) f2 = lerp(0, 0.55, easeInCubic(clamp((t - 17.44) / 0.12)));
      else if (t >= 17.56 && t < 18.0) f2 = 0.55 * (1 - easeOutCubic(clamp((t - 17.56) / 0.44)));
      flash2.style.opacity = f2.toFixed(3);
    }

    drawFx(t);
  }

  // ── canvas particles ────────────────────────────────────
  const fx = $('#fxtop');
  const ctx = fx.getContext('2d');
  const rnd = mulberry32(20261230);
  const R = (a, b) => a + rnd() * (b - a);

  const bubbles = Array.from({ length: 30 }, () => ({ x: R(0, W), y0: R(0, 1300), r: R(7, 26), sp: R(24, 58), ph: R(0, 6.28), wob: R(10, 26) }));
  const sparkles = Array.from({ length: 52 }, () => ({ x: R(0, W), y: R(0, H), s: R(9, 22), ph: R(0, 6.28), sp: R(1.3, 2.8), warm: rnd() < 0.55 }));
  const stars = Array.from({ length: 90 }, () => ({ x: R(0, W), y: R(0, 960), r: R(1, 2.4), ph: R(0, 6.28), sp: R(0.9, 2.2) }));
  const notes = Array.from({ length: 18 }, () => ({ x: R(960, 1640), y0: R(0, 1000), sp: R(38, 74), ph: R(0, 6.28), g: ['♪', '♫', '✦', '♬'][Math.floor(rnd() * 4)], size: R(24, 46) }));
  const burstDefs = [
    { t0: 14.56, n: 46, seed: 1 },
    { t0: 15.34, n: 30, seed: 2 },
    { t0: 16.62, n: 40, seed: 3 },
  ];
  const bursts = burstDefs.map((b) => {
    const r2 = mulberry32(b.seed * 7919);
    return { t0: b.t0, parts: Array.from({ length: b.n }, () => ({ ang: r2() * Math.PI * 2, v: 0.35 + r2() * 0.95, sz: 6 + r2() * 16, ph: r2() * 6.28, kind: r2() < 0.55 ? 0 : 1 })) };
  });
  const glitter = Array.from({ length: 64 }, () => ({ x: R(0, W), y0: R(0, 1200), sp: R(26, 70), ph: R(0, 6.28), r: R(2.5, 6), blue: rnd() < 0.6 }));
  const confetti = Array.from({ length: 64 }, () => ({
    x0: R(0, W), y0: R(-160, 620), sp: R(70, 150), sway: R(24, 64), ph: R(0, 6.28), w: R(8, 18), h: R(4, 10), rot: R(1.2, 4.2),
    col: ['#357CC2', '#8FC1EC', '#F2C38B', '#F6D8B8', '#FFFFFF', '#C4E1F8', '#2F76BD'][Math.floor(rnd() * 7)],
  }));

  function star4(x, y, r, rot, pinch = 0.24) {
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = rot + k * Math.PI / 4;
      const rr = k % 2 === 0 ? r : r * pinch;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawFx(t) {
    ctx.clearRect(0, 0, W, H);
    const w0 = t < 3.6 ? 1 - smooth(t, 3.2, 3.55) : 0;
    const w1 = fadeInOut(t, 3.25, 3.65, 7.3, 7.58);
    const w2 = fadeInOut(t, 7.5, 7.95, 10.8, 10.98);
    const w3 = t > 10.9 ? smooth(t, 10.9, 11.1) : 0;
    const w4 = t > 14.45 ? smooth(t, 14.45, 14.75) : 0;
    const w5 = t > 17.55 ? smooth(t, 17.55, 17.95) : 0;
    const light = Math.max(w0, w1, w2, w5);
    const dark = w3 * (1 - smooth(t, 14.45, 14.85));
    const stage = dark;
    const spDark = dark;

    // dark stage stars
    if (dark > 0.01) {
      for (const s of stars) {
        const a = (0.25 + 0.75 * Math.abs(Math.sin(t * s.sp + s.ph))) * dark * 0.85;
        ctx.fillStyle = `rgba(214,234,255,${a.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
      }
    }

    // stage: rising music notes
    if (stage > 0.01) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const n of notes) {
        const y = ((n.y0 - (t - 10.9) * n.sp) % 980 + 980) % 980 + 40;
        const x = n.x + Math.sin(t * 0.9 + n.ph) * 30;
        const a = 0.5 * stage * (0.35 + 0.65 * smooth(y, 80, 420)) * (1 - smooth(y, 780, 940));
        ctx.font = `${n.size.toFixed(0)}px Georgia, serif`;
        ctx.fillStyle = `rgba(186,222,255,${a.toFixed(3)})`;
        ctx.fillText(n.g, x, y);
      }
      // cyan ripples under her feet
      for (let k = 0; k < 3; k++) {
        const ph = ((t * 0.85 + k * 0.333) % 1);
        const rx = 130 + ph * 190;
        const a = (1 - ph) * 0.5 * stage;
        ctx.strokeStyle = `rgba(160,214,255,${a.toFixed(3)})`;
        ctx.lineWidth = 3.2 - ph * 1.8;
        ctx.beginPath(); ctx.ellipse(1250, 950, rx, rx * 0.2, 0, 0, 6.283); ctx.stroke();
      }
    }

    // bubbles (light scenes)
    if (light > 0.01) {
      for (const b of bubbles) {
        const y = ((b.y0 - t * b.sp) % 1300 + 1300) % 1300 - 90;
        if (y < -60 || y > 1140) continue;
        const x = b.x + Math.sin(t * 0.7 + b.ph) * b.wob;
        const a = 0.55 * light;
        ctx.fillStyle = `rgba(208,232,250,${(0.13 * light).toFixed(3)})`;
        ctx.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, b.r, 0, 6.283); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${(a * 0.9).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x - b.r * 0.32, y - b.r * 0.32, b.r * 0.42, Math.PI * 0.95, Math.PI * 1.55); ctx.stroke();
      }
    }

    // sparkles (light scenes + stage)
    const spW = Math.max(light, spDark * 0.7);
    if (spW > 0.01) {
      for (const s of sparkles) {
        const tw = Math.pow(0.5 + 0.5 * Math.sin(t * s.sp + s.ph), 2);
        const a = (0.12 + 0.88 * tw) * spW * 0.9;
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(t * 0.25 + s.ph);
        if (light >= spDark * 0.7) ctx.fillStyle = `rgba(${s.warm ? '205,146,84' : '255,255,255'},${a.toFixed(3)})`;
        else ctx.fillStyle = `rgba(190,226,255,${a.toFixed(3)})`;
        star4(0, 0, s.s * (0.7 + 0.3 * tw), 0);
        ctx.fill();
        ctx.restore();
      }
    }

    // ultimate: expanding ripples + sparks + glitter
    if (w4 > 0.01) {
      // ripples aligned with the 8-frame ult (14.55 → 16.22)
      const ringStarts = [14.55, 15.25, 15.95, 16.62];
      for (const rs of ringStarts) {
        const tau = t - rs;
        if (tau < 0 || tau > 1.35) continue;
        const p = tau / 1.35;
        const rx = 90 + easeOutCubic(p) * 560;
        const a = (1 - p) * 0.7 * w4;
        ctx.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.lineWidth = 7 * (1 - p) + 1;
        ctx.beginPath(); ctx.ellipse(1250, 950, rx, rx * 0.21, 0, 0, 6.283); ctx.stroke();
        ctx.strokeStyle = `rgba(120,190,245,${(a * 0.6).toFixed(3)})`;
        ctx.lineWidth = 3.5 * (1 - p) + 0.6;
        ctx.beginPath(); ctx.ellipse(1250, 950, rx * 0.72, rx * 0.15, 0, 0, 6.283); ctx.stroke();
      }
      // central glow pulse on cast
      for (const b of bursts) {
        const tau = t - b.t0;
        if (tau < 0 || tau > 1.6) continue;
        const p = tau / 1.6;
        const ga = Math.pow(1 - p, 2) * 0.55 * w4;
        const gr = 320 + p * 380;
        const g = ctx.createRadialGradient(1250, 560, 0, 1250, 560, gr);
        g.addColorStop(0, `rgba(255,255,255,${ga.toFixed(3)})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(1250 - gr, 560 - gr, gr * 2, gr * 2);
        for (const pt of b.parts) {
          const r = 70 + pt.v * easeOutCubic(p) * 640;
          const x = 1250 + Math.cos(pt.ang) * r * 1.05;
          const y = 600 + Math.sin(pt.ang) * r * 0.78;
          const a = Math.pow(1 - p, 1.4) * 0.95 * w4;
          if (pt.kind === 0) {
            ctx.save(); ctx.translate(x, y); ctx.rotate(pt.ph + tau * 2.2);
            ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
            star4(0, 0, pt.sz * (1 - p * 0.4), 0, 0.2); ctx.fill();
            ctx.restore();
          } else {
            ctx.fillStyle = `rgba(${pt.ph > 3 ? '160,215,250' : '255,255,255'},${(a * 0.85).toFixed(3)})`;
            ctx.beginPath(); ctx.arc(x, y, pt.sz * 0.42 * (1 - p * 0.5), 0, 6.283); ctx.fill();
          }
        }
      }
      // drifting glitter
      for (const g of glitter) {
        const y = ((g.y0 + (t - 14.4) * g.sp) % 1250) - 70;
        const x = g.x + Math.sin(t * 1.1 + g.ph) * 34;
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 2.2 + g.ph));
        const a = 0.75 * w4 * tw * (1 - smooth(t, 17.1, 17.6));
        ctx.fillStyle = g.blue ? `rgba(150,208,248,${a.toFixed(3)})` : `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(x, y, g.r, 0, 6.283); ctx.fill();
      }
      // bright bubbles
      for (const b of bubbles) {
        const y = ((b.y0 - (t - 14.4) * b.sp * 1.5) % 1200 + 1200) % 1200 - 60;
        const x = b.x + Math.sin(t + b.ph) * 24;
        const a = 0.4 * w4 * (1 - smooth(t, 17.2, 17.6));
        ctx.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, b.r * 0.7, 0, 6.283); ctx.stroke();
      }
    }

    // finale confetti
    if (w5 > 0.01) {
      const age = t - 17.55;
      for (const c of confetti) {
        const y = c.y0 + age * c.sp;
        if (y < -40 || y > 1120) continue;
        const x = c.x0 + Math.sin(age * 1.4 + c.ph) * c.sway;
        let a = (0.85 * w5) * (1 - smooth(t, 19.7, 20) * 0.35);
        if (x > 920 && y > 400 && y < 1000) a *= 0.12;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(age * c.rot + c.ph);
        ctx.globalAlpha = a;
        ctx.fillStyle = c.col;
        ctx.beginPath();
        ctx.roundRect(-c.w / 2, -c.h / 2, c.w, c.h, 2.5);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ── preload assets ──────────────────────────────────────
  const IMAGES = [
    ...COMPANIONS.map((c) => c.img),
    ...SHOTS.map((s) => s.img),
    ...Object.values(SPRITES).map((s) => s.src),
    '/public/icon.png',
  ];
  const preload = IMAGES.map((src) => new Promise((res) => {
    const im = new Image();
    im.onload = () => { if (im.decode) im.decode().then(res).catch(res); else res(); };
    im.onerror = () => { console.warn('missing', src); res(); };
    im.src = src;
  }));

  window.__meta = { dur: DUR, width: W, height: H, fps: 30, lang: LANG };
  window.__seek = (t) => { render(Number(t) || 0); return true; };
  window.__ready = Promise.all(preload).then(() => document.fonts.ready).then(() => { render(0); return true; });
  render(0);
})();
