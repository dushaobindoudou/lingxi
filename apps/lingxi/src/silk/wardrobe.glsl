// GLSL ES port of LcL-SilkAndShade @ 773b9191, Copyright (c) 2026 Li ChangLong (csdjk)
// MIT license in LICENSE.txt. LegChart, WardrobeRain, Stocking, StockingThreads,
// HosieryMotif and ToonBody.ShadeHosiery. One skinned layer in Lingxi.
uniform vec4 _RainDrops, _RainSurface, _Hose, _HoseTrim, _KnitBreak, _KnitAnchor;
#define _HoseHemOffset (min(uHoseHem.yx,vec2(_HoseTop)) - _HoseTop)
uniform vec4 _HoseHemGrip;
uniform float _HoseDesign, _HoseTop, _KnitEnabled;
uniform sampler2D _KnitDamage, _KnitPrevious, _FiberTile, _HosePattern;
#define _WardrobeRain uRaindrops
#define _HoseDye uHosieryColor
#define _ES_CharacterMainLightBrightness uBrightness
#define _ES_CharacterColorTone uColorTone
uniform float uSpecMulti3;
#define _SpecMulti3 uSpecMulti3
uniform float uLiftLayer;
uniform float _WardrobePart;
uniform float _FittedHose, _KnitRelease;
uniform vec4 _HosePressure;
uniform vec4 _KnitPull;
uniform vec3 _KnitTravel;
struct Varyings { vec4 rest; vec3 positionWS; vec4 skinAndExtension; vec4 leg; vec4 surfaceData; };
vec3 SafeNormalize(vec3 v) { return v*inversesqrt(max(1e-18,dot(v,v))); }


// One turn around the leg, then distance along the leg in bind space.
vec2 HoseChart(vec4 rest)
{
    vec2 radial = rest.xz - vec2(sign(rest.w) * (.031 + .047 * rest.y), -.013 + .05 * rest.y);
    return vec2(atan(radial.x,radial.y)*.159154943+.5, rest.y);
}

vec3 RainSeed(vec2 cell)
{
    vec3 p = fract(cell.xyx * vec3(.1031, .1030, .0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.xxy + p.yzz) * p.zyx);
}

// Small beads stay pinned to the leg while the larger drops slide past.
vec2 PinnedBeads(vec2 grid, float pixel, vec2 key)
{
    vec3 seed = RainSeed(floor(grid));
    vec2 q = fract(grid) - .5 - (seed.yz - .5) * .68;
    float radius = mix(.042, .121, seed.x * seed.x) * _RainDrops.y;
    float aa = max(.001, pixel * .52);
    float fade = (1.0 - smoothstep(.05, .24, pixel)) *
                 smoothstep(.23, .62, fract(seed.x * 13.37 + seed.y * 5.7) + _RainDrops.x);
    float d = length(q);
    float body = 1.0 - smoothstep(radius - aa, radius + aa, d);
    vec2 glint = q - radius * key;
    float shine = 1.0 - smoothstep(.12 * radius, .39 * radius + aa, length(glint));
    shine *= saturate(radius / aa);
    float crescent = smoothstep(.40 * radius, .81 * radius, d) * saturate(-q.y / radius);
    return vec2(body, shine + .55 * crescent * body) * fade;
}

// Keep absorption in the yarn separate from the light returned by free water.
struct KnitRain
{
    float moisture;
    float film;
    float shadow;
    float reflection;
};

// Reflection and caustic of a spherical cap. Both charts use a frame
// whose positive Y points uphill, regardless of how the atlas is rotated.
float CapHighlight(vec2 cap, float slip, vec3 halfTS, float detail)
{
    vec2 slope = cap * vec2(.92, .90 - .18 * slip);
    vec3 dropNormal = vec3(slope, sqrt(saturate(1.0 - dot(slope, slope))));
    vec2 skyOffset = dropNormal.xy - vec2(.28 * halfTS.x - .18, .43);
    float sky = saturate(1.0 - dot(skyOffset * skyOffset, vec2(8.0, 24.0)));
    float sparkle = exp2((saturate(dot(dropNormal, halfTS)) - 1.0) * (22.0 + 50.0 * detail));
    float focus = saturate(1.0 - 3.6 * abs(cap.y + .62 + .11 * halfTS.y - .48 * cap.x * cap.x)
                           - 1.22 * abs(cap.x + .24 * halfTS.x));
    return (.44 + .74 * detail) * sparkle + .66 * focus + .76 * sky * sky;
}

// The hosiery chart wraps once around the leg. Height is in metres.
// halfTS is the light/view float-vector in the across, along and normal frame.
KnitRain RainOnKnit(vec2 chart, float leg, vec2 footprint, vec3 halfTS)
{
    float u = fract(chart.x + (leg < 0.0 ? .371 : .817));
    float lane = u * 10.0;
    float column = floor(lane);
    float h = chart.y * 3.6 + fract(column * .618 + leg * .24);
    vec3 seed = RainSeed(vec2(column + leg * 17.0, floor(h)));
    float phase = fract((uTime * _RainDrops.z + _RainDrops.w) * (.198 + seed.z * .144) + seed.y);
    float gather = smoothstep(.01, .24, phase);
    float travel = saturate((phase - .17 - .08 * seed.x) * 1.68);
    // Surface tension briefly pins some drops to a course of yarn.
    float hold = .28 + .26 * seed.y;
    float slip = travel + seed.x * .105 * (smoothstep(hold + .09, hold + .24, travel)
                                         - smoothstep(hold - .08, hold + .09, travel));
    float slide = slip * slip * (1.42 - .42 * slip);
    float start = .88 - .09 * seed.y;
    float head = start - slide * (.62 + .12 * seed.z);
    float y = fract(h);
    float laneWidth = mix(.026, .046, smoothstep(.12, .70, chart.y));
    float centre = .50 + .43 * (seed.x - .5) + .055 * sin(15.0*y + 21.0*seed.y)
                 + .027 * sin(36.0*y + 17.0*seed.z);
    float x = (fract(lane) - centre) * laneWidth;
    float dy = (y - head) / 3.6;
    float aa = max(.0001, max(footprint.x * laneWidth * 10.0, footprint.y) * .55);
    float visible = (1.0 - smoothstep(.0035, .010, aa)) * smoothstep(.08, .29, seed.x + _RainDrops.x);
    float merged = smoothstep(.033, .063, start - head);
    float radius = (.0031 + .0020 * seed.z) * (.42 + .52 * gather + .15 * merged) * _RainDrops.y;
    vec2 p = vec2(x * (1.0 + (.15 + .54 * slip) * saturate(dy / radius)),
                      dy / (1.04 + .73 * slip));
    // A small pinned bead merges into the descending head before it accelerates.
    float d = length(p) - radius;
    vec2 pinned = vec2(x, (y - start + .057) / 3.6);
    float pinRadius = .0021 * _RainDrops.y;
    float pin = length(pinned) - pinRadius;
    float join = saturate(1.0 - abs(d - pin) / .003);
    float unionD = min(d, pin) - .00075 * join * join;
    float edge = mix(unionD, d, smoothstep(.053, .074, start - head));
    float body = (1.0 - smoothstep(-aa, aa, edge)) * gather * (1.0 - smoothstep(.78, .89, phase));
    // A spherical cap bends the highlight with the key light. Flatten the
    // slope along the length of a moving drop and filter subpixel glints.
    vec2 cap = mix(p / radius, pinned / pinRadius, smoothstep(-.001, .001, d - pin) * (1.0 - merged));
    float detail = saturate(radius / (aa * 2.4));
    float rimMask = smoothstep(-.42 * radius, -.04 * radius, edge);
    float shine = body * CapHighlight(cap, slip, halfTS, detail);

    // Water breaks up behind the moving head. The wider damp mark outlives
    // the small glints, and fades from its oldest end first.
    float age = saturate(dy * 5.0 / max(.01, _RainSurface.x));
    float breaks = sin(65.0*y + 18.0*seed.x + 2.0*sin(29.0*y + 6.0*seed.z));
    float width = mix(.00195, .00045, age) * (1.0 + .29 * breaks) * _RainDrops.y;
    float reach = max(0.0, _RainSurface.x - 1.0) * .085;
    float trail = smoothstep(0.0, .008, dy) * smoothstep(0.0, .05, start + reach - y)
                * smoothstep(0.0, .025, _RainSurface.x * .235 - dy)
                * (1.0 - smoothstep(.65, 1.0, phase + .21 * age));
    float path = trail * (1.0 - smoothstep(width*.4, width + aa, abs(x)));
    float ridge = path * smoothstep(-.52, .72, breaks) * (1.0 - age) * detail;
    float wick = trail * (1.0 - smoothstep(width, width * 3.6 + aa, abs(x)));
    vec2 mist = PinnedBeads(vec2(u * 25.0, chart.y * 66.0 + leg), aa * 150.0,
                             clamp(.55 * halfTS.xy, -.46, .46));

    // Periodic in U, so the mottling meets at the back seam. Only the
    // wettest pockets hold enough surface water for a separate reflection.
    float angle = u * 6.2831853;
    float ripple = sin(chart.y*47.0 + angle) * sin(chart.y*19.0 - angle*3.0);
    float pool = sin(angle*4.0 + chart.y*13.0 + .84*ripple) * sin(angle*2.0 - chart.y*23.0);
    float soak = smoothstep(-.72, .86, pool + .31*ripple);
    KnitRain rain;
    rain.moisture = saturate(.30 + .60 * soak + visible * .40 * wick) * _RainSurface.y;
    rain.film = saturate(smoothstep(.66, 1.0, soak) * .66 + visible * path) * _RainSurface.y;
    rain.shadow = visible * (body * (.045 + .22 * rimMask + .19 * saturate(cap.y)) + .045 * path)
                + .08 * mist.x;
    rain.reflection = (visible * (shine + .19 * ridge * (1.0 - body)) + .39 * mist.y) * _RainSurface.z;
    return rain;
}

// A clear film on skin has a tight moving highlight and a translucent centre.
// The dyed yarn's broad darkening and diffuse wick marks stay in ShadeHosiery.
vec2 SkinWater(float amount, float shadow, float reflection, float film, float nh, float light)
{
    float gloss = film * (.014 + .095 * smoothstep(.89,.995,nh));
    // The caller supplies the exposure of its own lighting rig.
    float shine = (reflection * 1.22 + gloss) * light;
    return amount * vec2(1.14 * shadow,shine);
}

vec3 WetSkin(vec3 color, vec2 water)
{
    return color * (1.0 - water.x) + vec3(.98,.995,1.0) * water.y;
}

// Arms, torso and face have separate, sometimes mirrored UV islands. Pin
// the seeds to the paint and project gravity into each island for the run.
vec2 AtlasBeads(vec2 grid, vec2 uphill, float aa, vec3 N, vec3 H,
                 float light, float mask, bool face)
{
    float slopeSq = dot(uphill,uphill);
    uphill = slopeSq > 1e-18 ? uphill * inversesqrt(max(1e-18,slopeSq)) : vec2(0.0,1.0);
    vec2 across = vec2(uphill.y,-uphill.x);
    vec3 tangent = SafeNormalize(cross(vec3(0.0,1.0,0.0),N));
    float nh = saturate(dot(N,H));
    vec3 halfTS = vec3(dot(H,tangent),dot(H,cross(N,tangent)),nh);
    vec3 seed = RainSeed(floor(grid) + vec2(13.0,53.0));
    float phase = fract((uTime * _RainDrops.z + _RainDrops.w) * (.17 + .11 * seed.y) + seed.z);
    float slide = smoothstep(.25,.86,phase) * saturate(1.0 - abs(N.y));
    float travel = face ? .20 : .54;
    vec2 q = fract(grid) - .5 - (seed.yz - .5) * .21;
    vec2 p = vec2(dot(q,across),dot(q,uphill) + (slide - .5) * travel);
    float radius = (.037 + .044 * seed.y) * _RainDrops.y * (face ? .63 : 1.0);
    vec2 cap = p / vec2(radius,radius * (1.0 + .32 * slide));
    float edge = (length(cap) - 1.0) * radius;
    float visible = smoothstep(.33,.64,seed.x + _RainDrops.x - (face ? .24 : 0.0))
                 * smoothstep(.02,.24,phase) * (1.0 - smoothstep(.81,.99,phase));
    float body = visible * (1.0 - smoothstep(-aa,aa,edge));
    float detail = saturate(radius / (aa * 2.4));
    float shine = body * CapHighlight(cap,slide,halfTS,detail);
    float shadow = body * (.025 + .29 * smoothstep(-.46 * radius,0.0,edge) + .10 * saturate(cap.y));
    float trail = min(slide * travel, .28 * _RainSurface.x);
    float film = visible * smoothstep(0.0,.04,p.y) * (1.0 - smoothstep(0.0,max(.001,trail),p.y))
              * (1.0 - smoothstep(.006,.019 + aa,abs(p.x)));
    vec2 mist = PinnedBeads(grid * 3.1, aa * 6.2, clamp(.55 * halfTS.xy,-.46,.46));
    mask *= (1.0 - smoothstep(.045,.13,aa)) * (face ? .59 : 1.0);
    return SkinWater(mask,shadow + .135 * mist.x,(shine + .49 * mist.y) * _RainSurface.z,
                     film * _RainSurface.y,nh,light);
}

vec2 RainOnAtlas(vec2 uv, vec3 positionWS, vec3 N, vec3 H, float light, float mask, bool face)
{
    vec2 water = vec2(0.0);
    vec2 grid = uv * (face ? 8.0 : 24.0);
    vec2 dx = dFdx(grid), dy = dFdy(grid);
    float heightX = dFdx(positionWS.y), heightY = dFdy(positionWS.y);
    float det = dx.x * dy.y - dx.y * dy.x;
    float aa = max(.0001, .5 * max(length(dx),length(dy)));
     if (mask > 0.0 && aa < .13 && abs(det) >= 1e-10)
    {
        vec2 uphill = vec2(dy.y * heightX - dx.y * heightY, dx.x * heightY - dy.x * heightX) * sign(det);
        water = AtlasBeads(grid,uphill,aa,N,H,light,mask,face);
    }
    return water;
}

// Same droplets and clock as the stocking. Skin reflects the film without
// the dye absorption of a wet weave. Wrap the footprint at the back seam.
vec3 RainOnLeg(vec3 color, vec4 rest, vec3 N, vec3 H, float light)
{
     if (_WardrobeRain > 0.0 && rest.y > .032)
    {
        vec2 chart = HoseChart(rest);
        vec2 dx = dFdx(chart), dy = dFdy(chart);
        dx.x -= round(dx.x);
        dy.x -= round(dy.x);
        vec3 across = SafeNormalize(cross(vec3(0.0,1.0,0.0), N));
        float nh = saturate(dot(N,H));
        KnitRain rain = RainOnKnit(chart, sign(rest.w), max(abs(dx),abs(dy)),
                                  vec3(dot(H,across),dot(H,cross(N,across)),nh));
        float wet = smoothstep(.032,.10,rest.y);
        color = WetSkin(color,SkinWater(wet,rain.shadow,rain.reflection,rain.film,nh,light));
    }
    return color;
}

bool HoseHasCuff() { return min(uHoseHem.x,uHoseHem.y) < _HoseTop || _Hose.x == 6.0 || _HosePressure.z > .5 || _HosePressure.w > .5; }

float HoseHemOffset(float side)
{
    return side < 0.0 ? _HoseHemOffset.x : _HoseHemOffset.y;
}

// The free part of the elastic stays against the leg while a rounded sector
// follows the fingers. Use the same wrapped chart distance as the picker.
float HoseHemArc(float u, float side)
{
    if (side * _HoseHemGrip.y <= 0.0) return 0.0;
    float distanceU = abs(fract(u - _HoseHemGrip.x + .5) - .5);
    return 1.0 - smoothstep(0.0,.34,distanceU);
}

// Periodic in the knit's circumference. The folds travel with the
// material instead of sliding around as the leg or camera moves.
float HoseWave(float phase) { return smoothstep(0.0,1.0,2.0*abs(fract(phase)-.5)); }

float HoseDrape(float u,float side,float top,float ring)
{
    float drape=0.0;
    if(ring>.18 && top-ring>.016)
    {
        float slack=smoothstep(.18,.28,ring)*smoothstep(.016,.132,top-ring);
        drape=slack*(.009*(HoseWave(u+.18*side+.55*ring)-.5)
                    +.004*(HoseWave(3.0*u-.25*side+ring)-.5));
    }
    return drape;
}

float HoseLocalHem(float ring, float side, float u, float arc)
{
    float slack = _HosePressure.z > .5 ? HoseDrape(u,side,_HoseTop,ring) : 0.0;
    return ring + slack + _HoseHemGrip.z * arc;
}

float HoseHemDepth(vec4 rest, float u)
{
    return HoseLocalHem(_HoseTop+HoseHemOffset(rest.w),rest.w,u,HoseHemArc(u,rest.w)) - rest.y;
}

// Keep the opening in exactly the same place in colour, ink, depth and shadow.

float HoseHemBell(float x, float width)
{
    return 1.0 - smoothstep(0.0, width, abs(x));
}

// The material below the first fold stays against the leg. Above it, extra
// courses pack progressively more densely towards the moving top edge.
float HoseFoldWidth(float travel)
{
    return .028 + .026 * smoothstep(0.0, .16, travel) + .020 * smoothstep(.12, .45, travel);
}

float HoseMaterialFoldWidth(float travel)
{
    return mix(.120, HoseFoldWidth(travel), smoothstep(0.0, .22, travel));
}

float HoseMaterialHeight(float y, float top, float hem)
{
    if (hem < 0.0 || hem == top) return y;
    if (y >= hem) return top + (y - hem);
    float travel = top - hem;
    float baseY = min(top, hem) - HoseMaterialFoldWidth(max(0.0, travel));
    if (y <= baseY) return y;
    float q = (y - baseY) / (hem - baseY);
    return travel > 0.0 ? y + travel*q*q : baseY + (top-baseY)*q;
}

float HoseWornHeight(float materialY, float top, float hem)
{
    if (hem < 0.0 || hem == top) return materialY;
    if (materialY >= top) return hem + (materialY - top);
    float travel = top - hem;
    float baseY = min(top, hem) - HoseMaterialFoldWidth(max(0.0, travel));
    if (materialY <= baseY) return materialY;
    float span = hem - baseY, d = materialY - baseY;
    if (travel <= 0.0) return baseY + d*span/(top-baseY);
    return baseY + 2.0*d / (1.0 + sqrt(1.0 + 4.0*travel*d/(span*span)));
}

float HoseFoldOverlap(float y, float top, float hem)
{
    float travel = top - hem, depth = hem - y;
    if (hem < 0.0 || travel <= .004 || depth < 0.0) return 0.0;
    float q = depth / HoseFoldWidth(travel);
    return smoothstep(.004,.065,travel) * (1.0-smoothstep(.58,1.0,q));
}

float HoseFoldInnerHeight(float materialY, float top, float hem)
{
    float travel = max(0.0, top-hem);
    return max(hem-HoseFoldWidth(travel),materialY-min(.120,.65*travel));
}

float HoseRollRelief(float y, float top, float hem)
{
    float travel = top - hem, depth = hem - y;
    if (hem < 0.0 || travel <= .006 || depth < 0.0) return 0.0;
    float q = depth / HoseFoldWidth(travel);
    if (q >= 1.0) return 0.0;
    float mass = smoothstep(.006,.155,travel) * (1.0 + .65*smoothstep(.10,.45,travel));
    return mass * (.0048*HoseHemBell(q-.25,.25)
         + .0033*HoseHemBell(q-.68,.28) - .0010*HoseHemBell(q-.47,.14));
}

// Normal displacement in bind metres. A low, broad skin shoulder meets a
// shallow elastic contact; gathered fabric stays on the covered side.
float HoseHemRelief(float depth, float y, float gather, float arc)
{
    if (depth < -.068 || depth > .078) return 0.0;
    float taut = arc * _HoseHemGrip.w;
    float shoulder = 4.0 * taut * (1.0-arc);
    float soft = mix(.44,1.0,smoothstep(.42,.59,y));
    // Spread the small skin displacement along the leg so the cuff does not
    // cut a narrow step into its silhouette. Grip adds pressure locally.
    float shoulderWidth = depth < -.018 ? .045 : .029;
    float skin = soft * ((.00110 + .00035*taut) * HoseHemBell(depth+.018,shoulderWidth)
                       - (.00155 + .00050*taut) * HoseHemBell(depth-.003,.027));
    // Keep the resting welt thin. Its gathered mass and grip lift remain
    // separate from the skin and cannot fill the contact indentation.
    float cloth = smoothstep(.001,.012,depth);
    float lip = (.00045 + .0028*gather + .0020*taut) * HoseHemBell(depth-.011,.011 + .003*gather);
    float tent = .0056 * taut * arc * HoseHemBell(depth-.012,.033);
    float folds = .0022 * (HoseHemBell(depth-.015-.022*(1.0-arc),.006)
                         + .55*HoseHemBell(depth-.033-.034*(1.0-arc),.008));
    return skin + cloth*(lip + tent) + shoulder*folds;
}

// Match YaeStockings.Profile. One fine lip and two tapered
// folds share the slack. The pinch stretches out the cloth and sends
// the creases diagonally towards its shoulders.
float HoseSoftCuff(float y,float u,float side,float hem,float gather,float arc,float tension)
{
    float depth=hem-y;
    float heel=1.0-smoothstep(0.0,1.0,(hem-.085)/.12);
    float load=arc*tension;
    float shoulder=4.0*load*(1.0-arc);
    float a=HoseWave(2.0*u+.17*side+.76*hem);
    float b=HoseWave(3.0*u-.11*side-.61*hem);
    float d=depth*(1.0+.46*heel);
    float lip=(.00046+.00064*gather+.0014*load)*HoseHemBell(d-.005,.0056);
    float first=.010+.012*a+.005*b+.010*shoulder;
    float second=.026+.015*b-.004*a+.009*shoulder;
    float fold=(.00052+.00138*b+.0006*shoulder)*HoseHemBell(d-first,.008+.003*a)
              +(.00112-.00091*a)*HoseHemBell(d-second,.0085);
    float tip=smoothstep(0.0,1.0,y/.026);
    return tip*(1.0-.49*heel)*smoothstep(0.0,1.0,depth/.004)
        *(lip+gather*(1.0-.78*load)*fold);
}

float HoseCuffProfile(float y, float hem, float gather, float arc, float u, float side)
{
    float depth=hem-y;
    float rise=0.0;
    if (_HosePressure.z > .5)
    {
        if (depth>0.0 && depth<.062) rise=HoseSoftCuff(y,u,side,hem,gather,arc,_HoseHemGrip.w);
    }
    else if (_FittedHose < .5)
    {
        rise=HoseHemRelief(depth,y,gather,arc)+HoseRollRelief(y,_HoseTop,hem);
    }
    else
    {
        // The roll narrows on the instep. Tension smooths the gripped side
        // while the slack yarn buckles at the two shoulders of the pinch.
        float pulled=arc*_HoseHemGrip.w;
        float heel=1.0-smoothstep(.085,.205,hem);
        float compressed=depth*(1.0+.44*heel-.18*pulled);
        float folds=HoseRollRelief(hem-compressed,_HoseTop,hem);
        float lip=HoseHemRelief(compressed,y,gather,arc);
        float spread=mix(.66,1.0,smoothstep(.024,.100,y));
        float scale=mix(.68,.41,heel)*smoothstep(0.0,.026,y)*spread;
        rise=scale*max(0.0,lip+folds*(1.0-.34*pulled))*smoothstep(0.0,.005,depth);
    }
    return rise;
}

float HoseHemShell(vec4 rest, float ringTop, float gather)
{
    // Most of the character is outside this narrow strip, including a removed stocking.
    if (abs(abs(rest.w)-1.0) > .01 || ringTop < 0.0 || abs(ringTop-rest.y) > .083+abs(_HoseHemGrip.z))
        return 0.0;
    float u = HoseChart(rest).x;
    float arc = HoseHemArc(u,rest.w);
    float hem = HoseLocalHem(ringTop,rest.w,u,arc);
    return HoseCuffProfile(rest.y,hem,gather,arc,u,rest.w);
}

float KnitHemSupport(vec4 rest, float u)
{
    if (!HoseHasCuff()) return 1.0;
    return smoothstep(-.001,.001,HoseHemDepth(rest,u));
}

float KnitDistance(vec4 rest)
{
    return distance(rest.xyz, _KnitAnchor.xyz) / max(_KnitPull.x, 0.001)
        + step(rest.w * _KnitAnchor.w, 0.0) * 2.0;
}

// Ownership follows the solved cloth separation in the original surface chart.
// Both the fitted body and the displaced patch sample the same material point.
vec4 KnitSampleDamage(vec4 rest, vec2 chart, vec2 dx, vec2 dy)
{
    float u = chart.x;
    vec2 uv = vec2(u, (chart.y + step(0.0, rest.w)) * .5);
    dx.y *= .5;
    dy.y *= .5;
    vec4 damage = textureGrad(_KnitDamage, uv, dx, dy);
    // The first split starts at the pinch. Dropped stitches run farther up and
    // down the leg, with neighbouring courses failing at slightly different times.

    if (_KnitBreak.x < 0.49)
    {
        vec4 previous = textureGrad(_KnitPrevious, uv, dx, dy) * _KnitBreak.z;
        float anchorY = _KnitAnchor.y;
        if (HoseHasCuff())
        {
            float anchorTop = _KnitAnchor.y + HoseHemDepth(_KnitAnchor,HoseChart(_KnitAnchor).x);
            anchorY = HoseMaterialHeight(anchorY,_HoseTop,anchorTop);
        }
        float dyMetres = chart.y - anchorY;
        float along = abs(dyMetres) / max(.001, _KnitBreak.y);
        float across = length(rest.xz - _KnitAnchor.xz);
        float course = floor(chart.y * 360.0);
        float stagger = fract(course * 0.618034 + floor(u * 170.0) * 0.137);
        float arrival = .015 + .135 * min(1.0, along) + .055 * saturate(across * 27.0)
                      + .041 * stagger + .20 * saturate((along - 1.0) * .38);
        float relief = mix(previous.a, damage.a, smoothstep(.03+.13*saturate(along),.20+.13*saturate(along),_KnitBreak.x));
        damage = mix(previous, damage, smoothstep(arrival, arrival + .032, _KnitBreak.x));
        damage.a = relief;
    }
    return damage;
}

// foldLayers: fraction of visible cloth exposing the backing, and fraction
// containing two intact turns. Both are conditional on cloth being present.
vec4 KnitDamage(vec4 rest, vec2 material, vec2 dx, vec2 dy, float hem, float overlap,
                 out vec2 foldLayers)
{
    vec4 damage = KnitSampleDamage(rest,material,dx,dy);
    foldLayers = vec2(0.0,overlap);
    float innerY = HoseFoldInnerHeight(material.y,_HoseTop,hem);
    // Evaluate gradients before the per-pixel branch: the folded material can
    // flatten at the bottom of the roll, unlike the outer material coordinate.
    vec2 innerDx = vec2(dx.x,dFdx(innerY)), innerDy = vec2(dy.x,dFdy(innerY));

    if (overlap > 0.0)
    {
        float outerHole = damage.r;
        vec4 backing = KnitSampleDamage(rest,vec2(material.x,innerY),innerDx,innerDy);
        float intactBacking = overlap * (1.0-backing.r);
        damage.r *= 1.0-intactBacking;
        float visibleCloth = max(.001,1.0-damage.r);
        foldLayers.x = outerHole * intactBacking / visibleCloth;
        // On a closed shell the inner turn is behind the outer one. Let its
        // cut show through an outer opening without printing a second tear
        // across an intact cuff.
        float backingMass = _FittedHose > .5 ? overlap : intactBacking;
        foldLayers.y = (1.0-outerHole) * backingMass / visibleCloth;
        // Retain the upper cut edge over the lower turn. Its loose runs are
        // tucked inside, while a hole in the backing contributes its own lip.
        damage.gb *= vec2(1.0-.55*overlap,1.0-overlap);
        damage.gb += outerHole * overlap * backing.gb;
    }
    return damage * KnitHemSupport(rest,material.x);
}

// Surface detail is measured in projected stitch periods, not camera distance.
// Both rigs wrap their cloth chart at U=0. Pass seam-corrected derivatives.
const vec2 HoseRepeat = vec2(6.0,15.0);
const vec2 HoseNetRepeat = vec2(24.0,64.0);
const vec2 HosePatternRepeat = vec2(6.0,14.0);

float HoseThreadDepth(float denier)
{
    return denier*(.81+.85*denier);
}

vec4 HoseFiberTile(vec2 uv, vec2 dx, vec2 dy)
{
    return textureGrad(_FiberTile,uv*HoseRepeat,dx*HoseRepeat,dy*HoseRepeat);
}

struct HoseWeave
{
    float stitch, filament, detail, fine, grain;
    vec2 slope;
};

HoseWeave HoseThreads(vec4 fiber, vec2 chart, vec2 dx, vec2 dy, float inner)
{
    vec2 size = max(abs(dx),abs(dy))*HoseRepeat*vec2(38.0,46.0);
    float pitch = max(size.x,size.y);
    float visible = 1.0-smoothstep(.22,.53,pitch);
    HoseWeave w;
    w.stitch = visible*((fiber.r-.42)*.74+(fiber.g-.5)*.27+(fiber.a-.5)*.52);
    w.grain = (fiber.b-.5)*mix(.22,1.0,visible);
    w.detail = 1.0-smoothstep(.105,.265,pitch);
    w.filament = w.fine = 0.0;
     if (w.detail > 0.0)
    {
        const vec2 scale = vec2(12.0,27.0);
        vec4 fine = textureGrad(_FiberTile,chart*scale,dx*scale,dy*scale);
        float weight = w.detail*(1.0-inner);
        w.fine = fine.r-.42;
        w.filament = weight*(fine.g-.5);
        w.stitch += weight*(.40*w.fine + .28*(fiber.r-.42)) + .18*w.filament;
    }
    // The G channel follows the two sides of each loop. Preserve the wider
    // dye variation while fading out the relief of unresolved fibres.
    w.slope = vec2(.098*(fiber.g-.5)*visible+.038*w.filament,.046*w.stitch);
    return w;
}

// MeshKnit stores coverage in R, signed yarn normals in GB and crossing
// occlusion in A. Do not divide by coverage: subpixel fibres should flatten.
vec2 HoseNetSlope(vec4 net, float weight)
{
    return (net.gb*(255.0/127.0)-(128.0/127.0))*(.94*weight);
}

// Derive the yarn axes from the deformed chart, including mirrored legs,
// rather than the character's unrelated skin UV tangent. Length cancels
// out, so the two renderers may supply positions in cm or in metres.
vec3 HoseThreadNormal(vec3 n, vec3 px, vec3 py, vec2 dx, vec2 dy, vec2 slope)
{
    vec3 x = cross(py,n), y = cross(n,px);
    vec3 u = x*dx.x + y*dy.x;
    vec3 v = x*dx.y + y*dy.y;
    vec2 inv = inversesqrt(max(vec2(dot(u,u),dot(v,v)),1e-30));
    vec3 tilt = u*(slope.x*inv.x) + v*(slope.y*inv.y);
    float z = sqrt(max(.12,1.0-dot(slope,slope)));
    return SafeNormalize(n*z + sign(dot(px,x))*tilt);
}

// Narrow sheen across a course, broader along the leg.
float HoseNap(vec3 n, vec3 row, vec3 h, float roughness)
{
    float across = dot(row,h);
    float nh = saturate(dot(n,h));
    float along2 = saturate(1.0-nh*nh-across*across);
    return exp2(-across*across*mix(21.0,5.0,roughness)-along2*mix(3.8,1.6,roughness))*nh;
}

// Keep the dark contact under a crossing distinct from the moving highlight.
vec3 HoseNetYarn(vec3 n, vec3 v, vec3 l, vec3 h, float occlusion, vec3 dye, float gloss)
{
    float wrap = saturate(.50+.50*dot(n,l));
    float nh = saturate(dot(n,h));
    float silk = .065*wrap*wrap + .32*pow(nh,24.0);
    // A broad, cool reflection on the crown keeps the unlit set of
    // diagonals rounded when the key runs parallel to them.
    float crown = pow(saturate(dot(n,v)),6.0);
    vec3 reflection = vec3(.90,.88,1.0)*silk + vec3(.041,.068,.106)*crown;
    return occlusion*(dye*(.38+.66*wrap) + reflection*gloss);
}

// The original star atlas is tied to the costume UVs. Reconstruct the
// same four-point stitch on garments using the continuous fabric chart.
float HoseStarMotif(vec2 chart, vec2 footprint)
{
    vec2 cell = abs(fract(chart * vec2(8.0,19.0)) - .5);
    float star = min(cell.x,cell.y)*4.0 + max(cell.x,cell.y);
    return (1.0-smoothstep(.25,.32,star))*(1.0-smoothstep(.10,.42,footprint.y*19.0));
}

float HoseLaceMotif(float pattern, vec2 material, float aa)
{
    float depth = _HoseTop-material.y;
    float scallop = .004*cos(material.x*75.3982);
    pattern *= 1.0-smoothstep(.050+scallop,.056+scallop,depth);
    pattern = max(pattern,1.0-smoothstep(.0006,.0016+aa,abs(depth-.055-scallop)));
    pattern = max(pattern,1.0-smoothstep(.006-aa,.006+aa,depth));
    return max(pattern,1.0-smoothstep(.0015-aa,.0015+aa,abs(depth-.063)));
}

// Every variant uses the material chart, so its cuff and pattern
// travel and gather with the same yarn as the existing lace stocking.
float HoseThighMotif(float pattern, vec2 material, vec2 footprint)
{
    float aa = max(footprint.y, .00035);
    if (_HoseDesign < .5) return HoseLaceMotif(pattern, material, aa);
    float depth = _HoseTop - material.y;
    float cuff = 1.0 - smoothstep(.024-aa, .024+aa, depth);
    float piping = 1.0 - smoothstep(.0008, .0016+aa, abs(depth-.032));
    if (_HoseDesign < 1.5) return max(cuff, .72*piping);

    if (_HoseDesign < 2.5)
    {
        // Fine ribs stay quiet at distance; the two woven cuff lines
        // carry the contrast against the pearl-white ground.
        float ribAA = max(footprint.x*40.0, .005);
        float ribDistance = abs(fract(material.x*40.0+.5)-.5);
        float rib = 1.0-smoothstep(.16-ribAA, .16+ribAA, ribDistance);
        rib = mix(rib, .32, smoothstep(.15, .6, ribAA));
        float stripes = max(
            1.0-smoothstep(.002-aa, .002+aa, abs(depth-.010)),
            1.0-smoothstep(.002-aa, .002+aa, abs(depth-.026)));
        float welt = .12*(1.0-smoothstep(.035-aa, .035+aa, depth));
        return max(.09*rib, max(stripes, welt));
    }
    if (_HoseDesign < 3.5) return max(cuff, .62*piping);
    if (_HoseDesign < 4.5) return max(cuff, max(.60*piping, .66*pattern));

    vec2 cell = material*vec2(14.0, 34.0);
    cell.x += .5*mod(floor(cell.y), 2.0);
    vec2 delta = fract(cell)-.5;
    float dotAA = max(max(footprint.x*14.0, footprint.y*34.0), .006);
    float dots = 1.0-smoothstep(.105-dotAA, .105+dotAA, length(delta));
    dots *= 1.0-smoothstep(.22, .65, dotAA);
    return max(cuff, max(.64*piping, .85*dots));
}

float KnitContact(vec4 rest, float radial)
{
    if (_KnitRelease <= 0.0 || radial >= 1.06)
        return 1.0;
    vec2 p = rest.xz - vec2(sign(rest.w)*(.031+.047*rest.y),-.013+.05*rest.y);
    vec2 a = _KnitAnchor.xz - vec2(sign(_KnitAnchor.w)*(.031+.047*_KnitAnchor.y),-.013+.05*_KnitAnchor.y);
    float facing = dot(p,a)*inversesqrt(max(1e-12,dot(p,p)*dot(a,a)));
    return 1.0-_KnitRelease*smoothstep(-.12,.55,facing)*(1.0-smoothstep(.32,1.06,radial));
}

float PressureHeight(float field)
{
    float groove = 1.0-smoothstep(0.0,.21,abs(field-.38));
    float dome = saturate((field-.36)/.64);
    return _HosePressure.x*dome-.00085*_HosePressure.y*groove;
}

float ReliefAt(vec4 rest, vec2 chart)
{
    const float texel = 1.0 / 1024.0;
    return PressureHeight(KnitSampleDamage(rest, chart,
        vec2(2.0*texel, 0.0), vec2(0.0, 2.0*texel)).a);
}

// Skin and yarn share the same incident light. Optical depth controls
// how much of this skin reaches the camera through the stocking.
void ShadeHosiery(Varyings surface, vec3 N, vec3 V, vec3 L, float knit,
                  inout vec4 albedo, out vec3 diffuseOut, out vec3 specOut, out float alpha)
{
    vec4 rest = surface.rest;
    // A leg whose hem has reached the ankle has no cloth left: render the
    // procedural skin without any cuff contact relief or knit relief.
    float sideHem = rest.w < 0.0 ? uHoseHem.y : uHoseHem.x;
    // The lifted shell draws its own yarn over this pixel. Its tent weight is
    // written to the KnitTransfer target, and the fitted body reads it back as
    // continuous lift so its own courses fade out over bare skin (ToonBody
    // KnitTransfer / contactLift); without a target fall back to the vertex mask.
    bool removedLeg = sideHem <= .001 || (uLiftLayer < .5 && uKnitTransferActive < .5 && vLiftMask > .72);
    vec2 skinChart = HoseChart(rest);
    vec2 chart = skinChart;
    // Bend the knit over the instep. The angular leg projection
    // alone collapses the courses on the flat top of the toes.
    float foot = (_WardrobePart == 1.0 || _WardrobePart == 4.0) ? 1.0-smoothstep(.055,.122,rest.y) : 0.0;
    float toe = foot*smoothstep(.042,.086,rest.z);
    float instep = foot*smoothstep(.0,.047,rest.z);
    float footStretch = 0.0, sole = 0.0;
    if (_FittedHose > .5)
    {
        // The closed knit already turns around the heel. Its
        // negative radial Z is the sole, even when the foot points.
        sole = 1.0-smoothstep(-.016,.009,rest.z+.013-.05*rest.y);
        float arch = 1.0-smoothstep(.055,.145,rest.y);
        float tips = 1.0-smoothstep(.014,.052,rest.y);
        footStretch = arch*(.49+.33*sole)+.18*tips;
        foot=toe=instep=0.0;
    }
    vec2 weaveOffset = vec2(instep*(.5+3.8*(rest.x-sign(rest.w)*.035)-chart.x),
                                -instep*max(0.0,rest.z-.016));
    skinChart += weaveOffset;
    vec2 skinDx = dFdx(skinChart), skinDy = dFdy(skinChart);
    skinDx.x -= round(skinDx.x);
    skinDy.x -= round(skinDy.x);
    float hemHeight = _HoseTop, hem = 0.0, hemAA = 0.0, gripArc = 0.0, gather = 0.0, overlap = 0.0;
    if (!removedLeg && HoseHasCuff())
    {
        gripArc = HoseHemArc(chart.x,rest.w);
        hemHeight = HoseLocalHem(hemHeight+HoseHemOffset(rest.w),rest.w,chart.x,gripArc);
        hem = hemHeight - rest.y;
        hemAA = max(fwidth(hem),.00035);
        gather = smoothstep(0.0,.24,-HoseHemOffset(rest.w));
        overlap = HoseFoldOverlap(rest.y,_HoseTop,hemHeight);
        chart.y = HoseMaterialHeight(rest.y,_HoseTop,hemHeight);
    }
    vec2 dxUV = dFdx(chart), dyUV = dFdy(chart);
    dxUV.x -= round(dxUV.x);
    dyUV.x -= round(dyUV.x);
    vec2 innerChart = vec2(chart.x,HoseFoldInnerHeight(chart.y,_HoseTop,hemHeight));
    vec2 innerDx = vec2(dxUV.x,dFdx(innerChart.y)), innerDy = vec2(dyUV.x,dFdy(innerChart.y));
    vec2 foldLayers = vec2(0.0,overlap);
    vec4 damage = vec4(0.0);
    if (_KnitEnabled > .5 && !removedLeg)
        damage = KnitDamage(rest,chart,dxUV,dyUV,hemHeight,overlap,foldLayers);
    // Damage and contact use the original picking coordinates.
    vec4 skinFiber = HoseFiberTile(skinChart,skinDx,skinDy);
    vec4 fiber = skinFiber;

    if (!removedLeg && HoseHasCuff() && hem >= -hemAA && abs(chart.y-rest.y) > .00001)
        fiber = HoseFiberTile(chart,dxUV,dyUV);

    if (foldLayers.x > .001)
        fiber = mix(fiber,HoseFiberTile(innerChart,innerDx,innerDy),foldLayers.x);
    vec2 weaveDx = instep > 0.0 ? skinDx : dxUV;
    vec2 weaveDy = instep > 0.0 ? skinDy : dyUV;
    HoseWeave weave = HoseThreads(fiber,chart+weaveOffset,weaveDx,weaveDy,foldLayers.x);
    float stitch = weave.stitch;
    float pores = 0.0, missing = damage.r;
     if (weave.detail > 0.0)
    {
        // Keep the tear's silhouette independent from skin relief.
        float rimWeight = weave.detail*(1.0-foldLayers.x)*saturate(2.0*damage.g)*saturate(1.0-damage.b);
        missing = mix(missing, smoothstep(.17,.83,missing-.10*weave.fine), rimWeight);
        const vec2 grainScale = vec2(2.0,5.0);
        pores = weave.detail * (textureGrad(_FiberTile,
            skinChart*grainScale, skinDx*grainScale, skinDy*grainScale).a-.5);
    }
    bool lifted = uLiftLayer > .5 || _KnitPull.w > .5;
    float radial = KnitDistance(rest);
    float contactWeight = (1.0-surface.leg.z)*KnitContact(rest,radial);
    float reliefLight = 0.0;
    vec2 castOffset = vec2(0.0);
    // Project pressure on the original skinned surface. Differentiating
    // the bulge itself makes every displaced triangle a different basis.
    if (_KnitEnabled > .5 && !lifted)
    {
        vec3 dx = dFdx(surface.skinAndExtension.xyz), dy = dFdy(surface.skinAndExtension.xyz);
        vec3 u = cross(dy,N), v = cross(N,dx);
        float det = dot(dx,u);
        float invDet = sign(det)/max(abs(det),1e-12);
        float support = contactWeight*(1.0-overlap);
        vec2 dSupport = vec2(dFdx(support), dFdy(support));
        float height = PressureHeight(damage.a);
        vec2 dh = vec2(dFdx(height*support), dFdy(height*support));
        // The chart wraps horizontally. One vertical unit is a metre,
        // while one horizontal unit spans the whole circumference.
        const vec2 stepUV = vec2(5.0,2.0)/1024.0;
        vec2 pixel = max(abs(dxUV),abs(dyUV))/stepUV;
        float closeUp = 1.0-smoothstep(.65,1.2,max(pixel.x,pixel.y));
        // Keep the original footprint for distant pixels and the welt cut-off.
        if (HoseHasCuff()) closeUp *= smoothstep(.001,.003,hem);

        if (damage.a > .10 && closeUp > 0.0)
        {
            vec2 du = vec2(stepUV.x,0.0), dv = vec2(0.0,stepUV.y);
            vec2 slopeUV = vec2(ReliefAt(rest,chart+du) - ReliefAt(rest,chart-du),
                                    ReliefAt(rest,chart+dv) - ReliefAt(rest,chart-dv)) / (2.0*stepUV);
            vec2 filtered = support * vec2(dot(slopeUV,dxUV),dot(slopeUV,dyUV)) + height*dSupport;
            dh = mix(dh,filtered,closeUp);
        }
        vec3 gradient = (u*dh.x+v*dh.y)*invDet;
        // Project the light into the leg chart. Sample towards the
        // yarn casting the shadow, keeping the opposite lip lit.
        vec2 chartLight = (dxUV*dot(u,L)+dyUV*dot(v,L))*invDet;
        castOffset = clamp(chartLight*.0016,-.012,.012);
        vec3 slope = gradient*inversesqrt(1.0+1.15*dot(gradient,gradient));
        reliefLight = clamp(-dot(slope,L),-.55,.55);
        N = normalize(N-slope*mix(.36,1.03,damage.r));
    }
    float skinContact = 0.0, weltFace = 0.0, weltUnderside = 0.0;
    float foldDensity = .92;
    if (!removedLeg && HoseHasCuff())
    {
        float relief = HoseCuffProfile(rest.y,hemHeight,gather,gripArc,chart.x,rest.w);
        // Shade the displaced profile once through its surface normal.
        // Extra shoulder highlights or dark bands would harden soft skin.
        vec3 dx = dFdx(surface.positionWS), dy = dFdy(surface.positionWS);
        vec3 u = cross(dy,N), v = cross(N,dx);
        float invDet = sign(dot(dx,u))/max(abs(dot(dx,u)),1e-12);
        vec3 slope = (u*dFdx(relief) + v*dFdy(relief))*invDet;
        slope *= inversesqrt(1.0+dot(slope,slope));
        float normalResponse = mix(.74,.93,smoothstep(-.001,.012,hem));
        N = normalize(N - normalResponse*slope);

        // Only the fine contact receives extra occlusion. Keep the
        // broad skin shoulder in the character's ordinary lighting.
        float taut = gripArc*_HoseHemGrip.w;
        float lightDepth = clamp((dFdx(hem)*dot(u,L) + dFdy(hem)*dot(v,L))*invDet,-1.0,1.0);
        float castReach = max(0.0,lightDepth)*(.0014+.0008*gather+.0008*taut);
        skinContact = HoseHemBell(hem+.0005,.0017+.5*hemAA) * (.28+.08*gather+.10*taut);
        skinContact += .20*max(0.0,lightDepth)*HoseHemBell(hem+.0007+.5*castReach,.0012+castReach+.5*hemAA);
        if (_HosePressure.z > .5)
        {
            // Keep the underlying layer visible between creases.
            // Stretched courses lose density beneath the fingers.
            float ridge = saturate(relief*535.0);
            weltFace = .48*HoseHemBell(hem-.005,.005+hemAA);
            foldDensity = (.075+.43*ridge+.24*weltFace)*(1.0-.64*taut);
        }
        else
        {
            weltFace = HoseHemBell(hem-.011,.009+hemAA);
            weltUnderside = HoseHemBell(hem-.023,.007+hemAA);
        }
    }
    float nv = saturate(abs(dot(N,V)));
    float nl = dot(N,L);
    float key = smoothstep(-.66, 1.14, nl);
    float day = saturate(_ES_CharacterColorTone);
    vec3 shade = mix(vec3(.38,.37,.62),vec3(.62,.40,.47),day);
    // Sky fill keeps the skin volume readable with a back-facing night key.
    float sky = saturate(dot(N,vec3(.42,.36,-.83))*.5+.5);
    float backLight = day*(1.0-smoothstep(-.7,.05,dot(V,L)));
    float fill = (1.0-day+.54*backLight)*sky*sky;
    vec3 irradiance = (mix(shade,vec3(1.0),key)+fill*vec3(.48,.42,.34))*_ES_CharacterMainLightBrightness;
    float front = surface.leg.x, inner = surface.leg.y;
    float knee = 1.0-smoothstep(.0,.083,abs(rest.y-.482+.009*inner));
    float shin = (1.0-smoothstep(.015,.052,abs(rest.x-sign(rest.w)*(.028+.045*rest.y))))*front;
    float calf = 1.0-smoothstep(.0,.143,abs(rest.y-.343));
    float ankle = 1.0-smoothstep(.0,.078,abs(rest.y-.144));
    float thigh = smoothstep(.51,.68,rest.y);
    float hemShade = smoothstep(.68,.826,rest.y-.17*rest.z);
    float occlusion = (1.0-.39*hemShade)*(1.0-inner*(.08+.14*thigh));
    float blush = saturate(knee*(.05+.47*front*front)+.17*ankle+.14*inner*thigh);
    vec3 skin = mix(vec3(.88,.634,.544),vec3(.98,.452,.381),blush);
    skin *= 1.0 + .055*(skinFiber.b-.5)+.024*(skinFiber.a-.5)+.050*pores;
    float terminator = 4.0*key*(1.0-key);
    vec3 skinLight = irradiance + vec3(.085,.033,.025)*terminator*_ES_CharacterMainLightBrightness;
    float volume = smoothstep(.04,.98,nv*.55+mix(2.0*sky-1.0,nl,day-backLight)*.45-.015);
    vec3 flesh = skin*skinLight*occlusion*mix(vec3(.48,.42,.56),vec3(1.0),volume);
    // A little warm fill beneath stretched yarn keeps the shadow
    // on the sole in the same colour family as the exposed skin.
    flesh += skin * vec3(.105,.095,.085)*footStretch*(1.0-volume)*occlusion*_ES_CharacterMainLightBrightness;
    flesh *= 1.0+.062*calf*shin-.055*ankle-.034*inner;
    vec3 H = SafeNormalize(V+L);
    float nh = saturate(dot(N,H));
    vec3 skinGlint = vec3(.095,.060,.044)*pow(nh,9.0)*key*(.6+.4*knee);
    flesh += skinGlint*(1.0+.18*pores)*occlusion*_ES_CharacterMainLightBrightness;
    flesh *= 1.0 - vec3(.14,.15,.16)*skinContact;

    float lift = uLiftLayer > .5
        ? smoothstep(.18, .78, vLiftMask)
        : (uKnitTransferActive > .5 ? saturate(surface.leg.w) : 0.0);

    // Ownership is not stretch. Undeformed courses must retain their
    // density even after the moving surface takes over their drawing.
    float strain = lifted ? saturate(vPullStrain*(0.55+.10*_KnitPull.z)) : vPullStrain;
    // Keep some yarn visible at the shoulders of a deep pull.
    float crease = lifted ? surface.leg.w : 0.0;
    float yarnMass = (1.0-strain*(.68+.14*strain))*(1.0+.34*crease);
    yarnMass *= 1.0 + strain * (.18*(fiber.b-.5)+.16*(fiber.g-.5));
    // Change the amount of yarn, including net strands. Keep
    // pattern coverage, dye and the extra layers of a roll intact.
    yarnMass *= 1.0-.36*footStretch;
    float motif = 0.0;
    vec4 patternSample = vec4(0.0);
    float covered = removedLeg ? 0.0 : 1.0, foldLight = 0.0;
    if (!removedLeg && HoseHasCuff())
    {
        float aa = hemAA;
        covered = smoothstep(-aa,aa,hem);
        if (_HosePressure.z < .5)
        {
            float load = gripArc * _HoseHemGrip.w;
            float ridge = HoseHemBell(hem-.011,.010+aa);
            float valley = HoseHemBell(hem-.024,.009+aa);
            foldLight = (.035+.14*gather+.07*load)*ridge - (.025+.16*gather+.10*load)*valley;
            float rollTravel = max(0.0,_HoseTop-hemHeight);
            float rollQ = hem/HoseFoldWidth(rollTravel);
            foldLight -= .07*smoothstep(.006,.155,rollTravel)*HoseHemBell(rollQ-.47,.13);
        }
    }
    if (_Hose.x >= 3.0)
    {
        vec2 scale = _Hose.x == 5.0 ? HoseNetRepeat : HosePatternRepeat;
        vec2 patternUV = (chart + weaveOffset) * scale;
        float aa = hemAA;
        vec2 patternDx = weaveDx*scale;
        vec2 patternDy = weaveDy*scale;
        patternSample = textureGrad(_HosePattern,patternUV,patternDx,patternDy);
        motif = patternSample.r;
        if (_Hose.x == 6.0)
        {
            aa = max(abs(dxUV.y)+abs(dyUV.y),.00035);
            motif = HoseThighMotif(motif,chart,abs(dxUV)+abs(dyUV));

            if (foldLayers.x > .001)
            {
                float innerMotif = textureGrad(_HosePattern,innerChart*scale,innerDx*scale,innerDy*scale).r;
                innerMotif = HoseThighMotif(innerMotif,innerChart,abs(innerDx)+abs(innerDy));
                motif = mix(motif,innerMotif,foldLayers.x);
            }
        }
    }
    vec3 dye = _HoseDye.rgb;
    if (_Hose.x == 2.0) dye = mix(dye,_HoseTrim.rgb,smoothstep(.12,.76,rest.y));
    if (_Hose.x == 6.0 && _HoseDesign == 3.0)
        dye = mix(dye,_HoseTrim.rgb,.78*smoothstep(.14,.64,mix(chart.y,innerChart.y,foldLayers.x)));
    if (_Hose.x < .5)
    {
        // Closed stockings wear the authored four-point star lattice
        // (ToonBody.shader HoseStarMotif). The Unity body atlas used to paint
        // it into albedo.r; the exported GLB atlas carries no such channel,
        // so the motif always comes from the shader.
        motif = HoseStarMotif(chart,abs(dxUV)+abs(dyUV));
    }
    bool net = _Hose.x == 5.0;
    // The circular courses close into a line at the toe seam.
    // Finish the pattern on sheer yarn before its UVs converge.
    float patternWeight = _FittedHose > .5 ? smoothstep(.004,.012,rest.y) : 1.0;
    float decoration = net ? 0.0 : motif*patternWeight;
    dye = mix(dye,_HoseTrim.rgb,decoration);

    // A curved layer presents more overlapping filaments near the silhouette.
    // A raised fold is seen through both sides of the weave.
    // Limit edge darkening as the turned layer becomes tangent.
    float pathFloor = lifted ? .085 + .125*lift : .085;
    pathFloor += .10*footStretch;
    float path = inversesqrt(pathFloor + (1.0-pathFloor)*nv*nv);
    float denier = _Hose.y;
    float depth = HoseThreadDepth(denier);
    if (_Hose.x < .5) depth *= 1.46;
    depth *= 1.0+.15*ankle+.09*foot+.17*toe-.105*knee*front-.055*thigh+.04*knit+(.25+.45*strain)*stitch+.10*weave.grain;
    depth = mix(depth,_Hose.x < .5 ? 1.45 : 2.65,decoration);
    float rim = damage.g*(1.0-damage.r);
    // A wider footprint estimates the neighbouring intact yarn that
    // shades exposed skin and the local loss of tension outside a run.
    float openAround = 0.0;
    float lipShadow = 0.0;

    if (_KnitEnabled > .5 && !lifted && (damage.r+damage.g+damage.a) > .001)
    {
        vec2 uv = vec2(chart.x,(chart.y+step(0.0,rest.w))*.5);
        openAround = (1.0-overlap)*textureLod(_KnitDamage,uv,3.7).r;
        vec2 shadowUV = uv + castOffset*vec2(1.0,.5);
        lipShadow = damage.r*(1.0-textureLod(_KnitDamage,shadowUV,2.55).r);
    }
    // Surviving turns set thickness; an exposed backing keeps single-layer transmission.
    depth *= (1.0+foldDensity*foldLayers.y)*(1.0+.42*rim+.10*damage.b+.10*(1.0-overlap)*(1.0-smoothstep(.01,.13,abs(damage.a-.36))));
    // Unravelling redistributes the yarn into thin and dense courses.
    depth *= 1.0-saturate(.39*damage.a*(1.0-overlap)+.32*openAround)*(1.0-damage.r);
    if (_Hose.x == 4.0) depth *= .86;
    float opacity = (1.0-exp2(-depth*path*yarnMass))*covered;
    if (net) opacity = mix(.62*opacity, motif*covered*(1.0-exp2(-7.5*path*yarnMass)), patternWeight);
    float pale = smoothstep(.52,.78,min(dye.r,dye.g));
    vec3 yarn = dye*irradiance*occlusion*mix(.44,.87,volume);
    yarn += pale*vec3(.11,.15,.21)*(.4+.6*nv)*irradiance;
    yarn *= (1.0 + foldLight) * (1.0-.12*weltUnderside*(1.0-.55*key));
    // Dyed filaments tint the transmitted light as well as reflecting it.
    vec3 tint = mix(vec3(.63,.78,.87),vec3(1.0),saturate(dye.r*1.6));
    if (_Hose.x < .5) tint = vec3(.73,.67,.92);
    tint = mix(tint,vec3(.73,.55,.99),saturate((dye.b-dye.r)*4.0));
    float rough = _Hose.w;
    float sheen = _Hose.z;
    // Fibres run along the leg. Broaden the float-vector response along
    // the wale, keeping a narrower sweep around the circumference.
    vec2 slope = net ? HoseNetSlope(patternSample,patternWeight) : weave.slope;
    vec3 threadN = HoseThreadNormal(N,dFdx(surface.positionWS),dFdy(surface.positionWS),weaveDx,weaveDy,slope);
    vec3 across = SafeNormalize(cross(vec3(0.0,1.0,0.0),threadN));
    float side = dot(H,across);
    float along = dot(H,cross(threadN,across));
    float nap = HoseNap(threadN,across,H,rough);
    nap *= .79+.21*front+.10*shin*calf;
    float grazingSheen = pow(saturate(1.0-nv),2.2)*smoothstep(.0,.27,nv);
    float edge = 4.0*nv*(1.0-nv);
    float silk = (.156+.255*sheen)*nap*(.26+.74*key)+.026*edge*(.6+.4*key)+.085*grazingSheen;
    silk += .12*fill*nv*nv+.11*backLight*grazingSheen;
    vec3 glintTint = mix(vec3(.86,.76,1.0),vec3(1.0,.90,.87),day*.55);
    vec3 glint = glintTint;
    glint *= silk*sheen*(1.0+.42*stitch+.09*knit+.34*weave.filament)*occlusion*_ES_CharacterMainLightBrightness;
    glint += vec3(.017,.018,.032)*edge*(1.0-key)*(.45+.55*sheen);
    // Dense elastic has a rounded woven face, so its broad reflection
    // remains readable even where the lace mask is fully opaque.
    glint += glintTint*(.06*weltFace*pow(nh,8.0)*(.25+.75*key))*sheen*occlusion*_ES_CharacterMainLightBrightness;
    glint *= _SpecMulti3 * 1.92 * (1.0-.22*strain)*(1.0-.44*decoration*(1.0-.55*weltFace));
    glint *= (1.0 + foldLight - .32*crease) * (1.0-.14*weltUnderside);
    if (net)
    {
        vec3 strand = HoseNetYarn(threadN,V,L,H,patternSample.a,dye,sheen);
        yarn = mix(yarn,strand*irradiance*occlusion,patternWeight);
        glint *= 1.0-patternWeight;
    }
    float contact = (.48*damage.g+.42*damage.r*(1.0-openAround)+.74*lipShadow)*_HosePressure.y*contactWeight;
    // Warm transmission near compression, with a cooler reflected
    // shoulder on the light-facing side of the exposed skin.
    float release = smoothstep(.41,.94,damage.a)*damage.r;
    flesh *= 1.0+damage.r*(.34*reliefLight-.065*(1.0-release)*contactWeight);
    flesh *= mix(vec3(1.0),vec3(1.01,.96,.95),damage.r*(1.0-release)*_HosePressure.y*contactWeight);
    flesh += vec3(.065,.048,.042)*release*contactWeight*pow(nh,16.0)*key;
    glint += vec3(.055,.041,.047)*damage.g*saturate(.5+reliefLight)*sheen;
    float pressure = 1.0-smoothstep(.0,.17,abs(damage.a-.40));
    float compression = pressure*_HosePressure.y*contactWeight*(1.0-overlap);
    flesh *= 1.0-vec3(.05,.105,.115)*compression;
    yarn *= 1.0-.08*compression;
    glint *= 1.0-.46*compression;
    flesh *= 1.0-vec3(.18,.21,.23)*contact;
    flesh *= 1.0-vec3(.018,.025,.028)*compression;
    flesh *= 1.0-vec3(.066,.084,.081)*damage.r*denier*_HosePressure.y*contactWeight;
    if (!lifted && _KnitPull.y > .001 && rest.w*_KnitAnchor.w > 0.0)
    {
        vec3 offset = rest.xyz-_KnitAnchor.xyz;
        float sweep = saturate(dot(offset,_KnitTravel)/max(.00001,dot(_KnitTravel,_KnitTravel)));
        float separation = length(offset-_KnitTravel*(.45*sweep))/max(.001,_KnitPull.x);
        float castShade = (1.0-smoothstep(.11,.85,separation))*_KnitPull.y*_KnitPull.z;
        flesh *= 1.0-vec3(.25,.27,.30)*castShade*(.35+denier);
    }

    // Package reflection and coloured transmission as one positive
    // optical layer before sharing it between the two surfaces.
    // This preserves the fitted colour at contact instead of removing
    // the skin tint as soon as ownership moves to the lifted cloth.
    float yarnAlpha = opacity*(1.0-missing);
    float tintFloor = min(tint.r,min(tint.g,tint.b));
    float absorption = 1.0+(1.0-yarnAlpha)*(1.0-tintFloor);
    float layerAlpha = yarnAlpha*absorption;
    float layerScale = (1.0/absorption);
    vec3 layerYarn = (yarn+flesh*(1.0-yarnAlpha)*(tint-tintFloor))*layerScale;
    float topAlpha = layerAlpha*lift;
    // At oblique angles the projected patch leaves the source
    // before its neighbouring threads overlap it. Keep some of
    // the contact shadow in that transition, fading at both ends.
    float contactLift = lift * (1.0 - .52*(1.0-lift)*saturate(_KnitPull.z*1.6));
    float baseAlpha = layerAlpha*(1.0-contactLift)/max(.002,1.0-layerAlpha*contactLift);
    float fabric = lifted ? 1.0 : baseAlpha;
    alpha = lifted ? topAlpha : 1.0;
    if (lifted) if(alpha<.001) discard;
    diffuseOut = mix(flesh,layerYarn,fabric);
    // Premultiplied transmission from the skinned foot. As the
    // yarn lifts off the skin, light scatters into the weave.
    if (_FittedHose > .5 && !removedLeg)
    {
        // Lingxi's base pass is also the skin. Discarding its fragments
        // exposes the back of the leg through a tear. Only the shell is sheer.
        float coverage = lifted ? 1.0-smoothstep(.56,.98,missing) : 1.0;
        if (!lifted)
        {
            float pocket = (1.0-smoothstep(.017,.031,rest.y)) * (1.0-overlap);
            float bridge = smoothstep(.045,.81,surface.surfaceData.x);
            float angle = smoothstep(.24,.82,nv) * (.30+.70*smoothstep(.001,.006,rest.y));
            float direct = angle * (1.0-bridge) * mix(.79,.20,sole);
            float light = pocket * (1.0-fabric);
            diffuseOut -= flesh * light * (direct + bridge * mix(.22,.068,sole));
            alpha = 1.0 - light * direct * .84;
        }
        alpha *= coverage;
    }
    specOut = glint*layerScale*fabric;
    albedo.rgb = mix(skin,dye,fabric);
     if (_WardrobeRain > 0.0)
    {
        KnitRain rain = RainOnKnit(chart, sign(rest.w), max(abs(dxUV),abs(dyUV)),
                                    vec3(side, along, nh));
        // Attenuate only diffuse light crossing the weave. Preserve
        // skin in open areas, coverage, and the original yarn glint.
        float cloth = saturate(fabric * 2.65);
        float warm = saturate((dye.r - dye.b) * 2.6);
        float uptake = (.23 - .024*pale - .016*warm) * rain.moisture;
        diffuseOut *= 1.0 - cloth * uptake;

        // Reuse the existing anisotropic weave lobe. Reserve the
        // sharper, angle-dependent response for local surface water.
        float film = cloth * rain.film * (.32 + .68 * sheen);
        float grazing = 1.0 - nv;
        float fresnel = .022 + .22 * grazing * grazing * grazing * grazing;
        float filmLight = film * (fresnel + (.078 - .046*rough) * nap);
        float light = (.48 + .52*key) * occlusion * _ES_CharacterMainLightBrightness;
        vec3 waterTint = mix(glintTint, vec3(1.0,.94,.90), warm * .6);
        specOut *= 1.0 + cloth * rain.moisture * .14;
        specOut += waterTint * filmLight * light;
        diffuseOut *= 1.0 - rain.shadow;
        specOut = specOut * (1.0 - rain.shadow) + vec3(.94,.98,1.0) * rain.reflection * light;
    }
}
