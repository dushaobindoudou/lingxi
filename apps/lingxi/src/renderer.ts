// Renderer module (docs/05-technical-architecture.md). Owns the Three.js scene and
// the currently-mounted model; knows nothing about the desktop host or the life
// engine's decision-making, only the `Renderer` contract's render/hitTest/resize shape.
//
// Composition, in the order a frame is assembled:
//   1. bodyController.reset()  - every node back to its authored rest transform
//   2. idleAnimator            - the involuntary baseline (breath, blink, tail, gait)
//   3. expression rig offsets  - ears and head tilt implied by the current face
//   4. director -> offsets     - the chosen action clip, crossfaded
//   5. bodyController.apply()  - additive channels, pose expansion, paw IK, ground contact
//   6. placement               - screen position and facing, applied last because reset()
//                                zeroes the root transform
import * as THREE from 'three';
import type { Renderer, RendererCapabilities } from '../../../packages/desktop-host-contract/index.d.ts';
import { buildRig, type Rig, type SkeletonData } from './rig/skeleton.ts';
import skeletonData from './data/skeleton.json';
import catalogue from './data/skins.json';
import { refineSkeleton } from './rig/anatomy.ts';
import { paintSkin, paintFace, setExpressions, resetExpressions, expressions, DEFAULT_FACE_GEOMETRY, type ArtSkin, type FaceGeometry, type FaceState } from './rig/art.ts';
import { loadCustomAssets, type CustomAssetPayload, type CustomSkin } from './rig/custom-assets.ts';
import { POSES } from './anim/poses.ts';
import { createBodyController } from './anim/body-controller.ts';
import { createDirector } from './anim/director.ts';
import { createIdleAnimator } from './anim/idle.ts';
import { createBodyFlex } from './anim/body-flex.ts';
import { CAMERA_PRESETS, DEFAULT_CAMERA_ID, AUTO_CAMERA_FOR_STATE, CAMERA_HEAD_PITCH, cameraPreset } from './rig/cameras.ts';
import { createToyProp, type ToyKind, type ToyProp } from './rig/toys.ts';
import { createRealisticYarn } from './realistic-yarn.ts';
import { createVoxelPettingProbe } from './rig/petting.ts';
import { createToyInteractionProbe } from './rig/toy-contact.ts';
import { mergeBody, type MergedBody } from './rig/merged-body.ts';
import { mountStylizedCat, type StylizedCatMount } from './rig/stylized-cat.ts';
import { ACCESSORIES, DEFAULT_ACCESSORY_ID, normalizeAccessoryId, type AccessoryId } from './rig/stylized-accessories.ts';

export { CAMERA_PRESETS, DEFAULT_CAMERA_ID, type CameraPreset } from './rig/cameras.ts';

/** Refined proportions: boxes overlap at the bending joints so the torso reads as one soft
 *  body instead of a chain of separate blocks. Same joint topology, so every clip and pose
 *  authored against the base skeleton still applies. */
const SKELETON = refineSkeleton(skeletonData as unknown as SkeletonData);
const BUILT_IN_SKINS = catalogue as ArtSkin[];
/** Built-ins plus whatever the user's skins.json adds; a custom skin with a built-in id wins. */
let SKINS: CustomSkin[] = BUILT_IN_SKINS as CustomSkin[];
/**
 * Which capability lists the user has replaced, and which ids within them came from the user.
 *
 * Reported alongside the lists themselves so an agent can tell its own additions from the
 * built-ins. This matters more than it looks: actions.json and expressions.json are replaced
 * WHOLESALE, so an agent that wants to tweak one built-in clip has to know whether the user has
 * already edited that file - otherwise "add my clip" silently discards everything they wrote.
 */
const BUILT_IN_ACTION_IDS = new Set<string>();
const BUILT_IN_EXPRESSION_NAMES = new Set<string>();
const BUILT_IN_SKIN_IDS = new Set((BUILT_IN_SKINS as CustomSkin[]).map((entry) => entry.id));
let assetSources = {
  actions: 'builtin', expressions: 'builtin', skins: 'builtin', bubble: 'builtin', face: 'builtin',
};
/**
 * Where the eyes, nose, mouth and whiskers sit. Replaceable via assets/face.json.
 * Named `faceLayout` rather than `faceGeometry` because that name is already taken by the
 * THREE.PlaneGeometry the face decal is drawn on - two very different meanings of "geometry".
 */
let faceLayout: FaceGeometry = DEFAULT_FACE_GEOMETRY;
let lastAssetLoadAt: number | null = null;
let lastAssetErrors: string[] = [];
/** Built-ins in the custom actions.json that were stale, unedited copies and now play as bundled. */
let lastUpgradedActions: string[] = [];
export const DEFAULT_SKIN_ID = 'honey-mittens';

/** Ear pose implied by each expression's ear layer, in radians. */
const EAR_ANGLE: Record<FaceState['ear'], number> = {
  neutral: 0,
  forward: 0.13,
  airplane: 0.8,
  back: -0.48,
};

/** The face boxes the rig still carries. The painted decal replaces all of them, so their
 *  meshes are hidden - the pivots stay, because the idle animator still drives them. */
const FACE_BOX = /^(eye|pupil|brow|nose|mouth|whisker|jaw|tongue)/;

export function listSkins(): readonly ArtSkin[] {
  return SKINS;
}

export interface KittenMotionTelemetry {
  walkAmount: number;
  gaitCycles: number;
  speed: number;
  turnRate: number;
}

export interface ThreeRendererOptions {
  /** Retarget the director's sampled channels to an external coat. Keep the
   * host skeleton for contacts, the toy simulation and staged performances. */
  driveKitten?: (
    frame: import('./anim/director.ts').DirectorFrame,
    walking: boolean,
    motion: KittenMotionTelemetry,
  ) => void;
  /**
   * Size the canvas to the cat instead of the whole frame, and move it with the cat. For the
   * desktop companion, whose frame is the entire screen - see fitCanvasToFrame. Off by default:
   * the dev probes read the full canvas.
   */
  fitCanvasToCat?: boolean;
  /**
   * Draw the body as one call (rig/merged-body.ts). On by default; off only to give
   * probe-fit.html the old per-box picture to compare against.
   */
  mergeBody?: boolean;
  /**
   * Visual look mounted on the shared skeleton:
   * - 'voxel' (default): classic Minecraft-style crisp block cat
   * - 'stylized': sculpted plush 3D kitten with painterly soft-fur coat, luminous 512px eyes & wearable accessories
   */
  look?: 'voxel' | 'stylized';
}

export function createThreeRenderer(options: ThreeRendererOptions = {}): Renderer {
  const scene = new THREE.Scene();
  // Clip planes deliberately enormous and symmetric about the camera, INCLUDING a negative
  // near. An orthographic projection has no divide-by-depth, so "near" is only a clip test,
  // and a camera that clips nothing is exactly what this scene wants: the cat travels along
  // world Z to cover the screen's full vertical range, and how much depth that consumes
  // depends entirely on the tilt. The old 0.1..10 range is why the tilt used to be locked
  // near-overhead - at a shallow angle the bottom of the screen mapped behind the camera
  // ("下边界会消失") and the top ran into `far` ("上边界有个 gap"). With this range every
  // elevation from level to straight-down is safe, so the angle becomes a free design choice.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -200, 200);

  // Orthographic: the camera's distance from the subject changes nothing about apparent size,
  // so this is just a number big enough to sit clear of the model.
  const CAMERA_DISTANCE = 6;

  // The ground-plane (world y=0) basis the tilted camera actually sees, derived from its real
  // position/lookAt rather than assumed - see the worldPerPixelX/Z comment in applyFrustum for
  // why this matters. `groundRight`/`groundUp` are the world-space directions that move the
  // projected image purely right and purely up, restricted to travel *on the ground plane*
  // (the cat's y stays fixed - only x/z ever change). Recomputed on every angle change, since
  // that is precisely what changes them.
  const camForward = new THREE.Vector3();
  const groundRight = new THREE.Vector3();
  const groundUp = new THREE.Vector3();

  /** Point the camera at `elevationDeg` above the ground plane and rebuild everything derived
   *  from its orientation. Cheap enough to call every frame during an angle transition. */
  function applyCameraAngle(elevationDeg: number, lookAtY: number) {
    // Negative elevations are allowed - that is the whole point of the 仰视 preset, a camera
    // below the cat's eye line tilted up at it. Only the band around zero is excluded, where
    // the ground plane goes exactly edge-on and the pixel->ground mapping diverges.
    const safe = THREE.MathUtils.clamp(elevationDeg, -35, 88);
    const elevation = THREE.MathUtils.degToRad(Math.abs(safe) < 5 ? Math.sign(safe || 1) * 5 : safe);
    camera.position.set(0, lookAtY + Math.sin(elevation) * CAMERA_DISTANCE, Math.cos(elevation) * CAMERA_DISTANCE);
    camera.lookAt(0, lookAtY, 0);
    camera.updateMatrixWorld(true);
    camForward.set(0, lookAtY, 0).sub(camera.position).normalize();
    groundRight.crossVectors(camForward, new THREE.Vector3(0, 1, 0)).normalize();
    groundUp.crossVectors(groundRight, camForward); // cross of two orthonormal unit vectors: already unit length
    applyFrustum();
  }

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // GPU resets happen (driver update, VM migration, macOS killing the context). Without a
  // handler the lost event spews three.js errors every frame and the canvas freezes on the
  // last frame; with preventDefault, three.js re-initialises on restore and we simply stop
  // presenting until then. Nothing about the scene graph changes, so the cat comes back
  // mid-pose and the loop never notices beyond a pause.
  let contextLost = false;
  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    console.warn('[lingxi-desktop] WebGL context lost; pausing rendering until it is restored');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    console.warn('[lingxi-desktop] WebGL context restored');
  });

  const isStylized = options.look === 'stylized';
  if (isStylized) {
    scene.add(new THREE.HemisphereLight(0xfff9f0, 0x9b8272, 1.38));
    scene.add(new THREE.AmbientLight(0xfff5e8, 0.42));
    const key = new THREE.DirectionalLight(0xfffaf2, 0.96);
    key.position.set(-1.3, 2.2, 2.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffe7cf, 0.56);
    rim.position.set(1.8, 1.4, -1.6);
    scene.add(rim);
  } else {
    scene.add(new THREE.HemisphereLight(0xfff3e0, 0x3a2e26, 1.1));
    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.0);
    key.position.set(-1.2, 2, 1.5);
    scene.add(key);
  }

  // World units per voxel. The rig is authored at ~40 units nose-to-tail; the scene's
  // frustum is sized in the ~2.6-unit range, so it needs bringing down to scene scale.
  const VOXEL_TO_WORLD = 0.055;

  // --- contact shadow --------------------------------------------------------------------
  // A soft dark patch on the ground under the cat. There is no lighting-based shadow here (no
  // shadow map, and no floor to catch one), and without SOMETHING on the ground a 3D character
  // over a transparent desktop has nothing to sit on - it reads as a sticker floating over the
  // wallpaper. This is the cheapest cue that says "this is standing on a surface", and it is
  // also what makes a jump or a rear-up read as leaving the ground, because it shrinks and
  // fades as the body rises.
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  {
    const ctx = shadowCanvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    if (isStylized) {
      gradient.addColorStop(0, 'rgba(66,46,34,0.28)');
      gradient.addColorStop(0.55, 'rgba(66,46,34,0.12)');
      gradient.addColorStop(1, 'rgba(66,46,34,0)');
    } else {
      gradient.addColorStop(0, 'rgba(0,0,0,0.42)');
      gradient.addColorStop(0.55, 'rgba(0,0,0,0.20)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);

  // --- the mounted cat: rig + painted body atlas + painted face decal -------------------
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = faceCanvas.height = 256;
  const faceTexture = new THREE.CanvasTexture(faceCanvas);
  faceTexture.colorSpace = THREE.SRGBColorSpace;
  faceTexture.generateMipmaps = false;
  faceTexture.minFilter = faceTexture.magFilter = THREE.LinearFilter;

  const defaultSkin = isStylized ? 'lingxi-tabby' : DEFAULT_SKIN_ID;
  let skin: CustomSkin = SKINS.find((s) => s.id === defaultSkin) ?? SKINS[0];
  let accessoryId: AccessoryId = DEFAULT_ACCESSORY_ID;
  let stylizedCat: StylizedCatMount | null = null;
  let faceLookX = 0;
  let faceLookY = 0;
  let faceWarmth = 0;
  let lastStylizedLookKey = '';
  let lastFrame: ReturnType<ReturnType<typeof createDirector>['update']> | null = null;
  let rig!: Rig;
  let pettingProbe: ReturnType<typeof createVoxelPettingProbe> | null = null;
  let bodyTexture!: THREE.CanvasTexture;
  let bodyMaterial!: THREE.MeshStandardMaterial;
  let faceMaterial!: THREE.MeshBasicMaterial;
  let faceGeometry!: THREE.PlaneGeometry;
  let faceDecal!: THREE.Mesh;
  let bodyController!: ReturnType<typeof createBodyController>;
  /** The whole body as one draw call - see rig/merged-body.ts. Rebuilt with the rig. */
  let mergedBody: MergedBody | null = null;

  // Rebuilt with the rig, because the gait measures its stride off the rig's actual bone
  // lengths - a skin with different proportions gets a stride that suits it.
  let idleAnimator!: ReturnType<typeof createIdleAnimator>;
  const bodyFlex = createBodyFlex();
  const nodeIds = SKELETON.nodes.map((node) => node.id);
  let director = createDirector(nodeIds);
  // Recorded HERE, at construction, from the bundled library - NOT lazily on the first
  // describeCapabilities() call. Custom assets are loaded during startup, before anything asks
  // for capabilities, so a lazy seed would sample the already-merged list and label every one
  // of the user's own clips "builtin" - which is precisely the distinction this exists to draw.
  for (const action of director.actions) BUILT_IN_ACTION_IDS.add(action.id);
  for (const name of director.expressionNames) BUILT_IN_EXPRESSION_NAMES.add(name);
  // A hand-drawn face sheet, if the active theme supplies one. Replaces the procedural face
  // painter entirely for that theme.
  let faceSheetImage: HTMLImageElement | null = null;
  let faceSheet: CustomSkin['faceSheet'] | null = null;

  /**
   * The cat's rest-pose bounding box in voxels, refreshed by mountSkin because a custom skin can
   * change the proportions. screenExtent() projects it; declared up here because mountSkin runs
   * during construction, before the rest of the renderer's state exists.
   */
  const restBox = new THREE.Box3();
  let toyInteractionProbe: ReturnType<typeof createToyInteractionProbe> | null = null;

  // Bumped on every mountSkin. The texture loads below resolve ASYNCHRONOUSLY, and a quick
  // theme switch meant the first mount's onload could fire after the second mount had
  // replaced bodyTexture - painting the old skin's bitmap onto the new skin's canvas, which
  // then sat there until something else happened to repaint. Each load checks the epoch
  // before it touches anything, so a load from a superseded mount is a no-op.
  let mountEpoch = 0;

  function mountSkin(next: CustomSkin) {
    const epoch = ++mountEpoch;
    if (rig) {
      stylizedCat?.dispose();
      stylizedCat = null;
      mergedBody?.dispose();
      mergedBody = null;
      scene.remove(rig.root);
      rig.dispose();
      bodyTexture.dispose();
      bodyMaterial.dispose();
      faceMaterial.dispose();
      faceGeometry.dispose();
    }
    skin = next;
    rig = buildRig(skin, SKELETON);
    scene.add(rig.root);
    rig.root.scale.setScalar(effectiveScale());

    // A theme may ship a hand-painted atlas instead of the generated one. Drawn onto the same
    // canvas the generator would have used, so everything downstream is unchanged.
    const atlas = paintSkin(SKELETON.nodes, skin);
    const custom = next as CustomSkin;
    if (custom.bodyTexture) {
      const image = new Image();
      image.onload = () => {
        if (epoch !== mountEpoch) return; // a newer mount owns the canvas now
        const ctx = atlas.canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, atlas.canvas.width, atlas.canvas.height);
        ctx.drawImage(image, 0, 0, atlas.canvas.width, atlas.canvas.height);
        bodyTexture.needsUpdate = true;
      };
      image.src = custom.bodyTexture.src;
    }
    faceSheet = custom.faceSheet ?? null;
    faceSheetImage = null;
    if (faceSheet) {
      const image = new Image();
      image.onload = () => {
        if (epoch !== mountEpoch) return; // a newer mount owns the face
        faceSheetImage = image;
        repaintFace();
      };
      image.src = faceSheet.src;
    }
    bodyTexture = new THREE.CanvasTexture(atlas.canvas);
    bodyTexture.colorSpace = THREE.SRGBColorSpace;
    bodyTexture.magFilter = bodyTexture.minFilter = THREE.NearestFilter;
    bodyTexture.generateMipmaps = false;
    bodyMaterial = new THREE.MeshStandardMaterial({ map: bodyTexture, roughness: 1, metalness: 0 });
    rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.material = bodyMaterial;
    });
    for (const node of SKELETON.nodes) {
      if (!FACE_BOX.test(node.id) && !skin.hiddenNodes?.includes(node.id)) continue;
      for (const child of rig.node(node.id).children) {
        if (child instanceof THREE.Mesh) child.visible = false;
      }
    }

    const headSpec = SKELETON.nodes.find((node) => node.id === 'head')!;
    const [hx, hy, hz] = headSpec.box.size;
    faceGeometry = new THREE.PlaneGeometry(hx, hy);
    // depthWrite off + a polygon offset so the decal never z-fights the head box it sits on.
    faceMaterial = new THREE.MeshBasicMaterial({
      map: faceTexture, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const faceMesh = new THREE.Mesh(faceGeometry, faceMaterial);
    faceMesh.position.set(headSpec.box.offset[0], headSpec.box.offset[1], headSpec.box.offset[2] + hz / 2 + 0.025);
    rig.node('head').add(faceMesh);
    faceDecal = faceMesh;
    if (isStylized) {
      faceDecal.visible = false;
      stylizedCat = mountStylizedCat(scene, rig, SKELETON, skin, accessoryId);
    }

    pettingProbe = createVoxelPettingProbe(rig.root);
    bodyController = createBodyController(rig, SKELETON);
    toyInteractionProbe = createToyInteractionProbe(rig, {
      scale: () => VOXEL_TO_WORLD * modelScale,
      prop: () => ({ kind: toyKind, prop: toyProp }),
      place: (point, height) => screenToWorld(point.x, point.y, height),
      project: point => {
        const p = point.clone().project(camera);
        return { x: (p.x + 1) * width / 2, y: (1 - p.y) * height / 2 };
      },
    });
    idleAnimator = createIdleAnimator(rig);
    // The rest-pose extent for screenExtent(). Captured here because it depends on the skin's
    // proportions, which a custom theme can change.
    //
    // Measured with the root's transform neutralised, because Box3.expandByObject reads WORLD
    // matrices: leaving the root scaled would bake effectiveScale() into the box, and then
    // screenExtent would apply that scale a second time. Neutralising keeps the box in the rig's
    // own voxel units, which is the one unit that does not change when the user resizes the cat.
    bodyController.reset();
    const keepScale = rig.root.scale.clone();
    const keepPosition = rig.root.position.clone();
    const keepQuaternion = rig.root.quaternion.clone();
    rig.root.scale.setScalar(1);
    rig.root.position.set(0, 0, 0);
    rig.root.quaternion.identity();
    rig.root.updateMatrixWorld(true);
    restBox.makeEmpty();
    rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh && object.visible) restBox.expandByObject(object);
    });
    rig.root.scale.copy(keepScale);
    rig.root.position.copy(keepPosition);
    rig.root.quaternion.copy(keepQuaternion);
    rig.root.updateMatrixWorld(true);
    // Last, once every box that is going to be hidden has been: only what is drawn is merged.
    if (!isStylized && !options.driveKitten && options.mergeBody !== false) {
      mergedBody = mergeBody(rig.root, bodyMaterial);
      scene.add(mergedBody.mesh);
    }
    lastFrame = director.update(0, 'idle', false);
    repaintFace();
  }

  /** Draw the face - either the procedural painter, or a cell of the theme's own face sheet. */
  function repaintFace() {
    if (!lastFrame) return;
    if (stylizedCat) {
      stylizedCat.paintFace(lastFrame.face, lastFrame.blink, {
        lookX: faceLookX,
        lookY: faceLookY,
        warmth: faceWarmth,
      });
      return;
    }
    if (faceSheet && faceSheetImage) {
      const ctx = faceCanvas.getContext('2d')!;
      const cell = faceSheet.cells[lastFrame.expressionName] ?? faceSheet.fallback;
      const cw = faceSheetImage.width / faceSheet.columns;
      const ch = faceSheetImage.height / faceSheet.rows;
      const sx = (cell % faceSheet.columns) * cw;
      const sy = Math.floor(cell / faceSheet.columns) * ch;
      ctx.clearRect(0, 0, faceCanvas.width, faceCanvas.height);
      ctx.drawImage(faceSheetImage, sx, sy, cw, ch, 0, 0, faceCanvas.width, faceCanvas.height);
    } else {
      paintFace(faceCanvas, skin, lastFrame.face, lastFrame.blink, faceLayout);
    }
    faceTexture.needsUpdate = true;
  }

  let container: HTMLElement | null = null;
  let width = 1;
  let height = 1;
  let elapsed = 0;
  let modelScale = 1;
  let gaitPhase = 0;
  let lastPosition: { x: number; y: number } | null = null;
  let facingAngle = 0; // rotation.y the body is currently holding/turning toward (rig faces +Z)
  let headYaw = 0; // local head turn beyond the body's own facing, toward the cursor
  let earAngle = 0;
  let headTilt = 0;
  // Low-passed velocity in logical px/s. Facing is derived from THIS, never from a single
  // frame's delta - see the FACING_* constants.
  let velocityX = 0;
  let velocityY = 0;
  let walkBlend = 0; // eased 0..1 version of "is walking", so the gait fades instead of popping
  let settledSince: number | null = null; // when the cat last stopped, for the turn-to-face delay
  let bodyYaw = 0; // the hips' yaw; the spine curve in bodyFlex is layered on top of it
  let cameraHeadPitch = 0; // chin lift that belongs to the current camera preset
  let groundedRootY = 0; // lowest root height seen - the reference for 'is it airborne'
  let lastLoadedBubbleStyle: Record<string, unknown> | null = null;

  // The currently-mounted toy prop, if any. Kept in the same scene and scaled with the cat, so
  // a toy is always the right size relative to it at every size preset.
  let toyProp: ToyProp | null = null;
  let toyKind: ToyKind | null = null;

  // --- performance zoom -----------------------------------------------------------------
  // A multiplier on top of the user's own size preset, used only by scripted performances to
  // sell depth: the cat starts small and far up the screen, and swells as it charges the
  // "lens" ("你可以把屏幕当做是一个镜头，你从远处跑过来越来越大做完动作再回去").
  //
  // It has to be scale rather than camera distance because the camera is ORTHOGRAPHIC - moving
  // an ortho camera closer changes nothing at all about apparent size. Switching to a
  // perspective camera for the duration would be the other option and is much worse: the
  // entire pixel->ground-plane mapping this file is built on (worldPerPixelX/Z) assumes no
  // perspective divide, so the cat's screen position would jump the instant the projection
  // changed. Scaling the model leaves that mapping exactly intact.
  //
  // Separate from `modelScale` on purpose: a performance must never overwrite the size the
  // user picked in the tray - it takes the body over for a few seconds and hands it back.
  //
  // ABSOLUTE, not a multiple of the user's size. It used to multiply, which meant the same
  // performance was a tiny wiggle at 0.25 and filled the screen at 1.4 - the drama depended
  // entirely on a setting that has nothing to do with the performance. A set piece is a set
  // piece: it should travel from wherever the cat happens to be sized, out to the size the
  // choreography was designed for, and back again.
  let performanceScale: number | null = null; // null = not performing; follow the user's size
  let performanceScaleTarget = 1;
  let performanceScaleTau = 0.5; // seconds; the ease time constant
  /** True while easing back to the user's size at the end of a performance. */
  let performanceReleasing = false;

  /**
   * How much the UPPER body should twist back toward the viewer, given where the hips point.
   *
   * This used to rotate the root instead, and that was a real regression: the legs stride along
   * the body's own forward axis, so turning the whole body away from the direction of travel
   * makes the cat crab sideways - up to 64% of its speed when walking directly away, which is
   * foot sliding by another name and was spotted immediately. The hips and legs must point
   * exactly where the cat is going; presenting the face is the spine and neck's job, which is
   * also how an actual cat looks back over its shoulder.
   */
  function presentationTwist(bodyYaw: number) {
    const magnitude = Math.abs(bodyYaw);
    if (magnitude <= PRESENT_FROM) return 0;
    const past = Math.min(1, (magnitude - PRESENT_FROM) / (Math.PI - PRESENT_FROM));
    return -Math.sign(bodyYaw) * past * PRESENT_MAX_TWIST;
  }

  /**
   * How far the drawn body reaches from its anchor at a given scale, in screen pixels.
   *
   * Measured from the rig's rest bounding box rather than the live pose: margins should not
   * twitch because the cat happened to be mid-stretch when they were recomputed.
   */
  function measureExtent(scale: number) {
    const anchor = screenToWorld(width / 2, height / 2, 0).clone();
    const project = (world: THREE.Vector3) => {
      const p = world.clone().project(camera);
      return { x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height };
    };
    const base = project(anchor);
    const corners: { x: number; y: number }[] = [];
    for (const dy of [restBox.min.y, restBox.max.y]) {
      for (const dx of [restBox.min.x, restBox.max.x]) {
        for (const dz of [restBox.min.z, restBox.max.z]) {
          corners.push(
            project(new THREE.Vector3(anchor.x + dx * scale, dy * scale, anchor.z + dz * scale)),
          );
        }
      }
    }
    return {
      above: Math.max(0, base.y - Math.min(...corners.map((c) => c.y))),
      below: Math.max(0, Math.max(...corners.map((c) => c.y)) - base.y),
      halfWidth: Math.max(...corners.map((c) => Math.abs(c.x - base.x))),
    };
  }

  /**
   * What `modelScale` has to be for the cat's body to fill `fraction` of the viewport height.
   *
   * Solved from the rest box through the live camera, so it accounts for the angle (an overhead
   * camera foreshortens the body to two thirds of what eye-level shows) and for whatever skin is
   * mounted. Clamped to something a screen can hold: asking for 1.4 would be asking for a cat
   * taller than the display, which is how the head ended up off the top.
   */
  function scaleForHeightFraction(fraction: number) {
    const wanted = Math.max(0.05, Math.min(0.92, fraction));
    // Measure the body at scale 1 and scale linearly - orthographic projection is linear in the
    // model's size, so one measurement is enough.
    const probe = measureExtent(VOXEL_TO_WORLD);
    const heightAtOne = probe.above + probe.below;
    if (!(heightAtOne > 0)) return modelScale;
    return Math.max(0.15, Math.min(6, (wanted * height) / heightAtOne));
  }

  /** The scalar actually applied to the rig: the user's size, or a performance's own. */
  function effectiveScale() {
    return VOXEL_TO_WORLD * (performanceScale ?? modelScale);
  }

  let cameraId = DEFAULT_CAMERA_ID;
  let cameraElevation = cameraPreset(DEFAULT_CAMERA_ID).elevationDeg;
  let cameraLookAtY = cameraPreset(DEFAULT_CAMERA_ID).lookAtY;

  mountSkin(skin);

  // --- stride --------------------------------------------------------------------------
  // The gait owns its own stride (gait.ts derives it from the rig's real bone lengths), and the
  // odometer below measures ground covered in WORLD units, not screen pixels. That distinction
  // matters: the camera is tilted, so a pixel of vertical screen travel is ~2.5x more ground
  // than a pixel of horizontal travel. Counting screen pixels made the legs cycle at the wrong
  // rate for any direction other than sideways, which is the "the legs have nothing to do with
  // the distance covered" complaint ("走路的距离和腿不是很协调") - worst, as reported, when
  // moving diagonally. Counting real ground distance is correct by construction at every angle,
  // every zoom and every size preset.
  // Never let the clickable/draggable region shrink below this, even at the smallest tray
  // size preset (0.25x) - a hit target that shrinks proportionally with visual scale becomes
  // impractically small to grab (reported as "拖拽也有问题不是很灵敏").
  const MIN_HIT_RADIUS_PX = 40;
  // How far the body may yaw away from "square to the viewer". The cat is a desktop pet seen
  // on a flat screen: if it ever turns past profile the face - the entire expressive surface,
  // and the whole point of the face decal - is pointing at the wallpaper. See the fold in
  // render() for how rear-facing travel directions get mirrored into this range.
  const MAX_FACING_YAW = Math.PI * 0.42;
  // The one exception: the potty set pieces (fx/performances.ts) are aimed AT the viewer, so for
  // their clips the cat turns its rump to the screen and looks back over its shoulder. Without
  // this the cat squatted facing the viewer and the stream and the drop came out of its chest.
  // Same staging as the realistic renderer's ACTION_STAGING; ground-plane yaw, 0 faces the viewer.
  const POTTY_STAGING: Record<string, number> = {
    'potty-poop': Math.PI - 0.85,
    'potty-pee': Math.PI - 0.5,
  };

  // --- facing stability -----------------------------------------------------------------
  // Facing used to be read straight off one frame's position delta. At 60fps a wandering cat
  // moves ~1.5 logical px per frame, so the "direction" that delta describes is mostly
  // rounding noise, and any hesitation in the behavior layer (see life-engine's
  // avoidRetargetCooldownMs) turned into the body snapping to a new heading every frame -
  // the shaking the whole thing was reported for ("一直晃眼都要瞎了"). Three guards, in order:
  /** Time constant of the velocity low-pass, in seconds. Averages roughly this long a window
   *  of travel, so a heading needs sustained movement - not one frame - to exist at all. */
  const VELOCITY_SMOOTHING_SECONDS = 0.22;
  /** Below this smoothed speed (logical px/s) the cat counts as standing still and simply
   *  KEEPS its current facing. Well under the ~90px/s wander pace, well over sensor noise. */
  const FACING_SPEED_THRESHOLD = 26;
  /** Radians/second the body may turn. A rate limit rather than a per-frame lerp fraction:
   *  a real turn takes the same wall-clock time regardless of frame rate, and no single
   *  frame can ever spin the cat, however wrong the heading it was handed. */
  const TURN_RATE = 5.2;
  /** How long the cat stands still before it bothers turning back to face the viewer. Long
   *  enough that a brief pause mid-route doesn't make it pirouette, short enough that a cat
   *  that has settled somewhere is looking at you rather than away. */
  const SETTLE_DELAY_SECONDS = 0.5;
  /**
   * How far the body may turn away from the viewer before further turning is compressed.
   *
   * The face is the entire expressive surface of this thing - expressions are the interaction,
   * not decoration - so a cat that spends half its time showing you its back has thrown away
   * most of what it is for ("猫咪依然记得要尽量多时候屏幕，表情互动是核心").
   *
   * This is NOT the old fold, which mirrored rear angles and made walking away look identical
   * to walking toward you (the "只会后退" complaint). Compression is monotonic: the direction
   * it is heading still reads correctly and turning stays continuous, the rear hemisphere is
   * just squashed so "directly away" is never quite reached.
   */
  const PRESENT_FROM = Math.PI * 0.45;
  /** Total extra yaw laid along the spine when the cat is heading away. Anatomically this is a
   *  lot already - a cat can look most of the way behind itself - and going further starts to
   *  read as a broken neck rather than a glance. */
  const PRESENT_MAX_TWIST = 0.55;
  /** Below this distance the cat does not turn its head toward the cursor at all, and between
   *  here and GLANCE_FADE_FAR the glance fades in. See the comment at the glance itself. */
  const GLANCE_FADE_NEAR = 70;
  const GLANCE_FADE_FAR = 190;
  /** How fast the camera eases between angles when the preset (or 'auto') changes. Slow
   *  enough to read as a camera move, not a cut. */
  const CAMERA_EASE_SECONDS = 0.55;

  // World units per CSS pixel at the model's depth, recomputed on resize so the
  // life engine's pixel-space position maps onto a stable place in the ortho frustum.
  // Only used to size the frustum (apparent zoom) and, in hitTest, to convert a pixel radius
  // to a world-space one - NOT for placing the cat (see worldPerPixelX/Z below).
  let unitsPerPixelX = 0.01;
  let unitsPerPixelY = 0.01;
  // World units of ground-plane travel per logical pixel, along each *logical* axis (x = left/
  // right, y = up/down in screen space, i.e. life-engine's position.x/.y). NOT simply
  // unitsPerPixelX/Y: those describe the frustum's own scale, which only maps 1:1 to on-screen
  // travel for an axis the camera looks straight down. This camera is tilted, so a plain
  // `position.x/.y * unitsPerPixelX/Y` mapping undershoots badly - moving the cat all the way
  // to a logical screen edge only got it partway there on screen (reported as "上下左右似乎
  // 无法移动到边缘位置"): the frustum's *half*-width is unitsPerPixelX*width, but a logical
  // pixel offset from center only ever reaches +-width/2, i.e. half of that half-width again;
  // and vertically, ground-plane travel (world z) only shows up on screen scaled by groundUp's
  // z-component (~0.36 here, since the camera's tilt means moving "into the screen" only partly
  // reads as "up/down"), so the same naive mapping undershot vertical travel far worse than
  // horizontal. Solving for the actual ground-plane basis (groundRight/groundUp, computed above
  // from the real camera geometry) fixes both by construction, and keeps working correctly if
  // the camera tilt is ever tuned.
  let worldPerPixelX = 0.01;
  let worldPerPixelZ = 0.01;

  function applyFrustum() {
    const halfW = width * unitsPerPixelX;
    const halfH = height * unitsPerPixelY;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    worldPerPixelX = halfW / (width / 2) / groundRight.x;
    // Negative: logical +y is *down* the screen (screen-space convention), which is the
    // camera's *bottom* (NDC -1) - the same "not simply negate" relationship documented on
    // the position mapping below, just solved in the other direction here.
    worldPerPixelZ = -(halfH / (height / 2)) / groundUp.z;
  }

  // Safe only here: applyFrustum reads the unitsPerPixel* bindings declared just above.
  applyCameraAngle(cameraElevation, cameraLookAtY);

  const capabilities: RendererCapabilities = {
    locomotion: true,
    facing: true,
    idleAnimation: true,
    preciseHitTest: true, // real raycast against the rig's boxes (see hitTest)
  };

  const headProjection = new THREE.Vector3();
  const rumpProjection = new THREE.Vector3();
  // --- exact screen -> world placement ----------------------------------------------------
  // worldPerPixelX/Z describe how much world travel a pixel of screen travel is worth. That is
  // a DIFFERENTIAL relationship and it is correct as one, but it says nothing about the origin:
  // multiplying a logical offset by it and calling the result a position quietly assumed that
  // the ground point for screen-centre projects to screen-centre, and it does not - the camera
  // aims at `lookAtY`, above the floor, so the whole ground plane lands lower on screen than
  // its logical coordinates say. Measured at 103px of error at the default camera angle and
  // 139px at 仰视 (see probe-projection.html).
  //
  // Anything with volume hides that: the cat's body still covers roughly the right area. A
  // laser dot or a yarn ball meant to sit exactly under the pointer does not hide it at all,
  // which is how it surfaced ("原点在鼠标的正下方" / "毛线球应该始终在鼠标的位置").
  //
  // So placement is done by unprojecting instead: ask where a given screen point crosses the
  // plane the object lives on. Exact at every camera angle, by construction, and it also means
  // the cat's feet now land exactly on its logical position rather than ~100px below it.
  const placement = new THREE.Vector3();

  function screenToWorld(screenX: number, screenY: number, planeY: number) {
    ndc.set((screenX / width) * 2 - 1, -(screenY / height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const ray = raycaster.ray;
    // Solved directly rather than through Ray.intersectPlane, which refuses any hit BEHIND the
    // ray's origin (t < 0) and returns null - and the old `?? placement.set(0, planeY, 0)`
    // fallback then put the cat at the world origin, which draws at the CENTRE OF THE SCREEN.
    //
    // For an orthographic camera the ray origin sits on the near plane, so at low camera
    // elevations the ground intersection for the bottom rows of pixels falls behind it and this
    // fired constantly: measured with probe-unproject.html, the bottom ~76px of the screen at
    // the 'auto' and 'eye-level' angles. The cat vanished from the bottom edge and reappeared in
    // the middle ("在屏幕最下方的时候闪回到屏幕中间位置").
    //
    // Nothing outside the renderer could see it: the life engine's position stayed correct and
    // /perception reported it correctly - only the drawing jumped. Which is why watching the
    // bridge for position jumps found nothing at all.
    //
    // A negative t is perfectly meaningful here: the camera is orthographic, the ground plane is
    // infinite, and "behind the near plane" is a statement about clipping, not about geometry.
    const denominator = ray.direction.y; // the ground plane's normal is (0, 1, 0)
    if (Math.abs(denominator) < 1e-9) {
      // Truly edge-on - the ray runs parallel to the ground and there is no intersection at any
      // t. No camera preset reaches this (elevation is clamped away from the horizon), but if one
      // ever did, holding the previous placement is the one answer that cannot make the cat jump.
      return placement;
    }
    const t = (planeY - ray.origin.y) / denominator;
    return placement.copy(ray.origin).addScaledVector(ray.direction, t);
  }
  const headBoxHeight = SKELETON.nodes.find((node) => node.id === 'head')!.box.size[1];
  const raycaster = new THREE.Raycaster();
  // Every layer: the body's boxes moved to their own layer when the merged body took over drawing
  // them (rig/merged-body.ts), and hit testing has to keep seeing them exactly as before.
  raycaster.layers.enableAll();
  const ndc = new THREE.Vector2();

  // --- canvas fitted to the cat -------------------------------------------------------------
  //
  // The companion's frame is the whole screen, and the cat is a few hundred pixels of it. A
  // full-frame canvas meant every frame cleared, multisampled, resolved and handed the compositor
  // a screen-sized surface - on a Retina panel ~5.6 million pixels, sixty times a second, for a
  // picture that is >95% transparent - and the window server then recomposited the whole screen
  // behind it every frame, because the whole surface had changed.
  //
  // So the canvas is sized to what is actually drawn and moved with the cat. The camera still
  // frames the whole screen - setViewOffset renders exactly the sub-rectangle the canvas covers -
  // so every screen<->world mapping in this file is untouched, and with the rectangle on whole
  // pixels the result is the same image, pixel for pixel, cut out of the same frame.
  const fitCanvas = options.fitCanvasToCat === true;
  /** Where the canvas sits in the full frame, logical px. width 0 = refit on the next frame. */
  const canvasRect = { x: 0, y: 0, width: 0, height: 0 };
  /** The drawn cat's screen bounds as of the last frame (fit mode only); null before the first. */
  let catRect: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let shrinkWantedSince: number | null = null;
  /** Antialiasing fringe and rounding, logical px. */
  const FIT_PADDING_PX = 6;
  /** Canvas sizes come in steps of this, with headroom, so a pose change does not reallocate. */
  const FIT_QUANTUM_PX = 64;
  const FIT_HEADROOM = 1.2;
  /** A canvas much bigger than needed is only shrunk once that has held for this long. */
  const FIT_SHRINK_AFTER_SECONDS = 2;
  const viewProjection = new THREE.Matrix4();
  const meshToClip = new THREE.Matrix4();
  const corner = new THREE.Vector3();

  /** Screen bounds, logical px, of everything the cat draws - each box's own corners projected. */
  function measureDrawnRect() {
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const include = (mesh: THREE.Mesh) => {
      const geometry = mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      meshToClip.multiplyMatrices(viewProjection, mesh.matrixWorld);
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(meshToClip);
        const x = (corner.x * 0.5 + 0.5) * width;
        const y = (-corner.y * 0.5 + 0.5) * height;
        if (x < rect.x0) rect.x0 = x;
        if (x > rect.x1) rect.x1 = x;
        if (y < rect.y0) rect.y0 = y;
        if (y > rect.y1) rect.y1 = y;
      }
    };
    if (stylizedCat) {
      for (const mesh of stylizedCat.visualMeshes) if (mesh.visible) include(mesh);
      // Include proxy rig boxes (covers skinned torso/legs/tail) plus any mounted accessory meshes
      rig.root.traverse((object) => {
        if (object instanceof THREE.Mesh && object.visible && object !== faceDecal) include(object);
      });
    } else if (mergedBody) {
      for (const box of mergedBody.boxes) include(box);
      include(faceDecal);
    } else {
      rig.root.traverse((object) => { if (object instanceof THREE.Mesh && object.visible && object !== faceDecal) include(object); });
      include(faceDecal);
    }
    include(shadow);
    return rect;
  }

  /**
   * Size and place the canvas for this frame, and point the camera at that piece of the frame.
   * The caller renders and then clears the view offset, so nothing else ever sees it.
   */
  function fitCanvasToFrame() {
    scene.updateMatrixWorld();
    const drawn = measureDrawnRect();
    catRect = drawn;
    // Whole frame whenever something may be drawn far from the cat: a toy (the yarn ball rolls
    // anywhere and the laser's trail is a world layer) or a performance (the cat rushes the
    // lens). Both are short and user-initiated; the saving is for the other 99% of the day.
    const full = toyProp != null || performanceScale != null;
    const x0 = full ? 0 : Math.max(0, Math.floor(drawn.x0 - FIT_PADDING_PX));
    const y0 = full ? 0 : Math.max(0, Math.floor(drawn.y0 - FIT_PADDING_PX));
    const x1 = full ? width : Math.min(width, Math.ceil(drawn.x1 + FIT_PADDING_PX));
    const y1 = full ? height : Math.min(height, Math.ceil(drawn.y1 + FIT_PADDING_PX));
    const needW = Math.max(1, x1 - x0);
    const needH = Math.max(1, y1 - y0);
    const sized = (need: number, limit: number) => Math.min(limit, Math.ceil((need * FIT_HEADROOM) / FIT_QUANTUM_PX) * FIT_QUANTUM_PX);

    let w = canvasRect.width;
    let h = canvasRect.height;
    if (full) {
      w = width;
      h = height;
      shrinkWantedSince = null;
    } else if (needW > w || needH > h) {
      // Grow at once - anything less clips the cat.
      w = Math.max(w, sized(needW, width));
      h = Math.max(h, sized(needH, height));
      shrinkWantedSince = null;
    } else {
      const fitW = sized(needW, width);
      const fitH = sized(needH, height);
      if (fitW < w * 0.7 || fitH < h * 0.7) {
        shrinkWantedSince ??= elapsed;
        if (elapsed - shrinkWantedSince >= FIT_SHRINK_AFTER_SECONDS) {
          w = fitW;
          h = fitH;
          shrinkWantedSince = null;
        }
      } else {
        shrinkWantedSince = null;
      }
    }
    // Centred on what is drawn and kept on screen. The size is never below the need, so the
    // clamp can only slide the canvas, never cut the cat.
    const x = Math.floor(Math.min(Math.max((x0 + x1 - w) / 2, 0), Math.max(0, width - w)));
    const y = Math.floor(Math.min(Math.max((y0 + y1 - h) / 2, 0), Math.max(0, height - h)));

    if (w !== canvasRect.width || h !== canvasRect.height) {
      renderer.setSize(w, h, true);
      canvasRect.width = w;
      canvasRect.height = h;
    }
    if (x !== canvasRect.x || y !== canvasRect.y || !renderer.domElement.style.transform) {
      // A transform, not left/top: it moves the composited layer without touching layout.
      renderer.domElement.style.transform = `translate(${x}px, ${y}px)`;
      canvasRect.x = x;
      canvasRect.y = y;
    }
    camera.setViewOffset(width, height, x, y, w, h);
  }

  return {
    capabilities,
    toyInteraction(request) {
      return toyInteractionProbe?.(request) ?? null;
    },

    mount(target: HTMLElement) {
      container = target;
      container.appendChild(renderer.domElement);
      renderer.domElement.style.position = 'absolute';
      if (fitCanvas) {
        renderer.domElement.style.left = '0';
        renderer.domElement.style.top = '0';
        renderer.domElement.style.willChange = 'transform';
      } else {
        renderer.domElement.style.inset = '0';
      }
      renderer.domElement.style.pointerEvents = 'none'; // hit-testing is done in world space by main.ts, not DOM events
    },

    resize(w: number, h: number) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      if (fitCanvas) canvasRect.width = canvasRect.height = 0; // refit on the next frame
      else renderer.setSize(width, height, true);
      // keep the model a fixed apparent size regardless of window size: fix world-units-per-pixel
      unitsPerPixelX = 2.6 / Math.max(width, height);
      unitsPerPixelY = unitsPerPixelX;
      applyFrustum();
    },

    setScale(scale: number) {
      modelScale = Math.max(0.05, scale);
      rig.root.scale.setScalar(effectiveScale());
      // The toy keeps the user's size and ignores the performance zoom - a performance is the
      // cat rushing the camera, not the whole world changing size.
      toyProp?.object.scale.setScalar(VOXEL_TO_WORLD * modelScale);
      toyProp?.setWorldScale?.(VOXEL_TO_WORLD * modelScale);
    },

    /**
     * Swap in the user's own actions / expressions / themes. Returns the problems found, one
     * per file - nothing is applied unless it validated, so a broken file leaves the built-in
     * version running and the caller gets a message to show.
     */
    applyCustomAssets(payload: CustomAssetPayload) {
      const loaded = loadCustomAssets(payload, {
        nodeIds,
        poseNames: Object.keys(POSES),
        rigId: SKELETON.id,
      });
      // The expression swap happens BEFORE the director is built, on purpose: createDirector's
      // fallback parses the BUILT-IN action library against the live expression set, and that
      // set must be the one that will actually be in effect. But that same order is what made
      // this function half-commit: a custom expression set that does not cover the names the
      // builtin actions reference threw out of createDirector AFTER setExpressions had already
      // replaced the faces - custom faces live, old director still running, and an exception
      // in the caller's lap that blamed actions.json. So the build is wrapped: a throw rolls
      // the swap back, is recorded as an error like any other, and the remaining assets
      // (skins, bubble, face) still apply.
      const previousExpressions = { ...expressions };
      if (loaded.expressions) setExpressions(loaded.expressions);
      else resetExpressions();
      try {
        director = createDirector(nodeIds, loaded.actions);
      } catch (error) {
        setExpressions(previousExpressions);
        const message = error instanceof Error ? error.message : String(error);
        loaded.errors.push(`expressions.json：自定义表情未覆盖内置动作引用的表情名，已退回内置表情（${message}）`);
      }
      faceLayout = loaded.face ?? DEFAULT_FACE_GEOMETRY;
      assetSources = {
        actions: loaded.actions ? 'custom' : 'builtin',
        expressions: loaded.expressions ? 'custom' : 'builtin',
        skins: loaded.skins?.length ? 'merged' : 'builtin',
        bubble: loaded.bubble ? 'custom' : 'builtin',
        face: loaded.face ? 'custom' : 'builtin',
      };
      lastAssetLoadAt = Date.now();
      lastAssetErrors = loaded.errors;
      lastUpgradedActions = loaded.upgradedActions ?? [];
      // Handed back to the caller rather than applied here: the fx layer belongs to the host,
      // not to the renderer, and the renderer has no business reaching into it.
      lastLoadedBubbleStyle = loaded.bubble ?? null;

      const merged = new Map<string, CustomSkin>();
      for (const entry of BUILT_IN_SKINS as CustomSkin[]) merged.set(entry.id, entry);
      for (const entry of loaded.skins ?? []) merged.set(entry.id, entry);
      SKINS = [...merged.values()];

      // Re-mount whatever theme is current (it may itself have just been redefined).
      mountSkin(SKINS.find((entry) => entry.id === skin.id) ?? SKINS[0]);
      return loaded.errors;
    },

    /** Switch the active theme ("主题"/皮肤). Rebuilds the rig and repaints both atlases;
     *  no-op for an unknown id, so a stale persisted setting can never leave a blank cat. */
    setSkin(id: string) {
      const next = SKINS.find((candidate) => candidate.id === id);
      if (!next || next.id === skin.id) return;
      mountSkin(next);
    },

    setAccessory(id: string) {
      accessoryId = normalizeAccessoryId(id);
      stylizedCat?.setAccessory(accessoryId);
    },

    /**
     * Ramp the model so its body fills `heightFraction` of the viewport, over `seconds`. Used by
     * performances to fake approach and retreat under an orthographic camera, which cannot dolly.
     *
     * A FRACTION OF THE SCREEN, not a multiple of anything. It was a multiple of the user's size
     * first, which made the same set piece a wiggle at 0.25 and screen-filling at 1.4; then an
     * absolute multiple of the default size, which fixed that and introduced a worse bug - 2.7x
     * default is 110% of a 956px screen at the eye-level camera and 159% at the overhead one, so
     * the cat's head ended up between 331 and 800 pixels ABOVE the top of the display and the
     * face, which is the entire point of the performance, could not be seen at all.
     *
     * A fraction cannot have that failure mode: it is solved against the body's measured extent
     * at the live camera and scale, so it means the same thing on any screen, at any angle, with
     * any skin - and "fill two thirds of the height" is a directorial instruction, which is what
     * the caller actually wants to say.
     *
     * Pass null to hand the body back: the model eases to the user's own size and then stops
     * being performance-driven. Handing back by easing rather than by dropping the override is
     * what stops the cat popping to a different size on the last frame of a set piece.
     */
    setPerformanceScale(heightFraction: number | null, seconds = 0.5) {
      performanceScaleTau = Math.max(0.05, seconds);
      if (heightFraction == null) {
        performanceScaleTarget = modelScale;
        // Stay performance-driven until the ease actually lands - see render().
        if (performanceScale == null) performanceScale = modelScale;
        performanceReleasing = true;
        return;
      }
      performanceReleasing = false;
      performanceScaleTarget = scaleForHeightFraction(heightFraction);
      if (performanceScale == null) performanceScale = modelScale; // start from where we are
    },

    /** Switch the viewing angle ("视角"). See CAMERA_PRESETS; the change is eased in over
     *  CAMERA_EASE_SECONDS by render(), never cut. */
    setCameraPreset(id: string) {
      cameraId = CAMERA_PRESETS.some((preset) => preset.id === id) ? id : DEFAULT_CAMERA_ID;
    },

    // --- direct drive, for the debug console and external agents -------------------------
    // These bypass the director's own scheduling on purpose: a debug console exists to answer
    // "what does clip X actually look like", and an agent driving the pet needs to be able to
    // say "be happy now" without waiting for the idle timer to roll the dice.

    playAction(id: string) {
      return director.play(id);
    },

    /** Bubble styling from the last applyCustomAssets, for the host to hand to its fx layer. */
    get customBubbleStyle() {
      return lastLoadedBubbleStyle;
    },

    /** The clip playing right now, so the host can hold the cat still for its duration. */
    get playingAction() {
      return director.playing;
    },

    /**
     * How far the cat's drawn body reaches from its anchor, in logical screen pixels at the
     * current size and camera angle. The anchor is its FEET, so `above` is most of its height
     * and `below` is nearly nothing - which is exactly the asymmetry a host needs to know about
     * to decide how close to each screen edge it may go.
     */
    screenExtent() {
      return measureExtent(effectiveScale());
    },

    /**
     * Dev probe: does unprojecting this screen point onto the ground plane actually work, or
     * does it hit the give-up path? See probe-unproject.ts. Not part of the host contract.
     */
    probeUnproject(screenX: number, screenY: number): boolean {
      // Round-trips the SHIPPED function: unproject to the ground, project back, and see whether
      // we land where we started. Testing the raycast directly would have gone stale the moment
      // screenToWorld stopped using it - this cannot.
      const world = screenToWorld(screenX, screenY, 0).clone();
      const back = world.project(camera);
      const bx = (back.x * 0.5 + 0.5) * width;
      const by = (-back.y * 0.5 + 0.5) * height;
      return Math.hypot(bx - screenX, by - screenY) < 1;
    },

    /** Where to hang something above the cat's head, in the same logical pixels as
     *  resize/render. Projected from the real head bone plus the head's own height, so a
     *  bubble clears the ears instead of sitting across the face, and so it tracks the model
     *  through crouches, jumps, camera angle changes and the performance zoom. */
    /** Just under the root of the tail, where the potty set pieces start the stream and the drop;
     *  with `onGround`, the floor straight below it, where they land. */
    rumpScreenPoint(onGround = false) {
      rig.node('tail0').getWorldPosition(rumpProjection);
      rumpProjection.y = onGround ? 0 : rumpProjection.y - rig.boundingRadius * effectiveScale() * 0.06;
      rumpProjection.project(camera);
      return {
        x: (rumpProjection.x * 0.5 + 0.5) * width,
        y: (-rumpProjection.y * 0.5 + 0.5) * height,
      };
    },

    headScreenPoint() {
      const head = rig.node('head');
      head.getWorldPosition(headProjection);
      // Clear the top of the head. Taken from the head box rather than a fixed pixel offset,
      // because the whole point is that it has to hold at any scale and any camera angle.
      headProjection.y += headBoxHeight * effectiveScale() * 0.9;
      headProjection.project(camera);
      return {
        x: (headProjection.x * 0.5 + 0.5) * width,
        y: (-headProjection.y * 0.5 + 0.5) * height,
      };
    },

    playExpression(name: string, holdMs?: number) {
      return director.playExpression(name, holdMs);
    },

    /** The face the cat is wearing right now - the one control that was write-only. */
    get currentExpression() {
      return director.currentExpression;
    },

    /**
     * How far the head is turned relative to the body, radians. Positive is the cat's left.
     *
     * Exposed because head orientation has been wrong twice now and there was no way to see it
     * from outside the renderer - both times it had to be diagnosed by reading code and guessing.
     * A number that can be sampled is worth more than a comment explaining what should happen.
     */
    get headYaw() {
      return headYaw;
    },

    /** Everything this renderer can be asked to do, as data. Pushed to the Rust side at
     *  startup so `GET /capabilities` can answer an agent without the webview being involved,
     *  and used to build the debug console's grids. */
    describeCapabilities() {
      return {
        actions: director.actions.map((action) => ({
          id: action.id,
          name: action.name,
          category: action.category ?? '',
          duration: action.duration,
          expression: action.expression,
          description: action.description ?? '',
          source: BUILT_IN_ACTION_IDS.has(action.id) ? 'builtin' : 'custom',
        })),
        expressions: director.expressionNames.map((name) => ({
          name,
          source: BUILT_IN_EXPRESSION_NAMES.has(name) ? 'builtin' : 'custom',
        })),
        skins: SKINS.map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: entry.description,
          source: BUILT_IN_SKIN_IDS.has(entry.id) ? 'builtin' : 'custom',
        })),
        accessories: isStylized ? ACCESSORIES.map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: entry.description,
        })) : [],
        cameras: CAMERA_PRESETS.map((preset) => ({
          id: preset.id,
          name: preset.name,
          description: preset.description,
          elevationDeg: preset.elevationDeg,
          // Cameras are the one list that does NOT grow with custom assets - they are geometry,
          // not content. Said explicitly so the next reader does not file the hardcoded
          // validation as the same bug as the skin one.
          fixed: true,
        })),
        assets: {
          active: { ...assetSources },
          lastLoadedAt: lastAssetLoadAt,
          lastErrors: [...lastAssetErrors],
          upgradedActions: [...lastUpgradedActions],
        },
      };
    },

    render(state, deltaSeconds: number, cursor: { x: number; y: number } | null) {
      elapsed += deltaSeconds;

      // Camera angle, eased toward whatever the current preset asks for. In 'auto' the
      // request depends on what the cat is doing (see AUTO_CAMERA_FOR_STATE), so this is
      // re-read every frame; with a fixed preset the target is constant and this settles and
      // stops doing anything. Easing on the ANGLE (not cutting between cameras) is what keeps
      // a switch from teleporting the cat on screen, since the pixel->world mapping is
      // derived from the angle.
      if (performanceScale != null) {
        // While releasing, the target tracks the user's size, so changing the size mid-handback
        // does not strand the cat at the size it had when the performance started.
        if (performanceReleasing) performanceScaleTarget = modelScale;
        performanceScale += (performanceScaleTarget - performanceScale) * (1 - Math.exp(-deltaSeconds / performanceScaleTau));
        if (performanceReleasing && Math.abs(performanceScale - modelScale) < 1e-3) {
          performanceScale = null; // arrived; the user's size owns the body again
          performanceReleasing = false;
        }
        rig.root.scale.setScalar(effectiveScale());
      }

      const wanted = cameraPreset(cameraId === 'auto' ? (AUTO_CAMERA_FOR_STATE[state.state] ?? 'game') : cameraId);
      const cameraEase = 1 - Math.exp(-deltaSeconds / CAMERA_EASE_SECONDS);
      if (Math.abs(wanted.elevationDeg - cameraElevation) > 0.01 || Math.abs(wanted.lookAtY - cameraLookAtY) > 0.0005) {
        cameraElevation += (wanted.elevationDeg - cameraElevation) * cameraEase;
        cameraLookAtY += (wanted.lookAtY - cameraLookAtY) * cameraEase;
        applyCameraAngle(cameraElevation, cameraLookAtY);
      }
      // A low camera gets you an upward view; the cat lifting its chin is what turns that into
      // the cat looking up at YOU. Eased alongside the angle so they arrive together.
      cameraHeadPitch += ((CAMERA_HEAD_PITCH[wanted.id] ?? 0) - cameraHeadPitch) * cameraEase;

      // Odometer, not a clock: one gait cycle per stride of ground covered, so the feet and
      // the distance travelled can never drift apart at any speed.
      const dx = lastPosition ? state.position.x - lastPosition.x : 0;
      const dy = lastPosition ? state.position.y - lastPosition.y : 0;
      lastPosition = { x: state.position.x, y: state.position.y };
      const groundMoved = Math.hypot(dx * worldPerPixelX, dy * worldPerPixelZ);
      const strideWorld = Math.max(1e-6, idleAnimator.strideVoxels * effectiveScale());
      gaitPhase += groundMoved / strideWorld;

      // Speed is only needed as a "is it walking" gate now - the DIRECTION it faces comes from
      // the engine's own heading, not from differentiating position (see below).
      if (deltaSeconds > 0) {
        const ease = 1 - Math.exp(-deltaSeconds / VELOCITY_SMOOTHING_SECONDS);
        velocityX += (dx / deltaSeconds - velocityX) * ease;
        velocityY += (dy / deltaSeconds - velocityY) * ease;
      }
      const speed = Math.hypot(velocityX, velocityY);

      // Amplitude still needs a walking/idle gate: standing still should hold a settled
      // pose (amplitude 0) rather than freeze mid-stride at whatever phase it stopped at.
      // Eased rather than binary, so a cat that arrives somewhere settles out of its stride
      // instead of the legs snapping straight on the frame the engine says "idle".
      const walking =
        state.state === 'wander' || state.state === 'ai_directed' || state.state === 'play_toy';
      const walkTarget = walking && speed > FACING_SPEED_THRESHOLD * 0.35 ? 1 : 0;
      walkBlend += (walkTarget - walkBlend) * (1 - Math.exp(-deltaSeconds / 0.14));
      const walkAmount = walkBlend < 0.01 ? 0 : walkBlend;

      // 1. rest pose, 2. involuntary baseline
      bodyController.reset();
      idleAnimator.update(rig, elapsed, deltaSeconds, gaitPhase, walkAmount);

      // Start the contact reaction before sampling this frame's animation. Its
      // physical impulse was gated by the actual posed geometry in the engine.
      if ((state as { batted?: boolean }).batted) director.play('toy-swat');

      // 3. the current expression's implied ear/head pose, eased rather than snapped
      // 0.5, not >0: walkAmount now fades in and out, and the director treats "moving" as a
      // hard gate that cancels whatever clip is playing. Reading the fade itself would cancel
      // and restart clips twice per stop.
      const frame = director.update(deltaSeconds, state.state, walkAmount > 0.5);
      const ease = 1 - Math.exp(-deltaSeconds / 0.16);
      earAngle += ((EAR_ANGLE[frame.face.ear] ?? 0) - earAngle) * ease;
      rig.node('earL').rotation.z -= earAngle;
      rig.node('earR').rotation.z += earAngle;
      // A questioning or sleepy face reads much better with a slight head cant; it is the
      // cheapest single cue that turns a static expression into an attitude.
      const wantTilt = frame.face.symbol === 'question' ? 0.12 : frame.face.eye === 'half' ? 0.07 : 0;
      headTilt += (wantTilt - headTilt) * ease;

      // 4 + 5. the chosen clip, crossfaded, then applied with pose expansion / IK / contact
      bodyController.apply(frame.offsets);

      if (frame.faceDirty && !options.driveKitten) {
        lastFrame = frame;
        repaintFace();
      }
      if (stylizedCat && !options.driveKitten) {
        stylizedCat.update(elapsed, walkAmount);
        // Subtle living pupil gaze + rosy blush warmth when petted/engaged
        const wantWarmth = state.pettingContact ? 1 : state.pointer?.engaged ? 0.35 : 0;
        const isPerforming = performanceScale != null;
        const wantLookX = cursor && !isPerforming
          ? Math.max(-1, Math.min(1, (cursor.x - state.position.x) / 260))
          : 0;
        const wantLookY = cursor && !isPerforming
          ? Math.max(-1, Math.min(1, (cursor.y - state.position.y) / 260))
          : 0;
        const gazeEase = 1 - Math.exp(-deltaSeconds / 0.18);
        faceLookX += (wantLookX - faceLookX) * gazeEase;
        faceLookY += (wantLookY - faceLookY) * gazeEase;
        faceWarmth += (wantWarmth - faceWarmth) * gazeEase;
        const key = `${Math.round(faceLookX * 14)},${Math.round(faceLookY * 14)},${Math.round(faceWarmth * 10)}`;
        if (key !== lastStylizedLookKey) {
          lastStylizedLookKey = key;
          repaintFace();
        }
      }

      const toyState = (state as {
        toy?: { kind: string; position: { x: number; y: number }; hand?: { x: number; y: number }; velocity: { x: number; y: number }; charge?: number } | null;
      }).toy ?? null;

      if (options.driveKitten && !toyState && !toyProp) {
        // In WebGPU kitten mode with no active toy, skip Three.js shadow/facing/WebGL draw completely.
        options.driveKitten(frame, walkAmount > 0.15, {
          walkAmount,
          gaitCycles: gaitPhase,
          speed,
          turnRate: 0,
        });
        renderer.domElement.hidden = true;
        renderer.domElement.style.display = 'none';
        return;
      }

      // 5b. the toy, if there is one. Mounted/unmounted here rather than through a setter so
      // the renderer simply follows whatever the life engine says exists - there is no second
      // copy of "is there a toy right now" to fall out of sync.
      if (toyState?.kind !== toyKind) {
        if (toyProp) {
          scene.remove(toyProp.object);
          if (toyProp.worldLayer) scene.remove(toyProp.worldLayer);
          toyProp.dispose();
          toyProp = null;
        }
        toyKind = (toyState?.kind as ToyKind | undefined) ?? null;
        if (toyKind) {
          toyProp = toyKind === 'yarn' ? createRealisticYarn() : createToyProp(toyKind);
          toyProp.object.scale.setScalar(VOXEL_TO_WORLD * modelScale);
          toyProp.setWorldScale?.(VOXEL_TO_WORLD * modelScale);
          scene.add(toyProp.object);
          // World layers are added unscaled and unmoved - see ToyProp.worldLayer.
          if (toyProp.worldLayer) scene.add(toyProp.worldLayer);
        }
      }
      if (toyProp && toyState) {
        // The wand is anchored to the hand; its logical position is the feather the cat chases.
        const anchor = toyState.kind === 'feather' ? toyState.hand ?? toyState.position : toyState.position;
        const toyScale = VOXEL_TO_WORLD * modelScale;
        const at = screenToWorld(anchor.x, anchor.y, toyProp.anchorHeight * toyScale);
        toyProp.object.position.copy(at);
        toyProp.aimWand?.((state.position.x - anchor.x) * worldPerPixelX, (state.position.y - anchor.y) * worldPerPixelZ);
        const toySpeed = Math.hypot(toyState.velocity.x, toyState.velocity.y);
        toyProp.update(deltaSeconds, toySpeed, toyState.charge ?? 0, {
          // Logical velocity mapped onto the ground plane, so a ball rolls the way it travels.
          x: toyState.velocity.x * worldPerPixelX,
          z: toyState.velocity.y * worldPerPixelZ,
          scale: 1 / Math.max(1e-6, toyScale),
        });
        if ((state as { batted?: boolean }).batted) toyProp.struck?.();
      }

      // 5c. contact shadow, sized to the cat and faded by how far off the ground it is.
      {
        const spread = rig.boundingRadius * effectiveScale() * (isStylized ? 1.24 : 2.1);
        shadow.position.copy(screenToWorld(state.position.x, state.position.y, 0.004));
        // root.position.y is whatever the ground-contact rule computed. The lowest value it
        // ever settles at is "standing"; anything above that means the cat is genuinely off
        // the floor (a jump, a rear-up, the claw lunge).
        groundedRootY = groundedRootY === 0 ? rig.root.position.y : Math.min(groundedRootY, rig.root.position.y);
        const lift = Math.max(0, rig.root.position.y - groundedRootY);
        const airborne = Math.min(1, lift / Math.max(1e-6, rig.boundingRadius * effectiveScale() * 0.6));
        shadow.scale.set(spread * (1 - airborne * 0.28), spread * 0.78 * (1 - airborne * 0.28), 1);
        (shadow.material as THREE.MeshBasicMaterial).opacity = (1 - airborne * 0.75) * 0.9;
      }

      // 6. placement - after apply(), because bodyController.reset() zeroes the root
      // transform and apply() owns root.position.y for ground contact.
      const stand = screenToWorld(state.position.x, state.position.y, 0);
      rig.root.position.x = stand.x;
      rig.root.position.z = stand.z;

      // --- facing -------------------------------------------------------------------------
      // Read straight off the engine's own heading. It used to be DERIVED here, by smoothing
      // the position deltas and taking their angle, and that derivation was the root of the
      // remaining shake: differentiating position turns every wobble in position into a wobble
      // in orientation, and the pixel->ground mapping amplifies it by ~2.5x for movement up or
      // down the screen (much more at a shallow camera), which is why it was worst travelling
      // diagonally. The engine now owns a heading it can only travel along, already rate
      // limited and already smooth, so there is nothing left to differentiate or to amplify.
      const headingScreen = (state as { heading?: number }).heading;
      if (headingScreen !== undefined && speed > FACING_SPEED_THRESHOLD) {
        // Screen heading -> ground-plane angle. Full 360 degrees, no fold and no clamp: folding
        // is what used to make the cat moonwalk away from the viewer instead of turning round.
        // INVARIANT: while travelling, the root's yaw IS the direction of travel, with nothing
        // applied in between. The legs stride along the root's forward axis, so any transform
        // inserted here makes the cat crab sideways by sin(error) of its speed and the foot
        // planting silently stops working. Presenting the face toward the viewer is the spine's
        // job (see presentationTwist), never the root's.
        facingAngle = Math.atan2(Math.cos(headingScreen) * worldPerPixelX, Math.sin(headingScreen) * worldPerPixelZ);
        settledSince = null;
      } else if (headingScreen === undefined && speed > FACING_SPEED_THRESHOLD) {
        // A host whose engine predates headings still gets the old behaviour rather than none.
        facingAngle = Math.atan2(velocityX * worldPerPixelX, velocityY * worldPerPixelZ);
        settledSince = null;
      } else {
        // STOPPED: turn back to present the face. This is where "don't show the viewer your
        // back" belongs - it is a thing a settled cat does, not a constraint on locomotion.
        if (settledSince == null) settledSince = elapsed;
        if (elapsed - settledSince > SETTLE_DELAY_SECONDS) {
          let presentation = 0;
          if (cursor) {
            const toCursorX = cursor.x - state.position.x;
            const toCursorY = cursor.y - state.position.y;
            if (Math.hypot(toCursorX, toCursorY) > 40) {
              const raw = Math.atan2(toCursorX * worldPerPixelX, toCursorY * worldPerPixelZ);
              const folded = Math.abs(raw) > Math.PI / 2 ? Math.sign(raw) * (Math.PI - Math.abs(raw)) : raw;
              presentation = Math.max(-MAX_FACING_YAW, Math.min(MAX_FACING_YAW, folded));
            }
          }
          facingAngle = presentation;
        }
      }

      const pottyYaw = director.playing ? POTTY_STAGING[director.playing.id] : undefined;
      if (pottyYaw !== undefined && state.state !== 'dragged') facingAngle = pottyYaw;

      // Position already snaps 1:1 to the cursor while dragged (see main.ts's native
      // mousemove handler) - a slower rotation catch-up during a fast drag makes the body
      // visibly lag the anchor point even though the anchor itself is instant, reading as
      // "still not very responsive" on top of the latency fix. Snap orientation instantly
      // too while actively held; everywhere else turn at a bounded angular RATE (see
      // TURN_RATE), which both looks like a real turn and caps how far a single frame can
      // ever rotate the body.
      const previousBodyYaw = bodyYaw;
      if (state.state === 'dragged') {
        bodyYaw = facingAngle;
      } else {
        const toTurn = Math.atan2(Math.sin(facingAngle - bodyYaw), Math.cos(facingAngle - bodyYaw));
        const maxStep = TURN_RATE * deltaSeconds;
        bodyYaw += Math.abs(toTurn) <= maxStep ? toTurn : Math.sign(toTurn) * maxStep;
      }
      rig.root.rotation.y = bodyYaw;

      // The root yaw is the HIPS. bodyFlex lays a curve along the spine on top of it so the
      // nose leads the turn and the tail counterweights it - the difference between an animal
      // turning and a rigid model being rotated ("现在僵硬的身体非常不好，要灵活一点").
      const yawRate = deltaSeconds > 0
        ? Math.atan2(Math.sin(bodyYaw - previousBodyYaw), Math.cos(bodyYaw - previousBodyYaw)) / deltaSeconds
        : 0;
      options.driveKitten?.(frame, walkAmount > 0.15, {
        walkAmount,
        gaitCycles: gaitPhase,
        speed,
        turnRate: yawRate,
      });
      bodyFlex.update(
        rig,
        yawRate,
        Math.max(walkAmount, state.state === 'dragged' ? 1 : 0),
        deltaSeconds,
        presentationTwist(bodyYaw),
      );

      // A subtle, independent head turn toward the cursor - "how should the cat look at
      // me" - layered on top of the body's own facing rather than replacing it, and
      // clamped so it reads as a glance, not a neck injury.
      // The glance is WEIGHTED BY DISTANCE rather than gated by it. A hard on/off threshold is
      // what made the cursor shake the head when it sat near the cat: right at the boundary the
      // target flipped between "look at the cursor" and "look straight ahead" on alternate
      // frames, and just inside it the bearing to a cursor a few pixels away swings through
      // enormous angles for tiny mouse movements ("鼠标放到头上的时候如果位置偏一点的话就会
      // 晃"). Fading the glance to nothing as the cursor closes in fixes both: there is no
      // boundary to flicker across, and by the time the bearing gets unstable the weight that
      // would apply it is already zero.
      // Default: look back at the viewer, by however much the body is turned away. A cat
      // walking away while glancing back over its shoulder is both what cats do and what keeps
      // the face on screen. Only overridden when there is a cursor worth watching instead.
      let targetHeadYaw = Math.max(-0.55, Math.min(0.55, -facingAngle * 0.7));
      // ...except during a performance, when the head looks straight down the lens.
      //
      // A set piece is the one time the framing is deliberate: the cat has been walked to a mark
      // and turned to face the viewer precisely so its expression is readable. The cursor glance
      // below then pulled the head up to 31 degrees off that, toward wherever the mouse happened
      // to be resting - which is the whole reason the claw kept coming out with its head cocked
      // to one side. Good behaviour in general; wrong while the camera is rolling.
      const performing = performanceScale != null;
      if (performing) targetHeadYaw = 0; // square to the lens, not merely un-glanced
      // ...unless it has its back to the lens on purpose: then it looks back over its shoulder.
      if (pottyYaw !== undefined) targetHeadYaw = Math.max(-1.2, Math.min(1.2, -Math.atan2(Math.sin(bodyYaw), Math.cos(bodyYaw))));
      if (cursor && state.pointer?.engaged && !performing) {
        const toCursorX = cursor.x - state.position.x;
        const toCursorY = cursor.y - state.position.y;
        const reach = Math.hypot(toCursorX, toCursorY);
        const weight = Math.min(1, Math.max(0, (reach - GLANCE_FADE_NEAR) / (GLANCE_FADE_FAR - GLANCE_FADE_NEAR)));
        if (weight > 0) {
          // A cursor to watch outranks the look-back, blended by the same distance weight so
          // there is no discontinuity where one takes over from the other.
          // Shortest-angle difference against the body's actual heading. Both are world-space
          // ground-plane angles in the same convention - differencing a raw cursor angle
          // against a folded body angle is what used to pin the head at its limit and flip its
          // sign the moment the cat crossed the cursor's x.
          const rawYaw = Math.atan2(toCursorX * worldPerPixelX, toCursorY * worldPerPixelZ);
          const delta = Math.atan2(Math.sin(rawYaw - facingAngle), Math.cos(rawYaw - facingAngle));
          const toCursor = Math.max(-0.5, Math.min(0.5, delta));
          targetHeadYaw = toCursor * weight + targetHeadYaw * (1 - weight);
        }
      }
      headYaw += (targetHeadYaw - headYaw) * (1 - Math.exp(-deltaSeconds / 0.24));
      const head = rig.node('head');
      head.rotation.y += headYaw;
      head.rotation.z += headTilt;
      head.rotation.x += cameraHeadPitch;

      // Simulation above still runs; only the PRESENTATION pauses. Drawing into a lost
      // context throws or silently no-ops depending on the browser, and neither is better
      // than skipping.
      if (contextLost) return;
      if (options.driveKitten) {
        // All physical toys (global foxtail wand, 2.5D yarn ball, optical laser) render on the
        // full-desktop Retina overlay in kitten mode, so keep the Three.js canvas hidden.
        renderer.domElement.hidden = true;
        renderer.domElement.style.display = 'none';
        return;
      }
      if (fitCanvas) {
        fitCanvasToFrame();
        renderer.render(scene, camera);
        camera.clearViewOffset();
      } else {
        renderer.render(scene, camera);
      }
      if (options.driveKitten) rig.root.visible = true;
    },

    pettingHitTest(point, exposed) {
      ndc.set((point.x / width) * 2 - 1, -(point.y / height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      return pettingProbe?.(raycaster, exposed) ?? null;
    },

    hitTest(point: { x: number; y: number }, precise = false) {
      // Nowhere near the drawn cat: no raycast. This runs twice a frame against wherever the
      // pointer happens to be, which is almost always somewhere else on the screen. The margin
      // covers the small-size fallback circle below and a frame's worth of movement.
      if (catRect) {
        const margin = MIN_HIT_RADIUS_PX + 16;
        if (point.x < catRect.x0 - margin || point.x > catRect.x1 + margin || point.y < catRect.y0 - margin || point.y > catRect.y1 + margin) {
          return false;
        }
      }
      ndc.set((point.x / width) * 2 - 1, -(point.y / height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      // Precise: intersect the actual boxes. The old bounding-sphere test treated a
      // cat-shaped object as a ball, so a click in the empty space beside it still counted
      // as a grab and teleported the pet ("点击有时候会空白的地方影响整个位置").
      if (raycaster.intersectObject(rig.root, true).length > 0) return true;
      if (precise) return false;
      // ...but a precise silhouette is impossible to grab at the smallest size presets, so
      // keep the generous circle as a fallback only while the model really is that small.
      const worldRadius = rig.boundingRadius * effectiveScale();
      const minWorldRadius = MIN_HIT_RADIUS_PX * unitsPerPixelX;
      if (worldRadius >= minWorldRadius) return false;
      const catWorldPos = new THREE.Vector3();
      rig.root.getWorldPosition(catWorldPos);
      const sphere = new THREE.Sphere(catWorldPos, minWorldRadius);
      return raycaster.ray.intersectSphere(sphere, new THREE.Vector3()) !== null;
    },

    dispose() {
      shadow.geometry.dispose();
      (shadow.material as THREE.Material).dispose();
      shadowTexture.dispose();
      // The toy prop allocates its own geometry/materials and may sit in the scene (or in a
      // second layer); it went undisposed here, leaking both on every teardown.
      if (toyProp) {
        scene.remove(toyProp.object);
        if (toyProp.worldLayer) scene.remove(toyProp.worldLayer);
        toyProp.dispose();
        toyProp = null;
      }
      stylizedCat?.dispose();
      stylizedCat = null;
      mergedBody?.dispose();
      mergedBody = null;
      rig.dispose();
      bodyTexture.dispose();
      bodyMaterial.dispose();
      faceTexture.dispose();
      faceMaterial.dispose();
      faceGeometry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
