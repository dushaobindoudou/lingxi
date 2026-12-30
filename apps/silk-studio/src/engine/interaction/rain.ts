import type { RainParams } from '../types.ts';

interface DropLane {
  xFrac: number;
  phase: number;
  speedMul: number;
  sizeMul: number;
}

/**
 * Screen-space 46-lane rain streak & droplet overlay synchronized with 3D knit rain beads.
 */
export class RainOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lanes: DropLane[] = [];
  private w = 1280;
  private h = 720;
  private smoothAmount = 0;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'rain-overlay-canvas';
    this.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:20;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    let seed = 9137;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 46; i++) {
      this.lanes.push({
        xFrac: (i + 0.2 + rand() * 0.6) / 46,
        phase: rand(),
        speedMul: 0.72 + rand() * 0.62,
        sizeMul: 0.7 + rand() * 0.7,
      });
    }
  }

  resize(w: number, h: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.w * dpr);
    this.canvas.height = Math.floor(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  tick(dt: number, elapsed: number, params: RainParams): void {
    const target = params.enabled ? params.amount : 0;
    this.smoothAmount += (target - this.smoothAmount) * Math.min(1, dt * 4.2);
    this.ctx.clearRect(0, 0, this.w, this.h);
    if (this.smoothAmount < 0.01) return;

    const count = Math.ceil(this.lanes.length * this.smoothAmount);
    const speedBase = 0.28 + params.speed * 0.95;
    const lenBase = 16 + params.streak * 68;
    const radBase = 1.2 + params.size * 3.0;

    this.ctx.save();
    for (let i = 0; i < count; i++) {
      const l = this.lanes[i];
      const yNorm = (l.phase + elapsed * speedBase * l.speedMul) % 1.15 - 0.08;
      const x = l.xFrac * this.w;
      const y = yNorm * this.h;
      const len = lenBase * l.sizeMul;
      const rad = radBase * l.sizeMul;

      const grad = this.ctx.createLinearGradient(x, y - len, x, y);
      grad.addColorStop(0, 'rgba(200, 220, 255, 0)');
      grad.addColorStop(1, `rgba(215, 232, 255, ${0.28 + params.sheen * 0.36})`);
      this.ctx.strokeStyle = grad;
      this.ctx.lineWidth = Math.max(1, rad * 0.55);
      this.ctx.beginPath();
      this.ctx.moveTo(x - len * 0.06, y - len);
      this.ctx.lineTo(x, y);
      this.ctx.stroke();

      this.ctx.fillStyle = `rgba(235, 244, 255, ${0.42 + params.glint * 0.45})`;
      this.ctx.beginPath();
      this.ctx.arc(x, y, rad * 0.62, 0, Math.PI * 2);
      this.ctx.fill();
    }
    this.ctx.restore();
  }

  dispose(): void {
    this.canvas.remove();
  }
}
