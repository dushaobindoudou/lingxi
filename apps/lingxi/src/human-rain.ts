// Camera-space rain droplets drawn on a lightweight 2D overlay above the WebGL
// canvas, ported 1:1 from upstream three/app/rain.ts (LcL-SilkAndShade).
// Mirrors the "雨滴设置" panel semantics:
//   density (0..200%), size (50..150%), speed (0..200%), trail (0..200%), wetness, highlight.

export interface RainParams {
  density: number;
  size: number;
  speed: number;
  trail: number;
  wet: number;
  highlight: number;
}

/** Read the six rain sliders from a Lingxi look state (percent -> ratio). */
export function rainParamsFromLooks(looks: {
  rainDensity?: string | number;
  rainSize?: string | number;
  rainSpeed?: string | number;
  rainTrail?: string | number;
  rainWetness?: string | number;
  rainHighlights?: string | number;
}): RainParams {
  const pick = (v: unknown, min: number, max: number) => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n)
      ? Math.min(max, Math.max(min, n)) / 100
      : 1;
  };
  return {
    density: pick(looks.rainDensity, 0, 200),
    size: pick(looks.rainSize, 50, 150),
    speed: pick(looks.rainSpeed, 0, 200),
    trail: pick(looks.rainTrail, 0, 200),
    wet: pick(looks.rainWetness, 0, 200),
    highlight: pick(looks.rainHighlights, 0, 200),
  };
}

export function rainEnabled(looks: { raindrops?: string | boolean } | null | undefined): boolean {
  const v = looks?.raindrops;
  return v === true || v === 'on' || v === 'true';
}

interface Lane {
  x: number;
  y: number;
  r: number;
  v: number;
  sway: number;
  big: boolean;
  speed: number;
  len: number;
}

export class RainOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private amount = 0;
  private params: RainParams = { density: 1, size: 1, speed: 1, trail: 1, wet: 1, highlight: 1 };
  private lanes: Lane[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;
  private dirty = false;
  private frame: { x: number; y: number; w: number; h: number } | null = null;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'rain-overlay';
    this.canvas.dataset.rainOverlay = '1';
    this.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.initLanes();
    this.resize();
  }

  private initLanes(): void {
    let seed = 9137;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    this.lanes = [];
    for (let i = 0; i < 46; i++) {
      this.lanes.push({
        x: rnd(),
        y: rnd() * 1.4 - 0.2,
        r: 0.62 + rnd() * 0.55,
        v: 0.55 + rnd() * 0.6,
        sway: rnd() * 6.28,
        big: rnd() < 0.22,
        speed: 0.55 + rnd() * 0.8,
        len: 0.6 + rnd() * 1.2,
      });
    }
  }

  resize(): void {
    if (typeof window === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.frame ? this.frame.w
      : (this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || window.innerWidth);
    const h = this.frame ? this.frame.h
      : (this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || window.innerHeight);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    this.dpr = dpr;
  }

  /** Pin the overlay to a pixel rectangle (desktop window: follow the fitted character box). */
  setFrame(x: number, y: number, w: number, h: number): void {
    this.frame = { x, y, w: Math.max(1, w), h: Math.max(1, h) };
    const s = this.canvas.style;
    s.right = 'auto';
    s.bottom = 'auto';
    s.left = `${x.toFixed(1)}px`;
    s.top = `${y.toFixed(1)}px`;
    s.width = `${Math.max(1, Math.round(w))}px`;
    s.height = `${Math.max(1, Math.round(h))}px`;
    this.resize();
  }

  setParams(p: RainParams): void {
    this.params = p;
  }

  update(dt: number, enabled: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.resize();
    const target = enabled ? 1 : 0;
    this.amount += (target - this.amount) * Math.min(1, dt * 4.2);
    if (this.amount < 0.004) {
      this.amount = 0;
      if (this.dirty) {
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.dirty = false;
      }
      return;
    }
    this.dirty = true;
    const dpr = this.dpr;
    const W = this.w;
    const H = this.h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const p = this.params;
    // Changing speed only rescales the flow rate: lane phases stay continuous.
    const density = p.density;
    const active = this.lanes.filter(
      (_, i) => i < Math.round(this.lanes.length * Math.min(1.6, Math.max(0, density))),
    );
    const scale = Math.min(W, H) / 900;
    // Wall clock keeps upstream's exact phase timing even when the page is throttled.
    const t = performance.now() * 0.001;
    const step = Math.min(0.1, Math.max(0, dt));
    for (const l of active) {
      l.y += step * l.speed * p.speed * 0.055 * (0.6 + l.r * 0.5);
      if (l.y > 1.22) l.y = -0.2;
      const x = (l.x + 0.025 * Math.sin(t * 0.7 + l.sway)) * W;
      const y = ((((l.y % 1.4) + 1.4) % 1.4) - 0.1) * H;
      const r = (l.big ? 15 : 7.5) * l.r * p.size * scale * 1.15;
      const length = (l.big ? 3.6 : 2.4) * l.len * p.trail * r;
      const a = this.amount;
      // trail (thin wet streak above the bead)
      if (p.trail > 0.01) {
        const grad = ctx.createLinearGradient(x, y - length, x, y);
        grad.addColorStop(0, 'rgba(190,235,255,0)');
        grad.addColorStop(0.55, `rgba(196,232,255,${0.1 * a})`);
        grad.addColorStop(1, `rgba(220,242,255,${0.22 * a})`);
        ctx.strokeStyle = grad;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1, r * (l.big ? 0.34 : 0.42));
        ctx.beginPath();
        ctx.moveTo(x, y - length);
        ctx.quadraticCurveTo(x + r * 0.25 * Math.sin(t + l.sway), y - length * 0.5, x, y);
        ctx.stroke();
      }
      // bead body: dark refracted rim + bright translucent center
      const g = ctx.createRadialGradient(x - r * 0.28, y - r * 0.34, r * 0.06, x, y, r);
      g.addColorStop(0, `rgba(240,250,255,${0.16 * a * Math.min(1.5, 0.7 + 0.5 * p.wet)})`);
      g.addColorStop(0.58, `rgba(150,205,245,${0.055 * a})`);
      g.addColorStop(0.86, `rgba(26,14,60,${0.24 * a})`);
      g.addColorStop(1, `rgba(255,255,255,${0.1 * a})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      // highlight glint
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, 0.62 * p.highlight) * a})`;
      ctx.beginPath();
      ctx.ellipse(x - r * 0.3, y - r * 0.36, r * 0.22, r * 0.14, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, 0.28 * p.highlight) * a})`;
      ctx.beginPath();
      ctx.arc(x + r * 0.32, y + r * 0.34, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  dispose(): void {
    this.canvas.remove();
  }
}
