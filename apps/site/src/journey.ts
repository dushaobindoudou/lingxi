import { CHAPTER_COPY, COMPANIONS, HOSTS, companionChips } from './copy.ts';
import { Fx } from './fx.ts';
import { BubbleGame } from './game.ts';
import type { Lang } from './lang.ts';

interface Theme {
  accent: string;
  accentInk: string;
  soft: string;
  tintA: string;
  tintB: string;
  tintC: string;
  glow: string;
}

const PAPER: Theme = {
  accent: '#B5652F', accentInk: '#7A4219', soft: '#FFF1E2',
  tintA: '#F7DFC0', tintB: '#FBF7F1', tintC: '#F1E4D2', glow: '#EFC28F',
};
const STAGE: Theme = {
  accent: '#357CC2', accentInk: '#1D4E82', soft: '#E6F1FC',
  tintA: '#BFDDF8', tintB: '#F4FAFF', tintC: '#D6E9FA', glow: '#8FC1EC',
};
const FINALE: Theme = {
  accent: '#3A70C4', accentInk: '#1E4880', soft: '#E8F2FD',
  tintA: '#AECFF2', tintB: '#EFF7FF', tintC: '#C6DFF7', glow: '#82B2E8',
};

const WEIGHTS = [1.05, 2.5, 1.15, 1.1, 1.2, 1.25, 1.35];
const TOTAL = WEIGHTS.reduce((a, b) => a + b, 0);
const N = WEIGHTS.length;
const SPANS = (() => {
  let acc = 0;
  return WEIGHTS.map((w) => {
    const start = acc;
    const width = w / TOTAL;
    acc += width;
    return { start, end: acc, width };
  });
})();

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function startJourney(lang: Lang, english: boolean): void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const journey = $<HTMLElement>('journey');
  const pin = $<HTMLElement>('pin');
  const furina = $<HTMLElement>('furina');
  const sprite = $<HTMLElement>('furinaSprite');
  const fxCanvas = $<HTMLCanvasElement>('fx');
  const rail = $<HTMLElement>('rail');
  const hint = $<HTMLElement>('scrollHint');
  const showcase = $<HTMLElement>('showcase');
  const showcaseImg = $<HTMLImageElement>('showcaseImg');
  const showcaseKind = $<HTMLElement>('showcaseKind');
  const showcaseIdx = $<HTMLElement>('showcaseIdx');
  const showcaseName = $<HTMLElement>('showcaseName');
  const showcaseEn = $<HTMLElement>('showcaseEn');
  const showcaseTitle = $<HTMLElement>('showcaseTitle');
  const showcaseTag = $<HTMLElement>('showcaseTag');
  const showcaseChips = $<HTMLElement>('showcaseChips');
  const modelDots = $<HTMLElement>('modelDots');
  const deskCard = $<HTMLElement>('deskCard');
  const cheerBtn = $<HTMLButtonElement>('cheerBtn');
  const cheerCount = $<HTMLElement>('cheerCount');
  const skyLayers = Array.from(document.querySelectorAll<HTMLElement>('.sky-a, .sky-b'));
  const chapters = Array.from(document.querySelectorAll<HTMLElement>('.chapter'));
  const reducedMedia = matchMedia('(prefers-reduced-motion: reduce)');

  const fx = new Fx(fxCanvas);
  fx.enabled = !reducedMedia.matches;

  // ── hosts ──────────────────────────────────────────────
  const hosts = document.querySelector<HTMLElement>('.hosts');
  if (hosts) {
    for (const h of HOSTS) {
      const span = document.createElement('span');
      const img = new Image(22, 22);
      img.src = `/marks/${h.key}${h.key === 'doubao' ? '.png' : '.svg'}`;
      img.alt = '';
      span.append(img, document.createTextNode(h.name));
      hosts.append(span);
    }
  }

  // ── rail ───────────────────────────────────────────────
  const railButtons: HTMLButtonElement[] = CHAPTER_COPY.map((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.label = c.label[english ? 1 : 0];
    b.setAttribute('aria-label', `${i}. ${c.label[english ? 1 : 0]}`);
    b.addEventListener('click', () => goToChapter(i));
    rail.append(b);
    return b;
  });

  // ── model dots ─────────────────────────────────────────
  const dots: HTMLButtonElement[] = COMPANIONS.map((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-label', c.name[english ? 1 : 0]);
    b.dataset.kind = c.kind;
    b.innerHTML = `<i>${String(i + 1).padStart(2, '0')}</i><span>${c.name[english ? 1 : 0]}</span>`;
    b.addEventListener('click', () => goModel(i));
    modelDots.append(b);
    return b;
  });

  // preload every model portrait once, after first paint
  const warm = () => COMPANIONS.forEach((c) => { const im = new Image(); im.src = c.img; });
  if ('requestIdleCallback' in window) (window as unknown as { requestIdleCallback: (f: () => void) => void }).requestIdleCallback(warm);
  else setTimeout(warm, 900);

  // ── state ──────────────────────────────────────────────
  let pinW = 1;
  let pinH = 1;
  let furinaW = 1;
  let cur = -1;
  let curModel = -1;
  let curTheme = '';
  let skyFlip = false;
  let shownX = 112;
  let dir = -1;
  let basePose = 'idle';
  let effectivePose = '';
  let poseStart = 0;
  const POSE_FRAMES: Record<string, number> = { walk: 8, dance: 12, ult: 8 };
  let visible = true;
  let raf = 0;
  let lastT = 0;
  let lastNote = 0;
  let lastAmb = 0;
  let heroFx = false;
  let finalTimeouts: number[] = [];
  let timers: number[] = [];
  let cheerTotal = 0;

  const reduced = () => reducedMedia.matches;

  // ── themes ─────────────────────────────────────────────
  function setTheme(key: string, t: Theme): void {
    if (key === curTheme) return;
    curTheme = key;
    pin.style.setProperty('--accent', t.accent);
    pin.style.setProperty('--accent-ink', t.accentInk);
    pin.style.setProperty('--accent-soft', t.soft);
    pin.style.setProperty('--tint-a', t.tintA);
    pin.style.setProperty('--tint-b', t.tintB);
    pin.style.setProperty('--tint-c', t.tintC);
    pin.style.setProperty('--glow', t.glow);
    const grad = `radial-gradient(95% 75% at 76% 30%, ${t.tintA} 0%, transparent 62%), linear-gradient(180deg, ${t.tintB} 0%, #FBF8F2 56%, ${t.tintC} 100%)`;
    skyFlip = !skyFlip;
    const next = skyLayers[skyFlip ? 1 : 0];
    const prev = skyLayers[skyFlip ? 0 : 1];
    next.style.background = grad;
    next.classList.add('is-on');
    prev.classList.remove('is-on');
  }

  // ── model showcase ─────────────────────────────────────
  function setModel(i: number, force = false): void {
    if (!force && i === curModel) return;
    curModel = i;
    const c = COMPANIONS[i];
    const n = english ? 1 : 0;
    showcaseImg.src = c.img;
    showcaseImg.alt = c.name[n];
    showcaseKind.textContent = c.kind === 'cat'
      ? (english ? 'DESKTOP CAT' : '桌面猫咪')
      : (english ? '3D COMPANION' : '真人伙伴');
    showcaseIdx.textContent = String(i + 1).padStart(2, '0');
    showcaseName.textContent = c.name[n];
    showcaseEn.textContent = english ? c.name[0] : c.en;
    showcaseTitle.textContent = c.title[n];
    showcaseTag.textContent = c.tag[n];
    showcaseChips.innerHTML = companionChips(c, lang).map((t) => `<span>${t}</span>`).join('');
    dots.forEach((d, j) => d.setAttribute('aria-selected', String(j === i)));
    showcase.classList.toggle('is-cat', c.kind === 'cat');
    showcase.dataset.kind = c.kind;
    setTheme(`model:${c.id}`, c);
    if (cur === 1) {
      showcase.classList.remove('swap');
      void showcase.offsetWidth;
      showcase.classList.add('swap');
      if (!reduced()) {
        const f = furinaPoint(0.36);
        fx.sparks(f.x, f.y, 9, ['#ffffff', c.glow, '#ffe6b8']);
        fx.bubbles(f.x, f.y, 3, 0.7);
      }
    }
  }

  // ── pose / timers ──────────────────────────────────────
  function setBasePose(p: string): void {
    basePose = p;
  }
  function applyPose(pose: string): void {
    if (pose === effectivePose) return;
    effectivePose = pose;
    poseStart = performance.now();
    sprite.dataset.pose = pose;
    const n = POSE_FRAMES[pose] || 1;
    sprite.style.backgroundSize = n > 1 ? `${n * furinaW}px 100%` : '100% 100%';
    sprite.style.backgroundPositionX = '0px';
  }
  function after(ms: number, fn: () => void): void {
    const id = window.setTimeout(fn, ms);
    timers.push(id);
  }
  function clearTimers(): void {
    timers.forEach(clearTimeout);
    timers = [];
    finalTimeouts.forEach(clearTimeout);
    finalTimeouts = [];
  }

  // ── fx helpers (page → pin coordinates) ────────────────
  function pinPoint(x: number, y: number): { x: number; y: number } {
    const pr = pin.getBoundingClientRect();
    return { x: x - pr.left, y: y - pr.top };
  }
  function furinaPoint(relY: number): { x: number; y: number } {
    const r = furina.getBoundingClientRect();
    const p = pinPoint(r.left + r.width / 2, r.top + r.height * relY);
    return p;
  }
  function furinaFeet(): { x: number; y: number } {
    const f = furinaPoint(0.955);
    return f;
  }

  function enterChapter(index: number, local: number): void {
    cur = index;
    clearTimers();
    chapters.forEach((el, i) => el.classList.toggle('is-on', i === index));
    pin.dataset.ch = String(index);
    railButtons.forEach((b, i) => b.setAttribute('aria-current', i === index ? 'step' : 'false'));
    hint.classList.toggle('is-hidden', index > 0);

    if (index === 0) {
      setTheme('paper', PAPER);
      setBasePose('idle');
      after(520, () => setBasePose('wave'));
      after(2500, () => setBasePose('idle'));
      if (!heroFx) {
        heroFx = true;
        after(1050, () => {
          if (reduced()) return;
          const f = furinaPoint(0.5);
          fx.bubbles(f.x, f.y, 12, 1.25);
          fx.sparks(f.x, f.y, 12, ['#ffd9a6', '#ffeed6', '#ffffff', '#9ed0ff']);
          const feet = furinaFeet();
          fx.ripple(feet.x, feet.y, 2);
        });
      }
    } else if (index === 1) {
      setBasePose('idle');
      const mi = clamp(Math.floor(local * COMPANIONS.length), 0, COMPANIONS.length - 1);
      setModel(mi, true);
    } else if (index === 2) {
      setTheme('paper', PAPER);
      setBasePose('idle');
      after(420, () => setBasePose('wave'));
      after(2400, () => setBasePose('idle'));
      deskCard.classList.remove('play');
      void deskCard.offsetWidth;
      deskCard.classList.add('play');
      after(320, () => {
        if (reduced()) return;
        const r = deskCard.getBoundingClientRect();
        const p = pinPoint(r.left + r.width * 0.72, r.top + r.height * 0.34);
        fx.sparks(p.x, p.y, 14, ['#9ff2c7', '#ffdc96', '#ffafa9', '#cfe6ff']);
        fx.bubbles(p.x, p.y, 4, 0.8);
      });
    } else if (index === 3) {
      setTheme('paper', PAPER);
      setBasePose('idle');
      after(220, () => {
        if (reduced()) return;
        const f = furinaFeet();
        fx.ripple(f.x, f.y, 3);
        fx.bubbles(f.x, f.y - 30, 8, 1.2);
      });
    } else if (index === 4) {
      setTheme('paper', PAPER);
      setBasePose('idle');
      game.mount();
      if (game.won) after(700, () => game.reset());
    } else if (index === 5) {
      setTheme('stage', STAGE);
      setBasePose('dance');
      lastNote = 0;
      after(180, () => {
        if (reduced()) return;
        const f = furinaPoint(0.55);
        fx.bubbles(f.x, f.y, 12, 1.7);
        const feet = furinaFeet();
        fx.ripple(feet.x, feet.y, 3);
      });
    } else if (index === 6) {
      setTheme('finale', FINALE);
      setBasePose('ult');
      lastAmb = 0;
      after(60, () => {
        if (reduced()) return;
        const f = furinaPoint(0.52);
        fx.confettiRain(46);
        fx.bubbles(f.x, f.y, 16, 2);
        const feet = furinaFeet();
        fx.ripple(feet.x, feet.y, 3);
      });
      after(1950, () => {
        setBasePose('cheer');
        if (!reduced()) {
          const f = furinaPoint(0.45);
          fx.confetti(f.x, f.y - 20, 36, 1.18);
          fx.hearts(f.x, f.y, 12);
        }
      });
      after(3650, () => {
        setBasePose('bow');
        if (!reduced()) {
          const f = furinaPoint(0.5);
          fx.sparks(f.x, f.y, 16, ['#9ed0ff', '#ffe0ef', '#ffffff', '#ffe4a8']);
        }
      });
    }
  }

  // ── game ───────────────────────────────────────────────
  const game = new BubbleGame({
    onPop: (x, y) => {
      const p = pinPoint(x, y);
      fx.bubbles(p.x, p.y, 6, 0.75);
      fx.sparks(p.x, p.y, 6, ['#b7e3ff', '#ffffff', '#8fcbf5']);
    },
    onWin: () => {
      setBasePose('cheer');
      after(2800, () => { if (cur === 4) setBasePose('idle'); });
      const f = furinaPoint(0.45);
      fx.confettiRain(40);
      fx.confetti(f.x, f.y, 30, 1.1);
      fx.hearts(f.x, f.y, 12);
      fx.bubbles(f.x, f.y, 10, 1.5);
    },
  });

  // ── cheer ──────────────────────────────────────────────
  cheerBtn?.addEventListener('click', () => {
    cheerTotal += 1;
    if (cheerCount) cheerCount.textContent = String(cheerTotal);
    if (reduced()) return;
    const f = furinaPoint(0.42);
    fx.hearts(f.x + (Math.random() - 0.5) * 60, f.y, 8);
    fx.notes(f.x, f.y, 4);
    fx.sparks(f.x, f.y, 10, ['#8fcbf5', '#ffffff', '#ffd3e6', '#ffe2a6'], 0.9);
    fx.confetti(f.x, f.y + 40, 14, 0.85);
    cheerBtn.animate([{ transform: 'scale(1)' }, { transform: 'scale(.94)' }, { transform: 'scale(1)' }], { duration: 240 });
  });

  // ── navigation ─────────────────────────────────────────
  function scrollRange(): number {
    return Math.max(1, journey.offsetHeight - pin.offsetHeight);
  }
  function scrollToProgress(p: number): void {
    const top = journey.offsetTop + clamp(p, 0, 1) * scrollRange() + 1;
    window.scrollTo({ top, behavior: reduced() ? 'auto' : 'smooth' });
  }
  function goToChapter(i: number): void {
    const s = SPANS[clamp(i, 0, N - 1)];
    scrollToProgress(s.start + s.width * (i === 1 ? 0.012 : 0.06));
  }
  function goModel(i: number): void {
    const s = SPANS[1];
    scrollToProgress(s.start + ((clamp(i, 0, COMPANIONS.length - 1) + 0.5) / COMPANIONS.length) * s.width);
  }
  document.querySelectorAll<HTMLElement>('[data-goto]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      goToChapter(Number(el.dataset.goto));
    });
  });

  // ── geometry ───────────────────────────────────────────
  function measure(): void {
    pinW = pin.clientWidth;
    pinH = pin.clientHeight;
    furinaW = furina.clientWidth || 1;
    const pn = POSE_FRAMES[effectivePose] || 1;
    if (pn > 1) sprite.style.backgroundSize = `${pn * furinaW}px 100%`;
    fx.resize();
  }
  new ResizeObserver(measure).observe(pin);
  window.addEventListener('resize', measure);
  measure();

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    pin.style.setProperty('--mx', ((e.clientX / Math.max(1, innerWidth)) - 0.5).toFixed(3));
    pin.style.setProperty('--my', ((e.clientY / Math.max(1, innerHeight)) - 0.5).toFixed(3));
  }, { passive: true });

  // ── main loop ──────────────────────────────────────────
  function chapterX(index: number, local: number): number {
    const mobile = pinW < 780;
    switch (index) {
      case 0: return mobile ? 64 : 70;
      case 1: return mobile ? 17 + 66 * local : 13 + 74 * local;
      case 2: return mobile ? 26 : 23;
      case 3: return mobile ? 75 : 78;
      case 4: return mobile ? 76 : 79;
      case 5: return 54;
      default: return 50;
    }
  }

  function frame(now: number): void {
    if (!visible) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    const dt = lastT ? Math.min(0.05, Math.max(0.001, (now - lastT) / 1000)) : 0.016;
    lastT = now;

    const rect = journey.getBoundingClientRect();
    const range = Math.max(1, journey.offsetHeight - pin.offsetHeight);
    const p = clamp(-rect.top / range, 0, 1);

    let index = N - 1;
    let local = 1;
    for (let i = 0; i < N; i++) {
      if (p <= SPANS[i].end + 1e-7 || i === N - 1) {
        index = i;
        local = clamp((p - SPANS[i].start) / SPANS[i].width, 0, 1);
        break;
      }
    }
    if (index !== cur) enterChapter(index, local);

    pin.style.setProperty('--p', p.toFixed(4));
    pin.style.setProperty('--cp', local.toFixed(3));
    pin.style.setProperty('--shift', ((p - 0.35) * 60).toFixed(1));

    // models chapter: scroll switches the shown companion
    if (index === 1) {
      const mi = clamp(Math.floor(local * COMPANIONS.length), 0, COMPANIONS.length - 1);
      if (mi !== curModel) setModel(mi);
    }

    // target position along the promenade
    const targetX = chapterX(index, local);
    const dx = targetX - shownX;
    if (reduced()) shownX = targetX;
    else shownX += dx * (1 - Math.exp(-dt * (index === 1 ? 14 : 6)));
    if (dx > 0.05) dir = 1;
    else if (dx < -0.05) dir = -1;

    // pose resolution
    let pose = basePose;
    if (index === 1) pose = (local > 0.008 && local < 0.988) ? 'walk' : 'idle';
    else if (index === 5) pose = 'dance';
    else if (index === 6) pose = basePose;
    else if (Math.abs(dx) > 1.6) pose = 'walk';
    if (reduced() && pose === 'walk') pose = 'idle';
    applyPose(pose);

    // sprite frame stepping (works without CSS variable support in keyframes)
    const fn = POSE_FRAMES[pose] || 0;
    if (fn > 0) {
      let fi = 0;
      if (!reduced()) {
        const pt = Math.max(0, now - poseStart);
        if (pose === 'walk') fi = Math.floor(pt / 70) % fn;
        else if (pose === 'dance') fi = Math.floor(pt / 230) % fn;
        else if (pose === 'ult') fi = Math.min(fn - 1, Math.floor(pt / 238));
      }
      sprite.style.backgroundPositionX = `${-fi * furinaW}px`;
    }

    // position + bob
    const xPx = (shownX / 100) * pinW - furinaW / 2;
    let bob = Math.sin(now * 0.0019) * 1.7;
    if (pose === 'walk') bob = Math.abs(Math.sin(now * 0.0105)) * 5;
    else if (pose === 'dance') bob = Math.sin(now * 0.0075) * 3.5;
    furina.style.transform = `translate3d(${xPx.toFixed(1)}px, ${(-bob).toFixed(1)}px, 0)`;
    furina.style.setProperty('--dir', String(dir));

    // ambient particles
    if (!reduced()) {
      if (now - lastAmb > 780 && fx.size.w > 0) {
        lastAmb = now;
        const w = fx.size.w;
        const spread = index === 6 ? 1.6 : index === 5 ? 1.3 : 1;
        const n = index === 6 || index === 5 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          fx.ambientBubble((0.08 + Math.random() * 0.84) * w, fx.size.h * (0.78 + Math.random() * 0.1));
        }
        void spread;
      }
      if (index === 5 && now - lastNote > 640) {
        lastNote = now;
        const f = furinaPoint(0.3);
        fx.notes(f.x + (Math.random() - 0.5) * 140, f.y, 1);
        if (Math.random() < 0.45) {
          const ff = furinaFeet();
          fx.bubbles(ff.x, ff.y - 20, 2, 1.3);
        }
      }
    }

    fx.step(Math.min(0.05, dt), now);
  }

  function start(): void {
    if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); }
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
  }).observe(pin);
  reducedMedia.addEventListener('change', () => {
    fx.enabled = !reducedMedia.matches;
    measure();
    start();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) start();
  });

  // start on hero
  enterChapter(0, 0);
  start();
}
