// The app's real voxel cat, living on the landing page.
//
// Same driving sequence as apps/lingxi/src/app-harness.ts (renderer + life engine + stage fx),
// minus Tauri: the page is the desktop, the viewport is the screen. Nothing here re-implements
// behaviour - wandering, cursor avoidance, toys and clips all come from the app's own code, so
// what a visitor plays with is what they would download.
import { createThreeRenderer } from '../../lingxi/src/renderer.ts';
import { frameDelta } from '../../lingxi/src/animation-clock.ts';
import { createStageFx, type BubbleAttribution } from '../../lingxi/src/fx/stage-fx.ts';
import { createLifeEngine, DEFAULT_WANDER_SPEED } from '../../../packages/life-engine/src/index.mjs';
import claudeMarkUrl from '../../../integrations/hosts/claude/assets/claude-mark.svg';
import { line } from './i18n.ts';

export type Toy = 'yarn' | 'feather' | 'laser';

export const CLAUDE: BubbleAttribution = { name: 'Claude Code', markUrl: claudeMarkUrl };

export interface CatStage {
  readonly position: { x: number; y: number };
  say(text: string, ms?: number, source?: BubbleAttribution | null): void;
  /** Take down the speech bubble now. */
  hush(): void;
  /** Play a clip and hold a face; either may be omitted. */
  react(action: string | null, expression?: string | null, holdMs?: number): void;
  /** Walk to a viewport point and stay around it for holdMs. */
  walkTo(x: number, y: number, holdMs?: number, speed?: number): void;
  /** Stay put (sleeping, loafing) for ms. */
  stay(ms: number): void;
  hearts(count?: number): void;
  setToy(kind: Toy | null): void;
  /** Body height as a fraction of the viewport, or null for the everyday desktop size. */
  setStageSize(fraction: number | null, seconds?: number): void;
  /** Where the cat may wander, as fractions of the viewport height (top of its roaming band). */
  setRoamTop(fraction: number): void;
}

export function mountCat(stage: HTMLElement): CatStage {
  const renderer = createThreeRenderer();
  renderer.mount(stage);
  const fx = createStageFx();
  fx.mount(stage);

  let width = stage.clientWidth;
  let height = stage.clientHeight;
  const small = () => width < 640;
  renderer.resize(width, height);
  renderer.setScale(small() ? 0.3 : 0.4);

  const engine = createLifeEngine({
    bounds: { width, height },
    position: { x: width * (small() ? 0.7 : 0.8), y: height * 0.88 },
  });
  let roamTop = 0.7;

  function syncMargins() {
    const extent = renderer.screenExtent?.();
    if (!extent) return;
    const { above, below, halfWidth } = extent;
    const body = above + below;
    if (!(body > 0) || !(halfWidth > 0)) return;
    const side = Math.max(24, halfWidth * 0.8);
    engine.setMargins({
      left: halfWidth * 0.5,
      right: halfWidth * 0.5,
      top: above,
      bottom: Math.max(below, 6),
      // The cat roams the floor of the page: below the copy, above the bottom edge.
      roam: { left: side, right: side, top: Math.max(above, height * roamTop), bottom: Math.max(below, 10) + 8 },
    });
  }

  let cursor: { x: number; y: number } | null = null;
  window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') cursor = { x: e.clientX, y: e.clientY }; }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { cursor = null; });

  window.addEventListener('resize', () => {
    width = stage.clientWidth;
    height = stage.clientHeight;
    renderer.resize(width, height);
    renderer.setScale(small() ? 0.3 : 0.4);
    engine.setBounds({ width, height });
    syncMargins();
  });

  // A click on the cat (not on a link or button underneath it) is a pat.
  const PATS = ['head-bump', 'kiss-nuzzle', 'paw-wave', 'meow', 'tail-greeting', 'play-bow'];
  const FACES = ['撒娇', '开心', '陶醉', '闪亮', '害羞'];
  let patCount = 0;
  window.addEventListener('pointerdown', (e) => {
    const point = { x: e.clientX, y: e.clientY };
    if ((e.target as HTMLElement).closest('a, button, input, pre, .terminal')) return;
    if (!renderer.hitTest(point, true)) {
      // With the yarn out, a click anywhere sends the ball rolling toward it.
      const toy = engine.toy as { kind: string; position: { x: number; y: number } } | null;
      if (toy?.kind === 'yarn') {
        const dx = point.x - toy.position.x;
        const dy = point.y - toy.position.y;
        const d = Math.hypot(dx, dy) || 1;
        const speed = Math.min(900, 380 + d * 0.9);
        engine.throwToy({ x: (dx / d) * speed, y: (dy / d) * speed });
      }
      return;
    }
    patCount += 1;
    renderer.playAction?.(PATS[patCount % PATS.length]);
    renderer.playExpression?.(FACES[patCount % FACES.length], 2600);
    engine.hold(2600, performance.now());
    const head = renderer.headScreenPoint?.();
    fx.hearts(head?.x ?? point.x, (head?.y ?? point.y) - 10, 4);
    if (patCount === 3) fx.say(line('pat3'), 2400);
    if (patCount === 8) fx.say(line('pat8'), 2800);
  });

  let lastFrameAt: number | null = null;
  let frameCount = 0;
  let overCat = false;
  let hit = false;
  function frame(now: number) {
    try {
      const dt = frameDelta(lastFrameAt, now, 'voxel');
      lastFrameAt = now;
      const pace = renderer.locomotionPace?.();
      engine.setPace(pace ? Math.min(1, pace / DEFAULT_WANDER_SPEED) : 1);
      // The precise hit test reads pixels back from the GPU, which stalls the pipeline: only
      // every 6th frame, and only with a cursor near the cat's anchor.
      if (!cursor) hit = false;
      else if (frameCount % 6 === 0) {
        const at = engine.position;
        hit = Math.hypot(cursor.x - at.x, cursor.y - at.y) < height * 0.45 && renderer.hitTest(cursor, true);
      }
      const snapshot = engine.tick(now, cursor, hit);
      renderer.render(snapshot, dt, cursor);
      fx.anchorEffects(snapshot.position.x, snapshot.position.y);
      if (fx.speaking) {
        const head = renderer.headScreenPoint?.();
        if (head) fx.anchorBubble(head.x, head.y - 18);
      }
      if (hit !== overCat) { overCat = hit; document.body.classList.toggle('over-cat', hit); }
      // The extent changes with clips and the stage-size zoom; re-measure a few times a second.
      if (frameCount++ % 20 === 0) syncMargins();
    } catch (error) {
      if (frameCount < 3) console.error('[lingxi-site] frame', error);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    get position() { return engine.position; },
    say(text, ms = 3000, source = null) { fx.say(text, ms, source); },
    hush() { fx.hush(); },
    react(action, expression = null, holdMs = 2600) {
      if (action) renderer.playAction?.(action);
      if (expression) renderer.playExpression?.(expression, holdMs);
    },
    walkTo(x, y, holdMs = 5000, speed = 1.4) {
      engine.clearIntent();
      engine.suggestMoveTo({ x, y }, performance.now(), holdMs, speed);
    },
    stay(ms) { engine.hold(ms, performance.now()); },
    hearts(count = 5) {
      const head = renderer.headScreenPoint?.();
      if (head) fx.hearts(head.x, head.y - 10, count);
    },
    setToy(kind) {
      if (!kind) { engine.clearToy(); return; }
      const from = engine.position;
      const dir = from.x > width / 2 ? -1 : 1;
      engine.setToy(kind, { x: from.x + dir * 90, y: from.y - 10 });
      // Toss the ball across the floor rather than leaving it in hand at the cat's feet.
      if (kind === 'yarn') engine.throwToy({ x: dir * (480 + Math.random() * 240), y: -60 });
    },
    setStageSize(fraction, seconds = 0.9) {
      renderer.setPerformanceScale?.(fraction, seconds);
    },
    setRoamTop(fraction) { roamTop = fraction; syncMargins(); },
  };
}

/**
 * A second, framed cat for the "Two looks" card: the same renderer held in place at a portrait
 * size, so the block cat can be seen up close while the free one keeps wandering the page.
 * Renders only while the card is on screen.
 */
export function mountPortrait(container: HTMLElement): void {
  const renderer = createThreeRenderer();
  renderer.mount(container);
  let width = container.clientWidth;
  let height = container.clientHeight;
  renderer.resize(width, height);
  renderer.setScale(0.5);
  renderer.setCameraPreset?.('eye-level');
  renderer.setPerformanceScale?.(0.62, 0.01);
  const engine = createLifeEngine({ bounds: { width, height }, position: { x: width / 2, y: height * 0.8 } });

  let cursor: { x: number; y: number } | null = null;
  container.addEventListener('pointermove', (e) => {
    const r = container.getBoundingClientRect();
    cursor = { x: e.clientX - r.left, y: e.clientY - r.top };
  });
  container.addEventListener('pointerleave', () => { cursor = null; });
  const TRICKS = ['play-bow', 'paw-wave', 'roll-left', 'stretch-front', 'meow', 'shake-fur'];
  let trick = 0;
  container.addEventListener('click', () => { renderer.playAction?.(TRICKS[trick++ % TRICKS.length]); renderer.playExpression?.('开心', 2000); });
  new ResizeObserver(() => {
    width = container.clientWidth;
    height = container.clientHeight;
    renderer.resize(width, height);
    engine.setBounds({ width, height });
  }).observe(container);

  let visible = false;
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }, { rootMargin: '100px' }).observe(container);
  let lastFrameAt: number | null = null;
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (!visible) { lastFrameAt = null; return; }
    try {
      const dt = frameDelta(lastFrameAt, now, 'voxel');
      lastFrameAt = now;
      const snapshot = { ...engine.tick(now, null), state: 'idle', position: { x: width / 2, y: height * 0.82 }, facing: 1 as const };
      renderer.render(snapshot, dt, cursor);
    } catch (error) {
      console.error('[lingxi-site] portrait frame', error);
    }
  }
  requestAnimationFrame(frame);
}
