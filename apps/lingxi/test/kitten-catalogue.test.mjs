import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KITTEN_COAT,
  DEFAULT_KITTEN_MODEL,
  KITTEN_COAT_GROUPS,
  KITTEN_COATS,
  KITTEN_MODELS,
  isValidKittenCoat,
  nextKittenCoat,
  nextKittenModel,
  normalizeKittenCoat,
  normalizeKittenModel,
} from '../src/data/kitten-catalogue.ts';
import { createRendererSwitcher } from '../src/renderer-switcher.ts';

test('kitten catalogue exposes all 5 3D models and 38 coats distinct from voxel skins', () => {
  assert.deepEqual(KITTEN_MODELS.map((m) => m.id), ['lingxi', 'a', 'b', 'c', 'e']);
  assert.equal(KITTEN_COATS.length, 38);
  assert.equal(KITTEN_COAT_GROUPS.length, 7);

  // Every breed id 0..35 plus lingxi and original is present and unique.
  const ids = new Set(KITTEN_COATS.map((c) => c.id));
  assert.equal(ids.size, 38);
  assert.ok(ids.has('lingxi'));
  assert.ok(ids.has('original'));
  for (let i = 0; i <= 35; i++) assert.ok(ids.has(String(i)), `missing coat ${i}`);

  // Voxel skin ids such as apricot-letter are NOT valid kitten coats.
  assert.equal(isValidKittenCoat('apricot-letter'), false);
  assert.equal(isValidKittenCoat('honey-mittens'), false);
  assert.equal(normalizeKittenCoat('apricot-letter'), DEFAULT_KITTEN_COAT);
  assert.equal(normalizeKittenModel('voxel'), DEFAULT_KITTEN_MODEL);
  assert.equal(normalizeKittenModel('c'), 'c');
  assert.equal(normalizeKittenModel('e'), 'e');
  assert.equal(nextKittenModel('c'), 'e');
  assert.equal(nextKittenModel('e'), 'lingxi');
  assert.equal(nextKittenCoat('33'), 'lingxi');
});

test('renderer switcher forwards kitten model and coat across style switches', async () => {
  const calls = [];
  const make = (style) => ({
    capabilities: { locomotion: true, facing: true, idleAnimation: true, preciseHitTest: true },
    mount() {},
    resize() {},
    setScale() {},
    setKittenModel(model) { calls.push([style, 'model', model]); },
    setKittenCoat(coat) { calls.push([style, 'coat', coat]); },
    render() {},
    hitTest: () => false,
    dispose() {},
  });
  const switcher = createRendererSwitcher({
    voxel: () => make('voxel'),
    kitten: () => make('kitten'),
  }, 'voxel');

  switcher.setKittenModel?.('c');
  switcher.setKittenCoat?.('28');
  assert.deepEqual(await switcher.switchStyle('kitten'), { applied: true });
  assert.ok(calls.some((c) => c[0] === 'kitten' && c[1] === 'model' && c[2] === 'c'));
  assert.ok(calls.some((c) => c[0] === 'kitten' && c[1] === 'coat' && c[2] === '28'));
});

test('renderer switcher forwards kittenOrbit bridge when active style is kitten', async () => {
  const orbitEvents = [];
  const orbitBridge = {
    isOrbiting: false,
    beginOrbit() { orbitEvents.push('begin'); this.isOrbiting = true; },
    updateOrbit(dx, dy) { orbitEvents.push(['update', dx, dy]); },
    endOrbit() { orbitEvents.push('end'); this.isOrbiting = false; },
    resetOrbit() { orbitEvents.push('reset'); },
  };
  const switcher = createRendererSwitcher({
    human: () => ({
      capabilities: { locomotion: true, facing: true, idleAnimation: true, preciseHitTest: true },
      mount() {}, resize() {}, setScale() {}, render() {}, hitTest: () => false, dispose() {},
    }),
    kitten: () => ({
      capabilities: { locomotion: true, facing: true, idleAnimation: true, preciseHitTest: true },
      kittenOrbit: orbitBridge,
      mount() {}, resize() {}, setScale() {}, render() {}, hitTest: () => false, dispose() {},
    }),
  }, 'human');

  assert.equal(switcher.kittenOrbit, undefined);
  assert.deepEqual(await switcher.switchStyle('kitten'), { applied: true });
  switcher.kittenOrbit?.beginOrbit();
  switcher.kittenOrbit?.updateOrbit(120, -12);
  switcher.kittenOrbit?.endOrbit();
  assert.deepEqual(orbitEvents, ['begin', ['update', 120, -12], 'end']);
});
