// Look-dev: the room the cat stands in and the lights on it.
//
// Until now the cat was lit by a synthetic grey box (three's RoomEnvironment) plus four lights tuned for a flat,
// warm "治愈" look - so the eyes reflected a fake room and every side of the cat was equally bright. A photograph
// of a cat in a room has one clear source (a window), a much darker everything-else, and a real room in its eyes.
//
// This module keeps the whole rig in one place and derives it from the environment itself:
//   probeEnvironment  - reads the HDRI's pixels and reports how bright it is above, below and at its brightest point
//   rigFromProbe      - turns that into light colours, directions and intensities (pure, unit-tested)
//   createLookdev     - loads the HDRI, builds the PMREM, and applies a preset to a scene's lights
//
// Nothing here knows about the cat: the renderer owns the lights and asks this module what they should be.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
// new URL(…, import.meta.url), not `import … from '…hdr?url'`: vite emits both as hashed assets, but only this
// form can also be loaded by node --experimental-strip-types, which is how the pure functions below are tested.
const CAYLEY_URL = new URL('./assets/env/cayley_interior-1k.hdr', import.meta.url).href;
const BROWN_URL = new URL('./assets/env/brown_photostudio_03-1k.hdr', import.meta.url).href;

export type Rgb = readonly [number, number, number];

/** What an equirectangular environment looks like once measured. All radiances are linear, as stored in the file. */
export interface EnvProbe {
  /** Mean radiance over the whole sphere. */
  mean: Rgb;
  /** Mean radiance over the upper hemisphere (the ceiling, the window light bouncing about). */
  upper: Rgb;
  /** Mean radiance over the lower hemisphere (the floor - what lights the cat from below). */
  lower: Rgb;
  /** Unit vector toward the room's brightest region. */
  keyDirection: Rgb;
  /** Mean radiance of that region, scaled so its largest channel is 1 - a colour, not a brightness. */
  keyColour: Rgb;
  /** How much brighter the brightest region is than the sphere's mean (luminance ratio). */
  keyContrast: number;
}

export interface LightSpec { colour: Rgb; intensity: number; direction: Rgb }

export interface LightRig {
  key: LightSpec;
  rim: LightSpec;
  fill: LightSpec;
  hemi: { sky: Rgb; ground: Rgb; intensity: number };
  /** scene.environmentIntensity */
  environmentIntensity: number;
  /** renderer.toneMappingExposure */
  exposure: number;
  /** The fur shader's own ambient term, which stands in for the environment (see GROOM.ambient in realistic-groom). */
  groomAmbient: Rgb;
}

export interface LookdevPreset {
  id: string;
  name: string;
  description: string;
  envUrl: string;
  /** Where the key light comes from, as a direction toward it. The room is turned so that its window lands here. */
  keyDirection: Rgb;
  /** How much of the room's own (usually over-saturated) key colour to keep. 0 = white, 1 = the bulb's colour. */
  keySaturation: number;
  keyIntensity: number;
  rimIntensity: number;
  fillIntensity: number;
  hemiIntensity: number;
  environmentIntensity: number;
  exposure: number;
  /** Multiplies the fur's ambient term; 1 keeps the coat as bright as it was under the old synthetic room. */
  ambientGain: number;
  /** A warmer key than the room itself (a lamp beside the window), as a multiplier on the probe's key colour. */
  keyTint: Rgb;
  rimTint: Rgb;
  fillTint: Rgb;
}

const norm3 = (v: Rgb): Rgb => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
};
const luminance = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const scale3 = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const div3 = (c: number[], k: number): Rgb => [c[0] / k, c[1] / k, c[2] / k];
const mul3 = (a: Rgb, b: Rgb): Rgb => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Scale a colour so its largest channel is 1: keeps the hue, drops the brightness. */
const normalise3 = (c: Rgb): Rgb => {
  const m = Math.max(c[0], c[1], c[2]);
  return m > 1e-9 ? [c[0] / m, c[1] / m, c[2] / m] : [1, 1, 1];
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Measure an equirectangular environment. `data` is RGBA float32 as HDRLoader parses it (row 0 = straight up,
 * flipY as three uploads it); it is subsampled, so this costs a few milliseconds once at load.
 */
export function probeEnvironment(data: Float32Array, width: number, height: number): EnvProbe {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 24000)));
  let mean = [0, 0, 0], upper = [0, 0, 0], lower = [0, 0, 0];
  let wAll = 0, wUp = 0, wDown = 0;  const samples: { lum: number; dir: Rgb; c: Rgb }[] = [];
  for (let y = 0; y < height; y += step) {
    const v = (y + 0.5) / height;              // 0 = up, 1 = down
    const lat = (0.5 - v) * Math.PI;           // +π/2 up … −π/2 down
    const weight = Math.cos(lat);              // solid angle of this row
    const yDir = Math.sin(lat), ring = Math.cos(lat);
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const c: Rgb = [data[i], data[i + 1], data[i + 2]];
      const u = (x + 0.5) / width;
      const lon = (u - 0.5) * 2 * Math.PI;     // three's equirectUv: u = atan2(z, x) / 2π + 0.5
      const dir: Rgb = [Math.cos(lon) * ring, yDir, Math.sin(lon) * ring];
      for (let k = 0; k < 3; k++) {
        mean[k] += c[k] * weight;
        if (yDir >= 0) upper[k] += c[k] * weight; else lower[k] += c[k] * weight;
      }
      wAll += weight;
      if (yDir >= 0) wUp += weight; else wDown += weight;
      samples.push({ lum: luminance(c), dir, c });
    }
  }
  const meanRgb = div3(mean, wAll);
  const upperRgb = div3(upper, Math.max(wUp, 1e-9));
  const lowerRgb = div3(lower, Math.max(wDown, 1e-9));

  // The brightest region: the top 2% of samples by luminance, pulled toward its own centre of mass. A centroid
  // over many pixels is steadier than the single brightest pixel (a lamp's filament), and still lands on the window.
  samples.sort((a, b) => b.lum - a.lum);
  const top = samples.slice(0, Math.max(1, Math.round(samples.length * 0.02)));
  let cx = 0, cy = 0, cz = 0;
  for (const s of top) { cx += s.dir[0] * s.lum; cy += s.dir[1] * s.lum; cz += s.dir[2] * s.lum; }
  let keyDirection = norm3([cx, cy, cz]);
  if (Math.hypot(cx, cy, cz) < 1e-6) keyDirection = top[0].dir;
  let keyColour: Rgb = [0, 0, 0];
  for (const s of top) keyColour = [keyColour[0] + s.c[0], keyColour[1] + s.c[1], keyColour[2] + s.c[2]];
  keyColour = normalise3(scale3(keyColour, 1 / top.length));
  return {
    mean: meanRgb, upper: upperRgb, lower: lowerRgb, keyDirection, keyColour,
    keyContrast: luminance(top[0].c) / Math.max(luminance(meanRgb), 1e-9),
  };
}

/** Where the lights sat before look-dev: a broad warm key from the front-left, a rim from behind, a soft front fill. */
const HAND_PLACED = {
  key: norm3([-1.3, 2.4, 2.2]),
  rim: norm3([0.6, 1.6, -2.0]),
  fill: norm3([0.2, 0.9, 3.0]),
} as const;

/**
 * The rig for a preset, given what the environment looks like. Pure: the same probe and preset always give the
 * same lights, which is what lets the look be reviewed as numbers and unit-tested without a GPU.
 *
 * The key's DIRECTION is the preset's, not the room's: a cat's portrait wants the light where the face reads best,
 * and the room is turned to match instead (see createLookdev). What the room decides is the light's colour and how
 * much of it there is - a warm room gives a warm key, a dim one a dim key.
 */
export function rigFromProbe(probe: EnvProbe, preset: LookdevPreset): LightRig {
  // The brightest pixels of a room are usually a bare bulb or the sun in a window: far more saturated than the
  // light that actually fills the room. Keep some of that warmth, not all of it, or white fur turns orange.
  const keyColour = normalise3(mix3([1, 1, 1], probe.keyColour, clamp01(preset.keySaturation)));
  return {
    key: { colour: normalise3(mul3(keyColour, preset.keyTint)), intensity: preset.keyIntensity, direction: preset.keyDirection },
    rim: { colour: normalise3(preset.rimTint), intensity: preset.rimIntensity, direction: HAND_PLACED.rim },
    fill: { colour: normalise3(preset.fillTint), intensity: preset.fillIntensity, direction: HAND_PLACED.fill },
    // The hemisphere light carries the room's own colours: what comes down from the ceiling, what bounces up off
    // the floor. It replaces the old fixed cream sky / warm ground.
    hemi: { sky: normalise3(probe.upper), ground: normalise3(probe.lower), intensity: preset.hemiIntensity },
    environmentIntensity: preset.environmentIntensity,
    exposure: preset.exposure,
    // The fur shader cannot sample the environment map, so its ambient is the room's mean radiance, scaled by
    // the same intensity the map itself gets - a dim room leaves the coat dim, a bright one bright. (It used to
    // be the constant 0.32, which meant "three's RoomEnvironment at 0.5".)
    groomAmbient: scale3(probe.mean, preset.environmentIntensity * preset.ambientGain),
  };
}

/** The azimuth (about the vertical axis) of a direction, measured from +z toward +x. */
export function azimuth(v: Rgb): number {
  return Math.atan2(v[0], v[2]);
}

/**
 * How far the room must be turned about the vertical axis so that its brightest region sits where the key light
 * is. Without this the cat is lit from one side while its eyes reflect a window on the other - the two things a
 * viewer reads as "where is the light" disagreeing.
 */
export function roomRotationFor(probe: EnvProbe, keyDirection: Rgb): number {
  return azimuth(keyDirection) - azimuth(probe.keyDirection);
}

export const LOOKDEV_PRESETS: readonly LookdevPreset[] = [
  {
    id: 'window',
    name: '窗边',
    description: '真实室内 HDRI：主光来自房间最亮的窗，补光压低，眼睛里映出真实的房间',
    envUrl: CAYLEY_URL,
    keyDirection: HAND_PLACED.key,
    keySaturation: 0.35,
    keyIntensity: 3.4,
    rimIntensity: 1.5,
    fillIntensity: 0.2,
    hemiIntensity: 0.62,
    environmentIntensity: 0.55,
    exposure: 1.25,
    ambientGain: 1.0,
    keyTint: [1.0, 0.97, 0.93],
    rimTint: [1.0, 0.93, 0.84],
    fillTint: [0.94, 0.96, 1.0],
  },
  {
    id: 'studio',
    name: '摄影棚',
    description: '旧版暖色摄影棚观感，保留作对比',
    envUrl: BROWN_URL,
    keyDirection: HAND_PLACED.key,
    keySaturation: 0,
    keyIntensity: 2.4,
    rimIntensity: 1.6,
    fillIntensity: 0.55,
    hemiIntensity: 1.1,
    environmentIntensity: 0.5,
    exposure: 1.3,
    ambientGain: 1.0,
    keyTint: [1.0, 0.92, 0.82],
    rimTint: [1.0, 0.88, 0.77],
    fillTint: [1.0, 0.97, 0.94],
  },
];

export function lookdevPreset(id: string | null | undefined): LookdevPreset {
  return LOOKDEV_PRESETS.find((p) => p.id === id) ?? LOOKDEV_PRESETS[0];
}

export interface LookdevLights {
  key: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
}

export interface Lookdev {
  readonly preset: LookdevPreset;
  readonly probe: EnvProbe;
  readonly rig: LightRig;
  /** Radians the room was turned about the vertical axis so that its window sits where the key light is. */
  readonly roomRotation: number;
  /** Point the lights, set the environment and the exposure. Call again after changing the preset. */
  apply(): void;
  /**
   * Look-dev sweeps: override preset fields and re-light, without reloading the room. `envUrl` is ignored (the
   * room is already loaded); everything else - intensities, exposure, the key's direction - takes effect at once.
   */
  tune(patch: Partial<LookdevPreset>): void;
  dispose(): void;
}

/** Load a preset's HDRI, measure it, and hand back a rig bound to the scene's lights. */
export async function createLookdev(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  lights: LookdevLights,
  presetId?: string | null,
): Promise<Lookdev> {
  const preset = { ...lookdevPreset(presetId) };
  const loader = new HDRLoader();
  // Float, not half: the probe reads these pixels on the CPU, and half floats would have to be decoded first.
  loader.type = THREE.FloatType;
  const hdr = await loader.loadAsync(preset.envUrl);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const image = hdr.image as { data: Float32Array; width: number; height: number };
  const probe = probeEnvironment(image.data, image.width, image.height);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(hdr);
  hdr.dispose();
  pmrem.dispose();

  let rig = rigFromProbe(probe, preset);
  scene.environment = envTarget.texture;
  // Turn the room so that its brightest region sits where the key light comes from: the eyes reflect the room, and
  // a window reflected on the side the light does not come from reads as two lights that are not one.
  let roomRotation = roomRotationFor(probe, rig.key.direction);
  scene.environmentRotation.set(0, roomRotation, 0);

  function apply() {
    const set = (light: THREE.DirectionalLight, spec: LightSpec) => {
      light.color.setRGB(spec.colour[0], spec.colour[1], spec.colour[2]);
      light.intensity = spec.intensity;
      // The lights are directional: only the direction of (position - target) matters, and the target is the origin.
      light.position.set(spec.direction[0], spec.direction[1], spec.direction[2]).multiplyScalar(4);
      light.target.position.set(0, 0, 0);
      light.target.updateMatrixWorld();
    };
    set(lights.key, rig.key);
    set(lights.rim, rig.rim);
    set(lights.fill, rig.fill);
    lights.hemi.color.setRGB(rig.hemi.sky[0], rig.hemi.sky[1], rig.hemi.sky[2]);
    lights.hemi.groundColor.setRGB(rig.hemi.ground[0], rig.hemi.ground[1], rig.hemi.ground[2]);
    lights.hemi.intensity = rig.hemi.intensity;
    scene.environmentIntensity = rig.environmentIntensity;
    renderer.toneMappingExposure = rig.exposure;
  }
  apply();

  const lookdev: Lookdev = {
    preset, probe,
    get rig() { return rig; },
    get roomRotation() { return roomRotation; },
    apply,
    tune(patch) {
      Object.assign(preset, patch, { envUrl: preset.envUrl });
      rig = rigFromProbe(probe, preset);
      roomRotation = roomRotationFor(probe, rig.key.direction);
      scene.environmentRotation.set(0, roomRotation, 0);
      apply();
    },
    dispose() { envTarget.dispose(); },
  };
  return lookdev;
}
