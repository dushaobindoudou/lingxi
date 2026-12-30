// Snapshot of the Lingxi avatar lab pilot for the standalone site.
// Overhauled Pure-Code Procedural Anime Character ("星穹领航员 · Code-Built v2")
// Combines threejs-character-build + andrewtdiz/anime-pilot craft in pure Three.js (ZERO external GLB):
//   1. Sculpted anime proportions: slender waist, pleated A-line skirt (16 sinusoidal pleats),
//      tailored cropped pilot/sailor jacket with lapel collar + chest bow, thigh-high stockings & heeled boots
//   2. Layered curved tapering anime hair ribbons: smooth crown dome, sweeping asymmetric curtain bangs,
//      cheek-framing side locks, curved back hair with outward-curled tips & glowing twin star hairpins
//   3. Expressive SDF Vector Face Shader (layered iris gradient, upper-lid lashes, sliding star catchlights,
//      delicate eyebrows, nose shadow dot, soft smile mouth, warm cheek blush & smooth blinking)
//   4. Vertex color RGBA encoding: RGB = flat linear paint, Alpha = (kind + open) / 4
//   5. Pixel-constant inverted-hull colored outline synced with TransitionUniforms
//   6. Live sub-15ms parametric re-baking (jacket/skirt length, flare, hair hue, eye hue, outline px)
import * as THREE from 'three';
interface TransitionUniforms {
  uTransY: { value: number };
  uTransMode: { value: number };       // 0 = off, -1 = outgoing dissolve, +1 = incoming materialize
  uTransStyle: { value: number };      // 0 = holo-scan, 1 = prism-warp, 2 = petal-shatter
  uTransBand: { value: number };
  uTransProgress: { value: number };   // 0..1 phase progress
  uTransTime: { value: number };
  uTransColorA: { value: THREE.Color };
  uTransColorB: { value: THREE.Color };
}



export interface ProceduralAnimeParams {
  coatLength: number;   // 0.30 .. 0.92 (skirt hem reach)
  skirtFlare: number;   // 0.06 .. 0.24 (pleated skirt flare)
  hairHue: number;      // 0..360 deg
  eyeHue: number;       // 0..360 deg
  outlinePx: number;    // 0.6 .. 2.4
}

export const DEFAULT_PROCEDURAL_PARAMS: ProceduralAnimeParams = {
  coatLength: 0.48,
  skirtFlare: 0.16,
  hairHue: 228,
  eyeHue: 212,
  outlinePx: 1.45,
};

const SKIN = 0;
const CLOTH = 1;
const GEAR = 2;
const HAIR = 3;

function encodeTone(kind: number, open = 0.55): number {
  return (kind + Math.max(0.05, Math.min(0.95, open))) / 4;
}

// Smooth cubic Hermite table sampler
function sampleTable(rows: readonly [number, ...number[]][], x: number, col: number): number {
  const n = rows.length;
  if (x <= rows[0][0]) return rows[0][col];
  if (x >= rows[n - 1][0]) return rows[n - 1][col];
  let i = 0;
  while (x > rows[i + 1][0]) i++;
  const slope = (k: number) => {
    const a = Math.max(0, k - 1);
    const b = Math.min(n - 1, k + 1);
    return (rows[b][col] - rows[a][col]) / Math.max(1e-6, rows[b][0] - rows[a][0]);
  };
  const h = rows[i + 1][0] - rows[i][0];
  const t = (x - rows[i][0]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    rows[i][col] * (2 * t3 - 3 * t2 + 1) +
    slope(i) * h * (t3 - 2 * t2 + t) +
    rows[i + 1][col] * (3 * t2 - 2 * t3) +
    slope(i + 1) * h * (t3 - t2)
  );
}

interface MeshAccumulator {
  pos: number[];
  col: number[];
  idx: number[];
}

function createAcc(): MeshAccumulator {
  return { pos: [], col: [], idx: [] };
}

function addColorHex(hex: number, out = new THREE.Color()): THREE.Color {
  return out.setHex(hex).convertSRGBToLinear();
}

function addColorHsl(hDeg: number, s: number, l: number): THREE.Color {
  return new THREE.Color().setHSL(((hDeg % 360) + 360) % 360 / 360, s, l).convertSRGBToLinear();
}

function pushGrid(
  acc: MeshAccumulator,
  rings: number,
  segs: number,
  closed: boolean,
  sample: (ri: number, si: number) => { p: [number, number, number]; c: THREE.Color; a: number },
  doubleSided = false,
): void {
  const base = acc.pos.length / 3;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const v = sample(r, s);
      acc.pos.push(v.p[0], v.p[1], v.p[2]);
      acc.col.push(v.c.r, v.c.g, v.c.b, v.a);
    }
  }
  const sCount = closed ? segs : segs - 1;
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < sCount; s++) {
      const sNext = (s + 1) % segs;
      const a = base + r * segs + s;
      const b = base + r * segs + sNext;
      const c = base + (r + 1) * segs + s;
      const d = base + (r + 1) * segs + sNext;
      acc.idx.push(a, b, d, a, d, c);
      if (doubleSided) {
        acc.idx.push(a, d, b, a, c, d);
      }
    }
  }
}

/** Curved volumetric tapering hair strand (rounded diamond/ribbon cross-section, zero blocky edges). */
function pushHairStrand(
  acc: MeshAccumulator,
  curvePts: THREE.Vector3[],
  widthFn: (u: number) => number,
  thickFn: (u: number) => number,
  colorRoot: THREE.Color,
  colorTip: THREE.Color,
  outwardRef: THREE.Vector3,
  steps = 22,
): void {
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const tang = new THREE.Vector3();
  const side = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const tmpC = new THREE.Color();

  // 6-vertex rounded lens cross-section gives smooth shaded volume from every angle
  const profAng = [0, 1, 2, 3, 4, 5].map((k) => (k / 6) * Math.PI * 2);

  pushGrid(acc, steps + 1, 6, true, (ri, si) => {
    const u = ri / steps;
    curve.getPoint(u, pt);
    curve.getTangent(u, tang).normalize();
    norm.copy(pt).sub(outwardRef);
    if (norm.lengthSq() < 1e-5) norm.set(0, 0, 1);
    norm.normalize();
    side.crossVectors(tang, norm);
    if (side.lengthSq() < 1e-5) side.set(1, 0, 0);
    side.normalize();
    norm.crossVectors(side, tang).normalize();

    const w = Math.max(0.0008, widthFn(u));
    const th = Math.max(0.0006, thickFn(u));
    const a = profAng[si];
    const lx = Math.cos(a) * w;
    const ly = Math.sin(a) * th;

    tmpC.copy(colorRoot).lerp(colorTip, Math.pow(u, 1.35));
    const open = THREE.MathUtils.clamp(0.42 + 0.34 * Math.max(0, Math.sin(a)) + 0.14 * (1 - u), 0.12, 0.90);
    return {
      p: [
        pt.x + side.x * lx + norm.x * ly,
        pt.y + side.y * lx + norm.y * ly,
        pt.z + side.z * lx + norm.z * ly,
      ],
      c: tmpC.clone(),
      a: encodeTone(HAIR, open),
    };
  });
}

function pushEllipsoid(
  acc: MeshAccumulator,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  color: THREE.Color,
  kind: number,
  open = 0.65,
  rings = 10,
  segs = 14,
): void {
  pushGrid(acc, rings, segs, true, (ri, si) => {
    const v = ri / (rings - 1);
    const phi = (v - 0.5) * Math.PI;
    const th = (si / segs) * Math.PI * 2;
    const cp = Math.cos(phi);
    return {
      p: [cx + rx * cp * Math.cos(th), cy + ry * Math.sin(phi), cz + rz * cp * Math.sin(th)],
      c: color,
      a: encodeTone(kind, open),
    };
  });
}

function finalizeGeometry(acc: MeshAccumulator): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 4));
  geo.setIndex(acc.idx);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Shaders (anime-pilot 2-tone cel + colored shadow + SDF Vector Face)
// ---------------------------------------------------------------------------

const TRANS_UNIFORMS_PARS = /* glsl */ `
uniform float uTransY;
uniform float uTransMode;
uniform float uTransStyle;
uniform float uTransBand;
uniform float uTransProgress;
uniform float uTransTime;
uniform vec3 uTransColorA;
uniform vec3 uTransColorB;

float _pHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float _pNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(_pHash(i), _pHash(i + vec2(1.0, 0.0)), f.x),
             mix(_pHash(i + vec2(0.0, 1.0)), _pHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const TRANS_FRAG_SNIPPET = /* glsl */ `
  if (abs(uTransMode) > 0.5) {
    float _sd = 1.0; float _band = 0.0; float _core = 0.0;
    vec3 _holo = uTransColorA;
    if (uTransStyle < 0.5) {
      float n = _pNoise(vWorldPos.xz * 12.0 + vec2(0.0, vWorldPos.y * 9.0 - uTransTime * 3.8));
      float edge = uTransY + (n - 0.5) * 0.10;
      _sd = (uTransMode < 0.0) ? (vWorldPos.y - edge) : (edge - vWorldPos.y);
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, uTransBand, _sd);
      _core = exp(-pow(_sd / max(0.02, uTransBand * 0.25), 2.0));
      _holo = mix(uTransColorA, uTransColorB, _core);
    } else if (uTransStyle < 1.5) {
      float ang = atan(vWorldPos.z, vWorldPos.x);
      float edge = uTransY + 0.07 * sin(ang * 6.0 + vWorldPos.y * 7.0 - uTransTime * 8.0);
      _sd = (uTransMode < 0.0) ? (edge - vWorldPos.y) : (vWorldPos.y - edge);
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, uTransBand * 1.3, _sd);
      _core = exp(-pow(_sd / 0.025, 2.0));
      _holo = mix(uTransColorA, uTransColorB, _core);
    } else {
      float f = _pNoise(vWorldPos.xy * 11.0 - vec2(0.0, uTransTime * 2.0)) * 0.72 + vWorldPos.y * 0.22;
      float th = (uTransMode < 0.0) ? mix(-0.12, 1.55, uTransProgress) : mix(1.55, -0.12, uTransProgress);
      _sd = f - th;
      if (_sd < 0.0) discard;
      _band = 1.0 - smoothstep(0.0, 0.20, _sd);
      _core = exp(-pow(_sd / 0.05, 2.0));
      _holo = mix(uTransColorA, uTransColorB, _core);
    }
    gl_FragColor.rgb = mix(gl_FragColor.rgb, _holo * 1.55, clamp(_band * 0.88 + _core * 0.7, 0.0, 1.0));
  }
`;

function createPilotToonMaterial(trans: TransitionUniforms, isFace: boolean, eyeHueDeg: number): THREE.ShaderMaterial {
  const eyeColor = addColorHsl(eyeHueDeg, 0.84, 0.56);
  const eyeDeep = addColorHsl(eyeHueDeg + 18, 0.90, 0.24);
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uLightDir: { value: new THREE.Vector3(0.46, 0.72, 0.58).normalize() },
      uBlink: { value: 0 },
      uSpeak: { value: 0 },
      uGaze: { value: new THREE.Vector2(0, 0) },
      uEyeColor: { value: eyeColor },
      uEyeDeep: { value: eyeDeep },
      uIsFace: { value: isFace ? 1 : 0 },
      ...trans,
    },
    vertexShader: /* glsl */ `
      attribute vec4 color;
      varying vec4 vCol;
      varying vec3 vNormalWS;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vCol = color;
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWS = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uLightDir;
      uniform float uBlink;
      uniform float uSpeak;
      uniform vec2 uGaze;
      uniform vec3 uEyeColor;
      uniform vec3 uEyeDeep;
      uniform float uIsFace;
      ${TRANS_UNIFORMS_PARS}

      varying vec4 vCol;
      varying vec3 vNormalWS;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;

      float sdSeg(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a, ba = b - a;
        float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
        return length(pa - ba * h);
      }

      void main() {
        vec3 N = normalize(vNormalWS);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightDir);
        float ndl = dot(N, L);

        // Unpack kind + baked cavity openness from vertex color alpha
        float packed = vCol.a * 4.0;
        float kind = floor(min(3.0, packed));
        float open = fract(packed);
        if (packed >= 3.99) { kind = 3.0; open = 0.95; }

        vec3 base = vCol.rgb;
        float shadeBias = (open - 0.5) * 0.48;
        float stepEdge = smoothstep(-0.08, 0.08, ndl + shadeBias);

        // Stylized colored shadows per material kind
        vec3 shadowTint = vec3(0.70, 0.72, 0.88);
        if (kind < 0.5) shadowTint = vec3(0.95, 0.77, 0.78);      // SKIN: warm peach-rose
        else if (kind < 1.5) shadowTint = vec3(0.68, 0.72, 0.89); // CLOTH: airy lavender-blue
        else if (kind < 2.5) shadowTint = vec3(0.62, 0.65, 0.78); // GEAR: cool slate
        else shadowTint = vec3(0.56, 0.60, 0.82);                 // HAIR: deep indigo-violet

        vec3 lit = base * mix(shadowTint, vec3(1.03, 1.02, 1.01), stepEdge);

        // Hair angel-ring specular band
        if (kind > 2.5) {
          vec3 H = normalize(L + V);
          float hairRing = smoothstep(0.76, 0.92, pow(max(0.0, dot(N, H)), 14.0)) * smoothstep(0.05, 0.45, ndl);
          lit += mix(base, vec3(1.0), 0.75) * hairRing * 0.42;
        }
        // Subtle silk sheen on gear/boots/stockings
        if (kind > 1.5 && kind < 2.5) {
          vec3 H = normalize(L + V);
          float sp = smoothstep(0.70, 0.86, pow(max(0.0, dot(N, H)), 18.0));
          lit += vec3(0.95, 0.93, 1.0) * sp * 0.24;
        }

        // Rim glow
        float rim = smoothstep(0.56, 0.84, 1.0 - max(0.0, dot(N, V))) * (0.28 + 0.72 * max(0.0, ndl));
        lit += mix(vec3(0.84, 0.90, 1.0), vec3(1.0, 0.92, 0.95), step(kind, 0.5)) * rim * 0.22;

        // High-Craft Procedural SDF Vector Anime Face (zero blurry textures!)
        if (uIsFace > 0.5 && vLocalPos.z > 0.032) {
          vec2 fp = vLocalPos.xy * 1000.0; // millimetres relative to head center
          float side = sign(fp.x);
          vec2 ep = vec2(abs(fp.x) - 27.5, fp.y - 2.0);
          float blinkScale = max(0.06, 1.0 - uBlink * 0.94);

          // Almond-shaped anime sclera
          vec2 sclP = vec2(ep.x / 16.5, (ep.y + 0.012 * ep.x * ep.x) / (12.8 * blinkScale));
          float sclD = length(sclP) - 1.0;
          float sclMask = 1.0 - smoothstep(-0.07, 0.05, sclD);

          // Multi-layer luminous anime iris with parallax gaze tracking
          vec2 gazeShift = vec2(uGaze.x * side * 3.0, uGaze.y * 2.2);
          vec2 irP = (ep - gazeShift - vec2(-0.8, -0.8)) / vec2(9.8, 11.2 * blinkScale);
          float irD = length(irP);
          float irMask = (1.0 - smoothstep(0.93, 1.03, irD)) * sclMask;

          float topShade = smoothstep(-0.15, 0.65, irP.y);
          float botGlow = smoothstep(-0.10, -0.85, irP.y) * (1.0 - smoothstep(0.55, 0.95, abs(irP.x)));
          vec3 irisCol = mix(uEyeColor * 1.15, uEyeDeep, topShade * 0.85);
          irisCol += (uEyeColor + vec3(0.45, 0.55, 0.65)) * botGlow * 0.58;
          // Deep pupil core
          float pup = 1.0 - smoothstep(0.32, 0.44, length(irP * vec2(1.15, 1.0)));
          irisCol = mix(irisCol, uEyeDeep * 0.25, pup * 0.92);
          // Dual specular catchlights (primary pearl + lower micro sparkle)
          float hi1 = 1.0 - smoothstep(0.16, 0.27, length(irP - vec2(-0.34, 0.34)));
          float hi2 = 1.0 - smoothstep(0.08, 0.16, length(irP - vec2(0.30, -0.32)));
          irisCol = mix(irisCol, vec3(1.0), clamp(hi1 * 0.96 + hi2 * 0.78, 0.0, 1.0));

          // Sclera with delicate upper-lid cast shadow
          vec3 scleraCol = mix(vec3(0.98, 0.98, 1.0), vec3(0.76, 0.80, 0.92), smoothstep(0.15, 0.78, sclP.y));
          lit = mix(lit, scleraCol, sclMask);
          lit = mix(lit, irisCol, irMask);

          // Sweeping dark upper eyelash arch + outer wing + delicate lower lash hint
          float archY = (11.5 - 0.028 * ep.x * ep.x) * blinkScale;
          float lidDist = abs(ep.y - archY);
          float lidWidth = mix(2.3, 1.2, smoothstep(8.0, 17.5, abs(ep.x)));
          float upperLash = (1.0 - smoothstep(lidWidth * 0.65, lidWidth * 1.15, lidDist))
                          * (1.0 - smoothstep(14.0, 18.8, abs(ep.x)));
          // Crisp outer wing flick
          float wingD = sdSeg(ep, vec2(14.5, 4.5 * blinkScale), vec2(19.5, 6.8 * blinkScale));
          float wing = 1.0 - smoothstep(0.8, 1.8, wingD);
          float creaseD = abs(ep.y - (archY + 5.0 * blinkScale));
          float crease = (1.0 - smoothstep(0.4, 1.0, creaseD)) * (1.0 - smoothstep(9.0, 14.0, abs(ep.x))) * 0.35;
          lit = mix(lit, vec3(0.04, 0.04, 0.09), clamp(upperLash + wing * 0.85, 0.0, 1.0));
          lit = mix(lit, vec3(0.55, 0.34, 0.36), crease);

          // Gentle anime eyebrows
          float browArch = 24.5 - 0.015 * (ep.x + 2.0) * (ep.x + 2.0);
          float browD = abs(ep.y - browArch);
          float brow = (1.0 - smoothstep(0.8, 1.7, browD)) * (1.0 - smoothstep(10.0, 16.0, abs(ep.x + 1.5)));
          lit = mix(lit, vec3(0.14, 0.14, 0.24), brow * 0.78);

          // Soft rosy cheek blush
          float blush = exp(-dot((ep - vec2(5.5, -16.5)) / vec2(15.0, 7.5), (ep - vec2(5.5, -16.5)) / vec2(15.0, 7.5)));
          lit = mix(lit, vec3(0.98, 0.56, 0.62), blush * 0.26);

          // Tiny anime nose dot + gentle happy smile arc
          float noseDot = 1.0 - smoothstep(0.7, 1.6, length(fp - vec2(1.2, -16.0)));
          lit = mix(lit, vec3(0.66, 0.42, 0.42), noseDot * 0.55);

          float mouthY = -36.5 + 0.022 * fp.x * fp.x;
          float mouthD = abs(fp.y - mouthY) - uSpeak * 4.4 * max(0.0, 1.0 - fp.x * fp.x / 100.0);
          float mouthMask = (1.0 - smoothstep(0.6, 1.35, mouthD)) * (1.0 - smoothstep(7.5, 11.5, abs(fp.x)));
          float lipGloss = exp(-dot((fp - vec2(0.0, -39.5)) / vec2(8.0, 3.2), (fp - vec2(0.0, -39.5)) / vec2(8.0, 3.2)));
          lit = mix(lit, vec3(0.88, 0.48, 0.54), lipGloss * 0.22);
          lit = mix(lit, vec3(0.46, 0.20, 0.24), mouthMask * 0.85);
        }

        gl_FragColor = vec4(lit, 1.0);
        ${TRANS_FRAG_SNIPPET}
        #include <colorspace_fragment>
      }
    `,
  });
}

function createOutlineMaterial(trans: TransitionUniforms, outlinePx: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uPixel: { value: 2.0 / 900 },
      uWidthPx: { value: outlinePx },
      ...trans,
    },
    vertexShader: /* glsl */ `
      attribute vec4 color;
      uniform float uPixel;
      uniform float uWidthPx;
      varying vec3 vInk;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 nWS = normalize(mat3(modelMatrix) * normal);
        float dist = max(0.35, length(cameraPosition - wp.xyz));
        wp.xyz += nWS * (dist * uPixel * uWidthPx * 0.52);
        vWorldPos = wp.xyz;
        vInk = color.rgb * 0.26 + vec3(0.025, 0.025, 0.055);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${TRANS_UNIFORMS_PARS}
      varying vec3 vInk;
      varying vec3 vWorldPos;
      void main() {
        gl_FragColor = vec4(vInk, 1.0);
        ${TRANS_FRAG_SNIPPET}
        #include <colorspace_fragment>
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// Sculpted Procedural Character Builder (v2)
// ---------------------------------------------------------------------------

export interface ProceduralCharacterHandle {
  root: THREE.Group;
  height: number;
  triangles: number;
  rebuild(params: ProceduralAnimeParams): number;
  update(dt: number, camera: THREE.PerspectiveCamera, gazeX: number, gazeY: number): void;
  speak(): void;
  triggerBlink(): void;
  dispose(): void;
}

export function createProceduralAnimeCharacter(
  trans: TransitionUniforms,
  initialParams: ProceduralAnimeParams = DEFAULT_PROCEDURAL_PARAMS,
): ProceduralCharacterHandle {
  const root = new THREE.Group();
  root.name = 'procedural_anime_pilot_v2';

  const bodyPivot = new THREE.Group();
  const skirtPivot = new THREE.Group();
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.445, 0.005);
  bodyPivot.add(skirtPivot, headPivot);
  root.add(bodyPivot);

  let params = { ...initialParams };
  let bodyMat = createPilotToonMaterial(trans, false, params.eyeHue);
  let faceMat = createPilotToonMaterial(trans, true, params.eyeHue);
  let outlineMat = createOutlineMaterial(trans, params.outlinePx);

  let bodyMesh: THREE.Mesh | null = null;
  let bodyOutline: THREE.Mesh | null = null;
  let skirtMesh: THREE.Mesh | null = null;
  let skirtOutline: THREE.Mesh | null = null;
  let headMesh: THREE.Mesh | null = null;
  let headOutline: THREE.Mesh | null = null;
  let hairMesh: THREE.Mesh | null = null;
  let hairOutline: THREE.Mesh | null = null;

  let clock = 0;
  let blinkPhase = -1;
  let nextBlinkIn = 2.2;
  let smoothGazeX = 0;
  let smoothGazeY = 0;
  let speaking = 2.8;
  let triangles = 0;

  function buildAll(): number {
    for (const m of [bodyMesh, bodyOutline, skirtMesh, skirtOutline, headMesh, headOutline, hairMesh, hairOutline]) {
      if (m) {
        m.parent?.remove(m);
        m.geometry.dispose();
      }
    }

    const skinCol = addColorHex(0xffe1d0);
    const shirtWhite = addColorHex(0xf7f8fc);
    const jacketNavy = addColorHsl(params.hairHue - 6, 0.42, 0.20);
    const jacketLight = addColorHsl(params.hairHue + 8, 0.35, 0.90);
    const skirtCol = addColorHsl(params.hairHue - 12, 0.46, 0.24);
    const goldTrim = addColorHex(0xf4cf76);
    const ribbonRed = addColorHex(0xd84664);
    const stockingCol = addColorHex(0x272438);
    const bootCol = addColorHex(0x1f2235);
    const hairMain = addColorHsl(params.hairHue, 0.56, 0.42);
    const hairTip = addColorHsl(params.hairHue + 20, 0.64, 0.62);
    const hairDark = addColorHsl(params.hairHue - 8, 0.50, 0.26);

    // ── 1. Sculpted Torso, Cropped Sailor/Pilot Jacket, Arms, Legs, Stockings & Boots ──
    const bodyAcc = createAcc();

    // [y, rx, rz, zShift] — slender anime torso with bust, narrow waist & soft hips
    const torsoRows: [number, number, number, number][] = [
      [0.84, 0.128, 0.095, -0.008],
      [0.92, 0.114, 0.084, -0.004],
      [1.00, 0.086, 0.068, 0.002],  // slender waist
      [1.08, 0.096, 0.076, 0.006],
      [1.17, 0.116, 0.102, 0.022],  // sculpted bust
      [1.24, 0.118, 0.088, 0.010],
      [1.31, 0.146, 0.068, -0.004], // shoulders
      [1.355, 0.056, 0.048, 0.0],   // collarbone base
      [1.435, 0.041, 0.041, 0.003], // slender neck
    ];

    pushGrid(bodyAcc, 36, 32, true, (ri, si) => {
      const y = THREE.MathUtils.lerp(0.84, 1.435, ri / 35);
      const a = (si / 32) * Math.PI * 2;
      let rx = sampleTable(torsoRows, y, 1);
      let rz = sampleTable(torsoRows, y, 2);
      const z0 = sampleTable(torsoRows, y, 3);
      const cs = Math.cos(a), sn = Math.sin(a);
      // Subtle front bust contour
      if (sn > 0 && y > 1.11 && y < 1.24) {
        const bEnv = Math.sin(((y - 1.11) / 0.13) * Math.PI);
        rz += 0.014 * bEnv * Math.pow(Math.max(0, sn), 1.4) * (0.75 + 0.25 * Math.cos(cs * 3.0));
      }

      const isNeck = y > 1.335;
      const isJacket = y >= 1.005 && y <= 1.335;
      const isShirtV = isJacket && sn > 0.45 && Math.abs(cs) < (y - 1.12) * 2.2 && y > 1.16;
      const isGoldHem = (y > 1.005 && y < 1.022) || (y > 1.318 && y < 1.336);
      const col = isNeck ? skinCol : isGoldHem ? goldTrim : isShirtV ? shirtWhite : isJacket ? jacketLight : shirtWhite;
      const kind = isNeck ? SKIN : isGoldHem ? GEAR : CLOTH;
      return {
        p: [rx * cs, y, z0 + rz * sn],
        c: col,
        a: encodeTone(kind, 0.56 + 0.18 * sn),
      };
    });

    // Crisp Sailor / Pilot Lapel Collar around shoulders + front crimson ribbon bow (single-sided mesh + DoubleSide mat = zero z-fighting!)
    pushGrid(bodyAcc, 10, 32, true, (ri, si) => {
      const u = ri / 9;
      const a = (si / 32) * Math.PI * 2;
      const cs = Math.cos(a), sn = Math.sin(a);
      const y = THREE.MathUtils.lerp(1.335, 1.235 - 0.03 * Math.max(0, -sn), u);
      const rBoost = 0.009 + 0.022 * u;
      const rx = sampleTable(torsoRows, y, 1) + rBoost;
      const rz = sampleTable(torsoRows, y, 2) + rBoost;
      const z0 = sampleTable(torsoRows, y, 3);
      const vDrop = sn > 0.55 ? 0.045 * (sn - 0.55) * u : 0;
      const isStripe = u > 0.78 && u < 0.90;
      return {
        p: [rx * cs, y - vDrop, z0 + rz * sn],
        c: isStripe ? goldTrim : jacketNavy,
        a: encodeTone(CLOTH, 0.64),
      };
    }, false);

    // Front chest ribbon bow (2 sculpted wings + knot)
    pushEllipsoid(bodyAcc, 0, 1.225, 0.172, 0.016, 0.014, 0.012, ribbonRed, CLOTH, 0.72);
    pushEllipsoid(bodyAcc, -0.028, 1.220, 0.165, 0.024, 0.012, 0.008, ribbonRed, CLOTH, 0.66);
    pushEllipsoid(bodyAcc, 0.028, 1.220, 0.165, 0.024, 0.012, 0.008, ribbonRed, CLOTH, 0.66);

    // Sculpted anime legs (thigh -> knee -> calf -> ankle -> thigh-high stockings + heeled ankle boots)
    const legRows: [number, number, number][] = [
      [0.00, 0.038, 0.088], // sole
      [0.06, 0.035, 0.056], // boot foot
      [0.14, 0.032, 0.036], // ankle
      [0.24, 0.040, 0.044], // lower calf
      [0.36, 0.047, 0.050], // calf swell
      [0.48, 0.041, 0.044], // knee
      [0.64, 0.056, 0.058], // mid thigh
      [0.80, 0.068, 0.070], // upper thigh
      [0.88, 0.070, 0.072], // hip join
    ];
    for (const side of [-1, 1]) {
      pushGrid(bodyAcc, 32, 22, true, (ri, si) => {
        const y = THREE.MathUtils.lerp(0.0, 0.88, ri / 31);
        const a = (si / 22) * Math.PI * 2;
        const rx = sampleTable(legRows, y, 1);
        const rz = sampleTable(legRows, y, 2);
        // Subtle natural contrapposto stance: legs slightly closer at ankles, gentle knee curve
        const cx = side * (0.066 + 0.012 * THREE.MathUtils.smoothstep(y, 0.1, 0.82));
        const cz = (y < 0.10 ? (0.10 - y) * 0.42 : 0) + Math.sin(y * 3.4) * 0.006;
        const isBoot = y < 0.19;
        const isBootTrim = y >= 0.175 && y < 0.192;
        const isStocking = y >= 0.19 && y < 0.62;
        const isStockingBand = y >= 0.605 && y < 0.625;
        const col = isBootTrim || isStockingBand ? goldTrim : isBoot ? bootCol : isStocking ? stockingCol : skinCol;
        const kind = isBoot || isStocking ? GEAR : SKIN;
        return {
          p: [cx + rx * Math.cos(a), y, cz + rz * Math.sin(a)],
          c: col,
          a: encodeTone(kind, 0.50 + 0.18 * Math.sin(a)),
        };
      });
    }

    // Natural slightly bent sculpted arms + fitted pilot sleeves + hands
    for (const side of [-1, 1]) {
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.145, 1.305, -0.004),
        new THREE.Vector3(side * 0.185, 1.155, -0.010),
        new THREE.Vector3(side * 0.215, 1.005, 0.014),
        new THREE.Vector3(side * 0.228, 0.875, 0.036),
      ]);
      const p = new THREE.Vector3();
      const tVec = new THREE.Vector3();
      const sVec = new THREE.Vector3();
      const nVec = new THREE.Vector3();
      pushGrid(bodyAcc, 22, 16, true, (ri, si) => {
        const u = ri / 21;
        armCurve.getPoint(u, p);
        armCurve.getTangent(u, tVec).normalize();
        sVec.crossVectors(tVec, new THREE.Vector3(0, 0, 1)).normalize();
        nVec.crossVectors(sVec, tVec).normalize();
        const a = (si / 16) * Math.PI * 2;
        const isSleeve = u < 0.78;
        const isCuff = u >= 0.72 && u < 0.78;
        const isGold = u >= 0.70 && u < 0.72;
        const r = isSleeve
          ? THREE.MathUtils.lerp(0.038, 0.028, u) + (isCuff ? 0.004 : 0)
          : THREE.MathUtils.lerp(0.022, 0.016, (u - 0.78) / 0.22);
        const col = isGold ? goldTrim : isCuff ? jacketNavy : isSleeve ? jacketLight : skinCol;
        return {
          p: [
            p.x + (sVec.x * Math.cos(a) + nVec.x * Math.sin(a)) * r,
            p.y + (sVec.y * Math.cos(a) + nVec.y * Math.sin(a)) * r,
            p.z + (sVec.z * Math.cos(a) + nVec.z * Math.sin(a)) * r,
          ],
          c: col,
          a: encodeTone(isSleeve ? CLOTH : SKIN, 0.56),
        };
      });
      // Soft sculpted hand palm
      pushEllipsoid(bodyAcc, side * 0.232, 0.855, 0.042, 0.019, 0.032, 0.012, skinCol, SKIN, 0.60, 8, 12);
    }

    const bodyGeo = finalizeGeometry(bodyAcc);
    bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyOutline = new THREE.Mesh(bodyGeo, outlineMat);
    bodyPivot.add(bodyMesh, bodyOutline);

    // ── 2. Multi-Pleated Flowing A-Line Skirt (16 crisp pleats, parametric length & flare!) ──
    const skirtAcc = createAcc();
    const skirtTopY = 1.005;
    const skirtLen = THREE.MathUtils.clamp(params.coatLength * 0.62, 0.22, 0.58);
    const skirtBotY = Math.max(0.42, skirtTopY - skirtLen);
    const skirtSegs = 64;
    const skirtRings = 22;

    pushGrid(skirtAcc, skirtRings, skirtSegs, true, (ri, si) => {
      const u = ri / (skirtRings - 1);
      const y = THREE.MathUtils.lerp(skirtTopY, skirtBotY, u);
      const a = (si / skirtSegs) * Math.PI * 2;
      const pleat = Math.sin(a * 16.0) * (0.004 + 0.018 * Math.pow(u, 1.35));
      const rx = THREE.MathUtils.lerp(0.094, 0.145 + params.skirtFlare * 0.85, Math.pow(u, 0.85)) + pleat;
      const rz = THREE.MathUtils.lerp(0.076, 0.125 + params.skirtFlare * 0.72, Math.pow(u, 0.85)) + pleat;
      const isWaistBand = u < 0.10;
      const isHemStripe = u > 0.86 && u < 0.94;
      const col = isHemStripe ? goldTrim : isWaistBand ? jacketNavy : skirtCol;
      return {
        p: [rx * Math.cos(a), y, -0.003 + rz * Math.sin(a)],
        c: col,
        a: encodeTone(CLOTH, 0.52 + 0.18 * (0.5 + 0.5 * Math.sin(a * 16.0))),
      };
    }, false);

    const skirtGeo = finalizeGeometry(skirtAcc);
    skirtMesh = new THREE.Mesh(skirtGeo, bodyMat);
    skirtOutline = new THREE.Mesh(skirtGeo, outlineMat);
    skirtPivot.add(skirtMesh, skirtOutline);

    // ── 3. Sculpted Anime Head (rounded cheeks + pointed delicate chin + ears) ──
    const headAcc = createAcc();
    const headRings = 32;
    const headSegs = 36;
    pushGrid(headAcc, headRings, headSegs, true, (ri, si) => {
      const v = ri / (headRings - 1);
      const phi = (v - 0.5) * Math.PI; // -pi/2 chin -> +pi/2 crown
      const th = (si / headSegs) * Math.PI * 2;
      const cp = Math.cos(phi);
      const sn = Math.sin(phi);
      const cx = Math.sin(th);
      const cz = Math.cos(th);

      // Refined anime skull: fuller cranium, soft cheek curve, delicate tapered chin
      let rx = 0.088;
      let ry = 0.104;
      let rz = 0.094;
      if (sn < 0) {
        const chinT = -sn;
        rx *= 1.0 - 0.28 * Math.pow(chinT, 1.35);
        rz *= 1.0 - 0.16 * Math.pow(chinT, 1.5);
      }
      let x = rx * cp * cx;
      let y = ry * sn + 0.015;
      let z = rz * cp * cz;
      // Flatten front face plane slightly for authentic 2D anime portrait look
      if (cz > 0.25 && sn < 0.35 && sn > -0.65) {
        z -= 0.008 * Math.pow(cz - 0.25, 1.4);
      }
      // Subtle anime nose bridge highlight
      if (cz > 0.85 && Math.abs(cx) < 0.18 && sn > -0.35 && sn < 0.08) {
        const nb = Math.exp(-Math.pow(cx / 0.08, 2) - Math.pow((sn + 0.15) / 0.16, 2));
        z += 0.007 * nb;
      }
      return {
        p: [x, y, z],
        c: skinCol,
        a: encodeTone(SKIN, 0.72),
      };
    });
    // Delicate anime ears
    for (const side of [-1, 1]) {
      pushEllipsoid(headAcc, side * 0.086, 0.005, -0.006, 0.010, 0.022, 0.014, skinCol, SKIN, 0.52, 8, 10);
    }

    const headGeo = finalizeGeometry(headAcc);
    headMesh = new THREE.Mesh(headGeo, faceMat);
    headOutline = new THREE.Mesh(headGeo, outlineMat);
    headPivot.add(headMesh, headOutline);

    // ── 4. Lush Layered Curving Anime Hair (crown + curtain bangs + side locks + curled bob/long back!) ──
    const hairAcc = createAcc();
    const headCenter = new THREE.Vector3(0, 0.025, -0.005);

    // Smooth upper hair crown shell hugging the skull (leaves face window open in front)
    pushGrid(hairAcc, 22, 34, true, (ri, si) => {
      const v = ri / 21;
      const phi = THREE.MathUtils.lerp(-0.28, Math.PI * 0.5, v);
      const th = (si / 34) * Math.PI * 2;
      const cz = Math.cos(th);
      const cx = Math.sin(th);
      // Carve hairline cleanly above eyebrows in front while wrapping low behind ears
      const hairlinePhi = cz > 0.15 ? 0.34 * Math.pow(cz, 1.3) : -0.35;
      const clampedPhi = Math.max(phi, hairlinePhi);
      const ccp = Math.cos(clampedPhi);
      const csn = Math.sin(clampedPhi);
      const puff = 1.07 + 0.05 * Math.sin(th * 5.0) * (1 - v);
      return {
        p: [0.092 * puff * ccp * cx, 0.108 * csn + 0.022, 0.098 * puff * ccp * cz - 0.004],
        c: hairMain,
        a: encodeTone(HAIR, 0.55 + 0.18 * v),
      };
    });

    // Sweeping asymmetric front curtain bangs (9 layered curved strands from off-center part)
    const bangSpecs: Array<[number, number, number, number]> = [
      // [tipX, tipY, width, zLift]
      [-0.068, -0.020, 0.022, 0.012],
      [-0.048, -0.002, 0.017, 0.015],
      [-0.026, 0.008, 0.015, 0.017],
      [-0.006, 0.004, 0.013, 0.018],
      [0.014, 0.010, 0.014, 0.017],
      [0.034, 0.002, 0.016, 0.015],
      [0.054, -0.008, 0.019, 0.013],
      [0.072, -0.026, 0.022, 0.010],
    ];
    for (const [tx, ty, w, zLift] of bangSpecs) {
      const partX = 0.014;
      pushHairStrand(
        hairAcc,
        [
          new THREE.Vector3(partX, 0.122, 0.028),
          new THREE.Vector3(THREE.MathUtils.lerp(partX, tx, 0.42), 0.096, 0.088 + zLift * 0.4),
          new THREE.Vector3(THREE.MathUtils.lerp(partX, tx, 0.80), 0.052, 0.096 + zLift),
          new THREE.Vector3(tx, ty, 0.090 + zLift * 0.7),
        ],
        (u) => w * Math.sin(Math.pow(1 - u, 0.72) * Math.PI * 0.5) * (0.45 + 0.55 * Math.sin(u * Math.PI)),
        (u) => 0.007 * (1 - 0.75 * u),
        hairMain,
        hairTip,
        headCenter,
        18,
      );
    }

    // Cheek-framing side locks (sweeping gracefully past jawline onto collarbones)
    for (const side of [-1, 1]) {
      pushHairStrand(
        hairAcc,
        [
          new THREE.Vector3(side * 0.064, 0.102, 0.028),
          new THREE.Vector3(side * 0.096, 0.025, 0.046),
          new THREE.Vector3(side * 0.092, -0.072, 0.052),
          new THREE.Vector3(side * 0.074, -0.165, 0.062),
          new THREE.Vector3(side * 0.082, -0.215, 0.072),
        ],
        (u) => 0.024 * (1 - 0.82 * Math.pow(u, 1.5)),
        (u) => 0.011 * (1 - 0.72 * u),
        hairMain,
        hairTip,
        headCenter,
        24,
      );
    }

    // Lush layered back hair (15 overlapping curved locks draping down back with outward-flicked tips)
    const backCount = 15;
    for (let i = 0; i < backCount; i++) {
      const f = i / (backCount - 1); // 0..1 across back arc
      const ang = THREE.MathUtils.lerp(-Math.PI * 0.76, Math.PI * 0.76, f) + Math.PI;
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      const sideFactor = Math.abs(sx);
      const dropLen = THREE.MathUtils.lerp(0.46, 0.28, sideFactor * sideFactor) + 0.03 * Math.sin(i * 2.1);
      const outFlick = 0.022 + 0.026 * sideFactor;

      pushHairStrand(
        hairAcc,
        [
          new THREE.Vector3(sx * 0.055, 0.118, sz * 0.055 - 0.008),
          new THREE.Vector3(sx * 0.106, 0.045, sz * 0.108 - 0.006),
          new THREE.Vector3(sx * 0.114, -0.095, sz * 0.118 - 0.012),
          new THREE.Vector3(sx * (0.118 + outFlick * 0.4), -dropLen * 0.75, Math.min(0,sz) * (0.125 + outFlick * 0.4) - 0.075),
          new THREE.Vector3(sx * (0.125 + outFlick), -dropLen, Math.min(0,sz) * (0.132 + outFlick) - 0.095),
        ],
        (u) => (0.034 - 0.006 * sideFactor) * (1 - 0.78 * Math.pow(u, 1.8)),
        (u) => 0.015 * (1 - 0.70 * u),
        i % 2 === 0 ? hairMain : hairDark,
        hairTip,
        headCenter,
        24,
      );
    }

    // Twin golden starlight hairpins on left temple (signature crisp silhouette accent like threejs-character-build)
    pushEllipsoid(hairAcc, 0.072, 0.064, 0.115, 0.016, 0.005, 0.005, goldTrim, GEAR, 0.85, 6, 10);
    pushEllipsoid(hairAcc, 0.078, 0.052, 0.113, 0.013, 0.004, 0.004, ribbonRed, GEAR, 0.85, 6, 10);

    const hairGeo = finalizeGeometry(hairAcc);
    hairMesh = new THREE.Mesh(hairGeo, bodyMat);
    hairOutline = new THREE.Mesh(hairGeo, outlineMat);
    headPivot.add(hairMesh, hairOutline);

    triangles = Math.round(
      (bodyGeo.index!.count + skirtGeo.index!.count + headGeo.index!.count + hairGeo.index!.count) / 3,
    );
    return triangles;
  }

  buildAll();

  return {
    root,
    height: 1.62,
    get triangles() {
      return triangles;
    },
    rebuild(next: ProceduralAnimeParams): number {
      params = { ...next };
      const eyeCol = addColorHsl(params.eyeHue, 0.84, 0.56);
      const eyeDeep = addColorHsl(params.eyeHue + 18, 0.90, 0.24);
      faceMat.uniforms.uEyeColor.value.copy(eyeCol);
      faceMat.uniforms.uEyeDeep.value.copy(eyeDeep);
      outlineMat.uniforms.uWidthPx.value = params.outlinePx;
      return buildAll();
    },
    update(dt: number, camera: THREE.PerspectiveCamera, gazeX: number, gazeY: number) {
      clock += dt;
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      outlineMat.uniforms.uPixel.value = (2 * Math.tan(fovRad * 0.5)) / Math.max(480, window.innerHeight || 900);

      // Alive breathing, gentle hip poise & pleated skirt breeze sway
      bodyPivot.position.y = Math.sin(clock * 2.1) * 0.0055;
      bodyPivot.rotation.z = Math.sin(clock * 1.05) * 0.016;
      skirtPivot.rotation.z = Math.sin(clock * 2.3 - 0.6) * 0.020;
      skirtPivot.rotation.x = Math.sin(clock * 1.7) * 0.012;

      const damp = 1 - Math.exp(-dt * 8);
      smoothGazeX += (THREE.MathUtils.clamp(gazeX, -1, 1) - smoothGazeX) * damp;
      smoothGazeY += (THREE.MathUtils.clamp(gazeY, -1, 1) - smoothGazeY) * damp;

      headPivot.rotation.y = smoothGazeX * 0.30 + Math.sin(clock * 0.85) * 0.04;
      headPivot.rotation.x = -smoothGazeY * 0.16 + Math.sin(clock * 1.6) * 0.018;
      headPivot.rotation.z = Math.sin(clock * 1.15) * 0.028;
      faceMat.uniforms.uGaze.value.set(smoothGazeX, smoothGazeY);

      speaking = Math.max(0,speaking-dt);
      faceMat.uniforms.uSpeak.value = Math.min(1,speaking*5) * Math.abs(Math.sin(clock*12) * Math.cos(clock*4));
      nextBlinkIn -= dt;
      if (nextBlinkIn <= 0 && blinkPhase < 0) {
        blinkPhase = 0;
        nextBlinkIn = 2.6 + Math.random() * 2.8;
      }
      if (blinkPhase >= 0) {
        blinkPhase += dt * 7.2;
        if (blinkPhase >= Math.PI) {
          blinkPhase = -1;
          faceMat.uniforms.uBlink.value = 0;
        } else {
          faceMat.uniforms.uBlink.value = Math.sin(blinkPhase);
        }
      }
    },
    speak() { speaking = 2.8; },
    triggerBlink() {
      blinkPhase = 0;
    },
    dispose() {
      for (const m of [bodyMesh, bodyOutline, skirtMesh, skirtOutline, headMesh, headOutline, hairMesh, hairOutline]) {
        m?.geometry.dispose();
      }
      bodyMat.dispose();
      faceMat.dispose();
      outlineMat.dispose();
    },
  };
}
