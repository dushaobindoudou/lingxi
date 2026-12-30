/**
 * Ported from PinchGlove.cs + GlovePoses.cs + Glove.shader.
 * Renders the authentic extracted Hover/Pinch/Release 512px glove cursor
 * over the contact point with smooth pose blending and side-aware mirroring.
 */
export class PinchGloveOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly imgHover = new Image();
  private readonly imgPinch = new Image();
  private readonly imgRelease = new Image();
  private loaded = 0;

  private visible = false;
  private held = false;
  private x = 0;
  private y = 0;
  private side = 1;
  private pose = 0; // -1=release, 0=hover, +1=pinch
  private releaseTimer = 0;
  private opacity = 0;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pinch-glove-canvas';
    this.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:30;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    const onLoad = () => { this.loaded++; };
    this.imgHover.onload = onLoad;
    this.imgPinch.onload = onLoad;
    this.imgRelease.onload = onLoad;
    this.imgHover.src = './assets/tex/Hover.png';
    this.imgPinch.src = './assets/tex/Pinch.png';
    this.imgRelease.src = './assets/tex/Release.png';
  }

  resize(w: number, h: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setPointer(x: number, y: number, visible: boolean, held: boolean, viewportW: number): void {
    if (this.held && !held) {
      this.releaseTimer = 0.16;
    }
    this.x = x;
    this.y = y;
    this.visible = visible;
    this.held = held;
    if (x < viewportW * 0.45) this.side = 1;
    else if (x > viewportW * 0.55) this.side = -1;
  }

  tick(dt: number, viewportH: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    if (this.releaseTimer > 0) this.releaseTimer = Math.max(0, this.releaseTimer - dt);
    const targetPose = this.held ? 1 : this.releaseTimer > 0 ? -1 : 0;
    this.pose += (targetPose - this.pose) * (1 - Math.exp(-22 * dt));

    const show = this.visible || this.held || this.releaseTimer > 0;
    const targetOp = show ? 1 : 0;
    this.opacity += (targetOp - this.opacity) * (1 - Math.exp(-18 * dt));
    if (this.opacity < 0.01 || this.loaded === 0) return;

    const size = Math.max(58, Math.min(116, viewportH * 0.113));
    // Hotspot from GlovePoses.cs: (41, 174) in 512px coordinates
    const hotX = (41 / 512) * size;
    const hotY = (174 / 512) * size;

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(this.side, 1);

    const drawLayer = (img: HTMLImageElement, alpha: number) => {
      if (!img.complete || alpha <= 0.01) return;
      ctx.globalAlpha = this.opacity * alpha;
      ctx.drawImage(img, -hotX, -hotY, size, size);
    };

    if (this.pose >= 0) {
      drawLayer(this.imgHover, 1 - this.pose);
      drawLayer(this.imgPinch, this.pose);
    } else {
      const r = -this.pose;
      drawLayer(this.imgHover, 1 - r);
      drawLayer(this.imgRelease, r);
    }
    ctx.restore();
  }

  dispose(): void {
    this.canvas.remove();
  }
}
