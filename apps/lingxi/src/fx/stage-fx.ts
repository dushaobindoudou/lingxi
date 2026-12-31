// Full-screen effects layer ("特效").
//
// A DOM/SVG overlay sitting on top of the WebGL canvas, NOT geometry in the 3D scene. Three
// reasons: these effects are meant to read as marks on the glass of your monitor rather than
// as objects in the cat's world; CSS/SVG animation is the right tool for streaks and floating
// particles and costs nothing per frame when idle; and the layer is `pointer-events: none`
// throughout, so a full-screen effect can never swallow a click. That last point is not a
// detail - the companion window covers the entire work area, and anything here that captured
// input would make the desktop unusable for the duration of the effect.
//
// Every effect cleans itself up on animationend, so nothing accumulates across a long session.

/** Who a speech bubble speaks for - see StageFx.setBubbleAttribution. */
export interface BubbleAttribution {
  name: string;
  title?: string;
  badge?: string;
  logo?: string | null;
  markUrl?: string;
  color?: string;
}

import { createGlass, type Glass } from './glass.ts';
import { affection } from './affection.ts';
import { createPottyFx } from './potty-fx.ts';

export interface StageFx {
  mount(container: HTMLElement): void;
  /** Three tapered scratch marks, as if clawed into the screen at this point. */
  clawSlash(x: number, y: number, options?: { scale?: number; rotation?: number }): void;
  /** A burst of hearts drifting up from a point. */
  hearts(x: number, y: number, count?: number): void;
  /** A delicate warm ring ripple at the exact click point for tactile tap feedback. */
  tapRipple?(x: number, y: number): void;
  /** A joyful burst of dried fish snacks and sparkles drifting up when fed a treat. */
  treats(x: number, y: number, count?: number): void;
  /** A small, clean cartoon puddle / poop mark on the floor under the cat (drawn beneath it, so the cat stands over
   *  it), `scale` times its 120 x 70 px. */
  pottyMark(kind: 'pee' | 'poop', x: number, y: number, durationMs: number, scale?: number): void;
  /** The petting hand (the 撸猫 toy) at the pointer, or hidden with null. On the glass, over the cat: as a prop in
   *  the 3D scene it stood on the floor under the pointer's spot - behind the cat whenever the pointer was on it. */
  petHand(at: { x: number; y: number } | null): void;
  /** A stream of pee from `from` (asked again every frame: the cat's own rump) down onto the floor at `to`, a puddle
   *  spreading there and drying off after (fx/potty-fx). `scale` sizes it (1: a cat ~250 px tall). */
  peeStream(from: () => { x: number; y: number }, to: { x: number; y: number }, durationMs: number, scale?: number): void;
  /** A poop flung from `from` at the viewer: it squashes onto the glass at `to`, sticks, and sags down it. */
  flingPoop(from: { x: number; y: number }, to: { x: number; y: number }, scale?: number): void;
  /** A soft-serve poop coming down from the rump (`from`, asked every frame) onto the floor at `at` over `buildMs`,
   *  buried under sand from `coverAtMs`, gone by `goneAtMs` (fx/potty-fx). */
  softServe(from: () => { x: number; y: number }, at: { x: number; y: number }, scale: number, buildMs: number, coverAtMs: number, goneAtMs: number): void;
  /** A few soft puffs of air from under the tail at `at`, drifting toward `drift`. */
  fart(at: { x: number; y: number }, scale?: number, drift?: { x: number; y: number }): void;
  /** Two light sprays of sand and a few wavy scent lines. */
  pottyAccent(kind: 'sand' | 'scent', x: number, y: number): void;
  /** Shake the cat (the WebGL canvas), not the marks - the marks are on the glass. */
  shake(pixels: number, durationMs: number): void;
  /**
   * 集中線 - radial speed lines converging on a point. The single most recognisable piece of
   * anime action grammar: lines bursting in at a moment of impact, or streaking past during a
   * charge. Deliberately reserved for performance beats rather than used continuously, because
   * the effect works by interrupting the normal look of the screen.
   */
  speedLines(
    x: number,
    y: number,
    options?: { durationMs?: number; intensity?: number; color?: string; track?: boolean },
  ): void;
  /** Re-centre every effect that asked to `track`, plus any speech bubble. Called once a frame
   *  by the host with the cat's current screen position. */
  anchorEffects(x: number, y: number): void;
  /**
   * Impact frame - the one- or two-frame solid flash that punctuates contact. It works by
   * interrupting the visual flow entirely and forcing the eye to reset, which is why it is a
   * flat fill rather than a glow.
   */
  impactFrame(options?: { durationMs?: number; color?: string }): void;
  /** Darken the edges of the screen to push attention to the middle. Returns a release fn. */
  vignette(durationMs: number, strength?: number): void;
  /** Roll the whole frame a few degrees - a dutch angle, for aggression. */
  tilt(degrees: number, durationMs: number): void;
  /**
   * A comic speech bubble above the cat's head. Only one at a time: a second line replaces the
   * first rather than stacking, because a pet talking over itself reads as a bug.
   * @param durationMs how long it stays up; it is sized from the text length if omitted.
   * @param source identity carried with the speech; null is the cat itself, while omitted
   * uses the pending performance attribution.
   */
  say(text: string, durationMs?: number, source?: BubbleAttribution | null): void;
  /** Move the current bubble to sit above this screen point. Called every frame while one is
   *  up, because the cat it is anchored to is walking around. */
  anchorBubble(x: number, y: number): void;
  /**
   * Set who the next speech bubble is speaking for.
   *
   * Attribution rides on the BUBBLE rather than floating next to the cat: a mark pinned beside
   * the body is a HUD element that competes with the pet for attention and has no natural moment
   * to leave, whereas a bubble already has a reason to appear and a reason to go away. So the
   * logo lives in the bubble's corner and dies with it.
   *
   * `logo` is whatever the agent generated for itself - an SVG document or a data: URI. It is
   * rendered through an <img>, never inlined into the DOM, because an <img> cannot run script or
   * fetch anything external no matter what the markup says. That is the browser's own guarantee
   * and it is worth more than any sanitiser we could write.
   *
   * `markUrl` is the app's own bundled mark for a known host (ui/icons.ts), used when the agent
   * supplied no logo. `name` is the visible text - the session name when there is one - and
   * `title` the fuller hover text ("Claude Code · 会话名").
   */
  setBubbleAttribution(attribution: BubbleAttribution | null): void;
  /** True while a bubble is showing - the host uses it to skip the anchor work otherwise. */
  readonly speaking: boolean;
  /** Take any bubble down immediately. */
  hush(): void;
  /** Restyle the speech bubble. See BubbleStyle; a partial object leaves the rest alone. */
  setBubbleStyle(style: Partial<BubbleStyle>): void;
  /** Remove everything currently playing (a performance being cancelled). */
  clear(): void;
  dispose(): void;
}

/**
 * How the speech bubble looks. Every value is a CSS custom property on the bubble element, so a
 * user-supplied bubble.json reaches the rendering without any of this code knowing what is in
 * it - which is what makes "colours, fonts and shapes" one mechanism rather than three.
 */
export interface BubbleStyle {
  background: string;
  text: string;
  /** Attribution label; body text keeps `text`. */
  accentText: string;
  border: string;
  borderWidth: number;
  radius: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  /** round = a normal bubble, rect = square corners, cloud = a thought bubble, spiky = a shout. */
  shape: 'round' | 'rect' | 'cloud' | 'spiky';
  shadow: boolean;
  /** Visual material: classic warm cat-eared bubble or studio-matched Liquid Glass. */
  variant?: 'cat' | 'liquid-glass';
  /** Light crystal glass or dark obsidian glass (for liquid-glass variant). */
  appearance?: 'light' | 'dark';
  /** Active character id when customized per companion (e.g. keqing, huangquan). */
  personaId?: string;
  /** Optional character display label for persona styling. */
  personaLabel?: string;
  /** Layered translucent refractive fill gradient (liquid-glass). */
  glassGradient?: string;
  /** Specular top rim highlight (liquid-glass). */
  glassRimTop?: string;
  /** Soft coloured bottom bounce rim (liquid-glass). */
  glassRimBottom?: string;
  /** Hairline outer edge ring for optical separation against any desktop wallpaper. */
  glassOuterBorder?: string;
  /** Subtle interior optical glow tint. */
  glassGlow?: string;
  /** Accent highlight for chips. */
  glassAccent?: string;
  /** Backdrop blur radius, e.g. '16px'. */
  glassBlur?: string;
  /** Scene-adapted optical ink shadow (mirrors --ink-glass-shadow in studio.css). */
  textShadow?: string;
}

export const DEFAULT_BUBBLE_STYLE: BubbleStyle = {
  background: '#ffffff',
  text: '#111720',
  accentText: '#111720',
  border: '#ffffffa8',
  borderWidth: 1,
  radius: 23,
  fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
  fontSize: 16,
  fontWeight: 500,
  shape: 'round',
  shadow: true,
  variant: 'liquid-glass',
  appearance: 'light',
  personaId: undefined,
  personaLabel: undefined,
  glassGradient: 'linear-gradient(155deg, #ffffffec, #ffffffd4 62%, #ffffffe3)',
  glassRimTop: '#fffffff5',
  glassRimBottom: '#ffffff75',
  glassOuterBorder: '#1419261a',
  glassGlow: '#9b6b4f15',
  glassAccent: '#9b6b4f',
  glassBlur: '0px',
  textShadow: '0 .5px 1px #ffffffef, 0 0 4px #ffffffcc',
};

const STYLE_ID = 'lingxi-fx-styles';

/** Injected once. Keyframes live here rather than inline so each effect element stays cheap. */
const CSS = `
.lingxi-fx-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 4;
}
.lingxi-fx-layer.lingxi-fx-floor { z-index: 1; }
.lingxi-fx-hand {
  position: absolute;
  font-size: 64px;
  line-height: 1;
  transform-origin: 50% 70%;
  filter: drop-shadow(0 3px 4px rgba(60, 40, 20, .25));
  transition: opacity 160ms ease-out;
}
.lingxi-fx-claw {
  position: absolute;
  transform-origin: 50% 50%;
  animation: lingxi-claw-fade 1150ms ease-out forwards;
}
.lingxi-fx-claw path {
  stroke-linecap: round;
  fill: none;
  stroke-dasharray: var(--len);
  stroke-dashoffset: var(--len);
  animation: lingxi-claw-draw 130ms ease-in forwards;
}
@keyframes lingxi-claw-draw { to { stroke-dashoffset: 0; } }
@keyframes lingxi-claw-fade {
  0%   { opacity: 0; }
  9%   { opacity: 1; }
  55%  { opacity: 1; }
  100% { opacity: 0; }
}
.lingxi-fx-potty { position:absolute; width:120px; height:70px; transform:translate(-50%,-50%); animation:lingxi-potty var(--dur) ease-in-out forwards; }
.lingxi-fx-potty svg { width:100%; height:100%; overflow:visible; }
@keyframes lingxi-potty { 0% { opacity:0; transform:translate(-50%,-50%) scale(.35); } 18%,75% { opacity:1; transform:translate(-50%,-50%) scale(1); } 100% { opacity:0; transform:translate(-50%,-50%) scale(1.1); } }
.lingxi-fx-scent {
  position: absolute;
  width: 44px;
  height: 54px;
  transform: translate(-50%, -100%);
  pointer-events: none;
  animation: lingxi-scent-rise 1850ms ease-out forwards;
}
@keyframes lingxi-scent-rise {
  0%   { opacity: 0; transform: translate(-50%, -80%) scale(0.7); }
  22%  { opacity: 0.78; transform: translate(-50%, -102%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -148%) scale(1.16); }
}
.lingxi-fx-sand-grain {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
  animation: lingxi-sand-arc var(--dur) cubic-bezier(.22,.68,.4,1) forwards;
}
@keyframes lingxi-sand-arc {
  0%   { opacity: 0; transform: translate(-50%, -50%) scale(0.5); }
  18%  { opacity: 0.95; transform: translate(calc(-50% + var(--mx)), calc(-50% + var(--my))) scale(1); }
  100% { opacity: 0; transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.7); }
}

/* 集中線. Centred ON the focus point rather than covering the layer, so the element can simply
   be moved to follow a subject that is travelling. The group scales down toward its own centre
   while fading, so the lines appear to rush inward at whatever they are centred on. */
.lingxi-fx-speed {
  position: absolute;
  left: 0;
  top: 0;
  animation: lingxi-speed var(--dur) cubic-bezier(.2,.75,.35,1) forwards;
  transform-origin: 50% 50%;
}
@keyframes lingxi-speed {
  0%   { opacity: 0;   transform: translate(-50%, -50%) scale(1.55); }
  16%  { opacity: 1;   transform: translate(-50%, -50%) scale(1.12); }
  70%  { opacity: .75; transform: translate(-50%, -50%) scale(1.0); }
  100% { opacity: 0;   transform: translate(-50%, -50%) scale(.92); }
}
/* Impact frame: a flat fill, not a glow. It has to interrupt the image, not decorate it. */
.lingxi-fx-impact {
  position: absolute;
  inset: 0;
  animation: lingxi-impact var(--dur) steps(3, end) forwards;
}
@keyframes lingxi-impact {
  0%   { opacity: .92; }
  60%  { opacity: .55; }
  100% { opacity: 0; }
}
.lingxi-fx-vignette {
  position: absolute;
  inset: 0;
  animation: lingxi-vignette var(--dur) ease-in-out forwards;
}
@keyframes lingxi-vignette {
  0%, 100% { opacity: 0; }
  18%, 76% { opacity: 1; }
}
/* Use individual CSS transform properties (rotate / translate) so shaking & tilting NEVER clobber
   the 3D kitten canvas's inline transform: translate3d(left, top, 0) screen positioning! */
.lingxi-fx-tilted { animation: lingxi-tilt var(--dur) cubic-bezier(.36,.07,.19,.97); transform-origin: 50% 60%; }
@keyframes lingxi-tilt {
  0%, 100% { rotate: 0deg; }
  22%, 70% { rotate: var(--deg); }
}
.lingxi-fx-tap-ripple {
  position: absolute;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 2px solid rgba(232, 146, 92, 0.72);
  background: radial-gradient(circle, rgba(255, 224, 196, 0.32), rgba(255, 224, 196, 0));
  transform: translate(-50%, -50%) scale(0.35);
  animation: lingxi-tap-ripple 420ms cubic-bezier(.18, .82, .32, 1) forwards;
}
@keyframes lingxi-tap-ripple {
  0% { opacity: 0.9; transform: translate(-50%, -50%) scale(0.35); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1.65); }
}
.lingxi-fx-bubble {
  position: absolute;
  --bubble-y: -100%;
  --bubble-tail-x: 50%;
  transform: translate(-50%, var(--bubble-y));
  width: max-content;
  max-width: min(264px, calc(100% - 28px));
  min-width: 64px;
  box-sizing: border-box;
  padding: 9px 15px;
  border-radius: var(--bubble-radius);
  border: var(--bubble-border-width) solid var(--bubble-border);
  background: var(--bubble-bg);
  color: var(--bubble-text);
  font-family: var(--bubble-font);
  font-size: var(--bubble-size);
  font-weight: var(--bubble-weight);
  line-height: 1.5;
  letter-spacing: 0.015em;
  text-align: left;
  white-space: pre-wrap;
  word-break: normal;
  overflow-wrap: anywhere;
  max-height: calc(100% - 36px);
  display: flex;
  flex-direction: column;
  box-shadow: var(--bubble-shadow), inset 0 1.5px 0 rgba(255, 255, 255, 0.95);
  animation: lingxi-bubble-in 280ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
  transform-origin: var(--bubble-tail-x, 50%) 100%;
  will-change: transform, opacity;
}
/* Cute perky cat ears perched on the top corners of default rounded bubbles */
.lingxi-bubble-ears {
  position: absolute;
  left: 16px;
  right: 16px;
  top: -10px;
  height: 14px;
  display: flex;
  justify-content: space-between;
  pointer-events: none;
}
.lingxi-fx-bubble:not(.shape-round) .lingxi-bubble-ears { display: none; }
.lingxi-bubble-ear {
  width: 20px;
  height: 14px;
  overflow: visible;
  transform-origin: 50% 100%;
  animation: lingxi-ear-perk 420ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
.lingxi-bubble-ear.right { animation-delay: 55ms; }
@keyframes lingxi-ear-perk {
  0%   { transform: scaleY(0.55) rotate(-8deg); }
  60%  { transform: scaleY(1.12) rotate(3deg); }
  100% { transform: scaleY(1) rotate(0deg); }
}
/* Tiny soft paw watermark on cat's own speech bubbles */
.lingxi-bubble-paw {
  position: absolute;
  right: 7px;
  bottom: 5px;
  width: 14px;
  height: 14px;
  opacity: 0.22;
  pointer-events: none;
}
.lingxi-fx-bubble:not(.shape-round) .lingxi-bubble-paw { display: none; }
/* Seamless curved speech tail (SVG, overlaps bottom border cleanly with zero seam) */
.lingxi-bubble-tail {
  position: absolute;
  left: var(--bubble-tail-x, 50%);
  bottom: -8.5px;
  width: 18px;
  height: 10px;
  transform: translateX(-50%);
  overflow: visible;
  pointer-events: none;
}
.lingxi-fx-bubble.below {
  --bubble-y: 0%;
  transform-origin: var(--bubble-tail-x, 50%) 0%;
}
.lingxi-fx-bubble.below .lingxi-bubble-tail {
  top: -8.5px;
  bottom: auto;
  transform: translateX(-50%) scaleY(-1);
}
.lingxi-fx-bubble.shape-cloud .lingxi-bubble-tail,
.lingxi-fx-bubble.shape-spiky .lingxi-bubble-tail {
  display: none;
}
/* A thought bubble trails little puffs instead of a pointer. */
.lingxi-fx-bubble.shape-cloud::after {
  content: "";
  position: absolute;
  left: var(--bubble-tail-x, 50%);
  width: 11px;
  height: 11px;
  margin-left: -5px;
  bottom: -14px;
  background: var(--bubble-bg);
  border: var(--bubble-border-width) solid var(--bubble-border);
  border-radius: 50%;
  box-shadow: -10px 13px 0 calc(var(--bubble-border-width) * -0.8) var(--bubble-bg),
    -10px 13px 0 calc(var(--bubble-border-width) * 0.2) var(--bubble-border);
}
.lingxi-fx-bubble.shape-cloud.below::after {
  top: -14px;
  bottom: auto;
  box-shadow: 10px -13px 0 calc(var(--bubble-border-width) * -0.8) var(--bubble-bg),
    10px -13px 0 calc(var(--bubble-border-width) * 0.2) var(--bubble-border);
}
/* A shout: the outline itself is jagged, so the tail is folded into the clip path. */
.lingxi-fx-bubble.shape-spiky {
  border: none;
  border-radius: 0;
  padding: 16px 22px 22px;
  filter: drop-shadow(0 0 0 var(--bubble-border)) drop-shadow(0 3px 0 var(--bubble-border))
    drop-shadow(0 -3px 0 var(--bubble-border)) drop-shadow(3px 0 0 var(--bubble-border))
    drop-shadow(-3px 0 0 var(--bubble-border));
  clip-path: polygon(
    0% 22%, 7% 14%, 4% 4%, 16% 9%, 22% 0%, 32% 8%, 42% 2%, 50% 10%, 58% 2%, 68% 8%,
    78% 0%, 84% 9%, 96% 4%, 93% 14%, 100% 22%, 93% 32%, 100% 44%, 92% 52%, 98% 62%,
    88% 68%, 92% 80%, 56% 78%, 48% 100%, 42% 78%, 10% 80%, 14% 68%, 3% 62%, 9% 52%,
    0% 44%, 7% 32%
  );
}
.lingxi-fx-bubble.leaving { animation: lingxi-bubble-out 240ms cubic-bezier(0.4, 0, 1, 1) forwards; }

/* Who the cat is speaking for. Sits on the bubble's corner and leaves with it - attribution is
   only meaningful while there is something to attribute, so it needs no life of its own. */
.lingxi-bubble-source {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
  color: var(--bubble-accent-text);
  font-size: .82em;
  font-weight: 600;
  letter-spacing: .02em;
  line-height: 1.2;
}
.lingxi-bubble-source-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lingxi-bubble-source { flex: none; }
.lingxi-bubble-body {
  min-height: 0;
  overflow: auto;
}
.lingxi-bubble-body.short { text-align: center; }
.lingxi-bubble-mark {
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 6px;
  object-fit: contain;
  background: var(--mark-color, rgba(255, 255, 255, 0.14));
  padding: 2px;
  box-sizing: border-box;
  pointer-events: none;
}
.lingxi-bubble-badge {
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 6px;
  display: grid;
  place-items: center;
  background: var(--mark-color, rgba(255, 255, 255, 0.14));
  color: var(--bubble-text);
  font: 700 9px/1 system-ui, sans-serif;
  overflow: hidden;
  pointer-events: none;
}

.lingxi-fx-bubble.variant-liquid-glass {
  --enter: lx-moon;
  --pace: 480ms;
  --bubble-rim-left: #ffffff66;
  --bubble-rim-right: #ffffff38;
  /* The desktop projection already provides a pixel-aligned left edge. */
  transform: translateY(var(--bubble-y));
  padding: 9px 17px;
  min-width: 0;
  max-width: min(332px, calc(100% - 32px));
  line-height: 1.54;
  letter-spacing: .01em;
  background: var(--bubble-glass-bg, var(--bubble-bg));
  border: var(--bubble-border-width, 1px) solid var(--bubble-border, #ffffffa8);
  outline: none;
  -webkit-backdrop-filter: saturate(135%) blur(var(--bubble-glass-blur, 0px));
  backdrop-filter: saturate(135%) blur(var(--bubble-glass-blur, 0px));
  box-shadow:
    inset 0 1px 0 var(--bubble-rim-top, transparent),
    inset 1px 0 1px var(--bubble-rim-left), inset -1px 0 1px var(--bubble-rim-right),
    inset 0 -1px 0 var(--bubble-rim-bottom, transparent),
    0 0 0 .5px var(--bubble-outer-border, transparent),
    var(--bubble-shadow);
  text-shadow: var(--bubble-text-shadow, none);
  animation: var(--enter) var(--pace) cubic-bezier(.2,.75,.22,1) backwards;
}
.lingxi-fx-bubble.variant-liquid-glass.appearance-light {
  /* Keep crisp ink and unmistakable frame separation even over bright white desktop apps. */
  background: linear-gradient(155deg, rgba(255, 255, 255, 0.96), rgba(244, 248, 255, 0.93) 62%, rgba(255, 255, 255, 0.95));
  color: #0c121b;
  text-shadow: none;
  box-shadow:
    inset 0 1px 0 var(--bubble-rim-top, transparent),
    inset 1px 0 1px var(--bubble-rim-left), inset -1px 0 1px var(--bubble-rim-right),
    inset 0 -1px 0 var(--bubble-rim-bottom, transparent),
    0 0 0 1px rgba(15, 23, 42, 0.16),
    0 3px 10px rgba(15, 23, 42, 0.14),
    0 10px 26px rgba(15, 23, 42, 0.14);
}
.lingxi-fx-bubble.variant-liquid-glass.appearance-light .lingxi-bubble-source {
  color: #0c121b;
}
.lingxi-fx-bubble.variant-liquid-glass.appearance-dark {
  --bubble-rim-left: #ffffff30;
  --bubble-rim-right: #ffffff1a;
  -webkit-backdrop-filter: saturate(135%) brightness(1.025) blur(var(--bubble-glass-blur, 0px));
  backdrop-filter: saturate(135%) brightness(1.025) blur(var(--bubble-glass-blur, 0px));
}
.lingxi-fx-bubble.variant-liquid-glass::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  background:
    radial-gradient(ellipse 62% 35% at 30% 0%, #ffffff59, transparent 80%),
    radial-gradient(ellipse 58% 28% at 72% 106%, #ffffff5c, transparent 85%);
}
.lingxi-fx-bubble.variant-liquid-glass.appearance-dark::before { opacity: .45; }
.lingxi-fx-bubble.variant-liquid-glass .lingxi-bubble-body {
  position: relative;
  text-align: start;
  text-wrap: pretty;
  line-break: strict;
}
.lingxi-fx-bubble.variant-liquid-glass .lingxi-bubble-source {
  font: 600 12px/1.4 -apple-system, "PingFang SC", sans-serif;
  margin-bottom: 3px;
  max-width: 100%;
}
.lingxi-fx-bubble.variant-liquid-glass .lingxi-bubble-mark,
.lingxi-fx-bubble.variant-liquid-glass .lingxi-bubble-badge {
  width: 16px;
  height: 16px;
  border-radius: 50%;
}
/* Position stays on transform. Independent translate/scale never overwrite
   head tracking or the flip at the top edge of the desktop. */
.lingxi-fx-bubble.persona-keqing    { --enter: lx-star;    --pace: 340ms; }
.lingxi-fx-bubble.persona-huangquan { --enter: lx-mist;    --pace: 560ms; }
.lingxi-fx-bubble.persona-jinliu    { --enter: lx-moon;    --pace: 490ms; }
.lingxi-fx-bubble.persona-yaemiko   { --enter: lx-petal;   --pace: 520ms; }
.lingxi-fx-bubble.persona-raiden    { --enter: lx-thunder; --pace: 380ms; }
.lingxi-fx-bubble.persona-furina    { --enter: lx-wave;    --pace: 540ms; }

@keyframes lx-star {
  from { opacity: 0; translate: -12px 3px; scale: .93; }
  68% { opacity: 1; translate: 2px 0; }
}
@keyframes lx-mist {
  from { opacity: 0; translate: 0 -8px; }
  65% { opacity: .85; }
}
@keyframes lx-moon {
  from { opacity: 0; translate: 0 11px; }
  60% { opacity: .96; }
}
@keyframes lx-petal {
  from { opacity: 0; translate: 10px -6px; rotate: 2.5deg; }
  70% { opacity: 1; translate: -1px 1px; rotate: -.5deg; }
}
@keyframes lx-thunder {
  from { opacity: 0; scale: .82 1; filter: brightness(1.4); }
  55% { opacity: 1; scale: 1.015 1; filter: brightness(1.08); }
}
@keyframes lx-wave {
  from { opacity: 0; scale: .9; translate: 0 9px; }
  50% { opacity: 1; scale: 1.025; translate: 0 -4px; }
  78% { scale: .994; translate: 0 1px; }
}
.lingxi-fx-bubble.variant-liquid-glass.leaving { animation: lx-dissolve 230ms ease-in forwards; }
@keyframes lx-dissolve { to { opacity: 0; translate: 0 -4px; } }
@media (prefers-reduced-motion: reduce) {
  .lingxi-fx-bubble.variant-liquid-glass, .lingxi-fx-bubble.variant-liquid-glass.leaving { animation: none; }
}
@media (prefers-reduced-transparency: reduce) {
  .lingxi-fx-bubble.variant-liquid-glass {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    background: #f5f6fa;
    text-shadow: none;
  }
  .lingxi-fx-bubble.variant-liquid-glass.appearance-dark {
    background: #1a1528;
  }
}
@keyframes lingxi-bubble-in {
  0%   { opacity: 0; transform: translate(-50%, calc(var(--bubble-y, -100%) + 6px)) scale(0.84); }
  100% { opacity: 1; transform: translate(-50%, var(--bubble-y, -100%)) scale(1); }
}
@keyframes lingxi-bubble-out {
  0%   { opacity: 1; transform: translate(-50%, var(--bubble-y, -100%)) scale(1); }
  100% { opacity: 0; transform: translate(-50%, calc(var(--bubble-y, -100%) - 10px)) scale(0.92); }
}
.lingxi-fx-shaking { animation: lingxi-shake var(--dur) cubic-bezier(.36,.07,.19,.97); }
@keyframes lingxi-shake {
  0%, 100% { translate: 0 0; }
  10% { translate: calc(var(--amp) * -1) calc(var(--amp) * .4); }
  22% { translate: var(--amp) calc(var(--amp) * -.5); }
  35% { translate: calc(var(--amp) * -.75) calc(var(--amp) * -.3); }
  48% { translate: calc(var(--amp) * .7) calc(var(--amp) * .45); }
  62% { translate: calc(var(--amp) * -.45) calc(var(--amp) * .2); }
  78% { translate: calc(var(--amp) * .28) calc(var(--amp) * -.18); }
  90% { translate: calc(var(--amp) * -.12) 0; }
}
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}



/** How long a set attribution waits for its bubble before it is dropped unused. */
const ATTRIBUTION_TTL_MS = 3000;

/** `onSay`: every line that goes up in a bubble, as shown (the voice reads it - voice.ts).
 *  `getBubbleAnchor`: optional live cat-head query so every new bubble spawns directly above
 *  the cat on frame 0 (never flashing at (0, 0) or jumping from a stale previous location). */
export function createStageFx(options: {
  onSay?: (text: string) => void;
  getBubbleAnchor?: () => { x: number; y: number } | null;
} = {}): StageFx {
  let layer: HTMLDivElement | null = null;
  // what lies on the floor rather than on the glass: under the (transparent) canvas, so the cat covers it where it
  // stands on it
  let floor: HTMLDivElement | null = null;
  let hand: HTMLDivElement | null = null;
  let glass: Glass | null = null;
  const potty = createPottyFx(() => floor ?? layer, () => layer);
  let handAt: { x: number; y: number } | null = null;
  let handTilt = 0;
  /** Who the next bubble speaks for, or null for the cat speaking as itself. */
  let attribution: BubbleAttribution | null = null;
  let attributionAt = 0;
  let stageContainer: HTMLElement | null = null;
  let shakeTarget: HTMLElement | null = null;
  function resolveShakeTarget(): HTMLElement | null {
    if (shakeTarget?.isConnected) return shakeTarget;
    if (!stageContainer) return null;
    shakeTarget =
      stageContainer.querySelector<HTMLElement>('canvas.lx-kitten-canvas')
      ?? stageContainer.querySelector<HTMLElement>('canvas');
    return shakeTarget;
  }
  let bubbleStyle: BubbleStyle = { ...DEFAULT_BUBBLE_STYLE };
  let bubble: HTMLDivElement | null = null;
  let bubbleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Where the current bubble was last anchored (plus measured size so image/font reflow re-centers). */
  let bubbleAnchoredAt: { bubble: HTMLDivElement; x: number; y: number; w: number; h: number; vw: number; vh: number } | null = null;
  /** Last known cat-head screen coordinate so new bubbles spawn directly over the cat (never flashing at 0,0!). */
  let lastBubbleAnchor: { x: number; y: number } | null = null;
  /** Effects that follow the cat rather than staying where they were fired. */
  const tracked = new Set<SVGElement>();

  function positionBubble(x: number, y: number, force = false) {
    if (!bubble) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    lastBubbleAnchor = { x, y };
    const rx = Math.round(x);
    const ry = Math.round(y);
    const width = bubble.offsetWidth || 0;
    const height = bubble.offsetHeight || 0;
    const viewportWidth = layer?.clientWidth || width || 1200;
    const viewportHeight = layer?.clientHeight || height || 800;
    if (
      !force
      && bubbleAnchoredAt?.bubble === bubble
      && bubbleAnchoredAt.x === rx
      && bubbleAnchoredAt.y === ry
      && bubbleAnchoredAt.w === width
      && bubbleAnchoredAt.h === height
      && bubbleAnchoredAt.vw === viewportWidth
      && bubbleAnchoredAt.vh === viewportHeight
    ) {
      return;
    }
    bubbleAnchoredAt = { bubble, x: rx, y: ry, w: width, h: height, vw: viewportWidth, vh: viewportHeight };
    const inset = 16;
    const isGlass = bubble.className.includes('variant-liquid-glass');
    const earHeadroom = isGlass ? 0 : 14;
    const minCenter = Math.min(viewportWidth / 2, width / 2 + inset);
    const maxCenter = Math.max(viewportWidth / 2, viewportWidth - width / 2 - inset);
    const safeX = Math.max(minCenter, Math.min(maxCenter, x));
    const left = safeX - width / 2;
    // Keep tail aligned with the cat's head while staying well inside the pill's rounded corners.
    const tailPercent = Math.max(16, Math.min(84, ((x - left) / Math.max(1, width)) * 100));
    bubble.style.setProperty('--bubble-tail-x', `${tailPercent}%`);

    const aboveTop = y - height;
    const belowTop = y;
    const canFitAbove = aboveTop >= inset + earHeadroom;
    const canFitBelow = belowTop + height <= viewportHeight - inset;
    const below = !canFitAbove && canFitBelow;
    if (typeof bubble.classList?.toggle === 'function') {
      bubble.classList.toggle('below', below);
    } else if (below) {
      bubble.classList?.add('below');
    } else {
      bubble.classList?.remove('below');
    }
    const visualTop = below
      ? belowTop
      : Math.max(inset + earHeadroom, Math.min(Math.max(inset + earHeadroom, viewportHeight - height - inset), aboveTop));
    bubble.style.left = `${Math.round(isGlass ? left : safeX)}px`;
    bubble.style.top = `${Math.round(below ? visualTop : visualTop + height)}px`;
    if (bubble.style.visibility === 'hidden') bubble.style.visibility = '';
  }

  function moveTo(node: SVGElement, x: number, y: number) {
    node.style.left = `${Math.round(x)}px`;
    node.style.top = `${Math.round(y)}px`;
  }

  /** Remove `node` once ITS OWN animation finishes, with a timer as the backstop for the case
   *  where the element never actually animates (reduced-motion, a backgrounded window).
   *
   *  The `event.target === node` guard is load-bearing, not defensive: animationend bubbles.
   *  A claw slash is an <svg> with a 1150ms fade whose three child <path>s each run their own
   *  130ms stroke-draw; without the guard the first path finishing drawing bubbled up here and
   *  tore the whole slash down after 130ms, so the marks flickered and vanished instead of
   *  being raked across the screen and fading. */
  function autoRemove(node: Element, maxMs: number, onRemove?: () => void) {
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      onRemove?.();
      node.remove();
    };
    node.addEventListener('animationend', (event) => {
      if (event.target === node) remove();
    });
    setTimeout(remove, maxMs);
  }

  return {
    mount(container: HTMLElement) {
      ensureStyles();
      stageContainer = container;
      layer = document.createElement('div');
      layer.className = 'lingxi-fx-layer';
      container.append(layer);
      if (typeof document !== 'undefined' && typeof container.prepend === 'function') glass = createGlass(container);
      if (typeof container.prepend === 'function') {
        floor = document.createElement('div');
        floor.className = 'lingxi-fx-layer lingxi-fx-floor';
        container.prepend(floor);
      }
      shakeTarget = resolveShakeTarget();
    },

    clawSlash(x, y, options = {}) {
      if (!layer) return;
      const scale = options.scale ?? 1;
      const width = 260 * scale;
      const height = 300 * scale;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'lingxi-fx-claw');
      svg.setAttribute('viewBox', '0 0 260 300');
      svg.style.width = `${width}px`;
      svg.style.height = `${height}px`;
      svg.style.left = `${x - width / 2}px`;
      svg.style.top = `${y - height / 2}px`;
      const rotation = options.rotation ?? (Math.random() - 0.5) * 0.5;
      svg.style.transform = `rotate(${rotation}rad)`;

      // Four strokes, close together and thin. Claw marks read as claw marks because they are
      // a tight parallel set - spread them out or thicken them and they stop being scratches
      // and become bars of light, which is exactly what the first version looked like on
      // screen. The middle two are the longest and heaviest, as with a real paw.
      const strokes: [number, number, number, number][] = [
        // startX, stroke width, start delay, length fraction
        [96, 3.4, 0, 0.82],
        [120, 5.2, 26, 1.0],
        [144, 4.8, 48, 0.96],
        [167, 3.0, 72, 0.78],
      ];
      for (const [startX, thickness, delayMs, lengthFraction] of strokes) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const drift = (Math.random() - 0.5) * 9;
        const top = 12 + (1 - lengthFraction) * 120;
        const bottom = 292 - (1 - lengthFraction) * 80;
        const mid = (top + bottom) / 2;
        // Slight S-curve: a swipe arcs, it does not travel in a straight line.
        const d =
          `M ${startX} ${top} C ${startX + 9 + drift} ${mid - 40}, ` +
          `${startX + 2 + drift} ${mid + 40}, ${startX + 17 + drift} ${bottom}`;
        path.setAttribute('d', d);
        path.setAttribute('stroke', 'rgba(255,252,252,0.95)');
        path.setAttribute('stroke-width', String(thickness));
        path.style.setProperty('--len', '340');
        path.style.animationDelay = `${delayMs}ms`;
        path.style.filter = 'drop-shadow(0 0 3px rgba(255,120,150,0.9)) drop-shadow(0 0 8px rgba(255,60,110,0.45))';
        svg.append(path);
      }
      layer.append(svg);
      autoRemove(svg, 1600);
    },

    hearts(x, y, count = 9) {
      if (layer) affection(layer, x, y, count);
    },

    treats(x, y, count = 8) {
      if (layer) affection(layer, x, y, count, true);
    },

    tapRipple(x, y) {
      if (!layer) return;
      const ring = document.createElement('div');
      ring.className = 'lingxi-fx-tap-ripple';
      ring.style.left = `${x}px`;
      ring.style.top = `${y}px`;
      layer.append(ring);
      autoRemove(ring, 480);
    },

    petHand(at) {
      if (!layer) return;
      if (!at) {
        if (hand) hand.style.opacity = '0';
        handAt = null;
        return;
      }
      if (!hand || !hand.isConnected) {
        hand = document.createElement('div');
        hand.className = 'lingxi-fx-hand';
        hand.textContent = '\u{1FAF3}\u{1F3FB}'; // palm down, a light skin tone: a hand laid on the fur
        layer.append(hand);
      }
      // leaning a little into the stroke, eased
      const dx = handAt ? at.x - handAt.x : 0;
      handTilt += (Math.max(-18, Math.min(18, dx * 1.5)) - handTilt) * 0.2;
      handAt = { ...at };
      hand.style.opacity = '1';
      hand.style.left = `${Math.round(at.x - 32)}px`;
      hand.style.top = `${Math.round(at.y - 40)}px`;
      hand.style.transform = `rotate(${handTilt.toFixed(1)}deg)`;
    },

    peeStream(from, to, durationMs, scale = 1) {
      // onto the floor, a puddle (drops on the glass, round with a highlight, read as bubbles)
      potty.puddle(from, to, durationMs, scale);
    },

    flingPoop(from, to, scale = 1) {
      glass?.fling(from, to, scale);
    },

    softServe(from, at, scale, buildMs, coverAtMs, goneAtMs) {
      potty.softServe(from, at, scale, buildMs, coverAtMs, goneAtMs);
    },

    fart(at, scale = 1, drift) {
      potty.fart(at, scale, drift);
    },

    pottyMark(kind, x, y, durationMs, scale = 1) {
      const under = floor ?? layer;
      if (!under) return;
      const node = document.createElement('div');
      node.className = 'lingxi-fx-potty';
      node.dataset.kind = kind;
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.setProperty('--dur', `${durationMs}ms`);
      node.style.width = `${120 * scale}px`;
      node.style.height = `${70 * scale}px`;
      // SVG keeps the mark crisp on both the small voxel cat and the larger realistic cat.
      node.innerHTML = kind === 'pee'
        ? '<svg viewBox="0 0 120 70" aria-hidden="true"><ellipse cx="60" cy="45" rx="49" ry="18" fill="#ddc46b" opacity=".28"/><ellipse cx="60" cy="41" rx="42" ry="11" fill="#fff6b9" opacity=".46"/><path d="M37 40 Q50 34 72 38" fill="none" stroke="#fff" stroke-width="3" opacity=".72" stroke-linecap="round"/><path d="M60 1 Q54 17 62 36" fill="none" stroke="#e6cb71" stroke-width="2.5" opacity=".7" stroke-linecap="round"/></svg>'
        : '<svg viewBox="0 0 120 70" aria-hidden="true"><ellipse cx="60" cy="53" rx="45" ry="13" fill="#e6d7b2" opacity=".6"/><path d="M36 51 Q40 35 53 37 Q51 25 65 28 Q72 26 77 39 Q88 39 88 52Z" fill="#9a765d"/><path d="M48 38 Q55 35 65 38" fill="none" stroke="#c9aa89" stroke-width="3" stroke-linecap="round"/><circle cx="73" cy="39" r="2" fill="#c9aa89"/></svg>';
      under.append(node);
      autoRemove(node, durationMs + 150);
    },

    pottyAccent(kind, x, y) {
      if (!layer) return;
      if (kind === 'scent') {
        if (typeof document.createElementNS !== 'function') return;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'lingxi-fx-scent');
        svg.setAttribute('viewBox', '0 0 44 54');
        svg.style.left = `${x}px`;
        svg.style.top = `${y}px`;
        svg.innerHTML =
          '<path d="M12 48 Q7 38 13 28 Q19 18 12 8" fill="none" stroke="rgba(168,142,102,0.58)" stroke-width="2.1" stroke-linecap="round"/>' +
          '<path d="M23 50 Q18 39 24 27 Q30 16 23 5" fill="none" stroke="rgba(154,128,88,0.68)" stroke-width="2.3" stroke-linecap="round"/>' +
          '<path d="M33 47 Q28 38 34 29 Q39 20 33 11" fill="none" stroke="rgba(176,152,114,0.52)" stroke-width="1.9" stroke-linecap="round"/>';
        layer.append(svg);
        autoRemove(svg, 1950);
        return;
      }
      // Realistic arcing litter/sand particles kicked toward the poop mound
      const colors = ['#d6bf92', '#c5a976', '#e4d2ad', '#b39460'];
      for (let i = 0; i < 16; i += 1) {
        const grain = document.createElement('span');
        grain.className = 'lingxi-fx-sand-grain';
        const size = 2.4 + (i % 4) * 1.1;
        const spread = (Math.random() - 0.5) * 44;
        const peakY = -18 - Math.random() * 24;
        const endX = spread * 1.15;
        const endY = 4 + (Math.random() - 0.5) * 12;
        grain.style.width = `${size}px`;
        grain.style.height = `${size}px`;
        grain.style.background = colors[i % colors.length];
        grain.style.left = `${x + (Math.random() - 0.5) * 16}px`;
        grain.style.top = `${y + (Math.random() - 0.5) * 6}px`;
        grain.style.setProperty('--mx', `${(endX * 0.48).toFixed(1)}px`);
        grain.style.setProperty('--my', `${peakY.toFixed(1)}px`);
        grain.style.setProperty('--dx', `${endX.toFixed(1)}px`);
        grain.style.setProperty('--dy', `${endY.toFixed(1)}px`);
        grain.style.setProperty('--dur', `${460 + Math.round(Math.random() * 280)}ms`);
        grain.style.animationDelay = `${(i % 6) * 65}ms`;
        layer.append(grain);
        autoRemove(grain, 1250);
      }
    },

    shake(pixels, durationMs) {
      const target = resolveShakeTarget();
      if (!target) return;
      // Restart cleanly if a second shake lands while the first is still running - without
      // this, re-adding the class mid-animation does nothing at all.
      target.classList.remove('lingxi-fx-shaking');
      void target.offsetWidth; // force reflow so the animation can be re-triggered
      target.style.setProperty('--amp', `${pixels}px`);
      target.style.setProperty('--dur', `${durationMs}ms`);
      target.classList.add('lingxi-fx-shaking');
      setTimeout(() => target.classList.remove('lingxi-fx-shaking'), durationMs + 60);
    },

    speedLines(x, y, options = {}) {
      if (!layer) return;
      const durationMs = options.durationMs ?? 700;
      const intensity = Math.max(0.1, Math.min(1, options.intensity ?? 0.75));
      const color = options.color ?? 'rgba(255,255,255,0.85)';
      const rect = layer.getBoundingClientRect();
      // One square canvas centred on the focus, big enough to reach every corner from anywhere.
      const span = Math.hypot(rect.width || 1600, rect.height || 1000) * 2;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'lingxi-fx-speed');
      svg.setAttribute('viewBox', `${-span / 2} ${-span / 2} ${span} ${span}`);
      svg.style.width = `${span}px`;
      svg.style.height = `${span}px`;
      svg.style.setProperty('--dur', `${durationMs}ms`);

      // Each line is a thin triangle: wide out at the edge, converging to a point near the
      // centre. Angles are jittered rather than evenly spaced - a perfectly regular fan reads
      // as a machine part, not as drawn speed lines.
      const count = Math.round(34 + intensity * 46);
      const outer = span / 2;
      // The clear middle is what keeps the subject readable inside the burst.
      const innerBase = Math.min(rect.width || 1600, rect.height || 1000) * (0.16 + (1 - intensity) * 0.1);
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * (Math.PI * 2) / count;
        const inner = innerBase * (0.75 + Math.random() * 0.6);
        const spread = (0.004 + Math.random() * 0.016) * (0.5 + intensity);
        const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        poly.setAttribute(
          'points',
          `${Math.cos(angle) * inner},${Math.sin(angle) * inner} ` +
            `${Math.cos(angle - spread) * outer},${Math.sin(angle - spread) * outer} ` +
            `${Math.cos(angle + spread) * outer},${Math.sin(angle + spread) * outer}`,
        );
        poly.setAttribute('fill', color);
        poly.setAttribute('opacity', String(0.35 + Math.random() * 0.6));
        svg.append(poly);
      }
      svg.style.transform = 'translate(-50%, -50%)';
      moveTo(svg, x, y);
      // Tracked effects follow the cat. A burst fired at the moment a charge STARTS is centred
      // wherever the cat was standing then - and the cat immediately runs away from it, leaving
      // the focus burning on an empty patch of desktop while the subject is elsewhere. Anchoring
      // it to the cat is what makes it read as the cat bursting out of the focus.
      if (options.track) tracked.add(svg);
      layer.append(svg);
      autoRemove(svg, durationMs + 260, () => tracked.delete(svg));
    },

    impactFrame(options = {}) {
      if (!layer) return;
      const durationMs = options.durationMs ?? 90;
      const flash = document.createElement('div');
      flash.className = 'lingxi-fx-impact';
      flash.style.background = options.color ?? '#ffffff';
      flash.style.setProperty('--dur', `${durationMs}ms`);
      layer.append(flash);
      autoRemove(flash, durationMs + 200);
    },

    vignette(durationMs, strength = 0.7) {
      if (!layer) return;
      const node = document.createElement('div');
      node.className = 'lingxi-fx-vignette';
      node.style.background =
        `radial-gradient(ellipse at center, rgba(0,0,0,0) 38%, rgba(0,0,0,${strength * 0.55}) 78%, rgba(0,0,0,${strength}) 100%)`;
      node.style.setProperty('--dur', `${durationMs}ms`);
      layer.append(node);
      autoRemove(node, durationMs + 200);
    },

    tilt(degrees, durationMs) {
      const target = resolveShakeTarget();
      if (!target) return;
      target.classList.remove('lingxi-fx-tilted');
      void target.offsetWidth;
      target.style.setProperty('--deg', `${degrees}deg`);
      target.style.setProperty('--dur', `${durationMs}ms`);
      target.classList.add('lingxi-fx-tilted');
      setTimeout(() => target.classList.remove('lingxi-fx-tilted'), durationMs + 60);
    },

    get speaking() {
      return bubble != null;
    },

    setBubbleAttribution(next) {
      attribution = next;
      attributionAt = performance.now();
    },

    say(text, durationMs, explicitSource) {
      if (!layer) return;
      const trimmed = text.trim().slice(0, 140);
      if (!trimmed) return;
      this.hush();
      options.onSay?.(trimmed);
      // Long lines need longer on screen; short ones should not linger.
      const hold = durationMs ?? (bubbleStyle.variant === 'liquid-glass'
        ? Math.min(14000, Math.max(4200, 2900 + Array.from(trimmed).length * 110))
        : Math.min(9000, 1800 + trimmed.length * 130));
      const node = document.createElement('div');
      const isGlass = bubbleStyle.variant === 'liquid-glass';
      const isDarkGlass = isGlass && bubbleStyle.appearance === 'dark';
      const classes = [
        'lingxi-fx-bubble',
        `shape-${bubbleStyle.shape}`,
        isGlass ? 'variant-liquid-glass' : 'variant-cat',
        isDarkGlass ? 'appearance-dark' : 'appearance-light',
      ];
      if (bubbleStyle.personaId) classes.push(`persona-${bubbleStyle.personaId}`);
      node.className = classes.join(' ');
      if (bubbleStyle.personaId && typeof node.setAttribute === 'function') {
        node.setAttribute('data-persona', bubbleStyle.personaId);
      }
      node.style.setProperty('--bubble-bg', bubbleStyle.background);
      node.style.setProperty('--bubble-text', bubbleStyle.text);
      node.style.setProperty('--bubble-accent-text', bubbleStyle.accentText);
      node.style.setProperty('--bubble-border', bubbleStyle.border);
      node.style.setProperty('--bubble-border-width', `${bubbleStyle.borderWidth}px`);
      node.style.setProperty('--bubble-radius', bubbleStyle.shape === 'rect' ? '2px' : `${bubbleStyle.radius}px`);
      node.style.setProperty('--bubble-font', bubbleStyle.fontFamily);
      node.style.setProperty('--bubble-size', `${bubbleStyle.fontSize}px`);
      node.style.setProperty('--bubble-weight', String(bubbleStyle.fontWeight));
      if (isGlass) {
        if (bubbleStyle.glassGradient) node.style.setProperty('--bubble-glass-bg', bubbleStyle.glassGradient);
        if (bubbleStyle.glassRimTop) node.style.setProperty('--bubble-rim-top', bubbleStyle.glassRimTop);
        if (bubbleStyle.glassRimBottom) node.style.setProperty('--bubble-rim-bottom', bubbleStyle.glassRimBottom);
        if (bubbleStyle.glassOuterBorder) node.style.setProperty('--bubble-outer-border', bubbleStyle.glassOuterBorder);
        if (bubbleStyle.glassGlow) node.style.setProperty('--bubble-glass-glow', bubbleStyle.glassGlow);
        if (bubbleStyle.glassAccent) node.style.setProperty('--bubble-glass-accent', bubbleStyle.glassAccent);
        if (bubbleStyle.glassBlur) node.style.setProperty('--bubble-glass-blur', bubbleStyle.glassBlur);
        if (bubbleStyle.textShadow) node.style.setProperty('--bubble-text-shadow', bubbleStyle.textShadow);
      }
      // The hard offset shadow is comic-book depth - right for a shout (spiky), too loud for a
      // quiet line. Soft shapes get a diffuse lift instead.
      node.style.setProperty(
        '--bubble-shadow',
        !bubbleStyle.shadow
          ? '0 0 transparent'
          : bubbleStyle.shape === 'spiky'
            ? '0 6px 0 rgba(47, 42, 51, 0.18), 0 10px 22px rgba(0, 0, 0, 0.28)'
            : isGlass
              ? isDarkGlass
                ? '0 6px 16px rgba(13, 8, 36, .21), 0 2px 4px rgba(13, 8, 36, .12)'
                : '0 1px 2px #191d281c, 0 5px 15px #161a2919'
              : '0 2px 6px rgba(47, 42, 51, 0.07), 0 14px 32px rgba(47, 42, 51, 0.13)',
      );
      const body = document.createElement('div');
      body.className = `lingxi-bubble-body${trimmed.length <= 12 && !trimmed.includes('\n') ? ' short' : ''}`;
      body.textContent = trimmed;
      // Attribution is for the ONE bubble it was set for, which arrives right behind it. It used
      // to stick: after any agent spoke once, every later bubble - a reminder, the cat's own
      // line when petted - wore that agent's mark and session name.
      // Transported speech carries its own identity: intervening speech, another agent,
      // or a busy webview must not steal/expire it. Undefined retains the performance API.
      const source = explicitSource !== undefined
        ? explicitSource
        : attribution && performance.now() - attributionAt < ATTRIBUTION_TTL_MS ? attribution : null;
      attribution = null;
      const sourceRow = source ? document.createElement('div') : null;
      if (sourceRow) sourceRow.className = 'lingxi-bubble-source';
      const makeBadge = () => {
        if (!source?.badge) return null;
        const fallback = document.createElement('span');
        fallback.className = 'lingxi-bubble-badge';
        fallback.textContent = source.badge.slice(0, 2);
        fallback.title = source.name;
        if (source.color) fallback.style.setProperty('--mark-color', source.color);
        return fallback;
      };
      // The agent's own logo wins; a known host without one falls back to the mark the app
      // ships for it (a bundled asset URL, not agent-supplied markup).
      const markSrc = source?.logo
        ? source.logo.startsWith('data:')
          ? source.logo
          : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source.logo)}`
        : source?.markUrl;
      if (source && markSrc) {
        // <img> rather than inline markup, deliberately: an <img> is a hard sandbox for SVG -
        // no script, no external fetches - so an agent-generated document cannot reach anything.
        const mark = document.createElement('img');
        mark.className = 'lingxi-bubble-mark';
        mark.alt = source.name;
        mark.title = source.title ?? source.name;
        mark.src = markSrc;
        if (source.color) mark.style.setProperty('--mark-color', source.color);
        // Fall back to the short registered badge if a supplied image cannot be decoded.
        mark.addEventListener('error', () => {
          const fallback = makeBadge();
          if (fallback) mark.replaceWith(fallback);
          else mark.remove();
          if (bubble === node && lastBubbleAnchor) positionBubble(lastBubbleAnchor.x, lastBubbleAnchor.y, true);
        });
        mark.addEventListener('load', () => {
          if (bubble === node && lastBubbleAnchor) positionBubble(lastBubbleAnchor.x, lastBubbleAnchor.y, true);
        });
        sourceRow?.append(mark);
      } else if (source?.badge) {
        sourceRow?.append(makeBadge()!);
      }
      if (typeof document.createElementNS === 'function') {
        if (!isGlass) {
          const ears = document.createElement('div');
          ears.className = 'lingxi-bubble-ears';
          ears.setAttribute('aria-hidden', 'true');
          ears.innerHTML =
            '<svg class="lingxi-bubble-ear left" viewBox="0 0 20 14"><path d="M2 13 C2 5 6 1 9.5 1.5 C13 2 16 7 18 13 Z" fill="var(--bubble-bg)" stroke="var(--bubble-border)" stroke-width="1.5" stroke-linejoin="round"/><path d="M5.5 12 C6 7.5 8 4.8 9.6 5.2 C11.4 5.6 13 8.2 14.2 12 Z" fill="#FFD1DC"/><rect x="2.2" y="10.2" width="15.6" height="5" fill="var(--bubble-bg)"/></svg>' +
            '<svg class="lingxi-bubble-ear right" viewBox="0 0 20 14"><path d="M18 13 C18 5 14 1 10.5 1.5 C7 2 4 7 2 13 Z" fill="var(--bubble-bg)" stroke="var(--bubble-border)" stroke-width="1.5" stroke-linejoin="round"/><path d="M14.5 12 C14 7.5 12 4.8 10.4 5.2 C8.6 5.6 7 8.2 5.8 12 Z" fill="#FFD1DC"/><rect x="2.2" y="10.2" width="15.6" height="5" fill="var(--bubble-bg)"/></svg>';
          node.append(ears);
        }
      }
      if (sourceRow && source) {
        const name = document.createElement('span');
        name.className = 'lingxi-bubble-source-name';
        name.textContent = source.name;
        if (source.title) name.title = source.title;
        sourceRow.append(name);
        node.append(sourceRow);
      }
      node.append(body);
      if (typeof document.createElementNS === 'function') {
        if (!isGlass) {
          if (!sourceRow) {
            const paw = document.createElement('span');
            paw.className = 'lingxi-bubble-paw';
            paw.setAttribute('aria-hidden', 'true');
            paw.innerHTML =
              '<svg viewBox="0 0 20 20" width="14" height="14" fill="#E39A7E"><circle cx="6.2" cy="7.4" r="2.1"/><circle cx="10.2" cy="5.8" r="2.1"/><circle cx="14.2" cy="7.6" r="2.1"/><path d="M10 9.6 C6.9 9.6 5.2 12.2 5.8 14.4 C6.2 15.8 7.8 16.4 10 16.0 C12.2 16.4 13.8 15.8 14.2 14.4 C14.8 12.2 13.1 9.6 10 9.6 Z"/></svg>';
            node.append(paw);
          }
          const tail = document.createElement('span');
          tail.className = 'lingxi-bubble-tail';
          tail.setAttribute('aria-hidden', 'true');
          tail.innerHTML =
            '<svg viewBox="0 0 18 10" width="18" height="10" style="overflow:visible;display:block"><path d="M1 -2.5 L17 -2.5 L17 0.5 L10.6 8.4 Q9 10.2 7.4 8.4 L1 0.5 Z" fill="var(--bubble-bg)"/><path d="M1.4 0.2 L7.5 8.3 Q9 10.1 10.5 8.3 L16.6 0.2" fill="none" stroke="var(--bubble-border)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          node.append(tail);
        }
      }
      const liveAnchor = options.getBubbleAnchor?.() ?? lastBubbleAnchor;
      if (!liveAnchor) {
        // Hide until first anchorBubble() delivers real cat coordinates so it NEVER flashes at (0, 0).
        node.style.visibility = 'hidden';
      }
      layer.append(node);
      bubble = node;
      bubbleAnchoredAt = null;
      if (liveAnchor) {
        positionBubble(liveAnchor.x, liveAnchor.y, true);
      }
      bubbleTimer = setTimeout(() => {
        if (bubble !== node) return;
        node.classList.add('leaving');
        bubbleTimer = setTimeout(() => {
          node.remove();
          if (bubble === node) {
            bubble = null;
            bubbleAnchoredAt = null;
          }
        }, 250);
      }, hold);
    },

    setBubbleStyle(style) {
      const next = { ...bubbleStyle, ...style };
      if (next.variant !== bubbleStyle.variant || next.personaId !== bubbleStyle.personaId) {
        // A carried-over line must not appear to come from the next companion.
        if (bubble) this.hush();
      }
      bubbleStyle = next;
      if (bubble) {
        const isGlass = bubbleStyle.variant === 'liquid-glass';
        const isDarkGlass = isGlass && bubbleStyle.appearance === 'dark';
        bubble.classList.toggle('appearance-dark', isDarkGlass);
        bubble.classList.toggle('appearance-light', !isDarkGlass);
        bubble.style.setProperty('--bubble-bg', bubbleStyle.background);
        bubble.style.setProperty('--bubble-text', bubbleStyle.text);
        bubble.style.setProperty('--bubble-accent-text', bubbleStyle.accentText);
        bubble.style.setProperty('--bubble-border', bubbleStyle.border);
        bubble.style.setProperty('--bubble-border-width', `${bubbleStyle.borderWidth}px`);
        bubble.style.setProperty('--bubble-radius', bubbleStyle.shape === 'rect' ? '2px' : `${bubbleStyle.radius}px`);
        bubble.style.setProperty('--bubble-font', bubbleStyle.fontFamily);
        bubble.style.setProperty('--bubble-size', `${bubbleStyle.fontSize}px`);
        bubble.style.setProperty('--bubble-weight', String(bubbleStyle.fontWeight));
        if (isGlass) {
          if (bubbleStyle.glassGradient) bubble.style.setProperty('--bubble-glass-bg', bubbleStyle.glassGradient);
          if (bubbleStyle.glassRimTop) bubble.style.setProperty('--bubble-rim-top', bubbleStyle.glassRimTop);
          if (bubbleStyle.glassRimBottom) bubble.style.setProperty('--bubble-rim-bottom', bubbleStyle.glassRimBottom);
          if (bubbleStyle.glassOuterBorder) bubble.style.setProperty('--bubble-outer-border', bubbleStyle.glassOuterBorder);
          if (bubbleStyle.glassGlow) bubble.style.setProperty('--bubble-glass-glow', bubbleStyle.glassGlow);
          if (bubbleStyle.glassAccent) bubble.style.setProperty('--bubble-glass-accent', bubbleStyle.glassAccent);
          if (bubbleStyle.glassBlur) bubble.style.setProperty('--bubble-glass-blur', bubbleStyle.glassBlur);
          if (bubbleStyle.textShadow) bubble.style.setProperty('--bubble-text-shadow', bubbleStyle.textShadow);
        }
        bubble.style.setProperty(
          '--bubble-shadow',
          !bubbleStyle.shadow
            ? '0 0 transparent'
            : bubbleStyle.shape === 'spiky'
              ? '0 6px 0 rgba(47, 42, 51, 0.18), 0 10px 22px rgba(0, 0, 0, 0.28)'
              : isGlass
                ? isDarkGlass
                  ? '0 6px 16px rgba(13, 8, 36, .21), 0 2px 4px rgba(13, 8, 36, .12)'
                  : '0 1px 2px #191d281c, 0 5px 15px #161a2919'
                : '0 2px 6px rgba(47, 42, 51, 0.07), 0 14px 32px rgba(47, 42, 51, 0.13)',
        );
      }
    },

    anchorEffects(x, y) {
      for (const node of tracked) moveTo(node, x, y);
    },

    anchorBubble(x, y) {
      positionBubble(x, y);
    },

    hush() {
      if (bubbleTimer) clearTimeout(bubbleTimer);
      bubbleTimer = null;
      bubble?.remove();
      bubble = null;
      bubbleAnchoredAt = null;
    },

    clear() {
      this.hush();
      tracked.clear();
      if (layer) layer.replaceChildren();
      floor?.replaceChildren();
      glass?.clear();
      potty.clear();
      shakeTarget?.classList.remove('lingxi-fx-shaking');
      shakeTarget?.classList.remove('lingxi-fx-tilted');
    },

    dispose() {
      layer?.remove();
      layer = null;
      floor?.remove();
      floor = null;
      glass?.dispose();
      glass = null;
      shakeTarget = null;
      stageContainer = null;
    },
  };
}
