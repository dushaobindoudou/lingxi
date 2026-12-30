// Dedicated desktop visual FX & interactive props for humanoid companions:
//   - 'butterfly': Luminous spirit butterfly orbiting the cursor that the companion follows & greets
//   - 'breeze': Flowing silk wind ribbons streaming from the cursor, billowing hair & skirt
//   - 'rain': Shimmering ambient rainfall & soft ripples paired with shader raindrop gloss
//   - 'touch': Warm interactive halo + elastic snap sparkles for head petting & silk fabric tugging
import type { HumanPropMode } from '../human-interactions.ts';

interface Sparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: string;
}

interface RaindropStreak {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  alpha: number;
}

interface WindStreak {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  amp: number;
  phase: number;
}

interface WishStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hue: string;
  twinkle: number;
}

export interface HumanPropsLayer {
  mount(stage: HTMLElement): void;
  resize(width: number, height: number): void;
  setMode(mode: HumanPropMode): void;
  readonly mode: HumanPropMode;
  /** Spawn gentle interactive sparkles (e.g. head pet, fabric snap, double-click cheer). */
  burst(x: number, y: number, kind?: 'heart' | 'sparkle' | 'snap'): void;
  /** Render one frame and return live prop world target (e.g. butterfly position for companion to follow). */
  render(
    dt: number,
    cursor: { x: number; y: number } | null,
    companionPos: { x: number; y: number },
    active: boolean,
    pullLine?: { from: { x: number; y: number }; to: { x: number; y: number } } | null,
  ): { butterflyPos: { x: number; y: number } | null; breezeBoost: number };
  dispose(): void;
}

export function createHumanPropsLayer(): HumanPropsLayer {
  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '4';
  const ctx = canvas.getContext('2d')!;

  let w = window.innerWidth || 1440;
  let h = window.innerHeight || 900;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let mode: HumanPropMode = null;
  let t = 0;

  // Spirit butterfly state
  const bf = { x: w * 0.5, y: h * 0.5, vx: 0, vy: 0, wingPhase: 0, initialized: false };
  const bfTrail: Array<{ x: number; y: number; a: number }> = [];
  const sparkles: Sparkle[] = [];
  const rains: RaindropStreak[] = [];
  const winds: WindStreak[] = [];
  const wishStars: WishStar[] = [];
  let starSpawnAcc = 0;
  let windSpawnAcc = 0;

  function applySize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function burst(x: number, y: number, kind: 'heart' | 'sparkle' | 'snap' = 'sparkle') {
    const count = kind === 'snap' ? 10 : 8;
    const palette =
      kind === 'heart'
        ? ['#ff8cb4', '#ffb8d0', '#ffe3ec']
        : kind === 'snap'
          ? ['#d4b2ff', '#a8d4ff', '#ffffff']
          : ['#c8b0ff', '#9be2ff', '#ffe6a8'];
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = (kind === 'snap' ? 68 : 42) + Math.random() * 52;
      sparkles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 24,
        life: 0,
        maxLife: 0.48 + Math.random() * 0.34,
        size: 3.5 + Math.random() * 3.5,
        hue: palette[i % palette.length],
      });
    }
  }

  function drawStar(x: number, y: number, r: number, color: string, alpha: number) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2;
      const ox = x + Math.cos(ang) * r;
      const oy = y + Math.sin(ang) * r;
      const ix = x + Math.cos(ang + Math.PI / 4) * (r * 0.28);
      const iy = y + Math.sin(ang + Math.PI / 4) * (r * 0.28);
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return {
    mount(stage: HTMLElement) {
      stage.appendChild(canvas);
      applySize();
    },
    resize(width: number, height: number) {
      if (width > 0 && height > 0) {
        w = width;
        h = height;
        applySize();
      }
    },
    setMode(next: HumanPropMode) {
      mode = next;
      if (next !== 'butterfly') {
        bf.initialized = false;
        bfTrail.length = 0;
      }
      if (next !== 'rain') rains.length = 0;
      if (next !== 'breeze') winds.length = 0;
      if (next !== 'stargaze') wishStars.length = 0;
    },
    get mode() {
      return mode;
    },
    burst,
    render(dt, cursor, companionPos, active, pullLine) {
      const step = Math.min(0.05, Math.max(0.001, dt || 0.016));
      t += step;
      ctx.clearRect(0, 0, w, h);

      let butterflyPos: { x: number; y: number } | null = null;
      let breezeBoost = 0;

      if (!active) {
        return { butterflyPos: null, breezeBoost: 0 };
      }

      // 1. Spirit Butterfly Mode
      if (mode === 'butterfly') {
        const anchorX = cursor ? cursor.x + Math.cos(t * 2.1) * 34 : companionPos.x + Math.cos(t * 1.4) * 110;
        const anchorY = cursor ? cursor.y - 26 + Math.sin(t * 3.1) * 20 : companionPos.y - 160 + Math.sin(t * 2.3) * 36;
        if (!bf.initialized) {
          bf.x = anchorX;
          bf.y = anchorY;
          bf.initialized = true;
        }
        const ax = (anchorX - bf.x) * 18 - bf.vx * 5.2;
        const ay = (anchorY - bf.y) * 18 - bf.vy * 5.2;
        bf.vx += ax * step;
        bf.vy += ay * step;
        bf.x += bf.vx * step;
        bf.y += bf.vy * step;
        bf.wingPhase += step * (11 + Math.min(10, Math.hypot(bf.vx, bf.vy) * 0.03));
        butterflyPos = { x: bf.x, y: bf.y };

        bfTrail.push({ x: bf.x, y: bf.y, a: 0.72 });
        if (bfTrail.length > 22) bfTrail.shift();
        for (let i = 0; i < bfTrail.length; i++) {
          const p = bfTrail[i];
          p.a *= Math.exp(-step * 3.8);
          if (p.a > 0.04) {
            drawStar(p.x, p.y, 2.2 + (i / bfTrail.length) * 3.2, i % 2 === 0 ? '#b7d4ff' : '#e0b8ff', p.a * 0.65);
          }
        }

        // Draw luminous spirit butterfly
        const flap = 0.25 + 0.75 * Math.abs(Math.sin(bf.wingPhase));
        const tilt = Math.atan2(bf.vy, bf.vx) * 0.16;
        ctx.save();
        ctx.translate(bf.x, bf.y);
        ctx.rotate(tilt);
        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
        glow.addColorStop(0, 'rgba(196, 170, 255, 0.55)');
        glow.addColorStop(1, 'rgba(130, 195, 255, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.fill();

        for (const s of [-1, 1]) {
          ctx.save();
          ctx.scale(s * flap, 1);
          const grad = ctx.createLinearGradient(0, -10, 16, 10);
          grad.addColorStop(0, 'rgba(235, 220, 255, 0.95)');
          grad.addColorStop(0.55, 'rgba(154, 190, 255, 0.88)');
          grad.addColorStop(1, 'rgba(196, 134, 255, 0.75)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, -1);
          ctx.bezierCurveTo(10, -16, 20, -8, 12, 2);
          ctx.bezierCurveTo(16, 10, 7, 14, 0, 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(0, 1, 1.4, 5.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 1b. Wish-Star Catching Mini-Game ("接流星")
      if (mode === 'stargaze') {
        starSpawnAcc += step;
        if (wishStars.length < 5 && (wishStars.length === 0 || starSpawnAcc >= 1.35)) {
          starSpawnAcc = 0;
          const hues = ['#ffe8a6', '#ffd2f4', '#b8e2ff', '#d4b8ff'];
          const spawnX = Math.max(80, Math.min(w - 80, companionPos.x + (Math.random() - 0.5) * 460));
          wishStars.push({
            x: spawnX,
            y: Math.max(24, companionPos.y - 340 - Math.random() * 140),
            vx: (Math.random() - 0.5) * 34,
            vy: 48 + Math.random() * 34,
            radius: 6 + Math.random() * 3.5,
            hue: hues[Math.floor(Math.random() * hues.length)],
            twinkle: Math.random() * Math.PI * 2,
          });
        }
        let nearestDist = Infinity;
        let nearestStar: { x: number; y: number } | null = null;
        for (let i = wishStars.length - 1; i >= 0; i--) {
          const st = wishStars[i];
          st.twinkle += step * 6.5;
          // Cursor gently guides nearby falling stars toward the companion or catches them directly
          if (cursor) {
            const cdx = cursor.x - st.x;
            const cdy = cursor.y - st.y;
            const cdist = Math.hypot(cdx, cdy);
            if (cdist < 34) {
              burst(st.x, st.y, 'heart');
              wishStars.splice(i, 1);
              continue;
            } else if (cdist < 150) {
              st.vx += (companionPos.x - st.x) * step * 1.6;
            }
          }
          st.x += st.vx * step;
          st.y += st.vy * step;
          st.vx *= Math.exp(-step * 1.2);
          // Companion catches star when within reach!
          const distToCompanion = Math.hypot(st.x - companionPos.x, st.y - (companionPos.y - 110));
          if (distToCompanion < 72) {
            burst(st.x, st.y, 'sparkle');
            burst(st.x, st.y - 8, 'heart');
            wishStars.splice(i, 1);
            continue;
          }
          if (st.y > h + 30 || st.x < -40 || st.x > w + 40) {
            wishStars.splice(i, 1);
            continue;
          }
          if (distToCompanion < nearestDist) {
            nearestDist = distToCompanion;
            nearestStar = { x: st.x, y: st.y };
          }
          // Render luminous wish-star with soft halo & trail
          const pulse = 0.82 + 0.28 * Math.sin(st.twinkle);
          ctx.save();
          const halo = ctx.createRadialGradient(st.x, st.y, 1, st.x, st.y, st.radius * 3.1);
          halo.addColorStop(0, 'rgba(255, 246, 210, 0.72)');
          halo.addColorStop(0.55, 'rgba(216, 196, 255, 0.26)');
          halo.addColorStop(1, 'rgba(180, 210, 255, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.radius * 3.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          drawStar(st.x, st.y, st.radius * pulse, st.hue, 0.96);
        }
        if (nearestStar) butterflyPos = nearestStar;
      }

      // 2. Silk Breeze Mode
      if (mode === 'breeze') {
        const srcX = cursor ? cursor.x : companionPos.x - 240;
        const srcY = cursor ? cursor.y : companionPos.y - 160;
        const dirX = companionPos.x >= srcX ? 1 : -1;
        breezeBoost = 1.45;
        windSpawnAcc += step * 18;
        while (windSpawnAcc >= 1) {
          windSpawnAcc -= 1;
          winds.push({
            x: srcX + (Math.random() - 0.5) * 90,
            y: srcY + (Math.random() - 0.5) * 140,
            vx: dirX * (260 + Math.random() * 190),
            vy: (Math.random() - 0.5) * 32,
            life: 0,
            maxLife: 0.75 + Math.random() * 0.45,
            amp: 5 + Math.random() * 8,
            phase: Math.random() * Math.PI * 2,
          });
        }
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = winds.length - 1; i >= 0; i--) {
          const ws = winds[i];
          ws.life += step;
          if (ws.life >= ws.maxLife) {
            winds.splice(i, 1);
            continue;
          }
          ws.x += ws.vx * step;
          ws.y += ws.vy * step;
          const u = ws.life / ws.maxLife;
          const alpha = Math.sin(u * Math.PI) * 0.48;
          ctx.strokeStyle = `rgba(216, 234, 255, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          const dir = Math.sign(ws.vx);
          for (let k = 0; k <= 10; k++) {
            const px = ws.x - dir * k * 7.5;
            const py = ws.y + Math.sin(ws.phase + k * 0.55 + t * 8) * ws.amp * (k / 10);
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Starlight Rain Mode
      if (mode === 'rain') {
        while (rains.length < 44) {
          rains.push({
            x: companionPos.x + (Math.random() - 0.5) * 420,
            y: companionPos.y - 380 - Math.random() * 180,
            vx: -48 - Math.random() * 26,
            vy: 420 + Math.random() * 220,
            len: 16 + Math.random() * 18,
            alpha: 0.24 + Math.random() * 0.34,
          });
        }
        ctx.save();
        ctx.lineCap = 'round';
        for (const r of rains) {
          r.x += r.vx * step;
          r.y += r.vy * step;
          if (r.y > companionPos.y + 36) {
            r.x = companionPos.x + (Math.random() - 0.5) * 420;
            r.y = companionPos.y - 420 - Math.random() * 80;
          }
          ctx.strokeStyle = `rgba(196, 224, 255, ${r.alpha.toFixed(3)})`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(r.x, r.y);
          ctx.lineTo(r.x - r.vx * (r.len / r.vy), r.y - r.len);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Touch / Silk Interactive Mode cursor halo & pull tether
      if (mode === 'touch' && cursor) {
        ctx.save();
        const pulse = 1 + Math.sin(t * 4.2) * 0.1;
        const grad = ctx.createRadialGradient(cursor.x, cursor.y, 2, cursor.x, cursor.y, 18 * pulse);
        grad.addColorStop(0, 'rgba(255, 226, 240, 0.52)');
        grad.addColorStop(0.6, 'rgba(196, 174, 255, 0.22)');
        grad.addColorStop(1, 'rgba(196, 174, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cursor.x, cursor.y, 18 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (pullLine) {
        ctx.save();
        ctx.strokeStyle = 'rgba(224, 198, 255, 0.62)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pullLine.from.x, pullLine.from.y);
        ctx.lineTo(pullLine.to.x, pullLine.to.y);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Update & draw interactive burst sparkles
      for (let i = sparkles.length - 1; i >= 0; i--) {
        const sp = sparkles[i];
        sp.life += step;
        if (sp.life >= sp.maxLife) {
          sparkles.splice(i, 1);
          continue;
        }
        sp.x += sp.vx * step;
        sp.y += sp.vy * step;
        sp.vy += 60 * step;
        const u = sp.life / sp.maxLife;
        const alpha = (1 - u) * Math.min(1, u * 5);
        drawStar(sp.x, sp.y, sp.size * (1 - u * 0.35), sp.hue, alpha);
      }

      return { butterflyPos, breezeBoost };
    },
    dispose() {
      canvas.remove();
    },
  };
}
