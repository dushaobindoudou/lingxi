import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { mountCat, mountPortrait, CLAUDE, type CatStage, type Toy } from './cat.ts';
import { applyLang, detectLang, line, versionLine, type Lang } from './i18n.ts';

gsap.registerPlugin(ScrollTrigger);
document.documentElement.classList.add('js');

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];

// Language first: everything below (word splitting, measurements) works on the translated text.
applyLang(detectLang());

// ---------------------------------------------------------------- smooth scroll
let lenis: Lenis | null = null;
if (!reduced) {
  lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.9 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis!.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}
for (const a of $$<HTMLAnchorElement>('a[href^="#"]')) {
  a.addEventListener('click', (e) => {
    const target = document.querySelector(a.getAttribute('href')!);
    if (!target) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(target as HTMLElement, { duration: 1.6 });
    else target.scrollIntoView();
  });
}

// Nav: glass once the page moves; slides away after a deliberate scroll down, back after a
// deliberate scroll up. Direction is accumulated over a distance rather than read per frame -
// smooth scrolling produces tiny back-and-forth steps, and reacting to each one made it flicker.
const nav = $('.nav');
let lastY = window.scrollY;
let travel = 0;
let navHidden = false;
let navScrolled = false;
const onScroll = () => {
  const y = window.scrollY;
  const dy = y - lastY;
  lastY = y;
  if (dy !== 0 && Math.sign(dy) !== Math.sign(travel)) travel = 0;
  travel += dy;
  const scrolled = y > 24;
  if (scrolled !== navScrolled) { navScrolled = scrolled; nav.classList.toggle('scrolled', scrolled); }
  const hide = y < 200 ? false : travel > 48 ? true : travel < -24 ? false : navHidden;
  if (hide !== navHidden) { navHidden = hide; nav.classList.toggle('hidden', hide); }
};
onScroll();
if (lenis) lenis.on('scroll', onScroll); else addEventListener('scroll', onScroll, { passive: true });
nav.addEventListener('focusin', () => { navHidden = false; nav.classList.remove('hidden'); });

// ---------------------------------------------------------------- the cat
let cat: CatStage | null = null;
try {
  cat = mountCat($('#cat-stage'));
} catch (error) {
  // No WebGL: the page still reads fine, it just has no cat on it.
  console.warn('[lingxi-site] cat unavailable', error);
  $('[data-i18n="hero.hint"]').textContent = line('noWebgl');
}
const big = () => innerWidth >= 900;
if (cat) {
  try { mountPortrait($('.portrait-stage')); } catch (error) { console.warn('[lingxi-site] portrait unavailable', error); }
}

// ---------------------------------------------------------------- split headlines into words
// Chinese has no spaces, so it is cut into words by Intl.Segmenter (falling back to characters).
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
function words(text: string): string[] {
  if (!/[\u3400-\u9fff]/.test(text)) return text.split(/(\s+)/).filter(Boolean);
  return segmenter ? [...segmenter.segment(text)].map((s) => s.segment) : [...text];
}
function splitHeadlines() {
for (const h of $$('.split')) {
  const walk = (node: Node): Node[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      return words(node.textContent ?? '').map((part) => {
        if (/^\s+$/.test(part)) return document.createTextNode(part);
        const w = document.createElement('span'); w.className = 'w';
        const inner = document.createElement('span'); inner.textContent = part;
        w.append(inner); return w;
      });
    }
    if (node instanceof HTMLElement) {
      const clone = node.cloneNode(false) as HTMLElement;
      for (const child of [...node.childNodes]) clone.append(...walk(child));
      const w = document.createElement('span'); w.className = 'w';
      const inner = document.createElement('span'); inner.append(clone);
      w.append(inner); return [w];
    }
    return [node];
  };
  const parts = [...h.childNodes].flatMap(walk);
  h.replaceChildren(...parts);
}
}
splitHeadlines();

// ---------------------------------------------------------------- intro
const intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
if (reduced) {
  gsap.set('.display .line > *, .reveal-up', { y: 0, opacity: 1 });
} else {
  intro
    // CSS hides the lines below their mask (no flash before this runs); take over from there.
    .fromTo('.display .line > *', { y: 0, yPercent: 105 }, { yPercent: 0, duration: 1.5, stagger: 0.12 }, 0.15)
    .to('.reveal-up', { opacity: 1, y: 0, duration: 1.2, stagger: 0.08 }, 0.55)
    .from('.hero-glyph', { opacity: 0, scale: 0.94, duration: 2.4, ease: 'power2.out' }, 0);
}

if (cat) {
  // Hero: the cat is big, a character on the page's floor, not yet a desktop accessory.
  if (big()) cat.setStageSize(0.3, 0.01);
  cat.setRoamTop(big() ? 0.74 : 0.8);
  setTimeout(() => {
    cat!.react('greeting', '开心', 3200);
    cat!.say(line('hi'), 3200);
  }, 1500);
}

// ---------------------------------------------------------------- headline reveals
if (!reduced) {
  for (const h of $$('.split')) {
    gsap.from(h.querySelectorAll('.w > span'), {
      yPercent: 110,
      duration: 1.2,
      ease: 'expo.out',
      stagger: 0.04,
      scrollTrigger: { trigger: h, start: 'top 82%' },
    });
  }
  for (const el of $$('.eyebrow, .body, .app, .apps-note, .toy, .facts div, .look, .principles li, .final .cta-row, .final .fineprint')) {
    gsap.from(el, { opacity: 0, y: 28, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 88%' } });
  }
  gsap.to('.hero-glyph', { yPercent: 28, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });
  gsap.to('.hero .display', { yPercent: -18, opacity: 0.2, ease: 'none', scrollTrigger: { trigger: '.hero', start: '20% top', end: 'bottom top', scrub: true } });
}

// Leaving the hero, the cat settles to its everyday desktop size.
if (cat) {
  ScrollTrigger.create({
    trigger: '.hero',
    start: 'bottom 70%',
    onEnter: () => { cat!.setStageSize(null, 1.1); cat!.setRoamTop(0.78); },
    onLeaveBack: () => { if (big()) cat!.setStageSize(0.3, 1.1); cat!.setRoamTop(big() ? 0.74 : 0.8); },
  });
}

// ---------------------------------------------------------------- agents: scroll runs the session
{
  const lines = $$('.terminal-body .t-line');
  const status = $$('.status li');
  const needsAt = lines.findIndex((l) => l.dataset.event === 'needs');
  const doneAt = lines.findIndex((l) => l.dataset.event === 'done');
  let shown = -1;
  let fired = { working: false, needs: false, done: false };

  const setStatus = (id: string) => status.forEach((li) => li.classList.toggle('on', li.dataset.status === id));
  const terminalPoint = () => {
    const r = $('.terminal').getBoundingClientRect();
    // Just below the terminal's lower-left corner: close enough to read as "watching it".
    return { x: Math.min(innerWidth - 80, Math.max(80, r.left + r.width * 0.18)), y: Math.min(innerHeight - 30, r.bottom + 70) };
  };

  function render(count: number) {
    if (count === shown) return;
    shown = count;
    lines.forEach((l, i) => l.classList.toggle('shown', i <= count));
    const state = count >= doneAt ? 'done' : count >= needsAt ? 'needs' : 'working';
    setStatus(state);

    if (!cat) return;
    if (state === 'working' && !fired.working) {
      fired.working = true;
      const p = terminalPoint();
      cat.walkTo(p.x, p.y, 6000, 1.2);
      setTimeout(() => cat!.react('loaf', '安然', 4000), 1800);
    }
    if (state === 'needs' && !fired.needs) {
      fired.needs = true;
      cat.react('notice-you', '警觉', 4200);
      cat.say(line('needs'), 4200, CLAUDE);
    }
    if (state === 'done' && !fired.done) {
      fired.done = true;
      cat.react('tail-greeting', '开心', 4000);
      cat.hearts(6);
      cat.say(line('done'), 3800, CLAUDE);
    }
    // Scrolling back re-arms each beat, so the demo can be replayed - and takes down a bubble
    // that belongs to a beat the reader has scrolled back out of.
    if ((count < needsAt && fired.needs) || (count < doneAt && fired.done)) cat.hush();
    if (count < needsAt) fired.needs = false;
    if (count < doneAt) fired.done = false;
    if (count < 1) fired.working = false;
  }

  if (reduced) {
    render(lines.length - 1);
  } else {
    ScrollTrigger.create({
      trigger: '.agents',
      pin: '.agents-pin',
      start: 'top top',
      end: () => `+=${Math.round(innerHeight * 2.2)}`,
      scrub: true,
      onUpdate: (self) => render(Math.floor(self.progress * (lines.length + 0.6)) - 1),
      onLeaveBack: () => render(-1),
    });
  }
}

// ---------------------------------------------------------------- day / night
// Derived from where the night sections are on screen every scroll frame, not from enter/leave
// toggles: toggles fired out of order on fast scrolls and when scrolling back, and left the
// page dark over day sections. A night section owns the screen while it covers the band
// between 55% and 70% of the viewport height.
const DAY = { '--bg': '#f3ebdf', '--fg': '#1d1712', '--fg-2': '#5e5043', '--rule': 'rgba(29,23,18,0.14)' };
const NIGHT = { '--bg': '#15110e', '--fg': '#f1e6d6', '--fg-2': 'rgba(241,230,214,0.62)', '--rule': 'rgba(241,230,214,0.16)' };
const root = document.documentElement;
const nightSections = $$('.agents, .quiet');
let isNight: boolean | null = null;
function updateTheme() {
  const h = innerHeight;
  const night = nightSections.some((el) => {
    const r = el.getBoundingClientRect();
    return r.top < h * 0.55 && r.bottom > h * 0.7;
  });
  if (night === isNight) return;
  const first = isNight === null;
  isNight = night;
  const to = night ? NIGHT : DAY;
  gsap.to(root, { ...to, duration: reduced || first ? 0 : 0.9, ease: 'power2.inOut', overwrite: true });
  $<HTMLMetaElement>('meta[name="theme-color"]').content = to['--bg'];
}
updateTheme();
if (lenis) lenis.on('scroll', updateTheme); else addEventListener('scroll', updateTheme, { passive: true });
addEventListener('resize', updateTheme);
ScrollTrigger.addEventListener('refresh', updateTheme);

// ---------------------------------------------------------------- play: real toys for the real cat
{
  const buttons = $$<HTMLButtonElement>('.toy');
  let current: Toy | null = null;
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const kind = b.dataset.toy === 'none' ? null : (b.dataset.toy as Toy);
      current = kind === current ? null : kind;
      buttons.forEach((x) => x.classList.toggle('on', x.dataset.toy === current));
      if (!cat) return;
      cat.setToy(current);
      if (current) cat.say(line(current), 2600);
      else cat.react('sit', '满足', 2000);
    });
  }
  if (cat) {
    ScrollTrigger.create({
      trigger: '.play',
      start: 'top 45%',
      once: true,
      onEnter: () => { cat!.react('curious-tilt', '好奇', 2600); cat!.say(line('play'), 2600); },
    });
  }
  // Count-up on the facts row.
  for (const dt of $$('.facts dt')) {
    const to = Number(dt.dataset.count);
    const n = { v: 0 };
    ScrollTrigger.create({
      trigger: dt,
      start: 'top 90%',
      once: true,
      onEnter: () => gsap.to(n, { v: to, duration: reduced ? 0 : 1.6, ease: 'power3.out', onUpdate: () => { dt.textContent = String(Math.round(n.v)); } }),
    });
  }
  // Toys are a page-wide thing; scrolling into the quiet section puts them away.
  ScrollTrigger.create({
    trigger: '.quiet',
    start: 'top 55%',
    onEnter: () => { current = null; buttons.forEach((x) => x.classList.remove('on')); cat?.setToy(null); },
  });
}

// ---------------------------------------------------------------- two looks
if (!reduced) {
  gsap.fromTo('.look-real .look-frame', { clipPath: 'inset(18% 18% 18% 18% round 22px)' }, {
    clipPath: 'inset(0% 0% 0% 0% round 22px)', ease: 'none',
    scrollTrigger: { trigger: '.looks-grid', start: 'top 85%', end: 'top 25%', scrub: true },
  });
  gsap.to('.look-real-stage', { scale: 1, ease: 'none', scrollTrigger: { trigger: '.looks-grid', start: 'top bottom', end: 'bottom top', scrub: true } });
}
{
  const tabs = $$<HTMLButtonElement>('[data-breed]');
  const imgs = $$<HTMLImageElement>('[data-breed-img]');
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const id = tab.dataset.breed;
      if (!id) return;
      for (const b of tabs) {
        const on = b.dataset.breed === id;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      }
      for (const img of imgs) {
        img.classList.toggle('is-active', img.dataset.breedImg === id);
      }
      if (cat) cat.react('curious-tilt', '好奇', 1800);
    });
  }
}
// Click-to-play YouTube facade on the homepage (loads zero YouTube bytes until clicked)
for (const box of $$<HTMLElement>('.yt-facade')) {
  box.addEventListener('click', () => {
    const id = box.dataset.ytId;
    if (!id || box.querySelector('iframe')) return;
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1`;
    iframe.title = 'Lingxi 2.0 Showcase';
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    box.replaceChildren(iframe);
  });
}
if (cat) {
  ScrollTrigger.create({
    trigger: '.looks',
    start: 'top 40%',
    once: true,
    onEnter: () => { cat!.react('look-at-you', '得意', 3000); cat!.say(line('looks'), 3000); },
  });
}

// ---------------------------------------------------------------- quiet: the cat goes to sleep
// Off to the right-hand floor first, so it curls up beside the copy rather than on it.
let sleepTimer = 0;
function goToSleep() {
  if (!cat) return;
  cat.walkTo(innerWidth * (big() ? 0.8 : 0.7), innerHeight * 0.88, 2600, 1.6);
  clearTimeout(sleepTimer);
  sleepTimer = window.setTimeout(() => { cat!.stay(14000); cat!.react('curled-sleep', '闭眼休息', 14000); }, 2400);
}
if (cat) {
  ScrollTrigger.create({
    trigger: '.quiet',
    start: 'top 50%',
    end: 'bottom 50%',
    onEnter: () => goToSleep(),
    onEnterBack: () => goToSleep(),
    onLeave: () => { clearTimeout(sleepTimer); cat!.stay(0); cat!.react('stretch-front', '清醒', 2000); },
    onLeaveBack: () => { clearTimeout(sleepTimer); cat!.stay(0); cat!.react('yawn', '困困', 2000); },
  });
}

// ---------------------------------------------------------------- final: 10 / 100
{
  const num = $('.counter-num');
  const n = { v: 0 };
  ScrollTrigger.create({
    trigger: '.final',
    start: 'top 60%',
    once: true,
    onEnter: () => {
      gsap.to(n, { v: 10, duration: reduced ? 0 : 2, ease: 'power3.out', onUpdate: () => { num.textContent = String(Math.round(n.v)); } });
      gsap.fromTo('.progress span', { scaleX: 0 }, { scaleX: 1, duration: reduced ? 0 : 2, ease: 'power3.out' });
      if (cat) {
        cat.walkTo(innerWidth * (big() ? 0.8 : 0.5), innerHeight * 0.9, 6000, 1.3);
        setTimeout(() => { cat!.react('paw-wave', '开心', 3000); cat!.say(line('bye'), 3200); }, 2200);
      }
    },
  });
}

// ---------------------------------------------------------------- download: straight to the .dmg
let releaseTag: string | null = null;
let releaseUrl: string | null = null;
function showVersion() {
  if (releaseTag) $('[data-version-line]').textContent = versionLine(releaseTag);
  if (releaseUrl) for (const a of $$<HTMLAnchorElement>('[data-download]')) a.href = releaseUrl;
}
fetch('https://api.github.com/repos/dushaobindoudou/lingxi/releases/latest')
  .then((r) => (r.ok ? r.json() : null))
  .then((release: { tag_name?: string; assets?: { name: string; browser_download_url: string }[] } | null) => {
    const dmg = release?.assets?.find((a) => a.name.endsWith('.dmg'));
    if (dmg) releaseUrl = dmg.browser_download_url;
    if (release?.tag_name) releaseTag = release.tag_name;
    showVersion();
  })
  .catch(() => {});

// ---------------------------------------------------------------- copy install commands
const copyButtons = $$<HTMLButtonElement>('[data-copy]');
const labelCopy = () => copyButtons.forEach((b) => { if (!b.classList.contains('done')) b.textContent = line('copy'); });
labelCopy();
for (const b of copyButtons) {
  b.addEventListener('click', async () => {
    const code = b.parentElement!.querySelector('code')!.textContent ?? '';
    try { await navigator.clipboard.writeText(code); } catch { return; }
    b.classList.add('done');
    b.textContent = line('copied');
    setTimeout(() => { b.classList.remove('done'); b.textContent = line('copy'); }, 1600);
  });
}

// ---------------------------------------------------------------- language switch
// In place, no reload: the cat keeps whatever it is doing. Headlines are re-split and shown as
// they are (their reveal has already played or will play on the new words via the same trigger).
for (const b of $$<HTMLButtonElement>('[data-lang]')) {
  b.addEventListener('click', () => {
    const next = b.dataset.lang as Lang;
    if (document.documentElement.lang.startsWith(next)) return;
    applyLang(next, true);
    splitHeadlines();
    showVersion();
    labelCopy();
    ScrollTrigger.refresh();
  });
}

// Triggers above were created section by section, not strictly top to bottom; refresh them in
// page order so everything below the agents pin accounts for its scroll distance.
ScrollTrigger.sort();
addEventListener('load', () => ScrollTrigger.refresh());
document.fonts?.ready.then(() => ScrollTrigger.refresh());
