// Full-desktop physical toy overlay (pointer-events: none).
// Covers the ENTIRE desktop work area so:
//   - 'feather': global foxtail wand (flexible bamboo rod + golden bell + fluffy plume + motion trail + paw-hit sparks)
//   - 'yarn': true 3D Three.js wound-wool yarn ball (3D quaternion rolling + parabolic bounce trajectory + 3D Verlet wool tail + soft ground shadow + 3D aim arc), dynamically scaled with the cat!
//   - 'laser': optical crimson laser dot (white-hot core + soft Gaussian halo + hand-tremor micro-jitter + fading motion streak trail)

import { yarnBallRadiusForWidth } from '../kitten-toy-contact.ts';
import { computeParabolicArcPreview, createYarnPhysics3D } from './yarn-physics.ts';
import { createYarn3DOverlay } from './yarn-3d.ts';

export interface ToySnapshot {
  kind: 'yarn' | 'feather' | 'laser' | 'pet';
  position: { x: number; y: number };
  velocity: { x: number; y: number };
  hand?: { x: number; y: number };
  held?: boolean;
  charge?: number;
}

export type ToySoundEvent =
  | { kind: 'yarn_throw' }
  | { kind: 'yarn_bounce'; strength: number }
  | { kind: 'bell'; strength: number }
  | { kind: 'feather' };

export interface DesktopToyRenderOptions {
  /** Current rendered canvas width of the 3D cat (CSS px) so toys scale proportionally with cat size. */
  catWidthPx?: number;
  /** Current pointer flick/aim vector while winding up a yarn throw. */
  aim?: { x: number; y: number } | null;
  /** Optional audio callback for tactile yarn bounce/throw and wand bell/feather sounds. */
  onToySound?: (event: ToySoundEvent) => void;
}

export interface DesktopToys {
  mount(container: HTMLElement): void;
  resize(width: number, height: number): void;
  /** Called on every frame with the active toy snapshot, cursor, and whether this overlay should render it. */
  render(
    dt: number,
    toy: ToySnapshot | null,
    cursor: { x: number; y: number } | null,
    petPos: { x: number; y: number },
    enabled: boolean,
    options?: DesktopToyRenderOptions,
  ): void;
  /** Trigger radial hit sparks + 3D vertical bounce/spin / wand recoil when the cat kicks, stomps, or swats the toy! */
  onCatBat(x: number, y: number, dirX?: number, dirY?: number, style?: 'kick' | 'stomp' | 'tap'): void;
  /** Trigger a crisp flick/swipe impulse on the global wand when clicked. */
  onWandFlick(x: number, y: number): void;
  dispose(): void;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
  kind?: 'dot' | 'feather' | 'ring';
  rot?: number;
  vrot?: number;
}

interface TrailPt {
  x: number;
  y: number;
  life: number;
}

export function createDesktopToys(): DesktopToys {
  const canvas = document.createElement('canvas');
  canvas.dataset.layer = 'desktop-toys';
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '45',
  });
  const ctx = canvas.getContext('2d')!;

  let width = window.innerWidth || 1280;
  let height = window.innerHeight || 800;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let activeKind: string | null = null;
  let dirty = false;
  let time = 0;

  // --- Shared particle bursts (swat sparks, wall puffs) ---
  let sparks: Spark[] = [];

  // --- Boutique Pastel Cat-Teaser Wand (Verlet elastic cord + golden jingle bell + cloud pom + layered pastel feathers + ribbons) ---
  const CORD_NODES = 7;
  const wandCord: { x: number; y: number; px: number; py: number }[] = [];
  const ribbonA: { x: number; y: number; px: number; py: number }[] = [];
  const ribbonB: { x: number; y: number; px: number; py: number }[] = [];
  const wandTip = { x: width * 0.5, y: height * 0.5, vx: 0, vy: 0 };
  const wandHandle = { x: width * 0.5, y: height * 0.5 };
  let wandBend = 0;
  let wandBendV = 0;
  let wandTrail: TrailPt[] = [];
  let wandFlickTimer = 0;
  let wandFlickDir = 1;
  let bellGlow = 0;
  let lastBellAt = -Infinity;
  let lastBounceAt = -Infinity;
  let activeSoundCb: ((event: ToySoundEvent) => void) | null = null;

  function resetWandPhysics(x: number, y: number) {
    wandCord.length = 0;
    for (let i = 0; i < CORD_NODES; i++) {
      wandCord.push({ x: x + i * 8, y: y + i * 11, px: x + i * 8, py: y + i * 11 });
    }
    ribbonA.length = 0;
    ribbonB.length = 0;
    const tip = wandCord[CORD_NODES - 1];
    for (let i = 0; i < 6; i++) {
      ribbonA.push({ x: tip.x - i * 5, y: tip.y + i * 6, px: tip.x - i * 5, py: tip.y + i * 6 });
      ribbonB.push({ x: tip.x + i * 4, y: tip.y + i * 6.5, px: tip.x + i * 4, py: tip.y + i * 6.5 });
    }
    wandTip.x = tip.x;
    wandTip.y = tip.y;
    wandTip.vx = 0;
    wandTip.vy = 0;
  }

  function spawnFeatherWisps(x: number, y: number, count = 4) {
    const colors = ['#FFF7EC', '#F9C4AE', '#CBECE5', '#FDE2D6'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 85;
      sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 45,
        life: 1,
        color: colors[i % colors.length],
        size: 5 + Math.random() * 3.5,
        kind: 'feather',
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 6,
      });
    }
  }

  // --- True 3D yarn ball physics + Three.js WebGL wound-wool renderer + 2D fallback tail ---
  const yarnPhysics = createYarnPhysics3D();
  const yarn3D = createYarn3DOverlay();
  let yarnSpinFallback = 0;
  let lastYarnRadius = 16;
  let lastYarnPos: { x: number; y: number } | null = null;
  const TAIL_SEGS = 9;
  const yarnTail: { x: number; y: number; px: number; py: number }[] = [];

  // --- Optical laser trail ---
  let laserTrail: TrailPt[] = [];

  function syncCanvasSize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(width * dpr));
    const ph = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
  }

  function clearCanvas() {
    if (!dirty) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    dirty = false;
  }

  function spawnSparks(x: number, y: number, count: number, color: string, speed = 220) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.55 + Math.random() * 0.75);
      sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 40,
        life: 1,
        color,
        size: 2.2 + Math.random() * 2.4,
      });
    }
  }

  function resetYarnTail(x: number, y: number, segLen = 9) {
    yarnTail.length = 0;
    for (let i = 0; i < TAIL_SEGS; i++) {
      yarnTail.push({ x: x - i * segLen * 0.7, y: y + i * 2, px: x - i * segLen * 0.7, py: y + i * 2 });
    }
  }

  function drawFoxtailWand(
    dt: number,
    toy: ToySnapshot,
    cursor: { x: number; y: number } | null,
    petPos: { x: number; y: number },
  ) {
    const hand = cursor ?? toy.hand ?? toy.position;
    const prevHandX = wandHandle.x;
    wandHandle.x = hand.x;
    wandHandle.y = hand.y;
    const handVx = (hand.x - prevHandX) / Math.max(0.008, dt);

    // Direction from user's hand gently angled toward the cat
    const dx = petPos.x - hand.x;
    const dy = petPos.y - hand.y;
    const dist = Math.hypot(dx, dy) || 1;
    const dirX = dx / dist;
    const dirY = dy / dist;

    // Wand shaft: grip behind hand, slender birch-cream rod extending 66px forward to the gold eyelet
    let flickWave = 0;
    if (wandFlickTimer > 0) {
      wandFlickTimer = Math.max(0, wandFlickTimer - dt);
      const p = 1 - wandFlickTimer / 0.42;
      flickWave = Math.sin(p * Math.PI * 3) * (1 - p * 0.45) * 34 * wandFlickDir;
    }
    const targetBend = clamp(handVx * 0.00045 + flickWave * 0.012, -0.55, 0.55);
    wandBendV += ((targetBend - wandBend) * 165 - wandBendV * 13.5) * dt;
    wandBend += wandBendV * dt;

    const perpX = -dirY;
    const perpY = dirX;
    const gripX = hand.x - dirX * 52;
    const gripY = hand.y - dirY * 52 + 12;
    const rodTipX = hand.x + dirX * 56 + perpX * (wandBend * 26 + flickWave * 0.35);
    const rodTipY = hand.y + dirY * 56 + perpY * (wandBend * 26) - 10;
    const rodMidX = (gripX + rodTipX) * 0.5 + perpX * (wandBend * 14);
    const rodMidY = (gripY + rodTipY) * 0.5 + perpY * (wandBend * 14) - 4;

    if (wandCord.length === 0) resetWandPhysics(rodTipX, rodTipY);

    // Verlet elastic silk cord (7 nodes) hanging naturally with gravity + air flutter
    wandCord[0].x = rodTipX;
    wandCord[0].y = rodTipY;
    const segLen = 9.2;
    for (let i = 1; i < CORD_NODES; i++) {
      const n = wandCord[i];
      const vx = (n.x - n.px) * 0.91;
      const vy = (n.y - n.py) * 0.91;
      n.px = n.x;
      n.py = n.y;
      const breeze = Math.sin(time * 5.2 + i * 0.9) * 14 * dt * dt;
      n.x += vx + breeze;
      n.y += vy + 980 * dt * dt;
    }
    // Gentle pull toward the cat on the end plume so it dances enticingly within paw reach
    const lastNode = wandCord[CORD_NODES - 1];
    lastNode.x += (dirX * 18) * dt;
    for (let iter = 0; iter < 6; iter++) {
      wandCord[0].x = rodTipX;
      wandCord[0].y = rodTipY;
      for (let i = 1; i < CORD_NODES; i++) {
        const a = wandCord[i - 1];
        const b = wandCord[i];
        const sx = b.x - a.x;
        const sy = b.y - a.y;
        const d = Math.hypot(sx, sy) || 1;
        const diff = (d - segLen) / d;
        if (i === 1) {
          b.x -= sx * diff;
          b.y -= sy * diff;
        } else {
          a.x += sx * diff * 0.45;
          a.y += sy * diff * 0.45;
          b.x -= sx * diff * 0.55;
          b.y -= sy * diff * 0.55;
        }
      }
    }

    const prevTipX = wandTip.x;
    const prevTipY = wandTip.y;
    wandTip.x = lastNode.x;
    wandTip.y = lastNode.y;
    wandTip.vx = (wandTip.x - prevTipX) / Math.max(0.008, dt);
    wandTip.vy = (wandTip.y - prevTipY) / Math.max(0.008, dt);
    const tipSpeed = Math.hypot(wandTip.vx, wandTip.vy);

    // Subtle bell shimmer & audio when waving briskly
    bellGlow = Math.max(0, bellGlow - dt * 2.6);
    if (tipSpeed > 440 && time - lastBellAt > 0.56) {
      lastBellAt = time;
      bellGlow = 0.85;
      activeSoundCb?.({ kind: 'bell', strength: clamp(tipSpeed / 950, 0.35, 0.85) });
    }

    // Update two trailing satin ribbons attached to the bell base
    const stepRibbon = (pts: { x: number; y: number; px: number; py: number }[], phaseOff: number, rSeg: number) => {
      pts[0].x = wandTip.x;
      pts[0].y = wandTip.y;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i];
        const vx = (p.x - p.px) * 0.86;
        const vy = (p.y - p.py) * 0.86;
        p.px = p.x;
        p.py = p.y;
        const wave = Math.sin(time * 9.5 + i * 1.1 + phaseOff) * 42 * dt * dt;
        p.x += vx + wave;
        p.y += vy + 320 * dt * dt;
      }
      for (let it = 0; it < 4; it++) {
        pts[0].x = wandTip.x;
        pts[0].y = wandTip.y;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const sx = b.x - a.x;
          const sy = b.y - a.y;
          const d = Math.hypot(sx, sy) || 1;
          const diff = (d - rSeg) / d;
          b.x -= sx * diff;
          b.y -= sy * diff;
        }
      }
    };
    stepRibbon(ribbonA, 0, 7.2);
    stepRibbon(ribbonB, 2.1, 6.4);

    if (tipSpeed > 130) {
      wandTrail.push({ x: wandTip.x, y: wandTip.y, life: 1 });
      if (wandTrail.length > 14) wandTrail.shift();
    }
    for (const pt of wandTrail) pt.life -= dt * 4.8;
    wandTrail = wandTrail.filter((pt) => pt.life > 0);

    // 1) Soft pastel silk air trail behind fast swings
    if (wandTrail.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < wandTrail.length; i++) {
        const a = wandTrail[i - 1];
        const b = wandTrail[i];
        ctx.strokeStyle = `rgba(255, 224, 204, ${b.life * 0.45})`;
        ctx.lineWidth = 3 + b.life * 7;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) Boutique birch-cream wand shaft + blush silicone grip + gold ferrule
    ctx.save();
    ctx.lineCap = 'round';
    // Soft ambient shadow
    ctx.strokeStyle = 'rgba(54, 34, 24, 0.14)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(gripX + 2, gripY + 4);
    ctx.quadraticCurveTo(rodMidX + 2, rodMidY + 4, rodTipX + 2, rodTipY + 4);
    ctx.stroke();

    // Warm cream birch tapered rod
    const rodGrad = ctx.createLinearGradient(gripX, gripY, rodTipX, rodTipY);
    rodGrad.addColorStop(0, '#E8C3A4');
    rodGrad.addColorStop(0.5, '#F5DEC8');
    rodGrad.addColorStop(1, '#FFF3E4');
    ctx.strokeStyle = rodGrad;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(gripX, gripY);
    ctx.quadraticCurveTo(rodMidX, rodMidY, rodTipX, rodTipY);
    ctx.stroke();

    // Blush-peach ergonomic silicone handle
    const handleEndX = gripX + dirX * 26;
    const handleEndY = gripY + dirY * 26 - 5;
    ctx.strokeStyle = '#F2A999';
    ctx.lineWidth = 7.4;
    ctx.beginPath();
    ctx.moveTo(gripX, gripY);
    ctx.lineTo(handleEndX, handleEndY);
    ctx.stroke();
    // Highlight sheen on handle
    ctx.strokeStyle = 'rgba(255, 248, 242, 0.55)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(gripX + 1, gripY - 1.5);
    ctx.lineTo(handleEndX, handleEndY - 1.5);
    ctx.stroke();
    // Tiny gold collar ring at top of grip & gold eyelet at rod tip
    ctx.fillStyle = '#F2C15A';
    ctx.beginPath();
    ctx.arc(handleEndX, handleEndY, 4.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rodTipX, rodTipY, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // 3) Flexible elastic cream-gold silk cord (smooth curve through Verlet nodes)
    ctx.strokeStyle = 'rgba(246, 224, 198, 0.92)';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(wandCord[0].x, wandCord[0].y);
    for (let i = 1; i < CORD_NODES - 1; i++) {
      const xc = (wandCord[i].x + wandCord[i + 1].x) * 0.5;
      const yc = (wandCord[i].y + wandCord[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(wandCord[i].x, wandCord[i].y, xc, yc);
    }
    ctx.lineTo(lastNode.x, lastNode.y);
    ctx.stroke();

    // 4) Two fluttering pastel satin ribbons trailing from the bell
    const drawRibbon = (pts: { x: number; y: number }[], color: string, w: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) * 0.5, (pts[i].y + pts[i + 1].y) * 0.5);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.stroke();
    };
    drawRibbon(ribbonA, 'rgba(255, 184, 198, 0.85)', 2.4);
    drawRibbon(ribbonB, 'rgba(184, 232, 224, 0.82)', 2.0);

    // 5) Layered fanning pastel feathers + fluffy cream cloud pom-pom + golden jingle bell!
    const prevNode = wandCord[CORD_NODES - 2];
    const hangAngle = Math.atan2(lastNode.y - prevNode.y, lastNode.x - prevNode.x);
    const fanSpread = clamp(tipSpeed * 0.00055, 0, 0.28);

    ctx.translate(wandTip.x, wandTip.y);
    ctx.rotate(hangAngle);

    // Helper for a delicate realistic feather with rachis & soft sheen
    const drawFeather = (rot: number, len: number, wid: number, c0: string, c1: string) => {
      ctx.save();
      ctx.rotate(rot);
      const grad = ctx.createLinearGradient(0, 0, len, 0);
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.bezierCurveTo(len * 0.28, -wid, len * 0.78, -wid * 0.82, len, 0);
      ctx.bezierCurveTo(len * 0.78, wid * 0.82, len * 0.28, wid, 2, 0);
      ctx.closePath();
      ctx.fill();
      // Delicate central feather quill + fine barb shimmer
      ctx.strokeStyle = 'rgba(255, 252, 248, 0.75)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(3, 0);
      ctx.lineTo(len * 0.86, 0);
      ctx.stroke();
      ctx.restore();
    };

    // Three layered pastel feathers fanning playfully in the breeze
    drawFeather(-0.42 - fanSpread, 29, 6.2, '#D7F2EB', '#9CD9CD'); // soft mint feather
    drawFeather(0.40 + fanSpread, 30, 6.5, '#FFE0D4', '#F59B82');  // coral peach feather
    drawFeather(0.02 + Math.sin(time * 7) * 0.05, 34, 7.6, '#FFFBF5', '#F7CFA8'); // hero cream-apricot plume

    // Fluffy cream cloud pom-pom collar (5 overlapping plush puffs)
    const puffOffsets = [[-2, -4, 5.2], [3, -5, 4.8], [5, 0, 5.4], [2, 5, 4.9], [-2, 4, 5.1], [1, 0, 5.8]];
    ctx.fillStyle = '#FFF9F0';
    for (const [px, py, pr] of puffOffsets) {
      ctx.beginPath();
      ctx.arc(px + 2, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(232, 198, 170, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(3, 0, 7.6, 0, Math.PI * 2);
    ctx.stroke();

    // Shiny golden miniature jingle bell at the knot
    if (bellGlow > 0.05) {
      ctx.strokeStyle = `rgba(255, 224, 128, ${bellGlow * 0.75})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(-2, 0, 8 + (1 - bellGlow) * 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    const bellGrad = ctx.createRadialGradient(-3.8, -1.8, 0.8, -2, 0, 5.5);
    bellGrad.addColorStop(0, '#FFF8D4');
    bellGrad.addColorStop(0.45, '#F5C451');
    bellGrad.addColorStop(1, '#C48A22');
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = '#A6721A';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.arc(-2, 0, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Iconic jingle-bell slit
    ctx.strokeStyle = '#7A4F0F';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0.8, -1.8);
    ctx.lineTo(0.8, 1.8);
    ctx.stroke();

    ctx.restore();
  }

  function drawYarnBall(
    dt: number,
    toy: ToySnapshot,
    cursor: { x: number; y: number } | null,
    petPos: { x: number; y: number },
    catWidthPx: number,
    aim: { x: number; y: number } | null,
  ) {
    const x = toy.position.x;
    const y = toy.position.y;
    const vx = toy.velocity.x;
    const vy = toy.velocity.y;
    const radius = yarnBallRadiusForWidth(catWidthPx);
    lastYarnRadius = radius;

    if (!lastYarnPos) {
      lastYarnPos = { x, y };
      yarnPhysics.reset(x, y);
      resetYarnTail(x, y, Math.max(5, radius * 0.55));
    }

    const dx = x - lastYarnPos.x;
    const dy = y - lastYarnPos.y;
    const moved = Math.hypot(dx, dy);
    lastYarnPos = { x, y };

    const phys = yarnPhysics.step({
      dt,
      x,
      y,
      vx,
      vy,
      radius,
      held: Boolean(toy.held),
      charge: toy.charge ?? 0,
    });

    // Subtle physical impact puffs + real yarn audio cues on launch, wall ricochet, and floor bounces!
    if (phys.impact === 'launch') {
      spawnSparks(x, y, 6, '#F4A27E', 140);
      activeSoundCb?.({ kind: 'yarn_throw' });
    } else if (phys.impact === 'wall') {
      spawnSparks(x, y, 5, '#FAD2B8', 125);
      if (time - lastBounceAt > 0.11) {
        lastBounceAt = time;
        activeSoundCb?.({ kind: 'yarn_bounce', strength: clamp(phys.impactStrength, 0.3, 1) });
      }
    } else if (phys.impact === 'floor' && phys.impactStrength > 0.32) {
      spawnSparks(x, y + radius * 0.3, 4, '#F6DEC8', 95 * phys.impactStrength);
      if (time - lastBounceAt > 0.11) {
        lastBounceAt = time;
        activeSoundCb?.({ kind: 'yarn_bounce', strength: clamp(phys.impactStrength * 0.85, 0.25, 0.95) });
      }
    }

    // Render true 3D Three.js wound-wool sphere + 3D Verlet tail + 3D ground contact shadow!
    const rendered3D = yarn3D.render({
      dt,
      x,
      y,
      radius,
      charge: toy.charge ?? 0,
      held: Boolean(toy.held),
      physics: phys,
    });

    // 3D Parabolic throw trajectory preview & cue on the crisp 2D HUD overlay while holding/charging
    if (toy.held) {
      const ch = clamp(toy.charge ?? 0, 0, 1);
      const aimDir = aim && Math.hypot(aim.x, aim.y) > 1e-2
        ? aim
        : { x: x - petPos.x, y: y - petPos.y };
      if (ch > 0.03) {
        const arc = computeParabolicArcPreview(x, y, phys.heightZ, aimDir.x, aimDir.y, ch, radius, 12);
        if (arc.length > 0) {
          ctx.save();
          for (const pt of arc) {
            const screenY = pt.y - pt.z * 0.86;
            const dotR = clamp(radius * 0.16 * pt.radiusScale, 1.8, 5.2);
            // Subtle floor shadow under each preview point to make the 3D parabola unmistakably readable!
            if (pt.z > 2) {
              ctx.fillStyle = `rgba(60, 34, 24, ${pt.alpha * 0.22})`;
              ctx.beginPath();
              ctx.ellipse(pt.x, pt.y + radius * 0.22, dotR * 1.05, dotR * 0.45, 0, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = `rgba(244, 146, 98, ${pt.alpha})`;
            ctx.beginPath();
            ctx.arc(pt.x, screenY, dotR, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      } else if (cursor) {
        ctx.save();
        ctx.fillStyle = 'rgba(70, 50, 38, 0.72)';
        ctx.font = '600 11px -apple-system, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('按住甩出毛线球', x, y - phys.heightZ * 0.86 - radius - 12);
        ctx.restore();
      }
    }

    if (rendered3D) return;

    // Fallback 2D canvas renderer (only used if WebGL is unavailable), using the same dynamic radius & 3D physics!
    const segLen = Math.max(5, radius * 0.58);
    yarnSpinFallback += (moved / radius) * (dx >= 0 ? 1 : -1);
    if (yarnTail.length === 0) resetYarnTail(x, y, segLen);
    yarnTail[0].x = x;
    yarnTail[0].y = y - phys.heightZ * 0.72;
    for (let i = 1; i < yarnTail.length; i++) {
      const pt = yarnTail[i];
      const nvx = (pt.x - pt.px) * 0.88;
      const nvy = (pt.y - pt.py) * 0.88 + 0.35;
      pt.px = pt.x;
      pt.py = pt.y;
      pt.x += nvx;
      pt.y += nvy;
    }
    for (let iter = 0; iter < 5; iter++) {
      for (let i = 1; i < yarnTail.length; i++) {
        const a = yarnTail[i - 1];
        const b = yarnTail[i];
        const sx = b.x - a.x;
        const sy = b.y - a.y;
        const d = Math.hypot(sx, sy) || 1;
        const diff = (d - segLen) / d;
        b.x -= sx * diff * (i === 1 ? 1 : 0.55);
        b.y -= sy * diff * (i === 1 ? 1 : 0.55);
        if (i > 1) {
          a.x += sx * diff * 0.45;
          a.y += sy * diff * 0.45;
        }
      }
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#DF6D51';
    ctx.lineWidth = Math.max(1.8, radius * 0.16);
    ctx.beginPath();
    ctx.moveTo(yarnTail[0].x, yarnTail[0].y);
    for (let i = 1; i < yarnTail.length; i++) ctx.lineTo(yarnTail[i].x, yarnTail[i].y);
    ctx.stroke();

    ctx.fillStyle = `rgba(48, 28, 18, ${0.26 * phys.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y + radius * 0.72, radius * (0.94 / phys.shadowScale), radius * 0.36 * phys.shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    const drawR = radius * phys.perspectiveScale;
    ctx.translate(x, y - phys.heightZ * 0.86);
    ctx.scale(1 + phys.squash * 0.65, 1 - phys.squash * 0.65);
    const grad = ctx.createRadialGradient(-drawR * 0.3, -drawR * 0.35, drawR * 0.1, 0, 0, drawR);
    grad.addColorStop(0, '#FFA889');
    grad.addColorStop(0.55, '#E46E50');
    grad.addColorStop(1, '#A43B26');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, drawR, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(yarnSpinFallback);
    ctx.strokeStyle = 'rgba(255, 210, 188, 0.45)';
    ctx.lineWidth = Math.max(1.1, drawR * 0.09);
    ctx.beginPath();
    ctx.ellipse(0, 0, drawR * 0.65, drawR * 0.92, 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawLaserDot(dt: number, toy: ToySnapshot) {
    // Organic subtle hand-tremor micro-jitter so the laser feels truly held in a human hand
    const jitterX = Math.sin(time * 29.3) * 0.9 + Math.cos(time * 47.1) * 0.6;
    const jitterY = Math.cos(time * 33.7) * 0.9 + Math.sin(time * 51.9) * 0.6;
    const x = toy.position.x + jitterX;
    const y = toy.position.y + jitterY;

    const speed = Math.hypot(toy.velocity.x, toy.velocity.y);
    laserTrail.push({ x, y, life: 1 });
    if (laserTrail.length > 16) laserTrail.shift();
    for (const pt of laserTrail) pt.life -= dt * (speed > 260 ? 6.5 : 10);
    laserTrail = laserTrail.filter((pt) => pt.life > 0);

    // 1) Neon crimson motion streak trail
    if (laserTrail.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < laserTrail.length; i++) {
        const a = laserTrail[i - 1];
        const b = laserTrail[i];
        ctx.strokeStyle = `rgba(255, 42, 62, ${b.life * 0.45})`;
        ctx.lineWidth = 2 + b.life * 4.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) Multi-layer optical Gaussian bloom + white-hot laser core
    ctx.save();
    const pulse = 1 + Math.sin(time * 18) * 0.08;
    const outer = ctx.createRadialGradient(x, y, 0, x, y, 22 * pulse);
    outer.addColorStop(0, 'rgba(255, 65, 80, 0.72)');
    outer.addColorStop(0.35, 'rgba(255, 25, 45, 0.34)');
    outer.addColorStop(1, 'rgba(255, 20, 40, 0)');
    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.arc(x, y, 22 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Inner blazing dot
    ctx.fillStyle = '#FF2A3C';
    ctx.beginPath();
    ctx.arc(x, y, 4.4 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFF5F6';
    ctx.beginPath();
    ctx.arc(x, y, 2.2 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function stepSparks(dt: number) {
    if (!sparks.length) return;
    ctx.save();
    for (const s of sparks) {
      if (s.kind === 'ring') {
        s.size += dt * 115;
        s.life -= dt * 3.4;
        if (s.life <= 0) continue;
        ctx.globalAlpha = clamp(s.life * 0.72, 0, 1);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2.2 * s.life;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      if (s.kind === 'feather') {
        s.x += (s.vx + Math.sin(time * 6 + (s.rot ?? 0)) * 28) * dt;
        s.y += s.vy * dt;
        s.vx *= Math.exp(-dt * 2.5);
        s.vy += 95 * dt;
        s.rot = (s.rot ?? 0) + (s.vrot ?? 0) * dt;
        s.life -= dt * 1.35;
        if (s.life <= 0) continue;
        ctx.save();
        ctx.globalAlpha = clamp(s.life, 0, 1);
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rot);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, s.size, s.size * 0.38, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 420 * dt;
      s.life -= dt * 2.8;
      if (s.life <= 0) continue;
      ctx.globalAlpha = clamp(s.life, 0, 1);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * s.life, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    sparks = sparks.filter((s) => s.life > 0);
  }

  return {
    mount(container) {
      syncCanvasSize();
      yarn3D.mount(container);
      container.appendChild(canvas);
    },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      syncCanvasSize();
      yarn3D.resize(width, height);
    },
    onCatBat(x, y, dirX = 1, dirY = 0, style: 'kick' | 'stomp' | 'tap' = 'tap') {
      if (activeKind === 'yarn') {
        const scalePower = style === 'kick' ? 1.45 : style === 'stomp' ? 0.55 : 1.0;
        yarnPhysics.onCatBat(dirX * scalePower, dirY * scalePower, lastYarnRadius);
        if (style === 'kick') {
          spawnSparks(x, y, 15, '#FFAC7A', 330);
          sparks.push({ x, y, vx: 0, vy: 0, life: 1, color: '#FFD4A8', size: Math.max(12, lastYarnRadius * 0.95), kind: 'ring' });
        } else if (style === 'stomp') {
          spawnSparks(x, y, 8, '#FFE2B8', 170);
          sparks.push({ x, y, vx: 0, vy: 0, life: 1, color: '#FFF0D6', size: Math.max(11, lastYarnRadius * 0.85), kind: 'ring' });
        } else {
          spawnSparks(x, y, 10, '#FFB899', 250);
          sparks.push({ x, y, vx: 0, vy: 0, life: 1, color: '#FFD2B5', size: Math.max(8, lastYarnRadius * 0.7), kind: 'ring' });
        }
      } else if (activeKind === 'feather') {
        const mag = Math.hypot(dirX, dirY) || 1;
        const ux = dirX / mag;
        const uy = dirY / mag;
        if (wandCord.length >= CORD_NODES) {
          for (let i = 2; i < CORD_NODES; i++) {
            const k = i / (CORD_NODES - 1);
            wandCord[i].px -= ux * 16 * k;
            wandCord[i].py -= (uy * 10 - 11) * k;
          }
        }
        wandBendV += (ux || 1) * 7.5;
        bellGlow = 1;
        spawnSparks(wandTip.x, wandTip.y, 7, '#FFE4A8', 210);
        spawnFeatherWisps(wandTip.x, wandTip.y, 5);
      } else if (activeKind === 'laser') {
        spawnSparks(x, y, 8, '#FF6B7C', 210);
        sparks.push({ x, y, vx: 0, vy: 0, life: 1, color: '#FF4A5E', size: 6, kind: 'ring' });
      }
    },
    onWandFlick(_x, _y) {
      wandFlickDir = -wandFlickDir;
      wandFlickTimer = 0.42;
      bellGlow = 1;
      if (wandCord.length >= CORD_NODES) {
        wandCord[CORD_NODES - 1].px -= wandFlickDir * 14;
        wandCord[CORD_NODES - 1].py += 8;
      }
      spawnSparks(wandTip.x, wandTip.y, 5, '#FFE8BD', 155);
      spawnFeatherWisps(wandTip.x, wandTip.y, 3);
      activeSoundCb?.({ kind: 'bell', strength: 0.9 });
      activeSoundCb?.({ kind: 'feather' });
    },
    render(dt, toy, cursor, petPos, enabled, options) {
      const safeDt = Math.max(0.004, Math.min(0.06, dt || 1 / 60));
      time += safeDt;

      const wantDraw = enabled && toy && (toy.kind === 'feather' || toy.kind === 'yarn' || toy.kind === 'laser');
      if (!wantDraw || toy?.kind !== 'yarn') {
        yarn3D.hide();
      }
      if (!wantDraw && sparks.length === 0) {
        if (activeKind !== null) {
          activeKind = null;
          wandTrail = [];
          laserTrail = [];
          lastYarnPos = null;
          yarnTail.length = 0;
        }
        clearCanvas();
        return;
      }

      activeSoundCb = options?.onToySound ?? null;
      if (toy && toy.kind !== activeKind) {
        activeKind = toy.kind;
        wandTrail = [];
        laserTrail = [];
        lastYarnPos = null;
        yarnTail.length = 0;
        wandCord.length = 0;
        if (toy.kind === 'feather') {
          const p = cursor ?? toy.position;
          resetWandPhysics(p.x, p.y);
        }
      }

      syncCanvasSize();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      dirty = true;

      if (wantDraw && toy) {
        const catWidthPx = options?.catWidthPx ?? 240;
        if (toy.kind === 'feather') drawFoxtailWand(safeDt, toy, cursor, petPos);
        else if (toy.kind === 'yarn') drawYarnBall(safeDt, toy, cursor, petPos, catWidthPx, options?.aim ?? null);
        else if (toy.kind === 'laser') drawLaserDot(safeDt, toy);
      }
      stepSparks(safeDt);
    },
    dispose() {
      yarn3D.dispose();
      canvas.remove();
    },
  };
}
