// True 3D Three.js WebGL wound-wool yarn ball overlay for the full desktop.
// Lazy-initializes a lightweight transparent WebGL canvas ONLY when the yarn ball is active,
// renders 76 real 3D plied wool strands + velvet wool sheen + 3-point studio lighting +
// real 3D Verlet trailing wool thread + soft floor contact shadow, and maps desktop (x, y, z=0)
// 1:1 pixel-exact while lifting airborne parabolic arcs in genuine 3/4 3D perspective!

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRope } from '../rig/rope.ts';
import type { YarnPhysicsState } from './yarn-physics.ts';

export interface Yarn3DFrame {
  dt: number;
  x: number;
  y: number;
  radius: number;
  charge: number;
  held: boolean;
  physics: YarnPhysicsState;
}

export interface Yarn3DOverlay {
  mount(container: HTMLElement): void;
  resize(width: number, height: number): void;
  render(frame: Yarn3DFrame): boolean;
  hide(): void;
  dispose(): void;
}

const YARN_STYLE = {
  strands: 76,
  strandRadius: [0.056, 0.078] as const,
  ply: 2.35,
  colour: 0xe06452,
  core: 0x9b392c,
  sheen: 0xffcbb8,
  shade: 0.14,
  threadPoints: 14,
  threadLink: 0.44,
  threadRadius: 0.055,
} as const;

// Tabletop 3/4 tilt vector for airborne heightZ:
// rising +1px vertically above the desktop shifts +0.86px up on screen (+Y) and +0.52px toward camera (+Z).
const AIR_SCREEN_Y = 0.86;
const AIR_DEPTH_Z = 0.52;
const CAMERA_FOV_DEG = 34;

function makeSeededRandom(seed = 20261215): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildWoundWoolGeometry(random: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.Color(YARN_STYLE.colour);
  for (let i = 0; i < YARN_STYLE.strands; i++) {
    const lift = 0.99 + 0.045 * (i / YARN_STYLE.strands);
    const axis = new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    const curve = new THREE.EllipseCurve(0, 0, lift, lift, 0, Math.PI * 2, false, random() * Math.PI * 2);
    const pts = curve.getPoints(48).map((p) => new THREE.Vector3(p.x, p.y, 0).applyQuaternion(q));
    const path = new THREE.CatmullRomCurve3(pts, true);
    const tubeR = THREE.MathUtils.lerp(YARN_STYLE.strandRadius[0], YARN_STYLE.strandRadius[1], random());
    const tube = new THREE.TubeGeometry(path, 56, tubeR, 5, true);
    const shade = 1 + (random() - 0.5) * 2 * YARN_STYLE.shade;
    const c = base.clone().multiplyScalar(shade);
    const colours = new Float32Array(tube.getAttribute('position').count * 3);
    for (let k = 0; k < colours.length; k += 3) {
      colours[k] = c.r;
      colours[k + 1] = c.g;
      colours[k + 2] = c.b;
    }
    tube.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    parts.push(tube);
  }
  return mergeGeometries(parts)!;
}

function createWoolMaterial(length: number, colour?: number): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: colour == null,
    color: colour ?? 0xffffff,
    roughness: 0.92,
    metalness: 0,
    sheen: 0.52,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(YARN_STYLE.sheen),
  });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      #ifdef USE_UV
        float twist = fract(vUv.x * ${(length * YARN_STYLE.ply).toFixed(1)} + vUv.y * 2.0);
        diffuseColor.rgb *= 0.66 + 0.46 * smoothstep(0.0, 0.5, twist) * (1.0 - smoothstep(0.5, 1.0, twist));
      #endif`,
    );
  };
  m.defines = { USE_UV: '' };
  m.customProgramCacheKey = () => 'lingxi-desktop-yarn-wool-v1';
  return m;
}

function createShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(38, 18, 12, 0.42)');
  grad.addColorStop(0.45, 'rgba(38, 18, 12, 0.22)');
  grad.addColorStop(0.78, 'rgba(38, 18, 12, 0.06)');
  grad.addColorStop(1, 'rgba(38, 18, 12, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createYarn3DOverlay(): Yarn3DOverlay {
  let container: HTMLElement | null = null;
  let width = window.innerWidth || 1280;
  let height = window.innerHeight || 800;
  let visible = false;
  let webglFailed = false;

  // Lazy Three.js resources
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let ballGroup: THREE.Group | null = null;
  let squashGroup: THREE.Group | null = null;
  let rollingGroup: THREE.Group | null = null;
  let shadowMesh: THREE.Mesh | null = null;
  let shadowMat: THREE.MeshBasicMaterial | null = null;
  let chargeRing: THREE.Mesh | null = null;
  let chargeRingMat: THREE.MeshBasicMaterial | null = null;
  let threadMesh: THREE.Mesh | null = null;
  let threadMat: THREE.MeshPhysicalMaterial | null = null;

  // 3D Verlet loose wool thread (simulated in pixel-world units matching the desktop floor z=0)
  let rope = createRope({
    points: YARN_STYLE.threadPoints,
    segmentLength: 7,
    gravity: 0, // custom floor-plane gravity toward -Z applied per step!
    damping: 0.22,
    iterations: 6,
  });
  let ropeInitialized = false;
  let ropeSegmentLen = 7;

  const anchorLocal = new THREE.Vector3(0.98, -0.18, 0.14);
  const anchorWorld = new THREE.Vector3();
  const ballCenter = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

  function syncCamera() {
    if (!renderer || !camera) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    camera.aspect = Math.max(0.1, width / Math.max(1, height));
    const camZ = (height * 0.5) / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
    camera.position.set(0, 0, camZ);
    camera.near = Math.max(10, camZ * 0.05);
    camera.far = camZ * 3.5;
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }

  function ensureInitialized(): boolean {
    if (webglFailed) return false;
    if (renderer) return true;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
        premultipliedAlpha: true,
      });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      const dom = renderer.domElement;
      dom.dataset.layer = 'desktop-yarn-3d';
      Object.assign(dom.style, {
        position: 'fixed',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '44',
        display: 'none',
      });
      if (container) container.appendChild(dom);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, width / Math.max(1, height), 10, 5000);

      // 3-point warm studio lighting matching kitten-v2's natural soft illumination
      const hemi = new THREE.HemisphereLight(0xfff5ea, 0x6f4b42, 1.05);
      scene.add(hemi);
      const key = new THREE.DirectionalLight(0xfff8f0, 1.75);
      key.position.set(-0.55, 0.85, 1.15);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xffdfb8, 0.72);
      rim.position.set(0.75, -0.35, -0.45);
      scene.add(rim);

      // Floor contact shadow plane at z = 0
      shadowMat = new THREE.MeshBasicMaterial({
        map: createShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.9,
      });
      shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.9), shadowMat);
      shadowMesh.position.set(0, 0, 0.2);
      scene.add(shadowMesh);

      // Floor charge ring at z = 0.5
      chargeRingMat = new THREE.MeshBasicMaterial({
        color: 0xffc66e,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      chargeRing = new THREE.Mesh(new THREE.RingGeometry(1.38, 1.76, 40), chargeRingMat);
      chargeRing.position.set(0, 0, 0.5);
      scene.add(chargeRing);

      // Wound 3D wool ball hierarchy
      const random = makeSeededRandom();
      ballGroup = new THREE.Group();
      squashGroup = new THREE.Group();
      rollingGroup = new THREE.Group();
      ballGroup.add(squashGroup);
      squashGroup.add(rollingGroup);

      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.96, 28, 20),
        new THREE.MeshStandardMaterial({ color: YARN_STYLE.core, roughness: 0.96, metalness: 0 }),
      );
      const woolMat = createWoolMaterial(2 * Math.PI);
      const strands = new THREE.Mesh(buildWoundWoolGeometry(random), woolMat);
      rollingGroup.add(core, strands);
      scene.add(ballGroup);

      // Real 3D loose wool tail mesh
      threadMat = createWoolMaterial(YARN_STYLE.threadPoints * YARN_STYLE.threadLink, YARN_STYLE.colour);
      threadMesh = new THREE.Mesh(new THREE.BufferGeometry(), threadMat);
      scene.add(threadMesh);

      syncCamera();
      return true;
    } catch {
      webglFailed = true;
      return false;
    }
  }

  function stepThread3D(dt: number, R: number, impact: Yarn3DFrame['physics']['impact']) {
    if (!rollingGroup || !threadMesh) return;
    const desiredSeg = Math.max(3.5, R * YARN_STYLE.threadLink);
    if (Math.abs(desiredSeg - ropeSegmentLen) > 0.35 || !ropeInitialized) {
      ropeSegmentLen = desiredSeg;
      rope = createRope({
        points: YARN_STYLE.threadPoints,
        segmentLength: ropeSegmentLen,
        gravity: 0,
        damping: 0.24,
        iterations: 6,
      });
      ropeInitialized = false;
    }

    // Exact world-space anchor on the rotating 3D sphere surface!
    ballGroup!.updateWorldMatrix(true, true);
    anchorWorld.copy(anchorLocal).applyMatrix4(rollingGroup.matrixWorld);
    ballCenter.copy(ballGroup!.position);

    if (!ropeInitialized) {
      rope.reset(anchorWorld);
      ropeInitialized = true;
    }

    // Whip the loose wool tail in 3D on throw launch or wall ricochet!
    if (impact === 'launch' || impact === 'wall') {
      rope.impulse(new THREE.Vector3((Math.random() - 0.5) * R * 0.45, R * 0.22, R * 0.38), 2);
    }

    // Apply gentle 3D tabletop gravity pulling the thread down onto z = 0 and slightly downward on screen
    const gravityZ = -520 * dt * dt;
    const drapeY = -85 * dt * dt;
    for (let i = 1; i < rope.points.length; i++) {
      rope.points[i].z += gravityZ;
      rope.points[i].y += drapeY;
    }

    rope.update(anchorWorld, dt);

    // Floor plane clamp (z >= threadR) & sphere non-penetration
    const threadR = Math.max(1.2, R * YARN_STYLE.threadRadius);
    const minDist = R * 1.07 + threadR;
    for (let i = 1; i < rope.points.length; i++) {
      const p = rope.points[i];
      if (p.z < threadR) p.z = threadR;
      const dx = p.x - ballCenter.x;
      const dy = p.y - ballCenter.y;
      const dz = p.z - ballCenter.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < minDist && d > 1e-4) {
        const k = minDist / d;
        p.x = ballCenter.x + dx * k;
        p.y = ballCenter.y + dy * k;
        p.z = Math.max(threadR, ballCenter.z + dz * k);
      }
    }

    const curve = new THREE.CatmullRomCurve3(rope.points);
    const nextGeo = new THREE.TubeGeometry(curve, YARN_STYLE.threadPoints * 2, threadR, 5, false);
    threadMesh.geometry.dispose();
    threadMesh.geometry = nextGeo;
  }

  return {
    mount(target) {
      container = target;
      if (renderer && !renderer.domElement.parentElement) {
        container.appendChild(renderer.domElement);
      }
    },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      syncCamera();
    },
    render(frame) {
      if (!ensureInitialized() || !renderer || !scene || !camera || !ballGroup || !squashGroup || !rollingGroup || !shadowMesh || !shadowMat || !chargeRing || !chargeRingMat) {
        return false;
      }
      if (!visible) {
        renderer.domElement.style.display = 'block';
        visible = true;
      }

      const R = Math.max(8, frame.radius);
      const { physics } = frame;

      // Convert desktop CSS pixel coordinates -> 1:1 pixel-exact Three.js desktop plane coordinates
      const worldX = frame.x - width * 0.5;
      const worldY = height * 0.5 - frame.y;

      // Ground shadow anchored on the desktop plane (z = 0.2), subtly shifted away from upper-left key light
      const shadowShiftX = R * 0.14 + physics.heightZ * 0.12;
      const shadowShiftY = -R * 0.42 - physics.heightZ * 0.06;
      shadowMesh.position.set(worldX + shadowShiftX, worldY + shadowShiftY, 0.2);
      shadowMesh.scale.set(
        R * (0.95 / physics.shadowScale) * 0.94,
        R * 0.72 * (0.95 / physics.shadowScale),
        1,
      );
      shadowMat.opacity = 0.88 * physics.shadowAlpha;

      // Charge halo ring on the desktop floor
      const ch = frame.held ? Math.max(0, Math.min(1, frame.charge)) : 0;
      chargeRing.visible = ch > 0.02;
      if (chargeRing.visible) {
        chargeRing.position.set(worldX, worldY, 0.6);
        const ringR = R * (1.2 + (1 - ch) * 0.35);
        chargeRing.scale.set(ringR, ringR, 1);
        chargeRing.rotation.z += frame.dt * (2.5 + ch * 10);
        chargeRingMat.opacity = 0.25 + ch * 0.65;
      }

      // 3D Ball position: moves along 3/4 tabletop normal as heightZ rises!
      const ballY = worldY + physics.heightZ * AIR_SCREEN_Y;
      const ballZ = R + physics.heightZ * AIR_DEPTH_Z;
      ballGroup.position.set(worldX, ballY, ballZ);
      ballGroup.scale.setScalar(R);

      // Elastic squash-and-stretch along the real 3D impact axis
      const sq = physics.squash;
      if (physics.squashAxis === 'x') {
        squashGroup.scale.set(1 - sq * 0.75, 1 + sq * 0.45, 1 + sq * 0.45);
      } else if (physics.squashAxis === 'y') {
        squashGroup.scale.set(1 + sq * 0.45, 1 - sq * 0.75, 1 + sq * 0.45);
      } else {
        // Vertical floor landing squash
        squashGroup.scale.set(1 + sq * 0.62, 1 - sq * 0.68, 1 + sq * 0.62);
      }

      // True 3D quaternion orientation from YarnPhysics3D!
      tmpQuat.set(physics.quat[0], physics.quat[1], physics.quat[2], physics.quat[3]);
      rollingGroup.quaternion.copy(tmpQuat);

      // Step real 3D loose wool thread anchored on the rolling sphere
      stepThread3D(frame.dt, R, physics.impact);

      renderer.render(scene, camera);
      return true;
    },
    hide() {
      if (visible && renderer) {
        renderer.clear();
        renderer.domElement.style.display = 'none';
        visible = false;
      }
      ropeInitialized = false;
    },
    dispose() {
      if (renderer) {
        renderer.domElement.remove();
        renderer.dispose();
        renderer = null;
      }
      if (scene) {
        scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            const mat = obj.material;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else mat.dispose();
          }
        });
        scene = null;
      }
      camera = null;
      ballGroup = null;
      squashGroup = null;
      rollingGroup = null;
      shadowMesh = null;
      shadowMat = null;
      chargeRing = null;
      chargeRingMat = null;
      threadMesh = null;
      threadMat = null;
      visible = false;
    },
  };
}
