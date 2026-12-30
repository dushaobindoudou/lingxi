type Kind = 'bubble' | 'spark' | 'confetti' | 'heart' | 'note' | 'ripple';

interface Part {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  max: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  wobble: number;
  seed: number;
}

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

const BUBBLE_COLORS = ['#7fc8f8', '#a9ddff', '#d6f1ff', '#9ec8ff', '#ffffff'];
const PARTY_COLORS = ['#6fbcf5', '#b9e3ff', '#ffd7e6', '#ffe3a1', '#a8e6d2', '#cdb6ff', '#ffffff'];
const HEART_COLORS = ['#ff8fb8', '#ffb3cf', '#ff6f9f', '#ffe0ec'];

export class Fx {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private parts: Part[] = [];
  enabled = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    this.ctx = ctx;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  get size(): { w: number; h: number } {
    return { w: this.w, h: this.h };
  }

  private push(p: Part): void {
    if (!this.enabled) return;
    if (this.parts.length > 520) this.parts.shift();
    this.parts.push(p);
  }

  /** 泡泡：从指定点向上飘散。 */
  bubbles(x: number, y: number, n = 8, spread = 1): void {
    for (let i = 0; i < n; i++) {
      const size = rnd(7, 22) * spread;
      this.push({
        kind: 'bubble', x: x + rnd(-34, 34) * spread, y: y + rnd(-14, 14),
        vx: rnd(-26, 26), vy: rnd(-64, -22), g: -14,
        life: 0, max: rnd(1.6, 3.1), size, rot: 0, vr: 0,
        color: pick(BUBBLE_COLORS), wobble: rnd(0.4, 1), seed: rnd(0, TAU),
      });
    }
  }

  /** 从底部缓慢升起的泡泡（氛围）。 */
  ambientBubble(x: number, y: number): void {
    const size = rnd(6, 18);
    this.push({
      kind: 'bubble', x, y, vx: rnd(-10, 10), vy: rnd(-34, -16), g: -5,
      life: 0, max: rnd(4.2, 6.5), size, rot: 0, vr: 0,
      color: pick(BUBBLE_COLORS), wobble: rnd(0.5, 1.1), seed: rnd(0, TAU),
    });
  }

  /** 星光爆开。 */
  sparks(x: number, y: number, n = 12, colors: readonly string[] = PARTY_COLORS, power = 1): void {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, TAU), s = rnd(40, 210) * power;
      this.push({
        kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 20, g: 60,
        life: 0, max: rnd(0.5, 1.15), size: rnd(3, 9), rot: rnd(0, TAU), vr: rnd(-3, 3),
        color: pick(colors), wobble: 0, seed: 0,
      });
    }
  }

  /** 彩纸礼花。 */
  confetti(x: number, y: number, n = 24, power = 1): void {
    for (let i = 0; i < n; i++) {
      const a = rnd(-Math.PI * 0.92, -Math.PI * 0.08), s = rnd(120, 430) * power;
      this.push({
        kind: 'confetti', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 420,
        life: 0, max: rnd(1.5, 2.8), size: rnd(4, 9), rot: rnd(0, TAU), vr: rnd(-9, 9),
        color: pick(PARTY_COLORS), wobble: 0, seed: rnd(0.6, 1.4),
      });
    }
  }

  confettiRain(n = 60): void {
    for (let i = 0; i < n; i++) {
      this.push({
        kind: 'confetti', x: rnd(0, this.w), y: rnd(-this.h * 0.35, -10),
        vx: rnd(-40, 40), vy: rnd(80, 190), g: 60,
        life: 0, max: rnd(3.4, 5.4), size: rnd(5, 10), rot: rnd(0, TAU), vr: rnd(-6, 6),
        color: pick(PARTY_COLORS), wobble: rnd(20, 70), seed: rnd(0, TAU),
      });
    }
  }

  hearts(x: number, y: number, n = 10): void {
    for (let i = 0; i < n; i++) {
      const a = rnd(-Math.PI * 0.9, -Math.PI * 0.1), s = rnd(60, 200);
      this.push({
        kind: 'heart', x: x + rnd(-20, 20), y: y + rnd(-10, 10),
        vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 40,
        life: 0, max: rnd(1.2, 2.1), size: rnd(9, 18), rot: rnd(-0.3, 0.3), vr: rnd(-0.7, 0.7),
        color: pick(HEART_COLORS), wobble: 0, seed: 0,
      });
    }
  }

  notes(x: number, y: number, n = 5): void {
    for (let i = 0; i < n; i++) {
      this.push({
        kind: 'note', x: x + rnd(-30, 30), y: y + rnd(-16, 16),
        vx: rnd(10, 60), vy: rnd(-90, -40), g: -8,
        life: 0, max: rnd(1.6, 2.6), size: rnd(16, 26), rot: rnd(-0.3, 0.3), vr: rnd(-0.8, 0.8),
        color: pick(['#5fa8e8', '#8ec7f5', '#ffffff', '#ffd98a', '#e9b6d6']), wobble: 0, seed: rnd(0, TAU),
      });
    }
  }

  ripple(x: number, y: number, n = 2, color = '#bfe4ff'): void {
    for (let i = 0; i < n; i++) {
      this.push({
        kind: 'ripple', x, y, vx: 0, vy: 0, g: 0,
        life: -i * 0.22, max: 1.5, size: 24 + i * 10, rot: 0, vr: 0,
        color, wobble: 0, seed: 0,
      });
    }
  }

  clear(): void {
    this.parts.length = 0;
  }

  step(dt: number, time: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.parts.length) return;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life += dt;
      if (p.life < 0) continue;
      if (p.life >= p.max) {
        this.parts.splice(i, 1);
        continue;
      }
      const k = p.life / p.max;
      p.vy += p.g * dt;
      p.x += (p.vx + (p.kind === 'confetti' ? Math.sin(time * 0.004 + p.seed) * p.wobble : 0)) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.kind === 'bubble') p.x += Math.sin(time * 0.0025 + p.seed) * p.wobble * 16 * dt;
      const fade = p.kind === 'bubble' || p.kind === 'note'
        ? Math.min(1, k * 5) * Math.min(1, (1 - k) * 2.6)
        : Math.min(1, (1 - k) * 1.6);

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, fade));
      if (p.kind === 'bubble') this.drawBubble(ctx, p);
      else if (p.kind === 'spark') this.drawSpark(ctx, p);
      else if (p.kind === 'confetti') this.drawConfetti(ctx, p);
      else if (p.kind === 'heart') this.drawHeart(ctx, p);
      else if (p.kind === 'note') this.drawNote(ctx, p);
      else if (p.kind === 'ripple') this.drawRipple(ctx, p, k);
      ctx.restore();
    }
  }

  private drawBubble(ctx: CanvasRenderingContext2D, p: Part): void {
    const r = p.size * (0.7 + 0.3 * Math.min(1, p.life * 2.4));
    ctx.translate(p.x, p.y);
    ctx.globalAlpha *= 0.86;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = p.color + '26';
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.09);
    ctx.strokeStyle = '#ffffffd8';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.34, -r * 0.36, r * 0.2, 0, TAU);
    ctx.fillStyle = '#ffffffe6';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.4, r * 0.36, r * 0.12, 0, TAU);
    ctx.fillStyle = '#ffffff99';
    ctx.fill();
  }

  private drawSpark(ctx: CanvasRenderingContext2D, p: Part): void {
    const r = p.size * (1 - p.life / p.max * 0.45);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      const a2 = a + TAU / 8;
      const tip = i === 0 ? r * 1.25 : r;
      ctx.lineTo(Math.cos(a) * tip, Math.sin(a) * tip);
      ctx.lineTo(Math.cos(a2) * r * 0.3, Math.sin(a2) * r * 0.3);
    }
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();
  }

  private drawConfetti(ctx: CanvasRenderingContext2D, p: Part): void {
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(1, Math.cos(p.life * 10 * p.seed + p.seed));
    ctx.fillStyle = p.color;
    ctx.beginPath();
    const w = p.size, h = p.size * 0.58;
    ctx.roundRect(-w / 2, -h / 2, w, h, 1.6);
    ctx.fill();
  }

  private drawHeart(ctx: CanvasRenderingContext2D, p: Part): void {
    const s = p.size;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(s / 16, s / 16);
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-10, -2, -7, -10, 0, -4.6);
    ctx.bezierCurveTo(7, -10, 10, -2, 0, 5);
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();
  }

  private drawNote(ctx: CanvasRenderingContext2D, p: Part): void {
    ctx.translate(p.x + Math.sin(p.life * 3 + p.seed) * 8, p.y);
    ctx.rotate(p.rot);
    ctx.font = `${Math.round(p.size)}px Georgia, serif`;
    ctx.fillStyle = p.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.life < p.max * 0.5 ? '♪' : '♫', 0, 0);
  }

  private drawRipple(ctx: CanvasRenderingContext2D, p: Part, k: number): void {
    const r = p.size + k * 150;
    ctx.translate(p.x, p.y);
    ctx.globalAlpha *= (1 - k) * 0.75;
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * 0.26, 0, 0, TAU);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.2 - k * 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.72, r * 0.19, 0, 0, TAU);
    ctx.strokeStyle = '#ffffffcc';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}
