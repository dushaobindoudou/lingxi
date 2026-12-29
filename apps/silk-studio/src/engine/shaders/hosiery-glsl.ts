/**
 * Authentic LcL-SilkAndShade Hosiery GLSL Shader Library (WebGL2)
 * Ported directly from:
 *   - LegChart.hlsl
 *   - HosieryMotif.hlsl (exact 8x19 4-point HoseStarMotif)
 *   - StockingThreads.hlsl
 *   - WardrobeRain.hlsl (10-lane rain beads on knit)
 *   - Stocking.hlsl (ShadeHosiery + HoseHemDisplacement + KnitTransfer)
 */

export const HOSIERY_VERTEX_CHUNK = /* glsl */ `
uniform vec4 uHoseHems;        // x=neg top, y=pos top, z=orig top, w=hasHem
uniform vec4 uHoseHemGrip;     // x=u, y=side, z=lift, w=tension
uniform vec4 uShoeParams;      // x=progressL, y=progressR
uniform vec3 uShoeBindL;
uniform vec3 uShoeBindR;
uniform vec3 uShoeRestL;
uniform vec3 uShoeRestR;

vec3 lxApplyShoeTransform(vec3 p, vec3 bindP, vec2 fw) {
  if (fw.y < 0.5) return p;
  float side = fw.x;
  float prog = side > 0.0 ? uShoeParams.x : uShoeParams.y;
  if (prog <= 0.001) return p;
  float slip = smoothstep(0.0, 0.58, prog);
  float stow = smoothstep(0.38, 1.0, prog);
  vec3 bindC = side > 0.0 ? uShoeBindL : uShoeBindR;
  vec3 restC = side > 0.0 ? uShoeRestL : uShoeRestR;
  // Slide toe-ward off heel, then swing gently outward and rest on floor beside feet
  vec3 slipped = p + vec3(side * 0.015 * slip, -0.014 * slip, 0.055 * slip);
  vec3 local = bindP - bindC;
  float yaw = side * 0.14 * stow;
  float cy = cos(yaw), sy = sin(yaw);
  vec3 rotLocal = vec3(local.x * cy - local.z * sy, local.y, local.x * sy + local.z * cy);
  vec3 stowed = restC + rotLocal;
  vec3 outP = mix(slipped, stowed, stow);
  outP.x += side * 0.032 * sin(3.14159265 * stow);
  return outP;
}

vec3 lxHoseHemDisplacement(vec4 rest, vec3 bindNormal) {
  if (uHoseHems.w < 0.5 || abs(rest.w) < 0.5) return vec3(0.0);
  float top = rest.w < 0.0 ? uHoseHems.x : uHoseHems.y;
  if (top <= 0.06) return vec3(0.0);
  float origTop = uHoseHems.z;
  float rolled = clamp((origTop - top) / 0.28, 0.0, 1.0);
  float d = abs(rest.y - top);
  float welt = exp(-d * d * 4200.0) * (0.0016 + 0.0048 * rolled);
  float gripSide = step(0.5, rest.w * uHoseHemGrip.y);
  float gripLift = exp(-d * d * 2400.0) * abs(uHoseHemGrip.z) * 0.012 * gripSide;
  return bindNormal * (welt + gripLift);
}
`;

export const HOSIERY_FRAGMENT_CHUNK = /* glsl */ `
uniform float uHoseEnabled;
uniform vec4 uHose;            // x=pattern, y=density, z=gloss, w=roughness
uniform vec3 uHoseDye;
uniform vec3 uHoseTrim;
uniform float uHoseDesign;
uniform vec4 uHoseHems;        // x=neg top, y=pos top, z=orig top, w=hasHem
uniform vec4 uHosePressure;    // x=contact, y=stretch, z=cuffPressure, w=transferActive
uniform vec2 uKnitTransferSize;
uniform sampler2D uKnitTransfer;
uniform sampler2D uTearAtlas;
uniform float uHasTearAtlas;
uniform sampler2D uFiberTile;
uniform sampler2D uHosePattern;
uniform float uRainAmount;
uniform float uRainTime;
uniform float uRainSheen;
uniform float uRainGlint;

float lxSat(float x) { return clamp(x, 0.0, 1.0); }
vec3 lxSat3(vec3 x) { return clamp(x, 0.0, 1.0); }

// Exact 8x19 four-point star grid ported from HosieryMotif.hlsl::HoseStarMotif
float lxHoseStarMotif(vec2 chart, vec2 footprint) {
  vec2 g = chart * vec2(8.0, 19.0);
  vec2 cell = abs(fract(g) - 0.5) * 2.0;
  float star = min(cell.x, cell.y) * 4.0 + max(cell.x, cell.y);
  float aa = clamp((footprint.x * 8.0 + footprint.y * 19.0) * 0.85, 0.03, 0.35);
  return 1.0 - smoothstep(0.52 - aa, 0.52 + aa, star);
}

// 10-lane rain beads on knit ported from WardrobeRain.hlsl::RainOnKnit
vec3 lxRainOnKnit(vec3 col, vec4 rest, vec3 N, vec3 H, float exposure) {
  if (uRainAmount <= 0.005) return col;
  float sideOff = rest.w < 0.0 ? 0.371 : 0.817;
  vec2 chart = vec2(fract(atan(rest.x, rest.z) / 6.2831853 + 0.5 + sideOff), rest.y);
  vec2 lane = vec2(chart.x * 10.0, chart.y * 3.6 + uRainTime * 0.28);
  vec2 id = floor(lane);
  vec2 f = fract(lane) - 0.5;
  float rnd = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
  f.x += (rnd - 0.5) * 0.32;
  f.y *= 1.6;
  float drop = smoothstep(0.24, 0.05, length(f)) * step(1.0 - uRainAmount * 0.85, rnd);
  float trail = smoothstep(0.08, 0.01, abs(f.x)) * smoothstep(0.45, -0.35, f.y) * step(1.0 - uRainAmount * 0.65, rnd) * 0.35;
  float wet = clamp(drop + trail, 0.0, 1.0) * uRainAmount;
  float spec = pow(max(dot(N, H), 0.0), 42.0) * (0.45 + 1.25 * uRainGlint) * wet * exposure;
  vec3 darkened = col * (1.0 - 0.22 * uRainSheen * wet);
  return darkened + vec3(0.92, 0.96, 1.0) * spec;
}

struct LxHosieryOut {
  vec3 color;
  float alpha;
  float removed;
  float torn;
};

LxHosieryOut lxShadeHosiery(
  vec4 rest,
  vec3 N,
  vec3 V,
  vec3 L,
  vec3 baseSkin,
  vec3 lightCol,
  float brightness,
  float isLiftedShell,
  float liftedMask
) {
  LxHosieryOut o;
  o.color = baseSkin;
  o.alpha = 0.0;
  o.removed = 0.0;
  o.torn = 0.0;

  if (uHoseEnabled < 0.5 || abs(abs(rest.w) - 1.0) > 0.25) {
    o.removed = 1.0;
    return o;
  }

  float side = rest.w < 0.0 ? -1.0 : 1.0;
  float top = side < 0.0 ? uHoseHems.x : uHoseHems.y;
  if (top <= 0.04) {
    o.removed = 1.0;
    return o;
  }

  // Leg cylindrical chart (ported from LegChart.hlsl)
  vec2 axis = vec2(side * (0.031 + 0.047 * rest.y), -0.013 + 0.05 * rest.y);
  vec2 radial = rest.xz - axis;
  float u = fract(atan(radial.x, radial.y) / 6.2831853 + 0.5);
  vec2 chart = vec2(u, rest.y);
  vec2 dx = dFdx(chart);
  vec2 dy = dFdy(chart);
  vec2 footprint = abs(dx) + abs(dy);

  // Hem coverage cutoff
  float hemFade = 1.0 - smoothstep(top - 0.008, top + 0.004, rest.y);
  float toeFade = smoothstep(0.015, 0.035, rest.y);
  float coverage = hemFade * toeFade;
  if (coverage < 0.005) {
    o.removed = 1.0;
    return o;
  }

  // Sample tear atlas (lower half = negative leg, upper half = positive leg)
  float tearHole = 0.0;
  float tearEdge = 0.0;
  if (uHasTearAtlas > 0.5) {
    vec2 tuv = vec2(u, (side < 0.0 ? 0.0 : 0.5) + clamp(rest.y / 0.95, 0.0, 0.99) * 0.5);
    vec4 ts = texture2D(uTearAtlas, tuv);
    tearHole = smoothstep(0.35, 0.65, ts.r);
    tearEdge = ts.g;
  }
  o.torn = tearHole;

  // KnitTransfer RT (ported from Stocking.hlsl::ClipKnitTransfer)
  float transferLift = 0.0;
  if (isLiftedShell < 0.5 && uHosePressure.w > 0.5) {
    transferLift = texture2D(uKnitTransfer, gl_FragCoord.xy / max(uKnitTransferSize, vec2(1.0))).r;
  }

  // Procedural + texture fiber weave
  vec3 fiber = texture2D(uFiberTile, chart * vec2(26.0, 48.0)).rgb;
  float stitch = fiber.r - 0.5;
  float pattern = uHose.x;
  float density = uHose.y;
  float gloss = uHose.z;
  float rough = uHose.w;

  float motif = 0.0;
  float netAlpha = 1.0;
  if (pattern < 0.5) {
    motif = lxHoseStarMotif(chart, footprint);
  } else if (pattern >= 2.5 && pattern < 5.5) {
    vec2 rep = pattern > 4.5 ? vec2(14.0, 32.0) : vec2(5.0, 12.0);
    vec4 pat = texture2D(uHosePattern, chart * rep);
    if (pattern > 4.5) {
      netAlpha = pat.r;
      motif = pat.r * 0.35;
    } else {
      motif = pat.r;
    }
  } else if (pattern >= 5.5) {
    // Thigh-high cuff designs (0=lace, 1=double stripe, 2=velvet band, 3=gradient)
    float distFromTop = top - rest.y;
    if (uHoseDesign < 0.5) {
      float laceBand = smoothstep(0.068, 0.052, distFromTop) * smoothstep(0.0, 0.012, distFromTop);
      vec4 pat = texture2D(uHosePattern, vec2(u * 6.0, distFromTop * 16.0));
      motif = pat.r * laceBand;
    } else if (uHoseDesign < 1.5) {
      float s1 = smoothstep(0.008, 0.002, abs(distFromTop - 0.022));
      float s2 = smoothstep(0.008, 0.002, abs(distFromTop - 0.044));
      motif = clamp(s1 + s2, 0.0, 1.0);
    } else if (uHoseDesign < 2.5) {
      motif = smoothstep(0.055, 0.040, distFromTop) * 0.55;
    }
  }

  vec3 dye = uHoseDye.rgb;
  if (pattern > 1.5 && pattern < 2.5) {
    dye = mix(dye, uHoseTrim.rgb, smoothstep(0.14, 0.72, rest.y));
  } else if (pattern >= 5.5 && uHoseDesign > 2.5) {
    dye = mix(dye, uHoseTrim.rgb, 0.78 * smoothstep(0.14, 0.64, rest.y));
  }
  dye = mix(dye, uHoseTrim.rgb, motif * 0.92);

  // Fresnel optical thickness (sheer center, dense silhouette edge)
  float nv = lxSat(abs(dot(N, V)));
  float path = inversesqrt(0.22 + 0.78 * nv * nv);
  float depth = mix(0.22, 2.45, density * density);
  if (pattern < 0.5) depth *= 1.18;
  depth *= 1.0 + 0.22 * stitch + 0.55 * tearEdge;
  depth = mix(depth, pattern < 0.5 ? 1.65 : 2.55, motif);
  float layerAlpha = (1.0 - exp2(-depth * path)) * coverage * netAlpha;
  layerAlpha *= (1.0 - tearHole);

  // Anisotropic nylon sheen + rim
  vec3 H = normalize(L + V);
  float nl = dot(N, L);
  float wrap = smoothstep(-0.52, 0.86, nl);
  float specPow = mix(42.0, 8.0, rough);
  float sheen = pow(lxSat(dot(N, H)), specPow) * gloss * (0.35 + 0.65 * wrap);
  float rim = pow(1.0 - nv, 2.6) * (0.12 + 0.34 * gloss);

  vec3 yarnLight = mix(vec3(0.56, 0.55, 0.70), vec3(1.0), wrap) * lightCol * brightness;
  vec3 yarnCol = dye * yarnLight * (1.0 + 0.08 * stitch);
  yarnCol += mix(vec3(0.92, 0.88, 1.0), uHoseTrim.rgb, 0.25) * (sheen * 0.42 + rim * 0.22) * brightness;
  // Darkened rolled edge around tears
  yarnCol *= 1.0 - 0.38 * tearEdge;
  yarnCol = lxRainOnKnit(yarnCol, rest, N, H, brightness * (0.58 + 0.42 * lxSat(nl)));

  if (isLiftedShell > 0.5) {
    o.color = yarnCol;
    o.alpha = clamp(layerAlpha * liftedMask * (1.25 + 0.35 * uHosePressure.y), 0.0, 0.96);
    return o;
  }

  // On fitted body: fade yarn out where KnitTransfer lifted it onto the 120Hz detached patch
  float baseAlpha = layerAlpha * (1.0 - smoothstep(0.12, 0.82, transferLift));
  // Procedural warm skin revealed underneath transferred or torn regions
  vec3 revealedSkin = baseSkin;
  o.color = mix(revealedSkin, yarnCol, clamp(baseAlpha, 0.0, 1.0));
  o.alpha = baseAlpha;
  return o;
}
`;
