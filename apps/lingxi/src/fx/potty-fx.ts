// What the cat leaves on the floor, and the air round it.
// Realistic-proportioned feline potty visuals tailored to the 3D kitten renderer:
//   - Poop drops naturally in 3 small organic rounded segments from under the squatting tail onto the floor
//     (matching the 3 plop audio cues, with grounded contact shadow & natural squash-bounce — no giant
//     cartoon soft-serve tower or stiff mid-air brown line!). When the cat turns to rake sand, granular
//     litter mounds naturally over the spot and settles away.
//   - Pee arcs softly into a reflective warm floor puddle beneath the paws and dries naturally.
//   - Fart emits airy, soft pale-sage puffs drifting gently off from under the tail.

// Realistic cat-proportioned poop cluster (CSS px for a cat ~250 px tall): compact, grounded, never obscuring legs
const POOP_CLUSTER = { width: 28, height: 19 };
// pee: the puddle's size when the stream is done (CSS px for a cat ~250 px tall), how long it takes to dry after, and
// the stream's thickness where it leaves the cat and where it lands
const PUDDLE = { width: 88, height: 24, drySeconds: 4, streamFrom: 1.5, streamTo: 3.0 };
// the puffs: how many, how big (CSS px for a cat ~250 px tall), how long, how far they drift
const PUFF = { count: 5, size: 46, seconds: 1.6, drift: 68 };

export interface PottyFx {
  /**
   * Realistic 3-segment feline poop dropping from `from` (the rump) onto the floor at `at` over `buildMs`,
   * sitting with subtle steam, then buried under granular litter from `coverAtMs` and gone by `goneAtMs`.
   */
  softServe(from: () => { x: number; y: number }, at: { x: number; y: number }, scale: number, buildMs: number, coverAtMs: number, goneAtMs: number): void;
  /**
   * Pee from `from` (the rump, asked every frame) down onto the floor at `at` for `ms`: a stream arcing down and a
   * puddle spreading under it, with a little splash where it lands; the puddle dries off afterwards.
   */
  puddle(from: () => { x: number; y: number }, at: { x: number; y: number }, ms: number, scale: number): void;
  /** A few puffs of air from `at`, drifting toward `drift` (a unit-ish vector, screen px). */
  fart(at: { x: number; y: number }, scale: number, drift?: { x: number; y: number }): void;
  clear(): void;
}

interface PoopSegment {
  /** Start time fraction within buildMs (synced to the 3 plop beats). */
  t0: number;
  /** Drop travel duration (ms). */
  fallMs: number;
  /** Final resting offset relative to floor point `at` (unscaled px). */
  ox: number;
  oy: number;
  /** Capsule length & radius (unscaled px) and resting tilt (rad). */
  len: number;
  rad: number;
  angle: number;
}

const POOP_SEGMENTS: readonly PoopSegment[] = [
  { t0: 0.00, fallMs: 220, ox: -5.5, oy: 1.5,  len: 13.5, rad: 4.6, angle: 0.22 },
  { t0: 0.36, fallMs: 220, ox: 4.5,  oy: -0.5, len: 12.5, rad: 4.3, angle: -0.28 },
  { t0: 0.72, fallMs: 210, ox: -0.8, oy: -4.2, len: 10.5, rad: 3.8, angle: 0.14 },
];

export function createPottyFx(floor: () => HTMLElement | null, top: () => HTMLElement | null): PottyFx {
  const live = new Set<{ stop(): void }>();
  return {
    softServe(from, at, scale, buildMs, coverAtMs, goneAtMs) {
      // Draw on top layer so it remains clearly visible in front of the 3/4 rear-facing cat's haunches,
      // while staying compact and firmly grounded at `at` so it never looks pasted across the legs.
      const host = top() ?? floor();
      if (!host) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = host.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
      host.append(canvas);
      const g = canvas.getContext('2d')!;
      const sand = Array.from({ length: 84 }, () => ({
        a: Math.random() * Math.PI * 2,
        r: Math.sqrt(Math.random()),
        s: 0.7 + Math.random() * 1.45,
        t: Math.random(),
        shade: Math.random(),
      }));
      const start = performance.now();
      let frame = 0;
      const stop = () => { cancelAnimationFrame(frame); canvas.remove(); live.delete(handle); };
      const handle = { stop };
      live.add(handle);

      const tick = (now: number) => {
        const ms = now - start;
        if (ms >= goneAtMs) { stop(); return; }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, rect.width, rect.height);

        const fade = clamp01((goneAtMs - ms) / 550);
        g.globalAlpha = fade;

        const baseX = at.x - rect.left;
        const baseY = at.y - rect.top;
        const rump = from();
        const rumpX = rump.x - rect.left;
        const rumpY = rump.y - rect.top;

        // Soft ambient floor shadow growing as each segment lands
        let landedCount = 0;
        for (const seg of POOP_SEGMENTS) {
          const segStart = seg.t0 * buildMs;
          const elapsed = ms - segStart;
          if (elapsed >= seg.fallMs) landedCount++;
        }
        const cover = clamp01((ms - coverAtMs) / 950);
        if (landedCount > 0 || cover > 0) {
          const shGrow = Math.max(landedCount / POOP_SEGMENTS.length, cover);
          g.fillStyle = `rgba(38, 24, 14, ${0.22 * shGrow})`;
          g.beginPath();
          g.ellipse(
            baseX,
            baseY + 2.5 * scale,
            (POOP_CLUSTER.width * 0.56 + cover * 11) * scale,
            (POOP_CLUSTER.width * 0.19 + cover * 4) * scale,
            0,
            0,
            Math.PI * 2,
          );
          g.fill();
        }

        // Draw each organic poop segment: gravity drop from rump -> gentle squash bounce -> settle on floor
        for (const seg of POOP_SEGMENTS) {
          const segStart = seg.t0 * buildMs;
          const elapsed = ms - segStart;
          if (elapsed < 0) continue;
          const fallU = clamp01(elapsed / seg.fallMs);
          const fallEase = fallU * fallU; // gravity acceleration
          const landMs = elapsed - seg.fallMs;
          const bounce = landMs > 0 && landMs < 200
            ? Math.sin((landMs / 200) * Math.PI) * 0.18
            : 0;
          const targetX = baseX + seg.ox * scale;
          const targetY = baseY + seg.oy * scale;
          const sx = rumpX + (targetX - rumpX) * fallEase;
          const sy = rumpY + (targetY - rumpY) * fallEase;
          const squashX = 1 + bounce;
          const squashY = 1 - bounce * 0.85;
          const tilt = fallU < 1 ? (Math.PI * 0.42 * (1 - fallEase) + seg.angle * fallEase) : seg.angle;
          drawPoopCapsule(g, sx, sy, seg.len * scale * squashX, seg.rad * scale * squashY, tilt);
        }

        // Granular cat-litter mound gradually raked over the spot when the cat digs
        if (cover > 0) {
          drawSandMound(g, { x: baseX, y: baseY }, scale, cover, sand);
        }

        g.globalAlpha = 1;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    puddle(from, at, ms, scale) {
      const under = floor(), over = top();
      if (!under || !over) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const make = (host: HTMLElement) => {
        const rect = host.getBoundingClientRect();
        const c = document.createElement('canvas');
        c.width = Math.round(rect.width * dpr); c.height = Math.round(rect.height * dpr);
        c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
        host.append(c);
        return { c, g: c.getContext('2d')!, rect };
      };
      // the puddle on the floor, under the cat (its paws stand in it); the stream over it, from the rump in front
      const pool = make(under), stream = make(over);
      const splashes = Array.from({ length: 14 }, () => ({ a: Math.random() * Math.PI * 2, d: 0.4 + Math.random() * 0.9, r: 0.8 + Math.random() * 1.8, t: Math.random() }));
      const start = performance.now(), end = ms + PUDDLE.drySeconds * 1000;
      let frame = 0;
      const stop = () => { cancelAnimationFrame(frame); pool.c.remove(); stream.c.remove(); live.delete(handle); };
      const handle = { stop };
      live.add(handle);
      const tick = (now: number) => {
        const t = now - start;
        if (t >= end) { stop(); return; }
        const flowing = t < ms;
        // spreads fast at first, then slowly; dries (fades, shrinking a touch) once it stops
        const spread = 1 - Math.exp(-t / (ms * 0.35));
        const dry = flowing ? 1 : 1 - (t - ms) / (PUDDLE.drySeconds * 1000);
        const x = at.x - pool.rect.left, y = at.y - pool.rect.top;
        const rx = PUDDLE.width * scale * 0.5 * spread * (0.85 + 0.15 * dry), ry = PUDDLE.height * scale * 0.5 * spread * (0.85 + 0.15 * dry);
        const pg = pool.g;
        pg.setTransform(dpr, 0, 0, dpr, 0, 0);
        pg.clearRect(0, 0, pool.rect.width, pool.rect.height);
        if (rx > 0.5) {
          pg.globalAlpha = Math.max(0, dry);
          // a wobbly edge: a few lobes so it is a spill, not an ellipse
          pg.beginPath();
          for (let k = 0; k <= 48; k++) {
            const a = (k / 48) * Math.PI * 2;
            const wob = 1 + 0.08 * Math.sin(a * 3 + 1.3) + 0.05 * Math.sin(a * 5 + 0.4);
            const px = x + Math.cos(a) * rx * wob, py = y + Math.sin(a) * ry * wob;
            if (k === 0) pg.moveTo(px, py); else pg.lineTo(px, py);
          }
          pg.closePath();
          const fill = pg.createRadialGradient(x, y, 1, x, y, rx);
          fill.addColorStop(0, 'rgba(226, 196, 92, 0.42)');
          fill.addColorStop(0.8, 'rgba(214, 180, 74, 0.36)');
          fill.addColorStop(1, 'rgba(176, 140, 50, 0.45)');
          pg.fillStyle = fill; pg.fill();
          // the room's light lying on its wet surface: a soft streak along the far side
          pg.fillStyle = 'rgba(255, 250, 225, 0.45)';
          pg.beginPath(); pg.ellipse(x - rx * 0.15, y - ry * 0.35, rx * 0.5, ry * 0.16, -0.08, 0, Math.PI * 2); pg.fill();
          // a little splash round where it lands, while it is still coming
          if (flowing) for (const s of splashes) {
            const phase = (t / 420 + s.t) % 1;
            const d = s.d * rx * (0.3 + 0.7 * phase);
            pg.fillStyle = `rgba(232, 206, 110, ${0.5 * (1 - phase)})`;
            pg.beginPath(); pg.arc(x + Math.cos(s.a) * d, y + Math.sin(s.a) * d * 0.35 - Math.sin(Math.PI * phase) * 6 * scale, s.r * scale, 0, Math.PI * 2); pg.fill();
          }
          pg.globalAlpha = 1;
        }
        // the stream: from the squatting rump, arcing gently down into the puddle right beneath
        const sg = stream.g;
        sg.setTransform(dpr, 0, 0, dpr, 0, 0);
        sg.clearRect(0, 0, stream.rect.width, stream.rect.height);
        const fade = Math.min(1, t / 160, (ms - t) / 260);
        if (fade > 0) {
          const f = from(), fx0 = f.x - stream.rect.left, fy0 = f.y - stream.rect.top;
          const cx = fx0 + (x - fx0) * 0.52 + (x >= fx0 ? 3 : -3) * scale;
          const cy = fy0 + (y - fy0) * 0.24;
          const at2 = (u: number) => ({ x: (1 - u) ** 2 * fx0 + 2 * (1 - u) * u * cx + u * u * x, y: (1 - u) ** 2 * fy0 + 2 * (1 - u) * u * cy + u * u * y });
          sg.lineCap = 'round';
          for (let i = 0; i < 16; i++) {
            const a = at2(i / 16), b = at2((i + 1) / 16);
            const w = (PUDDLE.streamFrom + (PUDDLE.streamTo - PUDDLE.streamFrom) * (i / 16)) * scale;
            sg.strokeStyle = `rgba(226, 192, 80, ${0.72 * fade})`; sg.lineWidth = w;
            sg.beginPath(); sg.moveTo(a.x, a.y); sg.lineTo(b.x, b.y); sg.stroke();
            sg.strokeStyle = `rgba(255, 250, 225, ${0.55 * fade})`; sg.lineWidth = w * 0.28;
            sg.beginPath(); sg.moveTo(a.x - w * 0.18, a.y); sg.lineTo(b.x - w * 0.18, b.y); sg.stroke();
          }
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    fart(at, scale, drift = { x: 0, y: -1 }) {
      const host = top();
      if (!host) return;
      for (let i = 0; i < PUFF.count; i++) {
        const puff = document.createElement('div');
        const size = PUFF.size * scale * (0.6 + 0.22 * i);
        const spread = (i - (PUFF.count - 1) / 2) * 18 * scale;
        puff.style.cssText = [
          'position:absolute;pointer-events:none;border-radius:50%',
          `left:${at.x - size / 2}px;top:${at.y - size / 2}px;width:${size}px;height:${size}px`,
          // greenish yellow, soft, mostly air - with a paler rim, so it reads as a puff and not a stain on the fur
          'background:radial-gradient(circle at 42% 40%, rgba(236,240,186,.62), rgba(196,208,128,.42) 48%, rgba(226,232,180,.30) 62%, rgba(170,180,110,0) 74%)',
          'filter:blur(1px)',
        ].join(';');
        host.append(puff);
        const dx = drift.x * PUFF.drift * scale + spread, dy = drift.y * PUFF.drift * scale - i * 8 * scale;
        const animation = puff.animate([
          { transform: 'translate(0,0) scale(.25)', opacity: 0 },
          { transform: `translate(${dx * 0.35}px,${dy * 0.35}px) scale(.9)`, opacity: 1, offset: 0.25 },
          { transform: `translate(${dx}px,${dy}px) scale(1.7)`, opacity: 0 },
        ], { duration: PUFF.seconds * 1000, delay: i * 90, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' });
        const handle = { stop: () => { animation.cancel(); puff.remove(); live.delete(handle); } };
        live.add(handle);
        animation.onfinish = handle.stop;
      }
    },
    clear() {
      for (const h of [...live]) h.stop();
    },
  };
}

/** One organic, slightly tapered warm-brown feline poop segment with studio shading & soft gloss. */
function drawPoopCapsule(g: CanvasRenderingContext2D, x: number, y: number, len: number, rad: number, angle: number) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  const half = Math.max(rad * 0.6, len * 0.5 - rad * 0.4);
  // Subtle contact shadow right beneath this segment
  g.fillStyle = 'rgba(32, 18, 8, 0.22)';
  g.beginPath();
  g.ellipse(0, rad * 0.72, half + rad * 0.85, rad * 0.55, 0, 0, Math.PI * 2);
  g.fill();

  // Organic slightly curved sausage silhouette
  const grad = g.createLinearGradient(0, -rad, 0, rad);
  grad.addColorStop(0, '#9e6f47');
  grad.addColorStop(0.45, '#734828');
  grad.addColorStop(1, '#472a15');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(-half, -rad * 0.88);
  g.quadraticCurveTo(0, -rad * 1.12, half, -rad * 0.82);
  g.arc(half, 0, rad * 0.82, -Math.PI / 2, Math.PI / 2);
  g.quadraticCurveTo(0, rad * 1.05, -half, rad * 0.88);
  g.arc(-half, 0, rad * 0.88, Math.PI / 2, -Math.PI / 2);
  g.closePath();
  g.fill();

  // Natural subtle crease & warm top specular highlight
  g.strokeStyle = 'rgba(54, 30, 14, 0.34)';
  g.lineWidth = Math.max(0.8, rad * 0.22);
  g.beginPath();
  g.moveTo(-half * 0.15, -rad * 0.55);
  g.quadraticCurveTo(half * 0.05, 0, -half * 0.05, rad * 0.55);
  g.stroke();

  g.fillStyle = 'rgba(255, 238, 218, 0.28)';
  g.beginPath();
  g.ellipse(-half * 0.12, -rad * 0.38, Math.max(1.5, half * 0.62), Math.max(0.9, rad * 0.26), -0.08, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** Granular cat-litter mound raked over the spot (`cover` 0..1) so it looks genuinely buried in sand. */
function drawSandMound(
  g: CanvasRenderingContext2D,
  base: { x: number; y: number },
  scale: number,
  cover: number,
  grains: { a: number; r: number; s: number; t: number; shade: number }[],
) {
  const rx = (POOP_CLUSTER.width * 0.68 + 9 * cover) * scale;
  const ry = (POOP_CLUSTER.height * 0.36 + 7 * cover) * scale;
  const cy = base.y - 3.5 * scale * cover;
  const mound = g.createRadialGradient(base.x - rx * 0.14, cy - ry * 0.35, 1.5, base.x, cy, rx);
  mound.addColorStop(0, `rgba(232, 212, 172, ${0.96 * cover})`);
  mound.addColorStop(0.68, `rgba(210, 185, 138, ${0.92 * cover})`);
  mound.addColorStop(1, 'rgba(196, 170, 122, 0)');
  g.fillStyle = mound;
  g.beginPath();
  g.ellipse(base.x, cy, rx, ry, 0, 0, Math.PI * 2);
  g.fill();

  for (const grain of grains) {
    if (grain.t > cover) continue;
    const gx = base.x + Math.cos(grain.a) * grain.r * rx * 0.88;
    const gy = cy + Math.sin(grain.a) * grain.r * ry * 0.82;
    g.fillStyle = grain.shade > 0.5 ? 'rgba(168, 140, 94, 0.82)' : 'rgba(244, 228, 196, 0.78)';
    g.beginPath();
    g.arc(gx, gy, grain.s * scale, 0, Math.PI * 2);
    g.fill();
  }
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
