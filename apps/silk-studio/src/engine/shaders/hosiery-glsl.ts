/**
 * Authentic LcL-SilkAndShade Hosiery GLSL Shader Library (WebGL2, Linear Color Space)
 * Ported 1:1 from:
 *   - ToonBody.shader::ShadeHosiery (procedural bare leg flesh + knee blush + optical depth yarn)
 *   - Stocking.hlsl (HoseHemDisplacement + HoseCuffProfile + HoseFoldOverlap + KnitTransfer)
 *   - LegChart.hlsl
 *   - HosieryMotif.hlsl (exact 8x19 4-point HoseStarMotif)
 *   - StockingThreads.hlsl (HoseThreadDepth, HoseThreads, HoseNap)
 *   - WardrobeRain.hlsl (10-lane rain beads on knit)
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
  // Footwear separation is handled by true CPU triangle splitting + independent DetachedShoeL/R meshes.
  // Attribute _footwear.y = 1.0 acts strictly as the authoritative outer-shoe material mask so
  // ShadeHosiery NEVER paints stocking yarn over worn shoes (especially Keqing's black-and-white pumps!).
  return p;
}

float lxHemBell(float x, float width) {
  float q = x / max(width, 1e-4);
  return exp(-q * q);
}

// Ported from Stocking.hlsl::HoseHemDisplacement + HoseRollRelief:
// Produces realistic soft skin indentation above the cuff, asymmetric finger-grip lead,
// and plump double-fold cuff roll as it slides down (works on BOTH thigh-high AND full-length!).
vec3 lxHoseHemDisplacement(vec4 rest, vec3 bindNormal) {
  if (abs(abs(rest.w) - 1.0) > 0.25) return vec3(0.0);
  float side = rest.w < 0.0 ? -1.0 : 1.0;
  float top = side < 0.0 ? uHoseHems.x : uHoseHems.y;
  float origTop = uHoseHems.z;
  bool hasCuff = (uHoseHems.w > 0.5) || (top < origTop - 0.008);
  if (!hasCuff || top <= 0.04) return vec3(0.0);

  // Asymmetric finger-grip pull around the leg circumference
  float gripSide = step(0.5, side * uHoseHemGrip.y);
  vec2 axis = vec2(side * (0.031 + 0.047 * rest.y), -0.013 + 0.05 * rest.y);
  vec2 rv = rest.xz - axis;
  float u = fract(atan(rv.x, rv.y) / 6.2831853 + 0.5);
  float du = abs(u - uHoseHemGrip.x);
  du = min(du, 1.0 - du);
  float gripFocus = exp(-(du * du) / 0.032) * gripSide;
  float localTop = top + uHoseHemGrip.z * gripFocus;

  float travel = max(0.0, origTop - localTop);
  float gather = smoothstep(0.0, 0.22, travel);
  float hem = localTop - rest.y; // > 0 below cuff, < 0 bare skin above cuff

  // Subtle soft skin compression right at the top elastic band, slight thigh bulge right above it
  float indent = -lxHemBell(hem + 0.001, 0.0035) * (0.0010 + 0.0007 * gather);
  float shoulder = lxHemBell(hem + 0.009, 0.010) * (0.0009 + 0.0005 * gather);

  // Raised elastic welt + plump rolled fabric fold when pulled down (matching Docs/Demo/fold.jpg!)
  float welt = lxHemBell(hem - 0.008, 0.0075) * (0.0016 + 0.0046 * gather);
  float rollSecond = lxHemBell(hem - 0.022, 0.0085) * (0.0036 * gather);

  float gripLift = lxHemBell(hem - 0.006, 0.016) * (abs(uHoseHemGrip.z) * 0.16 + uHoseHemGrip.w * 0.0065) * gripFocus;
  return bindNormal * (indent + shoulder + welt + rollSecond + gripLift);
}
`;

export const HOSIERY_FRAGMENT_CHUNK = /* glsl */ `
uniform float uHoseEnabled;
uniform vec4 uHose;            // x=pattern, y=density, z=gloss, w=roughness
uniform vec3 uHoseDye;         // Linear RGB!
uniform vec3 uHoseTrim;        // Linear RGB!
uniform float uHoseDesign;
uniform vec4 uHoseHems;        // x=neg top, y=pos top, z=orig top, w=hasHem
uniform vec4 uHoseHemGrip;     // x=u, y=side, z=localOffset, w=tension
uniform vec4 uHosePressure;    // x=contact, y=stretch, z=cuffPressure, w=transferActive
uniform vec4 uShoeParams;      // x=progressL, y=progressR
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
vec3 lxSrgb2Lin(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

float lxFragHemBell(float x, float width) {
  float q = x / max(width, 1e-4);
  return exp(-q * q);
}

// Exact 8x19 four-point star grid ported from HosieryMotif.hlsl::HoseStarMotif
float lxHoseStarMotif(vec2 chart, vec2 footprint) {
  vec2 g = chart * vec2(8.0, 19.0);
  vec2 cell = abs(fract(g) - 0.5) * 2.0;
  float star = min(cell.x, cell.y) * 4.0 + max(cell.x, cell.y);
  float aa = clamp((footprint.x * 8.0 + footprint.y * 19.0) * 0.85, 0.03, 0.35);
  return 1.0 - smoothstep(0.52 - aa, 0.52 + aa, star);
}

// Ported from StockingThreads.hlsl::HoseThreadDepth
float lxHoseThreadDepth(float denier) {
  return denier * (0.81 + 0.85 * denier);
}

// Ported from StockingThreads.hlsl::HoseNap (anisotropic fibre sheen)
float lxHoseNap(vec3 n, vec3 row, vec3 h, float roughness) {
  float across = dot(row, h);
  float nh = lxSat(dot(n, h));
  float along2 = lxSat(1.0 - nh * nh - across * across);
  return exp2(-across * across * mix(21.0, 5.0, roughness) - along2 * mix(3.8, 1.6, roughness)) * nh;
}

// 10-lane rain beads on knit ported from WardrobeRain.hlsl::RainOnKnit
vec3 lxRainOnKnit(vec3 col, vec4 rest, vec3 N, vec3 H, float exposure) {
  if (uRainAmount <= 0.005) return col;
  float sideOff = rest.w < 0.0 ? 0.371 : 0.817;
  vec2 chart = vec2(fract(atan(rest.x, rest.z) / 6.2831853 + 0.5 + sideOff), rest.y);
  vec2 lane = vec2(chart.x * 12.0, chart.y * 4.2 + uRainTime * 0.42);
  vec2 id = floor(lane);
  vec2 f = fract(lane) - 0.5;
  float rnd = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
  f.x += (rnd - 0.5) * 0.34;
  f.y *= 1.75;
  float drop = smoothstep(0.26, 0.04, length(f)) * step(1.0 - uRainAmount * 0.88, rnd);
  float trail = smoothstep(0.085, 0.01, abs(f.x)) * smoothstep(0.48, -0.36, f.y) * step(1.0 - uRainAmount * 0.72, rnd) * 0.42;
  float wet = clamp(drop + trail, 0.0, 1.0) * uRainAmount;
  float spec = pow(max(dot(N, H), 0.0), 48.0) * (0.55 + 1.55 * uRainGlint) * wet * exposure;
  vec3 darkened = col * (1.0 - 0.26 * uRainSheen * wet);
  return darkened + vec3(0.92, 0.97, 1.05) * spec;
}

// 3D World-Space Rain-on-Body Shader:
// Renders real water drops impacting top-facing shoulders/hair/arms/thighs (ripples!)
// AND gravity-streaming water beads running down skin, dresses & sleeves with wet sheen!
vec3 lxRainOnBody(vec3 col, vec3 worldPos, vec3 N, vec3 V, vec3 L, vec3 H, float exposure, float isFace) {
  if (uRainAmount <= 0.005) return col;
  float amt = clamp(uRainAmount, 0.0, 1.0);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float upMask = smoothstep(0.14, 0.86, N.y);
  float sideMask = smoothstep(0.05, 0.65, 1.0 - abs(N.y));
  float faceDamp = isFace > 0.5 ? 0.35 : 1.0;

  // 1. Top-facing micro impact droplets & ripples on shoulders, head, collarbone & arms
  vec2 topCell = worldPos.xz * 48.0;
  vec2 topId = floor(topCell);
  vec2 topF = fract(topCell) - 0.5;
  float topRnd = fract(sin(dot(topId, vec2(91.7, 263.1))) * 43758.5453);
  float tPhase = fract(uRainTime * (1.05 + 0.65 * topRnd) + topRnd * 6.283);
  float rDist = length(topF);
  float impactRing = smoothstep(0.055, 0.0, abs(rDist - tPhase * 0.42)) * (1.0 - tPhase) * step(1.0 - amt * 0.82, topRnd);
  float impactBead = smoothstep(0.11, 0.02, rDist) * step(1.0 - amt * 0.62, topRnd);
  float topWet = (impactRing * 0.85 + impactBead * 0.55) * upMask;

  // 2. Fine, crisp 2-3mm gravity-streaming dewdrops sliding down skin & fabric along world -Y
  float az = fract(atan(worldPos.x, worldPos.z) / 6.2831853 + 0.5);
  vec2 runGrid = vec2(az * 54.0 + worldPos.x * 8.0, worldPos.y * 22.0 + uRainTime * 1.15);
  vec2 runId = floor(runGrid);
  vec2 runF = fract(runGrid) - 0.5;
  float runRnd = fract(sin(dot(runId, vec2(127.1, 311.7))) * 43758.5453);
  runF.x += (runRnd - 0.5) * 0.36;
  float slideY = fract(uRainTime * (0.48 + 0.52 * runRnd) + runRnd) - 0.5;
  vec2 dBead = vec2(runF.x * 1.65, (runF.y - slideY) * 1.85);
  float bead = smoothstep(0.15, 0.025, length(dBead)) * step(1.0 - amt * 0.78, runRnd);
  float streak = smoothstep(0.045, 0.008, abs(runF.x)) * smoothstep(0.42, -0.32, runF.y - slideY) * step(1.0 - amt * 0.62, runRnd) * 0.28;
  float sideWet = (bead * 0.95 + streak) * sideMask;

  float localWet = clamp((topWet + sideWet) * faceDamp, 0.0, 1.0);
  float sheenFilm = amt * (0.14 + 0.36 * upMask + 0.20 * sideMask) * uRainSheen * faceDamp;

  // Subtle wet darkening + delicate specular water beads (no blown-out white streaks!)
  vec3 wetCol = col * (1.0 - clamp(0.12 * sheenFilm + 0.16 * localWet * uRainSheen, 0.0, 0.32));
  float beadSpec = pow(max(dot(N, H), 0.0), 64.0) * (0.42 + 0.58 * uRainGlint) * localWet * exposure;
  float filmSpec = pow(max(dot(N, H), 0.0), 26.0) * 0.18 * sheenFilm * exposure;
  float wetRim = pow(1.0 - ndv, 3.0) * (0.16 * sheenFilm + 0.24 * localWet) * exposure;
  vec3 highlight = vec3(0.88, 0.95, 1.05) * (beadSpec + filmSpec + wetRim);
  return wetCol + highlight;
}

struct LxHosieryOut {
  vec3 color;
  float alpha;
  float removed;
  float torn;
};

/**
 * 1:1 Port of ToonBody.shader::ShadeHosiery:
 * Always synthesizes clean warm procedural bare leg skin (flesh) with knee blush,
 * anatomical volume, thigh occlusion and cuff compression so taking off stockings,
 * rolling down a thigh-high cuff, or tearing a jagged hole ALWAYS reveals realistic
 * warm anime leg skin (never dark painted tights baked into the character atlas!).
 */
LxHosieryOut lxShadeHosiery(
  vec4 rest,
  vec3 N,
  vec3 V,
  vec3 L,
  vec3 paintedTexAlbedo,
  float colorTone,
  float brightness,
  float isLiftedShell,
  float liftedMask
) {
  LxHosieryOut o;
  o.color = paintedTexAlbedo;
  o.alpha = 0.0;
  o.removed = 0.0;
  o.torn = 0.0;

  if (abs(abs(rest.w) - 1.0) > 0.25) {
    o.removed = 1.0;
    return o;
  }

  float side = rest.w < 0.0 ? -1.0 : 1.0;
  // Leg cylindrical chart (ported from LegChart.hlsl, mirrored X compatible)
  vec2 axis = vec2(side * (0.031 + 0.047 * rest.y), -0.013 + 0.05 * rest.y);
  vec2 radialVec = rest.xz - axis;
  float radLen = max(length(radialVec), 1e-5);
  vec2 radNorm = radialVec / radLen;
  float u = fract(atan(radialVec.x, radialVec.y) / 6.2831853 + 0.5);
  vec2 chart = vec2(u, rest.y);
  vec2 dx = dFdx(chart);
  vec2 dy = dFdy(chart);
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  vec2 footprint = abs(dx) + abs(dy);

  float front = smoothstep(-0.12, 0.94, radNorm.y);
  float inner = smoothstep(-0.12, 0.94, -side * radNorm.x);

  // Hem geometry & rolled cuff relief (ToonBody.shader lines 520-554)
  // Pulling down ANY stocking (even full-length tights!) immediately reveals warm skin & double-fold cuff!
  float topBase = side < 0.0 ? uHoseHems.x : uHoseHems.y;
  float origTop = uHoseHems.z;
  float gripSide = step(0.5, side * uHoseHemGrip.y);
  float duGrip = abs(u - uHoseHemGrip.x);
  duGrip = min(duGrip, 1.0 - duGrip);
  float gripFocus = exp(-(duGrip * duGrip) / 0.032) * gripSide;
  float top = topBase + uHoseHemGrip.z * gripFocus;
  bool hasCuff = (uHoseHems.w > 0.5) || (topBase < origTop - 0.008) || (abs(uHoseHemGrip.z) > 0.004 && gripSide > 0.5);
  float travel = hasCuff ? max(0.0, origTop - top) : 0.0;
  float gather = smoothstep(0.0, 0.22, travel);
  float hem = top - rest.y;
  float hemAA = max(fwidth(hem), 0.0005);

  float skinContact = 0.0;
  float weltFace = 0.0;
  float weltUnderside = 0.0;
  float foldLight = 0.0;
  float foldOverlap = 0.0;
  float covered = 1.0;

  if (uHoseEnabled < 0.5 || top <= 0.04) {
    covered = 0.0;
  } else if (hasCuff) {
    covered = smoothstep(-hemAA, hemAA, hem);
    // Soft skin indentation shadow right along the upper edge of the cuff
    skinContact = lxFragHemBell(hem + 0.0006, 0.0022 + 0.5 * hemAA) * (0.28 + 0.14 * gather);
    // Double-fold relief lighting for rolled cuff (matching Docs/Demo/fold.jpg!)
    float ridge1 = lxFragHemBell(hem - 0.009, 0.0085 + hemAA);
    float valley1 = lxFragHemBell(hem - 0.020, 0.0080 + hemAA);
    float ridge2 = lxFragHemBell(hem - 0.030, 0.0080 + hemAA) * gather;
    weltFace = ridge1;
    weltUnderside = valley1;
    foldLight = (0.045 + 0.18 * gather) * (ridge1 + 0.75 * ridge2) - (0.035 + 0.22 * gather) * valley1;
    // Extra optical layer thickness where fabric bunches at the rolled hem
    foldOverlap = (0.35 * ridge1 + 0.75 * gather * (ridge1 + ridge2));
  }
  covered *= smoothstep(0.008, 0.022, rest.y);

  // ── 1. Procedural Warm Bare Leg Skin (ToonBody.shader lines 556-592, Linear Space) ──
  vec3 fiber = texture2D(uFiberTile, chart * vec2(6.0, 15.0)).rgb;
  float nv = lxSat(abs(dot(N, V)));
  float nl = dot(N, L);
  float key = smoothstep(-0.66, 1.14, nl);
  float day = lxSat(colorTone);
  vec3 shade = mix(lxSrgb2Lin(vec3(0.42, 0.39, 0.64)), lxSrgb2Lin(vec3(0.68, 0.45, 0.50)), day);
  float sky = lxSat(dot(N, vec3(0.42, 0.36, -0.83)) * 0.5 + 0.5);
  float backLight = day * (1.0 - smoothstep(-0.7, 0.05, dot(V, L)));
  float fill = (1.0 - day + 0.54 * backLight) * sky * sky;
  vec3 irradiance = (mix(shade, vec3(1.0), key) + fill * lxSrgb2Lin(vec3(0.48, 0.42, 0.34))) * brightness;

  float knee = 1.0 - smoothstep(0.0, 0.083, abs(rest.y - 0.482 + 0.009 * inner));
  float shin = (1.0 - smoothstep(0.015, 0.052, abs(rest.x - side * (0.028 + 0.045 * rest.y)))) * front;
  float calf = 1.0 - smoothstep(0.0, 0.143, abs(rest.y - 0.343));
  float ankle = 1.0 - smoothstep(0.0, 0.078, abs(rest.y - 0.144));
  float thigh = smoothstep(0.51, 0.68, rest.y);
  float hemShade = smoothstep(0.68, 0.826, rest.y - 0.17 * rest.z);
  float occlusion = (1.0 - 0.34 * hemShade) * (1.0 - inner * (0.08 + 0.13 * thigh));
  float blush = lxSat(knee * (0.08 + 0.44 * front * front) + 0.15 * ankle + 0.14 * inner * thigh);

  // Warm peach-cream anime skin matching Docs/Demo/stretch.jpg & fold.jpg
  vec3 skinBase = lxSrgb2Lin(vec3(0.955, 0.775, 0.715));
  vec3 skinBlush = lxSrgb2Lin(vec3(0.985, 0.565, 0.510));
  vec3 skin = mix(skinBase, skinBlush, blush);
  skin *= 1.0 + 0.032 * (fiber.b - 0.5);

  float terminator = 4.0 * key * (1.0 - key);
  vec3 skinLight = irradiance + lxSrgb2Lin(vec3(0.32, 0.14, 0.11)) * 0.28 * terminator * brightness;
  float volume = smoothstep(0.04, 0.98, nv * 0.55 + mix(2.0 * sky - 1.0, nl, day - backLight) * 0.45 - 0.015);
  vec3 flesh = skin * skinLight * occlusion * mix(lxSrgb2Lin(vec3(0.54, 0.46, 0.60)), vec3(1.0), volume);
  flesh *= 1.0 + 0.055 * calf * shin - 0.045 * ankle - 0.03 * inner;

  vec3 H = normalize(V + L);
  float nh = lxSat(dot(N, H));
  flesh += lxSrgb2Lin(vec3(0.42, 0.28, 0.22)) * 0.22 * pow(nh, 10.0) * key * (0.6 + 0.4 * knee) * occlusion * brightness;
  flesh *= 1.0 - vec3(0.24, 0.26, 0.28) * skinContact;

  // If stocking is completely removed or above thigh-high cuff, return clean bare leg skin!
  if (covered < 0.005) {
    o.color = flesh;
    o.removed = 1.0;
    return o;
  }

  // ── 2. Tear Atlas (irregular jagged hole + darkened rolled rim + subtle ladder runs) ──
  float tearHole = 0.0;
  float tearRim = 0.0;
  float tearRun = 0.0;
  if (uHasTearAtlas > 0.5) {
    vec2 tuv = vec2(u, (side < 0.0 ? 0.0 : 0.5) + clamp(rest.y / 0.95, 0.0, 0.99) * 0.5);
    vec4 ts = texture2D(uTearAtlas, tuv);
    float fineNoise = (fiber.r - 0.5) * 0.16;
    tearHole = smoothstep(0.34, 0.66, ts.r + fineNoise * (1.0 - ts.r * 0.5));
    tearRim = ts.g * (1.0 - tearHole);
    tearRun = ts.b * (1.0 - tearHole);
  }
  o.torn = tearHole;

  // ── 3. KnitTransfer RT (lifted 120Hz stocking patch takes ownership of yarn ONLY on the grabbed leg!) ──
  float transferLift = 0.0;
  if (isLiftedShell < 0.5 && abs(uHosePressure.w) > 0.5 && side * uHosePressure.w > 0.5) {
    transferLift = texture2D(uKnitTransfer, gl_FragCoord.xy / max(uKnitTransferSize, vec2(1.0))).r;
  }

  // ── 4. Pattern / Motif / Cuff Design ──────────────────────────────────────
  float stitch = (fiber.r - 0.42) * 0.55 + (fiber.g - 0.5) * 0.22;
  float pattern = uHose.x;
  float denier = uHose.y;
  float sheen = uHose.z;
  float rough = uHose.w;

  float motif = 0.0;
  float netAlpha = 1.0;
  bool isNet = (pattern > 4.5 && pattern < 5.5);

  if (pattern < 0.5) {
    motif = lxHoseStarMotif(chart, footprint);
  } else if (pattern >= 2.5 && pattern < 5.5) {
    vec2 rep = isNet ? vec2(18.0, 44.0) : vec2(6.0, 14.0);
    vec4 pat = texture2D(uHosePattern, chart * rep);
    if (isNet) {
      netAlpha = pat.r;
      motif = pat.r;
    } else {
      motif = pat.r;
    }
  } else if (pattern >= 5.5) {
    // Thigh-high cuff designs (0=lace, 1=double stripe like fold.jpg, 2=velvet band, 3=gradient)
    float distFromTop = max(0.0, hem);
    if (uHoseDesign < 0.5) {
      float laceBand = smoothstep(0.072, 0.056, distFromTop) * smoothstep(0.0, 0.010, distFromTop);
      vec4 pat = texture2D(uHosePattern, vec2(u * 6.0, distFromTop * 15.0));
      motif = pat.r * laceBand;
    } else if (uHoseDesign < 1.5) {
      // Crisp double stripe band right below cuff (matching Docs/Demo/fold.jpg!)
      float s1 = smoothstep(0.0065, 0.0018, abs(distFromTop - 0.022));
      float s2 = smoothstep(0.0065, 0.0018, abs(distFromTop - 0.039));
      motif = clamp(s1 + s2, 0.0, 1.0);
    } else if (uHoseDesign < 2.5) {
      motif = smoothstep(0.058, 0.042, distFromTop) * 0.65;
    }
  }

  vec3 dye = uHoseDye;
  if (pattern > 1.5 && pattern < 2.5) {
    dye = mix(dye, uHoseTrim, smoothstep(0.14, 0.74, rest.y));
  } else if (pattern >= 5.5 && uHoseDesign > 2.5) {
    dye = mix(dye, uHoseTrim, 0.78 * smoothstep(0.14, 0.64, rest.y));
  }
  float decoration = isNet ? 0.0 : motif;
  dye = mix(dye, uHoseTrim, decoration * 0.92);

  // ── 5. Optical Thickness & Transmitted Skin Tint (ToonBody.shader lines 663-746) ──
  float pathFloor = isLiftedShell > 0.5 ? 0.14 : 0.085;
  float path = inversesqrt(pathFloor + (1.0 - pathFloor) * nv * nv);
  float depth = lxHoseThreadDepth(denier);
  if (pattern < 0.5) depth *= 1.32;
  depth *= 1.0 + 0.15 * ankle - 0.105 * knee * front - 0.055 * thigh + 0.25 * stitch;
  depth = mix(depth, pattern < 0.5 ? 1.55 : 2.65, decoration);
  depth *= (1.0 + 0.85 * foldOverlap) * (1.0 + 0.62 * tearRim) * (1.0 - 0.36 * tearRun);
  if (pattern > 3.5 && pattern < 4.5) depth *= 0.88;

  float opacity = (1.0 - exp2(-depth * path)) * covered;
  if (isNet) {
    opacity = mix(0.48 * opacity, motif * covered * (1.0 - exp2(-6.5 * path)), 0.85);
  }

  // Yarn diffuse + coloured transmission + anisotropic nylon silk sheen
  float pale = smoothstep(0.28, 0.68, min(dye.r, dye.g));
  vec3 yarn = dye * irradiance * occlusion * mix(0.44, 0.90, volume);
  yarn += pale * lxSrgb2Lin(vec3(0.32, 0.36, 0.44)) * 0.18 * (0.4 + 0.6 * nv) * irradiance;
  yarn *= (1.0 + foldLight) * (1.0 - 0.14 * weltUnderside * (1.0 - 0.55 * key));

  // Dyed filaments tint the light transmitted through sheer mesh
  vec3 tint = mix(lxSrgb2Lin(vec3(0.68, 0.78, 0.88)), vec3(1.0), lxSat(dye.r * 3.0));
  if (pattern < 0.5) tint = lxSrgb2Lin(vec3(0.75, 0.68, 0.92));

  vec3 across = normalize(cross(vec3(0.0, 1.0, 0.0), N) + vec3(1e-5, 0.0, 0.0));
  float nap = lxHoseNap(N, across, H, rough) * (0.79 + 0.21 * front + 0.10 * shin * calf);
  float grazingSheen = pow(lxSat(1.0 - nv), 2.2) * smoothstep(0.0, 0.27, nv);
  float edge = 4.0 * nv * (1.0 - nv);
  float silk = (0.14 + 0.24 * sheen) * nap * (0.26 + 0.74 * key) + 0.024 * edge * (0.6 + 0.4 * key) + 0.075 * grazingSheen;
  vec3 glintTint = mix(lxSrgb2Lin(vec3(0.86, 0.78, 1.0)), lxSrgb2Lin(vec3(1.0, 0.92, 0.88)), day * 0.55);
  vec3 glint = glintTint * silk * sheen * occlusion * brightness * 0.95;
  glint += glintTint * (0.055 * weltFace * pow(nh, 8.0) * (0.25 + 0.75 * key)) * sheen * occlusion * brightness;
  glint *= (1.0 + foldLight) * (1.0 - 0.44 * decoration * (1.0 - 0.55 * weltFace));

  // Subtle shadow on bare skin right inside tear rim (gives 3D thickness to torn edge!)
  flesh *= 1.0 - vec3(0.22, 0.24, 0.26) * (tearRim * 0.85 + tearHole * 0.14 * (1.0 - smoothstep(0.5, 0.95, tearHole)));

  float yarnAlpha = opacity * (1.0 - tearHole);
  float tintFloor = min(tint.r, min(tint.g, tint.b));
  float absorption = 1.0 + (1.0 - yarnAlpha) * (1.0 - tintFloor);
  float layerAlpha = yarnAlpha * absorption;
  float layerScale = 1.0 / max(absorption, 0.001);
  vec3 layerYarn = (yarn + flesh * (1.0 - yarnAlpha) * (tint - tintFloor)) * layerScale;
  layerYarn *= 1.0 - 0.36 * tearRim;
  layerYarn = lxRainOnKnit(layerYarn, rest, N, H, brightness * (0.58 + 0.42 * lxSat(nl)));

  if (isLiftedShell > 0.5) {
    o.color = layerYarn + glint * layerScale;
    o.alpha = clamp(layerAlpha * liftedMask * (1.15 + 0.25 * uHosePressure.y), 0.0, 0.94);
    return o;
  }

  // On fitted leg: smoothly hand off yarn to 120Hz lifted patch where KnitTransfer is active
  float liftOut = smoothstep(0.16, 0.84, transferLift) * 0.90;
  float baseAlpha = clamp(layerAlpha * (1.0 - liftOut), 0.0, 1.0);
  // Subtle cast shadow on bare thigh skin under the lifted stocking tent
  flesh *= 1.0 - vec3(0.18, 0.19, 0.22) * liftOut * (0.35 + 0.65 * denier);
  o.color = mix(flesh, layerYarn, baseAlpha) + glint * layerScale * baseAlpha;
  o.alpha = baseAlpha;
  return o;
}
`;
