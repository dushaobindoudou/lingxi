// Full-viewport cinematic layer for humanoid ultimates.
//
// The desktop companion window is a transparent overlay covering the whole monitor, and the
// management preview lives inside a normal browser window. Both can therefore host a fixed
// 2D canvas that paints screen-space grammar: cinematic vignette + letterbox bars, converging
// speed lines, a white-out impact frame, screen-spanning sword arcs / lightning, calligraphic
// title card, and element-specific weather across the entire viewport. The canvas is purely
// additive over the existing WebGL ultimate rig and never captures pointer input.
import type { HumanUltimateId } from './human-ultimate-fx.ts';

type Rgb = [number, number, number];

interface ScreenCfg {
  title: string;
  subtitle: string;
  duration: number;
  burst: number;
  dark: Rgb;
  a: Rgb;
  b: Rgb;
  c: Rgb;
  gold: Rgb;
  aHex: string;
  bHex: string;
  cHex: string;
  goldHex: string;
}

function hexRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const CFG: Record<HumanUltimateId, ScreenCfg> = {
  'ult-electro': {
    title: '雷楔星斩', subtitle: '奥义 · 雷刃断空', duration: 3.6, burst: 0.24,
    dark: [9, 2, 26], a: hexRgb('#7c3cff'), b: hexRgb('#f7ecff'), c: hexRgb('#3ed8ff'), gold: hexRgb('#ffd76a'),
    aHex: '#7c3cff', bHex: '#f7ecff', cHex: '#3ed8ff', goldHex: '#ffd76a',
  },
  'ult-eclipse': {
    title: '虚无红月', subtitle: '奥义 · 绯月居合', duration: 4.0, burst: 0.40,
    dark: [18, 1, 10], a: hexRgb('#ff234c'), b: hexRgb('#ffe6ea'), c: hexRgb('#ff8a36'), gold: hexRgb('#ffd36a'),
    aHex: '#ff234c', bHex: '#ffe6ea', cHex: '#ff8a36', goldHex: '#ffd36a',
  },
  'ult-hydro': {
    title: '圣泉星澜', subtitle: '奥义 · 潮汐礼赞', duration: 3.8, burst: 0.22,
    dark: [2, 16, 32], a: hexRgb('#1aa6ff'), b: hexRgb('#e9fdff'), c: hexRgb('#7de9ff'), gold: hexRgb('#ffe378'),
    aHex: '#1aa6ff', bHex: '#e9fdff', cHex: '#7de9ff', goldHex: '#ffe378',
  },
  'ult-sakura': {
    title: '狐火结界', subtitle: '奥义 · 千樱狐舞', duration: 3.8, burst: 0.24,
    dark: [28, 4, 20], a: hexRgb('#ff4fa3'), b: hexRgb('#fff0f8'), c: hexRgb('#ffd36e'), gold: hexRgb('#ffe27a'),
    aHex: '#ff4fa3', bHex: '#fff0f8', cHex: '#ffd36e', goldHex: '#ffe27a',
  },
};

const WHITE: Rgb = [255, 255, 255];
const TAU = Math.PI * 2;

function rgba(c: Rgb, a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function ss(x: number, a: number, b: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function easeOutCubic(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 3);
}
function mod(v: number, m: number): number {
  return ((v % m) + m) % m;
}
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

interface Petal {
  nx: number; ny: number; vx: number; vy: number;
  sway: number; phase: number; rot: number; spin: number;
  size: number; colorIdx: number; alpha: number;
}
interface Bubble {
  nx: number; ny: number; vy: number; wobble: number; phase: number; size: number; alpha: number;
}
interface Star {
  nx: number; ny: number; size: number; phase: number; speed: number;
  rot: number; drift: number; colorIdx: number; alpha: number;
}
interface Orb {
  nx: number; ny: number; vx: number; vy: number; size: number;
  phase: number; colorA: Rgb; colorB: Rgb; alpha: number;
}
interface Streak {
  nx: number; ny: number; vx: number; vy: number; len: number;
  width: number; phase: number; color: Rgb; alpha: number;
}

interface ModeData {
  seed: number;
  petals: Petal[];
  petalColors: Rgb[];
  bubbles: Bubble[];
  stars: Star[];
  starColors: Rgb[];
  orbs: Orb[];
  streaks: Streak[];
}

function createData(id: HumanUltimateId, cfg: ScreenCfg): ModeData {
  const seed = ((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  const rnd = mulberry32(seed);
  const data: ModeData = {
    seed,
    petals: [],
    petalColors: [],
    bubbles: [],
    stars: [],
    starColors: [],
    orbs: [],
    streaks: [],
  };
  const { a, b, c, gold } = cfg;

  if (id === 'ult-sakura' || id === 'ult-eclipse') {
    data.petalColors = id === 'ult-sakura'
      ? [hexRgb('#ff8cc6'), hexRgb('#ffd0e8'), hexRgb('#fff3fb'), hexRgb('#ffd36e')]
      : [hexRgb('#ff234c'), hexRgb('#a80f2d'), hexRgb('#ff8a36'), hexRgb('#ffd0d6')];
    const count = id === 'ult-sakura' ? 150 : 110;
    for (let i = 0; i < count; i++) {
      data.petals.push({
        nx: rnd(), ny: rnd(),
        vx: (rnd() - 0.35) * 0.10,
        vy: id === 'ult-sakura' ? 0.055 + rnd() * 0.14 : 0.04 + rnd() * 0.10,
        sway: 0.8 + rnd() * 2.2, phase: rnd() * TAU,
        rot: rnd() * TAU, spin: (rnd() - 0.5) * 3.4,
        size: id === 'ult-sakura' ? 0.010 + rnd() * 0.017 : 0.008 + rnd() * 0.013,
        colorIdx: Math.floor(rnd() * 4), alpha: 0.55 + rnd() * 0.4,
      });
    }
  }

  if (id === 'ult-hydro') {
    for (let i = 0; i < 82; i++) {
      data.bubbles.push({
        nx: rnd(), ny: rnd(), vy: 0.07 + rnd() * 0.14,
        wobble: 0.8 + rnd() * 2.2, phase: rnd() * TAU,
        size: 0.005 + Math.pow(rnd(), 1.7) * 0.030, alpha: 0.55 + rnd() * 0.4,
      });
    }
  }

  const starCount = id === 'ult-electro' ? 110 : id === 'ult-hydro' ? 78 : id === 'ult-sakura' ? 62 : 48;
  data.starColors = id === 'ult-electro' ? [b, c, gold, [255, 255, 255]]
    : id === 'ult-hydro' ? [b, c, gold, [255, 255, 255]]
    : id === 'ult-sakura' ? [[255, 255, 255], gold, [255, 170, 214]]
    : [gold, [255, 220, 200], [255, 255, 255], a];
  for (let i = 0; i < starCount; i++) {
    data.stars.push({
      nx: rnd(), ny: rnd(), size: 0.0035 + rnd() * 0.0085,
      phase: rnd() * TAU, speed: 2.0 + rnd() * 5.0,
      rot: rnd() * TAU, drift: (rnd() - 0.5) * 0.035,
      colorIdx: Math.floor(rnd() * 4), alpha: 0.55 + rnd() * 0.45,
    });
  }

  const orbCount = id === 'ult-sakura' ? 16 : id === 'ult-hydro' ? 16 : id === 'ult-electro' ? 14 : 12;
  const orbPalette: [Rgb, Rgb][] = id === 'ult-sakura'
    ? [[a, gold], [[255, 210, 230], [255, 255, 255]], [gold, a], [a, [255, 200, 230]]]
    : id === 'ult-hydro'
      ? [[c, b], [a, [190, 245, 255]], [b, gold], [a, c]]
      : id === 'ult-electro'
        ? [[a, b], [c, [240, 250, 255]], [a, gold], [[160, 110, 255], c]]
        : [[a, gold], [[255, 120, 70], [255, 220, 190]], [[180, 20, 40], a], [gold, b]];
  for (let i = 0; i < orbCount; i++) {
    const pair = orbPalette[i % orbPalette.length];
    data.orbs.push({
      nx: rnd(), ny: rnd(),
      vx: (rnd() - 0.5) * 0.045,
      vy: id === 'ult-sakura' ? -0.03 - rnd() * 0.04 : id === 'ult-hydro' ? -0.03 - rnd() * 0.045 : -0.015 - rnd() * 0.03,
      size: id === 'ult-sakura' ? 0.06 + rnd() * 0.07 : 0.045 + rnd() * 0.065,
      phase: rnd() * TAU, colorA: pair[0], colorB: pair[1], alpha: 0.45 + rnd() * 0.35,
    });
  }

  const streakCount = id === 'ult-electro' ? 0 : id === 'ult-hydro' ? 80 : id === 'ult-sakura' ? 36 : 72;
  for (let i = 0; i < streakCount; i++) {
    const hydro = id === 'ult-hydro';
    const eclipse = id === 'ult-eclipse';
    data.streaks.push({
      nx: rnd(), ny: rnd(),
      vx: hydro ? 0.03 + rnd() * 0.10 : eclipse ? (rnd() - 0.5) * 0.05 : 0.10 + rnd() * 0.16,
      vy: hydro ? -(0.14 + rnd() * 0.25) : eclipse ? -(0.07 + rnd() * 0.13) : 0.05 + rnd() * 0.12,
      len: hydro ? 0.018 + rnd() * 0.032 : 0.012 + rnd() * 0.024,
      width: 0.0012 + rnd() * 0.0018,
      phase: rnd() * TAU,
      color: hydro ? (rnd() < 0.5 ? b : c) : eclipse ? (rnd() < 0.55 ? gold : a) : (rnd() < 0.5 ? gold : a),
      alpha: 0.35 + rnd() * 0.45,
    });
  }
  return data;
}

/* ── Primitive painters ────────────────────────────────────────────── */

function fillRadial(ctx: CanvasRenderingContext2D, W: number, H: number, x: number, y: number, r: number, stops: [number, string][], additive = true): void {
  ctx.save();
  if (additive) ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
  for (const [p, col] of stops) g.addColorStop(p, col);
  ctx.fillStyle = g;
  ctx.fillRect(-40, -40, W + 80, H + 80);
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number, cx: number, cy: number, maxR: number, cfg: ScreenCfg, strength: number): void {
  if (strength <= 0.005) return;
  const g = ctx.createRadialGradient(cx, cy, maxR * 0.20, cx, cy, maxR * 0.94);
  const d = cfg.dark;
  g.addColorStop(0, rgba(d, 0));
  g.addColorStop(0.48, rgba(d, strength * 0.34));
  g.addColorStop(0.78, rgba(d, strength * 0.68));
  g.addColorStop(1, rgba(d, strength));
  ctx.fillStyle = g;
  ctx.fillRect(-2, -2, W + 4, H + 4);
}

function drawLetterbox(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, cfg: ScreenCfg): void {
  const h = H * 0.048 * ss(u, 0, 0.085) * (1 - ss(u, 0.86, 0.985));
  if (h < 0.5) return;
  ctx.save();
  ctx.fillStyle = 'rgba(4,3,9,0.94)';
  ctx.fillRect(0, 0, W, h);
  ctx.fillRect(0, H - h, W, h);
  ctx.globalCompositeOperation = 'lighter';
  const a = clamp01(h / (H * 0.03));
  ctx.fillStyle = rgba(cfg.a, 0.5 * a);
  ctx.fillRect(0, h - 1, W, 1);
  ctx.fillRect(0, H - h, W, 1);
  ctx.restore();
}

function wedge(ctx: CanvasRenderingContext2D, cx: number, cy: number, ang: number, inner: number, outer: number, halfW: number): void {
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const px = -sin;
  const py = cos;
  ctx.beginPath();
  ctx.moveTo(cx + cos * inner, cy + sin * inner);
  ctx.lineTo(cx + cos * outer - px * halfW, cy + sin * outer - py * halfW);
  ctx.lineTo(cx + cos * outer + px * halfW, cy + sin * outer + py * halfW);
  ctx.closePath();
}

function drawSpeedLines(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, maxR: number, seed: number,
  t: number, u: number, burst: number, pre: number, post: number,
  sustain: number, master: number, cfg: ScreenCfg,
): void {
  // Charge phase: long anime concentration lines closing in toward the focal point.
  const chargeEnv = master * ss(u, 0.012, 0.11) * (1 - ss(u, burst - 0.03, burst + 0.015));
  if (chargeEnv > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const n = 74;
    const innerBase = maxR * (0.98 - 0.56 * easeOutCubic(pre));
    for (let i = 0; i < n; i++) {
      const ai = i * 13.37 + seed * 0.0001;
      const ang = (i / n) * TAU + (hash01(ai) - 0.5) * 0.10;
      const slide = hash01(ai + 5.3) + t * (0.35 + hash01(ai + 9.1) * 0.45);
      const phase = slide - Math.floor(slide);
      const inner = innerBase - maxR * 0.10 * phase;
      const outer = maxR * 1.08;
      if (inner > outer - maxR * 0.12) continue;
      wedge(ctx, cx, cy, ang, Math.max(maxR * 0.24, inner), outer, maxR * (0.006 + hash01(ai + 2.7) * 0.016));
      ctx.fillStyle = rgba(i % 5 === 0 ? WHITE : cfg.b, chargeEnv * (0.16 + 0.32 * hash01(ai + 4.2)));
      ctx.fill();
    }
    ctx.restore();
  }

  // Burst phase: one explosive volley of radial lines.
  if (post >= 0 && post < 0.95) {
    const env = master * Math.exp(-post * 5.0) * (1 - ss(post, 0.32, 0.95));
    if (env > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const flick = Math.floor(t * 26);
      for (let pass = 0; pass < 2; pass++) {
        const m = pass === 0 ? 34 : 104;
        for (let i = 0; i < m; i++) {
          const ai = i * 9.73 + seed * 0.0001 + flick * 0.37 + pass * 51.3;
          const ang = (i / m) * TAU + (hash01(ai) - 0.5) * 0.10;
          // Big spread of inner radii keeps a clear breathing hole around the character and
          // gives the irregular start/stop rhythm of hand-drawn focus lines.
          const inner = maxR * (pass === 0 ? 0.05 + hash01(ai + 1.7) * 0.26 : 0.13 + Math.pow(hash01(ai + 1.7), 1.4) * 0.42);
          const outer = maxR * (1.06 + hash01(ai + 6.4) * 0.14);
          const halfW = maxR * (pass === 0 ? 0.018 + hash01(ai + 3.1) * 0.030 : 0.004 + hash01(ai + 3.1) * 0.012);
          wedge(ctx, cx, cy, ang, inner, outer, halfW);
          ctx.fillStyle = rgba(pass === 0 ? cfg.a : (i % 6 === 0 ? WHITE : i % 3 === 0 ? cfg.c : cfg.b), env * (pass === 0 ? 0.105 : 0.24 + 0.34 * hash01(ai + 8.9)));
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  // Sustain: sparse slow drifting streaks around the border.
  if (sustain > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const n = 22;
    for (let i = 0; i < n; i++) {
      const ai = i * 17.11 + seed * 0.0001;
      const ang = (i / n) * TAU + hash01(ai) * 0.2;
      const ph = mod(hash01(ai + 3.3) + t * (0.18 + 0.12 * hash01(ai + 7.1)), 1);
      const inner = maxR * (0.52 + ph * 0.36);
      wedge(ctx, cx, cy, ang, inner, inner + maxR * 0.12, maxR * (0.003 + 0.004 * hash01(ai + 2.0)));
      ctx.fillStyle = rgba(i % 2 === 0 ? cfg.b : cfg.c, sustain * master * 0.16 * (1 - ph));
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawShockRings(
  ctx: CanvasRenderingContext2D, cx: number, cy: number, maxR: number,
  minDim: number, post: number, master: number, cfg: ScreenCfg,
): void {
  if (post < 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 2; k++) {
    const local = post - k * 0.075;
    if (local < 0 || local > 0.68) continue;
    const p = local / 0.68;
    const radius = maxR * (0.06 + 0.97 * easeOutCubic(p));
    const alpha = Math.pow(1 - p, 2.0) * master;
    if (alpha < 0.01) continue;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.strokeStyle = rgba(cfg.a, 0.52 * alpha);
    ctx.lineWidth = (1 - p) * minDim * 0.030 + 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.strokeStyle = rgba(k === 0 ? WHITE : cfg.b, 0.82 * alpha);
    ctx.lineWidth = (1 - p) * minDim * 0.006 + 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawSlashShape(
  x0: number, y0: number, qx: number, qy: number, x1: number, y1: number,
  width: number, progress: number,
): { left: [number, number][]; right: [number, number][]; endX: number; endY: number } {
  const N = 46;
  const count = Math.max(2, Math.ceil(N * clamp01(progress)));
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const s = (i / N) * clamp01(progress);
    const inv = 1 - s;
    const px = inv * inv * x0 + 2 * inv * s * qx + s * s * x1;
    const py = inv * inv * y0 + 2 * inv * s * qy + s * s * y1;
    const dx = 2 * inv * (qx - x0) + 2 * s * (x1 - qx);
    const dy = 2 * inv * (qy - y0) + 2 * s * (y1 - qy);
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const profile = Math.pow(Math.sin(Math.PI * clamp01(s)), 0.78);
    const half = width * 0.5 * profile;
    left.push([px + nx * half, py + ny * half]);
    right.push([px - nx * half, py - ny * half]);
  }
  const endX = left.length ? (left[left.length - 1][0] + right[right.length - 1][0]) * 0.5 : x0;
  const endY = left.length ? (left[left.length - 1][1] + right[right.length - 1][1]) * 0.5 : y0;
  return { left, right, endX, endY };
}

function fillRibbonPath(ctx: CanvasRenderingContext2D, ribbon: { left: [number, number][]; right: [number, number][] }): void {
  ctx.beginPath();
  ctx.moveTo(ribbon.left[0][0], ribbon.left[0][1]);
  for (let i = 1; i < ribbon.left.length; i++) ctx.lineTo(ribbon.left[i][0], ribbon.left[i][1]);
  for (let i = ribbon.right.length - 1; i >= 0; i--) ctx.lineTo(ribbon.right[i][0], ribbon.right[i][1]);
  ctx.closePath();
}

interface SlashSpec {
  delay: number;
  dur: number;
  angle: number;
  offset: number;
  curve: number;
  width: number;
  strength: number;
  fringe: Rgb;
  scar?: boolean;
}

function drawTimedSlash(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, maxR: number, minDim: number,
  spec: SlashSpec, post: number, master: number, cfg: ScreenCfg,
): void {
  const raw = (post - spec.delay) / spec.dur;
  if (raw < 0) return;
  const progress = clamp01(raw);
  const env = ss(raw, 0, 0.09) * (1 - ss(raw, 0.52, 1.32));
  const cos = Math.cos(spec.angle);
  const sin = Math.sin(spec.angle);
  const ox = cx - sin * spec.offset * minDim;
  const oy = cy + cos * spec.offset * minDim;
  const reach = maxR * 1.45;
  const x0 = ox - cos * reach;
  const y0 = oy - sin * reach;
  const x1 = ox + cos * reach;
  const y1 = oy + sin * reach;
  const qx = ox - sin * (spec.curve * maxR * 1.12);
  const qy = oy + cos * (spec.curve * maxR * 1.12);
  const width = spec.width * minDim;
  const alpha = env * master * spec.strength;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (alpha > 0.008) {
    const layers: [number, string][] = [
      [width * 3.1, rgba(cfg.a, 0.15 * alpha)],
      [width * 1.95, rgba(spec.fringe, 0.30 * alpha)],
      [width * 1.22, rgba(cfg.a, 0.60 * alpha)],
      [width * 0.74, rgba(cfg.b, 0.88 * alpha)],
      [width * 0.30, rgba(WHITE, Math.min(1, alpha * 1.02))],
    ];
    for (const [w, color] of layers) {
      const ribbon = drawSlashShape(x0, y0, qx, qy, x1, y1, w, progress);
      if (ribbon.left.length < 2) continue;
      fillRibbonPath(ctx, ribbon);
      ctx.fillStyle = color;
      ctx.fill();
    }
    // Spark head + trailing motes at the travelling tip.
    const ribbon = drawSlashShape(x0, y0, qx, qy, x1, y1, width, progress);
    if (ribbon.left.length > 1) {
      const s = clamp01(progress);
      const inv = 1 - s;
      const tipX = inv * inv * x0 + 2 * inv * s * qx + s * s * x1;
      const tipY = inv * inv * y0 + 2 * inv * s * qy + s * s * y1;
      const g = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, width * 2.4);
      g.addColorStop(0, rgba(WHITE, 0.95 * alpha));
      g.addColorStop(0.35, rgba(cfg.c, 0.45 * alpha));
      g.addColorStop(1, rgba(cfg.a, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tipX, tipY, width * 2.4, 0, TAU);
      ctx.fill();
      for (let i = 0; i < 9; i++) {
        const k = hash01(i * 19.3 + spec.delay * 13.7 + Math.floor(progress * 40));
        const off = (k - 0.5) * width * 1.3;
        const bx = tipX - cos * (width * (0.30 + k)) - sin * off;
        const by = tipY - sin * (width * (0.30 + k)) + cos * off;
        ctx.fillStyle = rgba(i % 2 === 0 ? WHITE : cfg.c, alpha * (0.35 + 0.4 * k));
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1, width * 0.035 * (0.5 + k)), 0, TAU);
        ctx.fill();
      }
    }
  }
  // Residual glowing cut line that lingers after the blade has passed.
  if (spec.scar && post > 0.05 && post < 1.25) {
    const a = (1 - ss(post, 0.38, 1.25)) * master * 0.66;
    if (a > 0.01) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(qx, qy, x1, y1);
      ctx.strokeStyle = rgba(cfg.a, 0.24 * a);
      ctx.lineWidth = Math.max(6, width * 0.44);
      ctx.stroke();
      ctx.strokeStyle = rgba(cfg.b, 0.42 * a);
      ctx.lineWidth = Math.max(2.5, width * 0.10);
      ctx.stroke();
      ctx.strokeStyle = rgba(WHITE, 0.92 * a);
      ctx.lineWidth = Math.max(1.2, width * 0.032);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawBolt(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number, x1: number, y1: number,
  seed: number, width: number, outer: Rgb, inner: Rgb, alpha: number,
): void {
  if (alpha <= 0.01) return;
  const segs = 26;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const jitter = Math.sin(Math.PI * s) * Math.min(len * 0.060, 62);
    const off = (hash01(seed * 5.1 + i * 7.3) - 0.5) * 2 * jitter;
    pts.push([x0 + dx * s + nx * off, y0 + dy * s + ny * off]);
  }
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const passes: [number, string][] = [
    [width * 5.2, rgba(outer, 0.10 * alpha)],
    [width * 2.5, rgba(outer, 0.36 * alpha)],
    [width * 1.25, rgba(inner, 0.78 * alpha)],
    [width * 0.55, rgba(WHITE, alpha)],
  ];
  for (const [lw, color] of passes) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  // One fork branching off around 40% of the way.
  const forkIdx = Math.floor(segs * (0.34 + hash01(seed + 4.1) * 0.22));
  const bx = pts[forkIdx][0];
  const by = pts[forkIdx][1];
  const forkAng = Math.atan2(dy, dx) + (hash01(seed + 8.2) - 0.5) * 1.1;
  const forkLen = len * (0.14 + hash01(seed + 2.4) * 0.16);
  const fx1 = bx + Math.cos(forkAng) * forkLen;
  const fy1 = by + Math.sin(forkAng) * forkLen;
  const fpts: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const s = i / 8;
    const off = (hash01(seed * 3.7 + i * 4.3) - 0.5) * forkLen * 0.22 * Math.sin(Math.PI * s);
    fpts.push([bx + (fx1 - bx) * s + nx * off, by + (fy1 - by) * s + ny * off]);
  }
  for (const [lw, color] of passes.slice(1)) {
    ctx.beginPath();
    ctx.moveTo(fpts[0][0], fpts[0][1]);
    for (let i = 1; i < fpts.length; i++) ctx.lineTo(fpts[i][0], fpts[i][1]);
    ctx.lineWidth = lw * 0.55;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}

/* ── Particles ─────────────────────────────────────────────────────── */

function drawPetalField(
  ctx: CanvasRenderingContext2D, W: number, H: number, minDim: number,
  data: ModeData, t: number, master: number, slow = 1,
): void {
  ctx.save();
  for (const p of data.petals) {
    const y = mod(p.ny + t * p.vy * slow, 1.16) - 0.08;
    const x = mod(p.nx + t * p.vx * slow + Math.sin(t * p.sway + p.phase) * 0.034, 1.14) - 0.07;
    const r = p.size * minDim;
    const rot = p.rot + t * p.spin;
    const squash = 0.34 + 0.58 * Math.abs(Math.sin(t * p.spin * 0.72 + p.phase));
    const col = data.petalColors[p.colorIdx % data.petalColors.length];
    const alpha = p.alpha * master;
    if (alpha <= 0.01) continue;
    ctx.save();
    ctx.translate(x * W, y * H);
    ctx.rotate(rot);
    ctx.scale(1, squash);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.bezierCurveTo(r * 0.66, -r * 0.62, r * 0.60, r * 0.34, 0, r);
    ctx.bezierCurveTo(-r * 0.60, r * 0.34, -r * 0.66, -r * 0.62, 0, -r);
    ctx.closePath();
    ctx.fillStyle = rgba(col, alpha * 0.86);
    ctx.fill();
    ctx.lineWidth = Math.max(0.7, r * 0.045);
    ctx.strokeStyle = rgba(WHITE, alpha * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.72);
    ctx.quadraticCurveTo(r * 0.08, 0, 0, r * 0.62);
    ctx.lineWidth = Math.max(0.6, r * 0.035);
    ctx.strokeStyle = rgba(WHITE, alpha * 0.24);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawBubbleField(
  ctx: CanvasRenderingContext2D, W: number, H: number, minDim: number,
  data: ModeData, t: number, master: number, cfg: ScreenCfg,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const b of data.bubbles) {
    const y = mod(b.ny - t * b.vy, 1.14) - 0.07;
    const x = b.nx + Math.sin(t * b.wobble + b.phase) * 0.024;
    const r = Math.max(2, b.size * minDim);
    const px = x * W;
    const py = y * H;
    const alpha = b.alpha * master;
    if (alpha <= 0.01) continue;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fillStyle = rgba(cfg.c, alpha * 0.055);
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.065);
    ctx.strokeStyle = rgba(cfg.b, alpha * 0.62);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, r * 0.98, 0, TAU);
    ctx.lineWidth = Math.max(0.8, r * 0.045);
    ctx.strokeStyle = rgba(cfg.a, alpha * 0.34);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, r * 0.70, -2.62, -1.72);
    ctx.lineWidth = Math.max(1, r * 0.075);
    ctx.strokeStyle = rgba(WHITE, alpha * 0.82);
    ctx.stroke();
    if (r > 7) {
      ctx.beginPath();
      ctx.arc(px + r * 0.12, py + r * 0.14, r * 0.56, 0.35, 0.88);
      ctx.lineWidth = Math.max(0.8, r * 0.04);
      ctx.strokeStyle = rgba(cfg.c, alpha * 0.55);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawStarField(
  ctx: CanvasRenderingContext2D, W: number, H: number, minDim: number,
  data: ModeData, t: number, master: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const s of data.stars) {
    const x = mod(s.nx + t * s.drift, 1.10) - 0.05;
    const y = mod(s.ny - t * s.drift * 0.42, 1.10) - 0.05;
    const tw = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * s.speed + s.phase), 2.2);
    const alpha = s.alpha * tw * master;
    if (alpha <= 0.01) continue;
    const r = Math.max(1.1, s.size * minDim * (0.65 + 0.35 * tw));
    const px = x * W;
    const py = y * H;
    const col = data.starColors[s.colorIdx % data.starColors.length];
    ctx.fillStyle = rgba(col, alpha * 0.13);
    ctx.beginPath();
    ctx.arc(px, py, r * 2.5, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(s.rot + t * 0.30);
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * TAU;
      const rr = k % 2 === 0 ? r : r * 0.20;
      const qx = Math.cos(ang) * rr;
      const qy = Math.sin(ang) * rr;
      if (k === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(col, alpha * 0.86);
    ctx.fill();
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * TAU;
      const rr = (k % 2 === 0 ? r : r * 0.20) * 0.48;
      const qx = Math.cos(ang) * rr;
      const qy = Math.sin(ang) * rr;
      if (k === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(WHITE, alpha * 0.9);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawOrbField(
  ctx: CanvasRenderingContext2D, W: number, H: number, minDim: number,
  data: ModeData, t: number, master: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const o of data.orbs) {
    const x = mod(o.nx + t * o.vx + Math.sin(t * 0.7 + o.phase) * 0.018, 1.16) - 0.08;
    const y = mod(o.ny + t * o.vy + Math.cos(t * 0.6 + o.phase * 1.3) * 0.014, 1.16) - 0.08;
    const r = o.size * minDim * (0.82 + 0.18 * Math.sin(t * 1.5 + o.phase));
    const alpha = o.alpha * master * (0.68 + 0.32 * Math.sin(t * 1.8 + o.phase * 1.7));
    if (alpha <= 0.01) continue;
    const px = x * W;
    const py = y * H;
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, rgba(o.colorB, alpha * 0.88));
    g.addColorStop(0.32, rgba(o.colorA, alpha * 0.60));
    g.addColorStop(0.72, rgba(o.colorA, alpha * 0.16));
    g.addColorStop(1, rgba(o.colorA, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgba(WHITE, alpha * 0.55);
    ctx.beginPath();
    ctx.arc(px, py, Math.max(1, r * 0.12), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawStreakField(
  ctx: CanvasRenderingContext2D, W: number, H: number, minDim: number,
  data: ModeData, t: number, master: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const s of data.streaks) {
    const x = mod(s.nx + t * s.vx + Math.sin(t * 1.3 + s.phase) * 0.008, 1.10) - 0.05;
    const y = mod(s.ny + t * s.vy, 1.10) - 0.05;
    const speed = Math.hypot(s.vx, s.vy) || 1;
    const dirX = s.vx / speed;
    const dirY = s.vy / speed;
    const len = s.len * minDim;
    const alpha = s.alpha * master;
    if (alpha <= 0.01) continue;
    const x0 = x * W;
    const y0 = y * H;
    ctx.strokeStyle = rgba(s.color, alpha * 0.60);
    ctx.lineWidth = Math.max(1, s.width * minDim);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 - dirX * len, y0 - dirY * len);
    ctx.stroke();
    ctx.fillStyle = rgba(WHITE, alpha * 0.72);
    ctx.beginPath();
    ctx.arc(x0, y0, Math.max(1, s.width * minDim * 0.85), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/* ── Element backdrops ─────────────────────────────────────────────── */

function drawBackdrop(
  ctx: CanvasRenderingContext2D, W: number, H: number, id: HumanUltimateId,
  cfg: ScreenCfg, cx: number, cy: number, maxR: number, minDim: number,
  t: number, pre: number, impact: number, sustain: number, master: number,
): void {
  const focal = master * (0.14 * pre + 0.36 * impact + 0.12 * sustain);

  if (id === 'ult-electro') {
    fillRadial(ctx, W, H, cx, cy, maxR * 0.72, [
      [0, rgba(cfg.a, 0.30 * focal)],
      [0.48, rgba(cfg.a, 0.14 * focal)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, 0, 0, Math.max(W, H) * 0.62, [
      [0, rgba(cfg.a, 0.34 * master * (0.55 + 0.45 * pre + 0.3 * impact))],
      [0.55, rgba(cfg.a, 0.09 * master)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, W, H, Math.max(W, H) * 0.55, [
      [0, rgba(cfg.c, 0.25 * master * (0.45 + 0.55 * pre + 0.3 * impact))],
      [0.5, rgba(cfg.c, 0.06 * master)],
      [1, rgba(cfg.c, 0)],
    ]);
  } else if (id === 'ult-eclipse') {
    const a = master * (0.20 * pre + 0.50 * impact + 0.17 * sustain);
    fillRadial(ctx, W, H, W * 0.88, H * 0.10, maxR * 0.82, [
      [0, rgba(cfg.a, 0.44 * a)],
      [0.42, rgba(cfg.c, 0.15 * a)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, W * 0.08, H * 0.92, maxR * 0.66, [
      [0, rgba(cfg.a, 0.28 * a)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, cx, cy, maxR * 0.82, [
      [0, rgba(cfg.a, 0)],
      [0.34, rgba(cfg.a, 0.10 * focal)],
      [0.56, rgba(cfg.a, 0.26 * focal)],
      [0.80, rgba(cfg.c, 0.09 * focal)],
      [1, rgba(cfg.a, 0)],
    ]);
  } else if (id === 'ult-hydro') {
    fillRadial(ctx, W, H, cx, cy, maxR * 0.78, [
      [0, rgba(cfg.c, 0.24 * focal)],
      [0.5, rgba(cfg.a, 0.13 * focal)],
      [1, rgba(cfg.a, 0)],
    ]);
    // Diagonal stage light shafts sweeping from above.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const shaftA = master * (0.35 + 0.35 * pre + 0.25 * impact);
    for (let k = 0; k < 4; k++) {
      const topX = W * (0.12 + k * 0.25) + Math.sin(t * 0.55 + k * 1.7) * W * 0.03;
      const topW = W * (0.022 + 0.012 * (k % 2));
      const botW = topW * 3.4;
      const skew = (k - 1.5) * W * 0.07;
      const g = ctx.createLinearGradient(topX, 0, topX + skew, H);
      g.addColorStop(0, rgba(cfg.b, 0.20 * shaftA));
      g.addColorStop(0.55, rgba(cfg.c, 0.08 * shaftA));
      g.addColorStop(1, rgba(cfg.a, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(topX - topW, 0);
      ctx.lineTo(topX + topW, 0);
      ctx.lineTo(topX + skew + botW, H);
      ctx.lineTo(topX + skew - botW, H);
      ctx.closePath();
      ctx.fill();
    }
    // Animated water surface along the bottom of the screen.
    const baseY = H * 0.885;
    const wave = (x: number) => baseY
      + Math.sin(x * 0.011 + t * 2.3) * H * 0.020
      + Math.sin(x * 0.021 - t * 3.1) * H * 0.011
      + Math.sin(x * 0.006 + t * 1.2) * H * 0.010;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 24; x += 22) ctx.lineTo(x, wave(x));
    ctx.lineTo(W, H);
    ctx.closePath();
    const wg = ctx.createLinearGradient(0, baseY - H * 0.08, 0, H);
    wg.addColorStop(0, rgba(cfg.c, 0.28 * master));
    wg.addColorStop(0.55, rgba(cfg.a, 0.10 * master));
    wg.addColorStop(1, rgba(cfg.a, 0.015 * master));
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.beginPath();
    for (let x = 0; x <= W + 24; x += 22) {
      const yy = wave(x);
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.strokeStyle = rgba(cfg.b, 0.55 * master);
    ctx.lineWidth = Math.max(1.5, minDim * 0.0028);
    ctx.stroke();
    ctx.beginPath();
    for (let x = 0; x <= W + 24; x += 22) {
      const yy = wave(x) + H * 0.028 + Math.sin(x * 0.015 + t * 1.6) * H * 0.006;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.strokeStyle = rgba(cfg.gold, 0.24 * master);
    ctx.lineWidth = Math.max(1, minDim * 0.0018);
    ctx.stroke();
    ctx.restore();
  } else {
    fillRadial(ctx, W, H, cx, cy, maxR * 0.76, [
      [0, rgba(cfg.a, 0.36 * focal)],
      [0.5, rgba(cfg.gold, 0.12 * focal)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, 0, 0, Math.max(W, H) * 0.55, [
      [0, rgba(cfg.a, 0.28 * master * (0.5 + 0.5 * pre + 0.3 * impact))],
      [0.6, rgba(cfg.a, 0.07 * master)],
      [1, rgba(cfg.a, 0)],
    ]);
    fillRadial(ctx, W, H, W, H, Math.max(W, H) * 0.55, [
      [0, rgba(cfg.gold, 0.20 * master * (0.45 + 0.55 * pre + 0.3 * impact))],
      [1, rgba(cfg.gold, 0)],
    ]);
    const swirlA = master * (0.16 * pre + 0.30 * impact + 0.16 * sustain);
    if (swirlA > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let k = 0; k < 5; k++) {
        const radius = maxR * (0.28 + k * 0.085);
        const start = t * (0.38 + k * 0.03) + k * 1.35;
        const span = 1.0 + 0.28 * Math.sin(t * 0.8 + k);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, start, start + span);
        ctx.strokeStyle = rgba(k % 2 === 0 ? cfg.gold : cfg.a, 0.26 * swirlA);
        ctx.lineWidth = Math.max(1.5, minDim * (0.0026 + k * 0.0004));
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/* ── Title card ────────────────────────────────────────────────────── */

function drawTitleCard(
  ctx: CanvasRenderingContext2D, W: number, H: number, cfg: ScreenCfg,
  t: number, bt: number, cx: number,
): void {
  const ts = t - bt;
  if (ts < 0 || ts > 1.38) return;
  const fade = ss(ts, 0, 0.07) * (1 - ss(ts, 0.88, 1.33));
  if (fade <= 0.01) return;
  const reveal = easeOutCubic(clamp01(ts / 0.24));
  const size = clamp(Math.min(W * 0.070, H * 0.105), 36, 100);
  const leftSide = cx > W * 0.55;
  const x = leftSide ? W * 0.225 : W * 0.775;
  const y = H * 0.275;
  const plateW = Math.min(W * 0.36, size * 5.4);

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(x, y);
  ctx.rotate(-0.075);
  ctx.beginPath();
  ctx.rect(-plateW * 0.52, -size * 1.28, plateW * 1.04 * reveal, size * 2.7);
  ctx.clip();

  // Darktape behind the lettering so it reads on bright management pages as well as on desktop.
  const pg = ctx.createLinearGradient(-plateW * 0.5, 0, plateW * 0.5, 0);
  pg.addColorStop(0, rgba(cfg.dark, 0));
  pg.addColorStop(0.18, rgba(cfg.dark, 0.66));
  pg.addColorStop(0.82, rgba(cfg.dark, 0.52));
  pg.addColorStop(1, rgba(cfg.dark, 0));
  ctx.fillStyle = pg;
  ctx.fillRect(-plateW * 0.5, -size * 1.06, plateW, size * 2.16);

  // Diagonal accent slashes.
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(cfg.a, 0.55);
  ctx.lineWidth = Math.max(3, size * 0.075);
  ctx.beginPath();
  ctx.moveTo(-plateW * 0.46, size * 0.62);
  ctx.lineTo(-plateW * 0.20, -size * 0.78);
  ctx.stroke();
  ctx.strokeStyle = rgba(cfg.b, 0.85);
  ctx.lineWidth = Math.max(1.5, size * 0.030);
  ctx.beginPath();
  ctx.moveTo(-plateW * 0.445, size * 0.52);
  ctx.lineTo(-plateW * 0.215, -size * 0.62);
  ctx.stroke();
  ctx.strokeStyle = rgba(cfg.gold, 0.55);
  ctx.lineWidth = Math.max(1.2, size * 0.018);
  ctx.beginPath();
  ctx.moveTo(-plateW * 0.43, size * 0.48);
  ctx.lineTo(-plateW * 0.225, -size * 0.52);
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(11, size * 0.20)}px "PingFang SC","Hiragino Sans GB","Helvetica Neue",sans-serif`;
  ctx.fillStyle = rgba(cfg.b, 0.86);
  ctx.fillText('奥  义', 0, -size * 0.70);
  ctx.font = `600 ${Math.max(9, size * 0.13)}px "Helvetica Neue","PingFang SC",sans-serif`;
  ctx.fillStyle = rgba(cfg.gold, 0.78);
  ctx.fillText('ULTIMATE', 0, -size * 0.49);

  ctx.font = `900 ${size}px "Songti SC","STSong","Songti TC","Noto Serif CJK SC",serif`;
  ctx.shadowColor = rgba(cfg.a, 0.95);
  ctx.shadowBlur = size * 0.36;
  const tg = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
  tg.addColorStop(0, 'rgba(255,255,255,1)');
  tg.addColorStop(0.52, rgba(cfg.b, 1));
  tg.addColorStop(1, rgba(cfg.c, 0.96));
  ctx.fillStyle = tg;
  ctx.fillText(cfg.title, 0, size * 0.02);
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1.2, size * 0.016);
  ctx.strokeStyle = rgba(cfg.gold, 0.62);
  ctx.strokeText(cfg.title, 0, size * 0.02);

  ctx.font = `600 ${Math.max(11, size * 0.19)}px "PingFang SC","Hiragino Sans GB",sans-serif`;
  ctx.fillStyle = rgba(cfg.b, 0.82);
  ctx.fillText(cfg.subtitle, 0, size * 0.78);
  ctx.restore();
}

/* ── Main frame ────────────────────────────────────────────────────── */

function renderScreen(
  ctx: CanvasRenderingContext2D, W: number, H: number,
  id: HumanUltimateId, data: ModeData,
  t: number, u: number, anchor: { x: number; y: number } | null,
): void {
  const cfg = CFG[id];
  const D = cfg.duration;
  const burst = cfg.burst;
  const bt = burst * D;
  const minDim = Math.min(W, H);
  const cx = clamp(anchor?.x ?? W * 0.5, W * 0.10, W * 0.90);
  const cy = clamp(anchor?.y ?? H * 0.48, H * 0.12, H * 0.88);
  const maxR = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
  const pre = clamp01(t / Math.max(0.01, bt));
  const post = t - bt;
  const postPos = Math.max(0, post);
  const master = ss(u, 0, 0.045) * (1 - ss(u, 0.84, 1.0));
  const impact = post >= 0 ? Math.exp(-post * 6.8) : 0;
  const flash = post >= 0 ? Math.min(0.86, Math.exp(-post * 21)) : 0;
  const sustain = ss(u, burst, burst + 0.07) * (1 - ss(u, 0.78, 0.99));
  const shake = post >= 0 ? Math.exp(-post * 14) * minDim * 0.011 : 0;

  ctx.clearRect(0, 0, W, H);

  // 0) Full-screen cinematic wash. A uniform dark tint is what makes additive plasma, petals
  // and sword arcs pop on bright pages and over light wallpapers; without it the whole show
  // desaturates into white. Weighted to deepen slightly during the charge and impact.
  const wash = master * Math.min(0.58, 0.26 + 0.14 * pre + 0.10 * impact + 0.06 * sustain);
  if (wash > 0.004) {
    ctx.fillStyle = rgba(cfg.dark, wash);
    ctx.fillRect(0, 0, W, H);
  }

  // 1) Screen-space vignette (also gives the transparent desktop window a cinematic dim).
  const vigStrength = master * (0.34 + 0.22 * pre) * (u >= burst ? (0.56 + 0.44 * Math.exp(-postPos * 2.2)) : 1) * 0.88;
  drawVignette(ctx, W, H, cx, cy, maxR, cfg, vigStrength);

  // 2) Shaken world-space paint layers.
  ctx.save();
  if (shake > 0.05) ctx.translate(Math.sin(t * 97) * shake, Math.cos(t * 121) * shake * 0.72);

  drawBackdrop(ctx, W, H, id, cfg, cx, cy, maxR, minDim, t, pre, impact, sustain, master);

  if (id === 'ult-sakura' || id === 'ult-eclipse') {
    drawPetalField(ctx, W, H, minDim, data, t, master, id === 'ult-sakura' ? 1 : 0.82);
  }
  if (id === 'ult-hydro') drawBubbleField(ctx, W, H, minDim, data, t, master, cfg);
  drawStreakField(ctx, W, H, minDim, data, t, master);
  drawOrbField(ctx, W, H, minDim, data, t, master);
  drawStarField(ctx, W, H, minDim, data, t, master);

  // 3) Element-specific screen-spanning strikes.
  if (id === 'ult-electro') {
    const flick = Math.floor(t * 22 + 100);
    const boltEnv = master * (0.14 * pre + 0.95 * impact + 0.30 * sustain);
    if (boltEnv > 0.015) {
      for (let i = 0; i < 4; i++) {
        const on = hash01(flick * 13.1 + i * 17.7 + data.seed * 0.001) > 0.18;
        if (!on) continue;
        const fromTop = i < 3;
        const sidePick = hash01(i * 6.3 + flick * 0.47 + data.seed * 0.001) < 0.5;
        const x0 = fromTop
          ? W * (sidePick ? 0.03 + hash01(i * 3.7 + flick * 0.31 + data.seed * 0.001) * 0.28 : 0.69 + hash01(i * 3.7 + flick * 0.31 + data.seed * 0.001) * 0.28)
          : (i === 3 ? -20 : W + 20);
        const y0 = fromTop ? -30 : H * (0.24 + hash01(i * 5.1 + flick * 0.21) * 0.50);
        // Strike targets stay in the lower half-plane around the character so face stays readable.
        const hitAngle = (0.13 + hash01(flick * 0.17 + i * 9.3 + data.seed * 0.001) * 0.74) * Math.PI;
        const hitDist = minDim * (0.14 + hash01(flick * 0.11 + i * 2.1) * 0.42);
        const x1 = cx + Math.cos(hitAngle) * hitDist;
        const y1 = cy + Math.sin(hitAngle) * hitDist * 0.9;
        const alpha = boltEnv * (0.55 + 0.45 * hash01(flick + i * 4.3));
        drawBolt(ctx, x0, y0, x1, y1, data.seed * 0.001 + i * 11.3 + flick * 0.7, Math.max(1.1, minDim * 0.0030), i % 2 === 0 ? cfg.a : cfg.c, cfg.b, alpha);
      }
    }
  } else if (id === 'ult-eclipse') {
    const flick = Math.floor(t * 18 + 60);
    const boltEnv = master * (0.05 * pre + 0.66 * impact + 0.18 * sustain);
    if (boltEnv > 0.02 && post >= 0) {
      for (let i = 0; i < 2; i++) {
        if (hash01(flick * 9.3 + i * 7.1) < 0.32) continue;
        const x0 = i === 0 ? -20 : W + 20;
        const y0 = H * (0.16 + hash01(i * 4.4 + flick * 0.13) * 0.25);
        const x1 = cx + (i === 0 ? 1 : -1) * minDim * (0.10 + hash01(flick + i * 2.3) * 0.32);
        const y1 = cy + (hash01(flick + i * 8.1) - 0.5) * minDim * 0.35;
        drawBolt(ctx, x0, y0, x1, y1, data.seed * 0.001 + i * 9.1 + flick, Math.max(1.1, minDim * 0.0040), cfg.a, [255, 220, 224], boltEnv * 0.85);
      }
    }
  }

  // 4) Giant curved sword slashes cutting across the whole viewport.
  const slashSpecs: SlashSpec[] = [];
  if (id === 'ult-electro') {
    slashSpecs.push(
      { delay: 0.0, dur: 0.34, angle: -0.60, offset: 0.0, curve: 0.34, width: 0.050, strength: 1.0, fringe: cfg.c },
      { delay: 0.06, dur: 0.32, angle: 0.52, offset: 0.0, curve: -0.30, width: 0.042, strength: 0.95, fringe: cfg.c },
      { delay: 0.15, dur: 0.38, angle: 0.10, offset: -0.09, curve: 0.18, width: 0.030, strength: 0.82, fringe: cfg.gold },
      { delay: 0.30, dur: 0.46, angle: -0.07, offset: 0.10, curve: -0.24, width: 0.050, strength: 1.04, fringe: cfg.c, scar: true },
    );
  } else if (id === 'ult-eclipse') {
    slashSpecs.push(
      { delay: 0.0, dur: 0.48, angle: 0.05, offset: 0.0, curve: 0.30, width: 0.056, strength: 1.06, fringe: cfg.c, scar: true },
      { delay: 0.14, dur: 0.38, angle: -0.52, offset: -0.07, curve: 0.22, width: 0.032, strength: 0.82, fringe: cfg.gold },
    );
  } else if (id === 'ult-hydro') {
    slashSpecs.push(
      { delay: 0.0, dur: 0.40, angle: -0.34, offset: 0.0, curve: 0.46, width: 0.038, strength: 0.90, fringe: cfg.gold },
      { delay: 0.09, dur: 0.40, angle: 0.34, offset: 0.0, curve: -0.46, width: 0.038, strength: 0.90, fringe: cfg.gold },
      { delay: 0.24, dur: 0.44, angle: 0.04, offset: 0.11, curve: -0.26, width: 0.030, strength: 0.78, fringe: cfg.c },
    );
  } else {
    slashSpecs.push(
      { delay: 0.0, dur: 0.36, angle: -0.50, offset: 0.0, curve: 0.44, width: 0.036, strength: 0.90, fringe: cfg.gold },
      { delay: 0.09, dur: 0.36, angle: 0.50, offset: 0.0, curve: -0.44, width: 0.036, strength: 0.90, fringe: cfg.gold },
      { delay: 0.27, dur: 0.44, angle: 0.02, offset: 0.03, curve: 0.32, width: 0.046, strength: 0.98, fringe: cfg.gold, scar: true },
    );
  }
  if (post >= 0) {
    for (const spec of slashSpecs) {
      drawTimedSlash(ctx, cx, cy, maxR, minDim, spec, post, master, cfg);
    }
  }

  // 5) Speed lines and shockwave rings.
  drawShockRings(ctx, cx, cy, maxR, minDim, post, master, cfg);
  drawSpeedLines(ctx, cx, cy, maxR, data.seed, t, u, burst, pre, post, sustain, master, cfg);

  ctx.restore();

  // 6) White-hot impact flash, full-viewport.
  if (flash > 0.015 && u >= burst - 0.005) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rgba(WHITE, flash * 0.56);
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.85);
    g.addColorStop(0, rgba(cfg.b, flash * 0.90));
    g.addColorStop(0.35, rgba(cfg.b, flash * 0.52));
    g.addColorStop(1, rgba(cfg.a, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 7) Calligraphic title card on the side opposite the character.
  drawTitleCard(ctx, W, H, cfg, t, bt, cx);

  // 8) Cinematic letterbox bars.
  drawLetterbox(ctx, W, H, u, cfg);
}

export class ScreenUltimateFx {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private W = 0;
  private H = 0;
  private scale = 1;
  private activeId: HumanUltimateId | null = null;
  private owner: unknown = null;
  private cast = -1;
  private data: ModeData | null = null;
  private lastTime = -1;

  private ensureCanvas(): void {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.className = 'lx-ultimate-screen-fx';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = [
        'position:fixed', 'left:0', 'top:0', 'width:100%', 'height:100%',
        'pointer-events:none', 'z-index:2147483000', 'display:none',
        'background:transparent',
      ].join(';');
      document.body.appendChild(canvas);
      this.canvas = canvas;
    }
    const W = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
    const H = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 800);
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(dpr, W * H > 3_200_000 ? 1 : 1.5);
    if (this.W !== W || this.H !== H || this.scale !== scale) {
      this.W = W;
      this.H = H;
      this.scale = scale;
      this.canvas.width = Math.round(W * scale);
      this.canvas.height = Math.round(H * scale);
      this.ctx = this.canvas.getContext('2d');
    }
    if (!this.ctx) this.ctx = this.canvas.getContext('2d');
    if (this.ctx) this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.canvas.style.display = 'block';
  }

  private clear(): void {
    if (this.ctx) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas?.width ?? 0, this.canvas?.height ?? 0);
    }
    if (this.canvas) this.canvas.style.display = 'none';
    this.activeId = null;
    this.owner = null;
    this.cast = -1;
    this.data = null;
    this.lastTime = -1;
  }

  /**
   * Drive the fullscreen layer from the exact same cue clock as HumanUltimateFx3D.
   * `cast` increments every time the owning effect instance restarts a performance, so
   * replays of the same ultimate rebuild their particle field instead of resuming.
   */
  sync(
    cue: { id: string; time: number; u: number } | null,
    anchor: { x: number; y: number } | null,
    owner: unknown,
    cast: number,
  ): void {
    if (!cue || !(cue.id in CFG)) {
      if (this.owner === owner) this.clear();
      return;
    }
    const id = cue.id as HumanUltimateId;
    // Last writer wins: previews and the desktop toy can both host the effect, and whichever
    // one is actively casting should own the screen layer without waiting on a stale peer.
    const restarted = this.owner !== owner || this.activeId !== id || this.cast !== cast || cue.time < this.lastTime - 0.05;
    if (restarted) {
      this.owner = owner;
      this.activeId = id;
      this.cast = cast;
      this.data = createData(id, CFG[id]);
    }
    this.lastTime = cue.time;
    this.ensureCanvas();
    const ctx = this.ctx;
    if (!ctx || !this.data || !this.activeId) return;
    renderScreen(ctx, this.W, this.H, this.activeId, this.data, cue.time, cue.u, anchor);
  }

  dispose(): void {
    this.clear();
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
  }
}

export const screenUltimateFx = new ScreenUltimateFx();