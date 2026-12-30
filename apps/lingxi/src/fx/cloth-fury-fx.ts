// "裂星冲击波 / Prism Shockwave" cloth-pull fury effect.
//
// Triggered when the user yanks a garment hard enough to snap it back. A full-viewport 2D
// canvas paints the reference look in screen space: a white-hot source igniting at the
// companion, a tapered plasma beam threaded with living filaments, a prism-dispersed crescent
// shockwave (violet → blue → cyan → white) flying across the viewport, electric crackle along
// its rim, a cracked ground crater with hot/cool rims and flying rock shards, and warring
// orange/blue sparks. Runs on its own clock and removes all trace after the burst.
import { fxMusic } from './fx-music.ts';

/**
 * Master switch for the fabric-pull trigger. The Prism Shockwave effect, its
 * `cloth-fury` action and soundtrack stay intact; set this to true to bring
 * them back on a garment snap.
 */
export const CLOTH_FURY_ON_PULL = false;

type Rgb = [number, number, number];

const TAU = Math.PI * 2;
const WHITE: Rgb = [255, 255, 255];
const WARM: Rgb = [255, 226, 180];
const ORANGE: Rgb = [255, 146, 62];
const GOLD: Rgb = [255, 205, 110];
const ICE: Rgb = [214, 245, 255];
const CYAN: Rgb = [112, 214, 255];
const BLUE: Rgb = [70, 126, 255];
const VIOLET: Rgb = [144, 106, 255];
const MAGENTA: Rgb = [255, 96, 214];
const PINK: Rgb = [255, 168, 226];
const DARK: Rgb = [5, 7, 19];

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

/* ── Generated particle / debris records ───────────────────────────── */

interface Filament {
  y: number;
  amp: number;
  freq: number;
  phase: number;
  speed: number;
  width: number;
  colorIdx: number;
  alpha: number;
  second: number;
}
interface WaveRing {
  offset: number;
  speed: number;
  colorIdx: number;
  width: number;
}
interface BoltStrand {
  center: number;
  span: number;
  radius: number;
  seed: number;
  speed: number;
  width: number;
  colorIdx: number;
}
interface Spark {
  source: 0 | 1;
  angle: number;
  speed: number;
  size: number;
  colorIdx: number;
  delay: number;
  life: number;
  streak: number;
  star: boolean;
  startAngle?: number;
  radiusFactor?: number;
  delayAfter?: number;
}
interface BeamStar {
  u: number;
  v: number;
  speed: number;
  size: number;
  len: number;
  colorIdx: number;
  phase: number;
}
interface Bokeh {
  nx: number;
  ny: number;
  size: number;
  colorIdx: number;
  phase: number;
  driftX: number;
  driftY: number;
  alpha: number;
}
interface Chunk {
  angle: number;
  rf: number;
  size: number;
  lift: number;
  spin: number;
  rot: number;
  delay: number;
  color: 0 | 1 | 2;
  pts: number[];
}
interface Ray {
  angle: number;
  length: number;
  width: number;
  phase: number;
  warm: boolean;
}

interface FuryData {
  seed: number;
  filaments: Filament[];
  rings: WaveRing[];
  bolts: BoltStrand[];
  sparks: Spark[];
  stars: BeamStar[];
  bokeh: Bokeh[];
  chunks: Chunk[];
  rays: Ray[];
}

const FILAMENT_COLORS: Rgb[] = [WHITE, WARM, PINK, ICE, CYAN, VIOLET, GOLD, ORANGE];
const SPARK_COLORS: Rgb[] = [GOLD, ORANGE, WARM, WHITE, CYAN, ICE, BLUE, VIOLET, PINK];

function createData(): FuryData {
  const seed = ((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  const rnd = mulberry32(seed);
  const data: FuryData = { seed, filaments: [], rings: [], bolts: [], sparks: [], stars: [], bokeh: [], chunks: [], rays: [] };

  for (let i = 0; i < 26; i++) {
    data.filaments.push({
      y: (rnd() * 2 - 1) * 0.88,
      amp: 4 + rnd() * 16,
      freq: 0.016 + rnd() * 0.030,
      phase: rnd() * TAU,
      speed: 7 + rnd() * 15,
      width: 1.1 + rnd() * 2.3,
      colorIdx: i % 7 === 0 ? 7 : (i % 5 === 0 ? 1 : [0, 2, 3, 4, 5, 6][i % 6]),
      alpha: 0.4 + rnd() * 0.5,
      second: 0.4 + rnd() * 0.8,
    });
  }
  for (let k = 0; k < 6; k++) {
    data.rings.push({ offset: rnd(), speed: 1.1 + rnd() * 0.7, colorIdx: k % 3, width: 1.2 + rnd() * 1.8 });
  }
  for (let i = 0; i < 10; i++) {
    data.bolts.push({
      center: (rnd() * 2 - 1) * 1.18,
      span: 0.35 + rnd() * 0.55,
      radius: 0.66 + rnd() * 0.34,
      seed: rnd() * 100,
      speed: 9 + rnd() * 18,
      width: 1.0 + rnd() * 1.5,
      colorIdx: i % 3,
    });
  }
  // Source embers: fan mostly forward/up, as if the blast kicks them out of the ignition point.
  for (let i = 0; i < 46; i++) {
    const spread = (rnd() * 2 - 1) * 2.25;
    data.sparks.push({
      source: 0,
      angle: (rnd() < 0.62 ? spread : rnd() * TAU),
      speed: 0.16 + rnd() * 0.48,
      size: 1.1 + rnd() * 2.4,
      colorIdx: Math.floor(rnd() * 4),
      delay: rnd() * 0.12,
      life: 0.55 + rnd() * 0.85,
      streak: 8 + rnd() * 20,
      star: rnd() < 0.35,
    });
  }
  // Crescent ice sparks: seeded around the leading rim and its tips.
  for (let i = 0; i < 60; i++) {
    const phi = (rnd() * 2 - 1) * 1.65;
    data.sparks.push({
      source: 1,
      angle: phi,
      speed: 0.10 + rnd() * 0.32,
      size: 1.0 + rnd() * 2.3,
      colorIdx: 4 + Math.floor(rnd() * 5),
      delay: 0.05 + rnd() * 0.28,
      life: 0.5 + rnd() * 0.8,
      streak: 7 + rnd() * 18,
      star: rnd() < 0.4,
      startAngle: phi,
      radiusFactor: 0.9 + rnd() * 0.24,
      delayAfter: rnd(),
    });
  }
  for (let i = 0; i < 58; i++) {
    data.stars.push({
      u: rnd(),
      v: (rnd() * 2 - 1) * 0.95,
      speed: 0.7 + rnd() * 1.3,
      size: 0.9 + rnd() * 2.0,
      len: 10 + rnd() * 42,
      colorIdx: Math.floor(rnd() * 7),
      phase: rnd() * TAU,
    });
  }
  for (let i = 0; i < 20; i++) {
    data.bokeh.push({
      nx: rnd(),
      ny: 0.22 + rnd() * 0.62,
      size: 0.018 + rnd() * 0.05,
      colorIdx: Math.floor(rnd() * 4),
      phase: rnd() * TAU,
      driftX: (rnd() - 0.5) * 0.04,
      driftY: -0.01 - rnd() * 0.03,
      alpha: 0.05 + rnd() * 0.12,
    });
  }
  for (let i = 0; i < 24; i++) {
    const pts: number[] = [];
    const n = 5 + Math.floor(rnd() * 2);
    for (let k = 0; k < n; k++) pts.push(0.55 + rnd() * 0.75);
    data.chunks.push({
      angle: rnd() * TAU,
      rf: 0.87 + rnd() * 0.2,
      size: 0.010 + rnd() * 0.022,
      lift: 0.55 + rnd() * 0.9,
      spin: (rnd() - 0.5) * 5.5,
      rot: rnd() * TAU,
      delay: rnd() * 0.20,
      color: (i % 3) as 0 | 1 | 2,
      pts,
    });
  }
  for (let i = 0; i < 18; i++) {
    data.rays.push({
      angle: (i / 18) * TAU + (rnd() - 0.5) * 0.22,
      length: 0.42 + rnd() * 0.58,
      width: 0.010 + rnd() * 0.018,
      phase: rnd() * TAU,
      warm: i % 3 !== 0,
    });
  }
  return data;
}

/* ── Helpers ───────────────────────────────────────────────────────── */

function additiveGlow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, stops: [number, string][], box = 0): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
  for (const [p, c] of stops) g.addColorStop(p, c);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  if (box > 0) ctx.fillRect(x - box, y - box, box * 2, box * 2);
  else ctx.fillRect(-50, -50, 99999, 99999);
  ctx.restore();
}

interface Layout {
  dir: number;
  sx: number;
  sy: number;
  room: number;
  baseR: number;
  gx: number;
  gy: number;
  rx: number;
  ry: number;
}

function computeLayout(W: number, H: number, anchor: { x: number; y: number }): Layout {
  const dir = anchor.x < W * 0.54 ? 1 : -1;
  const sx = clamp(anchor.x + dir * W * 0.055, W * 0.08, W * 0.92);
  const sy = clamp(anchor.y + H * 0.055, H * 0.28, H * 0.68);
  const room = Math.max(200, dir > 0 ? W - sx : sx);
  const baseR = Math.min(H * 0.155, Math.max(58, room * 0.29));
  const gx = sx + dir * room * 0.40;
  const gy = Math.min(H * 0.885, sy + H * 0.235);
  const rx = Math.min(W * 0.27, Math.max(110, room * 0.34));
  const ry = Math.min(H * 0.095, rx * 0.32);
  return { dir, sx, sy, room, baseR, gx, gy, rx, ry };
}

function craterGradient(ctx: CanvasRenderingContext2D, L: Layout, crescentX: number): CanvasGradient {
  const g = ctx.createLinearGradient(L.sx, 0, crescentX, L.sy);
  const nearWarm = L.dir > 0;
  g.addColorStop(0, nearWarm ? 'rgba(255,176,102,0.95)' : 'rgba(152,232,255,0.95)');
  g.addColorStop(0.34, nearWarm ? 'rgba(255,112,120,0.95)' : 'rgba(170,150,255,0.95)');
  g.addColorStop(0.62, 'rgba(255,96,214,0.95)');
  g.addColorStop(1, nearWarm ? 'rgba(136,232,255,0.95)' : 'rgba(255,166,88,0.95)');
  return g;
}

/* ── Ground crater, cracks and launched rock ───────────────────────── */

function drawGround(
  ctx: CanvasRenderingContext2D, H: number, L: Layout,
  data: FuryData, t: number, master: number, crescentX: number,
): void {
  const env = master * ss(t, 0.12, 0.26) * (1 - ss(t, 1.62, 2.2));
  if (env < 0.01) return;
  const { gx, gy, rx, ry, seed } = { ...L, seed: data.seed };
  const grad = craterGradient(ctx, L, crescentX);
  const flick = 0.78 + 0.22 * Math.sin(t * 21 + seed * 0.001);

  ctx.save();
  // Dark blast crater floor.
  ctx.save();
  ctx.translate(gx, gy);
  ctx.scale(1, ry / rx);
  const floor = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx * 1.06);
  floor.addColorStop(0, rgba([2, 3, 8], 0.86 * env));
  floor.addColorStop(0.62, rgba([7, 5, 16], 0.72 * env));
  floor.addColorStop(0.88, rgba([14, 8, 24], 0.42 * env));
  floor.addColorStop(1, rgba([10, 6, 18], 0));
  ctx.fillStyle = floor;
  ctx.beginPath();
  ctx.arc(0, 0, rx * 1.08, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Subsurface fiery haze under the crust, stronger on the hot side.
  additiveGlow(ctx, gx - L.dir * rx * 0.42, gy + ry * 0.12, rx * 0.62, [
    [0, rgba(MAGENTA, 0.10 * env)],
    [0.55, rgba(VIOLET, 0.07 * env)],
    [1, rgba(VIOLET, 0)],
  ], rx * 1.4);
  additiveGlow(ctx, gx + L.dir * rx * 0.42, gy + ry * 0.12, rx * 0.62, [
    [0, rgba(ORANGE, 0.16 * env * flick)],
    [0.55, rgba(GOLD, 0.07 * env)],
    [1, rgba(ORANGE, 0)],
  ], rx * 1.4);

  // Jagged rim polygon.
  const rim: [number, number][] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * TAU;
    const jag = 1 + 0.055 * Math.sin(a * 7 + seed * 0.001) + 0.035 * Math.sin(a * 13 + 1.7) + 0.02 * Math.sin(a * 23 + 4.2);
    rim.push([Math.cos(a) * rx * jag, Math.sin(a) * ry * jag]);
  }
  const traceRim = (scale: number, dy: number) => {
    ctx.beginPath();
    for (let i = 0; i < rim.length; i++) {
      const x = gx + rim[i][0] * scale;
      const y = gy + dy + rim[i][1] * scale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  // Outer glow stroke + crisp rim + inner lip.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = grad;
  traceRim(1.015, 0);
  ctx.globalAlpha = 0.20 * env * flick;
  ctx.lineWidth = Math.max(8, H * 0.018);
  ctx.stroke();
  ctx.globalAlpha = 0.75 * env;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  traceRim(0.84, ry * 0.03);
  ctx.globalAlpha = 0.42 * env;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // Radial cracks crawling out of the crater and web cracks inside it.
  const crackCount = 18;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = grad;
    ctx.beginPath();
    for (let k = 0; k < crackCount; k++) {
      const a = (k / crackCount) * TAU + Math.sin(k * 17.3 + seed * 0.001) * 0.16;
      const startR = 0.92 + hash01(k * 3.1 + seed * 0.001) * 0.08;
      const reach = startR + 0.22 + hash01(k * 7.7 + 1.3) * 0.42;
      const segs = 5;
      let px = gx + Math.cos(a) * rx * startR;
      let py = gy + Math.sin(a) * ry * startR;
      ctx.moveTo(px, py);
      for (let s = 1; s <= segs; s++) {
        const rr = startR + (reach - startR) * (s / segs);
        const wobble = (hash01(k * 13.1 + s * 5.7 + seed * 0.001) - 0.5) * 0.18;
        const aa = a + wobble + (s % 2 === 0 ? 0.045 : -0.045);
        px = gx + Math.cos(aa) * rx * rr;
        py = gy + Math.sin(aa) * ry * rr;
        ctx.lineTo(px, py);
      }
    }
    for (let k = 0; k < 7; k++) {
      const a = hash01(k * 4.9 + seed * 0.001) * TAU;
      const reach = 0.45 + hash01(k * 8.3) * 0.42;
      let px = gx + Math.cos(a) * rx * 0.12;
      let py = gy + Math.sin(a) * ry * 0.12;
      ctx.moveTo(px, py);
      for (let s = 1; s <= 3; s++) {
        const aa = a + (hash01(k * 11.1 + s * 3.3) - 0.5) * 0.42;
        const rr = reach * (s / 3);
        px = gx + Math.cos(aa) * rx * rr;
        py = gy + Math.sin(aa) * ry * rr;
        ctx.lineTo(px, py);
      }
    }
    if (pass === 0) {
      ctx.globalAlpha = 0.20 * env * flick;
      ctx.lineWidth = Math.max(7, H * 0.016);
      ctx.stroke();
    } else {
      ctx.globalAlpha = 0.86 * env;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.strokeStyle = rgba(WHITE, 0.42 * env);
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
  ctx.restore();

  // Rock plates thrown up from the rim.
  for (const c of data.chunks) {
    const k = clamp01((t - 0.17 - c.delay) / 1.08);
    if (k <= 0) continue;
    const px0 = gx + Math.cos(c.angle) * rx * c.rf;
    const py0 = gy + Math.sin(c.angle) * ry * c.rf;
    const outward = easeOutCubic(k);
    const x = px0 + Math.cos(c.angle) * rx * 0.16 * outward;
    const y = py0 + Math.sin(c.angle) * ry * 0.22 * outward - Math.sin(Math.PI * clamp01(k * 1.06)) * H * 0.055 * c.lift + k * k * H * 0.015;
    const rot = c.rot + c.spin * k;
    const size = c.size * H * (0.72 + 0.4 * outward);
    const fade = (1 - ss(k, 0.78, 1)) * env;
    if (fade <= 0.01) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < c.pts.length; i++) {
      const a = (i / c.pts.length) * TAU + hash01(i * 3.3 + c.rot) * 0.4;
      const r = size * c.pts[i] * 0.62;
      const qx = Math.cos(a) * r;
      const qy = Math.sin(a) * r * 0.78;
      if (i === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
    }
    ctx.closePath();
    ctx.fillStyle = rgba([7, 7, 14], 0.92 * fade);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = c.color === 1 ? rgba(ORANGE, 0.86 * fade) : c.color === 2 ? rgba(CYAN, 0.8 * fade) : rgba(VIOLET, 0.62 * fade);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/* ── Plasma beam + filaments + wave rings ──────────────────────────── */

function drawBeam(
  ctx: CanvasRenderingContext2D, H: number, L: Layout,
  data: FuryData, t: number, master: number, impact: number, crescentX: number, cy: number, R: number,
): void {
  const env = master * ss(t, 0.06, 0.22) * (1 - ss(t, 1.28, 1.98));
  if (env < 0.015) return;
  const dxC = (crescentX - L.sx) * L.dir;
  const length = dxC - R * 0.05;
  if (length < 20) return;
  const hS = H * 0.021;
  const hC = R * 0.70;
  const hh = (x: number) => hS + (hC - hS) * Math.pow(clamp01(x / length), 0.62);
  const alpha = env * (0.58 + 0.34 * impact);

  ctx.save();
  ctx.translate(L.sx, L.sy);
  ctx.scale(L.dir, 1);
  ctx.globalCompositeOperation = 'lighter';
  // Clip the stream against the crescent's concave inner disk so the beam
  // hugs the curved rim instead of showing a blunt end inside the hole.
  ctx.beginPath();
  ctx.rect(-H * 2, -H * 3, H * 8, H * 6);
  ctx.arc(dxC - R * 0.30, cy - L.sy, R * 0.86, 0, TAU);
  ctx.clip('evenodd');

  const grad = ctx.createLinearGradient(0, 0, length, 0);
  grad.addColorStop(0, rgba(WARM, 0.95));
  grad.addColorStop(0.14, rgba(PINK, 0.86));
  grad.addColorStop(0.36, rgba(MAGENTA, 0.72));
  grad.addColorStop(0.58, rgba(VIOLET, 0.62));
  grad.addColorStop(0.80, rgba(BLUE, 0.68));
  grad.addColorStop(1, rgba(ICE, 0.9));

  const traceBeam = (scale: number, wobble: number, speed: number, phase: number) => {
    const steps = 26;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = (length * i) / steps;
      const s = i / steps;
      const y = -(hh(x) * scale + Math.sin(x * 0.052 + t * speed + phase) * wobble * s);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = steps; i >= 0; i--) {
      const x = (length * i) / steps;
      const s = i / steps;
      const y = hh(x) * scale + Math.sin(x * 0.061 - t * (speed * 0.84) + phase * 1.7) * wobble * s;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  // Wide soft halo.
  traceBeam(2.1, H * 0.012, 7, 0.4);
  ctx.globalAlpha = alpha * 0.28;
  ctx.fillStyle = grad;
  ctx.fill();

  // Prismatic side fans.
  for (let side = -1; side <= 1; side += 2) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(length * 1.02, side * hC * 1.02);
    ctx.lineTo(length * 1.02, side * hC * 0.58);
    ctx.closePath();
    ctx.fillStyle = side < 0 ? rgba(MAGENTA, 0.13) : rgba(CYAN, 0.13);
    ctx.fill();
  }

  // Main plasma envelope.
  traceBeam(1, H * 0.006, 11, 1.3);
  ctx.globalAlpha = alpha * 0.52;
  ctx.fillStyle = grad;
  ctx.fill();

  // White-hot core.
  traceBeam(0.30, H * 0.0022, 14, 2.2);
  const core = ctx.createLinearGradient(0, 0, length, 0);
  core.addColorStop(0, rgba(WHITE, 0.88));
  core.addColorStop(0.35, rgba(WARM, 0.8));
  core.addColorStop(0.72, rgba(ICE, 0.52));
  core.addColorStop(1, rgba(ICE, 0.34));
  ctx.globalAlpha = alpha * 0.72;
  ctx.fillStyle = core;
  ctx.fill();

  // Energised filaments weaving through the beam.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const f of data.filaments) {
    const col = FILAMENT_COLORS[f.colorIdx % FILAMENT_COLORS.length];
    const pts: [number, number][] = [];
    const steps = 30;
    for (let i = 0; i <= steps; i++) {
      const x = (length * i) / steps;
      const s = i / steps;
      const base = f.y * hh(x) * 0.94;
      const wob = Math.sin(x * f.freq + t * f.speed + f.phase) * f.amp * (0.28 + 0.72 * s)
        + Math.sin(x * f.freq * 2.1 - t * f.speed * 0.6 + f.phase * 1.9) * f.amp * 0.32 * f.second;
      pts.push([x, base + wob]);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    // Outer glow pass + inner core pass.
    ctx.globalAlpha = alpha * f.alpha * 0.14;
    ctx.strokeStyle = rgba(col, 1);
    ctx.lineWidth = f.width * 4.2;
    ctx.stroke();
    ctx.globalAlpha = alpha * f.alpha * 0.72;
    ctx.lineWidth = f.width;
    ctx.stroke();
  }

  // Ring pulses racing down the beam toward the crescent.
  for (const r of data.rings) {
    const ph = mod(t * r.speed + r.offset, 1);
    const x = length * (0.06 + 0.90 * ph);
    if (x > length * 0.97) continue;
    const ry = hh(x) * (1.02 + 0.16 * Math.sin(ph * 5));
    const rx = Math.max(4, R * (0.035 + 0.075 * ph));
    const col = r.colorIdx === 0 ? WHITE : r.colorIdx === 1 ? CYAN : PINK;
    ctx.beginPath();
    ctx.ellipse(x, 0, rx, Math.max(2, ry), 0, 0, TAU);
    ctx.globalAlpha = alpha * (1 - ph) * 0.66;
    ctx.strokeStyle = rgba(col, 0.9);
    ctx.lineWidth = r.width;
    ctx.stroke();
  }

  ctx.restore();
}

/* ── Prism crescent shockwave ──────────────────────────────────────── */

function crescentPath(ctx: CanvasRenderingContext2D, R: number): void {
  const tipX = -0.584 * R;
  const tipY = 0.812 * R;
  const aOuter = Math.atan2(tipY, tipX);
  const aInner = Math.atan2(tipY, tipX + 0.30 * R);
  ctx.beginPath();
  ctx.arc(0, 0, R, -aOuter, aOuter);
  ctx.arc(-0.30 * R, 0, 0.86 * R, aInner, -aInner, true);
  ctx.closePath();
}

function drawCrescent(
  ctx: CanvasRenderingContext2D, L: Layout, data: FuryData,
  t: number, master: number, impact: number, crescentX: number, cy: number, R: number,
): void {
  const alpha = master * ss(t, 0.015, 0.11) * (0.76 + 0.24 * impact);
  if (alpha < 0.01) return;
  ctx.save();
  ctx.translate(crescentX, cy);
  ctx.scale(L.dir, 1);
  ctx.globalCompositeOperation = 'lighter';
  const flick = Math.floor(t * 26);

  // Soft bloom hugging the leading ridge (kept off the inner cavity so the
  // plasma core below reads with depth instead of a flat blue disc).
  additiveGlow(ctx, R * 0.34, 0, R * 2.35, [
    [0, rgba(ICE, 0.24 * alpha)],
    [0.32, rgba(CYAN, 0.13 * alpha)],
    [0.62, rgba(BLUE, 0.06 * alpha)],
    [1, rgba(BLUE, 0)],
  ], R * 2.6);

  // Inner plasma vortex filling the concave cavity.
  ctx.save();
  ctx.beginPath();
  ctx.arc(-0.30 * R, 0, 0.86 * R, 0, TAU);
  ctx.clip();
  const pv = ctx.createRadialGradient(-0.98 * R, 0, R * 0.02, -0.30 * R, 0, R * 1.08);
  pv.addColorStop(0, rgba(WHITE, 0.78 * alpha));
  pv.addColorStop(0.14, rgba(ICE, 0.62 * alpha));
  pv.addColorStop(0.30, rgba(CYAN, 0.40 * alpha));
  pv.addColorStop(0.52, rgba(BLUE, 0.34 * alpha));
  pv.addColorStop(0.76, rgba(VIOLET, 0.26 * alpha));
  pv.addColorStop(1, rgba([22, 28, 82], 0.20 * alpha));
  ctx.fillStyle = pv;
  ctx.fillRect(-R * 1.3, -R, R * 2.2, R * 2);
  // Swirl filaments curling around the beam contact point.
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const rot = t * (1.5 + i * 0.22) * (i % 2 === 0 ? 1 : -1) + i * 1.37;
    const rr = R * (0.34 + i * 0.085);
    const span = 1.05 + i * 0.12;
    ctx.beginPath();
    ctx.arc(-0.72 * R, 0, rr, rot, rot + span);
    ctx.globalAlpha = alpha * (0.34 - i * 0.038);
    ctx.strokeStyle = rgba(i % 2 === 0 ? ICE : CYAN, 0.9);
    ctx.lineWidth = Math.max(1.2, R * (0.018 - i * 0.0016));
    ctx.stroke();
  }
  // Bright contact bloom where the beam bites into the rim.
  additiveGlow(ctx, -0.98 * R, 0, R * 0.9, [
    [0, rgba(WHITE, 0.62 * alpha)],
    [0.35, rgba(ICE, 0.34 * alpha)],
    [1, rgba(CYAN, 0)],
  ], R * 1.1);
  ctx.restore();

  // Prism dispersion rings spiralling behind the leading edge.
  ctx.lineCap = 'round';
  const rings: [number, Rgb, number, number][] = [
    [1.05, BLUE, 0.10, 0.52],
    [1.115, VIOLET, 0.085, 0.48],
    [1.185, MAGENTA, 0.075, 0.44],
    [1.26, ORANGE, 0.06, 0.34],
    [1.34, PINK, 0.042, 0.24],
  ];
  for (let i = 0; i < rings.length; i++) {
    const [rad, col, w, a] = rings[i];
    const span = 1.72 - i * 0.05 + Math.sin(t * 1.8 + i) * 0.03;
    ctx.beginPath();
    ctx.arc(0, 0, R * rad * (1 + 0.012 * Math.sin(t * 3.1 + i)), -span, span);
    ctx.globalAlpha = alpha * a;
    ctx.strokeStyle = rgba(col, 1);
    ctx.lineWidth = Math.max(1.2, R * w);
    ctx.stroke();
  }

  // Halo silhouettes behind the body.
  for (const [scale, a] of [[1.14, 0.10], [1.07, 0.17]] as [number, number][]) {
    ctx.save();
    ctx.scale(scale, scale);
    crescentPath(ctx, R);
    ctx.fillStyle = rgba(BLUE, a * alpha);
    ctx.fill();
    ctx.restore();
  }

  // Main crescent body with prism gradient.
  const gradX = ctx.createLinearGradient(-0.30 * R, 0, R, 0);
  gradX.addColorStop(0, rgba(VIOLET, 0.92));
  gradX.addColorStop(0.22, rgba(BLUE, 0.94));
  gradX.addColorStop(0.52, rgba(CYAN, 0.82));
  gradX.addColorStop(0.78, rgba([102, 168, 255], 0.68));
  gradX.addColorStop(1, rgba([150, 208, 255], 0.56));
  ctx.save();
  ctx.globalAlpha = alpha;
  crescentPath(ctx, R);
  ctx.fillStyle = gradX;
  ctx.fill();
  // Pink/violet tips clipped inside the body.
  ctx.clip();
  const gradY = ctx.createLinearGradient(0, -R, 0, R);
  gradY.addColorStop(0, rgba(PINK, 0.62));
  gradY.addColorStop(0.28, rgba(MAGENTA, 0.16));
  gradY.addColorStop(0.5, rgba(MAGENTA, 0));
  gradY.addColorStop(0.72, rgba(MAGENTA, 0.16));
  gradY.addColorStop(1, rgba(VIOLET, 0.62));
  ctx.fillStyle = gradY;
  ctx.fillRect(-R * 0.4, -R * 1.1, R * 1.6, R * 2.2);
  ctx.restore();

  // White-hot leading ridge.
  ctx.save();
  ctx.scale(0.845, 0.845);
  ctx.translate(R * 0.04, 0);
  crescentPath(ctx, R);
  ctx.globalAlpha = alpha * (0.28 + 0.16 * impact);
  ctx.fillStyle = rgba(WHITE, 0.92);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.scale(0.73, 0.73);
  ctx.translate(R * 0.03, 0);
  crescentPath(ctx, R);
  ctx.globalAlpha = alpha * 0.10;
  ctx.fillStyle = rgba(ICE, 0.9);
  ctx.fill();
  ctx.restore();

  // Crisp rim highlight.
  crescentPath(ctx, R);
  ctx.globalAlpha = alpha * 0.9;
  ctx.strokeStyle = rgba(WHITE, 0.92);
  ctx.lineWidth = Math.max(1.2, R * 0.016);
  ctx.stroke();

  // Electric crackle crawling over the crescent.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const b of data.bolts) {
    const pts: [number, number][] = [];
    const segs = 9;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = b.center + (u - 0.5) * b.span * 2;
      const jitter = (hash01(flick * 0.73 + b.seed + i * 4.7) - 0.5) * 2 * (0.10 + 0.14 * Math.sin(u * Math.PI));
      const rad = R * b.radius * (1 + jitter);
      pts.push([Math.cos(ang) * rad, Math.sin(ang) * rad]);
    }
    const col = b.colorIdx === 0 ? ICE : b.colorIdx === 1 ? CYAN : WHITE;
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.globalAlpha = alpha * (pass === 0 ? 0.22 : 0.88);
      ctx.strokeStyle = rgba(pass === 0 ? CYAN : col, 1);
      ctx.lineWidth = b.width * (pass === 0 ? 4.6 : 1);
      ctx.stroke();
    }
  }

  // Motif: tiny prism glints drifting off the tips.
  for (let i = 0; i < 14; i++) {
    const h = hash01(i * 7.3 + data.seed * 0.001);
    const side = i % 2 === 0 ? -1 : 1;
    const drift = mod(t * (0.5 + h * 0.8) + h, 1);
    const gx = (-0.45 + drift * 1.2) * R;
    const gy = side * (0.84 + drift * 0.35) * R * (0.7 + h * 0.2);
    const col = i % 3 === 0 ? PINK : i % 3 === 1 ? CYAN : WHITE;
    ctx.globalAlpha = alpha * (1 - drift) * 0.9;
    ctx.fillStyle = rgba(col, 0.9);
    ctx.beginPath();
    ctx.arc(gx, gy, Math.max(1, R * 0.016 * (1 - drift * 0.5)), 0, TAU);
    ctx.fill();
  }

  ctx.restore();
}

/* ── Ignition source flare ─────────────────────────────────────────── */

function drawSource(
  ctx: CanvasRenderingContext2D, L: Layout, data: FuryData, t: number, IN: number,
  master: number, post: number,
): void {
  const { sx, sy } = L;
  const pre = clamp01(t / IN);
  const env = master * (t < IN
    ? ss(t, 0, 0.09) * (0.38 + 0.62 * pre)
    : 0.46 * Math.exp(-Math.max(0, post) * 0.85) + 0.54 * Math.exp(-Math.max(0, post) * 2.6));
  if (env < 0.01) return;
  const flick = 0.82 + 0.18 * Math.sin(t * 34) * Math.sin(t * 17.3);
  const pulse = 0.55 + 0.45 * pre;

  // Magenta/orange atmospheric spill.
  additiveGlow(ctx, sx, sy, Math.max(90, L.baseR * 2.4), [
    [0, rgba(PINK, 0.28 * env)],
    [0.35, rgba(MAGENTA, 0.14 * env)],
    [1, rgba(MAGENTA, 0)],
  ], 99999);
  additiveGlow(ctx, sx, sy, Math.max(80, L.baseR * 1.6), [
    [0, rgba(WARM, 0.68 * env * pulse)],
    [0.34, rgba(ORANGE, 0.42 * env * pulse)],
    [1, rgba(ORANGE, 0)],
  ], 99999);
  additiveGlow(ctx, sx, sy, Math.max(38, L.baseR * 0.44), [
    [0, rgba(WHITE, 0.86 * env)],
    [0.45, rgba(WARM, 0.6 * env)],
    [1, rgba(GOLD, 0)],
  ], 99999);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  // Star rays, slowly breathing.
  for (const ray of data.rays) {
    const a = ray.angle + Math.sin(t * 1.3 + ray.phase) * 0.05;
    const len = L.baseR * (0.55 + ray.length) * (0.55 + 0.7 * pulse);
    const w = L.baseR * ray.width * (0.7 + 0.5 * pulse);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const px = -sin;
    const py = cos;
    ctx.beginPath();
    ctx.moveTo(sx + cos * L.baseR * 0.03, sy + sin * L.baseR * 0.03);
    ctx.lineTo(sx + cos * len - px * w, sy + sin * len - py * w);
    ctx.lineTo(sx + cos * len + px * w, sy + sin * len + py * w);
    ctx.closePath();
    ctx.fillStyle = rgba(ray.warm ? WARM : ICE, env * flick * (0.16 + 0.2 * hash01(ray.phase)));
    ctx.fill();
  }

  // Anamorphic lens streaks.
  const streak = (ang: number, len: number, thick: number, col: Rgb, a: number) => {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(ang);
    const lg = ctx.createLinearGradient(-len, 0, len, 0);
    lg.addColorStop(0, rgba(col, 0));
    lg.addColorStop(0.28, rgba(col, a * 0.28));
    lg.addColorStop(0.5, rgba(WHITE, a));
    lg.addColorStop(0.72, rgba(col, a * 0.28));
    lg.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = lg;
    ctx.fillRect(-len, -thick * 0.5, len * 2, thick);
    ctx.restore();
  };
  streak(0, Math.max(160, L.room * 0.36), Math.max(2.4, L.baseR * 0.034), ORANGE, 0.85 * env);
  streak(Math.PI * 0.5, L.baseR * 1.15, Math.max(1.8, L.baseR * 0.02), WARM, 0.62 * env);
  streak(-0.42, L.baseR * 1.5, Math.max(1.4, L.baseR * 0.014), PINK, 0.38 * env);
  streak(0.5, L.baseR * 1.2, Math.max(1.2, L.baseR * 0.012), CYAN, 0.32 * env);

  // Impact rings expanding from the ignition point.
  if (post >= 0) {
    for (let k = 0; k < 2; k++) {
      const local = post - k * 0.07;
      if (local < 0 || local > 0.62) continue;
      const p = local / 0.62;
      const rad = L.baseR * (0.18 + 1.9 * easeOutCubic(p));
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, TAU);
      ctx.strokeStyle = rgba(k === 0 ? WHITE : WARM, 0.72 * Math.pow(1 - p, 2) * env);
      ctx.lineWidth = Math.max(1.5, (1 - p) * L.baseR * 0.05);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ── Flying sparks, beam motes and bokeh dust ──────────────────────── */

function starPoint(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const rr = k % 2 === 0 ? r : r * 0.22;
    const px = Math.cos(a) * rr;
    const py = Math.sin(a) * rr;
    if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D, W: number, H: number, L: Layout, data: FuryData,
  t: number, master: number, crescentX: number, cy: number, R: number,
): void {
  const fade = master * (1 - ss(t, 1.55, 2.2));
  if (fade < 0.01) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Soft bokeh dust hanging in the air.
  for (const b of data.bokeh) {
    const x = mod(b.nx + t * b.driftX + Math.sin(t * 0.6 + b.phase) * 0.012, 1.1) - 0.05;
    const y = mod(b.ny + t * b.driftY, 1.1) - 0.05;
    const r = b.size * Math.min(W, H) * (0.85 + 0.15 * Math.sin(t * 1.4 + b.phase));
    const px = x * W;
    const py = y * H;
    const col = b.colorIdx === 0 ? ORANGE : b.colorIdx === 1 ? VIOLET : b.colorIdx === 2 ? CYAN : PINK;
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, rgba(col, b.alpha * fade));
    g.addColorStop(0.55, rgba(col, b.alpha * 0.45 * fade));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  }

  // Sparks streaming along the beam corridor.
  const beamEnv = fade * ss(t, 0.08, 0.22) * (1 - ss(t, 1.25, 1.95));
  if (beamEnv > 0.01) {
    const dir = L.dir;
    const travel = L.room * 0.74;
    for (const s of data.stars) {
      const ph = mod(s.u + t * s.speed * 0.55, 1);
      const x = L.sx + dir * travel * (0.03 + 0.95 * ph);
      const y = L.sy + s.v * H * 0.085 + Math.sin(t * 3 + s.phase) * H * 0.012;
      const col = SPARK_COLORS[s.colorIdx % SPARK_COLORS.length];
      const tw = 0.45 + 0.55 * Math.abs(Math.sin(t * 4.5 + s.phase));
      const a = beamEnv * tw;
      const stretch = s.len * (0.5 + 0.8 * s.speed);
      ctx.strokeStyle = rgba(col, 0.62 * a);
      ctx.lineWidth = Math.max(1, s.size * 0.72);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - dir * stretch, y - s.v * stretch * 0.06);
      ctx.stroke();
      if (s.size > 2.0) {
        ctx.fillStyle = rgba(WHITE, 0.8 * a);
        starPoint(ctx, x, y, s.size * 1.5, t * 0.7 + s.phase);
      }
    }
  }

  // Source + crescent sparks.
  const sparkEnv = fade * ss(t, 0.07, 0.16) * (1 - ss(t, 1.3, 2.0));
  if (sparkEnv > 0.01) {
    for (const sp of data.sparks) {
      if (sp.source === 0) {
        const age = t - 0.08 - sp.delay;
        if (age <= 0) continue;
        const k = clamp01(age / sp.life);
        if (k >= 1) continue;
        const dist = sp.speed * H * (0.16 + 0.84 * Math.pow(k, 0.82));
        const dx = Math.cos(sp.angle);
        const dy = Math.sin(sp.angle) * 0.78 - 0.05;
        const x = L.sx + dx * dist * 1.25;
        const y = L.sy + dy * dist;
        const a = sparkEnv * Math.pow(1 - k, 0.7) * ss(k, 0, 0.08);
        if (a < 0.01) continue;
        const col = SPARK_COLORS[sp.colorIdx % 4];
        const tail = sp.streak * (0.4 + 0.8 * k);
        ctx.strokeStyle = rgba(col, 0.8 * a);
        ctx.lineWidth = Math.max(1, sp.size * 0.8);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - dx * tail, y - dy * tail);
        ctx.stroke();
        ctx.fillStyle = rgba(sp.colorIdx === 3 ? WHITE : WARM, 0.95 * a);
        if (sp.star) starPoint(ctx, x, y, sp.size * 2.0, t * 2.1 + sp.angle);
        else {
          ctx.beginPath();
          ctx.arc(x, y, Math.max(0.8, sp.size * 0.72), 0, TAU);
          ctx.fill();
        }
      } else {
        const phi = sp.startAngle ?? 0;
        const age = t - 0.16 - sp.delay * 0.7;
        if (age <= 0) continue;
        const k = clamp01(age / sp.life);
        if (k >= 1) continue;
        const rf = sp.radiusFactor ?? 1;
        const originX = crescentX + L.dir * Math.cos(phi) * R * rf;
        const originY = cy + Math.sin(phi) * R * rf;
        const outX = L.dir * (0.55 + Math.cos(phi) * 0.55);
        const outY = Math.sin(phi) * 0.9;
        const dist = sp.speed * H * Math.pow(k, 0.78);
        const x = originX + outX * dist * 1.15;
        const y = originY + outY * dist;
        const a = sparkEnv * Math.pow(1 - k, 0.72) * ss(k, 0, 0.08);
        if (a < 0.01) continue;
        const col = SPARK_COLORS[4 + (sp.colorIdx % 5)];
        ctx.strokeStyle = rgba(col, 0.78 * a);
        ctx.lineWidth = Math.max(1, sp.size * 0.72);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - outX * sp.streak * 0.8, y - outY * sp.streak * 0.8);
        ctx.stroke();
        if (sp.star) {
          ctx.fillStyle = rgba(sp.colorIdx === 4 ? WHITE : ICE, 0.95 * a);
          starPoint(ctx, x, y, sp.size * 1.9, t * 1.8 + phi);
        } else {
          ctx.fillStyle = rgba(ICE, 0.9 * a);
          ctx.beginPath();
          ctx.arc(x, y, Math.max(0.7, sp.size * 0.65), 0, TAU);
          ctx.fill();
        }
      }
    }
  }
  ctx.restore();
}

/* ── Compose one frame ─────────────────────────────────────────────── */

/* ── Anime anger vein mark floating beside the head ─────────────────── */

function drawAngerMark(
  ctx: CanvasRenderingContext2D, anchor: { x: number; y: number }, H: number,
  t: number, master: number,
): void {
  const alpha = master * ss(t, 0.03, 0.14) * (1 - ss(t, 1.42, 2.02));
  if (alpha < 0.01) return;
  const popT = clamp01((t - 0.03) / 0.20);
  const back = 1 + 2.2 * Math.pow(popT - 1, 3) + 1.2 * Math.pow(popT - 1, 2);
  const scale = (popT < 1 ? back : 1) * (1 + 0.05 * Math.sin(t * 19));
  const x = anchor.x + H * 0.052;
  const y = anchor.y - H * 0.205 - Math.max(0, t - 0.2) * H * 0.008;
  const s = H * 0.024 * scale;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.18 + Math.sin(t * 9) * 0.05);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < 4; k++) {
      ctx.save();
      ctx.rotate((k * Math.PI) / 2);
      ctx.beginPath();
      ctx.moveTo(s * 0.92, s * 0.16);
      ctx.quadraticCurveTo(s * 0.48, s * 0.34, s * 0.44, s * 0.88);
      ctx.strokeStyle = pass === 0 ? rgba([92, 10, 42], 0.55 * alpha) : rgba([255, 42, 78], 0.96 * alpha);
      ctx.lineWidth = s * (pass === 0 ? 0.62 : 0.36);
      ctx.stroke();
      ctx.restore();
    }
  }
  // Hot white glint in the center of the mark.
  const gl = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.5);
  gl.addColorStop(0, rgba([255, 236, 236], 0.9 * alpha));
  gl.addColorStop(0.45, rgba([255, 92, 110], 0.42 * alpha));
  gl.addColorStop(1, rgba([255, 40, 70], 0));
  ctx.fillStyle = gl;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.5, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Rising steam puffs on both sides of the head.
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = mod((t - 0.06) * (0.55 + i * 0.06) + i * 0.27, 1);
    if (t < 0.06) continue;
    const px = anchor.x + side * (H * 0.095 + ph * H * 0.028) - H * 0.012;
    const py = anchor.y - H * 0.225 - ph * H * 0.085;
    const r = H * (0.016 + ph * 0.020);
    const a = alpha * Math.sin(ph * Math.PI) * 0.42;
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, rgba([255, 214, 210], a));
    g.addColorStop(0.6, rgba([255, 150, 160], a * 0.5));
    g.addColorStop(1, rgba([255, 120, 140], 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  }
}

function renderFrame(
  ctx: CanvasRenderingContext2D, W: number, H: number, data: FuryData,
  anchor: { x: number; y: number }, t: number, duration: number,
): void {
  ctx.clearRect(0, 0, W, H);
  const IN = 0.27;
  const out = 1 - ss(t, duration - 0.62, duration - 0.05);
  const master = ss(t, 0, 0.04) * out;
  if (master <= 0.001) return;

  const pre = clamp01(t / IN);
  const post = t - IN;
  const impact = post >= 0 ? Math.exp(-post * 4.6) : 0;
  const flash = post >= 0 ? Math.min(0.92, Math.exp(-post * 20)) : 0;
  const waveP = easeOutCubic(clamp01((t - 0.045) / 0.44));
  const settle = ss(t, 0.46, 1.1);
  const L = computeLayout(W, H, anchor);
  const cx = L.sx + L.dir * L.room * (0.05 + 0.505 * waveP + 0.028 * settle);
  const cy = L.sy - H * 0.028;
  const R = L.baseR * (0.5 + 0.5 * waveP + 0.035 * impact);
  const minDim = Math.min(W, H);

  // 1) Night wash + coloured ambience + vignette (unshaken).
  const wash = master * Math.min(0.60, 0.24 + 0.12 * pre + 0.12 * impact);
  ctx.fillStyle = rgba(DARK, wash);
  ctx.fillRect(0, 0, W, H);

  additiveGlow(ctx, L.sx, L.sy, Math.max(W, H) * 0.62, [
    [0, rgba(ORANGE, 0.20 * master * (0.5 + 0.5 * pre))],
    [0.42, rgba(MAGENTA, 0.09 * master)],
    [1, rgba(VIOLET, 0)],
  ], 99999);
  additiveGlow(ctx, cx, cy, R * 3.8, [
    [0, rgba(BLUE, 0.30 * master * (0.35 + 0.65 * waveP))],
    [0.4, rgba(VIOLET, 0.18 * master)],
    [0.74, rgba(MAGENTA, 0.07 * master)],
    [1, rgba(VIOLET, 0)],
  ], 99999);
  additiveGlow(ctx, W * 0.18, H * 0.16, Math.max(W, H) * 0.55, [
    [0, rgba([48, 74, 170], 0.16 * master)],
    [1, rgba([30, 40, 110], 0)],
  ], 99999);

  const vig = ctx.createRadialGradient(L.sx, L.sy - H * 0.05, minDim * 0.22, L.sx, L.sy - H * 0.05, Math.hypot(W, H) * 0.62);
  vig.addColorStop(0, rgba([2, 3, 10], 0));
  vig.addColorStop(0.55, rgba([2, 3, 10], 0.24 * master));
  vig.addColorStop(1, rgba([1, 2, 7], 0.82 * master));
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  // 2) Shaken world layers.
  const shake = post >= 0 ? Math.exp(-post * 7.5) * H * 0.0095 : pre * H * 0.0014;
  ctx.save();
  if (shake > 0.03) ctx.translate(Math.sin(t * 121) * shake, Math.cos(t * 93) * shake * 0.68);

  drawGround(ctx, H, L, data, t, master, cx);
  drawBeam(ctx, H, L, data, t, master, impact, cx, cy, R);
  drawCrescent(ctx, L, data, t, master, impact, cx, cy, R);
  drawSource(ctx, L, data, t, IN, master, post);
  drawParticles(ctx, W, H, L, data, t, master, cx, cy, R);
  drawAngerMark(ctx, anchor, H, t, master);

  ctx.restore();

  // 3) Impact flash: white-out + prismatic bloom at the ignition.
  if (flash > 0.015 && post >= 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rgba(WHITE, flash * 0.06 * master);
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(L.sx, L.sy, 0, L.sx, L.sy, Math.max(W, H) * 0.6);
    g.addColorStop(0, rgba(WHITE, flash * 0.22));
    g.addColorStop(0.22, rgba(WARM, flash * 0.18));
    g.addColorStop(0.48, rgba(MAGENTA, flash * 0.09));
    g.addColorStop(1, rgba(VIOLET, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

/* ── Canvas controller ─────────────────────────────────────────────── */

export interface ClothFuryOptions {
  /** Total show length; 2350ms matches the charge + wave + linger timing. */
  durationMs?: number;
}

export class ClothFuryFx {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private W = 0;
  private H = 0;
  private scale = 1;
  private raf = 0;
  private startAt = 0;
  private duration = 2.35;
  private data: FuryData | null = null;
  private anchor = { x: 0, y: 0 };

  private ensure(): CanvasRenderingContext2D | null {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.className = 'lx-cloth-fury-fx';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = [
        'position:fixed', 'left:0', 'top:0', 'width:100%', 'height:100%',
        'pointer-events:none', 'z-index:2147483001', 'display:none', 'background:transparent',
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
    return this.ctx;
  }

  private clear(): void {
    if (this.ctx) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas?.width ?? 0, this.canvas?.height ?? 0);
    }
    if (this.canvas) this.canvas.style.display = 'none';
    this.data = null;
  }

  /** Fire the prism shockwave. `anchor` is the companion's screen position in CSS pixels. */
  play(anchor?: { x: number; y: number } | null, options?: ClothFuryOptions): void {
    if (typeof window === 'undefined') return;
    if (!this.ensure()) return;
    const W = this.W;
    const H = this.H;
    this.anchor = anchor
      ? { x: clamp(anchor.x, W * 0.05, W * 0.95), y: clamp(anchor.y, H * 0.12, H * 0.82) }
      : { x: W * 0.46, y: H * 0.42 };
    this.duration = clamp((options?.durationMs ?? 2350) / 1000, 1.2, 5);
    this.data = createData();
    this.startAt = performance.now();
    if (this.raf) cancelAnimationFrame(this.raf);

    const tick = (now: number) => {
      const ctx = this.ctx;
      const data = this.data;
      if (!ctx || !data) return;
      const t = Math.max(0, (now - this.startAt) / 1000);
      // Canvas may have been resized (window resize / monitor move) mid-play.
      const cw = Math.max(1, window.innerWidth || this.W);
      const ch = Math.max(1, window.innerHeight || this.H);
      if (cw !== this.W || ch !== this.H) {
        const c = this.ensure();
        if (c) c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
      }
      renderFrame(ctx, this.W, this.H, data, this.anchor, t, this.duration);
      if (t >= this.duration) {
        this.raf = 0;
        this.clear();
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.clear();
  }
}

export const clothFuryFx = new ClothFuryFx();

/** Convenience: fire the full-screen effect together with its dedicated background bang. */
export function playClothFury(anchor?: { x: number; y: number } | null, options?: ClothFuryOptions): void {
  clothFuryFx.play(anchor, options);
  fxMusic.playForAction('cloth-fury');
}
