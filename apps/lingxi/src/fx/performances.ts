// Performances ("特效编排"): short scripted set-pieces that take over the whole screen.
//
// Why a separate layer rather than more entries in actions.json: an action clip can only pose
// the skeleton. A performance is a *sequence* across four systems that have to be timed
// against each other - where the cat walks (life engine), what its body does (clip), what its
// face does (expression), what the camera does, and what appears on the glass (stage-fx). The
// emotional payload lives entirely in that timing: the claw only lands if the scratch marks
// and the screen shake hit on the exact frame the paw reaches the front of its swipe.
//
// Design rules these all obey:
//   - Never take control away for long. Every performance is a few seconds and then hands the
//     cat straight back to its own autonomy; nothing here can strand it.
//   - Never block input. stage-fx is pointer-events:none throughout, and the cat's own
//     click-through hit region is untouched.
//   - Restore what you changed. A performance that borrows the camera angle puts it back.
import { PERFORMANCE_DUBBING } from './performance-dubbing.ts';
import { fxMusic } from './fx-music.ts';
import type { SoundName } from '../voice.ts';
import type { Renderer } from '../../../../packages/desktop-host-contract/index.d.ts';
import type { StageFx } from './stage-fx.ts';

export interface PerformanceContext {
  /** Only the slice of the life engine a performance is allowed to touch. */
  engine: {
    suggestMoveTo(point: { x: number; y: number }, now: number, holdMs?: number, speedMultiplier?: number): void;
    /** Turn on the spot, radians in screen space. Used to end a set piece facing the viewer. */
    turnTo(angle: number): boolean;
    clearIntent(): void;
    /** Keep the cat's own wandering off for `ms` (turning on the spot still works). */
    hold?(ms: number, now: number): void;
    readonly position: { x: number; y: number };
  };
  renderer: Renderer;
  fx: StageFx;
  /** Logical (CSS-pixel) size of the work area. */
  viewport(): { width: number; height: number };
  /** Where the cat is on screen right now, in the same logical pixels. */
  petPosition(): { x: number; y: number };
  /** The voice and sounds (voice.ts), cued from performance-dubbing.ts; absent, the set pieces play silent. */
  dub?: { say(text: string): void; sound(name: SoundName, durationMs?: number): void };
  /** The camera preset to go back to when the performance ends. */
  restoreCamera(): void;
  /** Optional structured telemetry logger (writes performance beat & anchor diagnostics to motion-diag.jsonl). */
  log?(entry: Record<string, unknown>): void;
  now(): number;
}

interface Beat {
  atMs: number;
  run(context: PerformanceContext): void;
}

export interface PerformanceDef {
  id: string;
  name: string;
  description: string;
  durationMs: number;
  beats: Beat[];
}

/**
 * The grammar these are built on, taken from how film and anime actually stage an action beat
 * rather than invented here:
 *
 *   ANTICIPATION (溜め)   a held beat before the move. Without it a charge has no weight.
 *   LOW-ANGLE DOLLY IN    the camera pushes toward the subject as it approaches - the standard
 *                         grammar for a fight climax. Our camera is orthographic, so distance
 *                         cannot produce this; `setPerformanceScale` scales the model instead,
 *                         to an ABSOLUTE size rather than a multiple of the user's - a set
 *                         piece has to read the same whether the pet is set to tiny or large.
 *                         which is the same read (starts far and small, arrives huge).
 *   集中線 SPEED LINES    radial lines converging on the subject during the charge and again
 *                         on contact. Used only on these beats - they work by interrupting the
 *                         normal look of the screen, so continuous use kills them.
 *   IMPACT FRAME          a one-to-two-frame flat colour flash at the moment of contact. It
 *                         resets the viewer's eye and is what makes a hit land rather than
 *                         merely happen.
 *   FOLLOW-THROUGH        the cat does not snap back to neutral; it recoils, cools off, and
 *                         only then retreats.
 *
 * Timings below are in milliseconds from the start of the performance and are matched to the
 * actual keyframes in the clips (claw-screen swipes at 1.35s and 2.65s; kiss-nuzzle closes its
 * eyes at 1.7s), because the entire emotional payload is in that synchronisation.
 */
/**
 * Where a charge starts from: upstage, but deliberately OFF the centre line, alternating sides
 * between runs. A charge straight down the middle from directly above is the one approach with
 * no depth in it at all - the cat grows but never crosses the frame, so nothing moves laterally
 * and the eye gets no parallax to read distance from ("出发点可以从不是正上方，效果应该更优立
 * 体感"). Coming in from a corner makes it cross the screen as it closes, which is what sells
 * the approach as three-dimensional. It also means the cat has to TURN as it charges, which the
 * steering and spine flex now make worth watching.
 */
let approachFromLeft = Math.random() < 0.5;
let lastPoopGround: { x: number; y: number } | null = null;
function approachMark(context: PerformanceContext) {
  approachFromLeft = !approachFromLeft;
  const { width, height } = context.viewport();
  // Close enough for a crisp 1.4-1.6s real 3D sprint into stageMark while still delivering strong diagonal parallax.
  return {
    x: approachFromLeft ? width * 0.24 : width * 0.76,
    y: height * 0.20,
  };
}

/**
 * Radians, screen space, for "square on to the person watching". +y is down the screen.
 *
 * The charge runs in diagonally from upstage, so it arrives about 37 degrees off-axis, and a clip
 * played from there is delivered in three-quarter profile - the spine's presentation twist then
 * cranks the head round to find the camera, which is what the turned-away face after a claw
 * actually was. Squaring up BEFORE the hit, as a visible turn, is both better looking and the
 * order a person would expect: face them, then strike.
 */
const FACING_VIEWER = Math.PI / 2;

/**
 * How much of the screen's height the cat's body fills at each end of a charge, as a fraction.
 *
 * Fractions rather than size multipliers because a multiplier cannot know whether it fits. The
 * previous value, 2.7x the default size, is 110% of a 956px screen at the eye-level camera and
 * 159% at the overhead one - so the climax of the set piece put the cat's face several hundred
 * pixels above the top of the display, which is the opposite of what a close-up is for.
 *
 * 0.62 is close enough to fill the frame and still leave the whole animal, ears included, on
 * screen at every camera angle.
 */
const FAR_HEIGHT = 0.16;
// 0.55 rather than 0.62 so the face is still on screen even when the charge runs out of travel
// time and the cat stops short of its mark - which it does, because the speed is bounded by the
// turning circle. A close-up that only works when everything arrives on schedule is not a
// close-up, it is a coin flip.
const CLOSE_HEIGHT = 0.55;

/**
 * Where it ends up: front and centre, close to the viewer's edge of the screen.
 *
 * The anchor is the cat's FEET, so this has to sit low enough that a body filling CLOSE_HEIGHT of
 * the screen still has its head on it. At 0.62 height the body is ~593px on a 956px screen, so an
 * anchor at 0.88 leaves the face around a quarter of the way down - which is where you want a
 * close-up, and is also why 0.75 was wrong the moment the climax started actually filling the
 * frame.
 */
// The potty scenes: the cat this tall (share of the screen), close enough to read, the floor round it still in frame
const POTTY_HEIGHT = 0.34;
/** Where the cat's rump is on screen (the renderer's, else a guess from where it stands). */
function rumpOf(context: PerformanceContext) {
  const at = context.petPosition();
  return context.renderer.rumpScreenPoint?.() ?? { x: at.x, y: at.y - 0.12 * POTTY_HEIGHT * context.viewport().height };
}
/** The first of these actions the renderer has (the realistic cat's staged ones, else the voxel cat's squat). */
function playFirst(context: PerformanceContext, ...ids: string[]) {
  for (const id of ids) if (context.renderer.playAction?.(id)) return;
}
/** The potty marks' size for the cat at POTTY_HEIGHT: 1 is a cat ~250 px tall. */
function pottySize(context: PerformanceContext) {
  return (POTTY_HEIGHT * context.viewport().height) / 250;
}

function stageMark(context: PerformanceContext) {
  const { width, height } = context.viewport();
  return { x: width * 0.5, y: height * 0.86 };
}

/** Dynamic head/chest anchor for close-up overlay FX (claw slashes, kiss hearts) matching 3D kitten scale. */
function closeUpFaceAnchor(context: PerformanceContext) {
  const head = context.renderer.headScreenPoint?.();
  if (head && Number.isFinite(head.x) && Number.isFinite(head.y)) return head;
  const at = context.petPosition();
  const ext = context.renderer.screenExtent?.();
  return { x: at.x, y: at.y - (ext ? ext.above * 0.72 : 150) };
}

function logPerfBeat(context: PerformanceContext, id: string, beatMs: number, extra: Record<string, unknown> = {}) {
  const vis = context.petPosition();
  const eng = context.engine.position;
  const head = context.renderer.headScreenPoint?.();
  context.log?.({
    kind: 'perf',
    ts: Math.round(Date.now()),
    id,
    beatMs,
    engPos: [Math.round(eng.x), Math.round(eng.y)],
    visPos: [Math.round(vis.x), Math.round(vis.y)],
    gap: Number(Math.hypot(eng.x - vis.x, eng.y - vis.y).toFixed(1)),
    head: head ? [Math.round(head.x), Math.round(head.y)] : null,
    act: context.renderer.playingAction?.id ?? null,
    ...extra,
  });
}

export const PERFORMANCES: PerformanceDef[] = [
  {
    id: 'angry-claw',
    name: '愤怒抓屏',
    description: '从屏幕深处炸毛冲过来，越来越大，站定转身对着你连抓两爪（集中线＋闪白＋震屏），然后退回去',
    durationMs: 9950,
    beats: [
      {
        atMs: 0,
        run(context) {
          // Low angle: a charge shot from eye level reads as coming AT you. From a 3/4 angle it
          // reads as running past you.
          context.renderer.setCameraPreset?.('eye-level');
          context.renderer.playExpression?.('警觉', 1400);
          // Retreat upstage and shrink - this is the "far away" the whole shot is built on.
          context.renderer.setPerformanceScale?.(FAR_HEIGHT, 0.45);
          context.engine.suggestMoveTo(approachMark(context), context.now(), 1400, 6);
          context.fx.vignette(8600, 0.6);
        },
      },
      {
        // ANTICIPATION: it has arrived upstage, turns, and holds. Nothing moves for ~600ms.
        atMs: 1200,
        run(context) {
          context.engine.clearIntent();
          context.renderer.playExpression?.('生气', 7200);
          context.renderer.playAction?.('tail-alert');
        },
      },
      {
        // THE CHARGE: dolly in. The zoom ramp and the travel are deliberately the same length,
        // so it grows exactly as fast as it closes.
        atMs: 1900,
        run(context) {
          // Long enough to ARRIVE, and still ending before the claw. 1150ms was not: the cat
          // travels at most ~630px/s (the speed bound that keeps its turning circle navigable),
          // and the charge is over 600px, so it was stopping a third of the way short and
          // swiping from there - which put its head back off the top of the screen.
          context.engine.suggestMoveTo(stageMark(context), context.now(), 1600, 7);
          context.renderer.setPerformanceScale?.(CLOSE_HEIGHT, 1.2);
          const at = context.petPosition();
          context.fx.speedLines(at.x, at.y, { durationMs: 1400, intensity: 0.95, track: true });
          context.fx.tilt(2.2, 1500);
        },
      },
      {
        // SQUARE UP: planted, and now turning to face the person it is about to swipe at.
        // A visible turn, at the body's own rate - the whole point is that you see it round on
        // you before the hit lands, rather than the hit arriving in profile and the head
        // craning afterwards to find you.
        atMs: 3550,
        run(context) {
          context.engine.clearIntent();
          context.engine.turnTo(FACING_VIEWER);
        },
      },
      {
        // 400ms after the turn starts: 90 degrees at the body's turn rate takes ~310ms, so the
        // cat is square before the first frame of the swipe.
        atMs: 3950,
        run(context) {
          context.renderer.playAction?.('claw-screen');
        },
      },
      {
        // IMPACT 1 - 1.35s into claw-screen, where the left paw reaches the end of its swipe.
        atMs: 5300,
        run(context) {
          const at = context.petPosition();
          const face = closeUpFaceAnchor(context);
          const span = Math.max(48, Math.min(110, (context.renderer.screenExtent?.().halfWidth ?? 80) * 0.52));
          context.fx.impactFrame({ durationMs: 80 });
          context.fx.clawSlash(face.x - span, face.y + 18, { scale: 1.28, rotation: -0.24 });
          context.fx.speedLines(face.x, face.y, { durationMs: 420, intensity: 0.5, track: true });
          context.fx.shake(18, 340);
          logPerfBeat(context, 'angry-claw', 5300, { impact: 1, slashAt: [Math.round(face.x - span), Math.round(face.y + 18)], feet: [Math.round(at.x), Math.round(at.y)] });
        },
      },
      {
        // IMPACT 2 - 2.65s in, the right paw. Harder than the first: a second hit that lands
        // softer than the first reads as the scene losing energy.
        atMs: 6600,
        run(context) {
          const face = closeUpFaceAnchor(context);
          const span = Math.max(54, Math.min(120, (context.renderer.screenExtent?.().halfWidth ?? 80) * 0.58));
          context.fx.impactFrame({ durationMs: 110, color: '#fff2f5' });
          context.fx.clawSlash(face.x + span, face.y + 34, { scale: 1.44, rotation: 0.28 });
          context.fx.speedLines(face.x, face.y, { durationMs: 520, intensity: 0.8, track: true });
          context.fx.shake(26, 440);
          context.fx.tilt(-3, 500);
          logPerfBeat(context, 'angry-claw', 6600, { impact: 2, slashAt: [Math.round(face.x + span), Math.round(face.y + 34)] });
        },
      },
      {
        // FOLLOW-THROUGH: still cross, still big, breathing it off.
        atMs: 7850,
        run(context) {
          context.renderer.playExpression?.('不爽', 2000);
          context.renderer.playAction?.('shake-fur');
        },
      },
      {
        // RETREAT: back off and shrink away, the reverse of the opening.
        atMs: 8750,
        run(context) {
          const { width, height } = context.viewport();
          context.renderer.setPerformanceScale?.(null, 0.9);
          context.engine.suggestMoveTo({ x: width * 0.5, y: height * 0.45 }, context.now(), 1100, 3);
        },
      },
      {
        atMs: 9950,
        run(context) {
          context.renderer.setPerformanceScale?.(null, 0.4);
          context.restoreCamera();
          // Face the viewer again. The retreat walks AWAY, which points the head into the
          // screen, and the spine's presentation twist only recovers about 30 degrees of that -
          // so without this the set piece ends with the expression turned away from the person
          // it was performed for. +PI/2 is down the screen, i.e. toward them.
          context.engine.turnTo(FACING_VIEWER);
        },
      },
    ],
  },
  {
    id: 'kiss-rush',
    name: '飞奔亲亲',
    description: '从屏幕深处跑过来，越来越大，凑到最近处闭眼亲一下（粉色集中线＋爱心满屏），再退回去',
    durationMs: 10150,
    beats: [
      {
        atMs: 0,
        run(context) {
          context.renderer.setCameraPreset?.('eye-level');
          context.renderer.playExpression?.('期待', 3400);
          context.renderer.setPerformanceScale?.(FAR_HEIGHT, 0.45);
          context.engine.suggestMoveTo(approachMark(context), context.now(), 1400, 6);
          context.fx.vignette(8800, 0.45);
        },
      },
      {
        // Anticipation, but a warm one: it spots you and perks up rather than coiling.
        atMs: 1200,
        run(context) {
          context.engine.clearIntent();
          context.renderer.playAction?.('tail-greeting');
        },
      },
      {
        atMs: 1900,
        run(context) {
          // Ends before the nuzzle, not during it - same reason as the claw: a cat that is still
          // travelling when the payoff starts delivers it sideways. Long enough to arrive, too.
          context.engine.suggestMoveTo(stageMark(context), context.now(), 1700, 6);
          context.renderer.setPerformanceScale?.(CLOSE_HEIGHT, 1.3);
          const at = context.petPosition();
          // Pink lines rather than white: same grammar, different emotion.
          context.fx.speedLines(at.x, at.y, { durationMs: 1500, intensity: 0.7, color: 'rgba(255,190,214,0.9)', track: true });
        },
      },
      {
        // Arrive, then turn to face you. A nuzzle aimed past your shoulder is not a nuzzle.
        atMs: 3650,
        run(context) {
          context.engine.clearIntent();
          context.engine.turnTo(FACING_VIEWER);
        },
      },
      {
        atMs: 4050,
        run(context) {
          context.renderer.playExpression?.('撒娇', 3600);
          context.renderer.playAction?.('kiss-nuzzle');
        },
      },
      {
        // THE KISS - 1.7s into kiss-nuzzle, exactly where the clip shuts its eyes.
        atMs: 5750,
        run(context) {
          const face = closeUpFaceAnchor(context);
          context.fx.impactFrame({ durationMs: 150, color: '#ffe3ee' });
          context.fx.hearts(face.x, face.y - 14, 15);
          context.fx.shake(7, 260); // a bump, not a blow
          logPerfBeat(context, 'kiss-rush', 5750, { kissAt: [Math.round(face.x), Math.round(face.y - 14)] });
        },
      },
      {
        atMs: 6550,
        run(context) {
          const face = closeUpFaceAnchor(context);
          const span = Math.max(90, Math.min(220, (context.renderer.screenExtent?.().halfWidth ?? 110) * 1.15));
          context.fx.hearts(face.x - span, face.y + 10, 7);
          context.fx.hearts(face.x + span, face.y - 10, 7);
          context.renderer.playExpression?.('满足', 2400);
        },
      },
      {
        atMs: 8150,
        run(context) {
          const { width, height } = context.viewport();
          context.renderer.setPerformanceScale?.(null, 1.0);
          context.engine.suggestMoveTo({ x: width * 0.5, y: height * 0.45 }, context.now(), 1300, 3);
        },
      },
      {
        atMs: 10150,
        run(context) {
          context.renderer.setPerformanceScale?.(null, 0.4);
          context.restoreCamera();
          // Face the viewer again. The retreat walks AWAY, which points the head into the
          // screen, and the spine's presentation twist only recovers about 30 degrees of that -
          // so without this the set piece ends with the expression turned away from the person
          // it was performed for. +PI/2 is down the screen, i.e. toward them.
          context.engine.turnTo(FACING_VIEWER);
        },
      },
    ],
  },
  {
    id: 'zoomies',
    name: '半夜暴走',
    description: '突然疯跑：贴着屏幕四角冲刺一圈，每次折返都带一串速度线，跑完自己坐下喘气',
    durationMs: 9600,
    beats: [
      {
        atMs: 0,
        run(context) {
          // Stays at the 3/4 angle: this one is about watching it tear around the desktop, which
          // needs ground plane. It is a wide shot, not a close-up.
          context.renderer.setCameraPreset?.('game');
          context.renderer.playExpression?.('玩心', 8000);
          const { width, height } = context.viewport();
          context.engine.suggestMoveTo({ x: width * 0.1, y: height * 0.16 }, context.now(), 1700, 6);
        },
      },
      {
        atMs: 1700,
        run(context) {
          const { width, height } = context.viewport();
          context.engine.suggestMoveTo({ x: width * 0.9, y: height * 0.84 }, context.now(), 1900, 6);
          const at = context.petPosition();
          context.fx.speedLines(at.x, at.y, { durationMs: 620, intensity: 0.45, track: true });
        },
      },
      {
        atMs: 3600,
        run(context) {
          const { width, height } = context.viewport();
          context.engine.suggestMoveTo({ x: width * 0.9, y: height * 0.16 }, context.now(), 1700, 6);
          const at = context.petPosition();
          context.fx.speedLines(at.x, at.y, { durationMs: 620, intensity: 0.45, track: true });
        },
      },
      {
        atMs: 5300,
        run(context) {
          const { width, height } = context.viewport();
          context.engine.suggestMoveTo({ x: width * 0.18, y: height * 0.7 }, context.now(), 1900, 6);
          const at = context.petPosition();
          context.fx.speedLines(at.x, at.y, { durationMs: 620, intensity: 0.45, track: true });
        },
      },
      {
        atMs: 7400,
        run(context) {
          context.engine.clearIntent();
          context.renderer.playAction?.('sit');
          context.renderer.playExpression?.('困困', 2800);
          // Sit down facing the viewer, not facing wherever the last sprint happened to end.
          context.engine.turnTo(FACING_VIEWER);
        },
      },
      {
        atMs: 9600,
        run(context) {
          context.restoreCamera();
        },
      },
    ],
  },
  {
    id: 'pee-at-you',
    name: '对着你尿尿',
    description: '走到你面前，乖乖转身低臀深蹲微翘尾，一道细水流落在屁股下方聚成小水洼；尿完停一拍抖抖毛，得意地走开',
    durationMs: 11000,
    beats: [
      {
        atMs: 0,
        run(context) {
          // the 3/4 camera, not eye level: the joke is on the floor, and from eye level there is no floor
          context.renderer.setCameraPreset?.('game');
          context.renderer.playExpression?.('好奇', 1800);
          context.renderer.setPerformanceScale?.(POTTY_HEIGHT, 0.9);
          context.engine.suggestMoveTo(stageMark(context), context.now(), 1500, 6);
        },
      },
      {
        // planted and kept there (left to itself it wanders off, and walking cancels the clip); the action turns the
        // cat's rump toward the viewer before lowering into the low pee squat
        atMs: 1500,
        run(context) {
          context.engine.clearIntent();
          context.engine.hold?.(7800, context.now());
          playFirst(context, 'potty-pee', 'potty-squat');
          context.renderer.playExpression?.('认真', 4500);
        },
      },
      {
        // settled into the low squat (~1.7 s to turn & squat): gentle stream straight from under the tail onto the floor directly beneath the rump
        atMs: 3200,
        run(context) {
          const rump = () => rumpOf(context), start = rump();
          const cat = POTTY_HEIGHT * context.viewport().height;
          const ground = context.renderer.rumpScreenPoint?.(true) ?? { x: start.x, y: start.y + 0.24 * cat };
          const dirSign = Math.sign(ground.x - context.petPosition().x) || -1;
          context.fx.peeStream(
            rump,
            { x: ground.x + 0.022 * cat * dirSign, y: ground.y + 0.018 * cat },
            3500,
            pottySize(context),
          );
        },
      },
      {
        // Let the stream end at 6700 and leave time for the last drops before standing & shaking fur.
        atMs: 7500,
        run(context) {
          context.renderer.playExpression?.('得意', 1600);
          context.renderer.playAction?.('shake-fur');
        },
      },
      {
        atMs: 9300,
        run(context) {
          const { width, height } = context.viewport();
          context.renderer.setPerformanceScale?.(null, 1.2);
          context.engine.suggestMoveTo({ x: width * 0.62, y: height * 0.55 }, context.now(), 1300, 2);
        },
      },
      {
        atMs: 11000,
        run(context) {
          context.renderer.setPerformanceScale?.(null, 0.3);
          context.restoreCamera();
          context.engine.turnTo(FACING_VIEWER);
        },
      },
    ],
  },
  {
    id: 'poop-at-you',
    name: '对着你拉屎',
    description: '走到你面前，转身弓背深蹲、尾巴高高翘起，回头认真带点害羞地看着你；噗地放个屁，一坨便便一圈圈落在屁股下方地面；起来前爪刨沙埋好，得意地走开',
    durationMs: 10800,
    beats: [
      {
        atMs: 0,
        run(context) {
          context.renderer.setCameraPreset?.('game');
          context.renderer.playExpression?.('好奇', 1800);
          context.renderer.setPerformanceScale?.(POTTY_HEIGHT, 0.9);
          context.engine.suggestMoveTo(stageMark(context), context.now(), 1500, 6);
        },
      },
      {
        // round with its rump to the viewer, down into the arched deep squat, and a shy focused look back
        atMs: 1500,
        run(context) {
          context.engine.clearIntent();
          context.engine.hold?.(7800, context.now());
          playFirst(context, 'potty-poop', 'potty-squat');
          context.renderer.playExpression?.('认真', 4500);
        },
      },
      {
        // settled in the squat: a little puff of air first
        atMs: 3900,
        run(context) {
          const from = rumpOf(context), size = pottySize(context);
          const dirX = from.x < context.petPosition().x ? -0.65 : 0.65;
          context.fx.fart?.(from, size, { x: dirX, y: -0.75 });
          context.renderer.playExpression?.('害羞', 700);
        },
      },
      {
        // and down it comes onto the floor directly under the rump, dropping in 3 natural segments; buried when the cat turns to rake sand
        atMs: 4700,
        run(context) {
          const size = pottySize(context);
          const ground = context.renderer.rumpScreenPoint?.(true) ?? context.petPosition();
          const rump = rumpOf(context);
          lastPoopGround = { x: ground.x, y: ground.y };
          context.fx.softServe?.(() => rumpOf(context), ground, size, 1500, 8150 - 4700, 10650 - 4700);
          context.renderer.playExpression?.('认真', 1800);
          logPerfBeat(context, 'poop-at-you', 4700, {
            rump: [Math.round(rump.x), Math.round(rump.y)],
            ground: [Math.round(ground.x), Math.round(ground.y)],
            size: Number(size.toFixed(2)),
          });
        },
      },
      {
        atMs: 6400,
        run(context) {
          context.renderer.playExpression?.('满足', 1500);
          const ground = lastPoopGround ?? context.renderer.rumpScreenPoint?.(true) ?? context.petPosition();
          const size = pottySize(context);
          context.fx.pottyAccent('scent', ground.x, ground.y - 18 * size);
        },
      },
      {
        // up from the squat (~7.8 s), turn around to FACE the poop, and rake granular sand right onto the saved spot!
        atMs: 7900,
        run(context) {
          context.renderer.playAction?.('potty-dig');
          const ground = lastPoopGround ?? context.renderer.rumpScreenPoint?.(true) ?? context.petPosition();
          context.fx.pottyAccent('sand', ground.x, ground.y);
          logPerfBeat(context, 'poop-at-you', 7900, {
            digAt: [Math.round(ground.x), Math.round(ground.y)],
          });
        },
      },
      {
        atMs: 8550,
        run(context) {
          const ground = lastPoopGround ?? context.renderer.rumpScreenPoint?.(true) ?? context.petPosition();
          context.fx.pottyAccent('sand', ground.x, ground.y - 2);
        },
      },
      {
        atMs: 9300,
        run(context) {
          context.renderer.playExpression?.('得意', 1500);
          const { width, height } = context.viewport();
          context.renderer.setPerformanceScale?.(null, 1.2);
          context.engine.suggestMoveTo({ x: width * 0.62, y: height * 0.55 }, context.now(), 1300, 2);
        },
      },
      {
        atMs: 10800,
        run(context) {
          context.renderer.setPerformanceScale?.(null, 0.3);
          context.restoreCamera();
          context.engine.turnTo(FACING_VIEWER);
        },
      },
    ],
  },
  {
    // The small one: no walk to the middle of the screen, no camera, no change of size - the cat stays where it is (on
    // the border, out of the work) and is cheeky from there. The big set pieces cost the person ten seconds and their
    // screen; a pet that works beside you shows its character in passing ("我没看到一次他对我做小动作，例如放屁").
    id: 'little-toot',
    name: '偷偷放个小屁',
    description: '就在原地，把屁股转向你，噗地放个小屁，自己吓一跳，回头无辜地看你一眼',
    durationMs: 3800,
    beats: [
      {
        atMs: 0,
        run(context) {
          context.engine.clearIntent();
          context.engine.hold?.(3800, context.now());
          // rump toward the middle of the screen - toward the person working there
          const at = context.petPosition(), { width, height } = context.viewport();
          context.engine.turnTo(Math.atan2(at.y - height / 2, at.x - width / 2));
          context.renderer.playExpression?.('认真', 1200);
        },
      },
      {
        atMs: 1300,
        run(context) {
          const from = rumpOf(context), at = context.petPosition(), { width, height } = context.viewport();
          const extent = context.renderer.screenExtent?.();
          const size = extent ? (extent.above + extent.below) / 250 : pottySize(context) * 0.6;
          const toward = { x: width / 2 - at.x, y: height / 2 - at.y }, n = Math.hypot(toward.x, toward.y) || 1;
          context.fx.fart?.(from, size, { x: (toward.x / n) * 0.7, y: -0.6 });
          context.renderer.playExpression?.('惊吓', 700);
        },
      },
      {
        // a look back over its shoulder, all innocence
        atMs: 2100,
        run(context) {
          context.engine.turnTo(FACING_VIEWER);
          context.renderer.playExpression?.('害羞', 1700);
        },
      },
    ],
  },
];

export interface PerformanceRunner {
  /** Start one by id. Returns false for an unknown id. Starting one cancels any other. */
  play(id: string): boolean;
  /** Cancel whatever is running, clear its effects, and restore the camera. */
  stop(): void;
  readonly active: string | null;
  list(): { id: string; name: string; description: string; durationMs: number }[];
}

export function createPerformanceRunner(context: PerformanceContext): PerformanceRunner {
  let active: string | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];

  function cancelTimers() {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
  }

  return {
    get active() {
      return active;
    },

    list() {
      return PERFORMANCES.map(({ id, name, description, durationMs }) => ({ id, name, description, durationMs }));
    },

    play(id: string) {
      const performance = PERFORMANCES.find((entry) => entry.id === id);
      if (!performance) return false;
      // One at a time. Two performances sharing the camera and the cat's destination would
      // fight each other and leave whichever finished last holding a borrowed camera.
      this.stop();
      active = performance.id;
      lastPoopGround = null;
      fxMusic.playForPerformance(performance.id);
      logPerfBeat(context, performance.id, 0, { event: 'start', durationMs: performance.durationMs });
      for (const beat of performance.beats) {
        timers.push(setTimeout(() => {
          beat.run(context);
          logPerfBeat(context, performance.id, beat.atMs, { event: 'beat' });
        }, beat.atMs));
      }
      for (const cue of PERFORMANCE_DUBBING[performance.id] ?? []) {
        timers.push(setTimeout(() => {
          if (cue.say) context.dub?.say(cue.say);
          if (cue.sound) context.dub?.sound(cue.sound, cue.durationMs);
        }, cue.atMs));
      }
      timers.push(
        setTimeout(() => {
          logPerfBeat(context, performance.id, performance.durationMs, { event: 'end' });
          active = null;
          timers = [];
        }, performance.durationMs + 50),
      );
      return true;
    },

    stop() {
      if (!active) return;
      cancelTimers();
      active = null;
      fxMusic.stop();
      context.fx.clear();
      context.engine.clearIntent();
      // Put back everything a performance borrows. The zoom especially: leaving it scaled would
      // silently override the user's own size preset until they next changed it.
      context.renderer.setPerformanceScale?.(null, 0.3);
      context.engine.turnTo(FACING_VIEWER);
      context.restoreCamera();
    },
  };
}
