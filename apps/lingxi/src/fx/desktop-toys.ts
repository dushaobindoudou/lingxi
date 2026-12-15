// Full-desktop physical toy overlay (pointer-events: none, Retina 2D canvas).
// Covers the ENTIRE desktop work area so:
//   - 'feather': global foxtail wand (flexible bamboo rod + golden bell + fluffy plume + motion trail + paw-hit sparks)
//   - 'yarn': 2.5D physical knitted yarn ball (rolling spin + vertical bounce gravity/squash + soft ground shadow + 8-segment Verlet yarn tail + wall bounce + throw aim arc)
//   - 'laser': optical crimson laser dot (white-hot core + soft Gaussian halo + hand-tremor micro-jitter + fading motion streak trail)

export interface ToySnapshot {
  kind: 'yarn' | 'feather' | 'laser' | 'pet';
  position: { x: number; y: number };
  velocity: { x: number; y: number };
  hand?: { x: number; y: number };
  held?: boolean;
  charge?: number;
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
  ): void;
  /** Trigger radial hit sparks + vertical bounce / wand recoil when the cat swats or pins the toy! */
  onCatBat(x: number, y: number, dirX?: number): void;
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

  // --- Global foxtail wand physics ---
  const wandTip = { x: width * 0.5, y: height * 0.5, vx: 0, vy: 0 };
  const wandHandle = { x: width * 0.5, y: height * 0.5 };
  let wandBend = 0;
  let wandBendV = 0;
  let wandTrail: TrailPt[] = [];
  let wandFlickTimer = 0;
  let wandFlickDir = 1;

  // --- Physical 2.5D yarn ball + 8-segment Verlet yarn tail ---
  let yarnSpin = 0;
  let yarnZ = 0; // height above floor (px)
  let yarnVz = 0;
  let yarnSquash = 0; // landing/wall impact squash
  let lastYarnPos: { x: number; y: number } | null = null;
  let lastYarnVel = { x: 0, y: 0 };
  let wasYarnHeld = false;
  const TAIL_SEGS = 9;
  const TAIL_SEG_LEN = 11;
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

  function resetYarnTail(x: number, y: number) {
    yarnTail.length = 0;
    for (let i = 0; i < TAIL_SEGS; i++) {
      yarnTail.push({ x: x - i * TAIL_SEG_LEN * 0.7, y: y + i * 2, px: x - i * TAIL_SEG_LEN * 0.7, py: y + i * 2 });
    }
  }

  function drawFoxtailWand(
    dt: number,
    toy: ToySnapshot,
    cursor: { x: number; y: number } | null,
    petPos: { x: number; y: number },
  ) {
    const hand = cursor ?? toy.hand ?? toy.position;
    wandHandle.x = hand.x;
    wandHandle.y = hand.y;

    // Aim plume gently toward the cat while hanging slightly down with flexible spring physics.
    const dx = petPos.x - hand.x;
    const dy = petPos.y - hand.y;
    const dist = Math.hypot(dx, dy) || 1;
    const reach = 74;
    let goalX = hand.x + (dx / dist) * reach;
    let goalY = hand.y + (dy / dist) * reach + 18;
    if (wandFlickTimer > 0) {
      wandFlickTimer = Math.max(0, wandFlickTimer - dt);
      const p = 1 - wandFlickTimer / 0.42;
      goalX += Math.sin(p * Math.PI * 3) * (1 - p * 0.5) * 44 * wandFlickDir;
      goalY -= Math.sin(p * Math.PI) * 26;
    }

    // Spring-damper for the plush foxtail tip
    const k = 185;
    const damp = 15.5;
    wandTip.vx += ((goalX - wandTip.x) * k - wandTip.vx * damp) * dt;
    wandTip.vy += ((goalY - wandTip.y) * k - wandTip.vy * damp) * dt;
    wandTip.x += wandTip.vx * dt;
    wandTip.y += wandTip.vy * dt;

    const tipSpeed = Math.hypot(wandTip.vx, wandTip.vy);
    const targetBend = clamp((wandTip.vx * 0.00055), -0.45, 0.45);
    wandBendV += ((targetBend - wandBend) * 140 - wandBendV * 12) * dt;
    wandBend += wandBendV * dt;

    if (tipSpeed > 90) {
      wandTrail.push({ x: wandTip.x, y: wandTip.y, life: 1 });
      if (wandTrail.length > 14) wandTrail.shift();
    }
    for (const pt of wandTrail) pt.life -= dt * 4.5;
    wandTrail = wandTrail.filter((pt) => pt.life > 0);

    // 1) Silky air trail behind fast flicks
    if (wandTrail.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < wandTrail.length; i++) {
        const a = wandTrail[i - 1];
        const b = wandTrail[i];
        ctx.strokeStyle = `rgba(255, 226, 186, ${b.life * 0.42})`;
        ctx.lineWidth = 4 + b.life * 8;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) Flexible bamboo rod + curved nylon string
    const rodDirX = wandTip.x - hand.x;
    const rodDirY = wandTip.y - hand.y;
    const rodLen = Math.hypot(rodDirX, rodDirY) || 1;
    const ux = rodDirX / rodLen;
    const uy = rodDirY / rodLen;
    const perpX = -uy;
    const perpY = ux;
    // Rod extends back behind the pointer (user's grip) and curves smoothly toward the plume
    const gripX = hand.x - ux * 68;
    const gripY = hand.y - uy * 68 + 18;
    const midX = (gripX + wandTip.x) * 0.5 + perpX * (wandBend * 48 + Math.sin(time * 4) * 3);
    const midY = (gripY + wandTip.y) * 0.5 + perpY * (wandBend * 48) - 8;

    ctx.save();
    ctx.lineCap = 'round';
    // Subtle drop shadow
    ctx.strokeStyle = 'rgba(42, 26, 14, 0.16)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(gripX + 2, gripY + 4);
    ctx.quadraticCurveTo(midX + 2, midY + 4, wandTip.x + 2, wandTip.y + 4);
    ctx.stroke();

    // Warm bamboo rod gradient
    const rodGrad = ctx.createLinearGradient(gripX, gripY, wandTip.x, wandTip.y);
    rodGrad.addColorStop(0, '#9E744B');
    rodGrad.addColorStop(0.55, '#CFA87A');
    rodGrad.addColorStop(1, '#E6CAA2');
    ctx.strokeStyle = rodGrad;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(gripX, gripY);
    ctx.quadraticCurveTo(midX, midY, wandTip.x, wandTip.y);
    ctx.stroke();

    // Cute cork handle grip near cursor
    ctx.strokeStyle = '#7D5434';
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(gripX, gripY);
    ctx.lineTo(gripX + ux * 22, gripY + uy * 22 - 4);
    ctx.stroke();

    // 3) Fluffy foxtail feather plume (matching megyo-wardrobe's warm cream & peach foxtail)
    const angle = Math.atan2(wandTip.y - midY, wandTip.x - midX);
    ctx.translate(wandTip.x, wandTip.y);
    ctx.rotate(angle);

    // Soft feather wisps
    const plumeGrad = ctx.createRadialGradient(14, 0, 2, 16, 0, 24);
    plumeGrad.addColorStop(0, '#FFF8EE');
    plumeGrad.addColorStop(0.55, '#F5D6B3');
    plumeGrad.addColorStop(1, '#E59B6B');
    ctx.fillStyle = plumeGrad;
    ctx.beginPath();
    ctx.moveTo(-2, 0);
    ctx.bezierCurveTo(6, -15, 24, -14, 34, -2);
    ctx.bezierCurveTo(38, 0, 38, 2, 34, 4);
    ctx.bezierCurveTo(24, 14, 6, 15, -2, 0);
    ctx.closePath();
    ctx.fill();

    // Layered foxtail stripes
    ctx.strokeStyle = 'rgba(255, 250, 242, 0.85)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const x0 = 6 + i * 6;
      const h = 9 - i * 1.4;
      ctx.beginPath();
      ctx.moveTo(x0, -h * 0.7);
      ctx.quadraticCurveTo(x0 + 4, 0, x0, h * 0.7);
      ctx.stroke();
    }

    // Tiny coral accent feather + golden jingle bell at the base
    ctx.fillStyle = '#E87B5A';
    ctx.beginPath();
    ctx.ellipse(24, -6, 9, 3.2, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#F2C14E';
    ctx.strokeStyle = '#B88322';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFF7D6';
    ctx.beginPath();
    ctx.arc(-1.4, -1.4, 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawYarnBall(dt: number, toy: ToySnapshot, cursor: { x: number; y: number } | null) {
    const x = toy.position.x;
    const y = toy.position.y;
    const vx = toy.velocity.x;
    const vy = toy.velocity.y;
    const speed = Math.hypot(vx, vy);

    if (!lastYarnPos || yarnTail.length === 0) {
      lastYarnPos = { x, y };
      resetYarnTail(x, y);
    }

    const dx = x - lastYarnPos.x;
    const dy = y - lastYarnPos.y;
    const moved = Math.hypot(dx, dy);
    lastYarnPos = { x, y };

    // Detect sudden release from hand -> launch hop!
    if (wasYarnHeld && !toy.held && speed > 80) {
      yarnVz = Math.min(460, 180 + speed * 0.34);
      spawnSparks(x, y, 6, '#F4A27E', 140);
    }
    wasYarnHeld = Boolean(toy.held);

    // Detect wall bounce (velocity sign flip) -> soft wall squash + puff!
    if (!toy.held) {
      if ((lastYarnVel.x * vx < -1800) || (lastYarnVel.y * vy < -1800)) {
        yarnSquash = 0.24;
        yarnVz = Math.max(yarnVz, 110);
        spawnSparks(x, y, 5, '#FAD2B8', 120);
      }
    }
    lastYarnVel = { x: vx, y: vy };

    // 2.5D vertical bounce physics (gravity + elastic landing squash)
    if (toy.held) {
      yarnZ += (18 - yarnZ) * (1 - Math.exp(-dt * 16));
      yarnVz = 0;
      yarnSquash *= Math.exp(-dt * 12);
    } else {
      yarnVz -= 1480 * dt;
      yarnZ += yarnVz * dt;
      if (yarnZ < 0) {
        yarnZ = 0;
        if (yarnVz < -90) {
          yarnSquash = clamp(-yarnVz / 1200, 0.06, 0.28);
          yarnVz = -yarnVz * 0.54;
        } else {
          yarnVz = 0;
        }
      }
      yarnSquash *= Math.exp(-dt * 12);
    }

    // True rolling spin proportional to distance rolled!
    const radius = 19;
    const rollSign = dx >= 0 ? 1 : -1;
    yarnSpin += (moved / radius) * rollSign;

    // Update 9-segment Verlet yarn tail trailing behind the ball
    yarnTail[0].x = x;
    yarnTail[0].y = y - yarnZ * 0.65;
    for (let i = 1; i < yarnTail.length; i++) {
      const pt = yarnTail[i];
      const nvx = (pt.x - pt.px) * 0.88;
      const nvy = (pt.y - pt.py) * 0.88 + 0.35; // gentle drape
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
        const diff = (d - TAIL_SEG_LEN) / d;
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

    // 1) Throw charge ring + dotted aim cue when holding/charging
    if (toy.held && (toy.charge ?? 0) > 0.02) {
      const ch = clamp(toy.charge ?? 0, 0, 1);
      ctx.save();
      ctx.strokeStyle = `rgba(232, 114, 78, ${0.35 + ch * 0.55})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y - yarnZ, radius + 8 + ch * 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ch);
      ctx.stroke();
      ctx.restore();
    } else if (toy.held && cursor) {
      ctx.save();
      ctx.fillStyle = 'rgba(70, 50, 38, 0.72)';
      ctx.font = '600 11px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('按住甩出毛线球', x, y - yarnZ - radius - 12);
      ctx.restore();
    }

    // 2) Trailing knitted yarn string
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(90, 32, 20, 0.18)';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(yarnTail[0].x, yarnTail[0].y + 3);
    for (let i = 1; i < yarnTail.length; i++) ctx.lineTo(yarnTail[i].x, yarnTail[i].y + 3);
    ctx.stroke();

    ctx.strokeStyle = '#DF6D51';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(yarnTail[0].x, yarnTail[0].y);
    for (let i = 1; i < yarnTail.length; i++) ctx.lineTo(yarnTail[i].x, yarnTail[i].y);
    ctx.stroke();
    ctx.restore();

    // 3) Soft ground shadow (expands & fades as the ball bounces higher)
    const shadowScale = clamp(1 - yarnZ / 160, 0.45, 1);
    ctx.save();
    ctx.fillStyle = `rgba(48, 28, 18, ${0.26 * shadowScale})`;
    ctx.beginPath();
    ctx.ellipse(x, y + radius * 0.78, radius * (0.96 / shadowScale) * 0.92, radius * 0.36 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4) Shaded spinning yarn ball with landing squash-and-stretch
    ctx.save();
    ctx.translate(x, y - yarnZ);
    const sx = 1 + yarnSquash;
    const sy = 1 - yarnSquash * 0.82;
    ctx.scale(sx, sy);

    // Base warm coral sphere gradient
    const grad = ctx.createRadialGradient(-6, -7, 2, 0, 0, radius);
    grad.addColorStop(0, '#FFA889');
    grad.addColorStop(0.55, '#E46E50');
    grad.addColorStop(1, '#A43B26');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    // Clip yarn strand grooves inside the sphere and rotate with `yarnSpin`
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius - 0.5, 0, Math.PI * 2);
    ctx.clip();
    ctx.rotate(yarnSpin);

    const drawBundle = (rot: number, color: string, widthPx: number) => {
      ctx.save();
      ctx.rotate(rot);
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.ellipse(k * 5.2, 0, radius * 0.72, radius * 1.15, 0.2, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    };
    drawBundle(0.15, 'rgba(130, 38, 22, 0.42)', 2.1);
    drawBundle(1.18, 'rgba(255, 206, 182, 0.52)', 1.8);
    drawBundle(2.15, 'rgba(155, 48, 28, 0.38)', 1.9);
    ctx.restore();

    // Soft rim highlight
    ctx.strokeStyle = 'rgba(255, 232, 214, 0.38)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(-2, -2, radius - 2, Math.PI * 1.08, Math.PI * 1.65);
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
      container.appendChild(canvas);
    },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      syncCanvasSize();
    },
    onCatBat(x, y, dirX = 1) {
      if (activeKind === 'yarn') {
        yarnVz = 260 + Math.random() * 160;
        yarnSquash = 0.25;
        spawnSparks(x, y, 9, '#FFB899', 260);
      } else if (activeKind === 'feather') {
        wandTip.vx += (dirX || 1) * 460;
        wandTip.vy -= 220;
        wandBendV += (dirX || 1) * 6.5;
        spawnSparks(x, y, 8, '#FFE3B0', 240);
      } else if (activeKind === 'laser') {
        spawnSparks(x, y, 6, '#FF6878', 180);
      }
    },
    onWandFlick(x, y) {
      wandFlickDir = -wandFlickDir;
      wandFlickTimer = 0.42;
      wandTip.vx += wandFlickDir * 240;
      wandTip.vy -= 120;
      spawnSparks(x, y, 5, '#FFE8BD', 150);
    },
    render(dt, toy, cursor, petPos, enabled) {
      const safeDt = Math.max(0.004, Math.min(0.06, dt || 1 / 60));
      time += safeDt;

      const wantDraw = enabled && toy && (toy.kind === 'feather' || toy.kind === 'yarn' || toy.kind === 'laser');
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

      if (toy && toy.kind !== activeKind) {
        activeKind = toy.kind;
        wandTrail = [];
        laserTrail = [];
        lastYarnPos = null;
        yarnTail.length = 0;
        if (toy.kind === 'feather') {
          const p = cursor ?? toy.position;
          wandTip.x = p.x;
          wandTip.y = p.y;
          wandTip.vx = 0;
          wandTip.vy = 0;
        }
      }

      syncCanvasSize();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      dirty = true;

      if (wantDraw && toy) {
        if (toy.kind === 'feather') drawFoxtailWand(safeDt, toy, cursor, petPos);
        else if (toy.kind === 'yarn') drawYarnBall(safeDt, toy, cursor);
        else if (toy.kind === 'laser') drawLaserDot(safeDt, toy);
      }
      stepSparks(safeDt);
    },
    dispose() {
      canvas.remove();
    },
  };
}
