import test from 'node:test';
import assert from 'node:assert/strict';
import { probeEnvironment, rigFromProbe, azimuth, roomRotationFor, lookdevPreset, LOOKDEV_PRESETS } from '../src/realistic-lookdev.ts';

/** An equirect float image whose brightest patch is at a known direction, so the probe has something to find. */
function environment(width, height, paint) {
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const lat = (0.5 - (y + 0.5) / height) * Math.PI;
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const dir = [Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat)];
      const c = paint(dir, lat);
      const i = (y * width + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 1;
    }
  }
  return { data, width, height };
}

const flat = () => [0.2, 0.2, 0.2];

test('a uniform room probes to itself: mean, upper and lower all equal the one radiance', () => {
  const { data, width, height } = environment(64, 32, flat);
  const probe = probeEnvironment(data, width, height);
  for (const k of ['mean', 'upper', 'lower']) {
    for (const v of probe[k]) assert.ok(Math.abs(v - 0.2) < 1e-6, `${k} ${v}`);
  }
});

test('a bright ceiling and a dark floor probe to an upper hemisphere brighter than the lower one', () => {
  const { data, width, height } = environment(64, 32, (dir) => (dir[1] > 0 ? [0.8, 0.8, 0.8] : [0.05, 0.05, 0.05]));
  const probe = probeEnvironment(data, width, height);
  assert.ok(probe.upper[0] > 0.7 && probe.upper[0] < 0.9, `upper ${probe.upper[0]}`);
  assert.ok(probe.lower[0] > 0.03 && probe.lower[0] < 0.07, `lower ${probe.lower[0]}`);
  // and the mean is the solid-angle average of the two, not their plain average
  assert.ok(Math.abs(probe.mean[0] - (probe.upper[0] + probe.lower[0]) / 2) < 1e-6);
});

test('the probe finds the window: a small very bright patch pulls the key direction onto it', () => {
  const window = [Math.cos(0.6), 0.4, Math.sin(0.6)];
  const l = Math.hypot(...window);
  const target = window.map((v) => v / l);
  const { data, width, height } = environment(128, 64, (dir) => {
    const d = dir[0] * target[0] + dir[1] * target[1] + dir[2] * target[2];
    return d > 0.97 ? [12, 9, 6] : flat();
  });
  const probe = probeEnvironment(data, width, height);
  const dot = probe.keyDirection[0] * target[0] + probe.keyDirection[1] * target[1] + probe.keyDirection[2] * target[2];
  assert.ok(dot > 0.99, `key direction ${probe.keyDirection} should point at ${target}`);
  assert.ok(probe.keyContrast > 20, `the window should stand out from the room (${probe.keyContrast})`);
  // the key colour is a hue, not a brightness: its largest channel is 1, and it keeps the window's warm cast
  assert.ok(Math.abs(Math.max(...probe.keyColour) - 1) < 1e-9);
  assert.ok(probe.keyColour[0] > probe.keyColour[1] && probe.keyColour[1] > probe.keyColour[2]);
});

test('a rig keeps the preset\'s key direction and takes its colours from the room', () => {
  const { data, width, height } = environment(64, 32, (dir) => (dir[1] > 0 ? [0.9, 0.8, 0.7] : [0.1, 0.1, 0.12]));
  const probe = probeEnvironment(data, width, height);
  const preset = lookdevPreset('window');
  const rig = rigFromProbe(probe, preset);
  assert.deepEqual(rig.key.direction, preset.keyDirection);
  assert.equal(rig.exposure, preset.exposure);
  assert.equal(rig.environmentIntensity, preset.environmentIntensity);
  // the hemisphere light is the room: a warm ceiling above, a cooler floor below
  assert.ok(rig.hemi.sky[0] > rig.hemi.sky[2] && rig.hemi.ground[2] > rig.hemi.ground[0]);
  // and no light colour is ever brighter than 1 - intensities carry the brightness
  for (const spec of [rig.key, rig.rim, rig.fill]) assert.ok(Math.max(...spec.colour) <= 1 + 1e-9);
});

test('keySaturation 0 gives a white key however orange the room\'s bulb is', () => {
  const { data, width, height } = environment(64, 32, (dir, lat) => (lat > 1.2 ? [30, 10, 2] : flat()));
  const probe = probeEnvironment(data, width, height);
  assert.ok(probe.keyColour[0] > 0.9 && probe.keyColour[2] < 0.2, 'the room\'s key should be strongly orange');
  const white = rigFromProbe(probe, { ...lookdevPreset('window'), keySaturation: 0, keyTint: [1, 1, 1] });
  for (const v of white.key.colour) assert.ok(Math.abs(v - 1) < 1e-9);
  const orange = rigFromProbe(probe, { ...lookdevPreset('window'), keySaturation: 1, keyTint: [1, 1, 1] });
  assert.ok(orange.key.colour[2] < 0.3);
});

test('the fur\'s ambient tracks the room: a room twice as bright lights the coat twice as much', () => {
  const dim = environment(64, 32, () => [0.1, 0.1, 0.1]);
  const bright = environment(64, 32, () => [0.2, 0.2, 0.2]);
  const preset = lookdevPreset('window');
  const a = rigFromProbe(probeEnvironment(dim.data, dim.width, dim.height), preset);
  const b = rigFromProbe(probeEnvironment(bright.data, bright.width, bright.height), preset);
  assert.ok(Math.abs(b.groomAmbient[0] / a.groomAmbient[0] - 2) < 1e-6);
  // and it is the old synthetic room's level at the old level: 0.32 for a room of mean radiance 0.32
  const old = environment(64, 32, () => [0.32, 0.32, 0.32]);
  const c = rigFromProbe(probeEnvironment(old.data, old.width, old.height), { ...preset, ambientGain: 1 });
  assert.ok(Math.abs(c.groomAmbient[0] - 0.32 * preset.environmentIntensity) < 1e-6);
});

test('the room is turned until its window sits where the key light is', () => {
  const { data, width, height } = environment(64, 32, (dir) => (dir[0] > 0.9 && Math.abs(dir[1]) < 0.3 ? [10, 10, 10] : flat()));
  const probe = probeEnvironment(data, width, height);
  const key = [Math.sin(1.1), 0.5, Math.cos(1.1)];
  const l = Math.hypot(...key);
  const rotation = roomRotationFor(probe, key.map((v) => v / l));
  // turning the room's window by that angle about the vertical axis lands it on the key's azimuth
  const turned = azimuth(probe.keyDirection) + rotation;
  assert.ok(Math.abs(turned - azimuth(key)) < 1e-9);
});

test('every shipped preset is complete and the default is the first one', () => {
  assert.equal(lookdevPreset(null).id, LOOKDEV_PRESETS[0].id);
  assert.equal(lookdevPreset('no-such-preset').id, LOOKDEV_PRESETS[0].id);
  for (const preset of LOOKDEV_PRESETS) {
    assert.ok(preset.envUrl.length > 0, `${preset.id} needs a room`);
    assert.ok(preset.keyIntensity > 0 && preset.exposure > 0 && preset.environmentIntensity > 0);
    assert.ok(Math.abs(Math.hypot(...preset.keyDirection) - 1) < 1e-9, `${preset.id} key direction must be a unit vector`);
  }
});
