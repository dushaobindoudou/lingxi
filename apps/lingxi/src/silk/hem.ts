// Vertex-stage stocking hem displacement, ported 1:1 from
// LcL-SilkAndShade ToonBody.shader::HoseHemDisplacement + Stocking.hlsl
// (Copyright (c) 2026 Li ChangLong (csdjk), MIT license in LICENSE.txt).
// The fragment stage reuses its own copies of these helpers inside
// wardrobe.glsl; names are prefixed here so both stages can coexist.
export const hosieryHemShader = /* glsl */ `
uniform vec2 uHoseHem;
uniform float _HoseTop;
uniform vec4 _HoseHemGrip;
uniform vec4 _HosePressure;
uniform float _FittedHose;
uniform vec4 _KnitPull;
uniform vec4 _Hose;
uniform sampler2D _KnitDamage;
uniform float _KnitEnabled;
uniform vec4 _KnitBreak;
uniform float _KnitRelease;
uniform vec4 _KnitAnchor;

vec2 vHoseChart(vec4 rest) {
  vec2 radial = rest.xz - vec2(sign(rest.w) * (.031 + .047 * rest.y), -.013 + .05 * rest.y);
  return vec2(atan(radial.x, radial.y) * .159154943 + .5, rest.y);
}
bool vHoseHasCuff() {
  return min(uHoseHem.x, uHoseHem.y) < _HoseTop || _Hose.x == 6.0 || _HosePressure.z > .5 || _HosePressure.w > .5;
}
float vHoseHemOffset(float side) {
  float ox = min(uHoseHem.y, _HoseTop) - _HoseTop;
  float oy = min(uHoseHem.x, _HoseTop) - _HoseTop;
  return side < 0.0 ? ox : oy;
}
float vHoseHemArc(float u, float side) {
  if (side * _HoseHemGrip.y <= 0.0) return 0.0;
  float distanceU = abs(fract(u - _HoseHemGrip.x + .5) - .5);
  return 1.0 - smoothstep(0.0, .34, distanceU);
}
float vHoseWave(float phase) { return smoothstep(0.0, 1.0, 2.0 * abs(fract(phase) - .5)); }
float vHoseDrape(float u, float side, float top, float ring) {
  float drape = 0.0;
  if (ring > .18 && top - ring > .016) {
    float slack = smoothstep(.18, .28, ring) * smoothstep(.016, .132, top - ring);
    drape = slack * (.009 * (vHoseWave(u + .18 * side + .55 * ring) - .5)
                   + .004 * (vHoseWave(3.0 * u - .25 * side + ring) - .5));
  }
  return drape;
}
float vHoseLocalHem(float ring, float side, float u, float arc) {
  float slack = _HosePressure.z > .5 ? vHoseDrape(u, side, _HoseTop, ring) : 0.0;
  return ring + slack + _HoseHemGrip.z * arc;
}
float vHoseHemBell(float x, float width) { return 1.0 - smoothstep(0.0, width, abs(x)); }
float vHoseFoldWidth(float travel) {
  return .028 + .026 * smoothstep(0.0, .16, travel) + .020 * smoothstep(.12, .45, travel);
}
float vHoseMaterialFoldWidth(float travel) {
  return mix(.120, vHoseFoldWidth(travel), smoothstep(0.0, .22, travel));
}
float vHoseMaterialHeight(float y, float top, float hem) {
  if (hem < 0.0 || hem == top) return y;
  if (y >= hem) return top + (y - hem);
  float travel = top - hem;
  float baseY = min(top, hem) - vHoseMaterialFoldWidth(max(0.0, travel));
  if (y <= baseY) return y;
  float q = (y - baseY) / (hem - baseY);
  return travel > 0.0 ? y + travel * q * q : baseY + (top - baseY) * q;
}
float vHoseFoldInnerHeight(float materialY, float top, float hem) {
  float travel = max(0.0, top - hem);
  return max(hem - vHoseFoldWidth(travel), materialY - min(.120, .65 * travel));
}
float vHoseFoldOverlap(float y, float top, float hem) {
  float travel = top - hem, depth = hem - y;
  if (hem < 0.0 || travel <= .004 || depth < 0.0) return 0.0;
  float q = depth / vHoseFoldWidth(travel);
  return smoothstep(.004, .065, travel) * (1.0 - smoothstep(.58, 1.0, q));
}
float vHoseRollRelief(float y, float top, float hem) {
  float travel = top - hem, depth = hem - y;
  if (hem < 0.0 || travel <= .006 || depth < 0.0) return 0.0;
  float q = depth / vHoseFoldWidth(travel);
  if (q >= 1.0) return 0.0;
  float mass = smoothstep(.006, .155, travel) * (1.0 + .65 * smoothstep(.10, .45, travel));
  return mass * (.0048 * vHoseHemBell(q - .25, .25)
       + .0033 * vHoseHemBell(q - .68, .28) - .0010 * vHoseHemBell(q - .47, .14));
}
// Vertex tear relief, adapted from ToonBody.shader::KnitRecovery: the pressure
// field stored in the tear atlas raises/lowers the cloth radially in bind space.
// Cold tears ease in over _KnitBreak.x just like the original recovery interval.
vec3 vKnitRecovery(vec4 rest) {
  if (_KnitEnabled < 0.5 || _KnitPull.w > 0.5 || abs(abs(rest.w) - 1.0) > 0.01) return vec3(0.0);
  vec2 chart = vHoseChart(rest);
  vec2 uv = vec2(chart.x, (chart.y + step(0.0, rest.w)) * 0.5);
  float field = textureLod(_KnitDamage, uv, 0.0).a;
  float groove = 1.0 - smoothstep(0.0, 0.21, abs(field - 0.38));
  float dome = clamp((field - 0.36) / 0.64, 0.0, 1.0);
  float height = _HosePressure.x * dome - 0.00085 * _HosePressure.y * groove;
  height *= smoothstep(0.03, 0.20, _KnitBreak.x);
  if (abs(height) < 1e-6) return vec3(0.0);
  // Release fades the recovered bulge around the last pinch anchor (KnitContact).
  if (_KnitRelease > 0.0 && rest.w * _KnitAnchor.w > 0.0) {
    vec2 p = rest.xz - vec2(sign(rest.w) * (.031 + .047 * rest.y), -.013 + .05 * rest.y);
    vec2 a = _KnitAnchor.xz - vec2(sign(_KnitAnchor.w) * (.031 + .047 * _KnitAnchor.y), -.013 + .05 * _KnitAnchor.y);
    float facing = dot(p, a) * inversesqrt(max(1e-12, dot(p, p) * dot(a, a)));
    float radial = distance(rest.xyz, _KnitAnchor.xyz) / max(_KnitPull.x, 0.00001);
    height *= 1.0 - _KnitRelease * smoothstep(-.12, .55, facing) * (1.0 - smoothstep(.32, 1.06, radial));
    if (abs(height) < 1e-6) return vec3(0.0);
  }
  float support = 1.0;
  if (vHoseHasCuff()) {
    float ring = _HoseTop + vHoseHemOffset(rest.w);
    float arc = vHoseHemArc(chart.x, rest.w);
    float hem = vHoseLocalHem(ring, rest.w, chart.x, arc);
    support = smoothstep(-0.001, 0.001, hem - rest.y);
  }
  vec2 radial = rest.xz - vec2(sign(rest.w) * (.031 + .047 * rest.y), -.013 + .05 * rest.y);
  vec2 ray = radial * inversesqrt(max(1e-12, dot(radial, radial)));
  return vec3(ray.x, 0.0, ray.y) * height * support;
}
float vHoseHemRelief(float depth, float y, float gather, float arc) {
  if (depth < -.068 || depth > .078) return 0.0;
  float taut = arc * _HoseHemGrip.w;
  float shoulder = 4.0 * taut * (1.0 - arc);
  float soft = mix(.44, 1.0, smoothstep(.42, .59, y));
  float shoulderWidth = depth < -.018 ? .045 : .029;
  float skin = soft * ((.00110 + .00035 * taut) * vHoseHemBell(depth + .018, shoulderWidth)
                     - (.00155 + .00050 * taut) * vHoseHemBell(depth - .003, .027));
  float cloth = smoothstep(.001, .012, depth);
  float lip = (.00045 + .0028 * gather + .0020 * taut) * vHoseHemBell(depth - .011, .011 + .003 * gather);
  float tent = .0056 * taut * arc * vHoseHemBell(depth - .012, .033);
  float folds = .0022 * (vHoseHemBell(depth - .015 - .022 * (1.0 - arc), .006)
                       + .55 * vHoseHemBell(depth - .033 - .034 * (1.0 - arc), .008));
  return skin + cloth * (lip + tent) + shoulder * folds;
}
float vHoseSoftCuff(float y, float u, float side, float hem, float gather, float arc, float tension) {
  float depth = hem - y;
  float heel = 1.0 - smoothstep(0.0, 1.0, (hem - .085) / .12);
  float load = arc * tension;
  float shoulder = 4.0 * load * (1.0 - arc);
  float a = vHoseWave(2.0 * u + .17 * side + .76 * hem);
  float b = vHoseWave(3.0 * u - .11 * side - .61 * hem);
  float d = depth * (1.0 + .46 * heel);
  float lip = (.00046 + .00064 * gather + .0014 * load) * vHoseHemBell(d - .005, .0056);
  float first = .010 + .012 * a + .005 * b + .010 * shoulder;
  float second = .026 + .015 * b - .004 * a + .009 * shoulder;
  float fold = (.00052 + .00138 * b + .0006 * shoulder) * vHoseHemBell(d - first, .008 + .003 * a)
             + (.00112 - .00091 * a) * vHoseHemBell(d - second, .0085);
  float tip = smoothstep(0.0, 1.0, y / .026);
  return tip * (1.0 - .49 * heel) * smoothstep(0.0, 1.0, depth / .004)
       * (lip + gather * (1.0 - .78 * load) * fold);
}
float vHoseCuffProfile(float y, float hem, float gather, float arc, float u, float side) {
  float depth = hem - y;
  float rise = 0.0;
  if (_HosePressure.z > .5) {
    if (depth > 0.0 && depth < .062) rise = vHoseSoftCuff(y, u, side, hem, gather, arc, _HoseHemGrip.w);
  } else if (_FittedHose < .5) {
    rise = vHoseHemRelief(depth, y, gather, arc) + vHoseRollRelief(y, _HoseTop, hem);
  } else {
    float pulled = arc * _HoseHemGrip.w;
    float heel = 1.0 - smoothstep(.085, .205, hem);
    float compressed = depth * (1.0 + .44 * heel - .18 * pulled);
    float folds = vHoseRollRelief(hem - compressed, _HoseTop, hem);
    float lip = vHoseHemRelief(compressed, y, gather, arc);
    float spread = mix(.66, 1.0, smoothstep(.024, .100, y));
    float scale = mix(.68, .41, heel) * smoothstep(0.0, .026, y) * spread;
    rise = scale * max(0.0, lip + folds * (1.0 - .34 * pulled)) * smoothstep(0.0, .005, depth);
  }
  return rise;
}
float vHoseHemShell(vec4 rest, float ringTop, float gather) {
  if (abs(abs(rest.w) - 1.0) > .01 || ringTop < 0.0 || abs(ringTop - rest.y) > .083 + abs(_HoseHemGrip.z))
    return 0.0;
  float u = vHoseChart(rest).x;
  float arc = vHoseHemArc(u, rest.w);
  float hem = vHoseLocalHem(ringTop, rest.w, u, arc);
  return vHoseCuffProfile(rest.y, hem, gather, arc, u, rest.w);
}
vec3 vHoseHemDisplacement(vec4 rest, vec3 normalOS) {
  if (_KnitPull.w > .5 || !vHoseHasCuff()) return vec3(0.0);
  float offset = vHoseHemOffset(rest.w);
  // No cloth left on this leg once the hem reaches the ankle.
  if (_HoseTop + offset <= .001) return vec3(0.0);
  float rise = vHoseHemShell(rest, _HoseTop + offset, smoothstep(0.0, .24, -offset));
  vec3 displacement = normalOS * rise;
  if (_FittedHose > .5) {
    float overlap = clamp(.16 * rise, 0.0, .00008) * smoothstep(.738, .75, rest.y);
    displacement += (vec3(0.0, 1.0, 0.0) + normalOS * .5) * overlap;
  }
  return displacement;
}
// Position-based cloth constraints applied to the displaced hosiery vertices:
// 1) collision — the cloth may not sink inside the leg capsule (radius field of
//    the rest leg chart at the same height); allowance < 0 keeps small authored
//    skin compression grooves, allowance ~0 blocks real penetration.
vec3 vHoseCollide(vec3 p, vec4 rest, float allowance) {
  if (abs(abs(rest.w) - 1.0) > 0.01) return p;
  vec2 center = vec2(sign(rest.w) * (.031 + .047 * rest.y), -.013 + .05 * rest.y);
  vec2 r0 = rest.xz - center;
  float skinR = length(r0);
  if (skinR < 1e-4) return p;
  vec2 rp = p.xz - center;
  float pr = length(rp);
  float minR = max(0.0, skinR + allowance);
  if (pr < minR) {
    vec2 dir = pr > 1e-5 ? rp / pr : r0 / skinR;
    p.xz = center + dir * minR;
  }
  return p;
}
// 2) stretch limit — yarn tension caps the travel a lifted patch can follow.
vec3 vHoseStretchLimit(vec3 p, vec3 bind, float tension) {
  vec3 d = p - bind;
  float len = length(d);
  float maxLen = 0.145 + 0.055 * tension;
  return len > maxLen ? bind + d * (maxLen / len) : p;
}
`;
