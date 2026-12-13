// Wearable 3D accessories for the stylized plush cat ("装扮 / 配饰").
// Lightweight procedural geometry (~200-400 tris each), positioned proudly on the chest/neck
// or head so every accessory is clearly visible from front & 3/4 views and sways naturally.
import * as THREE from 'three';

import type { IconName } from '../ui/icons.ts';

export type AccessoryId = 'bell-collar' | 'ribbon' | 'scarf' | 'sprout' | 'flower' | 'none';

export interface AccessorySpec {
  readonly id: AccessoryId;
  readonly name: string;
  readonly description: string;
  readonly icon: IconName;
}

export const DEFAULT_ACCESSORY_ID: AccessoryId = 'bell-collar';

export const ACCESSORIES: readonly AccessorySpec[] = [
  { id: 'bell-collar', name: '小红铃铛', description: '红丝绒项圈配小金铃，走起路来轻轻晃', icon: 'bell' },
  { id: 'ribbon', name: '樱粉蝴蝶结', description: '软萌蝴蝶结领结，乖巧又温柔', icon: 'ribbon' },
  { id: 'scarf', name: '暖冬小围巾', description: '奶橘针织小围巾，秋冬治愈氛围拉满', icon: 'wind' },
  { id: 'sprout', name: '头顶小嫩芽', description: '头顶冒出一棵小草，会跟着点头轻轻摇', icon: 'sprout' },
  { id: 'flower', name: '耳边小雏菊', description: '软白花瓣配太阳黄花蕊，元气满满', icon: 'flower-2' },
  { id: 'none', name: '素颜小猫', description: '不戴配饰，干干净净毛茸茸', icon: 'paw-print' },
];

export const KNOWN_ACCESSORY_IDS = new Set<string>(ACCESSORIES.map((item) => item.id));

export function normalizeAccessoryId(id: string | undefined | null): AccessoryId {
  if (id && KNOWN_ACCESSORY_IDS.has(id)) return id as AccessoryId;
  return DEFAULT_ACCESSORY_ID;
}

export function nextAccessoryId(current: AccessoryId): AccessoryId {
  const index = ACCESSORIES.findIndex((item) => item.id === current);
  return ACCESSORIES[(index + 1 + ACCESSORIES.length) % ACCESSORIES.length].id;
}

export interface MountedAccessory {
  readonly id: AccessoryId;
  /** Subtle secondary motion (sway on the bell, ribbon tails, sprout or scarf end). */
  update(elapsedSeconds: number, walkBlend: number): void;
  dispose(): void;
}

function softMat(color: string | number, options: { emissive?: string | number; emissiveIntensity?: number } = {}) {
  return new THREE.MeshLambertMaterial({
    color,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
  });
}

function glossyMat(color: string | number, roughness = 0.22, metalness = 0.55) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive: new THREE.Color(color),
    emissiveIntensity: 0.22,
  });
}

export function mountAccessory(
  id: AccessoryId,
  anchors: { head: THREE.Object3D; neck: THREE.Object3D; chest: THREE.Object3D },
): MountedAccessory {
  if (id === 'none') {
    return { id, update() {}, dispose() {} };
  }

  const group = new THREE.Group();
  group.name = `StylizedAccessory:${id}`;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { geometries.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { materials.push(m); return m; };

  let swayTarget: THREE.Object3D | null = null;
  let swayBaseX = 0;
  let swayBaseZ = 0;
  let swayAmp = 0.14;

  if (id === 'bell-collar') {
    const collarMat = trackMat(softMat('#E25148', { emissive: '#8A2018', emissiveIntensity: 0.2 }));
    const goldMat = trackMat(glossyMat('#FFD45E', 0.2, 0.45));
    const slitMat = trackMat(softMat('#5A3A10'));

    // Hugs the front chest cleanly right beneath the chin so the red collar & golden bell shine proudly!
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.95, 0.42, 12, 32)), collarMat);
    band.rotation.x = Math.PI / 2 - 0.52;
    band.position.set(0, 0.55, 2.55);
    group.add(band);

    const bellPivot = new THREE.Group();
    bellPivot.position.set(0, -1.25, 5.28);

    const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.32, 0.09, 8, 14)), goldMat);
    ring.position.set(0, 0.44, 0);
    bellPivot.add(ring);

    const bell = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.84, 18, 14)), goldMat);
    bell.position.set(0, -0.22, 0.12);
    bellPivot.add(bell);

    const ridge = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.82, 0.1, 8, 18)), goldMat);
    ridge.rotation.x = Math.PI / 2;
    ridge.position.set(0, -0.22, 0.12);
    bellPivot.add(ridge);

    const slit = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.16, 0.3)), slitMat);
    slit.position.set(0, -0.66, 0.68);
    bellPivot.add(slit);

    group.add(bellPivot);
    anchors.chest.add(group);
    swayTarget = bellPivot;
    swayAmp = 0.22;
  } else if (id === 'ribbon') {
    const pinkMat = trackMat(softMat('#F589A3', { emissive: '#8E2F48', emissiveIntensity: 0.18 }));
    const creamMat = trackMat(softMat('#FFF5EA', { emissive: '#7E6A58', emissiveIntensity: 0.12 }));

    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.95, 0.36, 12, 32)), pinkMat);
    band.rotation.x = Math.PI / 2 - 0.52;
    band.position.set(0, 0.55, 2.55);
    group.add(band);

    const bow = new THREE.Group();
    bow.position.set(0, -1.22, 5.38);

    const loopGeo = trackGeo(new THREE.SphereGeometry(1, 16, 12));
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(loopGeo, pinkMat);
      loop.scale.set(1.52, 0.95, 0.52);
      loop.position.set(side * 1.42, 0.08, 0);
      loop.rotation.z = side * 0.22;
      loop.rotation.y = -side * 0.18;
      bow.add(loop);

      const tail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 1.75, 0.22)), pinkMat);
      tail.position.set(side * 0.68, -1.02, -0.06);
      tail.rotation.z = side * 0.28;
      bow.add(tail);
    }

    const knot = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.66, 14, 12)), creamMat);
    knot.scale.set(1.08, 0.9, 0.8);
    bow.add(knot);

    group.add(bow);
    anchors.chest.add(group);
    swayTarget = bow;
    swayAmp = 0.12;
  } else if (id === 'scarf') {
    const mainMat = trackMat(softMat('#E87D4B', { emissive: '#803414', emissiveIntensity: 0.18 }));
    const stripeMat = trackMat(softMat('#FFF4E0', { emissive: '#7A6852', emissiveIntensity: 0.14 }));

    const wrap = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(3.15, 0.84, 16, 32)), mainMat);
    wrap.rotation.x = Math.PI / 2 - 0.48;
    wrap.position.set(0, 0.48, 2.58);
    group.add(wrap);

    const ringStripe = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(3.2, 0.44, 10, 32)), stripeMat);
    ringStripe.rotation.x = Math.PI / 2 - 0.48;
    ringStripe.position.set(0, 0.12, 2.86);
    group.add(ringStripe);

    const tailPivot = new THREE.Group();
    tailPivot.position.set(1.38, -0.95, 5.22);
    tailPivot.rotation.set(0.08, 0.16, -0.18);
    const scarfTail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.55, 2.75, 0.56)), mainMat);
    scarfTail.position.set(0, -1.2, 0);
    tailPivot.add(scarfTail);

    const tailStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.6, 0.42, 0.6)), stripeMat);
    tailStripe.position.set(0, -1.95, 0);
    tailPivot.add(tailStripe);

    group.add(tailPivot);
    anchors.chest.add(group);
    swayTarget = tailPivot;
    swayBaseX = 0.08;
    swayBaseZ = -0.18;
    swayAmp = 0.16;
  } else if (id === 'sprout') {
    const stemMat = trackMat(softMat('#66BC56', { emissive: '#285A20', emissiveIntensity: 0.2 }));
    const leafMat = trackMat(softMat('#8EE06C', { emissive: '#346E24', emissiveIntensity: 0.22 }));

    const sproutPivot = new THREE.Group();
    sproutPivot.position.set(0, 5.95, 2.15);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.08, 1.05, 0.08),
      new THREE.Vector3(-0.04, 2.05, 0.14),
    ]);
    const stem = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 12, 0.17, 8, false)), stemMat);
    sproutPivot.add(stem);

    const leafGeo = trackGeo(new THREE.SphereGeometry(1, 14, 10));
    const leftLeaf = new THREE.Mesh(leafGeo, leafMat);
    leftLeaf.scale.set(1.26, 0.36, 0.62);
    leftLeaf.position.set(-1.08, 2.15, 0.12);
    leftLeaf.rotation.z = 0.42;
    leftLeaf.rotation.y = 0.18;
    sproutPivot.add(leftLeaf);

    const rightLeaf = new THREE.Mesh(leafGeo, leafMat);
    rightLeaf.scale.set(1.12, 0.34, 0.56);
    rightLeaf.position.set(0.95, 1.98, 0.16);
    rightLeaf.rotation.z = -0.34;
    rightLeaf.rotation.y = -0.18;
    sproutPivot.add(rightLeaf);

    group.add(sproutPivot);
    anchors.head.add(group);
    swayTarget = sproutPivot;
    swayAmp = 0.16;
  } else if (id === 'flower') {
    const petalMat = trackMat(softMat('#FFFDF8', { emissive: '#8E8474', emissiveIntensity: 0.18 }));
    const centerMat = trackMat(softMat('#FFCC46', { emissive: '#9A6E10', emissiveIntensity: 0.26 }));
    const leafMat = trackMat(softMat('#7ECA68', { emissive: '#2B5B20', emissiveIntensity: 0.18 }));

    const flowerPivot = new THREE.Group();
    flowerPivot.position.set(-2.45, 5.6, 3.25);
    flowerPivot.rotation.set(0.14, -0.25, 0.36);

    const petalGeo = trackGeo(new THREE.SphereGeometry(0.64, 12, 10));
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const petal = new THREE.Mesh(petalGeo, petalMat);
      petal.scale.set(1.12, 0.66, 0.44);
      petal.position.set(Math.cos(angle) * 0.98, Math.sin(angle) * 0.98, 0);
      petal.rotation.z = angle;
      flowerPivot.add(petal);
    }
    const center = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.62, 14, 12)), centerMat);
    center.scale.set(1, 1, 0.72);
    center.position.set(0, 0, 0.18);
    flowerPivot.add(center);

    const leaf = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.76, 10, 8)), leafMat);
    leaf.scale.set(1.15, 0.44, 0.36);
    leaf.position.set(-1.12, -0.88, -0.18);
    leaf.rotation.z = -0.62;
    flowerPivot.add(leaf);

    group.add(flowerPivot);
    anchors.head.add(group);
    swayTarget = flowerPivot;
    swayBaseX = 0.14;
    swayBaseZ = 0.36;
    swayAmp = 0.08;
  }

  return {
    id,
    update(elapsedSeconds: number, walkBlend: number) {
      if (!swayTarget) return;
      const speed = 2.4 + walkBlend * 5.2;
      const amp = swayAmp * (0.32 + walkBlend * 0.95);
      swayTarget.rotation.z = swayBaseZ + Math.sin(elapsedSeconds * speed) * amp;
      swayTarget.rotation.x = swayBaseX + Math.cos(elapsedSeconds * speed * 0.8) * (amp * 0.4);
    },
    dispose() {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
