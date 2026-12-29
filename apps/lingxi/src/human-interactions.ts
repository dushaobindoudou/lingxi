import { selectGarment, shoeAt } from './garment-pick.ts';
// Humanoid companion interaction engine:
//   - 3D skeletal zone raycasting (head / hair / torso / hosiery / shoes)
//   - Silk & Shade authentic elastic pinch-drag-snap fabric physics + extracted WAV SFX
//   - Character-specific persona lines & responses for all 6 partners (zero cat meow/purr leaks!)
//   - Dedicated humanoid desktop prop modes replacing cat toys (butterfly / breeze / rain / touch)
import * as THREE from 'three';
import type { HumanModelId } from './data/human-catalogue.ts';
import type { HumanActionId, HumanExpressionName } from './human-rig-animator.ts';

export type HumanBodyZone = 'head' | 'hair' | 'torso' | 'hosiery' | 'shoes';
export type HumanPropMode = 'touch' | 'butterfly' | 'breeze' | 'rain' | null;

export interface HumanZoneReaction {
  zone: HumanBodyZone;
  action: HumanActionId;
  expression: HumanExpressionName;
  line: string;
}

interface PersonaLines {
  head: string[];
  hair: string[];
  torso: string[];
  hosiery: string[];
  shoes: string[];
  doubleClick: string[];
  petting: string[];
  pullSnap: string[];
  propButterfly: string[];
  propBreeze: string[];
  propRain: string[];
  propTouch: string[];
}

const PERSONA_LINES: Record<HumanModelId, PersonaLines> = {
  keqing: {
    head: ['别、别像哄小孩一样摸头啊……不过，算了。', '嗯？工作累了的话，稍微歇一会儿也好。', '真拿你没办法，只许这一次哦。'],
    hair: ['头发刚整理好，别弄乱了！', '双马尾很在意吗？哼，别光盯着看。'],
    torso: ['效率第一，有什么需要我帮忙盯着的吗？', '状态不错，继续保持这股干劲吧。'],
    hosiery: ['喂！别乱碰奇怪的地方啊！', '这双丝袜的织纹很精致吧……咳，看一眼就够了！'],
    shoes: ['高跟鞋走久了确实有点累，不过我可不会示弱。', '要换轻便一点的吗？'],
    doubleClick: ['准备好了！今天也要把计划漂亮地完成！', '放心吧，我会一直在这边陪你把关的。'],
    petting: ['唔……手挺暖的，稍微再摸一下也没关系。', '就、就一小会儿哦，待会儿继续干活！'],
    pullSnap: ['呀！你干嘛突然扯一下！', '真是的，别趁机恶作剧啊！'],
    propButterfly: ['哇，这只光蝶真灵巧，等我跟过去看看！', '别飞太快呀，让我抓一下～'],
    propBreeze: ['风好舒服，吹得思路都清醒了。', '哎呀，裙摆要被风吹起来了！'],
    propRain: ['下雨了呢，听着雨声敲代码反而更安静了。', '雨滴落在衣角上闪闪的，挺好看的。'],
    propTouch: ['轻抚模式开启了……别、别太过分哦！'],
  },
  huangquan: {
    head: ['……你的手很暖。我记住了。', '安静片刻，也好。', '不必急躁，我在这里。'],
    hair: ['风声和指尖都很轻……像某段久远的记忆。', '长发拂过屏幕了么？抱歉。'],
    torso: ['前方无碍，安心处理手头的事吧。', '需要我替你守着这片桌面吗？'],
    hosiery: ['……嗯？你对这些细节很在意么。', '丝绸般的触感，很容易让人想起雨夜。'],
    shoes: ['长靴踏过许多路，如今停在你这里。', '脚步放慢些，也不错。'],
    doubleClick: ['别担心，迷失方向的时候，我会提醒你。', '星海漫长，还好这一程有灯火。'],
    petting: ['……嗯，很让人安心的温度。', '就这样安静待着，也挺好的。'],
    pullSnap: ['嗯……？刚才拉了一下么。', '别太调皮，小心衣料勾丝。'],
    propButterfly: ['微光引路……我随它走一段。', '像迷途里的一点星火，很美。'],
    propBreeze: ['起风了。雷雨前的气息，不过今天很柔和。', '风吹散了倦意。'],
    propRain: ['细雨落下来了……我很喜欢这样的时刻。', '雨声会让世界慢下来。'],
    propTouch: ['想靠近些的话，随时可以。'],
  },
  jinliu: {
    head: ['放肆……罢了，念你专注良久，不与你计较。', '剑意需张弛有度，你也该歇一歇了。'],
    hair: ['月白长发，莫要轻扯。', '呵，手倒是稳。'],
    torso: ['心如止水，方能洞见破绽。', '继续吧，我看着。'],
    hosiery: ['……目光收敛些。', '寒光如织，倒也合衬这身衣裳。'],
    shoes: ['步履轻盈，方能进退自如。'],
    doubleClick: ['月色正清，今日诸事皆宜。', '有我在侧，杂念自消。'],
    petting: ['……仅此一次。', '哼，倒有几分让人放松。'],
    pullSnap: ['大胆！……衣摆都皱了。', '莫要戏弄于我。'],
    propButterfly: ['区区微光，倒有几分灵气。', '随它行几步无妨。'],
    propBreeze: ['清风拂袂，正合剑心。', '衣袂翻飞，甚是惬意。'],
    propRain: ['霜雨微凉，最宜静心凝神。', '听雨片刻吧。'],
    propTouch: ['靠近些也无妨，只是莫要越矩。'],
  },
  yaemiko: {
    head: ['哎呀呀，居然敢摸神子的头，小家伙胆子越来越大了呢～', '唔……手法倒是不赖，勉强准你再摸两下吧。'],
    hair: ['狐耳和长发都很娇贵哦，轻一点嘛～', '是不是觉得软绵绵的很好摸？'],
    torso: ['怎么，写稿写卡壳了？要不要听我编个故事提提神？', '嗯哼，今天的你看起来也很努力呢。'],
    hosiery: ['呵呵，眼睛一直往哪儿瞟呢？小色鬼～', '这质感可是稻妻都难寻的极品，眼光不错嘛。'],
    shoes: ['想看我赤脚走两步？那得看你表现咯～'],
    doubleClick: ['嘻嘻，喊我做什么呀？想听狐狸小姐夸你两句吗？', '别闷头忙啦，陪我玩一小会儿嘛～'],
    petting: ['嗯～好舒服，再顺着发梢摸一摸嘛。', '真乖，奖励你一个好运祝福～'],
    pullSnap: ['呀～扯坏了可是要赔我十本轻小说的哦！', '哎呀，弹性不错吧？别玩上瘾啦～'],
    propButterfly: ['小蝴蝶，带我们去哪儿逛逛呀？', '真有趣，等我抓来给你看～'],
    propBreeze: ['鸣神大社的山风也是这般轻柔呢～', '风把樱香都吹过来了。'],
    propRain: ['雨幕朦胧，最适合窝在桌边看闲书啦。', '雨珠挂在发梢上亮晶晶的呢。'],
    propTouch: ['好呀，想怎么互动都可以，我奉陪到底～'],
  },
  raiden: {
    head: ['……此举颇为亲昵。但若能令你安心，便无妨。', '嗯，偶尔放松片刻，亦是永恒之道。'],
    hair: ['长辫梳理不易，请轻些。', '紫电微澜，不可大意。'],
    torso: ['专心致志，万事皆可水到渠成。', '可有需要我陪伴处理的要务？'],
    hosiery: ['……你的注意力，似乎偏离了正事。', '这身织物确实精细，不必反复确认。'],
    shoes: ['行步端庄，不可失仪。'],
    doubleClick: ['放心前行，雷光会为你照亮前路。', '今日份的团子牛奶……咳，今日的工作进展如何？'],
    petting: ['……意外地令人静心。', '再停留片刻也无碍。'],
    pullSnap: ['嗯？……请勿随意拉扯衣饰。', '真是拿你没有办法。'],
    propButterfly: ['雷光流萤般的蝴蝶，甚是灵动。', '我随它漫步片刻。'],
    propBreeze: ['微风过境，尘嚣尽散。', '风势渐起，衣袖翻飞。'],
    propRain: ['细雨伴雷，最是静谧。', '听雨可平心绪。'],
    propTouch: ['既已相伴，近些亦无妨。'],
  },
  furina: {
    head: ['哼哼～摸大明星的头可是要排队的！看在你这么努力的份上特许你啦！', '哎呀，帽子差点歪掉啦～不过很开心！'],
    hair: ['呆毛翘起来了吗？那可是主角的标志！', '长发飘起来是不是超级有戏剧张力？'],
    torso: ['聚光灯已就位！今天也要在你的桌面上演最棒的一幕！', '需要观众鼓掌吗？随时为你欢呼！'],
    hosiery: ['哼哼，被枫丹最顶级的丝绒质感迷住了吧？', '喂喂！不许趁机偷捏啊，虽然……确实很精致！'],
    shoes: ['这双小皮鞋走起路来哒哒响，超有节奏感！'],
    doubleClick: ['大幕拉开！芙宁娜专属鼓励时间到～加油加油！', '鼓掌鼓掌！今天的你表现堪称完美演出！'],
    petting: ['哇～好温柔，心情瞬间晴朗起来啦！', '再夸我两句，我给你表演个转圈圈！'],
    pullSnap: ['哇啊！别突然扯我衣服啦，大明星会害羞的！', '弹回去了！喂，不许拿我的礼服当玩具啦！'],
    propButterfly: ['快看！是会发光的蝴蝶精灵！我要去追它啦～', '这画面简直像枫丹歌剧院的开场舞！'],
    propBreeze: ['风来得正好！披风飘起来的瞬间帅呆了吧！', '哎呀呀，抓紧帽子！'],
    propRain: ['水元素氛围拉满！雨中独舞也超浪漫的！', '雨滴亮晶晶的，像舞台特效一样！'],
    propTouch: ['特别互动时间开始！可以摸头，也可以轻轻试试衣料质感哦～'],
  },
};

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function getHumanPersonaLine(
  model: HumanModelId,
  category: keyof PersonaLines,
): string {
  const bank = PERSONA_LINES[model] ?? PERSONA_LINES.furina;
  return pickRandom(bank[category]);
}

export function reactionForZone(model: HumanModelId, zone: HumanBodyZone): HumanZoneReaction {
  switch (zone) {
    case 'head':
      return {
        zone,
        action: 'pet-happy',
        expression: '开心',
        line: getHumanPersonaLine(model, 'head'),
      };
    case 'hair':
      return {
        zone,
        action: 'wink-tilt',
        expression: '温柔',
        line: getHumanPersonaLine(model, 'hair'),
      };
    case 'hosiery':
      return {
        zone,
        action: 'fabric-react',
        expression: '害羞',
        line: getHumanPersonaLine(model, 'hosiery'),
      };
    case 'shoes':
      return {
        zone,
        action: 'nod',
        expression: '好奇',
        line: getHumanPersonaLine(model, 'shoes'),
      };
    default:
      return {
        zone: 'torso',
        action: 'wave',
        expression: '开心',
        line: getHumanPersonaLine(model, 'torso'),
      };
  }
}

/**
 * Raycast against the posed 3D skeleton meshes to classify the exact anatomical interaction zone.
 * Works accurately even when the character is turned 3/4 or animated!
 */
export function pickHumanZone(
  root: THREE.Group,
  camera: THREE.Camera,
  ndcX: number,
  ndcY: number,
): {
  zone: HumanBodyZone;
  restPoint: THREE.Vector3;
  localPoint: THREE.Vector3;
  worldPoint: THREE.Vector3;
  /** Interpolated _stocking_coords at the hit: y = height along leg in metres, w = ±1 leg side. */
  stockY: number;
  stockW: number;
  selectCloth?: () => void;
} | null {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  const meshes: THREE.Mesh[] = [];
  root.traverseVisible((obj) => {
    const m = obj as THREE.Mesh;
    if (
      m.isMesh &&
      !m.name.endsWith('_outline') &&
      !m.name.endsWith('_lifted') && !m.name.endsWith('_knitmask') &&
      !m.name.startsWith('contact_shadow')
    ) {
      meshes.push(m);
    }
  });
  const hit = ray.intersectObjects(meshes, false).find(h=>{
    const m=h.object as THREE.Mesh;
    const mat=Array.isArray(m.material)?m.material[0]:m.material;
    const mask=m.geometry.attributes._footwear;
    if(!h.face||!mask)return true;
    const u=(mat as THREE.ShaderMaterial).uniforms;
    return ![h.face.a,h.face.b,h.face.c].some(i=>mask.getY(i)!==0 &&
      (mask.getX(i)>0?u?.uShoeProgressPos:u?.uShoeProgressNeg)?.value>.035);
  });
  let shoe:THREE.Vector3|undefined;
  for(const m of meshes){
    const point=shoeAt(ray.ray,m);
    if(point && (!shoe || point.distanceToSquared(ray.ray.origin)<shoe.distanceToSquared(ray.ray.origin)))shoe=point;
  }
  if(shoe && (!hit || shoe.distanceTo(ray.ray.origin)<hit.distance)){
    const localPoint=root.worldToLocal(shoe.clone());
    return {zone:'shoes',localPoint,worldPoint:shoe,restPoint:localPoint.clone(),stockY:0,stockW:0};
  }
  if (!hit?.face) {
    // A ray that barely misses the slimmer trimmed foot still counts as the
    // foot under the cursor, so the pumps can be put back on from beside them.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
    const scale = root.getWorldScale(new THREE.Vector3()).y || 1;
    let bestD = Infinity;
    const best = new THREE.Vector3();
    root.traverseVisible((obj) => {
      const sk = obj as THREE.SkinnedMesh;
      if (!sk.isSkinnedMesh || !sk.skeleton) return;
      for (const bone of sk.skeleton.bones) {
        if (!/^foot/i.test(bone.name)) continue;
        const ankle = bone.getWorldPosition(new THREE.Vector3());
        for (const dy of [0.01, -0.045]) {
          const p = ankle.clone().addScaledVector(up, dy * scale);
          const d = ray.ray.distanceToPoint(p);
          if (d < bestD) { bestD = d; best.copy(p); }
        }
      }
    });
    if (bestD < 0.05 * scale) {
      const localPoint = root.worldToLocal(best.clone());
      return { zone:'shoes', localPoint, worldPoint:best.clone(), restPoint:localPoint.clone(), stockY:0, stockW:0 };
    }
    return null;
  }

  const worldPoint = hit.point.clone();
  const localPoint = root.worldToLocal(hit.point.clone());
  const mesh = hit.object as THREE.SkinnedMesh;
  const meshLower = mesh.name.toLowerCase();

  let zone: HumanBodyZone = 'torso';
  if (meshLower === 'indoor-foot') {
    zone = 'shoes';
  } else if (meshLower.includes('face') || meshLower.includes('eye') || meshLower.includes('brow')) {
    zone = 'head';

  } else {
    const si = mesh.geometry.attributes.skinIndex;
    const boneIdx = si ? si.getX(hit.face.a) : -1;
    const boneName = boneIdx >= 0 ? (mesh.skeleton?.bones[boneIdx]?.name ?? '') : '';
    const uv2 = mesh.geometry.attributes._stocking_coords;
    const stockingW = uv2 ? Math.abs(uv2.getW(hit.face.a)) : 0;

    if (/foot|toe|ankle/i.test(boneName)) {
      zone = 'shoes';
    } else if (Math.abs(stockingW - 1.0) < 0.25 || /calf|knee|thigh|leg/i.test(boneName)) {
      zone = 'hosiery';
    } else if (meshLower.includes('hair') || /hair|ribbon|fringe|ponytail|ahoge|tail/i.test(boneName)) {
      zone = 'hair';
    } else if (/head|neck/i.test(boneName)) {
      zone = 'head';
    } else {
      zone = 'torso';
    }
  }

  const weights = hit.barycoord ?? new THREE.Vector3(1,0,0);
  const restPoint = new THREE.Vector3();
  const position = mesh.geometry.attributes.position;
  const stocking = mesh.geometry.attributes._stocking_coords;
  let stockY = 0;
  let stockW = 0;
  for (const [index, weight] of [[hit.face.a, weights.x],[hit.face.b, weights.y],[hit.face.c, weights.z]]) {
    restPoint.addScaledVector(new THREE.Vector3().fromBufferAttribute(position,index),weight);
    if (stocking) {
      stockY += stocking.getY(index) * weight;
      stockW += stocking.getW(index) * weight;
    }
  }
  const fw=mesh.geometry.attributes._footwear;
  if(fw && fw.getY(hit.face.a)*weights.x+fw.getY(hit.face.b)*weights.y+fw.getY(hit.face.c)*weights.z>.5){
    zone='shoes';
  }else if(zone==='hosiery' && Math.abs(Math.abs(stockW)-1)>.15) {
    zone = /calf|knee|legbag|lowerleg/i.test(mesh.skeleton?.bones[mesh.geometry.attributes.skinIndex?.getX(hit.face.a)]?.name ?? '') ? 'shoes' : 'torso';
  }
  const vertex=hit.face.a;
  const selectCloth=zone==='torso'||zone==='hair'?()=>selectGarment(root,mesh,vertex):undefined;
  return { zone, localPoint, worldPoint, restPoint, stockY, stockW, selectCloth };
}

// ── Authentic Silk & Shade fabric SFX player (extracted from original scene.bundle!) ──
class SilkSfxPlayer {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Set<string>();
  public enabled = true;

  private ensureCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private async load(name: 'pinch' | 'snap' | 'release' | 'skirtrub'): Promise<AudioBuffer | null> {
    if (this.buffers.has(name)) return this.buffers.get(name)!;
    if (this.loading.has(name)) return null;
    const ctx = this.ensureCtx();
    if (!ctx) return null;
    this.loading.add(name);
    try {
      const res = await fetch(`/human-models/sfx/${name}.wav`);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(arr);
      this.buffers.set(name, buf);
      return buf;
    } catch {
      return null;
    } finally {
      this.loading.delete(name);
    }
  }

  preload(): void {
    for (const k of ['pinch', 'snap', 'release', 'skirtrub'] as const) {
      void this.load(k);
    }
  }

  play(name: 'pinch' | 'snap' | 'release' | 'skirtrub', gain = 0.42): void {
    if (!this.enabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const cached = this.buffers.get(name);
    if (cached) {
      this.playBuffer(ctx, cached, gain);
      return;
    }
    void this.load(name).then((buf) => {
      if (buf && this.ctx) this.playBuffer(this.ctx, buf, gain);
    });
  }

  private playBuffer(ctx: AudioContext, buf: AudioBuffer, gain: number): void {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Slight organic pitch variation so repeated touches feel natural
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = Math.max(0.05, Math.min(0.85, gain));
    src.connect(g);
    g.connect(ctx.destination);
    src.start();
  }
}

export const silkSfx = new SilkSfxPlayer();

/**
 * Underdamped 2nd-order elastic spring for Silk & Shade interactive pinch-pull-snap fabric physics.
 * Drives both vertex shader elastic stretching and skeletal hair/skirt chain impulse!
 */
export class FabricPullSpring {
  public active = false;
  public zone: 'hair' | 'skirt' | 'hosiery' = 'hosiery';
  public readonly origin = new THREE.Vector3();
  public readonly displacement = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  public strength = 0;
  private lastRubAt = 0;

  readonly restPoint = new THREE.Vector3();
  distance = 0;
  angle = 0;
  leg = 1;

  begin(localOrigin: THREE.Vector3, zone: HumanBodyZone, restPoint = localOrigin, side = restPoint.x): void {
    this.cancel();
    this.leg=side<0?-1:1;
    this.restPoint.copy(restPoint);
    this.distance = 0;
    this.active = true;
    this.zone = zone === 'hair' ? 'hair' : zone === 'hosiery' ? 'hosiery' : 'skirt';
    this.origin.copy(localOrigin);
    this.target.set(0, 0, 0);
    this.strength = 1.0;
    silkSfx.play('pinch', 0.36);
  }

  drag(deltaScreenX: number, deltaScreenY: number, charHeightPx: number): void {
    if (!this.active) return;
    this.angle = Math.atan2(-deltaScreenY,deltaScreenX);
    this.distance = Math.hypot(deltaScreenX,deltaScreenY) / Math.max(180,charHeightPx);
    const scale = 1.85 / Math.max(180, charHeightPx);
    // Elastic saturation curve so fabric stretches realistically and resists over-pulling
    const rawX = deltaScreenX * scale;
    const rawY = -deltaScreenY * scale;
    // Upstream three/app/main.ts clamps the model-space pull at 0.085 m; cloth is pulled
    // in the camera plane (no artificial outward tent), only hosiery tents toward camera.
    const maxPull = this.zone === 'hosiery' ? .118 : this.zone==='hair' ? .065 : .056;
    const dist = Math.hypot(rawX, rawY);
    const clamped = maxPull * Math.tanh(dist / maxPull);
    const ratio = dist > 1e-4 ? clamped / dist : 0;
    this.target.set(rawX * ratio, rawY * ratio, this.zone === 'hosiery' ? Math.abs(clamped) * 0.62 : 0);
    // Upstream: strength follows drag distance (15% at rest, full at >= ~6 cm).
    this.strength = this.zone === 'hosiery' ? 1.0 : Math.min(1, dist * 14 + 0.15);

    const now = performance.now();
    if (dist > 0.025 && now - this.lastRubAt > 650) {
      this.lastRubAt = now;
      silkSfx.play('skirtrub', 0.22);
    }
  }

  cancel(): void {
    this.active=false;
    this.strength=0;
    this.displacement.setScalar(0);
    this.target.setScalar(0);
    this.velocity.setScalar(0);
  }

  release(): boolean {
    if (!this.active) return false;
    const pulledHard = this.distance > 0.025;
    this.active = false;
    this.target.set(0, 0, 0);
    silkSfx.play(pulledHard ? 'snap' : 'release', pulledHard ? 0.48 : 0.34);
    return pulledHard;
  }

  /** Instant subtle playful flick when user clicks on stockings/skirt without dragging. */
  flick(localOrigin: THREE.Vector3, zone: HumanBodyZone, dirX = 1): void {
    this.active = false;
    this.zone = zone === 'hair' ? 'hair' : zone === 'hosiery' ? 'hosiery' : 'skirt';
    this.origin.copy(localOrigin);
    this.target.set(0, 0, 0);
    this.displacement.set(dirX * 0.032, -0.012, 0.026);
    this.velocity.set(-dirX * 0.45, 0.15, -0.35);
    this.strength = 1.0;
    silkSfx.play('snap', 0.36);
  }

  step(dt: number): { origin: THREE.Vector3; displacement: THREE.Vector3; strength: number } {
    const h = Math.min(0.033, Math.max(0.001, dt));
    if (this.active) {
      // Smooth taut tracking while pinched
      const follow = 1 - Math.exp(-h * 26);
      this.displacement.lerp(this.target, follow);
      this.velocity.set(0, 0, 0);
      // Keep the distance-derived strength computed in drag().
    } else if (this.strength > 0.001) {
      // Crisp underdamped elastic snap-back oscillation!
      const stiffness = 310;
      const damping = 13.5;
      const ax = (this.target.x - this.displacement.x) * stiffness - this.velocity.x * damping;
      const ay = (this.target.y - this.displacement.y) * stiffness - this.velocity.y * damping;
      const az = (this.target.z - this.displacement.z) * stiffness - this.velocity.z * damping;
      this.velocity.x += ax * h;
      this.velocity.y += ay * h;
      this.velocity.z += az * h;
      this.displacement.x += this.velocity.x * h;
      this.displacement.y += this.velocity.y * h;
      this.displacement.z += this.velocity.z * h;

      const energy = this.displacement.length() + this.velocity.length() * 0.04;
      if (energy < 0.0008) {
        this.displacement.set(0, 0, 0);
        this.velocity.set(0, 0, 0);
        this.strength = 0;
      }
    }
    return { origin: this.origin, displacement: this.displacement, strength: this.strength };
  }
}
