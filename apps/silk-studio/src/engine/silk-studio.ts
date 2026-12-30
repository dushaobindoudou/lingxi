import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  CHARACTERS,
  DEFAULT_RAIN,
  DEFAULT_WIND,
  HOSIERY_STYLES,
  characterMeta,
  sampleCharacterLight,
  type CharacterId,
  type QualityMode,
  type RainParams,
  type StanceMode,
  type StudioState,
  type WindParams,
} from './types.ts';
import { SilkRenderPipeline } from './render/pipeline.ts';
import { SilkWasmPhysics } from './physics/wasm-bridge.ts';
import { buildStandardHumanoidRig, type StandardHumanoidRig } from './rig/humanoid.ts';
import { HumanoidFootIK } from './rig/ik.ts';
import { assembleFootwear, type AssembledFootwear } from './footwear/assembler.ts';
import { upgradeGltfToPureToon, type UpgradedCharacterMaterials } from './shaders/toon-materials.ts';
import { ClothAndStockingSystem } from './physics/cloth-visuals.ts';
import { RibbonSimulation } from './physics/ribbon-sim.ts';
import { BodiceMotionSystem } from './physics/bodice-motion.ts';
import { StockingLegReaction } from './physics/leg-reaction.ts';
import { StockingHemDrag } from './physics/hem-drag.ts';
import {
  buildAuthenticKeqingIdle,
  buildComplexIdolDance,
  buildNaturalShowcaseIdle,
  type KeqingIdleCsv,
} from './motion/complex-dance.ts';
import { buildKpopSuperShy, buildKpopWhiplash } from './motion/kpop-dances.ts';
import {
  buildHumanCatwalk,
  buildHumanRun,
  buildHumanStand,
  buildHumanWalk,
} from './motion/human-gait.ts';
import { HumanoidMotionController } from './motion/retargeter.ts';
import type { MotionClip } from './motion/types.ts';
import { parseVmd } from './motion/vmd-parser.ts';
import { parseBvh } from './motion/bvh-parser.ts';
import { SilkFabricAudio } from './interaction/audio.ts';
import { BodyRain3DSystem } from './interaction/rain-3d.ts';
import { ULTIMATE_LIST, UltimateVfxSystem, type UltimateFxId } from './fx/ultimate-fx.ts';

export interface ActiveActor {
  id: CharacterId;
  root: THREE.Group;
  rig: StandardHumanoidRig;
  footIK: HumanoidFootIK;
  materials: UpgradedCharacterMaterials;
  footwear: AssembledFootwear;
  cloth: ClothAndStockingSystem;
  ribbons: RibbonSimulation;
  bodice: BodiceMotionSystem;
  legReaction: StockingLegReaction;
  hemDrag: StockingHemDrag;
  motion: HumanoidMotionController;
}

export interface TelemetrySnapshot {
  characterId: CharacterId;
  ready: boolean;
  canonicalBoneCount: number;
  skirtNodeCount: number;
  dynamicBoneCount: number;
  ribbonStripCount: number;
  shoeVertexCount: number;
  embeddedHoseCount: number;
  barefoot: boolean;
  bareLeft: boolean;
  bareRight: boolean;
  hosieryIndex: number;
  hemL: number;
  hemR: number;
  tearCount: number;
  skirtPinCount: number;
  skirtPenetrations: number;
  activeCapsules: number;
  patchActive: boolean;
  bodiceOffsetMag: number;
  activeUltimate: UltimateFxId | null;
  foldedActive: [boolean, boolean];
  danceId: string | null;
  danceTime: number;
  danceDuration: number;
  footLeftY: number;
  footRightY: number;
  footMaxPenetration: number;
  quality: QualityMode;
  fps: number;
}

export class SilkStudioEngine {
  readonly container: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly pipeline: SilkRenderPipeline;
  readonly audio: SilkFabricAudio;
  readonly bodyRain: BodyRain3DSystem;
  readonly ultimateFx: UltimateVfxSystem;
  private readonly flashOverlay: HTMLDivElement;

  private readonly loader = new GLTFLoader();
  private physics: SilkWasmPhysics | null = null;
  private keqingIdleCsv: KeqingIdleCsv | null = null;
  private sharedTex: {
    fiber: THREE.Texture;
    floral: THREE.Texture;
    jacquard: THREE.Texture;
    laceBorder: THREE.Texture;
    meshKnit: THREE.Texture;
  };

  private actor: ActiveActor | null = null;
  private builtinClips = new Map<string, MotionClip>();
  private customClips = new Map<string, MotionClip>();

  // Orbit camera state
  private yaw = 0;
  private targetYaw = 0;
  private pitch = 0.04;
  private targetPitch = 0.04;
  private distance = 3.25;
  private targetDistance = 3.25;
  private focusY = 0.86;
  private targetFocusY = 0.86;

  // Interactive pointer drag mode (full unified router: shoe / folded / ribbon / bodice / skirt / hem / stocking / orbit)
  private dragMode: 'none' | 'orbit' | 'stocking' | 'hem' | 'bodice' | 'skirt' | 'skirt_pending' | 'skirt_down' | 'ribbon' | 'shoe_click' = 'none';
  private dragSide: -1 | 1 = 1;
  private dragPlane = new THREE.Plane();
  private dragStartWorld = new THREE.Vector3();
  private dragStartRoot = new THREE.Vector3();
  private dragStartClient = new THREE.Vector2();
  private legGrabRoot = new THREE.Vector3();
  private legGrabNormal = new THREE.Vector3(0, 0, 1);
  private legGrabWorld = new THREE.Vector3();
  private lastPtr = { x: 0, y: 0 };
  private hemL = 0.92;
  private hemR = 0.92;

  // Loop & timing
  private raf = 0;
  private lastTs = 0;
  private elapsed = 0;
  private fps = 60;
  private loadSeq = 0;
  private onStateChange?: (state: StudioState, telemetry: TelemetrySnapshot) => void;
  private lastTelemetry: TelemetrySnapshot | null = null;

  readonly state: StudioState = {
    characterId: 'keqing',
    hosieryIndex: 0,
    hosieryGloss: HOSIERY_STYLES[0].gloss,
    barefoot: false,
    stance: 'standing',
    quality: 'studio-ultra',
    whiteOutfit: false,
    lightTime: 0.0,
    lightYawDeg: 22,
    rain: { ...DEFAULT_RAIN },
    wind: { ...DEFAULT_WIND },
    danceId: null,
    dancePlaying: true,
    danceSpeed: 1.0,
    musicVolume: 0.34,
    sfxVolume: 0.8,
    showColliders: false,
  };

  constructor(
    container: HTMLElement,
    onStateChange?: (state: StudioState, telemetry: TelemetrySnapshot) => void,
  ) {
    this.container = container;
    this.onStateChange = onStateChange;

    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    container.appendChild(this.canvas);

    const rect = container.getBoundingClientRect();
    const w = Math.max(320, rect.width || window.innerWidth);
    const h = Math.max(240, rect.height || window.innerHeight);

    this.pipeline = new SilkRenderPipeline(this.canvas, w, h);
    this.bodyRain = new BodyRain3DSystem(this.pipeline.scene);
    this.ultimateFx = new UltimateVfxSystem(this.pipeline.scene);
    this.audio = new SilkFabricAudio();

    // Full-stage impact flash layer for anime/game Ultimate VFX (pointer-events: none)
    this.flashOverlay = document.createElement('div');
    this.flashOverlay.style.cssText =
      'position:absolute;inset:0;pointer-events:none;z-index:25;opacity:0;mix-blend-mode:screen;';
    container.appendChild(this.flashOverlay);

    const tl = new THREE.TextureLoader();
    const repeatTex = (url: string, srgb = false) => {
      const t = tl.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    };
    this.sharedTex = {
      fiber: repeatTex('./assets/tex/Fiber.png'),
      floral: repeatTex('./assets/tex/Floral.png'),
      jacquard: repeatTex('./assets/tex/Jacquard.png'),
      laceBorder: repeatTex('./assets/tex/LaceBorder.png', true),
      meshKnit: repeatTex('./assets/tex/MeshKnit.png'),
    };

    // Register biomechanical human gait suite + 2 authentic K-Pop choreographies + showcase dance!
    const gaitStand = buildHumanStand();
    const gaitWalk = buildHumanWalk();
    const gaitRun = buildHumanRun();
    const gaitCatwalk = buildHumanCatwalk();
    const kpopSuperShy = buildKpopSuperShy();
    const kpopWhiplash = buildKpopWhiplash();
    const complexDance = buildComplexIdolDance();
    this.builtinClips.set(gaitStand.id, gaitStand);
    this.builtinClips.set(gaitWalk.id, gaitWalk);
    this.builtinClips.set(gaitRun.id, gaitRun);
    this.builtinClips.set(gaitCatwalk.id, gaitCatwalk);
    this.builtinClips.set(kpopSuperShy.id, kpopSuperShy);
    this.builtinClips.set(kpopWhiplash.id, kpopWhiplash);
    this.builtinClips.set(complexDance.id, complexDance);

    this.bindInputEvents();
    this.startLoop();
  }

  async init(initialChar: CharacterId = 'keqing'): Promise<void> {
    const [phys, idleJson] = await Promise.all([
      SilkWasmPhysics.load('./assets/silk_physics_wasm.wasm'),
      fetch('./assets/keqing-idle.json')
        .then((r) => (r.ok ? (r.json() as Promise<KeqingIdleCsv>) : null))
        .catch(() => null),
    ]);
    this.physics = phys;
    this.keqingIdleCsv = idleJson;

    const nativeIdle = buildAuthenticKeqingIdle(this.keqingIdleCsv);
    this.builtinClips.set(nativeIdle.id, nativeIdle);

    await this.loadCharacter(initialChar);
  }

  async loadCharacter(id: CharacterId): Promise<void> {
    if (!this.physics) throw new Error('Engine not initialized yet');
    const token = ++this.loadSeq;
    const meta = characterMeta(id);
    this.state.characterId = id;
    this.state.hosieryIndex = meta.defaultPreset;
    this.state.barefoot = false;
    this.state.stance = 'standing';
    this.state.whiteOutfit = false;

    const gltf = await new Promise<GLTF>((resolve, reject) => {
      this.loader.load(`./assets/models/${id}.glb`, resolve, undefined, reject);
    });
    if (token !== this.loadSeq) return;

    this.disposeCurrentActor();

    const root = new THREE.Group();
    root.name = `SilkActor_${id}`;
    root.add(gltf.scene);
    this.pipeline.scene.add(root);

    // Measure ground & normalize root so lowest foot sole starts cleanly at y=0
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    if (Number.isFinite(box.min.y)) {
      gltf.scene.position.y -= box.min.y;
    }
    root.updateMatrixWorld(true);

    const rig = buildStandardHumanoidRig(root, gltf);
    const footIK = new HumanoidFootIK(rig);
    const cloth = new ClothAndStockingSystem(this.physics, rig, this.pipeline.scene);

    const materials = await upgradeGltfToPureToon(gltf, id, {
      ...this.sharedTex,
      tearAtlas: cloth.tearTexture,
      knitTransfer: this.pipeline.knitTransferRT.texture,
    });
    if (token !== this.loadSeq) {
      materials.dispose();
      cloth.dispose();
      root.removeFromParent();
      return;
    }

    const footwear = await assembleFootwear(
      root,
      id,
      materials.uniforms,
      this.pipeline.scene,
      () => rig.resetToBindPose(),
      () => rig.resetToShowcasePose(),
    );
    const ribbons = new RibbonSimulation(rig);
    const bodice = new BodiceMotionSystem(rig, id, materials.bodyMeshes);
    const legReaction = new StockingLegReaction(rig, footIK);
    const hemDrag = new StockingHemDrag();
    const motion = new HumanoidMotionController(rig, footIK);

    this.actor = {
      id,
      root,
      rig,
      footIK,
      materials,
      footwear,
      cloth,
      ribbons,
      bodice,
      legReaction,
      hemDrag,
      motion,
    };

    // Apply initial hosiery style & native idle (Keqing gets authentic AttentiveIdle CSV)
    const style = HOSIERY_STYLES[meta.defaultPreset] ?? HOSIERY_STYLES[0];
    this.state.hosieryGloss = style.gloss;
    this.hemL = style.top;
    this.hemR = style.top;
    materials.applyHosiery(style, this.hemL, this.hemR);
    cloth.applyStyle(style);
    cloth.setShowColliders(this.state.showColliders);
    cloth.setWind(this.state.wind.enabled, this.state.wind.strength, this.state.wind.yawDeg);
    const linDye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
    const patTex =
      style.pattern === 5
        ? this.sharedTex.meshKnit
        : style.pattern === 4
          ? this.sharedTex.jacquard
          : this.sharedTex.floral;
    footwear.setFootHosePerSide(true, true, linDye, style.density, style, patTex);

    if (this.state.danceId) {
      const clip = this.findClip(this.state.danceId);
      motion.setClip(clip, true);
    } else if (id === 'keqing') {
      motion.setClip(this.builtinClips.get('keqing-native-idle') ?? null, true);
    } else {
      const targetArm = meta.game === 'starrail' ? -70 : -62;
      motion.setClip(buildNaturalShowcaseIdle(rig.bindArmElevDeg, targetArm), true);
    }

    // Auto-frame camera cleanly using visible character body/hair geometry bounds (meters)
    const framedBox = new THREE.Box3();
    for (const bm of materials.bodyMeshes) {
      bm.geometry.computeBoundingBox();
      if (bm.geometry.boundingBox) framedBox.union(bm.geometry.boundingBox);
    }
    const charHeight = framedBox.isEmpty()
      ? 1.62
      : THREE.MathUtils.clamp(framedBox.max.y - framedBox.min.y, 1.2, 2.2);
    this.targetFocusY = charHeight * 0.49;
    this.focusY = this.targetFocusY;
    this.targetDistance = charHeight * 2.62;
    this.distance = this.targetDistance;

    this.syncLighting();
    this.emitState();
  }

  private disposeCurrentActor(): void {
    if (!this.actor) return;
    this.actor.footwear.dispose();
    this.actor.materials.dispose();
    this.actor.cloth.dispose();
    this.actor.root.removeFromParent();
    this.actor = null;
  }

  private findClip(id: string | null): MotionClip | null {
    if (!id) return null;
    return this.builtinClips.get(id) ?? this.customClips.get(id) ?? null;
  }

  getAvailableDances(): { id: string; label: string; bpm: number; duration: number; source: string }[] {
    const list: { id: string; label: string; bpm: number; duration: number; source: string }[] = [];
    for (const c of [...this.builtinClips.values(), ...this.customClips.values()]) {
      list.push({ id: c.id, label: c.label, bpm: c.bpm, duration: c.duration, source: c.source });
    }
    return list;
  }

  // ── Public Controls API ──────────────────────────────────────────────────

  setHosiery(index: number): void {
    this.state.hosieryIndex = index;
    if (!this.actor) return;
    if (index < 0) {
      this.actor.cloth.cancelStockingPull();
      this.actor.materials.applyHosiery(null, 0, 0);
      this.actor.footwear.setFootSkinTint(false, new THREE.Color(1, 1, 1), 0);
      this.actor.cloth.dropStockingToFloor(0);
      this.actor.cloth.dropStockingToFloor(1);
    } else {
      this.actor.cloth.cancelStockingPull();
      const baseStyle = HOSIERY_STYLES[index] ?? HOSIERY_STYLES[0];
      this.state.hosieryGloss = baseStyle.gloss;
      const style = { ...baseStyle, gloss: this.state.hosieryGloss };
      this.hemL = style.top;
      this.hemR = style.top;
      this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
      this.actor.cloth.applyStyle(style);
      this.actor.cloth.hideFoldedStocking(0);
      this.actor.cloth.hideFoldedStocking(1);
      const linDye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
      const patTex =
        style.pattern === 5
          ? this.sharedTex.meshKnit
          : style.pattern === 4
            ? this.sharedTex.jacquard
            : this.sharedTex.floral;
      this.actor.footwear.setFootHosePerSide(true, true, linDye, style.density, style, patTex);
    }
    this.emitState();
  }

  setHosieryGloss(gloss: number): void {
    this.state.hosieryGloss = THREE.MathUtils.clamp(gloss, 0, 1);
    if (!this.actor || this.state.hosieryIndex < 0) {
      this.emitState();
      return;
    }
    const baseStyle = HOSIERY_STYLES[this.state.hosieryIndex] ?? HOSIERY_STYLES[0];
    const style = { ...baseStyle, gloss: this.state.hosieryGloss };
    this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
    this.actor.cloth.applyStyle(style);
    const linDye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
    const patTex =
      style.pattern === 5
        ? this.sharedTex.meshKnit
        : style.pattern === 4
          ? this.sharedTex.jacquard
          : this.sharedTex.floral;
    this.actor.footwear.setFootHosePerSide(this.hemL > 0.04, this.hemR > 0.04, linDye, style.density, style, patTex);
    this.emitState();
  }

  setWind(patch: Partial<WindParams>): void {
    Object.assign(this.state.wind, patch);
    this.actor?.cloth.setWind(this.state.wind.enabled, this.state.wind.strength, this.state.wind.yawDeg);
    this.emitState();
  }

  triggerWindGust(peak = 1.65): void {
    if (!this.state.wind.enabled) this.state.wind.enabled = true;
    this.actor?.cloth.setWind(true, this.state.wind.strength, this.state.wind.yawDeg);
    this.actor?.cloth.triggerGust(peak);
    this.emitState();
  }

  setHemHeights(left: number, right: number): void {
    this.hemL = Math.max(0, Math.min(0.95, left));
    this.hemR = Math.max(0, Math.min(0.95, right));
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const style = HOSIERY_STYLES[this.state.hosieryIndex];
    this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
    const linDye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
    const patTex =
      style.pattern === 5
        ? this.sharedTex.meshKnit
        : style.pattern === 4
          ? this.sharedTex.jacquard
          : this.sharedTex.floral;
    this.actor.footwear.setFootHosePerSide(this.hemL > 0.04, this.hemR > 0.04, linDye, style.density, style, patTex);
    // Slip off below threshold -> spawn 3D folded stocking bundle on floor!
    if (this.hemL <= 0.04 && !this.actor.cloth.foldedActive[1]) {
      this.actor.cloth.dropStockingToFloor(1);
    } else if (this.hemL > 0.1 && this.actor.cloth.foldedActive[1]) {
      this.actor.cloth.hideFoldedStocking(1);
    }
    if (this.hemR <= 0.04 && !this.actor.cloth.foldedActive[0]) {
      this.actor.cloth.dropStockingToFloor(0);
    } else if (this.hemR > 0.1 && this.actor.cloth.foldedActive[0]) {
      this.actor.cloth.hideFoldedStocking(0);
    }
    this.emitState();
  }

  setBarefoot(bare: boolean): void {
    this.state.barefoot = bare;
    this.actor?.footwear.setBare(bare);
    this.emitState();
  }

  setSingleShoeBare(side: -1 | 1, bare: boolean): void {
    if (!this.actor) return;
    this.actor.footwear.setShoeBare(side, bare);
    this.state.barefoot = this.actor.footwear.barefoot;
    this.emitState();
  }

  /** Smoothly animate taking off a single leg's stocking (auto-removes shoe if worn, rolls cuff past toe -> 3D folded bundle!) */
  animateTakeOffStocking(side: -1 | 1): void {
    if (!this.actor) return;
    if (this.state.hosieryIndex < 0) {
      const meta = characterMeta(this.actor.id);
      this.setHosiery(meta.defaultPreset);
    }
    const style = HOSIERY_STYLES[this.state.hosieryIndex] ?? HOSIERY_STYLES[0];
    const curHem = side > 0 ? this.hemL : this.hemR;
    if (curHem <= 0.04) return;
    // Slip that side's shoe off first so the rolled cuff can clear the bare toes cleanly!
    const alreadyBare = side > 0 ? this.actor.footwear.bareLeft : this.actor.footwear.bareRight;
    if (!alreadyBare) {
      this.setSingleShoeBare(side, true);
    }
    this.actor.hemDrag.beginAutoTakeOff(side, curHem, style.top);
    this.audio.unlock();
    this.audio.beginDrag(true);
  }

  /** Restore both legs' stockings cleanly and hide floor bundles */
  wearBothStockings(): void {
    if (!this.actor) return;
    const idx = this.state.hosieryIndex >= 0 ? this.state.hosieryIndex : characterMeta(this.actor.id).defaultPreset;
    this.setHosiery(idx);
    this.audio.endDrag(false, true);
  }

  /** Trigger one of the 4 3D WebGL2 HDR Ultimate Skill VFX (aligned with Lingxi cat performances!) */
  triggerUltimate(id: UltimateFxId): void {
    this.audio.unlock();
    this.ultimateFx.trigger(id);
    this.audio.playUltimateSfx(id);
    this.emitState();
  }

  /** Put back a single leg's dropped stocking (e.g., clicking a 3D folded stocking on the floor) */
  wearFoldedStocking(side: -1 | 1): void {
    if (!this.actor) return;
    if (this.state.hosieryIndex < 0) {
      const meta = characterMeta(this.actor.id);
      this.state.hosieryIndex = meta.defaultPreset;
      const style = HOSIERY_STYLES[this.state.hosieryIndex] ?? HOSIERY_STYLES[0];
      this.actor.cloth.applyStyle(style);
      this.hemL = side > 0 ? style.top : 0;
      this.hemR = side < 0 ? style.top : 0;
    } else {
      const style = HOSIERY_STYLES[this.state.hosieryIndex] ?? HOSIERY_STYLES[0];
      if (side > 0) this.hemL = style.top;
      else this.hemR = style.top;
    }
    this.setHemHeights(this.hemL, this.hemR);
    this.audio.endDrag(false, true);
  }

  setStance(stance: StanceMode): void {
    this.state.stance = stance;
    this.actor?.motion.setStance(stance);
    this.emitState();
  }

  setQuality(mode: QualityMode): void {
    this.state.quality = mode;
    this.pipeline.setQuality(mode);
    this.emitState();
  }

  setWhiteOutfit(white: boolean): void {
    this.state.whiteOutfit = white;
    this.actor?.materials.furinaVariantSwappers.setWhiteOutfit(white);
    this.emitState();
  }

  setLighting(lightTime: number, lightYawDeg = this.state.lightYawDeg): void {
    this.state.lightTime = Math.max(0, Math.min(1, lightTime));
    this.state.lightYawDeg = lightYawDeg;
    this.syncLighting();
    this.emitState();
  }

  setRain(patch: Partial<RainParams>): void {
    Object.assign(this.state.rain, patch);
    this.emitState();
  }

  setDance(danceId: string | null): void {
    this.state.danceId = danceId;
    if (!this.actor) return;
    if (!danceId) {
      const meta = characterMeta(this.actor.id);
      const targetArm = meta.game === 'starrail' ? -70 : -62;
      const idle =
        this.actor.id === 'keqing'
          ? this.builtinClips.get('keqing-native-idle') ?? null
          : buildNaturalShowcaseIdle(this.actor.rig.bindArmElevDeg, targetArm);
      this.actor.motion.setClip(idle, true);
    } else {
      const clip = this.findClip(danceId);
      if (clip) {
        this.actor.motion.setClip(clip, true);
        this.actor.motion.setPlaying(this.state.dancePlaying);
        this.actor.motion.setSpeed(this.state.danceSpeed);
      }
    }
    this.emitState();
  }

  setDancePlaying(playing: boolean): void {
    this.state.dancePlaying = playing;
    this.actor?.motion.setPlaying(playing);
    this.emitState();
  }

  setDanceSpeed(speed: number): void {
    this.state.danceSpeed = speed;
    this.actor?.motion.setSpeed(speed);
    this.emitState();
  }

  seekDance(seconds: number): void {
    this.actor?.motion.setTime(seconds);
    this.stepFrame(1 / 60);
  }

  async importDanceFile(file: File): Promise<MotionClip> {
    const ext = file.name.toLowerCase().split('.').pop();
    let clip: MotionClip;
    if (ext === 'vmd') {
      clip = parseVmd(await file.arrayBuffer(), file.name.replace(/\.vmd$/i, ''));
    } else if (ext === 'bvh') {
      clip = parseBvh(await file.text(), file.name.replace(/\.bvh$/i, ''));
    } else {
      throw new Error(`Unsupported dance format: .${ext} (expected .vmd or .bvh)`);
    }
    this.customClips.set(clip.id, clip);
    this.setDance(clip.id);
    return clip;
  }

  pinSkirtHem(colHint?: number): number {
    const slot = this.actor?.cloth.pinSkirtHem(colHint) ?? -1;
    if (slot >= 0) this.audio.endDrag(false, true);
    this.emitState();
    return slot;
  }

  /** Programmatic 120Hz stocking stretch pull (for interactive demo & E2E verification) */
  demoStockingStretch(side: -1 | 1 = -1, pullOut = 0.055): void {
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const style = HOSIERY_STYLES[this.state.hosieryIndex];
    const anchor = new THREE.Vector3(side * 0.082, 0.45, 0.055);
    const normal = new THREE.Vector3(side * 0.85, 0.0, 0.52).normalize();
    this.actor.cloth.beginStockingPull(anchor, normal, side, style.elasticity);
    const goal = anchor.clone().addScaledVector(normal, pullOut);
    this.actor.cloth.updateStockingPull(goal);
    this.actor.legReaction.pull(side, anchor.y, normal, Math.min(1, pullOut / 0.06));
  }

  releaseStockingStretch(): void {
    this.actor?.cloth.cancelStockingPull();
    this.actor?.legReaction.release(false);
  }

  /** Programmatic 120Hz bodice/clothing pull demo (E2E & verification) */
  demoBodicePull(side: -1 | 1 = 1, pullForward = 0.045, pullOut = 0.025): void {
    if (!this.actor) return;
    const hitPt = new THREE.Vector3(side * 0.058, 1.15, 0.11);
    if (this.actor.bodice.tryBegin(hitPt)) {
      this.actor.bodice.drag(new THREE.Vector3(side * pullOut, -0.012, pullForward));
    }
  }

  releaseBodicePull(): void {
    this.actor?.bodice.release();
  }

  /** Programmatic interactive skirt lift + optional Pin (E2E & verification) */
  demoSkirtDrag(liftY = 0.16, pullOut = 0.14, pin = false): number {
    if (!this.actor) return -1;
    const grabPt = new THREE.Vector3(0.11, 0.78, 0.14);
    if (!this.actor.cloth.beginSkirtGrab(grabPt)) return -1;
    this.actor.cloth.dragSkirt(new THREE.Vector3(0.06, liftY, pullOut));
    if (pin) {
      const slot = this.actor.cloth.pinHeldSkirt();
      this.emitState();
      return slot;
    }
    return 0;
  }

  /** Programmatic vertical stocking roll-down & full barefoot toe take-off (E2E & verification) */
  demoHemTakeOff(side: -1 | 1 = 1, targetBand = 0.0): void {
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const style = HOSIERY_STYLES[this.state.hosieryIndex];
    const unshod = side > 0 ? this.actor.footwear.bareLeft : this.actor.footwear.bareRight;
    const curHem = side > 0 ? this.hemL : this.hemR;
    const startPx = new THREE.Vector2(400, 300);
    this.actor.hemDrag.begin(side, curHem, style.top, 0.5, Math.min(curHem, 0.62), startPx, 420, unshod, true);
    const dy = (curHem - targetBand) * 420;
    this.actor.hemDrag.drag(new THREE.Vector2(400, 300 + dy));
  }

  clearSkirtPins(): void {
    this.actor?.cloth.clearSkirtPins();
    this.emitState();
  }

  triggerSampleTear(side: -1 | 1 = 1): void {
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const y = 0.44 + Math.random() * 0.10;
    const u = 0.50; // front center of thigh so 3D TornYarn aligns strictly with the visible tear!
    const ax = side * (0.031 + 0.047 * y);
    const az = -0.013 + 0.05 * y;
    const rad = 0.052;
    const anchor = new THREE.Vector3(ax, y, az + rad);
    const norm = new THREE.Vector3(side * 0.15, 0, 1).normalize();
    this.actor.cloth.addTear(
      {
        side,
        u,
        y,
        radiusU: 0.058,
        radiusY: 0.034,
        angle: (Math.random() - 0.5) * 0.35,
      },
      anchor,
      norm,
    );
    this.audio.endDrag(true);
    this.emitState();
  }

  undoTear(): void {
    this.actor?.cloth.undoTear();
    this.emitState();
  }

  clearTears(): void {
    this.actor?.cloth.clearTears();
    this.emitState();
  }

  setShowColliders(show: boolean): void {
    this.state.showColliders = show;
    this.actor?.cloth.setShowColliders(show);
    this.emitState();
  }

  setAudioVolumes(music: number, sfx: number): void {
    this.state.musicVolume = music;
    this.state.sfxVolume = sfx;
    this.audio.setVolumes(music, sfx);
    this.emitState();
  }

  resetCamera(): void {
    this.targetYaw = 0;
    this.targetPitch = 0.04;
    this.targetDistance = 3.25;
  }

  setCameraView(yaw: number, pitch: number, distance: number, focusY?: number): void {
    this.yaw = this.targetYaw = yaw;
    this.pitch = this.targetPitch = pitch;
    this.distance = this.targetDistance = distance;
    if (focusY != null) this.focusY = this.targetFocusY = focusY;
  }

  getTelemetry(): TelemetrySnapshot {
    if (this.lastTelemetry) return this.lastTelemetry;
    return this.buildTelemetry(0, 0);
  }

  // ── Input & Unified Raycasting Router (1:1 CharacterDrag + StockingInteraction) ──

  private makeRaycaster(clientX: number, clientY: number): THREE.Raycaster {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.pipeline.camera);
    return raycaster;
  }

  private raycastActor(clientX: number, clientY: number): THREE.Intersection | null {
    if (!this.actor) return null;
    const raycaster = this.makeRaycaster(clientX, clientY);
    const hits = raycaster.intersectObjects(this.actor.materials.bodyMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  }

  private pixelsPerMeterAt(worldPt: THREE.Vector3): number {
    const rect = this.canvas.getBoundingClientRect();
    const p0 = worldPt.clone().project(this.pipeline.camera);
    const p1 = worldPt.clone().add(new THREE.Vector3(0, 0.2, 0)).project(this.pipeline.camera);
    const dyPx = Math.abs((p1.y - p0.y) * 0.5 * rect.height);
    return Math.max(140, dyPx / 0.2);
  }

  private intersectDragPlane(clientX: number, clientY: number, out: THREE.Vector3): boolean {
    const raycaster = this.makeRaycaster(clientX, clientY);
    return raycaster.ray.intersectPlane(this.dragPlane, out) !== null;
  }

  private bindInputEvents(): void {
    const el = this.canvas;
    const onResize = () => {
      const r = this.container.getBoundingClientRect();
      const w = Math.max(320, r.width);
      const h = Math.max(240, r.height);
      this.pipeline.resize(w, h);
    };
    window.addEventListener('resize', onResize);

    // Prevent default context menu on canvas; right-click while lifting skirt pins it immediately!
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.dragMode === 'skirt' && this.actor) {
        const slot = this.actor.cloth.pinHeldSkirt();
        if (slot >= 0) {
          this.audio.endDrag(false, true);
          this.dragMode = 'none';
          this.emitState();
        }
      }
    });

    // Keyboard shortcut: press P while holding skirt to pin it cleanly
    window.addEventListener('keydown', (e) => {
      if ((e.key === 'p' || e.key === 'P') && this.dragMode === 'skirt' && this.actor) {
        const slot = this.actor.cloth.pinHeldSkirt();
        if (slot >= 0) {
          this.audio.endDrag(false, true);
          this.dragMode = 'none';
          this.emitState();
        }
      }
    });

    el.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      // Right-click while dragging skirt pins it in place!
      if (e.button === 2 && this.dragMode === 'skirt' && this.actor) {
        const slot = this.actor.cloth.pinHeldSkirt();
        if (slot >= 0) {
          this.audio.endDrag(false, true);
          this.dragMode = 'none';
          this.emitState();
        }
        return;
      }

      el.setPointerCapture(e.pointerId);
      this.lastPtr = { x: e.clientX, y: e.clientY };
      this.dragStartClient.set(e.clientX, e.clientY);

      if (this.actor && e.button === 0 && !e.altKey) {
        const raycaster = this.makeRaycaster(e.clientX, e.clientY);

        // 1. Click a detached 3D shoe on the stage floor -> wear that single shoe back!
        const pickedShoe = this.actor.footwear.pickDetachedShoe(raycaster);
        if (pickedShoe !== 0) {
          this.setSingleShoeBare(pickedShoe, false);
          this.audio.endDrag(false, true);
          this.dragMode = 'none';
          return;
        }

        // 2. Click a dropped 3D folded stocking on the floor -> wear that leg's stocking back!
        const pickedFold = this.actor.cloth.pickFoldedStocking(raycaster);
        if (pickedFold !== 0) {
          this.wearFoldedStocking(pickedFold);
          this.dragMode = 'none';
          return;
        }

        const hit = this.raycastActor(e.clientX, e.clientY);
        if (hit) {
          const rootPt = this.actor.root.worldToLocal(hit.point.clone());
          const side: -1 | 1 = rootPt.x >= 0 ? 1 : -1;
          const meta = characterMeta(this.actor.id);
          const camDir = new THREE.Vector3();
          this.pipeline.camera.getWorldDirection(camDir);
          this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
          this.dragStartWorld.copy(hit.point);
          this.dragStartRoot.copy(rootPt);

          // 3. Grab Keqing ribbon strips -> 120Hz CCD ribbon drag
          if (this.actor.ribbons.ready && rootPt.y > 0.60 && this.actor.ribbons.tryBeginGrab(hit.point, 0.13)) {
            this.dragMode = 'ribbon';
            this.audio.beginDrag(false);
            return;
          }

          // 4. Grab chest/bodice clothing -> 120Hz spring bodice pull & elastic recoil
          if (this.actor.bodice.tryBegin(rootPt)) {
            this.dragMode = 'bodice';
            this.audio.beginDrag(false);
            return;
          }

          // 5. Click / pull down worn shoe -> slip that single shoe off onto stage floor!
          const shoeAlreadyOff = side > 0 ? this.actor.footwear.bareLeft : this.actor.footwear.bareRight;
          if (!shoeAlreadyOff && rootPt.y < meta.footwear.cut + 0.015) {
            this.dragMode = 'shoe_click';
            this.dragSide = side;
            return;
          }

          // 6. Grab Keqing skirt hem -> tightened true hem bounds [0.69..0.87] with explicit UP-lift vs DOWN-pull separation!
          const hemRadius = Math.hypot(rootPt.x, rootPt.z);
          if (
            this.actor.rig.skirtNodes.length > 0 &&
            rootPt.y >= 0.69 &&
            rootPt.y <= 0.87 &&
            hemRadius > 0.105 &&
            hemRadius < 0.34 &&
            this.actor.cloth.beginSkirtGrab(rootPt)
          ) {
            this.dragMode = 'skirt_pending';
            this.audio.beginDrag(false);
            return;
          }

          // 7. Grab leg with stockings -> StockingHemDrag gesture disambiguation!
          //    - Pull vertically DOWN -> friction cuff roll-down (works on FULL-LENGTH & thigh-high!) + toe take-off!
          //    - Pull SIDEWAYS / outward -> seamless handoff to 120Hz elastic StockingPatch stretch & tear!
          const style = this.state.hosieryIndex >= 0 ? HOSIERY_STYLES[this.state.hosieryIndex] : null;
          const curHem = side > 0 ? this.hemL : this.hemR;
          if (style && curHem > 0.05 && rootPt.y > 0.08 && rootPt.y < Math.min(0.80, curHem + 0.06)) {
            const ax = side * (0.031 + 0.047 * rootPt.y);
            const az = -0.013 + 0.05 * rootPt.y;
            const gripU = ((Math.atan2(rootPt.x - ax, rootPt.z - az) / (Math.PI * 2)) + 1.5) % 1;
            const unshod = side > 0 ? this.actor.footwear.bareLeft : this.actor.footwear.bareRight;
            const nearCuff = (style.hasHem || curHem < style.top - 0.01) && Math.abs(rootPt.y - curHem) < 0.072;

            this.legGrabRoot.copy(rootPt);
            this.legGrabWorld.copy(hit.point);
            this.legGrabNormal.copy(
              hit.face
                ? hit.face.normal.clone().normalize()
                : new THREE.Vector3(rootPt.x - ax, 0, rootPt.z - az).normalize(),
            );
            this.dragSide = side;
            this.dragMode = 'hem';
            const ppm = this.pixelsPerMeterAt(hit.point);
            this.actor.hemDrag.begin(
              side,
              curHem,
              style.top,
              gripU,
              rootPt.y,
              new THREE.Vector2(e.clientX, e.clientY),
              ppm,
              unshod,
              nearCuff,
            );
            this.audio.beginDrag(true);
            return;
          }
        }
      }
      this.dragMode = 'orbit';
    });

    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;

      // Subtle HeadGaze tracking
      const gx = ((lx / rect.width) - 0.5) * 2;
      const gy = ((ly / rect.height) - 0.5) * 2;
      this.actor?.motion.setGaze(gx, gy);

      const dx = e.clientX - this.lastPtr.x;
      const dy = e.clientY - this.lastPtr.y;
      this.lastPtr = { x: e.clientX, y: e.clientY };

      if (this.dragMode === 'orbit') {
        this.targetYaw -= dx * 0.0085;
        this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + dy * 0.0055, -0.42, 0.58);
        el.style.cursor = 'move';
      } else if (this.dragMode === 'shoe_click' && this.actor) {
        // Pulling downward on shoe immediately slips it off; dragging sideways switches to orbit
        const tdx = e.clientX - this.dragStartClient.x;
        const tdy = e.clientY - this.dragStartClient.y;
        if (tdy > 14 && tdy > Math.abs(tdx)) {
          this.setSingleShoeBare(this.dragSide, true);
          this.audio.endDrag(false, true);
          this.dragMode = 'none';
        } else if (Math.abs(tdx) > 14) {
          this.dragMode = 'orbit';
        }
        el.style.cursor = 'grabbing';
      } else if (this.dragMode === 'ribbon' && this.actor) {
        const curWorld = new THREE.Vector3();
        if (this.intersectDragPlane(e.clientX, e.clientY, curWorld)) {
          this.actor.ribbons.drag(curWorld.sub(this.dragStartWorld));
        }
        el.style.cursor = 'grabbing';
      } else if (this.dragMode === 'bodice' && this.actor) {
        const curWorld = new THREE.Vector3();
        if (this.intersectDragPlane(e.clientX, e.clientY, curWorld)) {
          const curRoot = this.actor.root.worldToLocal(curWorld);
          const delta = curRoot.sub(this.dragStartRoot);
          // Add slight forward outward pull proportional to screen movement for tactile feedback
          delta.z += Math.hypot(delta.x, delta.y) * 0.35;
          this.actor.bodice.drag(delta);
          const spd = Math.hypot(dx, dy) / Math.max(1, rect.height) * 20;
          this.audio.updateDrag(spd, 0.3, 1 / 60);
        }
        el.style.cursor = 'grabbing';
      } else if ((this.dragMode === 'skirt_pending' || this.dragMode === 'skirt' || this.dragMode === 'skirt_down') && this.actor) {
        if (this.dragMode === 'skirt_pending') {
          const tdy = e.clientY - this.dragStartClient.y;
          if (Math.abs(tdy) > 5) {
            // Upward drag (tdy < 0) lifts skirt; downward drag (tdy > 0) pulls hem gently down cleanly separated!
            this.dragMode = tdy < 0 ? 'skirt' : 'skirt_down';
          }
        }
        const curWorld = new THREE.Vector3();
        if (this.intersectDragPlane(e.clientX, e.clientY, curWorld)) {
          const curRoot = this.actor.root.worldToLocal(curWorld);
          const delta = curRoot.sub(this.dragStartRoot);
          this.actor.cloth.dragSkirt(delta, this.dragMode === 'skirt_down' ? 'pull_down' : 'lift');
          const spd = Math.hypot(dx, dy) / Math.max(1, rect.height) * 22;
          this.audio.updateDrag(spd, 0.25, 1 / 60);
        }
        el.style.cursor = 'grabbing';
      } else if (this.dragMode === 'hem' && this.actor) {
        const switchToStretch = this.actor.hemDrag.drag(new THREE.Vector2(e.clientX, e.clientY));
        if (switchToStretch) {
          // Seamless handoff to 120Hz elastic StockingPatch stretch & tear!
          const style = HOSIERY_STYLES[this.state.hosieryIndex] ?? HOSIERY_STYLES[0];
          this.dragMode = 'stocking';
          this.actor.cloth.beginStockingPull(this.legGrabRoot, this.legGrabNormal, this.dragSide, style.elasticity);
          const curWorld = new THREE.Vector3();
          if (this.intersectDragPlane(e.clientX, e.clientY, curWorld)) {
            const rootGoal = this.actor.root.worldToLocal(curWorld);
            this.actor.cloth.updateStockingPull(rootGoal);
          }
        } else {
          // If user keeps dragging stocking down past ankle while wearing shoe, auto-kick shoe off so take-off succeeds!
          if (this.actor.hemDrag.consumeAutoUnshoeRequest()) {
            this.setSingleShoeBare(this.dragSide, true);
          }
          const hs = this.actor.hemDrag.getState();
          this.actor.legReaction.pull(this.dragSide, hs.band, hs.legTravel, hs.tension);
          this.audio.updateDrag(hs.slipSpeed * 3.5, hs.tension * 0.65, 1 / 60);
        }
        el.style.cursor = 'grabbing';
      } else if (this.dragMode === 'stocking' && this.actor) {
        const worldGoal = new THREE.Vector3();
        if (this.intersectDragPlane(e.clientX, e.clientY, worldGoal)) {
          const rootGoal = this.actor.root.worldToLocal(worldGoal);
          this.actor.cloth.updateStockingPull(rootGoal);
          const strain = this.actor.cloth.physics.wasm.patch_max_strain();
          const dragDir = rootGoal.clone().sub(this.legGrabRoot);
          this.actor.legReaction.pull(this.dragSide, this.legGrabRoot.y, dragDir, strain);
          const spd = Math.hypot(dx, dy) / Math.max(1, rect.height) * 30;
          this.audio.updateDrag(spd, strain, 1 / 60);
        }
        el.style.cursor = 'grabbing';
      } else if (this.actor) {
        // Native browser cursors (default / pointer / grab) — zero custom fake glove overlay!
        const raycaster = this.makeRaycaster(e.clientX, e.clientY);
        if (
          this.actor.footwear.pickDetachedShoe(raycaster) !== 0 ||
          this.actor.cloth.pickFoldedStocking(raycaster) !== 0
        ) {
          el.style.cursor = 'pointer';
        } else {
          const over = this.raycastActor(e.clientX, e.clientY);
          if (over) {
            const rp = this.actor.root.worldToLocal(over.point.clone());
            const meta = characterMeta(this.actor.id);
            if (rp.y < meta.footwear.cut + 0.015) {
              el.style.cursor = 'pointer';
            } else if (
              (rp.y > 0.08 && rp.y < 0.78) ||
              (this.actor.rig.skirtNodes.length > 0 && rp.y >= 0.69 && rp.y <= 0.87 && Math.hypot(rp.x, rp.z) > 0.105 && Math.hypot(rp.x, rp.z) < 0.34) ||
              this.actor.bodice.computeGrip(rp).lengthSq() > 0.01
            ) {
              el.style.cursor = 'grab';
            } else {
              el.style.cursor = 'default';
            }
          } else {
            el.style.cursor = 'default';
          }
        }
      }
    });

    const finishDrag = () => {
      if (this.dragMode === 'shoe_click' && this.actor) {
        // Crisp single click on shoe -> slip that single shoe off onto floor!
        this.setSingleShoeBare(this.dragSide, true);
        this.audio.endDrag(false, true);
      } else if (this.dragMode === 'stocking' && this.actor) {
        const { torn } = this.actor.cloth.endStockingPull();
        this.actor.legReaction.release(torn);
        this.audio.endDrag(torn);
        this.emitState();
      } else if (this.dragMode === 'hem' && this.actor) {
        this.actor.hemDrag.release(false);
        this.actor.legReaction.release(false);
        this.audio.endDrag(false);
      } else if (this.dragMode === 'bodice' && this.actor) {
        this.actor.bodice.release();
        this.audio.endDrag(false);
      } else if (this.dragMode === 'skirt' || this.dragMode === 'skirt_pending' || this.dragMode === 'skirt_down') {
        this.actor?.cloth.releaseSkirtGrab();
        this.audio.endDrag(false);
      } else if (this.dragMode === 'ribbon' && this.actor) {
        this.actor.ribbons.release();
        this.audio.endDrag(false);
      }
      this.dragMode = 'none';
      el.style.cursor = 'default';
    };

    el.addEventListener('pointerup', finishDrag);
    el.addEventListener('pointercancel', finishDrag);
    el.addEventListener('dblclick', () => this.resetCamera());
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.targetDistance = THREE.MathUtils.clamp(this.targetDistance + e.deltaY * 0.0024, 1.35, 5.6);
      },
      { passive: false },
    );
  }

  private syncLighting(): void {
    const rig = sampleCharacterLight(this.state.lightTime);
    const yawRad = THREE.MathUtils.degToRad(this.state.lightYawDeg + this.state.lightTime * 45);
    const lightDir = new THREE.Vector3(Math.sin(yawRad) * 0.76, 0.56, Math.cos(yawRad) * 0.76).normalize();
    this.pipeline.applyLight(rig, this.state.lightTime, this.elapsed);
    if (this.actor) {
      this.actor.materials.applyLight(rig, lightDir);
      this.actor.footwear.setLightUniforms(
        lightDir,
        rig.colorTone,
        rig.mainLightBrightness,
        this.state.rain.enabled ? this.state.rain.amount : 0,
      );
      this.actor.cloth.setLightDir(lightDir);
    }
  }

  private buildTelemetry(skirtPen: number, activeCapsules: number): TelemetrySnapshot {
    const a = this.actor;
    const fm = a?.motion.getLastFootMetrics() ?? { leftY: 0, rightY: 0, maxPenetration: 0 };
    const clip = a?.motion.getClip() ?? null;
    return {
      characterId: this.state.characterId,
      ready: Boolean(a),
      canonicalBoneCount: a ? Object.keys(a.rig.bones).length : 0,
      skirtNodeCount: a ? a.rig.skirtNodes.length : 0,
      dynamicBoneCount: a ? a.rig.dynamicBones.length : 0,
      ribbonStripCount: a ? a.ribbons.strips.length : 0,
      shoeVertexCount: a ? a.footwear.shoeVertexCount : 0,
      embeddedHoseCount: a ? a.footwear.embeddedHoseCount : 0,
      barefoot: a ? a.footwear.barefoot : false,
      bareLeft: a ? a.footwear.bareLeft : false,
      bareRight: a ? a.footwear.bareRight : false,
      hosieryIndex: this.state.hosieryIndex,
      hemL: this.hemL,
      hemR: this.hemR,
      tearCount: a ? a.cloth.tears.length : 0,
      skirtPinCount: a ? a.cloth.physics.getSkirtPinCount() : 0,
      skirtPenetrations: skirtPen,
      activeCapsules,
      patchActive: a ? a.cloth.patchActive : false,
      bodiceOffsetMag: a
        ? Math.max(a.bodice.uBodiceOffsetL.value.length(), a.bodice.uBodiceOffsetR.value.length())
        : 0,
      activeUltimate: this.ultimateFx.active,
      foldedActive: a ? [a.cloth.foldedActive[0], a.cloth.foldedActive[1]] : [false, false],
      danceId: this.state.danceId,
      danceTime: a ? a.motion.getTime() : 0,
      danceDuration: clip ? clip.duration : 0,
      footLeftY: fm.leftY,
      footRightY: fm.rightY,
      footMaxPenetration: fm.maxPenetration,
      quality: this.state.quality,
      fps: Math.round(this.fps),
    };
  }

  private emitState(): void {
    const snap = this.buildTelemetry(0, 0);
    this.lastTelemetry = snap;
    this.onStateChange?.(
      { ...this.state, rain: { ...this.state.rain }, wind: { ...this.state.wind } },
      snap,
    );
  }

  /** Step simulation deterministically by dt (used both by RAF loop and E2E tests) */
  stepFrame(dt: number): TelemetrySnapshot {
    this.elapsed += dt;

    // Smooth orbit camera
    const camEase = 1 - Math.exp(-12 * dt);
    this.yaw += (this.targetYaw - this.yaw) * camEase;
    this.pitch += (this.targetPitch - this.pitch) * camEase;
    this.distance += (this.targetDistance - this.distance) * camEase;
    this.focusY += (this.targetFocusY - this.focusY) * camEase;

    // Advance 3D HDR Ultimate Skill VFX + camera dolly/shake/flash
    const fxCam = this.ultimateFx.tick(dt);
    const camYaw = this.yaw + fxCam.yawOffset;
    const camDist = Math.max(1.35, this.distance + fxCam.dollyDelta);
    const cp = Math.cos(this.pitch);
    this.pipeline.camera.position.set(
      Math.sin(camYaw) * cp * camDist + fxCam.shakeX,
      this.focusY + Math.sin(this.pitch) * camDist + fxCam.shakeY,
      Math.cos(camYaw) * cp * camDist,
    );
    this.pipeline.camera.lookAt(fxCam.shakeX * 0.5, this.focusY + fxCam.shakeY * 0.5, 0);

    // Impact flash layer for Ultimate VFX
    this.flashOverlay.style.opacity = fxCam.flashAlpha > 0.005 ? fxCam.flashAlpha.toFixed(3) : '0';
    if (fxCam.flashAlpha > 0.005) {
      this.flashOverlay.style.background = `radial-gradient(circle, ${fxCam.flashColor} 0%, transparent 82%)`;
    }

    let skirtPen = 0;
    let activeCapsules = 0;

    if (this.actor) {
      // 1. Footwear slip & independent world floor rigid-body physics
      this.actor.footwear.tick(dt);
      this.actor.materials.uniforms.uShoeParams.value.set(
        this.actor.footwear.progressL,
        this.actor.footwear.progressR,
        0,
        0,
      );

      // 2. Motion Retargeter + Foot IK
      this.actor.motion.update(dt, this.elapsed, this.actor.footwear.heelDrop);

      // 2b. StockingLegReaction (subtle knee bracing & hip yield while pulling stockings/cuffs)
      this.actor.legReaction.apply(dt);

      // 2c. BodiceMotion 120Hz spring pull & passive chest inertia
      this.actor.bodice.tick(dt);
      this.actor.materials.uniforms.uBodiceOffsetL.value.copy(this.actor.bodice.uBodiceOffsetL.value);
      this.actor.materials.uniforms.uBodiceOffsetR.value.copy(this.actor.bodice.uBodiceOffsetR.value);

      // 2d. StockingHemDrag friction cuff roll-down & barefoot toe-clear take-off!
      if (this.actor.hemDrag.isActive && this.state.hosieryIndex >= 0) {
        const band = this.actor.hemDrag.tick(dt);
        const hs = this.actor.hemDrag.getState();
        if (hs.side > 0) this.hemL = band;
        else this.hemR = band;
        const style = HOSIERY_STYLES[this.state.hosieryIndex];
        this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
        this.actor.materials.uniforms.uHoseHemGrip.value.set(
          hs.gripU,
          hs.side,
          hs.localOffset,
          hs.tension,
        );
        const linDye = new THREE.Color().setRGB(...style.dye, THREE.SRGBColorSpace);
        const patTex =
          style.pattern === 5
            ? this.sharedTex.meshKnit
            : style.pattern === 4
              ? this.sharedTex.jacquard
              : this.sharedTex.floral;
        this.actor.footwear.setFootHosePerSide(this.hemL > 0.04, this.hemR > 0.04, linDye, style.density, style, patTex);

        // Pulling past bare toe smoothly detaches stocking into a 3D folded cloth bundle on the floor!
        if (this.actor.hemDrag.didClearToe) {
          this.actor.hemDrag.release(true);
          this.actor.legReaction.release(false);
          if (hs.side > 0) {
            this.hemL = 0;
            this.actor.cloth.dropStockingToFloor(1);
          } else {
            this.hemR = 0;
            this.actor.cloth.dropStockingToFloor(0);
          }
          this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
          this.actor.footwear.setFootHosePerSide(this.hemL > 0.04, this.hemR > 0.04, linDye, style.density, style, patTex);
          this.actor.materials.uniforms.uHoseHemGrip.value.set(0, 0, 0, 0);
          this.audio.endDrag(false, true);
          if (this.dragMode === 'hem') this.dragMode = 'none';
          this.emitState();
        }
      } else {
        this.actor.materials.uniforms.uHoseHemGrip.value.set(0, 0, 0, 0);
      }

      // 3. Update Head-Space SDF axes for authentic ToonFace shading
      const head = this.actor.rig.bones.head;
      if (head) {
        const qHead = head.getWorldQuaternion(new THREE.Quaternion());
        this.actor.materials.uniforms.uHeadForward.value.set(0, 0, 1).applyQuaternion(qHead).normalize();
        this.actor.materials.uniforms.uHeadRight.value.set(1, 0, 0).applyQuaternion(qHead).normalize();
      }

      // 4. Rust/WASM Physics (60Hz Skirt XPBD + Outfit Chains + 120Hz StockingPatch + Folded Cloth)
      const physRes = this.actor.cloth.step(dt, this.elapsed);
      skirtPen = physRes.skirtPenetrations;
      activeCapsules = physRes.activeCapsules;
      this.actor.materials.uniforms.uHosePressure.value.w = this.actor.cloth.patchActive
        ? this.actor.cloth.patchSide
        : 0;

      // 4b. Dedicated 120Hz RibbonSimulation driven by interactive wind + travelling gusts!
      const effWind = this.actor.cloth.getEffectiveWindStrength() + (this.state.rain.enabled ? 0.25 : 0);
      this.actor.ribbons.tick(dt, effWind, this.state.wind.yawDeg);

      // 5. Update Lighting & 3D Rain-on-Body (world rain streaks tilted by wind + body surface splashes!)
      this.syncLighting();
      if (fxCam.bloomBoost > 0.01) {
        this.pipeline.bloomPass.strength = Math.min(0.44, this.pipeline.bloomPass.strength + fxCam.bloomBoost);
      }
      this.actor.materials.applyRain(this.state.rain, this.elapsed);
      this.bodyRain.tick(dt, this.state.rain, this.actor.rig, effWind, this.state.wind.yawDeg);

      // 6. Dance beat audio sync (skip synth drumbeat for silent biomechanical human gait benchmarks!)
      const clip = this.actor.motion.getClip();
      if (clip && clip.source !== 'native-idle' && !clip.id.startsWith('gait-')) {
        this.audio.tickDanceBeat(this.actor.motion.getTime(), clip.bpm, this.state.dancePlaying, clip.id);
      }
    }

    // 7. Multi-pass HDR Render (KnitTransfer RT -> PlanarReflection -> HDR UnrealBloom)
    this.pipeline.render((renderer, camera, rt) => {
      if (this.actor) {
        this.actor.cloth.renderKnitMask(renderer, camera, rt);
        this.actor.materials.uniforms.uKnitTransferSize.value.set(renderer.domElement.width, renderer.domElement.height);
      }
    });

    // 8. Audio tick
    this.audio.tick(dt);

    const snap = this.buildTelemetry(skirtPen, activeCapsules);
    this.lastTelemetry = snap;
    return snap;
  }

  private startLoop(): void {
    const loop = (ts: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = this.lastTs ? Math.min(0.05, Math.max(0.004, (ts - this.lastTs) / 1000)) : 1 / 60;
      this.lastTs = ts;
      this.fps = this.fps * 0.92 + (1 / dt) * 0.08;
      this.stepFrame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposeCurrentActor();
    this.bodyRain.dispose();
    this.ultimateFx.dispose();
    this.flashOverlay.remove();
    this.pipeline.dispose();
    this.audio.dispose();
  }
}

export { CHARACTERS, HOSIERY_STYLES, ULTIMATE_LIST };
export type { UltimateFxId };
