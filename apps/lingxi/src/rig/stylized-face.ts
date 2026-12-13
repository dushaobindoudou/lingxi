// High-resolution painterly stylized kitten face (512x512).
// Big, luminous baby-kitten eyes inspired by assets/tray-menu/v1/lingxi-resting-cat.png:
// rich layered irises, double crisp catchlights, warm rosy cheek blush, delicate :3 mouth,
// cursor-tracking pupil glance, and all 30 built-in expressions.
import type { ArtSkin, FaceState } from './art.ts';

export interface StylizedFaceOptions {
  /** Subtle normalized pupil glance (-1..1). */
  lookX?: number;
  lookY?: number;
  /** Extra blush warmth (0..1) while being petted or receiving affection. */
  warmth?: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(220,160,120,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function shiftHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(parseInt(clean.slice(0, 2), 16) * factor);
  const g = clamp(parseInt(clean.slice(2, 4), 16) * factor);
  const b = clamp(parseInt(clean.slice(4, 6), 16) * factor);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function paintStylizedFace(
  canvas: HTMLCanvasElement,
  skin: ArtSkin,
  state: FaceState,
  blink = false,
  options: StylizedFaceOptions = {},
): void {
  const W = canvas.width;
  const H = canvas.height;
  const s = W / 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.scale(s, s);

  const c = skin.materials;
  const irisBase = c.iris ?? '#C8A559';
  const irisDark = shiftHex(irisBase, 0.56);
  const irisLight = shiftHex(irisBase, 1.28);
  const pupilCol = '#19120F';
  const lashCol = '#281B15';
  const mouthCol = c.mouth ?? '#6B423D';
  const tongueCol = c.tongue ?? '#F08DA0';

  const lookX = Math.max(-1, Math.min(1, options.lookX ?? 0));
  const lookY = Math.max(-1, Math.min(1, options.lookY ?? 0));
  const baseBlush =
    state.eye === 'heart' || state.eye === 'happy' || state.symbol === 'heart' || state.eye === 'closed'
      ? 0.56
      : state.eye === 'soft' || state.eye === 'sparkle' || state.eye === 'tearful'
        ? 0.44
        : 0.28;
  const blushAlpha = Math.min(0.78, baseBlush + (options.warmth ?? 0) * 0.34);

  // --- Soft watercolor rosy cheeks (warm peach-pink below outer eye corners) ---
  for (const cx of [118, 394]) {
    const g = ctx.createRadialGradient(cx, 322, 6, cx, 322, 58);
    g.addColorStop(0, `rgba(246, 146, 158, ${blushAlpha})`);
    g.addColorStop(0.55, `rgba(248, 166, 174, ${blushAlpha * 0.42})`);
    g.addColorStop(1, 'rgba(248, 166, 174, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, 322, 58, 34, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- Big, soulful, luminous baby-kitten eyes ---
  const eyeSpacing = 104;
  const eyeY = 236;
  const eyeR = 62;

  for (const side of [-1, 1] as const) {
    const ex = 256 + side * eyeSpacing;
    const eye = blink
      ? 'closed'
      : state.eye === 'wink-left'
        ? (side < 0 ? 'closed' : 'round')
        : state.eye === 'wink-right'
          ? (side > 0 ? 'closed' : 'round')
          : state.eye;

    if (eye === 'happy') {
      // Soft cream eyelid cushion + delicate tapered smiling lash curve
      ctx.strokeStyle = 'rgba(130, 88, 66, 0.16)';
      ctx.lineWidth = 18;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 44, eyeY + 12);
      ctx.quadraticCurveTo(ex, eyeY - 26, ex + 44, eyeY + 12);
      ctx.stroke();

      ctx.strokeStyle = lashCol;
      ctx.lineWidth = 8.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 44, eyeY + 10);
      ctx.quadraticCurveTo(ex, eyeY - 28, ex + 44, eyeY + 10);
      ctx.stroke();
    } else if (eye === 'closed') {
      ctx.strokeStyle = 'rgba(130, 88, 66, 0.14)';
      ctx.lineWidth = 15;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 42, eyeY + 4);
      ctx.quadraticCurveTo(ex, eyeY + 22, ex + 42, eyeY + 4);
      ctx.stroke();

      ctx.strokeStyle = lashCol;
      ctx.lineWidth = 7.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 42, eyeY + 2);
      ctx.quadraticCurveTo(ex, eyeY + 20, ex + 42, eyeY + 2);
      ctx.stroke();
    } else if (eye === 'heart') {
      ctx.save();
      ctx.translate(ex, eyeY + 4);
      const hg = ctx.createRadialGradient(-10, -16, 4, 0, 0, 60);
      hg.addColorStop(0, '#FFB0C4');
      hg.addColorStop(0.55, '#EC6286');
      hg.addColorStop(1, '#B4365A');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.moveTo(0, 50);
      ctx.bezierCurveTo(-68, 4, -56, -54, 0, -18);
      ctx.bezierCurveTo(56, -54, 68, 4, 0, 50);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.ellipse(-20, -16, 13, 8.5, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(18, 14, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const half = eye === 'half' || eye === 'soft';
      const wide = eye === 'wide';
      const radiusX = wide ? eyeR * 1.07 : eyeR;
      const radiusY = wide ? eyeR * 1.1 : eyeR * 1.04;

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, radiusX, radiusY, 0, 0, Math.PI * 2);
      if (half) {
        ctx.save();
        ctx.clip();
        ctx.beginPath();
        ctx.rect(ex - radiusX - 8, eyeY - radiusY * 0.2, (radiusX + 8) * 2, radiusY * 1.45);
      }
      ctx.clip();

      // Deep dark outer eye rim
      ctx.fillStyle = '#241812';
      ctx.fillRect(ex - radiusX - 4, eyeY - radiusY - 4, radiusX * 2 + 8, radiusY * 2 + 8);

      const px = ex + (eye === 'side' ? side * 16 : lookX * 10);
      const py = eyeY + lookY * 8;

      // Rich layered iris gradient
      const irisGrad = ctx.createRadialGradient(px, py + 14, 10, ex, eyeY, radiusX);
      irisGrad.addColorStop(0, irisLight);
      irisGrad.addColorStop(0.56, irisBase);
      irisGrad.addColorStop(0.84, irisDark);
      irisGrad.addColorStop(1, '#241711');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, radiusX - 4, radiusY - 4, 0, 0, Math.PI * 2);
      ctx.fill();

      // Luminous lower-iris glow arc (gives glassy depth!)
      const bounceGrad = ctx.createRadialGradient(px, eyeY + radiusY * 0.45, 4, px, eyeY + radiusY * 0.45, radiusX * 0.68);
      bounceGrad.addColorStop(0, hexToRgba(irisLight, 0.78));
      bounceGrad.addColorStop(1, hexToRgba(irisLight, 0));
      ctx.fillStyle = bounceGrad;
      ctx.beginPath();
      ctx.ellipse(px, eyeY + radiusY * 0.38, radiusX * 0.7, radiusY * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();

      // Big round baby-kitten pupil (like lingxi-resting-cat!)
      const isFierce = state.mouth === 'hiss' || state.brow === 'furrow';
      const pupilRx = eye === 'slit' && isFierce ? 20 : wide ? 35 : 41;
      const pupilRy = wide ? 38 : 43;
      ctx.fillStyle = pupilCol;
      ctx.beginPath();
      ctx.ellipse(px, py - 1, pupilRx, pupilRy, 0, 0, Math.PI * 2);
      ctx.fill();

      // Soft upper eyelid shadow
      const topShade = ctx.createLinearGradient(0, eyeY - radiusY, 0, eyeY - radiusY * 0.08);
      topShade.addColorStop(0, 'rgba(24, 14, 10, 0.52)');
      topShade.addColorStop(1, 'rgba(24, 14, 10, 0)');
      ctx.fillStyle = topShade;
      ctx.fillRect(ex - radiusX, eyeY - radiusY, radiusX * 2, radiusY * 0.96);

      // Crisp double specular catchlights!
      ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
      ctx.beginPath();
      ctx.ellipse(px - 18, py - 21, 16, 13.5, -0.35, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.beginPath();
      ctx.arc(px + 18, py + 17, 7.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 252, 244, 0.65)';
      ctx.beginPath();
      ctx.arc(px - 26, py + 5, 4, 0, Math.PI * 2);
      ctx.fill();

      if (eye === 'sparkle') {
        ctx.fillStyle = '#FFFDF6';
        drawFourPointStar(ctx, px - 17, py - 19, 22, 6.5);
        drawFourPointStar(ctx, px + 18, py + 15, 13, 4);
      }

      if (eye === 'tearful') {
        const tearGrad = ctx.createLinearGradient(0, eyeY + 14, 0, eyeY + radiusY);
        tearGrad.addColorStop(0, 'rgba(220, 244, 255, 0)');
        tearGrad.addColorStop(0.55, 'rgba(226, 246, 255, 0.76)');
        tearGrad.addColorStop(1, 'rgba(255, 255, 255, 0.96)');
        ctx.fillStyle = tearGrad;
        ctx.beginPath();
        ctx.ellipse(ex, eyeY + radiusY * 0.66, radiusX * 0.84, radiusY * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (half) ctx.restore();
      ctx.restore();

      // Soft dark upper lash rim
      ctx.strokeStyle = lashCol;
      ctx.lineWidth = half ? 9 : 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (half) {
        const lidY = eyeY - radiusY * 0.2;
        ctx.moveTo(ex - radiusX * 0.96, lidY + 4);
        ctx.quadraticCurveTo(ex, lidY - 8, ex + radiusX * 0.96, lidY + 4);
      } else {
        ctx.arc(ex, eyeY, radiusX - 1.5, Math.PI * 1.07, Math.PI * 1.93);
      }
      ctx.stroke();

      // Subtle outer lash flick
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      const lx = ex + side * (radiusX - 3);
      const ly = half ? eyeY - radiusY * 0.12 : eyeY - radiusY * 0.2;
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + side * 12, ly - 9);
      ctx.stroke();
    }

    // Soft expressive eyebrows
    if (state.brow !== 'none') {
      ctx.strokeStyle = shiftHex(c.pattern ?? '#6B4E3B', 0.85);
      ctx.lineWidth = 7.5;
      ctx.lineCap = 'round';
      const by = state.brow === 'raise' ? eyeY - 78 : eyeY - 70;
      ctx.beginPath();
      if (state.brow === 'furrow') {
        ctx.moveTo(ex - side * 26, by + 12);
        ctx.lineTo(ex + side * 20, by - 6);
      } else if (state.brow === 'sad') {
        ctx.moveTo(ex - side * 24, by - 6);
        ctx.quadraticCurveTo(ex, by - 2, ex + side * 22, by + 12);
      } else if (state.brow === 'raise') {
        ctx.moveTo(ex - 20, by + 6);
        ctx.quadraticCurveTo(ex, by - 12, ex + 20, by + 6);
      } else {
        ctx.moveTo(ex - 18, by);
        ctx.lineTo(ex + 18, by);
      }
      ctx.stroke();
    }
  }

  // --- Sweet :3 kitten mouth ---
  const my = 350;
  ctx.strokeStyle = mouthCol;
  ctx.fillStyle = mouthCol;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (state.mouth === 'cat') {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(256, my - 18);
    ctx.lineTo(256, my - 2);
    ctx.moveTo(256, my - 2);
    ctx.quadraticCurveTo(236, my + 22, 214, my + 4);
    ctx.moveTo(256, my - 2);
    ctx.quadraticCurveTo(276, my + 22, 298, my + 4);
    ctx.stroke();
  } else if (state.mouth === 'flat') {
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(256, my - 16);
    ctx.lineTo(256, my);
    ctx.moveTo(230, my + 4);
    ctx.quadraticCurveTo(256, my + 12, 282, my + 4);
    ctx.stroke();
  } else if (state.mouth === 'frown') {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(224, my + 14);
    ctx.quadraticCurveTo(256, my - 12, 288, my + 14);
    ctx.stroke();
  } else if (state.mouth === 'open') {
    ctx.beginPath();
    ctx.ellipse(256, my + 8, 23, 25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tongueCol;
    ctx.beginPath();
    ctx.ellipse(256, my + 18, 14, 11, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (state.mouth === 'tongue') {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(256, my - 16);
    ctx.lineTo(256, my - 2);
    ctx.moveTo(256, my - 2);
    ctx.quadraticCurveTo(236, my + 18, 216, my + 3);
    ctx.moveTo(256, my - 2);
    ctx.quadraticCurveTo(276, my + 18, 296, my + 3);
    ctx.stroke();
    ctx.fillStyle = tongueCol;
    ctx.beginPath();
    ctx.roundRect(240, my + 4, 32, 30, [4, 4, 16, 16]);
    ctx.fill();
    ctx.strokeStyle = '#C9687B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(256, my + 8);
    ctx.lineTo(256, my + 26);
    ctx.stroke();
  } else if (state.mouth === 'hiss') {
    ctx.beginPath();
    ctx.ellipse(256, my + 10, 30, 23, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tongueCol;
    ctx.beginPath();
    ctx.ellipse(256, my + 20, 16, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFDF9';
    ctx.beginPath();
    ctx.moveTo(235, my - 4); ctx.lineTo(242, my + 11); ctx.lineTo(249, my - 4);
    ctx.moveTo(263, my - 4); ctx.lineTo(270, my + 11); ctx.lineTo(277, my - 4);
    ctx.fill();
  }

  drawSymbol(ctx, state.symbol);
  ctx.restore();
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawSymbol(ctx: CanvasRenderingContext2D, symbol: FaceState['symbol']) {
  if (symbol === 'none') return;
  ctx.save();
  if (symbol === 'heart') {
    ctx.translate(422, 126);
    ctx.fillStyle = '#F27294';
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.bezierCurveTo(-28, 2, -24, -22, 0, -6);
    ctx.bezierCurveTo(24, -22, 28, 2, 0, 22);
    ctx.fill();
  } else if (symbol === 'sweat') {
    ctx.fillStyle = '#89C8F0';
    ctx.beginPath();
    ctx.moveTo(422, 108);
    ctx.quadraticCurveTo(440, 144, 422, 154);
    ctx.quadraticCurveTo(404, 144, 422, 108);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.beginPath();
    ctx.arc(417, 139, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (symbol === 'sleep') {
    ctx.fillStyle = '#8AA0C8';
    ctx.font = '700 36px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('z', 396, 144);
    ctx.font = '700 46px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('Z', 420, 120);
  } else if (symbol === 'anger') {
    ctx.strokeStyle = '#E05656';
    ctx.lineWidth = 7.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(400, 118); ctx.quadraticCurveTo(414, 128, 404, 142);
    ctx.moveTo(430, 112); ctx.quadraticCurveTo(418, 126, 432, 138);
    ctx.stroke();
  } else if (symbol === 'question' || symbol === 'exclaim') {
    ctx.fillStyle = symbol === 'exclaim' ? '#E87058' : '#7B93BA';
    ctx.font = '800 58px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(symbol === 'exclaim' ? '!' : '?', 406, 144);
  }
  ctx.restore();
}
