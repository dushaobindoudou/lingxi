// Cinema-grade 3D WebGL ultimate-skill VFX for Lingxi humanoid companions.
// Rebuilt around the grammar of 3A / short-video hit effects:
//   1. Staged silhouette + rotating halo sigils (ground + back rune portal)
//   2. Charge converge streaks -> white-hot impact flash -> dual shockwaves
//   3. Geometry ribbons (spiral flow trails) + procedural lightning + stage spots
//   4. Curved multi-layer sword arcs with white core + chromatic fringes
//   5. Multi-shape additive GPU particles (4-point stars, petals, glass bubbles, glints)
// Timeline is locked to the rig cue clock so preview and desktop stay 1:1.
import * as THREE from 'three';
import { screenUltimateFx } from './ultimate-screen-fx.ts';
const electroThumb = new URL('../assets/ult-thumbs/ult-electro.webp', import.meta.url).href;
const eclipseThumb = new URL('../assets/ult-thumbs/ult-eclipse.webp', import.meta.url).href;
const hydroThumb = new URL('../assets/ult-thumbs/ult-hydro.webp', import.meta.url).href;
const sakuraThumb = new URL('../assets/ult-thumbs/ult-sakura.webp', import.meta.url).href;

export type HumanUltimateId = 'ult-electro' | 'ult-eclipse' | 'ult-hydro' | 'ult-sakura';

export interface HumanUltimateSpec {
  id: HumanUltimateId;
  label: string;
  subtitle: string;
  thumb: string;
  durationMs: number;
  accent: string;
  expression: '专注' | '开心' | '温柔';
}

export const HUMAN_ULTIMATES: readonly HumanUltimateSpec[] = [
  { id: 'ult-electro', label: '雷楔星斩', subtitle: '奥义 · 雷刃断空', thumb: electroThumb, durationMs: 3600, accent: '#c084ff', expression: '专注' },
  { id: 'ult-eclipse', label: '虚无红月', subtitle: '奥义 · 绯月居合', thumb: eclipseThumb, durationMs: 4000, accent: '#ff4868', expression: '专注' },
  { id: 'ult-hydro', label: '圣泉星澜', subtitle: '奥义 · 潮汐礼赞', thumb: hydroThumb, durationMs: 3800, accent: '#4cd6ff', expression: '开心' },
  { id: 'ult-sakura', label: '狐火结界', subtitle: '奥义 · 千樱狐舞', thumb: sakuraThumb, durationMs: 3800, accent: '#ff8cc6', expression: '温柔' },
] as const;

interface Palette {
  a: string;
  b: string;
  c: string;
  gold: string;
  burst: number;
}

const PALETTES: Record<HumanUltimateId, Palette> = {
  'ult-electro': { a: '#7c3cff', b: '#f7ecff', c: '#3ed8ff', gold: '#ffd76a', burst: 0.24 },
  'ult-eclipse': { a: '#ff234c', b: '#ffe6ea', c: '#ff8a36', gold: '#ffd36a', burst: 0.40 },
  'ult-hydro': { a: '#1aa6ff', b: '#e9fdff', c: '#7de9ff', gold: '#ffe378', burst: 0.22 },
  'ult-sakura': { a: '#ff4fa3', b: '#fff0f8', c: '#ffd36e', gold: '#ffe27a', burst: 0.24 },
};

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/* ── Ground / portal sigil ──────────────────────────────────────────── */
const SIGIL_FRAG = /* glsl */ `
precision highp float;
uniform int uMode;
uniform float uTime;
uniform float uFade;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float line = 0.0;
  if (uMode == 0) {
    float ring1 = smoothstep(0.026, 0.0, abs(r - 0.92));
    float ring2 = smoothstep(0.020, 0.0, abs(r - 0.70));
    float ring3 = smoothstep(0.016, 0.0, abs(r - 0.40));
    float star = smoothstep(0.028, 0.0, abs(r - (0.56 + 0.22 * cos(a * 8.0 + uTime * 3.2))));
    float star2 = smoothstep(0.018, 0.0, abs(r - (0.48 + 0.20 * cos(a * 8.0 - uTime * 2.0 + 0.4)))) * 0.65;
    float runes = step(0.52, sin(a * 28.0 - uTime * 4.6)) * smoothstep(0.055, 0.0, abs(r - 0.82));
    float spokes = smoothstep(0.024, 0.0, abs(sin(a * 8.0 + uTime * 1.2))) * smoothstep(0.92, 0.28, r) * 0.42;
    float teeth = smoothstep(0.030, 0.0, abs(sin(a * 32.0 + uTime * 2.4))) * smoothstep(0.16, 0.0, abs(r - 0.30)) * 0.55;
    line = ring1 * 1.15 + ring2 * 0.9 + ring3 * 0.9 + star * 1.2 + star2 + runes * 0.7 + spokes + teeth;
  } else if (uMode == 1) {
    float wave1 = smoothstep(0.030, 0.0, abs(r - fract(uTime * 0.55)));
    float wave2 = smoothstep(0.026, 0.0, abs(r - fract(uTime * 0.55 + 0.5)));
    float rim = smoothstep(0.026, 0.0, abs(r - 0.90 + 0.022 * sin(a * 12.0 + uTime * 4.2)));
    float crack = pow(max(0.0, sin(a * 14.0 + sin(a * 3.0 + uTime) * 2.0)), 18.0) * smoothstep(0.86, 0.1, r);
    float crescent = smoothstep(0.020, 0.0, abs(r - (0.58 + 0.07 * cos(a - uTime * 0.8))));
    line = (wave1 + wave2) * 0.85 + rim * 1.15 + crack * 0.62 + crescent * 0.55;
  } else if (uMode == 2) {
    float r1 = smoothstep(0.024, 0.0, abs(r - fract(uTime * 0.50)));
    float r2 = smoothstep(0.024, 0.0, abs(r - fract(uTime * 0.50 + 0.33)));
    float r3 = smoothstep(0.024, 0.0, abs(r - fract(uTime * 0.50 + 0.66)));
    float caustic = pow(0.5 + 0.5 * sin(r * 24.0 - uTime * 5.6 + sin(a * 6.0) * 1.6), 5.0) * smoothstep(0.95, 0.22, r) * 0.55;
    float crest = smoothstep(0.022, 0.0, abs(r - (0.80 + 0.055 * sin(a * 10.0 - uTime * 2.4))));
    float petals = smoothstep(0.020, 0.0, abs(r - (0.44 + 0.18 * cos(a * 6.0 + uTime * 1.5))));
    line = (r1 + r2 + r3) * 0.72 + caustic + crest * 1.05 + petals * 0.75;
  } else {
    float petal = 0.56 + 0.24 * cos(a * 5.0 - uTime * 1.6);
    float flower = smoothstep(0.026, 0.0, abs(r - petal));
    float inner = smoothstep(0.022, 0.0, abs(r - (0.30 + 0.07 * cos(a * 5.0 + uTime * 2.4))));
    float outer = smoothstep(0.020, 0.0, abs(r - 0.92));
    float petals2 = smoothstep(0.014, 0.0, abs(r - (0.74 + 0.05 * cos(a * 10.0 + uTime * 1.4))));
    float dots = smoothstep(0.030, 0.0, abs(sin(a * 15.0 + uTime * 2.0))) * smoothstep(0.05, 0.0, abs(r - 0.83));
    float glow = smoothstep(petal, 0.0, r) * 0.24;
    line = flower * 1.18 + inner * 0.9 + outer * 0.95 + petals2 * 0.55 + dots * 0.65 + glow;
  }
  float edgeFade = smoothstep(1.0, 0.80, r);
  float alpha = clamp(line * edgeFade * uFade, 0.0, 0.95);
  if (alpha < 0.01) discard;
  vec3 col = mix(uColorA, uColorB, clamp(r * 0.72 + 0.28 * sin(a * 4.0 + uTime * 2.5), 0.0, 1.0)) * (0.92 + 0.46 * line);
  gl_FragColor = vec4(col, alpha);
}
`;

/* ── Radial sunburst halo behind character ─────────────────────────── */
const AURA_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uAlpha;
uniform float uSpin;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float rays = pow(max(0.0, sin(a * 22.0 + 1.3 * sin(a * 5.0 + uTime * 1.4) + uSpin)), 20.0);
  float rays2 = pow(max(0.0, sin(a * 9.0 - uTime * 0.7 + uSpin * 0.4)), 9.0) * 0.52;
  float speed = pow(max(0.0, sin(a * 64.0 + r * 4.0 - uTime * 8.0)), 16.0) * smoothstep(0.06, 0.20, r) * smoothstep(1.0, 0.55, r) * 0.42;
  float ring = exp(-pow((r - 0.36 - 0.03 * sin(uTime * 3.0)) / 0.036, 2.0)) * 0.38;
  float core = exp(-r * r * 5.0) * 0.28;
  float fade = smoothstep(1.0, 0.58, r);
  float body = (rays * 0.52 + rays2 + speed + ring + core) * fade;
  vec3 col = mix(uColorA, uColorB, clamp(rays + speed + core, 0.0, 1.0));
  gl_FragColor = vec4(col, clamp(body * uAlpha, 0.0, 0.95));
}
`;

/* ── Curved sword slash ────────────────────────────────────────────── */
const SLASH_VERT = /* glsl */ `
uniform float uCurve;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 p = position;
  float x = (uv.x - 0.5) * 2.0;
  p.y -= (x * x) * uCurve;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const SLASH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uEdgeColor;
uniform vec3 uCoreColor;
uniform vec3 uFringeColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  if (uAlpha <= 0.005) discard;
  float along = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float taper = smoothstep(0.0, 0.52, along);
  float y = vUv.y * 2.0 - 1.0;
  float across = abs(y) / max(0.05, taper);
  if (across > 1.55) discard;
  float glow = exp(-across * across * 3.8) * taper;
  float core = exp(-across * across * 30.0) * smoothstep(0.14, 0.72, along);
  float fringeA = exp(-pow((y - 0.34) / 0.13, 2.0)) * taper;
  float fringeB = exp(-pow((y + 0.34) / 0.13, 2.0)) * taper;
  float sparks = pow(max(0.0, sin(vUv.x * 96.0 + y * 3.0)), 18.0) * glow * 0.38;
  vec3 col = uEdgeColor * glow * 1.15 + uCoreColor * (core * 1.22 + sparks) + uFringeColor * (fringeA + fringeB) * 0.42;
  float a = clamp((glow * 0.72 + core * 0.50 + (fringeA + fringeB) * 0.14 + sparks * 0.30) * uAlpha, 0.0, 0.95);
  gl_FragColor = vec4(col, a);
}
`;

/* ── Crimson eclipse moon ──────────────────────────────────────────── */
const ECLIPSE_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uFade;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float n = sin(a * 9.0 + uTime * 4.2) * 0.032 + cos(a * 17.0 - uTime * 6.8) * 0.018;
  float coreMask = smoothstep(0.49, 0.44, r);
  float corona = exp(-pow((r - (0.48 + n)) / 0.060, 2.0)) * 1.45;
  float halo = smoothstep(1.0, 0.47, r) * 0.42 * (0.72 + 0.28 * sin(a * 6.0 - uTime * 2.8));
  float flares = pow(max(0.0, sin(a * 12.0 + uTime * 0.9)), 16.0) * smoothstep(0.95, 0.5, r) * smoothstep(0.44, 0.5, r) * 0.75;
  vec3 ringCol = mix(vec3(1.0, 0.05, 0.15), vec3(1.0, 0.42, 0.16), smoothstep(0.57, 0.45, r));
  vec3 col = mix(ringCol * (corona + halo + flares), vec3(0.028, 0.004, 0.022), coreMask);
  float alpha = clamp((coreMask * 0.95 + (corona + flares) * 0.92 + halo * 0.55) * uFade, 0.0, 0.97);
  gl_FragColor = vec4(col, alpha);
}
`;

/* ── Ground shockwave ring ─────────────────────────────────────────── */
const SHOCK_FRAG = /* glsl */ `
precision highp float;
uniform float uRadius;
uniform float uAlpha;
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float ring = exp(-pow((r - uRadius) / 0.032, 2.0));
  float inner = exp(-pow((r - uRadius + 0.09) / 0.09, 2.0)) * 0.34;
  float spokes = pow(max(0.0, sin(a * 22.0 + uTime * 2.0)), 14.0) * 0.28 * smoothstep(uRadius - 0.20, uRadius, r) * smoothstep(uRadius + 0.03, uRadius - 0.02, r);
  float alpha = (ring + inner + spokes) * uAlpha * smoothstep(1.0, 0.90, r);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(mix(uColorA, uColorB, clamp(ring, 0.0, 1.0)), clamp(alpha, 0.0, 0.95));
}
`;

/* ── Charge converge streaks ───────────────────────────────────────── */
const CONVERGE_FRAG = /* glsl */ `
precision highp float;
uniform float uProgress;
uniform float uAlpha;
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float head = 1.0 - uProgress * 0.88;
  float ray = pow(max(0.0, sin(a * 20.0 + uTime * 3.0 + sin(a * 4.0) * 1.2)), 14.0);
  float band = smoothstep(head - 0.26, head - 0.03, r) * smoothstep(head + 0.04, head - 0.01, r);
  float rim = exp(-pow((r - head) / 0.016, 2.0)) * 0.30;
  float alpha = (ray * band * 0.92 + band * 0.08 + rim * ray) * uAlpha * smoothstep(1.0, 0.92, r);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(mix(uColorA, uColorB, clamp(ray + rim, 0.0, 1.0)), clamp(alpha, 0.0, 0.95));
}
`;

/* ── Light pillar (two crossed planes) ─────────────────────────────── */
const PILLAR_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float x = abs(vUv.x * 2.0 - 1.0);
  float width = exp(-x * x * 4.4);
  float core = exp(-x * x * 26.0);
  float flow = 0.55 + 0.45 * sin((vUv.y * 7.0 - uTime * 4.2) * 3.14159);
  float streak = pow(max(0.0, sin(vUv.x * 18.0 + vUv.y * 5.0 - uTime * 3.2)), 10.0) * 0.42;
  float fade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.80, vUv.y);
  float a = (width * 0.46 + core * 0.85 + streak * width) * flow * fade * uAlpha;
  if (a < 0.008) discard;
  gl_FragColor = vec4(mix(uColorA, uColorB, clamp(core + streak * 0.4, 0.0, 1.0)), clamp(a, 0.0, 0.9));
}
`;

/* ── Impact flash ──────────────────────────────────────────────────── */
const FLASH_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uAlpha;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float core = exp(-r * r * 16.0);
  float halo = exp(-r * r * 3.2) * 0.36;
  float ray = pow(max(0.0, sin(a * 16.0 + uTime * 2.0)), 18.0) * exp(-r * r * 2.2) * 0.42;
  float alpha = (core + halo + ray) * uAlpha * smoothstep(1.0, 0.72, r);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(mix(uColorA, uColorB, clamp(core + ray, 0.0, 1.0)), clamp(alpha, 0.0, 0.95));
}
`;

/* ── Spiral geometry ribbon ────────────────────────────────────────── */
const RIBBON_VERT = /* glsl */ `
attribute float aT;
attribute float aSide;
uniform float uTime;
uniform float uPhase;
uniform float uRadius;
uniform float uHeight;
uniform float uTwist;
uniform float uWidth;
varying float vT;
varying float vSide;
void main() {
  float t = aT;
  float ang = uPhase + uTime * 0.82 + t * 6.28318 * uTwist;
  float rr = uRadius * (0.72 + 0.28 * sin(t * 8.0 - uTime * 1.6 + uPhase));
  vec3 center = vec3(
    cos(ang) * rr,
    -0.04 + t * uHeight + 0.065 * sin(ang * 2.0 + uTime * 2.0),
    sin(ang) * rr * 0.72
  );
  vec3 radial = normalize(vec3(cos(ang), 0.0, sin(ang)));
  vec3 across = normalize(radial * 0.62 + vec3(0.0, 1.0, 0.0) * 0.38);
  center += across * aSide * uWidth * (0.25 + 0.75 * sin(t * 3.14159));
  vT = t;
  vSide = aSide;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(center, 1.0);
}
`;

const RIBBON_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uTime;
uniform float uPhase;
uniform float uAlpha;
varying float vT;
varying float vSide;
void main() {
  float edge = 1.0 - smoothstep(0.0, 1.0, abs(vSide));
  float flow = 0.55 + 0.45 * sin((vT * 13.0 - uTime * 2.6 + uPhase * 3.0) * 3.14159);
  float fine = pow(0.5 + 0.5 * sin((vT * 31.0 - uTime * 4.4 + uPhase) * 3.14159), 3.0);
  vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vT * 6.0 + uTime * 1.2 + uPhase));
  col *= 0.72 + flow * 0.8 + fine * 0.9;
  float ends = smoothstep(0.0, 0.08, vT) * smoothstep(1.0, 0.90, vT);
  float alpha = edge * ends * uAlpha * (0.34 + flow * 0.55 + fine * 0.25);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.9));
}
`;

/* ── Procedural lightning bolt geometry shader ─────────────────────── */
const BOLT_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float across = abs(vUv.x * 2.0 - 1.0);
  float glow = exp(-across * across * 3.6);
  float core = exp(-across * across * 26.0);
  float taper = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
  vec3 col = mix(uColorA, uColorB, clamp(core, 0.0, 1.0));
  float alpha = (glow * 0.62 + core * 1.0) * taper * uAlpha;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
}
`;

/* ── Fresnel glass bubble / foxfire orb ────────────────────────────── */
const BUBBLE_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying float vTime;
uniform float uTime;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vTime = uTime;
  gl_Position = projectionMatrix * mv;
}
`;

const BUBBLE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uAlpha;
uniform float uTime;
uniform float uFill;
varying vec3 vN;
varying vec3 vV;
varying float vTime;
void main() {
  vec3 n = normalize(vN);
  float ndv = abs(dot(n, normalize(vV)));
  float rim = pow(1.0 - ndv, 2.2);
  float spec = pow(max(dot(n, normalize(vec3(0.35, 0.68, 0.65))), 0.0), 26.0);
  float swirl = pow(max(0.0, sin(n.y * 6.0 + n.x * 4.0 - vTime * 2.0)), 8.0) * 0.22;
  float fill = smoothstep(0.30, 0.95, ndv) * uFill;
  float alpha = clamp((rim * 0.82 + spec * 0.95 + swirl + fill) * uAlpha, 0.0, 0.82);
  if (alpha < 0.01) discard;
  vec3 col = mix(uColorA, uColorB, clamp(rim * 0.9 + spec + fill, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

/* ── Volumetric stage spotlight cone ──────────────────────────────── */
const SPOT_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float beam = pow(abs(sin(vUv.y * 3.14159)), 0.75);
  float lines = 0.62 + 0.38 * sin(vUv.x * 6.28318 * 6.0 + uTime * 1.4);
  float streak = 0.85 + 0.15 * sin(vUv.y * 18.0 - uTime * 5.0);
  float a = beam * lines * streak * uAlpha;
  if (a < 0.008) discard;
  gl_FragColor = vec4(mix(uColorA, uColorB, vUv.y), clamp(a, 0.0, 0.55));
}
`;

/* ── GPU multi-shape particles ─────────────────────────────────────── */
const PARTICLE_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
attribute float aKind;
attribute float aSeed;
uniform float uTime;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vSeed;
void main() {
  vColor = aColor;
  vKind = aKind;
  vSeed = aSeed;
  float tw = 0.62 + 0.38 * sin(uTime * (2.6 + aSeed * 5.0) + aSeed * 41.0);
  vAlpha = aAlpha * tw;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (290.0 / max(-mv.z, 0.42)), 2.0, 46.0);
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vSeed;
void main() {
  if (vAlpha <= 0.01) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = 0.0;
  vec3 col = vColor;
  if (vKind < 0.5) {
    float star = min(abs(p.x), abs(p.y)) * 6.0 + max(abs(p.x), abs(p.y));
    a = exp(-star * star * 1.7) + exp(-r * r * 10.0) * 0.55;
    col = vec3(1.0) * 0.5 + vColor * 0.9;
  } else if (vKind < 1.5) {
    float ang = atan(p.y, p.x);
    float pet = 0.58 + 0.20 * cos(ang * 2.0 + vSeed * 6.0);
    float mask = smoothstep(pet, 0.12, r);
    a = mask * (0.72 + 0.28 * exp(-abs(p.y) * 12.0));
    col = mix(vColor, vec3(1.0), 0.12);
  } else if (vKind < 2.5) {
    float rim = smoothstep(0.98, 0.78, r) * smoothstep(0.52, 0.80, r);
    float spec = exp(-pow(length(p - vec2(-0.32, -0.34)) / 0.18, 2.0));
    a = rim * 0.82 + spec * 0.9 + exp(-r * r * 3.0) * 0.05;
    col = mix(vColor, vec3(1.0), 0.38);
  } else if (vKind < 3.5) {
    float d = abs(p.x) + abs(p.y);
    a = exp(-d * d * 5.0) * 0.92 + exp(-r * r * 8.0) * 0.32;
    col = mix(vColor, vec3(1.0), 0.32);
  } else {
    a = exp(-r * r * 4.4);
    col = vColor;
  }
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, clamp(a * vAlpha, 0.0, 0.95));
}
`;

const MAX_PARTICLES = 460;
const SLASH_COUNT = 16;
const RIBBON_COUNT = 4;
const BUBBLE_COUNT = 7;
const BOLT_COUNT = 6;
const SPOT_COUNT = 6;

interface FxParticle {
  pos: THREE.Vector3;
  home: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  size: number;
  age: number;
  life: number;
  swirl: number;
  gravity: number;
}

interface SlashSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  delay: number;
  dur: number;
  scaleX: number;
  scaleY: number;
  curve: number;
  strength: number;
}

interface RibbonSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface BoltSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  geo: THREE.BufferGeometry;
  seed: number;
  x: number;
  z: number;
  top: number;
  bottom: number;
  reach: number;
}

interface BubbleSlot {
  mesh: THREE.Mesh;
  baseY: number;
  radius: number;
  phase: number;
  orbit: number;
  bob: number;
}

function makeRibbonGeometry(segments = 76): THREE.BufferGeometry {
  const verts = (segments + 1) * 2;
  const pos = new Float32Array(verts * 3);
  const aT = new Float32Array(verts);
  const aSide = new Float32Array(verts);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    for (let s = 0; s < 2; s++) {
      const idx = i * 2 + s;
      aT[idx] = t;
      aSide[idx] = s === 0 ? -1 : 1;
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, c, b, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
  geo.setIndex(indices);
  return geo;
}

function makeBoltGeometry(segments = 12): THREE.BufferGeometry {
  const verts = (segments + 1) * 2;
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    for (let s = 0; s < 2; s++) {
      const idx = i * 2 + s;
      uv[idx * 2] = s;
      uv[idx * 2 + 1] = t;
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, c, b, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return geo;
}

export function isHumanUltimate(id: string | undefined | null): id is HumanUltimateId {
  return id === 'ult-electro' || id === 'ult-eclipse' || id === 'ult-hydro' || id === 'ult-sakura';
}

export class HumanUltimateFx3D {
  readonly group = new THREE.Group();
  private activeId: HumanUltimateId | null = null;
  private lastClock = -1;
  private readonly screenOwner = {};
  private castSerial = 0;
  private screenAnchorProvider: (() => { x: number; y: number } | null) | null = null;

  /** Lets the host tell the fullscreen layer where the companion currently sits on screen. */
  setScreenAnchorProvider(provider: (() => { x: number; y: number } | null) | null): void {
    this.screenAnchorProvider = provider;
  }

  private readonly auraMesh: THREE.Mesh;
  private readonly auraMat: THREE.ShaderMaterial;
  private readonly sigilMesh: THREE.Mesh;
  private readonly sigilMat: THREE.ShaderMaterial;
  private readonly portalMesh: THREE.Mesh;
  private readonly portalMat: THREE.ShaderMaterial;
  private readonly eclipseMesh: THREE.Mesh;
  private readonly eclipseMat: THREE.ShaderMaterial;
  private readonly shockA: THREE.Mesh;
  private readonly shockAMat: THREE.ShaderMaterial;
  private readonly shockB: THREE.Mesh;
  private readonly shockBMat: THREE.ShaderMaterial;
  private readonly convergeMesh: THREE.Mesh;
  private readonly convergeMat: THREE.ShaderMaterial;
  private readonly flashMesh: THREE.Mesh;
  private readonly flashMat: THREE.ShaderMaterial;
  private readonly pillarMat: THREE.ShaderMaterial;
  private readonly pillarMeshes: THREE.Mesh[] = [];
  private readonly slashMeshes: SlashSlot[] = [];
  private readonly ribbons: RibbonSlot[] = [];
  private readonly bolts: BoltSlot[] = [];
  private readonly bubbles: BubbleSlot[] = [];
  private readonly bubbleMat: THREE.ShaderMaterial;
  private readonly orbMat: THREE.ShaderMaterial;
  private readonly spotMat: THREE.ShaderMaterial;
  private readonly spotGroup = new THREE.Group();
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particleMat: THREE.ShaderMaterial;
  private readonly particles: FxParticle[] = [];
  private readonly disposableGeos: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];

  private currentBurst = 0.24;
  private currentDuration = 3.6;

  constructor(scene: THREE.Scene) {
    this.group.name = 'HumanUltimateFx3D';
    this.group.visible = false;

    const planeGeo = new THREE.PlaneGeometry(1, 1);
    this.disposableGeos.push(planeGeo);

    // 1) Back sunburst aura
    this.auraMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: AURA_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uSpin: { value: 0 },
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
      },
    });
    this.disposableMats.push(this.auraMat);
    this.auraMesh = new THREE.Mesh(planeGeo, this.auraMat);
    this.auraMesh.position.set(0, 1.0, -0.62);
    this.auraMesh.scale.set(2.35, 2.35, 1);
    this.auraMesh.renderOrder = -6;
    this.group.add(this.auraMesh);

    // 2) Ground sigil
    const sigilGeo = new THREE.PlaneGeometry(1.8, 1.8);
    sigilGeo.rotateX(-Math.PI / 2);
    this.disposableGeos.push(sigilGeo);
    const makeSigilMat = () => new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: SIGIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uMode: { value: 0 },
        uTime: { value: 0 },
        uFade: { value: 0 },
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
      },
    });
    this.sigilMat = makeSigilMat();
    this.disposableMats.push(this.sigilMat);
    this.sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.sigilMesh.position.y = 0.014;
    this.sigilMesh.renderOrder = -2;
    this.group.add(this.sigilMesh);

    // 3) Back rune portal
    this.portalMat = makeSigilMat();
    this.disposableMats.push(this.portalMat);
    this.portalMesh = new THREE.Mesh(planeGeo, this.portalMat);
    this.portalMesh.position.set(0, 1.04, -0.60);
    this.portalMesh.renderOrder = -5;
    this.group.add(this.portalMesh);

    // 4) Eclipse moon
    const eclipseGeo = new THREE.PlaneGeometry(1.55, 1.55);
    this.disposableGeos.push(eclipseGeo);
    this.eclipseMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: ECLIPSE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uFade: { value: 0 } },
    });
    this.disposableMats.push(this.eclipseMat);
    this.eclipseMesh = new THREE.Mesh(eclipseGeo, this.eclipseMat);
    this.eclipseMesh.position.set(0, 1.06, -0.52);
    this.eclipseMesh.visible = false;
    this.eclipseMesh.renderOrder = -5;
    this.group.add(this.eclipseMesh);

    // 5) Dual ground shockwaves
    const shockGeo = new THREE.PlaneGeometry(2.2, 2.2);
    shockGeo.rotateX(-Math.PI / 2);
    this.disposableGeos.push(shockGeo);
    const makeShockMat = () => new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: SHOCK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uRadius: { value: 0 },
        uAlpha: { value: 0 },
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
      },
    });
    this.shockAMat = makeShockMat();
    this.shockBMat = makeShockMat();
    this.disposableMats.push(this.shockAMat, this.shockBMat);
    this.shockA = new THREE.Mesh(shockGeo, this.shockAMat);
    this.shockA.position.y = 0.018;
    this.shockA.visible = false;
    this.shockA.renderOrder = -1;
    this.group.add(this.shockA);
    this.shockB = new THREE.Mesh(shockGeo, this.shockBMat);
    this.shockB.position.y = 0.020;
    this.shockB.visible = false;
    this.shockB.renderOrder = -1;
    this.group.add(this.shockB);

    // 6) Charge converge streaks
    this.convergeMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: CONVERGE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uAlpha: { value: 0 },
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
      },
    });
    this.disposableMats.push(this.convergeMat);
    this.convergeMesh = new THREE.Mesh(planeGeo, this.convergeMat);
    this.convergeMesh.position.set(0, 1.02, -0.48);
    this.convergeMesh.scale.set(2.1, 2.1, 1);
    this.convergeMesh.renderOrder = -3;
    this.group.add(this.convergeMesh);

    // 7) Impact flash
    this.flashMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: FLASH_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
      },
    });
    this.disposableMats.push(this.flashMat);
    this.flashMesh = new THREE.Mesh(planeGeo, this.flashMat);
    this.flashMesh.position.set(0, 1.04, 0.16);
    this.flashMesh.scale.set(2.5, 2.5, 1);
    this.flashMesh.renderOrder = 14;
    this.group.add(this.flashMesh);

    // 8) Light pillar (crossed planes)
    this.pillarMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: PILLAR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
        uTime: { value: 0 },
        uAlpha: { value: 0 },
      },
    });
    this.disposableMats.push(this.pillarMat);
    for (let i = 0; i < 1; i++) {
      const mesh = new THREE.Mesh(planeGeo, this.pillarMat);
      mesh.position.set(0, 1.05, -0.46);
      mesh.scale.set(0.72, 2.0, 1);
      mesh.renderOrder = -4;
      this.pillarMeshes.push(mesh);
      this.group.add(mesh);
    }

    // 9) Slashes
    for (let i = 0; i < SLASH_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SLASH_VERT,
        fragmentShader: SLASH_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uEdgeColor: { value: new THREE.Color() },
          uCoreColor: { value: new THREE.Color('#ffffff') },
          uFringeColor: { value: new THREE.Color() },
          uAlpha: { value: 0 },
          uCurve: { value: 0.12 },
        },
      });
      this.disposableMats.push(mat);
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 12;
      this.group.add(mesh);
      this.slashMeshes.push({ mesh, mat, active: false, delay: 99, dur: 0.4, scaleX: 1.2, scaleY: 0.5, curve: 0.1, strength: 1 });
    }

    // 10) Spiral geometry ribbons
    const ribbonGeo = makeRibbonGeometry();
    this.disposableGeos.push(ribbonGeo);
    for (let i = 0; i < RIBBON_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERT,
        fragmentShader: RIBBON_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: i * 1.57 },
          uRadius: { value: 0.55 },
          uHeight: { value: 1.45 },
          uTwist: { value: 1.1 },
          uWidth: { value: 0.07 },
          uAlpha: { value: 0 },
          uColorA: { value: new THREE.Color() },
          uColorB: { value: new THREE.Color() },
        },
      });
      this.disposableMats.push(mat);
      const mesh = new THREE.Mesh(ribbonGeo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.ribbons.push({ mesh, mat });
    }

    // 11) Lightning bolts
    for (let i = 0; i < BOLT_COUNT; i++) {
      const geo = makeBoltGeometry();
      this.disposableGeos.push(geo);
      const mat = new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: BOLT_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColorA: { value: new THREE.Color() },
          uColorB: { value: new THREE.Color() },
          uAlpha: { value: 0 },
        },
      });
      this.disposableMats.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.bolts.push({ mesh, mat, geo, seed: i * 17 + 3, x: 0, z: 0, top: 1.85, bottom: 0.02, reach: 0.9 });
    }

    // 12) Bubbles / foxfire orbs
    const bubbleGeo = new THREE.SphereGeometry(1, 22, 16);
    this.disposableGeos.push(bubbleGeo);
    const makeBubbleMat = () => new THREE.ShaderMaterial({
      vertexShader: BUBBLE_VERT,
      fragmentShader: BUBBLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
        uAlpha: { value: 0 },
        uTime: { value: 0 },
        uFill: { value: 0 },
      },
    });
    this.bubbleMat = makeBubbleMat();
    this.orbMat = makeBubbleMat();
    this.bubbleMat.uniforms.uFill.value = 0.04;
    this.orbMat.uniforms.uFill.value = 0.32;
    this.disposableMats.push(this.bubbleMat, this.orbMat);
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const mesh = new THREE.Mesh(bubbleGeo, this.bubbleMat);
      mesh.visible = false;
      mesh.renderOrder = -1;
      this.group.add(mesh);
      this.bubbles.push({
        mesh,
        baseY: 0.55,
        radius: 0.12,
        phase: (i / BUBBLE_COUNT) * Math.PI * 2,
        orbit: 0.5,
        bob: 0.2,
      });
    }

    // 13) Stage spotlights
    const coneGeo = new THREE.ConeGeometry(0.46, 2.6, 24, 1, true);
    this.disposableGeos.push(coneGeo);
    this.spotMat = new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: SPOT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
        uTime: { value: 0 },
        uAlpha: { value: 0 },
      },
    });
    this.disposableMats.push(this.spotMat);
    this.spotGroup.visible = false;
    this.spotGroup.position.set(0, 0, -0.68);
    for (let i = 0; i < SPOT_COUNT; i++) {
      const mesh = new THREE.Mesh(coneGeo, this.spotMat);
      const ang = (i / SPOT_COUNT) * Math.PI * 2;
      mesh.position.set(Math.cos(ang) * 0.32, 1.16, Math.sin(ang) * 0.12);
      mesh.rotation.set(Math.sin(ang) * 0.26, 0, Math.cos(ang) * 0.26);
      mesh.renderOrder = -3;
      this.spotGroup.add(mesh);
    }
    this.group.add(this.spotGroup);

    // 14) Particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        pos: new THREE.Vector3(),
        home: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(1, 1, 1),
        size: 0.05,
        age: 99,
        life: 1,
        swirl: 1,
        gravity: 0,
      });
    }
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.particleGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    this.particleGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.particleGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.particleGeo.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));
    this.disposableGeos.push(this.particleGeo);
    this.particleMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
    });
    this.disposableMats.push(this.particleMat);
    const pts = new THREE.Points(this.particleGeo, this.particleMat);
    pts.frustumCulled = false;
    pts.renderOrder = 7;
    this.group.add(pts);

    scene.add(this.group);
  }

  private setPaletteColors(palette: Palette): void {
    const a = new THREE.Color(palette.a);
    const b = new THREE.Color(palette.b);
    const c = new THREE.Color(palette.c);
    const gold = new THREE.Color(palette.gold);
    for (const mat of [this.auraMat, this.sigilMat, this.portalMat, this.convergeMat, this.pillarMat, this.spotMat, ...this.ribbons.map(r => r.mat)]) {
      mat.uniforms.uColorA.value.copy(a);
      mat.uniforms.uColorB.value.copy(b);
    }
    this.flashMat.uniforms.uColorA.value.copy(a);
    this.flashMat.uniforms.uColorB.value.copy(b);
    this.convergeMat.uniforms.uColorA.value.copy(b);
    this.convergeMat.uniforms.uColorB.value.copy(c);
    this.pillarMat.uniforms.uColorA.value.copy(a);
    this.pillarMat.uniforms.uColorB.value.copy(b);
    this.spotMat.uniforms.uColorA.value.copy(b);
    this.spotMat.uniforms.uColorB.value.copy(c);
    this.sigilMat.uniforms.uColorA.value.copy(a);
    this.sigilMat.uniforms.uColorB.value.copy(b);
    this.portalMat.uniforms.uColorA.value.copy(a);
    this.portalMat.uniforms.uColorB.value.copy(c);
    this.bubbleMat.uniforms.uColorA.value.copy(c);
    this.bubbleMat.uniforms.uColorB.value.copy(b);
    this.orbMat.uniforms.uColorA.value.copy(a);
    this.orbMat.uniforms.uColorB.value.copy(gold);
    for (const shock of [this.shockAMat, this.shockBMat]) {
      shock.uniforms.uColorA.value.copy(a);
      shock.uniforms.uColorB.value.copy(b);
    }
    for (let i = 0; i < this.ribbons.length; i++) {
      const mat = this.ribbons[i].mat;
      mat.uniforms.uColorA.value.copy(i % 2 === 0 ? a : c);
      mat.uniforms.uColorB.value.copy(i % 3 === 0 ? b : gold);
    }
  }

  private configure(id: HumanUltimateId): void {
    this.activeId = id;
    this.castSerial += 1;
    const mode = id === 'ult-electro' ? 0 : id === 'ult-eclipse' ? 1 : id === 'ult-hydro' ? 2 : 3;
    const palette = PALETTES[id];
    const burst = palette.burst;
    this.currentBurst = burst;
    this.currentDuration = (HUMAN_ULTIMATES.find(u => u.id === id)?.durationMs ?? 3800) / 1000;

    this.sigilMat.uniforms.uMode.value = mode;
    this.sigilMat.uniforms.uFade.value = 0;
    this.portalMat.uniforms.uMode.value = mode;
    this.portalMat.uniforms.uFade.value = 0;
    this.eclipseMesh.visible = id === 'ult-eclipse';
    this.portalMesh.visible = id !== 'ult-eclipse';
    this.setPaletteColors(palette);

    let seed = mode * 971 + 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Slashes: mode-specific choreography in normalized u offsets from burst.
    const duration = this.currentDuration;
    for (let i = 0; i < SLASH_COUNT; i++) {
      const s = this.slashMeshes[i];
      s.active = false;
      s.mesh.visible = false;
      s.mat.uniforms.uAlpha.value = 0;
      s.strength = 1;
      s.mesh.position.set(0, 1.02, 0.12);
      s.mesh.rotation.set(0, 0, 0);
      s.scaleX = 1.4;
      s.scaleY = 0.42;
      s.curve = 0.10;
      s.dur = 0.32;
      s.delay = 99;
      if (id === 'ult-electro') {
        const active = i < 14;
        if (!active) continue;
        s.active = true;
        const finisher = i >= 12;
        const ang = finisher ? (i === 12 ? 0.25 : -0.45) : (-1.15 + (i / 11) * 2.3 + (rnd() - 0.5) * 0.35);
        s.mesh.rotation.set(0, 0, ang);
        s.mesh.position.set((rnd() - 0.5) * 0.22, 0.55 + rnd() * 0.85, 0.10 + i * 0.012);
        s.scaleX = finisher ? 1.85 : 1.05 + rnd() * 0.55;
        s.scaleY = finisher ? 0.56 : 0.30 + rnd() * 0.22;
        s.curve = finisher ? 0.16 : 0.07 + rnd() * 0.12;
        s.delay = duration * (burst - 0.015 + (finisher ? 0.0 : i * 0.026));
        s.dur = finisher ? 0.5 : 0.26 + rnd() * 0.10;
        s.strength = finisher ? 1.05 : 0.82;
        s.mat.uniforms.uEdgeColor.value.set(palette.a);
        s.mat.uniforms.uCoreColor.value.set('#ffffff');
        s.mat.uniforms.uFringeColor.value.set(palette.c);
      } else if (id === 'ult-eclipse') {
        const active = i < 7;
        if (!active) continue;
        s.active = true;
        const main = i < 2;
        const ang = main ? (i === 0 ? 0.10 : -0.14) : (-0.7 + rnd() * 1.4);
        s.mesh.rotation.set(0, 0, ang);
        s.mesh.position.set((rnd() - 0.5) * 0.2, 0.55 + rnd() * 0.85, 0.12 + i * 0.01);
        s.scaleX = main ? 1.95 : 0.95 + rnd() * 0.5;
        s.scaleY = main ? 0.52 : 0.25 + rnd() * 0.16;
        s.curve = main ? 0.14 : 0.08 + rnd() * 0.1;
        s.delay = duration * (burst + (main ? 0.0 : 0.035 + i * 0.03));
        s.dur = main ? 0.62 : 0.34;
        s.strength = main ? 1.05 : 0.75;
        s.mat.uniforms.uEdgeColor.value.set(palette.a);
        s.mat.uniforms.uCoreColor.value.set('#fff2f4');
        s.mat.uniforms.uFringeColor.value.set(palette.c);
      } else if (id === 'ult-sakura') {
        const active = i < 5;
        if (!active) continue;
        s.active = true;
        s.mesh.rotation.set(0, 0, -0.9 + i * 0.45 + (rnd() - 0.5) * 0.2);
        s.mesh.position.set((rnd() - 0.5) * 0.28, 0.62 + rnd() * 0.72, 0.10 + i * 0.01);
        s.scaleX = 0.95 + rnd() * 0.45;
        s.scaleY = 0.24 + rnd() * 0.14;
        s.curve = 0.16 + rnd() * 0.08;
        s.delay = duration * (burst + i * 0.045);
        s.dur = 0.38;
        s.strength = 0.72;
        s.mat.uniforms.uEdgeColor.value.set(palette.a);
        s.mat.uniforms.uCoreColor.value.set('#fff5fb');
        s.mat.uniforms.uFringeColor.value.set(palette.gold);
      } else {
        const active = i < 3;
        if (!active) continue;
        s.active = true;
        s.mesh.rotation.set(0, 0, 0.55 * (i - 1));
        s.mesh.position.set(0, 0.72 + i * 0.16, 0.12);
        s.scaleX = 0.95 + rnd() * 0.35;
        s.scaleY = 0.22 + rnd() * 0.10;
        s.curve = 0.18;
        s.delay = duration * (burst + 0.01 + i * 0.06);
        s.dur = 0.42;
        s.strength = 0.45;
        s.mat.uniforms.uEdgeColor.value.set(palette.c);
        s.mat.uniforms.uCoreColor.value.set('#ffffff');
        s.mat.uniforms.uFringeColor.value.set(palette.gold);
      }
      s.mat.uniforms.uCurve.value = s.curve;
    }

    // Ribbons: spiral flow trails around the silhouette.
    for (let i = 0; i < RIBBON_COUNT; i++) {
      const mat = this.ribbons[i].mat;
      const u = mat.uniforms;
      u.uPhase.value = (i / RIBBON_COUNT) * Math.PI * 2 + mode * 0.4;
      u.uRadius.value = id === 'ult-hydro' ? 0.44 + i * 0.055 : 0.5 + i * 0.045;
      u.uHeight.value = 1.35 + (i % 2) * 0.34;
      u.uTwist.value = (id === 'ult-eclipse' ? 0.75 : 1.15) * (i % 2 === 0 ? 1 : -0.8);
      u.uWidth.value = id === 'ult-eclipse' ? 0.045 : 0.065 + (i % 2) * 0.02;
      this.ribbons[i].mesh.visible = true;
    }

    // Bubbles / foxfire orbs
    const useOrbs = id === 'ult-sakura';
    const showBubbles = id === 'ult-hydro' || useOrbs;
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const b = this.bubbles[i];
      b.mesh.visible = showBubbles;
      b.mesh.material = useOrbs ? this.orbMat : this.bubbleMat;
      b.baseY = 0.42 + rnd() * 1.10;
      b.radius = useOrbs ? 0.04 + rnd() * 0.035 : 0.055 + rnd() * 0.115;
      b.phase = rnd() * Math.PI * 2;
      b.orbit = (useOrbs ? 0.40 : 0.44) + rnd() * 0.18;
      b.bob = 0.06 + rnd() * 0.08;
    }

    // Stage spotlights
    this.spotGroup.visible = id === 'ult-hydro';
    this.spotGroup.rotation.y = 0;

    // Lightning bolts
    const showBolts = id === 'ult-electro' || id === 'ult-eclipse';
    for (let i = 0; i < BOLT_COUNT; i++) {
      const b = this.bolts[i];
      b.seed = i * 19 + mode * 7 + 3;
      b.x = (rnd() - 0.5) * 1.05;
      b.z = -0.25 + rnd() * 0.4;
      b.top = 1.75 + rnd() * 0.25;
      b.bottom = 0.02;
      b.reach = id === 'ult-electro' ? 0.95 : 0.85;
      b.mesh.visible = false;
      b.mat.uniforms.uColorA.value.set(id === 'ult-electro' ? palette.a : '#8f0d20');
      b.mat.uniforms.uColorB.value.set(id === 'ult-electro' ? '#ffffff' : '#ffd9de');
      b.mat.uniforms.uAlpha.value = 0;
      if (!showBolts) b.mesh.visible = false;
    }

    // Particles: richer mix by mode
    const kindWeights: [number, number, number, number, number] =
      id === 'ult-electro' ? [0.34, 0.0, 0.0, 0.24, 0.42]
      : id === 'ult-eclipse' ? [0.12, 0.42, 0.0, 0.10, 0.36]
      : id === 'ult-hydro' ? [0.18, 0.0, 0.34, 0.26, 0.22]
      : [0.20, 0.48, 0.0, 0.12, 0.20];
    const kinds = [0, 1, 2, 3, 4];
    const col = new THREE.Color();
    const pickColor = (r: number): THREE.Color => {
      if (r < 0.42) return col.set(palette.a);
      if (r < 0.68) return col.set(palette.c);
      if (r < 0.84) return col.set(palette.gold);
      return col.set(palette.b);
    };
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      let kind = 4;
      const roll = rnd();
      let acc = 0;
      for (let k = 0; k < 5; k++) {
        acc += kindWeights[k];
        if (roll <= acc) { kind = kinds[k]; break; }
      }
      const ang = rnd() * Math.PI * 2;
      const rad = 0.14 + Math.pow(rnd(), 0.65) * 0.68;
      const y = 0.06 + rnd() * 1.72;
      p.pos.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad * 0.72);
      p.home.copy(p.pos);
      const upward = id === 'ult-eclipse' ? -(0.10 + rnd() * 0.24) : 0.5 + rnd() * 1.3;
      p.vel.set((rnd() - 0.5) * 0.5, upward, (rnd() - 0.5) * 0.5);
      p.color.copy(pickColor(rnd()));
      if (kind === 0) p.size = 0.10 + rnd() * 0.10;
      else if (kind === 1) p.size = 0.075 + rnd() * 0.075;
      else if (kind === 2) p.size = 0.07 + rnd() * 0.09;
      else if (kind === 3) p.size = 0.06 + rnd() * 0.085;
      else p.size = 0.026 + rnd() * 0.032;
      p.age = rnd() * 1.4;
      p.life = 1.0 + rnd() * 1.7;
      p.swirl = (id === 'ult-sakura' || id === 'ult-hydro' ? 1.6 : 1.0) * (rnd() < 0.5 ? -1 : 1);
      p.gravity = id === 'ult-eclipse' ? -0.2 : 0.04;
      const kindAttr = this.particleGeo.attributes.aKind as THREE.BufferAttribute;
      const seedAttr = this.particleGeo.attributes.aSeed as THREE.BufferAttribute;
      const colAttr = this.particleGeo.attributes.aColor as THREE.BufferAttribute;
      kindAttr.array[i] = kind;
      seedAttr.array[i] = rnd();
      colAttr.array[i * 3] = p.color.r;
      colAttr.array[i * 3 + 1] = p.color.g;
      colAttr.array[i * 3 + 2] = p.color.b;
    }
    (this.particleGeo.attributes.aKind as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aSeed as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateBoltGeometry(bolt: BoltSlot, flick: number): void {
    const attr = bolt.geo.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const segs = 12;
    const hash = (n: number) => {
      const x = Math.sin(n * 12.9898 + bolt.seed * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const baseX = bolt.x;
    const baseZ = bolt.z;
    const topY = bolt.top;
    const botY = bolt.bottom;
    const endX = baseX * (1.0 + bolt.reach * 0.75) + (hash(flick) - 0.5) * 0.24;
    const endZ = baseZ + (hash(flick + 3) - 0.5) * 0.18;
    let px = baseX;
    let pz = baseZ;
    for (let i = 0; i <= segs; i++) {
      const k = i / segs;
      const jitter = Math.sin(k * Math.PI) * 0.24;
      const nx = px + (endX - baseX) * k + (hash(flick + i * 7.1) - 0.5) * jitter;
      const ny = topY + (botY - topY) * k;
      const nz = pz + (endZ - baseZ) * k + (hash(flick + i * 3.7 + 2) - 0.5) * jitter * 0.6;
      const dx = nx - px;
      const dz = nz - pz;
      const len = Math.hypot(dx, dz) || 1;
      const ox = (-dz / len) * (0.016 + 0.008 * Math.sin(k * Math.PI));
      const oz = (dx / len) * (0.016 + 0.008 * Math.sin(k * Math.PI));
      const idx = i * 2 * 3;
      arr[idx] = nx - ox;
      arr[idx + 1] = ny;
      arr[idx + 2] = nz - oz;
      arr[idx + 3] = nx + ox;
      arr[idx + 4] = ny;
      arr[idx + 5] = nz + oz;
      px = nx;
      pz = nz;
    }
    attr.needsUpdate = true;
  }

  /** Sync with live cue from HumanRigAnimator (preview & desktop stay locked to the rig clock). */
  sync(cue: { id: string; time: number; u: number } | null, dt: number, centerX: number, floorY: number, centerZ: number): void {
    if (!cue || !isHumanUltimate(cue.id)) {
      this.group.visible = false;
      this.activeId = null;
      this.lastClock = -1;
      screenUltimateFx.sync(null, null, this.screenOwner, 0);
      return;
    }
    if (this.activeId !== cue.id || cue.time < this.lastClock - 0.05) {
      this.configure(cue.id);
    }
    this.lastClock = cue.time;
    this.group.visible = true;
    this.group.position.set(centerX, floorY, centerZ);
    screenUltimateFx.sync(
      { id: cue.id, time: cue.time, u: cue.u },
      this.screenAnchorProvider ? this.screenAnchorProvider() : null,
      this.screenOwner,
      this.castSerial,
    );

    const id = cue.id;
    const mode = id === 'ult-electro' ? 0 : id === 'ult-eclipse' ? 1 : id === 'ult-hydro' ? 2 : 3;
    const t = cue.time;
    const u = THREE.MathUtils.clamp(cue.u, 0, 1);
    const burst = this.currentBurst;
    const fadeIn = THREE.MathUtils.smoothstep(u, 0, 0.07);
    const fadeOut = 1 - THREE.MathUtils.smoothstep(u, 0.80, 1.0);
    const master = fadeIn * fadeOut;
    const preGlow = THREE.MathUtils.smoothstep(u, 0.02, Math.max(0.04, burst - 0.01)) * (1 - THREE.MathUtils.smoothstep(u, burst, burst + 0.04));
    const post = Math.max(0, u - burst);
    const impact = u >= burst - 0.01 ? Math.exp(-post * 12.5) : 0;
    const sustain = THREE.MathUtils.smoothstep(u, burst + 0.02, burst + 0.10) * (1 - THREE.MathUtils.smoothstep(u, 0.78, 0.98));
    const h = Math.min(0.04, Math.max(0.001, dt));

    // Aura sunburst halo
    this.auraMesh.rotation.z = t * 0.16;
    const auraScale = 0.86 + 0.16 * Math.min(1, u / Math.max(0.01, burst)) + 0.16 * impact;
    this.auraMesh.scale.set(2.35 * auraScale, 2.35 * auraScale, 1);
    this.auraMat.uniforms.uTime.value = t;
    this.auraMat.uniforms.uSpin.value = mode * 1.3;
    this.auraMat.uniforms.uAlpha.value = master * (0.34 * preGlow + 0.72 * impact + 0.32 * sustain);

    // Ground sigil
    const sigilScale = 0.42 + 0.62 * THREE.MathUtils.smoothstep(u, 0, burst) + 0.1 * impact;
    this.sigilMesh.scale.setScalar(sigilScale);
    this.sigilMesh.rotation.y = t * (id === 'ult-electro' ? 0.95 : 0.58);
    this.sigilMat.uniforms.uTime.value = t;
    this.sigilMat.uniforms.uFade.value = master * (0.72 + 0.34 * impact + 0.18 * sustain);

    // Back rune portal
    if (this.portalMesh.visible) {
      const ps = 1.0 + 0.34 * THREE.MathUtils.smoothstep(u, 0, burst) + 0.12 * impact;
      this.portalMesh.scale.set(1.28 * ps, 1.28 * ps, 1);
      this.portalMesh.rotation.z = -t * 0.42;
      this.portalMat.uniforms.uTime.value = t;
      this.portalMat.uniforms.uFade.value = master * (0.42 * preGlow + 0.28 * sustain + 0.62 * impact);
    }

    // Eclipse moon
    if (this.eclipseMesh.visible) {
      this.eclipseMat.uniforms.uTime.value = t;
      this.eclipseMat.uniforms.uFade.value = master * (0.68 + 0.28 * impact + 0.16 * sustain);
      const sc = 0.72 + 0.32 * THREE.MathUtils.smoothstep(u, 0.05, 0.28) + 0.12 * impact;
      this.eclipseMesh.scale.setScalar(sc);
    }

    // Shockwaves
    const updateShock = (mesh: THREE.Mesh, mat: THREE.ShaderMaterial, delay: number) => {
      const local = u - burst - delay;
      if (local < 0 || local > 0.36 || master < 0.01) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      const p = local / 0.36;
      const eased = 1 - Math.pow(1 - p, 3);
      mat.uniforms.uRadius.value = 0.06 + 0.88 * eased;
      mat.uniforms.uAlpha.value = Math.pow(1 - p, 1.55) * 0.95;
      mat.uniforms.uTime.value = t;
    };
    updateShock(this.shockA, this.shockAMat, 0);
    updateShock(this.shockB, this.shockBMat, 0.065);

    // Converge streaks during charge
    if (u < burst + 0.08 && master > 0.01) {
      this.convergeMesh.visible = true;
      this.convergeMat.uniforms.uProgress.value = THREE.MathUtils.clamp(u / Math.max(0.02, burst), 0, 1.15);
      this.convergeMat.uniforms.uTime.value = t;
      this.convergeMat.uniforms.uAlpha.value = master * 0.9 * (1 - THREE.MathUtils.smoothstep(u, burst - 0.015, burst + 0.06));
      const cs = 0.85 + 0.25 * THREE.MathUtils.smoothstep(u, 0, burst);
      this.convergeMesh.scale.set(2.1 * cs, 2.1 * cs, 1);
    } else {
      this.convergeMesh.visible = false;
    }

    // Impact flash
    this.flashMesh.visible = impact * master > 0.01;
    if (this.flashMesh.visible) {
      this.flashMat.uniforms.uTime.value = t;
      this.flashMat.uniforms.uAlpha.value = Math.min(0.85, impact * master * 0.48);
      const fs = 1.0 + 0.28 * impact;
      this.flashMesh.scale.set(2.5 * fs, 2.5 * fs, 1);
    }

    // Light pillar
    this.pillarMat.uniforms.uTime.value = t;
    this.pillarMat.uniforms.uAlpha.value = master * (0.30 * preGlow + 0.24 * sustain + 0.62 * impact);
    for (let i = 0; i < this.pillarMeshes.length; i++) {
      const pm = this.pillarMeshes[i];
      pm.visible = this.pillarMat.uniforms.uAlpha.value > 0.01;
      pm.scale.set(0.66 + 0.16 * impact, 1.85 + 0.15 * impact, 1);
    }

    // Slashes
    for (const s of this.slashMeshes) {
      if (!s.active) continue;
      const st = (t - s.delay) / s.dur;
      if (st < 0 || st > 1) {
        s.mat.uniforms.uAlpha.value = 0;
        s.mesh.visible = false;
        continue;
      }
      s.mesh.visible = true;
      const env = THREE.MathUtils.smoothstep(st, 0, 0.07) * (1 - THREE.MathUtils.smoothstep(st, 0.26, 1.0));
      s.mat.uniforms.uAlpha.value = env * master * s.strength;
      const grow = 1 - Math.pow(1 - Math.min(1, st / 0.42), 2.2);
      s.mesh.scale.set(s.scaleX * (0.32 + 0.86 * grow), s.scaleY * (1.18 - 0.5 * st), 1);
    }

    // Ribbons
    const ribbonAlpha = master * (0.44 + 0.40 * impact + 0.36 * sustain);
    for (let i = 0; i < this.ribbons.length; i++) {
      const r = this.ribbons[i];
      r.mesh.visible = ribbonAlpha > 0.01;
      r.mat.uniforms.uTime.value = t;
      r.mat.uniforms.uAlpha.value = ribbonAlpha * (0.82 + (i % 2) * 0.18);
    }

    // Bubbles / orbs
    const showBubbles = id === 'ult-hydro' || id === 'ult-sakura';
    if (showBubbles) {
      const mat = id === 'ult-sakura' ? this.orbMat : this.bubbleMat;
      mat.uniforms.uTime.value = t;
      mat.uniforms.uAlpha.value = master * (0.52 + 0.34 * impact + 0.24 * sustain);
      for (const b of this.bubbles) {
        b.mesh.visible = true;
        const ang = b.phase + t * (id === 'ult-sakura' ? 1.8 : 0.9);
        const rad = b.orbit * (0.9 + 0.1 * Math.sin(t * 1.8 + b.phase));
        const y = b.baseY + Math.sin(t * 1.6 + b.phase) * b.bob + impact * 0.08;
        b.mesh.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad * 0.66);
        const pulse = 0.86 + 0.18 * Math.sin(t * 2.4 + b.phase);
        b.mesh.scale.setScalar(b.radius * pulse * (1 + 0.18 * impact));
      }
    } else {
      for (const b of this.bubbles) b.mesh.visible = false;
    }

    // Lightning bolts
    const showBolts = id === 'ult-electro' || id === 'ult-eclipse';
    if (showBolts) {
      const flick = Math.floor(t * 17 + 100);
      const bolted = master * (0.40 * preGlow + 0.98 * impact + 0.38 * sustain);
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i];
        const hsh = Math.sin((flick * 13.7 + i * 7.1 + b.seed) * 12.9898) * 43758.5453;
        const rv = hsh - Math.floor(hsh);
        const active = id === 'ult-electro' ? i < 5 : i < 3;
        b.mesh.visible = active && bolted > 0.015 && rv > 0.12;
        if (!b.mesh.visible) continue;
        this.updateBoltGeometry(b, flick + i * 3);
        b.mat.uniforms.uAlpha.value = bolted * (0.55 + 0.45 * rv);
      }
    } else {
      for (const b of this.bolts) b.mesh.visible = false;
    }

    // Stage spotlights
    if (this.spotGroup.visible) {
      this.spotGroup.rotation.y = Math.sin(t * 0.55) * 0.25 + t * 0.22;
      this.spotMat.uniforms.uTime.value = t;
      this.spotMat.uniforms.uAlpha.value = master * (0.24 + 0.36 * impact + 0.16 * sustain);
      for (let i = 0; i < this.spotGroup.children.length; i++) {
        const mesh = this.spotGroup.children[i] as THREE.Mesh;
        const pulse = 0.92 + 0.10 * Math.sin(t * 2.2 + i * 1.3);
        mesh.scale.set(pulse, 1.0, pulse);
      }
    }

    // Particles
    this.particleMat.uniforms.uTime.value = t;
    const posAttr = this.particleGeo.attributes.position as THREE.BufferAttribute;
    const sizeAttr = this.particleGeo.attributes.aSize as THREE.BufferAttribute;
    const alphaAttr = this.particleGeo.attributes.aAlpha as THREE.BufferAttribute;
    const pArr = posAttr.array as Float32Array;
    const sArr = sizeAttr.array as Float32Array;
    const aArr = alphaAttr.array as Float32Array;
    const kindArr = (this.particleGeo.attributes.aKind as THREE.BufferAttribute).array as Float32Array;
    const pFade = master * (0.45 + 0.58 * impact + 0.42 * sustain + 0.28 * preGlow);
    const sizeBoost = 1 + 0.28 * impact;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      const kind = kindArr[i];
      p.age += h;
      if (p.age >= p.life) {
        p.age = 0;
        const ang = (i * 2.39996 + t * 2.7) % (Math.PI * 2);
        const rad = 0.16 + ((i * 0.61803) % 1) * 0.66;
        p.pos.set(Math.cos(ang) * rad, 0.08 + ((i * 0.371) % 0.9), Math.sin(ang) * rad * 0.72);
        if (kind > 1.5) p.pos.y = 0.25 + ((i * 0.413) % 0.85);
      }
      const rot = p.swirl * h;
      const cs = Math.cos(rot);
      const sn = Math.sin(rot);
      const nx = p.pos.x * cs - p.pos.z * sn;
      const nz = p.pos.x * sn + p.pos.z * cs;
      p.pos.x = nx + p.vel.x * h * 0.35;
      p.pos.y += p.vel.y * h;
      p.pos.z = nz + p.vel.z * h * 0.35;
      if (p.pos.y > 1.96) p.pos.y = 0.04;
      if (p.pos.y < 0.02) p.pos.y = 1.88;
      const lifeU = p.age / p.life;
      const env = Math.sin(Math.min(1, lifeU) * Math.PI);
      pArr[i * 3] = p.pos.x;
      pArr[i * 3 + 1] = p.pos.y;
      pArr[i * 3 + 2] = p.pos.z;
      sArr[i] = p.size * (0.75 + 0.45 * env) * sizeBoost;
      aArr[i] = env * pFade * (kind === 0 || kind === 3 ? 1.0 : kind === 1 ? 0.95 : 0.86);
    }
    posAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    screenUltimateFx.sync(null, null, this.screenOwner, 0);
    this.screenAnchorProvider = null;
    this.group.parent?.remove(this.group);
    for (const geo of this.disposableGeos) geo.dispose();
    for (const mat of this.disposableMats) mat.dispose();
  }
}