import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  CHARACTERS,
  DEFAULT_RAIN,
  HOSIERY_STYLES,
  characterMeta,
  sampleCharacterLight,
  type CharacterId,
  type QualityMode,
  type RainParams,
  type StanceMode,
  type StudioState,
} from './types.ts';
import { SilkRenderPipeline } from './render/pipeline.ts';
import { SilkWasmPhysics } from './physics/wasm-bridge.ts';
import { buildStandardHumanoidRig, type StandardHumanoidRig } from './rig/humanoid.ts';
import { HumanoidFootIK } from './rig/ik.ts';
import { assembleFootwear, type AssembledFootwear } from './footwear/assembler.ts';
import { upgradeGltfToPureToon, type UpgradedCharacterMaterials } from './shaders/toon-materials.ts';
import { ClothAndStockingSystem } from './physics/cloth-visuals.ts';
import {
  buildAuthenticKeqingIdle,
  buildComplexIdolDance,
  type KeqingIdleCsv,
} from './motion/complex-dance.ts';
import { HumanoidMotionController } from './motion/retargeter.ts';
import type { MotionClip } from './motion/types.ts';
import { parseVmd } from './motion/vmd-parser.ts';
import { parseBvh } from './motion/bvh-parser.ts';
import { PinchGloveOverlay } from './interaction/pinch-glove.ts';
import { SilkFabricAudio } from './interaction/audio.ts';
import { RainOverlay } from './interaction/rain.ts';

export interface ActiveActor {
  id: CharacterId;
  root: THREE.Group;
  rig: StandardHumanoidRig;
  footIK: HumanoidFootIK;
  materials: UpgradedCharacterMaterials;
  footwear: AssembledFootwear;
  cloth: ClothAndStockingSystem;
  motion: HumanoidMotionController;
}

export interface TelemetrySnapshot {
  characterId: CharacterId;
  ready: boolean;
  canonicalBoneCount: number;
  skirtNodeCount: number;
  dynamicBoneCount: number;
  shoeVertexCount: number;
  embeddedHoseCount: number;
  barefoot: boolean;
  hosieryIndex: number;
  hemL: number;
  hemR: number;
  tearCount: number;
  skirtPinCount: number;
  skirtPenetrations: number;
  activeCapsules: number;
  patchActive: boolean;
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
  readonly glove: PinchGloveOverlay;
  readonly audio: SilkFabricAudio;
  readonly rainOverlay: RainOverlay;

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

  // Interactive pointer drag mode
  private dragMode: 'none' | 'orbit' | 'stocking' | 'hem' = 'none';
  private dragSide: -1 | 1 = 1;
  private dragPlane = new THREE.Plane();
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
    barefoot: false,
    stance: 'standing',
    quality: 'studio-ultra',
    whiteOutfit: false,
    lightTime: 0.0,
    lightYawDeg: 22,
    rain: { ...DEFAULT_RAIN },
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
    this.rainOverlay = new RainOverlay(container);
    this.rainOverlay.resize(w, h);
    this.glove = new PinchGloveOverlay(container);
    this.glove.resize(w, h);
    this.audio = new SilkFabricAudio();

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

    // Register built-in complex showcase dance
    const complexDance = buildComplexIdolDance();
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

    const footwear = await assembleFootwear(root, id, materials.uniforms);
    const motion = new HumanoidMotionController(rig, footIK);

    this.actor = { id, root, rig, footIK, materials, footwear, cloth, motion };

    // Apply initial hosiery style & native idle (Keqing gets authentic AttentiveIdle CSV)
    const style = HOSIERY_STYLES[meta.defaultPreset] ?? HOSIERY_STYLES[0];
    this.hemL = style.top;
    this.hemR = style.top;
    materials.applyHosiery(style, this.hemL, this.hemR);
    cloth.applyStyle(style);
    cloth.setShowColliders(this.state.showColliders);

    if (this.state.danceId) {
      const clip = this.findClip(this.state.danceId);
      motion.setClip(clip, true);
    } else if (id === 'keqing') {
      motion.setClip(this.builtinClips.get('keqing-native-idle') ?? null, true);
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
      this.actor.materials.applyHosiery(null, 0, 0);
      this.actor.footwear.setFootSkinTint(false, new THREE.Color(1, 1, 1), 0);
      this.actor.cloth.dropStockingToFloor(0);
      this.actor.cloth.dropStockingToFloor(1);
    } else {
      const style = HOSIERY_STYLES[index] ?? HOSIERY_STYLES[0];
      this.hemL = style.top;
      this.hemR = style.top;
      this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
      this.actor.cloth.applyStyle(style);
      this.actor.cloth.hideFoldedStocking(0);
      this.actor.cloth.hideFoldedStocking(1);
      this.actor.footwear.setFootSkinTint(true, new THREE.Color(...style.dye), style.density);
    }
    this.emitState();
  }

  setHemHeights(left: number, right: number): void {
    this.hemL = Math.max(0, Math.min(0.95, left));
    this.hemR = Math.max(0, Math.min(0.95, right));
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const style = HOSIERY_STYLES[this.state.hosieryIndex];
    this.actor.materials.applyHosiery(style, this.hemL, this.hemR);
    // Slip off below threshold -> spawn 3D folded stocking bundle on floor!
    if (this.hemL <= 0.05 && !this.actor.cloth.foldedActive[1]) {
      this.actor.cloth.dropStockingToFloor(1);
    } else if (this.hemL > 0.1 && this.actor.cloth.foldedActive[1]) {
      this.actor.cloth.hideFoldedStocking(1);
    }
    if (this.hemR <= 0.05 && !this.actor.cloth.foldedActive[0]) {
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
      const idle = this.actor.id === 'keqing' ? this.builtinClips.get('keqing-native-idle') ?? null : null;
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

  pinSkirtHem(): number {
    const slot = this.actor?.cloth.pinSkirtHem() ?? -1;
    if (slot >= 0) this.audio.endDrag(false, true);
    this.emitState();
    return slot;
  }

  clearSkirtPins(): void {
    this.actor?.cloth.clearSkirtPins();
    this.emitState();
  }

  triggerSampleTear(side: -1 | 1 = 1): void {
    if (!this.actor || this.state.hosieryIndex < 0) return;
    const anchor = new THREE.Vector3(side * 0.085, 0.44, 0.075);
    const norm = new THREE.Vector3(side * 0.2, 0, 1).normalize();
    this.actor.cloth.addTear(
      {
        side,
        u: 0.48 + Math.random() * 0.06,
        y: 0.42 + Math.random() * 0.14,
        radiusU: 0.072,
        radiusY: 0.044,
        angle: (Math.random() - 0.5) * 0.4,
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

  // ── Input & Raycasting Interaction ───────────────────────────────────────

  private raycastActor(clientX: number, clientY: number): THREE.Intersection | null {
    if (!this.actor) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.pipeline.camera);
    const hits = raycaster.intersectObjects(this.actor.materials.bodyMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  }

  private bindInputEvents(): void {
    const el = this.canvas;
    const onResize = () => {
      const r = this.container.getBoundingClientRect();
      const w = Math.max(320, r.width);
      const h = Math.max(240, r.height);
      this.pipeline.resize(w, h);
      this.rainOverlay.resize(w, h);
      this.glove.resize(w, h);
    };
    window.addEventListener('resize', onResize);

    el.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      el.setPointerCapture(e.pointerId);
      this.lastPtr = { x: e.clientX, y: e.clientY };

      const hit = this.raycastActor(e.clientX, e.clientY);
      if (hit && this.actor && e.button === 0 && !e.altKey) {
        const rootPt = this.actor.root.worldToLocal(hit.point.clone());
        const side: -1 | 1 = rootPt.x >= 0 ? 1 : -1;
        const style = this.state.hosieryIndex >= 0 ? HOSIERY_STYLES[this.state.hosieryIndex] : null;

        // Check if grabbing legs (hosiery pull or thigh-high hem cuff drag)
        if (style && rootPt.y > 0.14 && rootPt.y < 0.78) {
          const curHem = side > 0 ? this.hemL : this.hemR;
          if (style.hasHem && Math.abs(rootPt.y - curHem) < 0.065) {
            this.dragMode = 'hem';
            this.dragSide = side;
            this.audio.beginDrag(true);
            return;
          }
          const normalRoot = hit.face
            ? hit.face.normal.clone().normalize()
            : new THREE.Vector3(side * 0.25, 0, 1).normalize();
          this.dragMode = 'stocking';
          this.dragSide = side;
          const camDir = new THREE.Vector3();
          this.pipeline.camera.getWorldDirection(camDir);
          this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
          this.actor.cloth.beginStockingPull(rootPt, normalRoot, side, style.elasticity);
          this.audio.beginDrag(true);
          return;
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
        this.glove.setPointer(lx, ly, false, false, rect.width);
      } else if (this.dragMode === 'stocking' && this.actor) {
        const ndc = new THREE.Vector2((lx / rect.width) * 2 - 1, -(ly / rect.height) * 2 + 1);
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(ndc, this.pipeline.camera);
        const worldGoal = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(this.dragPlane, worldGoal)) {
          const rootGoal = this.actor.root.worldToLocal(worldGoal);
          this.actor.cloth.updateStockingPull(rootGoal);
          const spd = Math.hypot(dx, dy) / Math.max(1, rect.height) * 30;
          this.audio.updateDrag(spd, this.actor.cloth.physics.wasm.patch_max_strain(), 1 / 60);
        }
        this.glove.setPointer(lx, ly, true, true, rect.width);
      } else if (this.dragMode === 'hem' && this.actor) {
        const deltaH = -dy / Math.max(200, rect.height) * 0.95;
        if (this.dragSide > 0) this.setHemHeights(this.hemL + deltaH, this.hemR);
        else this.setHemHeights(this.hemL, this.hemR + deltaH);
        this.glove.setPointer(lx, ly, true, true, rect.width);
      } else {
        const over = this.raycastActor(e.clientX, e.clientY);
        const isLeg = over && this.actor && this.actor.root.worldToLocal(over.point.clone()).y < 0.78;
        this.glove.setPointer(lx, ly, Boolean(isLeg), false, rect.width);
      }
    });

    const finishDrag = () => {
      if (this.dragMode === 'stocking' && this.actor) {
        const { torn } = this.actor.cloth.endStockingPull();
        this.audio.endDrag(torn);
        this.emitState();
      } else if (this.dragMode === 'hem') {
        this.audio.endDrag(false);
      }
      this.dragMode = 'none';
      const rect = el.getBoundingClientRect();
      this.glove.setPointer(this.lastPtr.x - rect.left, this.lastPtr.y - rect.top, false, false, rect.width);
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
      shoeVertexCount: a ? a.footwear.shoeVertexCount : 0,
      embeddedHoseCount: a ? a.footwear.embeddedHoseCount : 0,
      barefoot: a ? a.footwear.barefoot : false,
      hosieryIndex: this.state.hosieryIndex,
      hemL: this.hemL,
      hemR: this.hemR,
      tearCount: a ? a.cloth.tears.length : 0,
      skirtPinCount: a ? a.cloth.physics.getSkirtPinCount() : 0,
      skirtPenetrations: skirtPen,
      activeCapsules,
      patchActive: a ? a.cloth.patchActive : false,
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
    this.onStateChange?.({ ...this.state, rain: { ...this.state.rain } }, snap);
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

    const cp = Math.cos(this.pitch);
    this.pipeline.camera.position.set(
      Math.sin(this.yaw) * cp * this.distance,
      this.focusY + Math.sin(this.pitch) * this.distance,
      Math.cos(this.yaw) * cp * this.distance,
    );
    this.pipeline.camera.lookAt(0, this.focusY, 0);

    let skirtPen = 0;
    let activeCapsules = 0;

    if (this.actor) {
      // 1. Footwear slip animation
      this.actor.footwear.tick(dt);
      this.actor.materials.uniforms.uShoeParams.value.set(
        this.actor.footwear.progressL,
        this.actor.footwear.progressR,
        0,
        0,
      );

      // 2. Motion Retargeter + Foot IK
      this.actor.motion.update(dt, this.elapsed, this.actor.footwear.heelDrop);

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
      this.actor.materials.uniforms.uHosePressure.value.w = this.actor.cloth.patchActive ? 1 : 0;

      // 5. Update Lighting & Rain
      this.syncLighting();
      this.actor.materials.applyRain(this.state.rain, this.elapsed);

      // 6. Dance beat audio sync
      const clip = this.actor.motion.getClip();
      if (clip && clip.source !== 'native-idle') {
        this.audio.tickDanceBeat(this.actor.motion.getTime(), clip.bpm, this.state.dancePlaying);
      }
    }

    // 7. Multi-pass HDR Render (KnitTransfer RT -> PlanarReflection -> HDR UnrealBloom)
    this.pipeline.render((renderer, camera, rt) => {
      if (this.actor) {
        this.actor.cloth.renderKnitMask(renderer, camera, rt);
        this.actor.materials.uniforms.uKnitTransferSize.value.set(renderer.domElement.width, renderer.domElement.height);
      }
    });

    // 8. 2D Overlays & Audio
    this.rainOverlay.tick(dt, this.elapsed, this.state.rain);
    this.glove.tick(dt, this.container.clientHeight || 720);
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
    this.pipeline.dispose();
    this.glove.dispose();
    this.rainOverlay.dispose();
    this.audio.dispose();
  }
}

export { CHARACTERS, HOSIERY_STYLES };
